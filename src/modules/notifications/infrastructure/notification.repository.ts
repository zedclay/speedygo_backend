import { Injectable } from '@nestjs/common';
import { createUuidV7 } from '../../../common/utils/uuid-v7';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import {
  pgNow,
  pgTimestamptz,
  pgVarchar,
} from '../../../infrastructure/database/pg-values';
import {
  notificationConfigurationInvalid,
  notificationIntegrityConflict,
  notificationNotFound,
} from '../domain/notification.errors';
import {
  NOTIFICATION_ADVISORY_LOCK_CLASS,
  notificationAdvisoryObjectId,
} from '../domain/notification.policy';
import type {
  DeviceTokenRecord,
  NotificationDeliveryLogRecord,
  NotificationRecord,
  NotificationTypeV1,
} from '../domain/notification.types';

export type OrmClient = {
  orm: SpeedyGoDb['orm'];
  query?: (plan: unknown) => unknown;
};

function orm(client: OrmClient) {
  return client.orm.public;
}

async function consumeQueryRows<T>(result: unknown): Promise<T[]> {
  if (Array.isArray(result)) {
    return result as T[];
  }
  if (
    result != null &&
    typeof (result as Promise<unknown>).then === 'function'
  ) {
    return consumeQueryRows(await (result as Promise<unknown>));
  }
  if (
    result != null &&
    typeof result === 'object' &&
    Symbol.asyncIterator in result
  ) {
    const rows: T[] = [];
    for await (const row of result as AsyncIterable<T>) {
      rows.push(row);
    }
    return rows;
  }
  throw notificationConfigurationInvalid(
    'Notification database query returned an unexpected result',
  );
}

function toNotification(row: {
  id: string;
  accountId: string;
  templateId: string | null;
  title: string;
  body: string;
  category: string;
  read: boolean;
  createdAt: string;
}): NotificationRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    templateId: row.templateId,
    title: row.title,
    body: row.body,
    category: row.category,
    read: row.read,
    createdAt: row.createdAt,
  };
}

function toDelivery(row: {
  id: string;
  notificationId: string;
  channel: string;
  status: string;
  providerReference: string | null;
  sentAt: string | null;
  createdAt: string;
}): NotificationDeliveryLogRecord {
  return {
    id: row.id,
    notificationId: row.notificationId,
    channel: row.channel,
    status: row.status,
    providerReference: row.providerReference,
    sentAt: row.sentAt,
    createdAt: row.createdAt,
  };
}

