import { RecipientPresenceService } from './recipient-presence.service';
import { RecipientPresenceError } from '../domain/recipient-presence.errors';

describe('RecipientPresenceService', () => {
  const ORDER = '11111111-1111-1111-1111-111111111111';
  const ACCOUNT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const PROFILE = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const DELIVERY = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const ASSIGNMENT = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  const DRIVER = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';

  function build() {
    const store = {
      getSession: jest.fn().mockResolvedValue(null),
      saveSession: jest.fn().mockResolvedValue(undefined),
      deleteSession: jest.fn().mockResolvedValue(undefined),
      markEnded: jest.fn().mockResolvedValue(undefined),
      getEndedReason: jest.fn().mockResolvedValue(null),
      getSample: jest.fn().mockResolvedValue(null),
      upsertSampleIfNewer: jest.fn(),
      consumeRateLimit: jest.fn().mockResolvedValue(true),
      defaultSessionTtlMs: jest.fn().mockReturnValue(900_000),
    };
    const deliveries = {
      getCustomerDelivery: jest.fn().mockResolvedValue({
        id: DELIVERY,
        orderId: ORDER,
        status: 'IN_TRANSIT',
      }),
    };
    const deliveryRows = {
      findProfileIdByAccountId: jest.fn().mockResolvedValue(PROFILE),
      findOrderRecord: jest.fn().mockResolvedValue({
        id: ORDER,
        customerId: PROFILE,
      }),
      findOpenAcceptedAssignmentForDelivery: jest.fn().mockResolvedValue({
        id: ASSIGNMENT,
        driverId: DRIVER,
        status: 'ACCEPTED',
        releasedAt: null,
      }),
      findDeliveryById: jest.fn().mockResolvedValue({
        id: DELIVERY,
        orderId: ORDER,
        status: 'IN_TRANSIT',
      }),
    };
    const drivers = {
      findProfileByAccountId: jest.fn().mockResolvedValue({ id: DRIVER }),
      findOpenAcceptedAssignment: jest.fn().mockResolvedValue({
        id: ASSIGNMENT,
        deliveryId: DELIVERY,
        status: 'ACCEPTED',
        releasedAt: null,
      }),
    };
    const config = {
      get: jest.fn((key: string, fallback?: number) => {
        if (key === 'recipientPresence.maxAccuracyMeters') return 100;
        if (key === 'recipientPresence.locationMaxAgeMs') return 45_000;
        return fallback;
      }),
    };
    const service = new RecipientPresenceService(
      store as never,
      deliveries as never,
      deliveryRows as never,
      drivers as never,
      config as never,
    );
    return { service, store, deliveries, deliveryRows, drivers };
  }

  it('starts a session for eligible post-pickup delivery', async () => {
    const { service, store } = build();
    const snap = await service.startForCustomer(ACCOUNT, ORDER);
    expect(store.saveSession).toHaveBeenCalled();
    expect(snap.status).toBe('ACTIVE');
    expect(snap.viewerDriverId).toBe(DRIVER);
    expect(snap.assignmentId).toBe(ASSIGNMENT);
  });

  it('rejects start before pickup', async () => {
    const { service, deliveries } = build();
    deliveries.getCustomerDelivery.mockResolvedValue({
      id: DELIVERY,
      orderId: ORDER,
      status: 'AT_PICKUP',
    });
    await expect(service.startForCustomer(ACCOUNT, ORDER)).rejects.toBeInstanceOf(
      RecipientPresenceError,
    );
  });

  it('rate-limits publish', async () => {
    const { service, store } = build();
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    store.getSession.mockResolvedValue({
      orderId: ORDER,
      deliveryId: DELIVERY,
      assignmentId: ASSIGNMENT,
      customerProfileId: PROFILE,
      viewerDriverId: DRIVER,
      startedAt: new Date().toISOString(),
      expiresAt,
    });
    store.consumeRateLimit.mockResolvedValue(false);
    await expect(
      service.publishFromCustomer(ACCOUNT, ORDER, {
        latitude: 35.18,
        longitude: -0.63,
        accuracyMeters: 20,
      }),
    ).rejects.toMatchObject({ code: 'RECIPIENT_PRESENCE_RATE_LIMITED' });
  });

  it('hides presence from foreign driver bootstrap', async () => {
    const { service, drivers } = build();
    drivers.findProfileByAccountId.mockResolvedValue({
      id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
    });
    drivers.findOpenAcceptedAssignment.mockResolvedValue(null);
    await expect(service.snapshotForAssignedDriver(ACCOUNT)).rejects.toBeInstanceOf(
      RecipientPresenceError,
    );
  });

  it('ends session and clears samples', async () => {
    const { service, store } = build();
    store.getSession.mockResolvedValue({
      orderId: ORDER,
      deliveryId: DELIVERY,
      assignmentId: ASSIGNMENT,
      customerProfileId: PROFILE,
      viewerDriverId: DRIVER,
      startedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    const room = await service.endForOrder(ORDER, 'COMPLETED');
    expect(store.deleteSession).toHaveBeenCalledWith(ORDER, ASSIGNMENT);
    expect(store.markEnded).toHaveBeenCalledWith(ORDER, 'COMPLETED');
    expect(room).toContain(ORDER);
    expect(room).toContain(DRIVER);
  });
});
