import { Injectable } from '@nestjs/common';
import { createUuidV7 } from '../../../common/utils/uuid-v7';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import { pgNow, pgVarchar } from '../../../infrastructure/database/pg-values';
import { adminNotFound } from '../domain/admin.errors';
import { normalizeListQuery } from '../domain/admin.policy';
import type {
  AdminCustomerAddressItem,
  AdminCustomerColocated,
  AdminCustomerComplaintItem,
  AdminCustomerDetail,
  AdminCustomerInternalNoteItem,
  AdminCustomerListItem,
  AdminListQuery,
  AdminPaginatedResult,
} from '../domain/admin.types';

/** Prisma ORM handle or transaction context. `query` runs raw plans in-TX. */
export type AdminCustomerDbClient = {
  orm: SpeedyGoDb['orm'];
  query?: (plan: unknown) => unknown;
};

function orm(client: AdminCustomerDbClient) {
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
  throw new Error('Admin customer query returned an unexpected result');
}

function pageResult<T>(
  items: T[],
  total: number,
  query: AdminListQuery,
): AdminPaginatedResult<T> {
  return { items, total, limit: query.limit, offset: query.offset };
}

type NoteRow = {
  id: string;
  customer_id: string;
  admin_id: string;
  author_display_name: string;
  category: string;
  body: string;
  created_at: string;
};

function toNote(row: NoteRow): AdminCustomerInternalNoteItem {
  return {
    id: row.id,
    customerId: row.customer_id,
    adminId: row.admin_id,
    authorDisplayName: row.author_display_name,
    category: row.category,
    body: row.body,
    createdAt: row.created_at,
  };
}

const NOTE_ROW_CODECS = {
  id: 'pg/text@1',
  customer_id: 'pg/text@1',
  admin_id: 'pg/text@1',
  author_display_name: 'pg/text@1',
  category: 'pg/text@1',
  body: 'pg/text@1',
  created_at: 'pg/text@1',
} as const;

/**
 * Admin Customer reads + lifecycle/notes persistence.
 *
 * `customer_internal_notes` exists in DB + ERD (CUSTOMER_INTERNAL_NOTES_FOUNDATION.md)
 * but the emitted Prisma contract on this tree does not model it yet — notes use
 * raw SQL (same precedent as admin_profiles.preferred_locale) until contract sync.
 * No new tables are introduced here.
 */
