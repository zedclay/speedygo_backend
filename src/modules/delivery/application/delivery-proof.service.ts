/**
 * CU036 Customer→Driver Delivery Proof Service.
 *
 * Responsible for:
 *  - Issuing / re-issuing a 4-digit proof code for a Customer to show to the Driver.
 *  - Verifying the code when the Driver submits it on complete-delivery.
 *  - Gating complete-delivery when a pending proof exists.
 *
 * Does NOT create DriverEarning, collect COD, or complete the Order.
 * Those remain in DriverDeliveryService.completeDelivery.
 */

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { customerProfileNotFound } from '../../customers/domain/customer.errors';
import { orderNotFound } from '../../orders/domain/order.errors';
import { driverDeliveryInvalidState } from '../domain/driver-delivery.errors';
import {
  deliveryProofAssignmentConflict,
  deliveryProofCodeInvalid,
  deliveryProofExpired,
  deliveryProofInvalidState,
  deliveryProofLocked,
  deliveryProofRequired,
} from '../domain/delivery-proof.errors';
import {
  deliveryProofAttemptsRemaining,
  deliveryProofCodeMatches,
  deliveryProofExpiresAt,
  generateDeliveryProofCode,
  hashDeliveryProofCode,
  isDeliveryProofEligibleStatus,
  isDeliveryProofExpired,
  isDeliveryProofLocked,
  DELIVERY_PROOF_STATUS_LOCKED,
  sealDeliveryProofCode,
  toCustomerDeliveryProofView,
  unsealDeliveryProofCode,
  type CompleteDeliveryBody,
  type CustomerDeliveryProofView,
} from '../domain/delivery-proof.types';
import { DeliveryRepository, type OrmClient } from '../infrastructure/delivery.repository';
import { DeliveryProofRepository } from '../infrastructure/delivery-proof.repository';

@Injectable()
export class DeliveryProofService {
  constructor(
    private readonly deliveries: DeliveryRepository,
    private readonly proofs: DeliveryProofRepository,
    private readonly config: ConfigService,
  ) {}

  // ---------------------------------------------------------------------------
  // Customer-facing: GET ensure-or-read
  // ---------------------------------------------------------------------------

  /**
   * Returns the existing pending proof code if one exists for the current assignment,
   * or issues a new one when eligible.
   */
  async getOrIssueForCustomer(
    accountId: string,
    orderId: string,
  ): Promise<CustomerDeliveryProofView> {
    const context = await this.requireCustomerProofContext(accountId, orderId);

    const existing = await this.proofs.findPending(context.deliveryId);
    if (
      existing &&
      existing.assignmentId === context.assignmentId &&
      existing.assignmentVersion === context.assignmentVersion
    ) {
      const code = unsealDeliveryProofCode(this.otpSecret(), existing.codeSealed);
      return toCustomerDeliveryProofView(existing, code);
    }

    return this.deliveries.runInTransaction(async (tx) => {
      await this.deliveries.lockDelivery(context.deliveryId, tx);
      const currentPending = await this.proofs.findPending(context.deliveryId);
      if (
        currentPending &&
        currentPending.assignmentId === context.assignmentId &&
        currentPending.assignmentVersion === context.assignmentVersion
      ) {
        const code = unsealDeliveryProofCode(this.otpSecret(), currentPending.codeSealed);
        return toCustomerDeliveryProofView(currentPending, code);
      }
      // Invalidate stale proof (different assignment) if present
      if (currentPending) {
        await this.proofs.invalidate(context.deliveryId);
      }
      return this.issuePending(context, tx);
    });
  }

  // ---------------------------------------------------------------------------
  // Customer-facing: POST regenerate
  // ---------------------------------------------------------------------------

  async regenerateForCustomer(
    accountId: string,
    orderId: string,
  ): Promise<CustomerDeliveryProofView> {
    const context = await this.requireCustomerProofContext(accountId, orderId);

    return this.deliveries.runInTransaction(async (tx) => {
      await this.deliveries.lockDelivery(context.deliveryId, tx);
      await this.proofs.invalidate(context.deliveryId);
      return this.issuePending(context, tx);
    });
  }

  // ---------------------------------------------------------------------------
  // System: issue when a proof-required delivery is picked up
  // ---------------------------------------------------------------------------

