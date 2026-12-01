import { ADMIN_AUDIT_ACTIONS } from '../domain/admin-audit-actions';
import { ADMIN_ERROR_CODES } from '../domain/admin.errors';
import type { CurrentAdminContext } from '../domain/admin.types';
import { AdminCustomerCommandsService } from './admin-customer-commands.service';

const admin: CurrentAdminContext = {
  adminProfileId: 'admin-real',
  accountId: 'admin-acct',
  sessionId: 'admin-sess',
  displayName: 'Ops Admin',
  roleId: 'role',
  roleName: 'ops',
  permissions: ['customers.suspend'],
  preferredLocale: 'fr',
};

const NO_COLOCATION = {
  hasAdminProfile: false,
  hasDriverProfile: false,
  hasMerchantMembership: false,
};

type NoteInput = {
  customerId: string;
  admin: { adminProfileId: string; displayName: string };
  category: string;
  body: string;
};

function build(
  opts: {
    status?: string;
    colocated?: Partial<typeof NO_COLOCATION>;
    auditFails?: boolean;
    revoked?: string[];
  } = {},
) {
  const tx = { orm: {} };
  const transaction = jest.fn(
    async (fn: (client: unknown) => Promise<unknown>) => fn(tx),
  );
  const prisma = { getDb: () => ({ transaction }) };
  const customers = {
    requireCustomerAccountId: jest.fn().mockResolvedValue('cust-acct'),
    lockAccountStatus: jest.fn().mockResolvedValue(opts.status ?? 'ACTIVE'),
    colocated: jest
      .fn()
      .mockResolvedValue({ ...NO_COLOCATION, ...opts.colocated }),
    setAccountStatus: jest.fn().mockResolvedValue(undefined),
    insertNote: jest.fn((_tx: unknown, input: NoteInput) =>
      Promise.resolve({
        id: 'note-1',
        customerId: input.customerId,
        adminId: input.admin.adminProfileId,
        authorDisplayName: input.admin.displayName,
        category: input.category,
        body: input.body,
        createdAt: '2026-01-01T00:00:00.000000Z',
      }),
    ),
  };
  const sessions = {
    revokeAllSessionsForAccountInTx: jest
      .fn()
      .mockResolvedValue(opts.revoked ?? ['s1', 's2']),
    finalizeSessionRevocations: jest.fn().mockResolvedValue(undefined),
  };
  const tracking = { disconnectSessions: jest.fn().mockReturnValue(0) };
  const audit = {
    recordInTx: opts.auditFails
      ? jest.fn().mockRejectedValue({
          code: ADMIN_ERROR_CODES.ADMIN_AUDIT_FAILED,
          httpStatus: 500,
        })
      : jest.fn().mockResolvedValue({}),
  };
  const service = new AdminCustomerCommandsService(
    prisma as never,
    customers as never,
    sessions as never,
    tracking as never,
    audit as never,
  );
  return { service, tx, transaction, customers, sessions, tracking, audit };
}

