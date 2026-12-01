import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { createUuidV7 } from '../src/common/utils/uuid-v7';
import { RedisService } from '../src/infrastructure/cache/redis.service';
import { PrismaService } from '../src/infrastructure/database/database.module';
import { pgNow, pgVarchar } from '../src/infrastructure/database/pg-values';
import { ADMIN_AUDIT_ACTIONS } from '../src/modules/admin/domain/admin-audit-actions';
import { ADMIN_PERMISSIONS } from '../src/modules/admin/domain/admin-permissions';
import { OTP_SENDER } from '../src/modules/auth/domain/ports/otp-sender.port';
import { TestOtpSender } from '../src/modules/auth/infrastructure/otp/test-otp.sender';
import { PermissionService } from '../src/modules/authorization/permission.service';
import { clearFixtureOtpResendCooldown } from './helpers/clear-fixture-otp-cooldown';
import { deleteAccountNotificationArtifacts } from './helpers/delete-account-notifications';

type TokenBody = { accessToken: string };
type ErrorBody = { error: { code: string; message: string } };
type AuthMeBody = { account: { id: string; phone: string } };

describe('Admin Customer Account lifecycle (e2e)', () => {
  jest.setTimeout(180_000);

  let app: INestApplication<App>;
  let sender: TestOtpSender;
  let prisma: PrismaService;
  let redis: RedisService;
  let permissions: PermissionService;
  let notesTable = false;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    sender = app.get(OTP_SENDER);
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    permissions = app.get(PermissionService);
    const leftover = await redis.getClient().keys('auth:test:*');
    if (leftover.length > 0) {
      await redis.getClient().del(...leftover);
    }
    // customer_internal_notes is applied by an out-of-tree migration on some
    // databases; notes assertions run only when the table exists.
    const db = prisma.getDb();
    const plan = db.raw.sql`
        SELECT (to_regclass('public.customer_internal_notes') IS NOT NULL)::text AS present
      `
      .returnsRow({ present: 'pg/text@1' })
      .build();
    for await (const row of db.runtime().query(plan)) {
      notesTable = row.present === 'true';
    }
  });

  afterAll(async () => {
    await app.close();
  });

  async function otpLogin(phone: string, expectStatus = 200) {
    const server = app.getHttpServer();
    await clearFixtureOtpResendCooldown(redis, {
      identifier: phone,
      channel: 'PHONE',
    });
    await request(server).post('/api/v1/auth/otp/request').send({
      channel: 'PHONE',
      identifier: phone,
      purpose: 'AUTHENTICATE',
    });
    const verified = await request(server)
      .post('/api/v1/auth/otp/verify')
      .send({
        channel: 'PHONE',
        identifier: phone,
        purpose: 'AUTHENTICATE',
        code: sender.lastCode,
        platform: 'android',
        appVersion: '1.0.0',
        deviceName: 'admin-customer-e2e',
      });
    expect(verified.status).toBe(expectStatus);
    return verified;
  }

  async function authenticate(phone: string): Promise<string> {
    const verified = await otpLogin(phone);
    return (verified.body as TokenBody).accessToken;
  }

  async function authMe(token: string) {
    const response = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    return (response.body as AuthMeBody).account;
  }

  async function seedAdmin(accountId: string, suffix: string, codes: string[]) {
    const db = prisma.getDb().orm.public;
    const roleId = createUuidV7();
    await db.Role.create({
      id: roleId,
      name: pgVarchar<128>(`cust-admin-e2e-${suffix}`),
      description: null,
      active: true,
    });
    for (const code of codes) {
      const existing = await db.Permission.where({
        code: pgVarchar<128>(code),
      }).first();
      const permissionId = existing?.id ?? createUuidV7();
      if (!existing) {
        await db.Permission.create({
          id: permissionId,
          code: pgVarchar<128>(code),
          description: null,
        });
      }
      await db.RolePermission.create({ roleId, permissionId });
    }
    const adminId = createUuidV7();
    const now = pgNow();
    await db.AdminProfile.create({
      id: adminId,
      accountId,
      roleId,
      displayName: pgVarchar<255>('Customer Admin E2E'),
      twoFactorEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await permissions.invalidate(accountId);
    return { adminId, roleId };
  }

  async function seedCustomerProfile(accountId: string, name: string) {
    const now = pgNow();
    const id = createUuidV7();
    await prisma.getDb().orm.public.CustomerProfile.create({
      id,
      accountId,
      fullName: pgVarchar<255>(name),
      avatarUrl: null,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  async function cleanup(phoneE164: string) {
    const db = prisma.getDb().orm.public;
    const account = await db.Account.where({ phone: phoneE164 }).first();
    if (!account) {
      return;
    }
    const customer = await db.CustomerProfile.where({
      accountId: account.id,
    }).first();
    if (customer) {
      if (notesTable) {
        const raw = prisma.getDb();
        const plan = raw.raw.sql`
            DELETE FROM customer_internal_notes WHERE customer_id = ${customer.id}::uuid RETURNING id::text AS id
          `
          .returnsRow({ id: 'pg/text@1' })
          .build();
        for await (const _row of raw.runtime().query(plan)) {
          void _row;
        }
      }
      for (const ticket of await db.SupportTicket.where({
        createdByAccountId: account.id,
      }).all()) {
        await db.SupportTicket.where({ id: ticket.id }).delete();
      }
      const raw = prisma.getDb();
      const addressPlan = raw.raw.sql`
          DELETE FROM addresses WHERE customer_id = ${customer.id}::uuid RETURNING id::text AS id
        `
        .returnsRow({ id: 'pg/text@1' })
        .build();
      for await (const _row of raw.runtime().query(addressPlan)) {
        void _row;
      }
      await db.CustomerProfile.where({ id: customer.id }).delete();
    }
    const admin = await db.AdminProfile.where({
      accountId: account.id,
    }).first();
    if (admin) {
      for (const audit of await db.AuditLog.where({
        adminId: admin.id,
      }).all()) {
        await db.AuditLog.where({ id: audit.id }).delete();
      }
      for (const link of await db.RolePermission.where({
        roleId: admin.roleId,
      }).all()) {
        await db.RolePermission.where({
          roleId: link.roleId,
          permissionId: link.permissionId,
        }).delete();
      }
      await db.AdminProfile.where({ id: admin.id }).delete();
      await db.Role.where({ id: admin.roleId }).delete();
    }
    for (const session of await db.Session.where({
      accountId: account.id,
    }).all()) {
      await db.Session.where({ id: session.id }).delete();
    }
    for (const device of await db.Device.where({
      accountId: account.id,
    }).all()) {
      await db.Device.where({ id: device.id }).delete();
    }
    await deleteAccountNotificationArtifacts(prisma, account.id);
    await db.Account.where({ id: account.id }).delete();
  }

  it('serves detail/addresses/complaints, suspends + revokes sessions, audits, reactivates', async () => {
    const server = app.getHttpServer();
    const suffix = Date.now().toString().slice(-6);
    const phones = {
      customer: `0571${suffix}`,
      admin: `0572${suffix}`,
      reader: `0573${suffix}`,
      civilian: `0574${suffix}`,
    };
    const e164: string[] = [];
    try {
      const customerToken = await authenticate(phones.customer);
      const adminToken = await authenticate(phones.admin);
      const readerToken = await authenticate(phones.reader);
      const civilianToken = await authenticate(phones.civilian);
      const customerAccount = await authMe(customerToken);
      const adminAccount = await authMe(adminToken);
      const readerAccount = await authMe(readerToken);
      e164.push(
        customerAccount.phone,
        adminAccount.phone,
        readerAccount.phone,
        (await authMe(civilianToken)).phone,
      );

      const customerId = await seedCustomerProfile(
        customerAccount.id,
        'E2E Customer',
      );
      const db = prisma.getDb().orm.public;
      const now = pgNow();
      // Raw insert: ORM Address.create RETURNING lists columns absent on older e2e DBs.
      const rawDb = prisma.getDb();
      const addressInsert = rawDb.raw.sql`
          INSERT INTO addresses (id, customer_id, label, address_text, latitude, longitude, is_default, created_at, updated_at)
          VALUES (${createUuidV7()}::uuid, ${customerId}::uuid, 'Maison', '1 rue test', 36.75, 3.05, true, NOW(), NOW())
          RETURNING id::text AS id
        `
        .returnsRow({ id: 'pg/text@1' })
        .build();
      for await (const _row of rawDb.runtime().query(addressInsert)) {
        void _row;
      }
      await db.SupportTicket.create({
        id: createUuidV7(),
        publicReference: pgVarchar<64>(`E2E-CUST-${suffix}`),
        createdByAccountId: customerAccount.id,
        orderId: null,
        merchantId: null,
        driverId: null,
        status: pgVarchar<64>('OPEN'),
        priority: pgVarchar<32>('NORMAL'),
        assignedAdminId: null,
        topicCode: null,
        subject: pgVarchar<255>('Retard'),
        createdAt: now,
        updatedAt: now,
      });

      const { adminId } = await seedAdmin(adminAccount.id, `full-${suffix}`, [
        ADMIN_PERMISSIONS.CUSTOMERS_READ,
        ADMIN_PERMISSIONS.CUSTOMERS_SUSPEND,
        ADMIN_PERMISSIONS.CUSTOMERS_NOTES_MANAGE,
        ADMIN_PERMISSIONS.AUDIT_READ,
      ]);
      await seedAdmin(readerAccount.id, `read-${suffix}`, [
        ADMIN_PERMISSIONS.CUSTOMERS_READ,
      ]);
      const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

      // detail
      const detail = await request(server)
        .get(`/api/v1/admin/customers/${customerId}`)
        .set(auth(adminToken));
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({
        id: customerId,
        accountId: customerAccount.id,
        accountStatus: 'ACTIVE',
        colocated: {
          hasAdminProfile: false,
          hasDriverProfile: false,
          hasMerchantMembership: false,
        },
      });
      const list = await request(server)
        .get('/api/v1/admin/customers?limit=100')
        .set(auth(adminToken));
      expect(list.status).toBe(200);
      expect(list.body).toHaveProperty('total');

      const addresses = await request(server)
        .get(`/api/v1/admin/customers/${customerId}/addresses`)
        .set(auth(adminToken));
      expect(addresses.status).toBe(200);
      expect((addresses.body as { items: unknown[] }).items).toHaveLength(1);

      const complaints = await request(server)
        .get(`/api/v1/admin/customers/${customerId}/complaints?limit=10`)
        .set(auth(adminToken));
      expect(complaints.status).toBe(200);
      expect(complaints.body).toMatchObject({
        total: 1,
        limit: 10,
        offset: 0,
      });

      expect(
        (
          await request(server)
            .get(`/api/v1/admin/customers/${createUuidV7()}`)
            .set(auth(adminToken))
        ).status,
      ).toBe(404);

      // permissions
      const readerSuspend = await request(server)
        .post(`/api/v1/admin/customers/${customerId}/suspend`)
        .set(auth(readerToken))
        .send({});
      expect(readerSuspend.status).toBe(403);
      expect(
        (
          await request(server)
            .post(`/api/v1/admin/customers/${customerId}/reactivate`)
            .set(auth(readerToken))
            .send({})
        ).status,
      ).toBe(403);
      expect(
        (
          await request(server)
            .post(`/api/v1/admin/customers/${customerId}/notes`)
            .set(auth(readerToken))
            .send({ category: 'GENERAL', body: 'x' })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(server)
            .post(`/api/v1/admin/customers/${customerId}/suspend`)
            .set(auth(civilianToken))
            .send({})
        ).status,
      ).toBe(403);

      // spoofed fields rejected by whitelist
      const spoof = await request(server)
        .post(`/api/v1/admin/customers/${customerId}/suspend`)
        .set(auth(adminToken))
        .send({ adminId: createUuidV7() });
      expect(spoof.status).toBe(400);

      // suspend
      const suspended = await request(server)
        .post(`/api/v1/admin/customers/${customerId}/suspend`)
        .set(auth(adminToken))
        .send({ auditNote: 'e2e fraud review' });
      expect(suspended.status).toBe(201);
      expect(suspended.body).toMatchObject({
        customerId,
        accountId: customerAccount.id,
        accountStatus: 'SUSPENDED',
        alreadyApplied: false,
      });
      expect(
        (suspended.body as { sessionsRevoked: number }).sessionsRevoked,
      ).toBeGreaterThanOrEqual(1);

      const row = await db.Account.where({ id: customerAccount.id }).first();
      expect(row?.status).toBe('SUSPENDED');

      const revoked = await request(server)
        .get('/api/v1/auth/me')
        .set(auth(customerToken));
      expect(revoked.status).toBe(401);
      expect((revoked.body as ErrorBody).error.code).toBe(
        'AUTH_SESSION_REVOKED',
      );
      const blockedLogin = await otpLogin(phones.customer, 403);
      expect((blockedLogin.body as ErrorBody).error.code).toBe(
        'AUTH_ACCOUNT_SUSPENDED',
      );

      const again = await request(server)
        .post(`/api/v1/admin/customers/${customerId}/suspend`)
        .set(auth(adminToken))
        .send({});
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({ alreadyApplied: true });

      const detailSuspended = await request(server)
        .get(`/api/v1/admin/customers/${customerId}`)
        .set(auth(adminToken));
      expect(detailSuspended.body).toMatchObject({
        accountStatus: 'SUSPENDED',
      });

      // reactivate
      const reactivated = await request(server)
        .post(`/api/v1/admin/customers/${customerId}/reactivate`)
        .set(auth(adminToken))
        .send({});
      expect(reactivated.status).toBe(201);
      expect(reactivated.body).toMatchObject({
        accountStatus: 'ACTIVE',
        alreadyApplied: false,
        sessionsRevoked: 0,
      });
      await otpLogin(phones.customer, 200);

      // audit trail (actor from session, never body)
      const audits = await db.AuditLog.where({ adminId: adminId }).all();
      const actions = audits.map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          ADMIN_AUDIT_ACTIONS.CUSTOMER_SUSPEND,
          ADMIN_AUDIT_ACTIONS.CUSTOMER_REACTIVATE,
        ]),
      );
      const suspendAudit = audits.find(
        (a) => a.action === ADMIN_AUDIT_ACTIONS.CUSTOMER_SUSPEND,
      );
      expect(suspendAudit?.targetId).toBe(customerId);
      expect(suspendAudit?.afterJson).toMatchObject({
        accountStatus: 'SUSPENDED',
      });

      // notes
      if (notesTable) {
        const created = await request(server)
          .post(`/api/v1/admin/customers/${customerId}/notes`)
          .set(auth(adminToken))
          .send({ category: 'SUPPORT', body: '  Rappeler le client  ' });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
          customerId,
          adminId,
          category: 'SUPPORT',
          body: 'Rappeler le client',
          authorDisplayName: 'Customer Admin E2E',
        });
        const bad = await request(server)
          .post(`/api/v1/admin/customers/${customerId}/notes`)
          .set(auth(adminToken))
          .send({ category: 'NOPE', body: 'x' });
        expect(bad.status).toBe(400);
        const notes = await request(server)
          .get(`/api/v1/admin/customers/${customerId}/notes?limit=5`)
          .set(auth(readerToken));
        expect(notes.status).toBe(200);
        expect(notes.body).toMatchObject({ total: 1, limit: 5, offset: 0 });
      }
    } finally {
      for (const phone of e164) {
        await cleanup(phone);
      }
    }
  });

  it('refuses suspend/reactivate when the Account is shared with an AdminProfile', async () => {
    const server = app.getHttpServer();
    const suffix = Date.now().toString().slice(-6);
    const phones = {
      shared: `0575${suffix}`,
      admin: `0576${suffix}`,
    };
    const e164: string[] = [];
    try {
      const sharedToken = await authenticate(phones.shared);
      const adminToken = await authenticate(phones.admin);
      const sharedAccount = await authMe(sharedToken);
      const adminAccount = await authMe(adminToken);
      e164.push(sharedAccount.phone, adminAccount.phone);
      const customerId = await seedCustomerProfile(
        sharedAccount.id,
        'Shared Admin Customer',
      );
      await seedAdmin(sharedAccount.id, `shared-${suffix}`, [
        ADMIN_PERMISSIONS.CUSTOMERS_READ,
      ]);
      await seedAdmin(adminAccount.id, `actor-${suffix}`, [
        ADMIN_PERMISSIONS.CUSTOMERS_READ,
        ADMIN_PERMISSIONS.CUSTOMERS_SUSPEND,
      ]);
      const detail = await request(server)
        .get(`/api/v1/admin/customers/${customerId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(detail.body).toMatchObject({
        colocated: { hasAdminProfile: true },
      });
      for (const action of ['suspend', 'reactivate']) {
        const response = await request(server)
          .post(`/api/v1/admin/customers/${customerId}/${action}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(response.status).toBe(409);
        expect((response.body as ErrorBody).error.code).toBe(
          'ADMIN_CUSTOMER_ACCOUNT_CONFLICT',
        );
      }
      const row = await prisma
        .getDb()
        .orm.public.Account.where({ id: sharedAccount.id })
        .first();
      expect(row?.status).toBe('ACTIVE');
      // Shared account's own session survives the refused command.
      await authMe(sharedToken);
    } finally {
      for (const phone of e164) {
        await cleanup(phone);
      }
    }
  });
});