@Injectable()
export class AdminCustomerRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(): SpeedyGoDb {
    return this.prisma.getDb();
  }

  private async rows<T>(
    plan: unknown,
    client?: AdminCustomerDbClient,
  ): Promise<T[]> {
    if (client?.query) {
      return consumeQueryRows<T>(client.query(plan));
    }
    return consumeQueryRows<T>(
      this.db()
        .runtime()
        .query(plan as never),
    );
  }

  async listCustomers(input: {
    limit?: number;
    offset?: number;
  }): Promise<AdminPaginatedResult<AdminCustomerListItem>> {
    const query = normalizeListQuery(input);
    const db = this.db();
    const counted = await orm(db)
      .CustomerProfile.where({})
      .aggregate((agg) => ({ total: agg.count() }));
    const profiles = await orm(db)
      .CustomerProfile.where({})
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    const accountIds = [...new Set(profiles.map((p) => p.accountId))];
    const accounts = accountIds.length
      ? await orm(db)
          .Account.where((account) => account.id.in(accountIds))
          .all()
      : [];
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return pageResult(
      profiles.map((profile) => {
        const account = byId.get(profile.accountId);
        return {
          id: profile.id,
          fullName: profile.fullName,
          avatarUrl: profile.avatarUrl,
          phone: account?.phone ?? null,
          accountStatus: account?.status ?? 'UNKNOWN',
          createdAt: profile.createdAt,
        };
      }),
      Number(counted.total),
      query,
    );
  }

  async getCustomerDetail(
    id: string,
    client: AdminCustomerDbClient = this.db(),
  ): Promise<AdminCustomerDetail> {
    const profile = await orm(client).CustomerProfile.where({ id }).first();
    if (!profile) {
      throw adminNotFound('Customer not found');
    }
    const account = await orm(client)
      .Account.where({ id: profile.accountId })
      .first();
    return {
      id: profile.id,
      fullName: profile.fullName,
      avatarUrl: profile.avatarUrl,
      phone: account?.phone ?? null,
      accountStatus: account?.status ?? 'UNKNOWN',
      createdAt: profile.createdAt,
      accountId: profile.accountId,
      colocated: await this.colocated(client, profile.accountId),
    };
  }

  async colocated(
    client: AdminCustomerDbClient,
    accountId: string,
  ): Promise<AdminCustomerColocated> {
    const db = orm(client);
    const [admin, driver, membership] = await Promise.all([
      db.AdminProfile.where({ accountId }).first(),
      db.DriverProfile.where({ accountId }).first(),
      db.MerchantMember.where({ accountId }).first(),
    ]);
    return {
      hasAdminProfile: Boolean(admin),
      hasDriverProfile: Boolean(driver),
      hasMerchantMembership: Boolean(membership),
    };
  }

  /** Resolves CustomerProfile → Account. Throws 404 when the customer is unknown. */
  async requireCustomerAccountId(
    client: AdminCustomerDbClient,
    customerId: string,
  ): Promise<string> {
    const profile = await orm(client)
      .CustomerProfile.where({ id: customerId })
      .first();
    if (!profile) {
      throw adminNotFound('Customer not found');
    }
    return profile.accountId;
  }

  /** Row-locks the Account and returns its current status (serializes lifecycle commands). */
  async lockAccountStatus(
    client: AdminCustomerDbClient,
    accountId: string,
  ): Promise<string> {
    const plan = this.db().raw.sql`
        SELECT status AS status
        FROM accounts
        WHERE id = ${accountId}::uuid
        FOR UPDATE
      `
      .returnsRow({ status: 'pg/varchar@1' })
      .build();
    const rows = await this.rows<{ status: string }>(plan, client);
    const row = rows[0];
    if (!row) {
      throw adminNotFound('Customer account not found');
    }
    return row.status;
  }

  async setAccountStatus(
    client: AdminCustomerDbClient,
    accountId: string,
    status: string,
  ): Promise<void> {
    await orm(client)
      .Account.where({ id: accountId })
      .update({ status: pgVarchar<64>(status), updatedAt: pgNow() });
  }

  async listAddresses(
    customerId: string,
  ): Promise<{ items: AdminCustomerAddressItem[] }> {
    const db = this.db();
    await this.requireCustomerAccountId(db, customerId);
    const rows = await orm(db)
      .Address.where({ customerId })
      .orderBy((row) => row.createdAt.desc())
      .select(
        'id',
        'customerId',
        'label',
        'addressText',
        'latitude',
        'longitude',
        'isDefault',
        'building',
        'floor',
        'entrance',
        'landmark',
        'createdAt',
        'updatedAt',
      )
      .limit(100)
      .all();
    return {
      items: rows.map((row) => ({
        id: row.id,
        customerId: row.customerId,
        label: row.label,
        addressText: row.addressText,
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        isDefault: row.isDefault,
        building: row.building ?? null,
        floor: row.floor ?? null,
        entrance: row.entrance ?? null,
        landmark: row.landmark ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    };
  }

  /** Support tickets created by the customer's Account (CUSTOMER_INTERNAL_NOTES complaints boundary). */
  async listComplaints(
    customerId: string,
    input: { limit?: number; offset?: number },
  ): Promise<AdminPaginatedResult<AdminCustomerComplaintItem>> {
    const query = normalizeListQuery(input);
    const db = this.db();
    const accountId = await this.requireCustomerAccountId(db, customerId);
    const counted = await orm(db)
      .SupportTicket.where({ createdByAccountId: accountId })
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(db)
      .SupportTicket.where({ createdByAccountId: accountId })
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        publicReference: row.publicReference,
        subject: row.subject ?? null,
        topicCode: row.topicCode ?? null,
        status: row.status,
        priority: row.priority,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async listNotes(
    customerId: string,
    input: { limit?: number; offset?: number },
  ): Promise<AdminPaginatedResult<AdminCustomerInternalNoteItem>> {
    const query = normalizeListQuery(input);
    const db = this.db();
    await this.requireCustomerAccountId(db, customerId);
    const countPlan = db.raw.sql`
        SELECT COUNT(*)::int4 AS cnt
        FROM customer_internal_notes
        WHERE customer_id = ${customerId}::uuid
      `
      .returnsRow({ cnt: 'pg/int4@1' })
      .build();
    const counted = await this.rows<{ cnt: number }>(countPlan);
    const plan = db.raw.sql`
        SELECT n.id::text AS id,
               n.customer_id::text AS customer_id,
               n.admin_id::text AS admin_id,
               p.display_name::text AS author_display_name,
               n.category::text AS category,
               n.body AS body,
               to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
        FROM customer_internal_notes n
        JOIN admin_profiles p ON p.id = n.admin_id
        WHERE n.customer_id = ${customerId}::uuid
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT ${query.limit}::int4 OFFSET ${query.offset}::int4
      `
      .returnsRow(NOTE_ROW_CODECS)
      .build();
    const rows = await this.rows<NoteRow>(plan);
    return pageResult(rows.map(toNote), Number(counted[0]?.cnt ?? 0), query);
  }

  async insertNote(
    client: AdminCustomerDbClient,
    input: {
      customerId: string;
      admin: { adminProfileId: string; displayName: string };
      category: string;
      body: string;
    },
  ): Promise<AdminCustomerInternalNoteItem> {
    const id = createUuidV7();
    const plan = this.db().raw.sql`
        INSERT INTO customer_internal_notes (id, customer_id, admin_id, category, body, created_at)
        VALUES (${id}::uuid, ${input.customerId}::uuid, ${input.admin.adminProfileId}::uuid, ${input.category}, ${input.body}, NOW())
        RETURNING id::text AS id,
                  customer_id::text AS customer_id,
                  admin_id::text AS admin_id,
                  ${input.admin.displayName}::text AS author_display_name,
                  category::text AS category,
                  body AS body,
                  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
      `
      .returnsRow(NOTE_ROW_CODECS)
      .build();
    const rows = await this.rows<NoteRow>(plan, client);
    const row = rows[0];
    if (!row) {
      throw new Error('CustomerInternalNote insert failed');
    }
    return toNote(row);
  }
}
