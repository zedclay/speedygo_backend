import { Injectable } from '@nestjs/common';
import { parseMoneyMinorDecimalString } from '../../../common/money/money-minor';
import { createUuidV7 } from '../../../common/utils/uuid-v7';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import {
  pgBigInt,
  pgNow,
  pgTimestamptz,
  pgVarchar,
} from '../../../infrastructure/database/pg-values';
import { promotionConfigurationInvalid } from '../domain/promotion.errors';
import {
  PROMOTION_ADVISORY_LOCK_CLASS,
  promotionAdvisoryObjectId,
} from '../domain/promotion.lock';
import { CUSTOMER_PROMOTION_DISCOVERY_FETCH_CAP } from '../domain/promotion.types';
import type {
  PromotionFundingV1,
  PromotionRecord,
  PromotionRedemptionRecord,
} from '../domain/promotion.types';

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
  throw promotionConfigurationInvalid(
    'Promotion database query returned an unexpected result',
  );
}

function toPromotion(row: {
  id: string;
  code: string;
  type: string;
  value: number;
  startsAt: string;
  endsAt: string;
  active: boolean;
  customerDiscoverable: boolean;
  customerLabel: string | null;
  createdAt: string;
  updatedAt: string;
}): PromotionRecord {
  return {
    id: row.id,
    code: String(row.code),
    type: String(row.type),
    value: Number(row.value),
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    active: Boolean(row.active),
    customerDiscoverable: Boolean(row.customerDiscoverable),
    customerLabel: row.customerLabel == null ? null : String(row.customerLabel),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toRedemption(row: {
  id: string;
  promotionId: string;
  customerId: string;
  orderId: string;
  discountAmountMinor: unknown;
  fundedBy: string;
  redeemedAt: string;
}): PromotionRedemptionRecord {
  return {
    id: row.id,
    promotionId: row.promotionId,
    customerId: row.customerId,
    orderId: row.orderId,
    discountAmountMinor: parseMoneyMinorDecimalString(row.discountAmountMinor),
    fundedBy: row.fundedBy as PromotionFundingV1,
    redeemedAt: row.redeemedAt,
  };
}

@Injectable()
export class PromotionRepository {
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

  async lockPromotion(promotionId: string, client: OrmClient): Promise<void> {
    if (typeof client.query !== 'function') {
      return;
    }
    const objectId = promotionAdvisoryObjectId(promotionId);
    const plan = this.db().raw.sql`
        SELECT 1::int4 AS locked
        WHERE (
          SELECT CASE
            WHEN pg_advisory_xact_lock(${PROMOTION_ADVISORY_LOCK_CLASS}, ${objectId}) IS NULL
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

  async findByNormalizedCode(
    code: string,
    client?: OrmClient,
  ): Promise<PromotionRecord | null> {
    const row = await orm(this.asClient(client))
      .Promotion.where({ code: pgVarchar<64>(code) })
      .first();
    return row ? toPromotion(row) : null;
  }

  async findById(
    id: string,
    client?: OrmClient,
  ): Promise<PromotionRecord | null> {
    const row = await orm(this.asClient(client))
      .Promotion.where({ id })
      .first();
    return row ? toPromotion(row) : null;
  }

  async createPromotion(
    input: {
      code: string;
      type: string;
      value: number;
      startsAt: string;
      endsAt: string;
      active: boolean;
      customerDiscoverable: boolean;
      customerLabel: string | null;
    },
    client?: OrmClient,
  ): Promise<PromotionRecord> {
    const db = this.asClient(client);
    const root = this.db();
    if (!root.raw || typeof db.query !== 'function') {
      throw promotionConfigurationInvalid(
        'Promotion create requires raw SQL for dual-column value storage',
      );
    }
    // DB check promotions_rate_value_bps:
    // RATE_* → value (bps) NOT NULL, value_amount NULL
    // FIXED_* → value NULL, value_amount NOT NULL (integer minor as numeric)
    const isRate =
      input.type === 'MERCHANT_RATE_BPS' || input.type === 'SPEEDYGO_RATE_BPS';
    const isFixed =
      input.type === 'MERCHANT_FIXED_MINOR' ||
      input.type === 'SPEEDYGO_FIXED_MINOR';
    if (!isRate && !isFixed) {
      throw promotionConfigurationInvalid(`Unsupported promotion type ${input.type}`);
    }
    const id = createUuidV7();
    const labelOrEmpty = input.customerLabel ?? '';
    const returns = {
      id: 'pg/uuid@1',
      code: 'sql/varchar@1',
      type: 'sql/varchar@1',
      value: 'pg/int4@1',
      starts_at: 'sql/varchar@1',
      ends_at: 'sql/varchar@1',
      active: 'pg/bool@1',
      customer_discoverable: 'pg/bool@1',
      customer_label: 'sql/varchar@1',
      created_at: 'sql/varchar@1',
      updated_at: 'sql/varchar@1',
    } as const;
    const plan = isRate
      ? root.raw
          .sql`
      INSERT INTO promotions (
        id, code, type, value, value_amount,
        starts_at, ends_at, active,
        customer_discoverable, customer_label,
        created_at, updated_at
      )
      VALUES (
        ${id}::uuid,
        ${input.code},
        ${input.type},
        ${input.value}::integer,
        NULL,
        ${input.startsAt}::timestamptz,
        ${input.endsAt}::timestamptz,
        ${input.active},
        ${input.customerDiscoverable},
        NULLIF(${labelOrEmpty}, ''),
        NOW(),
        NOW()
      )
      RETURNING
        id,
        code,
        type,
        value,
        starts_at::varchar AS starts_at,
        ends_at::varchar AS ends_at,
        active,
        customer_discoverable,
        customer_label,
        created_at::varchar AS created_at,
        updated_at::varchar AS updated_at
    `
          .returnsRow(returns)
          .build()
      : root.raw
          .sql`
      INSERT INTO promotions (
        id, code, type, value, value_amount,
        starts_at, ends_at, active,
        customer_discoverable, customer_label,
        created_at, updated_at
      )
      VALUES (
        ${id}::uuid,
        ${input.code},
        ${input.type},
        NULL,
        ${String(input.value)}::numeric(19,2),
        ${input.startsAt}::timestamptz,
        ${input.endsAt}::timestamptz,
        ${input.active},
        ${input.customerDiscoverable},
        NULLIF(${labelOrEmpty}, ''),
        NOW(),
        NOW()
      )
      RETURNING
        id,
        code,
        type,
        ROUND(value_amount)::integer AS value,
        starts_at::varchar AS starts_at,
        ends_at::varchar AS ends_at,
        active,
        customer_discoverable,
        customer_label,
        created_at::varchar AS created_at,
        updated_at::varchar AS updated_at
    `
          .returnsRow(returns)
          .build();
    const rows = await consumeQueryRows<{
      id: unknown;
      code: unknown;
      type: unknown;
      value: unknown;
      starts_at: unknown;
      ends_at: unknown;
      active: unknown;
      customer_discoverable: unknown;
      customer_label: unknown;
      created_at: unknown;
      updated_at: unknown;
    }>(db.query(plan));
    const row = rows[0];
    if (!row) {
      throw promotionConfigurationInvalid('Promotion create failed');
    }
    return toPromotion({
      id: String(row.id),
      code: String(row.code),
      type: String(row.type),
      value: Number(row.value),
      startsAt: String(row.starts_at),
      endsAt: String(row.ends_at),
      active: Boolean(row.active),
      customerDiscoverable: Boolean(row.customer_discoverable),
      customerLabel:
        row.customer_label == null ? null : String(row.customer_label),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    });
  }

  async setCustomerDiscovery(
    id: string,
    input: { customerDiscoverable: boolean; customerLabel?: string | null },
    client?: OrmClient,
  ): Promise<PromotionRecord> {
    const db = this.asClient(client);
    const patch: {
      customerDiscoverable: boolean;
      customerLabel?: ReturnType<typeof pgVarchar<64>> | null;
      updatedAt: ReturnType<typeof pgNow>;
    } = {
      customerDiscoverable: input.customerDiscoverable,
      updatedAt: pgNow(),
    };
    if (input.customerLabel !== undefined) {
      patch.customerLabel =
        input.customerLabel == null
          ? null
          : pgVarchar<64>(input.customerLabel);
    }
    await orm(db).Promotion.where({ id }).update(patch);
    const row = await orm(db).Promotion.where({ id }).first();
    if (!row) {
      throw promotionConfigurationInvalid('Promotion update failed');
    }
    return toPromotion(row);
  }

  async listDiscoverableCandidates(client?: OrmClient): Promise<PromotionRecord[]> {
    const rows = await orm(this.asClient(client))
      .Promotion.where({ customerDiscoverable: true, active: true })
      .orderBy((row) => row.endsAt.asc())
      .limit(CUSTOMER_PROMOTION_DISCOVERY_FETCH_CAP)
      .all();
    return rows.map(toPromotion);
  }

  async countAllRedemptions(client?: OrmClient): Promise<number> {
    const counted = await orm(this.asClient(client)).PromotionRedemption.aggregate(
      (agg) => ({ total: agg.count() }),
    );
    return Number(counted.total);
  }

  async findCustomerProfileIdByAccountId(
    accountId: string,
    client?: OrmClient,
  ): Promise<string | null> {
    const row = await orm(this.asClient(client))
      .CustomerProfile.where({ accountId })
      .first();
    return row?.id ?? null;
  }

  async setActive(
    id: string,
    active: boolean,
    client?: OrmClient,
  ): Promise<PromotionRecord> {
    const db = this.asClient(client);
    await orm(db)
      .Promotion.where({ id })
      .update({ active, updatedAt: pgNow() });
    const row = await orm(db).Promotion.where({ id }).first();
    if (!row) {
      throw promotionConfigurationInvalid('Promotion update failed');
    }
    return toPromotion(row);
  }

  async countRedemptionsForOrder(
    orderId: string,
    client?: OrmClient,
  ): Promise<number> {
    const rows = await orm(this.asClient(client))
      .PromotionRedemption.where({ orderId })
      .all();
    return rows.length;
  }

  async createRedemption(
    input: {
      promotionId: string;
      customerId: string;
      orderId: string;
      discountAmountMinor: number | bigint;
      fundedBy: PromotionFundingV1;
      redeemedAt: Date;
    },
    client: OrmClient,
  ): Promise<PromotionRedemptionRecord> {
    const id = createUuidV7();
    await orm(client).PromotionRedemption.create({
      id,
      promotionId: input.promotionId,
      customerId: input.customerId,
      orderId: input.orderId,
      discountAmountMinor: pgBigInt(input.discountAmountMinor),
      fundedBy: input.fundedBy,
      redeemedAt: pgTimestamptz(input.redeemedAt.toISOString()),
    });
    const row = await orm(client).PromotionRedemption.where({ id }).first();
    if (!row) {
      throw promotionConfigurationInvalid('Promotion redemption create failed');
    }
    return toRedemption(row);
  }

  async listRedemptionsForOrder(
    orderId: string,
    client?: OrmClient,
  ): Promise<PromotionRedemptionRecord[]> {
    const rows = await orm(this.asClient(client))
      .PromotionRedemption.where({ orderId })
      .all();
    return rows.map(toRedemption);
  }
}
