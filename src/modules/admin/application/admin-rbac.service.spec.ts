import { ADMIN_PERMISSIONS } from '../domain/admin-permissions';
import { ADMIN_RBAC_ERROR_CODES } from '../domain/admin-rbac.errors';
import type { CurrentAdminContext } from '../domain/admin.types';
import { AdminRbacService } from './admin-rbac.service';

function actor(
  overrides: Partial<CurrentAdminContext> = {},
): CurrentAdminContext {
  return {
    adminProfileId: 'actor-admin',
    accountId: 'actor-account',
    sessionId: 'actor-session',
    displayName: 'Actor',
    roleId: 'actor-role',
    roleName: 'ActorRole',
    permissions: [
      ADMIN_PERMISSIONS.ROLES_MANAGE,
      ADMIN_PERMISSIONS.ROLES_READ,
      ADMIN_PERMISSIONS.ADMINS_MANAGE,
      ADMIN_PERMISSIONS.ADMINS_READ,
      'reports.read',
    ],
    preferredLocale: 'fr',
    ...overrides,
  };
}

describe('AdminRbacService negative authorization', () => {
  const prisma = {
    getDb: jest.fn(),
  };
  const repo = {
    listAdmins: jest.fn(),
    getAdmin: jest.fn(),
    listRoles: jest.fn(),
    getRole: jest.fn(),
    listPermissionCatalog: jest.fn(),
    permissionCodesForRole: jest.fn(),
    findAdminProfileByAccountId: jest.fn(),
    findAccountByPhone: jest.fn(),
    findAccountByEmail: jest.fn(),
    findRoleByName: jest.fn(),
    resolvePermissionIdsByCodes: jest.fn(),
    createAccountInTx: jest.fn(),
    createAdminProfileInTx: jest.fn(),
    updateAdminProfileInTx: jest.fn(),
    createRoleInTx: jest.fn(),
    updateRoleInTx: jest.fn(),
    replaceRolePermissionsInTx: jest.fn(),
    listAccountIdsForRole: jest.fn(),
    lockPrivilegesInTx: jest.fn(),
    countActiveAdminsWithPermission: jest.fn(),
  };
  const audit = { recordInTx: jest.fn() };
  const permissions = { invalidate: jest.fn() };
  const sessions = {
    revokeAllSessionsForAccount: jest.fn(),
    revokeAllSessionsForAccountInTx: jest.fn(),
  };

  let service: AdminRbacService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.getDb.mockReturnValue({
      orm: { public: { Role: { where: jest.fn() }, Account: { where: jest.fn() } } },
      transaction: jest.fn(async (fn: (tx: unknown) => unknown) =>
        fn({
          orm: {
            public: {
              Role: { where: jest.fn().mockReturnValue({ first: jest.fn() }) },
              Account: { where: jest.fn().mockReturnValue({ first: jest.fn() }) },
            },
          },
        }),
      ),
    });
    service = new AdminRbacService(
      prisma as never,
      repo as never,
      audit as never,
      permissions as never,
      sessions as never,
    );
  });

  it('rejects createRole when permissionCodes exceed actor grant', async () => {
    repo.findRoleByName.mockResolvedValue(null);
    repo.resolvePermissionIdsByCodes.mockResolvedValue({
      resolved: [{ id: 'p1', code: 'orders.manage' }],
      missing: [],
    });
    await expect(
      service.createRole(actor({ permissions: [ADMIN_PERMISSIONS.ROLES_MANAGE] }), {
        name: 'Limited',
        permissionCodes: ['orders.manage'],
      }),
    ).rejects.toMatchObject({
      code: ADMIN_RBAC_ERROR_CODES.ADMIN_RBAC_PRIVILEGE_GRANT_FORBIDDEN,
    });
    expect(prisma.getDb().transaction).not.toHaveBeenCalled();
  });

  it('rejects createRole for unknown catalogue codes as INVALID_INPUT', async () => {
    repo.findRoleByName.mockResolvedValue(null);
    repo.resolvePermissionIdsByCodes.mockResolvedValue({
      resolved: [],
      missing: ['not.a.real.code'],
    });
    await expect(
      service.createRole(actor(), {
        name: 'Bad',
        permissionCodes: ['not.a.real.code'],
      }),
    ).rejects.toMatchObject({
      code: ADMIN_RBAC_ERROR_CODES.ADMIN_RBAC_INVALID_INPUT,
    });
  });

  it('rejects updateAdmin self role/status change', async () => {
    repo.getAdmin.mockResolvedValue({
      id: 'actor-admin',
      accountId: 'actor-account',
      roleId: 'actor-role',
      accountStatus: 'ACTIVE',
      displayName: 'Actor',
      permissionCodes: actor().permissions,
    });
    await expect(
      service.updateAdmin(actor(), 'actor-admin', { roleId: 'other-role' }),
    ).rejects.toMatchObject({
      code: ADMIN_RBAC_ERROR_CODES.ADMIN_RBAC_SELF_FORBIDDEN,
    });
  });

  it('rejects assigning inactive role on createAdmin', async () => {
    const Role = { where: jest.fn().mockReturnValue({ first: jest.fn().mockResolvedValue({ id: 'r1', active: false }) }) };
    prisma.getDb.mockReturnValue({
      orm: { public: { Role, Account: { where: jest.fn() } } },
      transaction: jest.fn(),
    });
    await expect(
      service.createAdmin(actor(), {
        displayName: 'New',
        roleId: 'r1',
        phone: '+213550000099',
      }),
    ).rejects.toMatchObject({
      code: ADMIN_RBAC_ERROR_CODES.ADMIN_RBAC_INVALID_INPUT,
    });
  });
});
