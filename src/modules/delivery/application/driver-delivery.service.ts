import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { pgNow } from '../../../infrastructure/database/pg-values';
import { DriverRepository } from '../../drivers/infrastructure/driver.repository';
import { CodCollectionRepository } from '../../cod/infrastructure/cod-collection.repository';
import {
  COD_COLLECTION_STATUS_COLLECTED,
  COD_CURRENCY_DZD,
} from '../../cod/domain/cod.policy';
import {
  DRIVER_AVAILABILITY_OFFLINE,
  DRIVER_AVAILABILITY_OFFLINE_AFTER_CURRENT_DELIVERY,
} from '../../drivers/domain/driver.policy';
import { isAcceptedAssignment } from '../../matching/domain/matching.policy';
import {
  DRIVER_LOCATION_STORE,
  type DriverLocationStore,
} from '../../matching/domain/matching.types';
import {
  ORDER_PAYMENT_METHOD_COD,
  ORDER_PAYMENT_METHOD_ELECTRONIC,
  ORDER_STATUS_ACTIVE,
  PAYMENT_STATUS_PENDING,
  PAYMENT_STATUS_SUCCEEDED,
} from '../../orders/domain/order.policy';
import { moneyMinorToDecimalString } from '../../../common/money/money-minor';
import { RecipientPresenceService } from '../../tracking/application/recipient-presence.service';
import { TrackingGateway } from '../../tracking/infrastructure/tracking.gateway';
import {
  driverDeliveryActionNotAllowed,
  driverDeliveryAssignmentNotActive,
  driverDeliveryCodCompletionNotReady,
  driverDeliveryInvalidState,
  driverDeliveryLocationRequired,
  driverDeliveryLocationStale,
  driverDeliveryNotFound,
  driverDeliveryNotNearDropoff,
  driverDeliveryNotNearPickup,
  driverDeliveryPaymentNotReady,
} from '../domain/driver-delivery.errors';
import {
  actionRequiresArrivalLocation,
  allowedActionsForStatus,
  decideArrivalLocation,
  DRIVER_DELIVERY_ACTION_ARRIVE_CUSTOMER,
  DRIVER_DELIVERY_ACTION_ARRIVE_PICKUP,
  DRIVER_DELIVERY_ACTION_CONFIRM_PICKUP,
  DRIVER_DELIVERY_ACTION_COMPLETE_DELIVERY,
  DRIVER_DELIVERY_DROPOFF_RADIUS_METERS,
  DRIVER_DELIVERY_PICKUP_RADIUS_METERS,
  transitionForAction,
  type DriverDeliveryAction,
} from '../domain/driver-delivery.policy';
import { pickupHandoffCodeInvalid } from '../domain/pickup-handoff.errors';
import { deliveryProofRequired as deliveryProofRequiredError } from '../domain/delivery-proof.errors';
import { isDeliveryProofEligibleStatus } from '../domain/delivery-proof.types';
import type { ConfirmPickupBody } from '../domain/pickup-handoff.types';
import type { CompleteDeliveryBody } from '../domain/delivery-proof.types';
import { DeliveryRepository } from '../infrastructure/delivery.repository';
import { DriverRemunerationService } from '../../driver-remuneration/application/driver-remuneration.service';
import { NotificationService } from '../../notifications/application/notification.service';
import { PickupHandoffService } from './pickup-handoff.service';
import { DeliveryProofService } from './delivery-proof.service';

export type DriverCurrentDeliveryView = {
  assignmentId: string;
  deliveryId: string;
  orderId: string;
  /** Short SG- reference for display; actions stay keyed by ids. */
  orderReference: string;
  deliveryStatus: string;
  orderStatus: string;
  fulfillmentStatus: string;
  assignmentStatus: string;
  allowedActions: DriverDeliveryAction[];
  pickedUpAt: string | null;
  arrivedCustomerAt: string | null;
  deliveredAt: string | null;
  /** CU036: true when a pending Customer receipt PIN must be supplied. */
  deliveryProofRequired: boolean;
  /** Pickup and delivery codes are mandatory for this delivery (false = legacy). */
  handoffProofRequired: boolean;
  pickupLatitude: number | null;
  pickupLongitude: number | null;
  dropoffLatitude: number | null;
  dropoffLongitude: number | null;
  dropoffAddressText: string | null;
  /** COD amount still to collect (minor units decimal string); null once collected or non-COD. */
  expectedCodAmountMinor: string | null;
};

@Injectable()
export class DriverDeliveryService {
  private readonly logger = new Logger(DriverDeliveryService.name);