function toDeviceToken(row: {
  id: string;
  accountId: string;
  deviceId: string | null;
  token: string;
  platform: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}): DeviceTokenRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    deviceId: row.deviceId,
    token: row.token,
    platform: row.platform,
    active: row.active,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class NotificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(): SpeedyGoDb {
    return this.prisma.getDb();
  }

  asClient(client?: OrmClient): OrmClient {
    return client ?? this.db();
  }

  runInTransaction<T>(fn: (tx: OrmClient) => Promise<T>): Promise<T> {
    return this.db().transaction(async (tx: OrmClient) => fn(tx));
  }

  async lockLogicalNotification(
    type: NotificationTypeV1,
    sourceId: string,
    accountId: string,
    client: OrmClient,
  ): Promise<void> {
    if (typeof client.query !== 'function') {
      return;
    }
    const objectId = notificationAdvisoryObjectId(type, sourceId, accountId);
    const plan = this.db().raw.sql`
        SELECT 1::int4 AS locked
        WHERE (
          SELECT CASE
            WHEN pg_advisory_xact_lock(${NOTIFICATION_ADVISORY_LOCK_CLASS}, ${objectId}) IS NULL
              THEN 1
            ELSE 1
          END
        ) = 1
      `
      .returnsRow({
        locked: 'pg/int4@1',
      })
      .build();
    await consumeQueryRows(client.query(plan));
  }

  async findByAccountCategory(
    accountId: string,
    category: string,
    client?: OrmClient,
  ): Promise<NotificationRecord[]> {
    const rows = await orm(this.asClient(client))
      .Notification.where({
        accountId,
        category: pgVarchar<64>(category),
      })
      .all();
    return rows.map(toNotification);
  }

  async createNotification(
    input: {
      accountId: string;
      title: string;
      body: string;
      category: string;
      templateId?: string | null;
    },
    client: OrmClient,
  ): Promise<NotificationRecord> {
    const id = createUuidV7();
    const now = pgNow();
    await orm(client).Notification.create({
      id,
      accountId: input.accountId,
      templateId: input.templateId ?? null,
      title: input.title,
      body: input.body,
      category: pgVarchar<64>(input.category),
      read: false,
      createdAt: now,
    });
    const row = await orm(client).Notification.where({ id }).first();
    if (!row) {
      throw notificationConfigurationInvalid('Notification create failed');
    }
    return toNotification(row);
  }

  async createDeliveryLog(
    input: {
      notificationId: string;
      channel: string;
      status: string;
      providerReference?: string | null;
      sentAt?: Date | null;
    },
    client: OrmClient,
  ): Promise<NotificationDeliveryLogRecord> {
    const id = createUuidV7();
    const now = pgNow();
    await orm(client).NotificationDeliveryLog.create({
      id,
      notificationId: input.notificationId,
      channel: pgVarchar<32>(input.channel),
      status: pgVarchar<64>(input.status),
      providerReference:
        input.providerReference === undefined ||
        input.providerReference === null
          ? null
          : pgVarchar<255>(input.providerReference),
      sentAt:
        input.sentAt === undefined || input.sentAt === null
          ? null
          : pgTimestamptz(input.sentAt.toISOString()),
      createdAt: now,
    });
    const row = await orm(client).NotificationDeliveryLog.where({ id }).first();
    if (!row) {
      throw notificationConfigurationInvalid('Delivery log create failed');
    }
    return toDelivery(row);
  }

  async listForAccount(
    accountId: string,
    page: { limit: number; offset: number; typeFilter?: string[] },
  ): Promise<{ items: NotificationRecord[]; total: number }> {
    const all = await orm(this.db()).Notification.where({ accountId }).all();
    const sorted = [...all].sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
    );
    // Apply optional type filter: category starts with "{TYPE}:" prefix.
    const filtered =
      page.typeFilter && page.typeFilter.length > 0
        ? sorted.filter((row) =>
            (page.typeFilter as string[]).some((t) =>
              row.category.startsWith(`${t}:`),
            ),
          )
        : sorted;
    const total = filtered.length;
    const items = filtered
      .slice(page.offset, page.offset + page.limit)
      .map(toNotification);
    return { items, total };
  }

  async countUnread(accountId: string): Promise<number> {
    const rows = await orm(this.db())
      .Notification.where({ accountId, read: false })
      .all();
    return rows.length;
  }

  async findOwned(
    accountId: string,
    notificationId: string,
  ): Promise<NotificationRecord | null> {
    const row = await orm(this.db())
      .Notification.where({ id: notificationId, accountId })
      .first();
    return row ? toNotification(row) : null;
  }

  async markRead(
    accountId: string,
    notificationId: string,
  ): Promise<NotificationRecord> {
    const existing = await this.findOwned(accountId, notificationId);
    if (!existing) {
      throw notificationNotFound();
    }
    if (existing.read) {
      return existing;
    }
    await orm(this.db())
      .Notification.where({ id: notificationId, accountId })
      .update({ read: true });
    const row = await this.findOwned(accountId, notificationId);
    if (!row) {
      throw notificationConfigurationInvalid('Notification mark-read failed');
    }
    return row;
  }

  /**
   * Re-open an owned inbox row after a later legitimate submit that shares
   * the same category (Driver verification: sourceId = driver profile id).
   * Bumps createdAt so list ordering/timestamps reflect the later submit;
   * does not create a second row.
   */
  async resurfaceOwned(
    accountId: string,
    notificationId: string,
    title: string,
    body: string,
  ): Promise<NotificationRecord> {
    const existing = await this.findOwned(accountId, notificationId);
    if (!existing) {
      throw notificationNotFound();
    }
    const now = pgNow();
    await orm(this.db())
      .Notification.where({ id: notificationId, accountId })
      .update({
        read: false,
        title: title.trim(),
        body: body.trim(),
        createdAt: now,
      });
    const row = await this.findOwned(accountId, notificationId);
    if (!row) {
      throw notificationConfigurationInvalid('Notification resurface failed');
    }
    return row;
  }

  async findMerchantIdsBySubmissionIds(
    submissionIds: readonly string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (submissionIds.length === 0) return out;
    const db = this.db();
    for (const submissionId of submissionIds) {
      const plan = db.raw.sql`
          SELECT id, merchant_id AS "merchantId"
          FROM merchant_verification_submissions
          WHERE id = ${submissionId}
        `
        .returnsRow({
          id: 'pg/uuid@1',
          merchantId: 'pg/uuid@1',
        })
        .build();
      for await (const row of db.runtime().query(plan)) {
        out.set(row.id, row.merchantId);
      }
    }
    return out;
  }

  async markAllRead(accountId: string): Promise<number> {
    const unread = await orm(this.db())
      .Notification.where({ accountId, read: false })
      .all();
    for (const row of unread) {
      await orm(this.db())
        .Notification.where({ id: row.id })
        .update({ read: true });
    }
    return unread.length;
  }

  async findActiveDeviceTokens(
    accountId: string,
  ): Promise<DeviceTokenRecord[]> {
    const rows = await orm(this.db())
      .DeviceToken.where({ accountId, active: true })
      .all();
    return rows.map(toDeviceToken);
  }

  async upsertDeviceToken(input: {
    accountId: string;
    deviceId: string | null;
    token: string;
    platform: string;
  }): Promise<DeviceTokenRecord> {
    return this.runInTransaction(async (tx) => {
      const byToken = await orm(tx)
        .DeviceToken.where({ token: input.token })
        .first();
      const now = pgNow();
      if (byToken) {
        // An inactive token was released (logout / provider invalidation) and
        // may be claimed by the Account now signed in on that install.
        if (byToken.accountId !== input.accountId && byToken.active) {
          throw notificationIntegrityConflict(
            'Push token is registered to another account',
          );
        }
        await orm(tx)
          .DeviceToken.where({ id: byToken.id })
          .update({
            accountId: input.accountId,
            deviceId: input.deviceId,
            platform: pgVarchar<32>(input.platform),
            active: true,
            updatedAt: now,
          });
        const row = await orm(tx).DeviceToken.where({ id: byToken.id }).first();
        if (!row) {
          throw notificationConfigurationInvalid('DeviceToken update failed');
        }
        return toDeviceToken(row);
      }
      if (input.deviceId) {
        for (const existing of await orm(tx)
          .DeviceToken.where({ deviceId: input.deviceId, active: true })
          .all()) {
          await orm(tx)
            .DeviceToken.where({ id: existing.id })
            .update({ active: false, updatedAt: now });
        }
      }
      const id = createUuidV7();
      await orm(tx).DeviceToken.create({
        id,
        accountId: input.accountId,
        deviceId: input.deviceId,
        token: input.token,
        platform: pgVarchar<32>(input.platform),
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      const row = await orm(tx).DeviceToken.where({ id }).first();
      if (!row) {
        throw notificationConfigurationInvalid('DeviceToken create failed');
      }
      return toDeviceToken(row);
    });
  }

  async deactivateDeviceToken(accountId: string, token: string): Promise<void> {
    const row = await orm(this.db())
      .DeviceToken.where({ accountId, token })
      .first();
    if (!row) {
      return;
    }
    await orm(this.db())
      .DeviceToken.where({ id: row.id })
      .update({ active: false, updatedAt: pgNow() });
  }

  async deactivateDeviceTokenById(id: string): Promise<void> {
    await orm(this.db())
      .DeviceToken.where({ id, active: true })
      .update({ active: false, updatedAt: pgNow() });
  }

  async findNotificationById(id: string): Promise<NotificationRecord | null> {
    const row = await orm(this.db()).Notification.where({ id }).first();
    return row ? toNotification(row) : null;
  }

  async findDeliveryLog(
    notificationId: string,
    channel: string,
  ): Promise<NotificationDeliveryLogRecord | null> {
    const row = await orm(this.db())
      .NotificationDeliveryLog.where({
        notificationId,
        channel: pgVarchar<32>(channel),
      })
      .first();
    return row ? toDelivery(row) : null;
  }

  async updateDeliveryLog(
    id: string,
    input: {
      status: string;
      providerReference: string | null;
      sentAt: Date | null;
    },
  ): Promise<void> {
    await orm(this.db())
      .NotificationDeliveryLog.where({ id })
      .update({
        status: pgVarchar<64>(input.status),
        providerReference:
          input.providerReference === null
            ? null
            : pgVarchar<255>(input.providerReference.slice(0, 255)),
        sentAt:
          input.sentAt === null
            ? null
            : pgTimestamptz(input.sentAt.toISOString()),
      });
  }

  /**
   * Send-time authorization + staleness snapshot for a merchant new-order Push.
   * Reads current state only (membership, account status, order status).
   */
  async findMerchantOrderPushContext(
    accountId: string,
    orderId: string,
  ): Promise<{
    accountStatus: string | null;
    merchantId: string | null;
    branchId: string | null;
    memberRole: string | null;
    orderStatus: string | null;
    fulfillmentStatus: string | null;
  }> {
    const account = await orm(this.db()).Account.where({ id: accountId }).first();
    const order = await orm(this.db()).Order.where({ id: orderId }).first();
    const branch = order
      ? await orm(this.db())
          .MerchantBranch.where({ id: order.merchantBranchId })
          .first()
      : null;
    const member = branch
      ? await orm(this.db())
          .MerchantMember.where({ merchantId: branch.merchantId, accountId })
          .first()
      : null;
    return {
      accountStatus: account?.status ?? null,
      merchantId: branch?.merchantId ?? null,
      branchId: order?.merchantBranchId ?? null,
      memberRole: member?.role ?? null,
      orderStatus: order?.status ?? null,
      fulfillmentStatus: order?.fulfillmentStatus ?? null,
    };
  }

  /**
   * Send-time authorization + staleness snapshot for a Customer order Push.
   * Order.customerId is the CustomerProfile id; eligibility is that profile's Account.
   */
  async findCustomerOrderPushContext(
    accountId: string,
    orderId: string,
  ): Promise<{
    accountStatus: string | null;
    customerAccountId: string | null;
    orderStatus: string | null;
  }> {
    const account = await orm(this.db()).Account.where({ id: accountId }).first();
    const order = await orm(this.db()).Order.where({ id: orderId }).first();
    const profile = order
      ? await orm(this.db())
          .CustomerProfile.where({ id: order.customerId })
          .first()
      : null;
    return {
      accountStatus: account?.status ?? null,
      customerAccountId: profile?.accountId ?? null,
      orderStatus: order?.status ?? null,
    };
  }

  /**
   * Send-time snapshot for a Driver MATCH_OFFER Push.
   * Offer expiry is assignedAt + MATCHING_OFFER_TIMEOUT_MS (not stored).
   */
  async findMatchOfferPushContext(
    accountId: string,
    assignmentId: string,
  ): Promise<{
    accountStatus: string | null;
    driverAccountId: string | null;
    assignmentStatus: string | null;
    assignedAt: string | null;
    acceptedAt: string | null;
    releasedAt: string | null;
  }> {
    const account = await orm(this.db()).Account.where({ id: accountId }).first();
    const assignment = await orm(this.db())
      .DriverAssignment.where({ id: assignmentId })
      .first();
    const profile = assignment
      ? await orm(this.db())
          .DriverProfile.where({ id: assignment.driverId })
          .first()
      : null;
    const iso = (value: unknown): string | null => {
      if (value == null) return null;
      if (typeof value === 'string') return value;
      if (value instanceof Date) return value.toISOString();
      return String(value);
    };
    return {
      accountStatus: account?.status ?? null,
      driverAccountId: profile?.accountId ?? null,
      assignmentStatus: assignment?.status ?? null,
      assignedAt: iso(assignment?.assignedAt),
      acceptedAt: iso(assignment?.acceptedAt),
      releasedAt: iso(assignment?.releasedAt),
    };
  }

  /**
   * Merchant members with ORDER_READ (OWNER/MANAGER/STAFF) for operational notices.
   */
  async listMerchantOrderRecipientAccountIds(
    merchantId: string,
  ): Promise<string[]> {
    const members = await orm(this.db())
      .MerchantMember.where({ merchantId })
      .all();
    const accounts = new Set<string>();
    for (const member of members) {
      if (
        member.role === 'OWNER' ||
        member.role === 'MANAGER' ||
        member.role === 'STAFF'
      ) {
        accounts.add(member.accountId);
      }
    }
    return [...accounts].sort();
  }

  /**
   * Merchant members with SETTLEMENT_READ (OWNER/MANAGER only).
   */
  async listMerchantSettlementRecipientAccountIds(
    merchantId: string,
  ): Promise<string[]> {
    const members = await orm(this.db())
      .MerchantMember.where({ merchantId })
      .all();
    const accounts = new Set<string>();
    for (const member of members) {
      if (member.role === 'OWNER' || member.role === 'MANAGER') {
        accounts.add(member.accountId);
      }
    }
    return [...accounts].sort();
  }

  async findCustomerAccountIdByCustomerId(
    customerId: string,
  ): Promise<string | null> {
    const profile = await orm(this.db())
      .CustomerProfile.where({ id: customerId })
      .first();
    return profile?.accountId ?? null;
  }

  async findDriverAccountIdByDriverId(
    driverId: string,
  ): Promise<string | null> {
    const profile = await orm(this.db())
      .DriverProfile.where({ id: driverId })
      .first();
    return profile?.accountId ?? null;
  }

  /** Short order reference for user-visible copy; null for unknown orders. */
  async findOrderReference(orderId: string): Promise<string | null> {
    const order = await orm(this.db()).Order.where({ id: orderId }).first();
    return order?.orderReference ?? null;
  }

  async findOrderNotifyContext(orderId: string): Promise<{
    orderId: string;
    customerId: string;
    publicReference: string;
    merchantId: string | null;
  } | null> {
    const order = await orm(this.db()).Order.where({ id: orderId }).first();
    if (!order) return null;
    const branch = await orm(this.db())
      .MerchantBranch.where({ id: order.merchantBranchId })
      .first();
    return {
      orderId: order.id,
      customerId: order.customerId,
      publicReference: order.publicReference,
      merchantId: branch?.merchantId ?? null,
    };
  }

  async findPaymentNotifyContext(paymentId: string): Promise<{
    paymentId: string;
    orderId: string;
    customerId: string;
    publicReference: string;
    status: string;
  } | null> {
    const payment = await orm(this.db())
      .Payment.where({ id: paymentId })
      .first();
    if (!payment) return null;
    const order = await this.findOrderNotifyContext(payment.orderId);
    if (!order) return null;
    return {
      paymentId: payment.id,
      orderId: order.orderId,
      customerId: order.customerId,
      publicReference: order.publicReference,
      status: payment.status,
    };
  }

  async findRefundNotifyContext(refundId: string): Promise<{
    refundId: string;
    orderId: string;
    customerId: string;
    publicReference: string;
    status: string;
  } | null> {
    const refund = await orm(this.db()).Refund.where({ id: refundId }).first();
    if (!refund) return null;
    const order = await this.findOrderNotifyContext(refund.orderId);
    if (!order) return null;
    return {
      refundId: refund.id,
      orderId: order.orderId,
      customerId: order.customerId,
      publicReference: order.publicReference,
      status: refund.status,
    };
  }

  /**
   * Admin Accounts whose active Role currently grants `permissionCode`.
   * Used for Admin operational notification fan-out (A006).
   */
  async findAdminAccountIdsWithPermission(
    permissionCode: string,
  ): Promise<string[]> {
    const recipients =
      await this.findAdminRecipientsWithPermission(permissionCode);
    return recipients.map((r) => r.accountId);
  }

  /**
   * Admin recipients for operational fan-out, including preferred_locale
   * (fr|ar). Locale is AdminProfile-owned — never from source workflow actors.
   */
  async findAdminRecipientsWithPermission(
    permissionCode: string,
  ): Promise<Array<{ accountId: string; preferredLocale: string }>> {
    const db = this.db();
    const plan = db.raw.sql`
        SELECT DISTINCT a.id AS account_id, ap.preferred_locale
        FROM admin_profiles ap
        INNER JOIN accounts a ON a.id = ap.account_id
        INNER JOIN roles r ON r.id = ap.role_id
        INNER JOIN role_permissions rp ON rp.role_id = r.id
        INNER JOIN permissions p ON p.id = rp.permission_id
        WHERE r.active = true
          AND a.status = 'ACTIVE'
          AND p.code = ${permissionCode}
      `
      .returnsRow({
        account_id: 'pg/uuid@1',
        preferred_locale: {
          codecId: 'sql/varchar@1',
          typeParams: { length: 8 },
        },
      })
      .build();
    const out: Array<{ accountId: string; preferredLocale: string }> = [];
    for await (const row of db.runtime().query(plan)) {
      out.push({
        accountId: row.account_id,
        preferredLocale: row.preferred_locale,
      });
    }
    return out;
  }

  async listForAccountFiltered(
    accountId: string,
    input: {
      categoryPrefixes: readonly string[];
      unreadOnly?: boolean;
      limit: number;
      offset: number;
    },
  ): Promise<{ items: NotificationRecord[]; total: number; unreadCount: number }> {
    const all = await orm(this.db()).Notification.where({ accountId }).all();
    const prefixes = input.categoryPrefixes;
    const typed = all
      .map(toNotification)
      .filter((row) =>
        prefixes.some(
          (prefix) =>
            row.category === prefix || row.category.startsWith(`${prefix}:`),
        ),
      )
      .sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      );
    const unreadCount = typed.filter((row) => !row.read).length;
    const filtered = input.unreadOnly
      ? typed.filter((row) => !row.read)
      : typed;
    const total = filtered.length;
    const items = filtered.slice(input.offset, input.offset + input.limit);
    return { items, total, unreadCount };
  }

  async markAllReadFiltered(
    accountId: string,
    categoryPrefixes: readonly string[],
  ): Promise<number> {
    const all = await orm(this.db())
      .Notification.where({ accountId, read: false })
      .all();
    let marked = 0;
    for (const row of all) {
      const match = categoryPrefixes.some(
        (prefix) =>
          row.category === prefix || row.category.startsWith(`${prefix}:`),
      );
      if (!match) continue;
      await orm(this.db())
        .Notification.where({ id: row.id, accountId })
        .update({ read: true });
      marked += 1;
    }
    return marked;
  }

  async findNotificationTemplateByCode(
    code: string,
  ): Promise<NotificationTemplateRecord | null> {
    const row = await orm(this.db())
      .NotificationTemplate.where({ code: pgVarchar<128>(code) })
      .first();
    return row ? toNotificationTemplate(row) : null;
  }

  async findNotificationTemplateById(
    id: string,
  ): Promise<NotificationTemplateRecord | null> {
    const row = await orm(this.db()).NotificationTemplate.where({ id }).first();
    return row ? toNotificationTemplate(row) : null;
  }

  async listAdminNotificationTemplates(): Promise<NotificationTemplateRecord[]> {
    const rows = await orm(this.db()).NotificationTemplate.where({
      audience: pgVarchar<64>('ADMIN'),
      channel: pgVarchar<32>('IN_APP'),
    }).all();
    return rows.map(toNotificationTemplate).sort((a, b) =>
      a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
    );
  }

  async createNotificationTemplate(input: {
    code: string;
    audience: string;
    trigger: string;
    channel: string;
    titleTemplate: string;
    bodyTemplate: string;
    active: boolean;
  }): Promise<NotificationTemplateRecord> {
    const id = createUuidV7();
    const now = pgNow();
    await orm(this.db()).NotificationTemplate.create({
      id,
      code: pgVarchar<128>(input.code),
      audience: pgVarchar<64>(input.audience),
      trigger: pgVarchar<64>(input.trigger),
      channel: pgVarchar<32>(input.channel),
      titleTemplate: input.titleTemplate,
      bodyTemplate: input.bodyTemplate,
      active: input.active,
      createdAt: now,
      updatedAt: now,
    });
    const row = await this.findNotificationTemplateById(id);
    if (!row) {
      throw notificationConfigurationInvalid('NotificationTemplate create failed');
    }
    return row;
  }

  async updateNotificationTemplate(
    id: string,
    input: {
      titleTemplate: string;
      bodyTemplate: string;
      active: boolean;
    },
  ): Promise<NotificationTemplateRecord> {
    await orm(this.db())
      .NotificationTemplate.where({ id })
      .update({
        titleTemplate: input.titleTemplate,
        bodyTemplate: input.bodyTemplate,
        active: input.active,
        updatedAt: pgNow(),
      });
    const row = await this.findNotificationTemplateById(id);
    if (!row) {
      throw notificationNotFound();
    }
    return row;
  }
}

export type NotificationTemplateRecord = {
  id: string;
  code: string;
  audience: string;
  trigger: string;
  channel: string;
  titleTemplate: string;
  bodyTemplate: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

function toNotificationTemplate(row: {
  id: string;
  code: string;
  audience: string;
  trigger: string;
  channel: string;
  titleTemplate: string;
  bodyTemplate: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}): NotificationTemplateRecord {
  return {
    id: row.id,
    code: row.code,
    audience: row.audience,
    trigger: row.trigger,
    channel: row.channel,
    titleTemplate: row.titleTemplate,
    bodyTemplate: row.bodyTemplate,
    active: row.active,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
