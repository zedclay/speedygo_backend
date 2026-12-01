import {
  CUSTOMER_DELETED_FULL_NAME,
  CUSTOMER_DELETION_PENDING_FULL_NAME,
} from '../domain/customer-account-deletion.policy';
import { CUSTOMER_ERROR_CODES } from '../domain/customer.errors';
import { CustomerAccountDeletionService } from './customer-account-deletion.service';

describe('CustomerAccountDeletionService', () => {
  it('completes anonymization when there are no open orders', async () => {
    const account = {
      id: 'acc-1',
      phone: '+213555111222',
      email: null,
      status: 'ACTIVE',
    };
    const profile = {
      id: 'cust-1',
      accountId: 'acc-1',
      fullName: 'Amel',
      avatarUrl: 'https://x',
    };
    const updates: Array<Record<string, unknown>> = [];
    const otp = {
      consume: jest.fn().mockResolvedValue('+213555111222'),
      request: jest.fn(),
    };
    const sessions = {
      revokeAllSessionsForAccountInTx: jest.fn().mockResolvedValue(['s1']),
      finalizeSessionRevocations: jest.fn().mockResolvedValue(undefined),
    };
    const tracking = { disconnectSessions: jest.fn() };
    const txOrm = {
      Account: {
        where: () => ({
          first: async () => account,
          update: async (patch: Record<string, unknown>) => {
            updates.push({ table: 'Account', ...patch });
            Object.assign(account, {
              status: 'DISABLED',
              phone: patch.phone === null ? null : account.phone,
            });
          },
        }),
      },
      CustomerProfile: {
        where: () => ({
          first: async () => profile,
          update: async (patch: Record<string, unknown>) => {
            updates.push({ table: 'CustomerProfile', ...patch });
            profile.fullName = String(patch.fullName ?? profile.fullName);
          },
        }),
      },
      AdminProfile: { where: () => ({ first: async () => null }) },
      DriverProfile: { where: () => ({ first: async () => null }) },
      MerchantMember: { where: () => ({ first: async () => null }) },
      Order: {
        where: () => ({
          select: () => ({
            all: async () => [{ status: 'COMPLETED' }],
          }),
        }),
      },
      CustomerFavorite: {
        where: () => ({ select: () => ({ all: async () => [] }) }),
      },
      Address: { where: () => ({ select: () => ({ all: async () => [] }) }) },
      Cart: { where: () => ({ select: () => ({ all: async () => [] }) }) },
      DeviceToken: {
        where: () => ({ select: () => ({ all: async () => [] }) }),
      },
    };
    const prisma = {
      getDb: () => ({
        transaction: async (fn: (tx: { orm: { public: typeof txOrm } }) => Promise<unknown>) =>
          fn({ orm: { public: txOrm } }),
        orm: { public: txOrm },
      }),
    };

    const service = new CustomerAccountDeletionService(
      prisma as never,
      otp as never,
      sessions as never,
      tracking as never,
    );
    const result = await service.deleteAuthenticatedAccount({
      accountId: 'acc-1',
      code: '123456',
    });
    expect(otp.consume).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: '+213555111222',
        purpose: 'AUTHENTICATE',
        code: '123456',
      }),
    );
    expect(result.status).toBe('COMPLETED');
    expect(result.deleted).toBe(true);
    expect(updates.some((u) => u.table === 'Account' && u.phone === null)).toBe(
      true,
    );
    expect(
      updates.some(
        (u) =>
          u.table === 'CustomerProfile' &&
          String(u.fullName).includes(CUSTOMER_DELETED_FULL_NAME),
      ),
    ).toBe(true);
    expect(tracking.disconnectSessions).toHaveBeenCalledWith(['s1']);
  });

  it('accepts pending deletion when an order is still open', async () => {
    const account = {
      id: 'acc-2',
      phone: '+213555333444',
      email: null,
      status: 'ACTIVE',
    };
    const profile = {
      id: 'cust-2',
      accountId: 'acc-2',
      fullName: 'Karim',
      avatarUrl: null,
    };
    const otp = {
      consume: jest.fn().mockResolvedValue('+213555333444'),
    };
    const sessions = {
      revokeAllSessionsForAccountInTx: jest.fn().mockResolvedValue(['s2']),
      finalizeSessionRevocations: jest.fn().mockResolvedValue(undefined),
    };
    const tracking = { disconnectSessions: jest.fn() };
    const txOrm = {
      Account: {
        where: () => ({
          first: async () => account,
          update: async () => {
            account.status = 'DISABLED';
          },
        }),
      },
      CustomerProfile: {
        where: () => ({
          first: async () => profile,
          update: async (patch: Record<string, unknown>) => {
            profile.fullName = String(patch.fullName);
          },
        }),
      },
      AdminProfile: { where: () => ({ first: async () => null }) },
      DriverProfile: { where: () => ({ first: async () => null }) },
      MerchantMember: { where: () => ({ first: async () => null }) },
      Order: {
        where: () => ({
          select: () => ({
            all: async () => [{ status: 'ACTIVE' }],
          }),
        }),
      },
      CustomerFavorite: {
        where: () => ({ select: () => ({ all: async () => [] }) }),
      },
      Address: { where: () => ({ select: () => ({ all: async () => [] }) }) },
      Cart: { where: () => ({ select: () => ({ all: async () => [] }) }) },
      DeviceToken: {
        where: () => ({ select: () => ({ all: async () => [] }) }),
      },
    };
    const prisma = {
      getDb: () => ({
        transaction: async (fn: (tx: { orm: { public: typeof txOrm } }) => Promise<unknown>) =>
          fn({ orm: { public: txOrm } }),
        orm: { public: txOrm },
      }),
    };
    const service = new CustomerAccountDeletionService(
      prisma as never,
      otp as never,
      sessions as never,
      tracking as never,
    );
    const result = await service.deleteAuthenticatedAccount({
      accountId: 'acc-2',
      code: '999999',
    });
    expect(result.status).toBe('ACCEPTED_PENDING');
    expect(result.deleted).toBe(false);
    expect(result.nextStep).toBeTruthy();
    expect(profile.fullName).toBe(CUSTOMER_DELETION_PENDING_FULL_NAME);
    expect(account.phone).toBe('+213555333444');
  });

  it('refuses shared Merchant/Driver/Admin accounts', async () => {
    const otp = {
      consume: jest.fn().mockResolvedValue('+213555000111'),
    };
    const account = {
      id: 'acc-3',
      phone: '+213555000111',
      status: 'ACTIVE',
    };
    const txOrm = {
      Account: {
        where: () => ({
          first: async () => account,
        }),
      },
      CustomerProfile: {
        where: () => ({
          first: async () => ({ id: 'c3', accountId: 'acc-3', fullName: 'X' }),
        }),
      },
      AdminProfile: { where: () => ({ first: async () => null }) },
      DriverProfile: { where: () => ({ first: async () => ({ id: 'd' }) }) },
      MerchantMember: { where: () => ({ first: async () => null }) },
    };
    const prisma = {
      getDb: () => ({
        transaction: async (fn: (tx: { orm: { public: typeof txOrm } }) => Promise<unknown>) =>
          fn({ orm: { public: txOrm } }),
        orm: { public: txOrm },
      }),
    };
    const service = new CustomerAccountDeletionService(
      prisma as never,
      otp as never,
      {
        revokeAllSessionsForAccountInTx: jest.fn(),
        finalizeSessionRevocations: jest.fn(),
      } as never,
      { disconnectSessions: jest.fn() } as never,
    );
    await expect(
      service.deleteAuthenticatedAccount({
        accountId: 'acc-3',
        code: '123456',
      }),
    ).rejects.toMatchObject({
      code: CUSTOMER_ERROR_CODES.CUSTOMER_ACCOUNT_DELETE_FORBIDDEN,
    });
  });
});