  constructor(
    private readonly deliveries: DeliveryRepository,
    private readonly drivers: DriverRepository,
    @Inject(DRIVER_LOCATION_STORE)
    private readonly locations: DriverLocationStore,
    private readonly config: ConfigService,
    private readonly codCollections: CodCollectionRepository,
    private readonly remuneration: DriverRemunerationService,
    private readonly notifications: NotificationService,
    private readonly pickupHandoffs: PickupHandoffService,
    private readonly deliveryProofs: DeliveryProofService,
    @Inject(forwardRef(() => RecipientPresenceService))
    private readonly recipientPresence: RecipientPresenceService,
    @Inject(forwardRef(() => TrackingGateway))
    private readonly trackingGateway: TrackingGateway,
  ) {}

  async getCurrent(
    accountId: string,
  ): Promise<DriverCurrentDeliveryView | null> {
    const context = await this.resolveActiveAssignment(accountId, false);
    if (!context) {
      return null;
    }
    const detail = await this.deliveries.findDeliveryDetail(context.orderId);
    if (!detail) {
      return null;
    }
    const deliveryProofRequired =
      (context.handoffProofRequired &&
        isDeliveryProofEligibleStatus(detail.status)) ||
      (await this.deliveryProofs.hasPendingProof(context.deliveryId));
    const payment = await this.deliveries.findPayment(context.orderId);
    const expectedCodAmountMinor =
      payment?.method === ORDER_PAYMENT_METHOD_COD &&
      payment.status === PAYMENT_STATUS_PENDING
        ? moneyMinorToDecimalString(payment.amountMinor)
        : null;
    return {
      assignmentId: context.assignmentId,
      deliveryId: context.deliveryId,
      orderId: context.orderId,
      orderReference: detail.orderReference,
      deliveryStatus: detail.status,
      orderStatus: detail.orderStatus,
      fulfillmentStatus: detail.fulfillmentStatus,
      assignmentStatus: context.assignmentStatus,
      allowedActions: allowedActionsForStatus(detail.status),
      pickedUpAt: detail.pickedUpAt,
      arrivedCustomerAt: detail.arrivedCustomerAt,
      deliveredAt: detail.deliveredAt,
      deliveryProofRequired,
      handoffProofRequired: context.handoffProofRequired,
      pickupLatitude: detail.pickup?.latitude ?? null,
      pickupLongitude: detail.pickup?.longitude ?? null,
      dropoffLatitude: detail.dropoff?.latitude ?? null,
      dropoffLongitude: detail.dropoff?.longitude ?? null,
      dropoffAddressText: detail.dropoff?.addressText ?? null,
      expectedCodAmountMinor,
    };
  }

  async performAction(
    accountId: string,
    action: DriverDeliveryAction,
    body?: ConfirmPickupBody,
    completeBody?: CompleteDeliveryBody,
  ): Promise<DriverCurrentDeliveryView> {
    if (action === DRIVER_DELIVERY_ACTION_CONFIRM_PICKUP) {
      return this.confirmPickup(accountId, body);
    }
    const context = await this.resolveActiveAssignment(accountId, true);
    if (!context) {
      throw driverDeliveryAssignmentNotActive();
    }
    const transition = transitionForAction(action);
    if (action === DRIVER_DELIVERY_ACTION_COMPLETE_DELIVERY) {
      return this.completeDelivery(context, transition, completeBody);
    }
    const moved = await this.deliveries.runInTransaction(async (tx) => {
      const locked = await this.deliveries.lockDelivery(context.deliveryId, tx);
      if (!locked) {
        throw driverDeliveryNotFound();
      }
      const accepted = await this.drivers.findOpenAcceptedAssignment(
        context.driverId,
        tx,
      );
      if (
        !accepted ||
        accepted.deliveryId !== context.deliveryId ||
        !isAcceptedAssignment(accepted.status, null)
      ) {
        throw driverDeliveryAssignmentNotActive();
      }
      if (locked.status !== transition.from) {
        throw driverDeliveryInvalidState();
      }
      if (actionRequiresArrivalLocation(action)) {
        await this.assertArrivalProximity(
          action,
          context.deliveryId,
          context.orderId,
          context.driverId,
        );
      }
      const transitioned = await this.deliveries.transitionIfStatus(
        {
          deliveryId: context.deliveryId,
          fromStatus: transition.from,
          toStatus: transition.to,
          eventType: transition.eventType,
          driverId: context.driverId,
          pickedUpAt: transition.timestampField === 'pickedUpAt',
          arrivedCustomerAt: transition.timestampField === 'arrivedCustomerAt',
        },
        tx,
      );
      if (
        transitioned &&
        action === DRIVER_DELIVERY_ACTION_ARRIVE_PICKUP &&
        locked.handoffProofRequired
      ) {
        await this.pickupHandoffs.issueOnArrival(context.deliveryId, tx);
      }
      return transitioned;
    });
    if (!moved) {
      throw driverDeliveryInvalidState();
    }
    const current = await this.getCurrent(accountId);
    if (!current) {
      throw driverDeliveryNotFound();
    }
    return current;
  }