  /**
   * Issues the delivery code once a proof-required delivery is picked up,
   * bound to the open accepted assignment. Keeps an existing code for the same
   * assignment (e.g. the Customer already opened the code screen). The code
   * is never returned here; only the Customer can read it.
   */
  async issueOnPickup(deliveryId: string): Promise<void> {
    await this.deliveries.runInTransaction(async (tx) => {
      const locked = await this.deliveries.lockDelivery(deliveryId, tx);
      if (
        !locked ||
        !locked.handoffProofRequired ||
        !isDeliveryProofEligibleStatus(locked.status)
      ) {
        return;
      }
      const assignment =
        await this.deliveries.findOpenAcceptedAssignmentForDelivery(
          deliveryId,
          tx,
        );
      if (!assignment) {
        return;
      }
      await this.ensurePendingForAssignment(
        {
          deliveryId,
          assignmentId: assignment.id,
          assignmentVersion: assignment.version,
        },
        tx,
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Driver-facing: gate check for complete-delivery
  // ---------------------------------------------------------------------------

  /**
   * Returns `'legacy'` when no pending proof exists (complete-delivery proceeds without code).
   * Returns `'verified'` when proof was successfully consumed.
   * Throws a typed DeliveryProofError on wrong/expired/locked/assignment-conflict.
   */
  async verifyForCompleteDelivery(input: {
    deliveryId: string;
    assignmentId: string;
    assignmentVersion: number;
    body?: CompleteDeliveryBody;
  }): Promise<'legacy' | 'verified'> {
    const challenge = await this.proofs.findPending(input.deliveryId);
    if (!challenge) {
      return this.verifyWithoutChallenge(input);
    }

    // Proof exists — Driver must supply the code
    if (
      !input.body?.deliveryCode ||
      !input.body.assignmentId ||
      input.body.assignmentVersion === undefined
    ) {
      throw deliveryProofRequired();
    }

    if (
      challenge.assignmentId !== input.assignmentId ||
      challenge.assignmentVersion !== input.assignmentVersion
    ) {
      throw deliveryProofAssignmentConflict();
    }

    if (
      input.body.assignmentId !== input.assignmentId ||
      input.body.assignmentVersion !== input.assignmentVersion
    ) {
      throw deliveryProofAssignmentConflict();
    }

    const now = new Date();

    type TxOutcome =
      | { kind: 'verified' }
      | {
          kind: 'reject';
          code:
            | 'ASSIGNMENT_CONFLICT'
            | 'EXPIRED'
            | 'LOCKED'
            | 'CODE_INVALID';
        };

    const outcome = await this.deliveries.runInTransaction(
      async (tx): Promise<TxOutcome> => {
        await this.deliveries.lockDelivery(input.deliveryId, tx);

        let proof = await this.proofs.findPending(input.deliveryId);
        if (
          !proof ||
          proof.assignmentId !== input.assignmentId ||
          proof.assignmentVersion !== input.assignmentVersion
        ) {
          return { kind: 'reject', code: 'ASSIGNMENT_CONFLICT' };
        }

        // Attempt auto-unlock if lock window has passed
        if (proof.status === DELIVERY_PROOF_STATUS_LOCKED) {
          const unlocked = await this.proofs.unlockIfDue(input.deliveryId, now);
          if (unlocked && unlocked.status !== DELIVERY_PROOF_STATUS_LOCKED) {
            proof = await this.proofs.findPending(input.deliveryId);
          }
        }

        if (!proof) {
          return { kind: 'reject', code: 'ASSIGNMENT_CONFLICT' };
        }

        if (isDeliveryProofExpired(proof.expiresAt, now)) {
          await this.proofs.markExpired(input.deliveryId);
          return { kind: 'reject', code: 'EXPIRED' };
        }

        if (
          proof.status === DELIVERY_PROOF_STATUS_LOCKED ||
          isDeliveryProofLocked(proof.lockedUntil, now)
        ) {
          return { kind: 'reject', code: 'LOCKED' };
        }

        if (
          !deliveryProofCodeMatches(
            this.otpSecret(),
            input.body!.deliveryCode!,
            proof.codeHash,
          )
        ) {
          const updated = await this.proofs.incrementAttemptsAndMaybeLock(
            input.deliveryId,
            now,
          );
          if (
            updated &&
            (updated.status === DELIVERY_PROOF_STATUS_LOCKED ||
              isDeliveryProofLocked(updated.lockedUntil, now))
          ) {
            return { kind: 'reject', code: 'LOCKED' };
          }
          return { kind: 'reject', code: 'CODE_INVALID' };
        }

        const consumed = await this.proofs.consumeConditional(
          {
            deliveryId: input.deliveryId,
            assignmentId: input.assignmentId,
            assignmentVersion: input.assignmentVersion,
          },
          tx,
        );
        if (!consumed) {
          return { kind: 'reject', code: 'ASSIGNMENT_CONFLICT' };
        }

        return { kind: 'verified' };
      },
    );

    if (outcome.kind === 'reject') {
      switch (outcome.code) {
        case 'ASSIGNMENT_CONFLICT':
          throw deliveryProofAssignmentConflict();
        case 'EXPIRED':
          throw deliveryProofExpired();
        case 'LOCKED':
          throw deliveryProofLocked();
        default:
          throw deliveryProofCodeInvalid();
      }
    }

    return 'verified';
  }

  /**
   * Returns true if a pending proof exists for the delivery (gate check).
   */
  async hasPendingProof(deliveryId: string): Promise<boolean> {
    return this.proofs.hasPendingProof(deliveryId);
  }

  /**
   * Invalidates any pending proof for the delivery (e.g. on cancellation/reassignment).
   */
  async invalidateForDelivery(deliveryId: string): Promise<void> {
    await this.proofs.invalidate(deliveryId);
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  /**
   * No pending code exists. Legacy deliveries keep the code-optional path.
   * Proof-required deliveries pass only when this assignment already consumed
   * its code (retry after a later gate failed). A lapsed code must be
   * regenerated by the Customer; a missing code is issued now so the Customer
   * can read it.
   */
  private async verifyWithoutChallenge(input: {
    deliveryId: string;
    assignmentId: string;
    assignmentVersion: number;
  }): Promise<'legacy' | 'verified'> {
    const delivery = await this.deliveries.findDeliveryById(input.deliveryId);
    if (!delivery || !delivery.handoffProofRequired) {
      return 'legacy';
    }
    if (
      await this.proofs.isConsumedForAssignment(
        input.deliveryId,
        input.assignmentId,
      )
    ) {
      return 'verified';
    }
    if (!isDeliveryProofEligibleStatus(delivery.status)) {
      throw driverDeliveryInvalidState();
    }
    if (await this.proofs.hasLapsedCode(input.deliveryId)) {
      throw deliveryProofExpired();
    }
    await this.deliveries.runInTransaction(async (tx) => {
      await this.deliveries.lockDelivery(input.deliveryId, tx);
      await this.ensurePendingForAssignment(input, tx);
    });
    throw deliveryProofRequired();
  }

  private async ensurePendingForAssignment(
    context: {
      deliveryId: string;
      assignmentId: string;
      assignmentVersion: number;
    },
    tx: OrmClient,
  ): Promise<void> {
    const pending = await this.proofs.findPending(context.deliveryId);
    if (
      pending &&
      pending.assignmentId === context.assignmentId &&
      pending.assignmentVersion === context.assignmentVersion
    ) {
      return;
    }
    if (pending) {
      await this.proofs.invalidate(context.deliveryId);
    }
    await this.issuePending(context, tx);
  }

  private async requireCustomerProofContext(
    accountId: string,
    orderId: string,
  ): Promise<{
    deliveryId: string;
    customerId: string;
    assignmentId: string;
    assignmentVersion: number;
  }> {
    const profileId = await this.deliveries.findProfileIdByAccountId(accountId);
    if (!profileId) {
      throw customerProfileNotFound();
    }
    const order = await this.deliveries.findOrderRecord(orderId);
    if (!order || order.customerId !== profileId) {
      throw orderNotFound();
    }
    const deliveryId = await this.deliveries.findDeliveryIdByOrderId(orderId);
    if (!deliveryId) {
      throw deliveryProofInvalidState();
    }
    const delivery = await this.deliveries.findDeliveryById(deliveryId);
    if (!delivery) {
      throw deliveryProofInvalidState();
    }
    if (!isDeliveryProofEligibleStatus(delivery.status)) {
      throw deliveryProofInvalidState();
    }
    const assignment =
      await this.deliveries.findOpenAcceptedAssignmentForDelivery(deliveryId);
    if (!assignment) {
      throw deliveryProofInvalidState();
    }
    return {
      deliveryId,
      customerId: profileId,
      assignmentId: assignment.id,
      assignmentVersion: assignment.version,
    };
  }

  private async issuePending(
    context: {
      deliveryId: string;
      assignmentId: string;
      assignmentVersion: number;
    },
    tx: OrmClient,
  ): Promise<CustomerDeliveryProofView> {
    const code = generateDeliveryProofCode();
    const secret = this.otpSecret();
    const record = await this.proofs.issue(
      {
        deliveryId: context.deliveryId,
        assignmentId: context.assignmentId,
        assignmentVersion: context.assignmentVersion,
        codeHash: hashDeliveryProofCode(secret, code),
        codeSealed: sealDeliveryProofCode(secret, code),
        expiresAt: deliveryProofExpiresAt(new Date()),
      },
      tx,
    );
    return toCustomerDeliveryProofView(record, code);
  }

  private otpSecret(): string {
    return this.config.get<string>('auth.otpHmacSecret', '');
  }
}
