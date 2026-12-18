/**
 * CU036 Unit tests for DeliveryProofService.
 * Covers: wrong code, expired, locked, reuse (already consumed), cross-assignment.
 */

import { DeliveryProofService } from './delivery-proof.service';
import { DELIVERY_PROOF_ERROR_CODES } from '../domain/delivery-proof.errors';
import {
  hashDeliveryProofCode,
  sealDeliveryProofCode,
  DELIVERY_PROOF_STATUS_LOCKED,
  DELIVERY_PROOF_STATUS_PENDING,
  DELIVERY_PROOF_STATUS_CONSUMED,
} from '../domain/delivery-proof.types';

const SECRET = 'test-delivery-proof-secret-32ch!';
const ACCOUNT = '11111111-1111-7111-8111-111111111111';
const ORDER_ID = '55555555-5555-7555-8555-555555555555';
const DELIVERY_ID = 'dddddddd-dddd-7ddd-8ddd-dddddddddddd';
const ASSIGNMENT_ID = 'aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa';
const PROFILE_ID = 'pppppppp-pppp-7ppp-8ppp-pppppppppppp';

function proofRecord(overrides: Record<string, unknown> = {}) {
  const code = '7391';
  return {
    deliveryId: DELIVERY_ID,
    assignmentId: ASSIGNMENT_ID,
    assignmentVersion: 1,
    codeHash: hashDeliveryProofCode(SECRET, code),
    codeSealed: sealDeliveryProofCode(SECRET, code),
    status: DELIVERY_PROOF_STATUS_PENDING,
    attemptCount: 0,
    maxAttempts: 5,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    lockedUntil: null,
    verifiedAt: null,
    ...overrides,
  };
}