  async confirmPickup(
    accountId: string,
    body?: ConfirmPickupBody,
  ): Promise<DriverCurrentDeliveryView> {
    const context = await this.resolveActiveAssignment(accountId, true);
    if (!context) {
      throw driverDeliveryAssignmentNotActive();
    }
    if (
      await this.pickupHandoffs.isAlreadyConfirmed(
        context.deliveryId,
        context.assignmentId,
        context.driverId,
      )
    ) {
      await this.issueDeliveryCodeAfterPickup(context.deliveryId);
      const current = await this.getCurrent(accountId);
      if (!current) {
        throw driverDeliveryNotFound();
      }
      return current;
    }
    const outcome = await this.pickupHandoffs.verifyForConfirmPickup({
      deliveryId: context.deliveryId,
      driverId: context.driverId,
      assignmentId: context.assignmentId,
      assignmentVersion: context.assignmentVersion,
      body,
    });
    if (outcome === 'verified') {
      await this.issueDeliveryCodeAfterPickup(context.deliveryId);
      const current = await this.getCurrent(accountId);
      if (!current) {
        throw driverDeliveryNotFound();
      }
      return current;
    }
    const transition = transitionForAction(DRIVER_DELIVERY_ACTION_CONFIRM_PICKUP);
    const moved = await this.deliveries.runInTransaction(async (tx) => {
      const locked = await this.deliveries.lockDelivery(context.deliveryId, tx);
      if (!locked) {
        throw driverDeliveryNotFound();
      }
      const accepted = await this.drivers.findOpenAcceptedAssignment(
        context.driverId,
        tx,
      );
      if (
        !accepted ||
        accepted.deliveryId !== context.deliveryId ||
        !isAcceptedAssignment(accepted.status, null)
      ) {
        throw driverDeliveryAssignmentNotActive();
      }
      if (locked.status !== transition.from) {
        throw driverDeliveryInvalidState();
      }
      if (locked.handoffProofRequired) {
        throw pickupHandoffCodeInvalid();
      }
      return this.deliveries.transitionIfStatus(
        {
          deliveryId: context.deliveryId,
          fromStatus: transition.from,
          toStatus: transition.to,
          eventType: transition.eventType,
          driverId: context.driverId,
          pickedUpAt: transition.timestampField === 'pickedUpAt',
        },
        tx,
      );
    });
    if (!moved) {
      throw driverDeliveryInvalidState();
    }
    const current = await this.getCurrent(accountId);
    if (!current) {
      throw driverDeliveryNotFound();
    }
    return current;
  }

