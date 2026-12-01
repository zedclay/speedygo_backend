import {
  buildDeletionResult,
  hasOpenCustomerOrders,
} from './customer-account-deletion.policy';

describe('customer-account-deletion.policy', () => {
  it('detects open orders that block full anonymization', () => {
    expect(hasOpenCustomerOrders(['COMPLETED', 'CANCELLED'])).toBe(false);
    expect(hasOpenCustomerOrders(['ACTIVE', 'COMPLETED'])).toBe(true);
  });

  it('builds pending and completed responses', () => {
    const pending = buildDeletionResult({
      status: 'ACCEPTED_PENDING',
      alreadyApplied: false,
      sessionsRevoked: 2,
      openOrderCount: 1,
    });
    expect(pending.deleted).toBe(false);
    expect(pending.reason).toMatch(/commande active/);
    expect(pending.nextStep).toBeTruthy();

    const done = buildDeletionResult({
      status: 'COMPLETED',
      alreadyApplied: true,
      sessionsRevoked: 0,
      openOrderCount: 0,
    });
    expect(done.deleted).toBe(true);
    expect(done.alreadyApplied).toBe(true);
  });
});
