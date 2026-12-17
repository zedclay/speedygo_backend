import { Injectable } from '@nestjs/common';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../../infrastructure/database/database.module';
import { createUuidV7 } from '../../../../common/utils/uuid-v7';
import { pgVarchar } from '../../../../infrastructure/database/pg-values';

export type AdminPasswordCredentialRow = {
  id: string;
  accountId: string;
  passwordHash: string;
};

async function consumeQueryRows(result: unknown): Promise<void> {
  if (Array.isArray(result)) return;
  if (result != null && typeof (result as Promise<unknown>).then === 'function') {
    await (result as Promise<unknown>);
    return;
  }
  if (
    result &&
    typeof (result as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      'function'
  ) {
    for await (const _ of result as AsyncIterable<unknown>) {
      /* drain */
    }
  }
}

@Injectable()
export class AdminPasswordRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(): SpeedyGoDb {
    return this.prisma.getDb();
  }

  async findHashByAccountId(
    accountId: string,
  ): Promise<AdminPasswordCredentialRow | null> {
    const plan = this.db()
      .raw.sql`
        SELECT id, account_id, password_hash
        FROM admin_password_credentials
        WHERE account_id = ${accountId}::uuid
        LIMIT 1
      `
      .returnsRow({
        id: 'pg/uuid@1',
        account_id: 'pg/uuid@1',
        password_hash: 'sql/varchar@1',
      })
      .build();
    for await (const row of this.db().runtime().query(plan)) {
      return {
        id: String(row.id),
        accountId: String(row.account_id),
        passwordHash: String(row.password_hash),
      };
    }
    return null;
  }

  async upsertHash(accountId: string, passwordHash: string): Promise<void> {
    const existing = await this.findHashByAccountId(accountId);
    if (existing) {
      const plan = this.db()
        .raw.sql`
          UPDATE admin_password_credentials
          SET password_hash = ${passwordHash},
              updated_at = NOW()
          WHERE account_id = ${accountId}::uuid
          RETURNING id
        `
        .returnsRow({ id: 'pg/uuid@1' })
        .build();
      await consumeQueryRows(this.db().runtime().query(plan));
      return;
    }
    const id = createUuidV7();
    const plan = this.db()
      .raw.sql`
        INSERT INTO admin_password_credentials (id, account_id, password_hash, created_at, updated_at)
        VALUES (${id}::uuid, ${accountId}::uuid, ${passwordHash}, NOW(), NOW())
        RETURNING id
      `
      .returnsRow({ id: 'pg/uuid@1' })
      .build();
    await consumeQueryRows(this.db().runtime().query(plan));
  }

  /**
   * Active Admin access = AdminProfile + Role.active.
   * Does not invent roles; reuses the account's existing Admin role.
   */
  async hasActiveAdminAccess(accountId: string): Promise<boolean> {
    const plan = this.db()
      .raw.sql`
        SELECT 1 AS ok
        FROM admin_profiles ap
        INNER JOIN roles r ON r.id = ap.role_id
        WHERE ap.account_id = ${accountId}::uuid
          AND r.active = TRUE
        LIMIT 1
      `
      .returnsRow({
        ok: 'pg/int4@1',
      })
      .build();
    for await (const _ of this.db().runtime().query(plan)) {
      return true;
    }
    return false;
  }

  async bindEmailIfAvailable(
    accountId: string,
    emailNormalized: string,
  ): Promise<'bound' | 'already' | 'missing' | 'conflict'> {
    const self = await this.db()
      .orm.public.Account.where({ id: accountId })
      .first();
    if (!self) return 'missing';
    if (self.email && self.email.toLowerCase() === emailNormalized) {
      return 'already';
    }
    const other = await this.db()
      .orm.public.Account.where({
        email: pgVarchar<255>(emailNormalized),
      })
      .first();
    if (other && other.id !== accountId) {
      return 'conflict';
    }
    const plan = this.db()
      .raw.sql`
        UPDATE accounts
        SET email = ${emailNormalized},
            updated_at = NOW()
        WHERE id = ${accountId}::uuid
        RETURNING id
      `
      .returnsRow({ id: 'pg/uuid@1' })
      .build();
    await consumeQueryRows(this.db().runtime().query(plan));
    return 'bound';
  }
}