  private async completeDelivery(
    context: {
      driverId: string;
      assignmentId: string;
      assignmentVersion: number;
      deliveryId: string;
      orderId: string;
      handoffProofRequired: boolean;
    },
    transition: ReturnType<typeof transitionForAction>,
    completeBody?: CompleteDeliveryBody,
  ): Promise<DriverCurrentDeliveryView> {
    // CU036: verify delivery proof when pending; body-optional for legacy deliveries
    const proofOutcome = await this.deliveryProofs.verifyForCompleteDelivery({
      deliveryId: context.deliveryId,
      assignmentId: context.assignmentId,
      assignmentVersion: context.assignmentVersion,
      body: completeBody,
    });

    const earning = await this.deliveries.runInTransaction(async (tx) => {
      const locked = await this.deliveries.lockDelivery(context.deliveryId, tx);
      if (!locked) {
        throw driverDeliveryNotFound();
      }
      const accepted = await this.drivers.findOpenAcceptedAssignment(
        context.driverId,
        tx,
      );
      if (
        !accepted ||
        accepted.id !== context.assignmentId ||
        !isAcceptedAssignment(accepted.status, null)
      ) {
        throw driverDeliveryAssignmentNotActive();
      }
      if (locked.status !== transition.from) {
        throw driverDeliveryInvalidState();
      }
      if (locked.handoffProofRequired && proofOutcome !== 'verified') {
        throw deliveryProofRequiredError();
      }
      const order = await this.deliveries.lockOrder(context.orderId, tx);
      if (!order || order.status !== ORDER_STATUS_ACTIVE) {
        throw driverDeliveryInvalidState();
      }
      const payment = await this.deliveries.lockPayment(context.orderId, tx);
      if (!payment) {
        throw driverDeliveryPaymentNotReady();
      }
      if (payment.method === ORDER_PAYMENT_METHOD_COD) {
        const collection = await this.codCollections.findByOrderId(
          context.orderId,
          tx,
        );
        const snapshot = await this.deliveries.findSnapshotCustomerPayable(
          context.orderId,
          tx,
        );
        if (
          !collection ||
          !snapshot ||
          snapshot.currency !== COD_CURRENCY_DZD ||
          collection.status !== COD_COLLECTION_STATUS_COLLECTED ||
          payment.status !== PAYMENT_STATUS_SUCCEEDED ||
          collection.driverId !== context.driverId ||
          collection.collectedAmountMinor !== collection.expectedAmountMinor ||
          collection.collectedAmountMinor !== payment.amountMinor ||
          collection.collectedAmountMinor !== snapshot.customerPayableMinor
        ) {
          throw driverDeliveryCodCompletionNotReady();
        }
      } else if (
        payment.method !== ORDER_PAYMENT_METHOD_ELECTRONIC ||
        payment.status !== PAYMENT_STATUS_SUCCEEDED
      ) {
        throw driverDeliveryPaymentNotReady();
      }
      const now = pgNow();
      const moved = await this.deliveries.transitionIfStatus(
        {
          deliveryId: context.deliveryId,
          fromStatus: transition.from,
          toStatus: transition.to,
          eventType: transition.eventType,
          driverId: context.driverId,
          deliveredAt: true,
          occurredAt: now,
        },
        tx,
      );
      if (!moved) {
        throw driverDeliveryInvalidState();
      }
      const released = await this.deliveries.releaseAcceptedAssignment(
        context.assignmentId,
        tx,
        now,
      );
      if (!released) {
        throw driverDeliveryAssignmentNotActive();
      }
      const completed = await this.deliveries.completeActiveOrder(
        context.orderId,
        context.driverId,
        tx,
        now,
      );
      if (!completed) {
        throw driverDeliveryInvalidState();
      }
      const earning = await this.remuneration.createForCompletedDelivery(
        {
          deliveryId: context.deliveryId,
          orderId: context.orderId,
          driverId: context.driverId,
          occurredAt: now,
        },
        tx,
      );
      const availability = await this.drivers.findAvailability(
        context.driverId,
        tx,
      );
      if (
        availability?.status ===
        DRIVER_AVAILABILITY_OFFLINE_AFTER_CURRENT_DELIVERY
      ) {
        await this.drivers.setAvailabilityStatus(
          context.driverId,
          DRIVER_AVAILABILITY_OFFLINE_AFTER_CURRENT_DELIVERY,
          DRIVER_AVAILABILITY_OFFLINE,
          tx,
        );
      }
      return earning;
    });
    const detail = await this.deliveries.findDeliveryDetail(context.orderId);
    if (!detail) {
      throw driverDeliveryNotFound();
    }
    const matching = await this.deliveries.findMatchingContext(
      context.deliveryId,
    );
    if (matching) {
      await this.notifications.notifyDeliveryCompleted({
        orderId: context.orderId,
        customerId: matching.customerId,
        publicReference: matching.publicReference,
      });
    }
    await this.notifications.notifyDriverEarningCreated({
      earningId: earning.id,
      driverId: context.driverId,
    });
    await this.endRecipientPresence(context.orderId, 'COMPLETED');
    return {
      assignmentId: context.assignmentId,
      deliveryId: context.deliveryId,
      orderId: context.orderId,
      orderReference: detail.orderReference,
      deliveryStatus: detail.status,
      orderStatus: detail.orderStatus,
      fulfillmentStatus: detail.fulfillmentStatus,
      assignmentStatus: 'RELEASED',
      allowedActions: [],
      pickedUpAt: detail.pickedUpAt,
      arrivedCustomerAt: detail.arrivedCustomerAt,
      deliveredAt: detail.deliveredAt,
      deliveryProofRequired: false,
      handoffProofRequired: context.handoffProofRequired,
      pickupLatitude: detail.pickup?.latitude ?? null,
      pickupLongitude: detail.pickup?.longitude ?? null,
      dropoffLatitude: detail.dropoff?.latitude ?? null,
      dropoffLongitude: detail.dropoff?.longitude ?? null,
      dropoffAddressText: detail.dropoff?.addressText ?? null,
      expectedCodAmountMinor: null,
    };
  }