describe('AdminCustomerCommandsService lifecycle', () => {
  it('suspend: ACTIVE → SUSPENDED, revokes sessions + audits in one TX, finalizes after commit', async () => {
    const h = build();
    const result = await h.service.suspend(admin, 'cust-1', {
      auditNote: '  fraud review ',
    });
    expect(h.transaction).toHaveBeenCalledTimes(1);
    expect(h.customers.setAccountStatus).toHaveBeenCalledWith(
      h.tx,
      'cust-acct',
      'SUSPENDED',
    );
    expect(h.sessions.revokeAllSessionsForAccountInTx).toHaveBeenCalledWith(
      h.tx,
      'cust-acct',
    );
    expect(h.audit.recordInTx).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        adminId: 'admin-real',
        action: ADMIN_AUDIT_ACTIONS.CUSTOMER_SUSPEND,
        targetType: 'CustomerProfile',
        targetId: 'cust-1',
        afterJson: expect.objectContaining({
          accountStatus: 'SUSPENDED',
          alreadyApplied: false,
          sessionsRevoked: 2,
          auditNote: 'fraud review',
        }) as unknown,
      }),
    );
    expect(h.sessions.finalizeSessionRevocations).toHaveBeenCalledWith(
      ['cust-acct'],
      ['s1', 's2'],
    );
    expect(h.tracking.disconnectSessions).toHaveBeenCalledWith(['s1', 's2']);
    expect(result).toEqual({
      customerId: 'cust-1',
      accountId: 'cust-acct',
      accountStatus: 'SUSPENDED',
      alreadyApplied: false,
      sessionsRevoked: 2,
      colocated: NO_COLOCATION,
    });
  });

  it('suspend is idempotent on SUSPENDED: no status write, still revokes + audits', async () => {
    const h = build({ status: 'SUSPENDED', revoked: [] });
    const result = await h.service.suspend(admin, 'cust-1');
    expect(h.customers.setAccountStatus).not.toHaveBeenCalled();
    expect(h.sessions.revokeAllSessionsForAccountInTx).toHaveBeenCalled();
    expect(result.alreadyApplied).toBe(true);
    expect(result.accountStatus).toBe('SUSPENDED');
  });

  it('reactivate: SUSPENDED → ACTIVE without revoking sessions', async () => {
    const h = build({ status: 'SUSPENDED' });
    const result = await h.service.reactivate(admin, 'cust-1');
    expect(h.customers.setAccountStatus).toHaveBeenCalledWith(
      h.tx,
      'cust-acct',
      'ACTIVE',
    );
    expect(h.sessions.revokeAllSessionsForAccountInTx).not.toHaveBeenCalled();
    expect(h.sessions.finalizeSessionRevocations).not.toHaveBeenCalled();
    expect(h.audit.recordInTx).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        action: ADMIN_AUDIT_ACTIONS.CUSTOMER_REACTIVATE,
      }),
    );
    expect(result).toMatchObject({
      accountStatus: 'ACTIVE',
      alreadyApplied: false,
      sessionsRevoked: 0,
    });
  });

  it('reactivate on ACTIVE is a no-op (alreadyApplied)', async () => {
    const h = build({ status: 'ACTIVE' });
    const result = await h.service.reactivate(admin, 'cust-1');
    expect(h.customers.setAccountStatus).not.toHaveBeenCalled();
    expect(result.alreadyApplied).toBe(true);
  });

  it.each(['suspend', 'reactivate'] as const)(
    '%s refuses Accounts colocated with an AdminProfile (409) before any mutation',
    async (method) => {
      const h = build({ colocated: { hasAdminProfile: true } });
      await expect(h.service[method](admin, 'cust-1')).rejects.toMatchObject({
        code: ADMIN_ERROR_CODES.ADMIN_CUSTOMER_ACCOUNT_CONFLICT,
        httpStatus: 409,
      });
      expect(h.customers.setAccountStatus).not.toHaveBeenCalled();
      expect(h.sessions.revokeAllSessionsForAccountInTx).not.toHaveBeenCalled();
      expect(h.audit.recordInTx).not.toHaveBeenCalled();
      expect(h.sessions.finalizeSessionRevocations).not.toHaveBeenCalled();
    },
  );

  it('refuses DISABLED Accounts (409)', async () => {
    const h = build({ status: 'DISABLED' });
    await expect(h.service.suspend(admin, 'cust-1')).rejects.toMatchObject({
      code: ADMIN_ERROR_CODES.ADMIN_CUSTOMER_ACCOUNT_CONFLICT,
    });
    expect(h.customers.setAccountStatus).not.toHaveBeenCalled();
  });

  it('colocated Driver/Merchant does not block (Account-wide blast radius)', async () => {
    const h = build({
      colocated: { hasDriverProfile: true, hasMerchantMembership: true },
    });
    const result = await h.service.suspend(admin, 'cust-1');
    expect(result.colocated).toMatchObject({
      hasDriverProfile: true,
      hasMerchantMembership: true,
    });
    expect(result.accountStatus).toBe('SUSPENDED');
  });

  it('audit failure rolls back: no Redis/socket finalize', async () => {
    const h = build({ auditFails: true });
    await expect(h.service.suspend(admin, 'cust-1')).rejects.toMatchObject({
      code: ADMIN_ERROR_CODES.ADMIN_AUDIT_FAILED,
    });
    expect(h.sessions.finalizeSessionRevocations).not.toHaveBeenCalled();
    expect(h.tracking.disconnectSessions).not.toHaveBeenCalled();
  });

  it('rejects an over-long auditNote before opening a transaction', async () => {
    const h = build();
    await expect(
      h.service.suspend(admin, 'cust-1', { auditNote: 'x'.repeat(501) }),
    ).rejects.toMatchObject({ code: ADMIN_ERROR_CODES.ADMIN_INVALID_INPUT });
    expect(h.transaction).not.toHaveBeenCalled();
  });
});

describe('AdminCustomerCommandsService notes', () => {
  it('creates note authored by CurrentAdmin and audits without the full body', async () => {
    const h = build();
    const note = await h.service.createNote(admin, 'cust-1', {
      category: 'SUPPORT',
      body: '  called customer  ',
    });
    expect(h.customers.insertNote).toHaveBeenCalledWith(h.tx, {
      customerId: 'cust-1',
      admin: { adminProfileId: 'admin-real', displayName: 'Ops Admin' },
      category: 'SUPPORT',
      body: 'called customer',
    });
    expect(note.adminId).toBe('admin-real');
    const auditArg = (h.audit.recordInTx.mock.calls as unknown[][])[0][1] as {
      action: string;
      afterJson: Record<string, unknown>;
    };
    expect(auditArg.action).toBe(ADMIN_AUDIT_ACTIONS.CUSTOMER_INTERNAL_NOTE);
    expect(auditArg.afterJson).toEqual({
      noteId: 'note-1',
      category: 'SUPPORT',
      bodyLength: 15,
    });
  });

  it('rejects invalid category/body without a transaction', async () => {
    const h = build();
    await expect(
      h.service.createNote(admin, 'cust-1', { category: 'NOPE', body: 'x' }),
    ).rejects.toMatchObject({ code: ADMIN_ERROR_CODES.ADMIN_INVALID_INPUT });
    await expect(
      h.service.createNote(admin, 'cust-1', { category: 'GENERAL', body: ' ' }),
    ).rejects.toMatchObject({ code: ADMIN_ERROR_CODES.ADMIN_INVALID_INPUT });
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it('rolls back note when audit fails', async () => {
    const h = build({ auditFails: true });
    await expect(
      h.service.createNote(admin, 'cust-1', { category: 'GENERAL', body: 'x' }),
    ).rejects.toMatchObject({ code: ADMIN_ERROR_CODES.ADMIN_AUDIT_FAILED });
  });
});
