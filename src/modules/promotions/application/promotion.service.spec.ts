import { PromotionService } from './promotion.service';
import { PROMOTION_ERROR_CODES } from '../domain/promotion.errors';
import { PROMOTION_TYPE_MERCHANT_RATE_BPS } from '../domain/promotion.types';

describe('PromotionService', () => {
  let repo: {
    findByNormalizedCode: jest.Mock;
    findById: jest.Mock;
    createPromotion: jest.Mock;
    setActive: jest.Mock;
    setCustomerDiscovery: jest.Mock;
    listDiscoverableCandidates: jest.Mock;
    findCustomerProfileIdByAccountId: jest.Mock;
    lockPromotion: jest.Mock;
    countRedemptionsForOrder: jest.Mock;
    createRedemption: jest.Mock;
    listRedemptionsForOrder: jest.Mock;
  };
  let service: PromotionService;
  const tx = { query: jest.fn() };

  beforeEach(() => {
    repo = {
      findByNormalizedCode: jest.fn(),
      findById: jest.fn(),
      createPromotion: jest.fn(),
      setActive: jest.fn(),
      setCustomerDiscovery: jest.fn(),
      listDiscoverableCandidates: jest.fn().mockResolvedValue([]),
      findCustomerProfileIdByAccountId: jest.fn().mockResolvedValue('cust-1'),
      lockPromotion: jest.fn().mockResolvedValue(undefined),
      countRedemptionsForOrder: jest.fn().mockResolvedValue(0),
      createRedemption: jest.fn(),
      listRedemptionsForOrder: jest.fn().mockResolvedValue([]),
    };
    service = new PromotionService(repo as never);
  });

  const promo = {
    id: 'promo-1',
    code: 'SAVE10',
    type: PROMOTION_TYPE_MERCHANT_RATE_BPS,
    value: 1000,
    startsAt: '2020-01-01T00:00:00.000Z',
    endsAt: '2099-01-01T00:00:00.000Z',
    active: true,
    customerDiscoverable: false,
    customerLabel: null,
    createdAt: '2020-01-01T00:00:00.000Z',
    updatedAt: '2020-01-01T00:00:00.000Z',
  };

  it('evaluates preview without creating a redemption', async () => {
    repo.findByNormalizedCode.mockResolvedValue(promo);
    const decision = await service.evaluateForPreview({
      code: 'save10',
      eligibleBaseMinor: 10000,
      decisionAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(decision.discountAmountMinor).toBe(1000);
    expect(repo.createRedemption).not.toHaveBeenCalled();
  });

  it('redeems atomically with lock and one redemption', async () => {
    repo.findByNormalizedCode.mockResolvedValue(promo);
    repo.findById.mockResolvedValue(promo);
    repo.createRedemption.mockResolvedValue({
      id: 'red-1',
      promotionId: promo.id,
      customerId: 'cust-1',
      orderId: 'ord-1',
      discountAmountMinor: 1000,
      fundedBy: 'MERCHANT',
      redeemedAt: '2026-01-01T00:00:00.000Z',
    });
    const result = await service.redeemForOrder(
      {
        code: 'SAVE10',
        eligibleBaseMinor: 10000,
        decisionAt: new Date('2026-01-01T00:00:00.000Z'),
        customerId: 'cust-1',
        orderId: 'ord-1',
      },
      tx,
    );
    expect(repo.lockPromotion).toHaveBeenCalledWith(promo.id, tx);
    expect(result.redemption.id).toBe('red-1');
    expect(repo.createRedemption).toHaveBeenCalledTimes(1);
  });

  it('rejects stacking when order already has a redemption', async () => {
    repo.countRedemptionsForOrder.mockResolvedValue(1);
    await expect(
      service.redeemForOrder(
        {
          code: 'SAVE10',
          eligibleBaseMinor: 10000,
          decisionAt: new Date('2026-01-01T00:00:00.000Z'),
          customerId: 'cust-1',
          orderId: 'ord-1',
        },
        tx,
      ),
    ).rejects.toMatchObject({
      code: PROMOTION_ERROR_CODES.PROMOTION_STACKING_UNSUPPORTED,
    });
  });

  it('fails closed when code is unknown', async () => {
    repo.findByNormalizedCode.mockResolvedValue(null);
    await expect(
      service.evaluateForPreview({
        code: 'MISSING',
        eligibleBaseMinor: 1000,
        decisionAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({
      code: PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
    });
  });

  it('lists discoverable promotions without creating a redemption', async () => {
    repo.listDiscoverableCandidates.mockResolvedValue([
      { ...promo, customerDiscoverable: true, customerLabel: 'Offre' },
    ]);
    const listed = await service.listDiscoverableForCustomer(
      'acc-1',
      new Date('2026-01-01T00:00:00.000Z'),
    );
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.discountKind).toBe('RATE_BPS');
    expect(listed.items[0]?.value).toBe(1000);
    expect(listed.items[0]).not.toHaveProperty('type');
    expect(repo.createRedemption).not.toHaveBeenCalled();
    expect(repo.lockPromotion).not.toHaveBeenCalled();
  });

  // C04 — Truthful eligibility tests
  describe('C04 eligible, upcoming, expired discovery', () => {
    const NOW = new Date('2026-06-15T12:00:00.000Z');

    const eligiblePromo = {
      ...promo,
      id: 'eligible-1',
      customerDiscoverable: true,
      startsAt: '2026-01-01T00:00:00.000Z',
      endsAt: '2099-01-01T00:00:00.000Z',
    };
    const upcomingPromo = {
      ...promo,
      id: 'upcoming-1',
      customerDiscoverable: true,
      startsAt: '2027-01-01T00:00:00.000Z',
      endsAt: '2099-01-01T00:00:00.000Z',
    };
    const expiredPromo = {
      ...promo,
      id: 'expired-1',
      customerDiscoverable: true,
      startsAt: '2020-01-01T00:00:00.000Z',
      endsAt: '2025-01-01T00:00:00.000Z',
    };

    it('marks eligible promo as eligible=true', async () => {
      repo.listDiscoverableCandidates.mockResolvedValue([eligiblePromo]);
      const { items } = await service.listDiscoverableForCustomer('acc-1', NOW);
      expect(items).toHaveLength(1);
      expect(items[0]?.eligible).toBe(true);
    });

    it('marks upcoming promo as eligible=false', async () => {
      repo.listDiscoverableCandidates.mockResolvedValue([upcomingPromo]);
      const { items } = await service.listDiscoverableForCustomer('acc-1', NOW);
      expect(items).toHaveLength(1);
      expect(items[0]?.eligible).toBe(false);
      expect(items[0]?.id).toBe('upcoming-1');
    });

    it('marks expired promo as eligible=false', async () => {
      repo.listDiscoverableCandidates.mockResolvedValue([expiredPromo]);
      const { items } = await service.listDiscoverableForCustomer('acc-1', NOW);
      expect(items).toHaveLength(1);
      expect(items[0]?.eligible).toBe(false);
      expect(items[0]?.id).toBe('expired-1');
    });

    it('orders eligible first, then upcoming, then expired', async () => {
      repo.listDiscoverableCandidates.mockResolvedValue([
        expiredPromo,
        upcomingPromo,
        eligiblePromo,
      ]);
      const { items } = await service.listDiscoverableForCustomer('acc-1', NOW);
      expect(items).toHaveLength(3);
      expect(items[0]?.id).toBe('eligible-1');
      expect(items[1]?.id).toBe('upcoming-1');
      expect(items[2]?.id).toBe('expired-1');
    });

    it('includes eligibility literal alongside eligible boolean', async () => {
      repo.listDiscoverableCandidates.mockResolvedValue([eligiblePromo]);
      const { items } = await service.listDiscoverableForCustomer('acc-1', NOW);
      expect(items[0]?.eligibility).toBe('DISCOVERABLE');
      expect(items[0]?.eligible).toBe(true);
    });

    it('skips promotions with invalid configured values', async () => {
      repo.listDiscoverableCandidates.mockResolvedValue([
        { ...eligiblePromo, id: 'invalid-1', value: 0 },
      ]);
      const { items } = await service.listDiscoverableForCustomer('acc-1', NOW);
      expect(items).toEqual([]);
    });
  });
});