  private async assertArrivalProximity(
    action: DriverDeliveryAction,
    deliveryId: string,
    orderId: string,
    driverId: string,
  ): Promise<void> {
    const matching = await this.deliveries.findMatchingContext(deliveryId);
    const fallback = matching
      ? null
      : await this.deliveries.findDeliveryDetail(orderId);
    const target = matching
      ? action === DRIVER_DELIVERY_ACTION_ARRIVE_PICKUP
        ? matching.pickup
        : matching.dropoff
      : fallback
        ? action === DRIVER_DELIVERY_ACTION_ARRIVE_PICKUP
          ? fallback.pickup
          : fallback.dropoff
        : null;
    if (!target) {
      throw driverDeliveryNotFound();
    }
    const radiusMeters = this.config.get<number>(
      action === DRIVER_DELIVERY_ACTION_ARRIVE_PICKUP
        ? 'driverDelivery.pickupRadiusMeters'
        : 'driverDelivery.dropoffRadiusMeters',
      action === DRIVER_DELIVERY_ACTION_ARRIVE_PICKUP
        ? DRIVER_DELIVERY_PICKUP_RADIUS_METERS
        : DRIVER_DELIVERY_DROPOFF_RADIUS_METERS,
    );
    const maxAgeMs = this.config.get<number>(
      'matching.locationMaxAgeMs',
      45_000,
    );
    const location = await this.locations.get(driverId);
    const decision = decideArrivalLocation({
      location,
      targetLatitude: target.latitude,
      targetLongitude: target.longitude,
      maxAgeMs,
      radiusMeters,
    });
    if (decision === 'missing') {
      throw driverDeliveryLocationRequired();
    }
    if (decision === 'stale') {
      throw driverDeliveryLocationStale();
    }
    if (decision === 'too_far') {
      throw action === DRIVER_DELIVERY_ACTION_ARRIVE_CUSTOMER
        ? driverDeliveryNotNearDropoff()
        : driverDeliveryNotNearPickup();
    }
  }

  private async resolveActiveAssignment(
    accountId: string,
    required: boolean,
  ): Promise<{
    driverId: string;
    assignmentId: string;
    assignmentVersion: number;
    deliveryId: string;
    orderId: string;
    assignmentStatus: string;
    handoffProofRequired: boolean;
  } | null> {
    const profile = await this.drivers.findProfileByAccountId(accountId);
    if (!profile) {
      if (required) {
        throw driverDeliveryActionNotAllowed();
      }
      return null;
    }
    const accepted = await this.drivers.findOpenAcceptedAssignment(profile.id);
    if (!accepted || !isAcceptedAssignment(accepted.status, null)) {
      if (required) {
        throw driverDeliveryAssignmentNotActive();
      }
      return null;
    }
    const delivery = await this.deliveries.findDeliveryById(
      accepted.deliveryId,
    );
    if (!delivery) {
      if (required) {
        throw driverDeliveryNotFound();
      }
      return null;
    }
    return {
      driverId: profile.id,
      assignmentId: accepted.id,
      assignmentVersion: accepted.version,
      deliveryId: delivery.id,
      orderId: delivery.orderId,
      assignmentStatus: accepted.status,
      handoffProofRequired: delivery.handoffProofRequired,
    };
  }

  /**
   * Pickup is already committed; a failure here must not be reported as a
   * pickup failure. complete-delivery and the Customer code screen both issue
   * the code if it is still missing.
   */
  private async issueDeliveryCodeAfterPickup(
    deliveryId: string,
  ): Promise<void> {
    try {
      await this.deliveryProofs.issueOnPickup(deliveryId);
    } catch (error) {
      this.logger.warn(
        `Delivery code issue after pickup failed for delivery ${deliveryId}: ${
          error instanceof Error ? error.name : 'unknown'
        }`,
      );
    }
  }

  private async endRecipientPresence(
    orderId: string,
    reason: 'COMPLETED' | 'CANCELLED' | 'REASSIGNED',
  ): Promise<void> {
    try {
      const room = await this.recipientPresence.endForOrder(orderId, reason);
      if (room) {
        this.trackingGateway.emitRecipientPresenceEnded(room, orderId, reason);
      }
    } catch {
      // Presence cleanup is best-effort; Delivery completion remains authoritative.
    }
  }
}