describe('DeliveryProofService', () => {
  let deliveries: Record<string, jest.Mock>;
  let proofs: Record<string, jest.Mock>;
  let config: { get: jest.Mock };
  let service: DeliveryProofService;

  beforeEach(() => {
    deliveries = {
      runInTransaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({}),
      ),
      lockDelivery: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        orderId: ORDER_ID,
        status: 'ARRIVED_CUSTOMER',
      }),
      findProfileIdByAccountId: jest.fn().mockResolvedValue(PROFILE_ID),
      findOrderRecord: jest.fn().mockResolvedValue({
        id: ORDER_ID,
        customerId: PROFILE_ID,
        merchantBranchId: 'branch-1',
        status: 'ACTIVE',
        fulfillmentStatus: 'READY',
        publicReference: 'REF-001',
      }),
      findDeliveryIdByOrderId: jest.fn().mockResolvedValue(DELIVERY_ID),
      findDeliveryById: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        orderId: ORDER_ID,
        status: 'ARRIVED_CUSTOMER',
      }),
      findOpenAcceptedAssignmentForDelivery: jest.fn().mockResolvedValue({
        id: ASSIGNMENT_ID,
        driverId: 'driver-1',
        version: 1,
        status: 'ACCEPTED',
        releasedAt: null,
      }),
    };
    proofs = {
      findPending: jest.fn().mockResolvedValue(null),
      invalidate: jest.fn().mockResolvedValue(undefined),
      issue: jest.fn().mockImplementation((input: Record<string, unknown>) =>
        Promise.resolve(
          proofRecord({
            codeHash: input.codeHash as string,
            codeSealed: input.codeSealed as string,
            expiresAt: input.expiresAt as string,
          }),
        ),
      ),
      markExpired: jest.fn().mockResolvedValue(undefined),
      unlockIfDue: jest.fn().mockResolvedValue(null),
      incrementAttemptsAndMaybeLock: jest.fn().mockResolvedValue(
        proofRecord({ attemptCount: 1 }),
      ),
      consumeConditional: jest.fn().mockResolvedValue(true),
      hasPendingProof: jest.fn().mockResolvedValue(false),
      isConsumedForAssignment: jest.fn().mockResolvedValue(false),
      hasLapsedCode: jest.fn().mockResolvedValue(false),
    };
    config = {
      get: jest.fn((key: string) =>
        key === 'auth.otpHmacSecret' ? SECRET : '',
      ),
    };
    service = new DeliveryProofService(
      deliveries as never,
      proofs as never,
      config as never,
    );
  });

  // ---------------------------------------------------------------------------
  // getOrIssueForCustomer
  // ---------------------------------------------------------------------------

  it('issues a new proof and returns plaintext code (no hash/sealed in response)', async () => {
    const view = await service.getOrIssueForCustomer(ACCOUNT, ORDER_ID);
    expect(view.deliveryCode).toMatch(/^\d{4}$/);
    expect(view.status).toBe(DELIVERY_PROOF_STATUS_PENDING);
    expect(view.assignmentId).toBe(ASSIGNMENT_ID);
    expect(view.attemptsRemaining).toBe(5);
    // No secrets in response
    expect(JSON.stringify(view)).not.toContain('codeHash');
    expect(JSON.stringify(view)).not.toContain('codeSealed');
  });

  it('reuses an existing pending proof for the same assignment (unseal re-display)', async () => {
    const existing = proofRecord();
    proofs.findPending.mockResolvedValue(existing);
    const view = await service.getOrIssueForCustomer(ACCOUNT, ORDER_ID);
    expect(view.deliveryCode).toBe('7391');
    expect(proofs.issue).not.toHaveBeenCalled();
  });

  it('rejects issuance when delivery status is not proof-eligible', async () => {
    deliveries.findDeliveryById.mockResolvedValue({
      id: DELIVERY_ID,
      orderId: ORDER_ID,
      status: 'AT_PICKUP',
    });
    await expect(
      service.getOrIssueForCustomer(ACCOUNT, ORDER_ID),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_INVALID_STATE,
    });
  });

  it('rejects issuance when no open assignment exists', async () => {
    deliveries.findOpenAcceptedAssignmentForDelivery.mockResolvedValue(null);
    await expect(
      service.getOrIssueForCustomer(ACCOUNT, ORDER_ID),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_INVALID_STATE,
    });
  });

  // ---------------------------------------------------------------------------
  // regenerateForCustomer
  // ---------------------------------------------------------------------------

  it('regenerate invalidates existing pending and issues a new code', async () => {
    proofs.findPending.mockResolvedValue(proofRecord());
    await service.regenerateForCustomer(ACCOUNT, ORDER_ID);
    expect(proofs.invalidate).toHaveBeenCalledWith(DELIVERY_ID);
    expect(proofs.issue).toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------------
  // verifyForCompleteDelivery
  // ---------------------------------------------------------------------------

  it('returns legacy when no pending proof exists', async () => {
    const outcome = await service.verifyForCompleteDelivery({
      deliveryId: DELIVERY_ID,
      assignmentId: ASSIGNMENT_ID,
      assignmentVersion: 1,
    });
    expect(outcome).toBe('legacy');
  });

  it('throws DELIVERY_PROOF_REQUIRED when proof exists but no code sent', async () => {
    proofs.findPending.mockResolvedValue(proofRecord());
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        // body omitted
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_REQUIRED,
    });
  });

  it('verifies correct code and returns verified', async () => {
    proofs.findPending.mockResolvedValue(proofRecord());
    const outcome = await service.verifyForCompleteDelivery({
      deliveryId: DELIVERY_ID,
      assignmentId: ASSIGNMENT_ID,
      assignmentVersion: 1,
      body: {
        deliveryCode: '7391',
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
      },
    });
    expect(outcome).toBe('verified');
    expect(proofs.consumeConditional).toHaveBeenCalled();
  });

  it('throws CODE_INVALID on wrong code and increments attempts', async () => {
    proofs.findPending.mockResolvedValue(proofRecord());
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '0000',
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_CODE_INVALID,
    });
    expect(proofs.incrementAttemptsAndMaybeLock).toHaveBeenCalled();
  });

  it('throws EXPIRED when expiresAt is in the past', async () => {
    proofs.findPending.mockResolvedValue(
      proofRecord({ expiresAt: '2020-01-01T00:00:00.000Z' }),
    );
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '7391',
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_EXPIRED,
    });
  });

  it('throws LOCKED when proof is locked and lock window has not passed', async () => {
    proofs.findPending.mockResolvedValue(
      proofRecord({
        status: DELIVERY_PROOF_STATUS_LOCKED,
        lockedUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      }),
    );
    // unlockIfDue returns locked meta (lock still active)
    proofs.unlockIfDue.mockResolvedValue(
      proofRecord({
        status: DELIVERY_PROOF_STATUS_LOCKED,
        lockedUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      }),
    );
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '7391',
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_LOCKED,
    });
  });

  it('throws ASSIGNMENT_CONFLICT when body assignmentVersion does not match challenge', async () => {
    proofs.findPending.mockResolvedValue(proofRecord({ assignmentVersion: 2 }));
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '7391',
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_ASSIGNMENT_CONFLICT,
    });
  });

  it('throws ASSIGNMENT_CONFLICT when body assignmentId differs from context', async () => {
    proofs.findPending.mockResolvedValue(proofRecord());
    const differentAssignment = 'cccccccc-cccc-7ccc-8ccc-cccccccccccc';
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '7391',
          assignmentId: differentAssignment, // body mis-states assignment
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_ASSIGNMENT_CONFLICT,
    });
  });

  it('throws CODE_INVALID on 5th wrong attempt and transitions to LOCKED', async () => {
    proofs.findPending.mockResolvedValue(proofRecord({ attemptCount: 4 }));
    // On the 5th wrong attempt, incrementAttemptsAndMaybeLock returns LOCKED
    proofs.incrementAttemptsAndMaybeLock.mockResolvedValue(
      proofRecord({
        attemptCount: 5,
        status: DELIVERY_PROOF_STATUS_LOCKED,
        lockedUntil: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      }),
    );
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '0000',
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_LOCKED,
    });
  });

  it('detects reuse — consumeConditional returning false yields ASSIGNMENT_CONFLICT', async () => {
    proofs.findPending.mockResolvedValue(proofRecord());
    proofs.consumeConditional.mockResolvedValue(false);
    await expect(
      service.verifyForCompleteDelivery({
        deliveryId: DELIVERY_ID,
        assignmentId: ASSIGNMENT_ID,
        assignmentVersion: 1,
        body: {
          deliveryCode: '7391',
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        },
      }),
    ).rejects.toMatchObject({
      code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_ASSIGNMENT_CONFLICT,
    });
  });

  // ---------------------------------------------------------------------------
  // hasPendingProof gate
  // ---------------------------------------------------------------------------

  it('hasPendingProof returns false when no pending proof', async () => {
    proofs.hasPendingProof.mockResolvedValue(false);
    await expect(service.hasPendingProof(DELIVERY_ID)).resolves.toBe(false);
  });

  it('hasPendingProof returns true when proof pending', async () => {
    proofs.hasPendingProof.mockResolvedValue(true);
    await expect(service.hasPendingProof(DELIVERY_ID)).resolves.toBe(true);
  });

  describe('proof-required deliveries', () => {
    const verifyInput = {
      deliveryId: DELIVERY_ID,
      assignmentId: ASSIGNMENT_ID,
      assignmentVersion: 1,
    };

    beforeEach(() => {
      const required = {
        id: DELIVERY_ID,
        orderId: ORDER_ID,
        status: 'ARRIVED_CUSTOMER',
        handoffProofRequired: true,
      };
      deliveries.findDeliveryById.mockResolvedValue(required);
      deliveries.lockDelivery.mockResolvedValue({
        ...required,
        status: 'PICKED_UP',
      });
    });

    it('issues the code on pickup without returning it', async () => {
      await expect(service.issueOnPickup(DELIVERY_ID)).resolves.toBeUndefined();
      expect(proofs.issue).toHaveBeenCalledTimes(1);
      expect(proofs.issue).toHaveBeenCalledWith(
        expect.objectContaining({
          deliveryId: DELIVERY_ID,
          assignmentId: ASSIGNMENT_ID,
          assignmentVersion: 1,
        }),
        expect.anything(),
      );
    });

    it('keeps a code the Customer already opened for this assignment', async () => {
      proofs.findPending.mockResolvedValue(proofRecord());
      await service.issueOnPickup(DELIVERY_ID);
      expect(proofs.issue).not.toHaveBeenCalled();
      expect(proofs.invalidate).not.toHaveBeenCalled();
    });

    it('does not issue on pickup for legacy deliveries', async () => {
      deliveries.lockDelivery.mockResolvedValue({
        id: DELIVERY_ID,
        orderId: ORDER_ID,
        status: 'PICKED_UP',
        handoffProofRequired: false,
      });
      await service.issueOnPickup(DELIVERY_ID);
      expect(proofs.issue).not.toHaveBeenCalled();
    });

    it('blocks completion when no code exists: issues one and requires it', async () => {
      await expect(
        service.verifyForCompleteDelivery({
          ...verifyInput,
          body: {
            deliveryCode: '7391',
            assignmentId: ASSIGNMENT_ID,
            assignmentVersion: 1,
          },
        }),
      ).rejects.toMatchObject({
        code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_REQUIRED,
      });
      expect(proofs.issue).toHaveBeenCalledTimes(1);
      expect(proofs.consumeConditional).not.toHaveBeenCalled();
      expect(proofs.incrementAttemptsAndMaybeLock).not.toHaveBeenCalled();
    });

    it('reports a lapsed code as expired instead of issuing a new one', async () => {
      proofs.hasLapsedCode.mockResolvedValue(true);
      await expect(
        service.verifyForCompleteDelivery(verifyInput),
      ).rejects.toMatchObject({
        code: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_EXPIRED,
      });
      expect(proofs.issue).not.toHaveBeenCalled();
    });

    it('accepts a retry after this assignment already consumed its code', async () => {
      proofs.isConsumedForAssignment.mockResolvedValue(true);
      await expect(
        service.verifyForCompleteDelivery(verifyInput),
      ).resolves.toBe('verified');
      expect(proofs.issue).not.toHaveBeenCalled();
    });

    it('rejects completion before pickup with a Driver-known error', async () => {
      deliveries.findDeliveryById.mockResolvedValue({
        id: DELIVERY_ID,
        orderId: ORDER_ID,
        status: 'AT_PICKUP',
        handoffProofRequired: true,
      });
      await expect(
        service.verifyForCompleteDelivery(verifyInput),
      ).rejects.toMatchObject({ code: 'DRIVER_DELIVERY_INVALID_STATE' });
      expect(proofs.issue).not.toHaveBeenCalled();
    });

    it('keeps legacy deliveries code-optional when no code was issued', async () => {
      deliveries.findDeliveryById.mockResolvedValue({
        id: DELIVERY_ID,
        orderId: ORDER_ID,
        status: 'ARRIVED_CUSTOMER',
        handoffProofRequired: false,
      });
      await expect(
        service.verifyForCompleteDelivery(verifyInput),
      ).resolves.toBe('legacy');
    });
  });
});
