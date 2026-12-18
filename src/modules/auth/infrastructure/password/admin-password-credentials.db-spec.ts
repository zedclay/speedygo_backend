/**
 * Database integration: AdminPasswordRepository against the
 * admin_password_credentials table created by the Prisma migration graph on
 * disposable `speedygo_test` — no Redis / no HTTP E2E.
 *
 * Config: test/jest-isolated-db.json
 * Refuse: any DATABASE_URL other than 127.0.0.1|localhost:5433/speedygo_test
 */
import {
  closeDb,
  getDb,
  resetDbClient,
  type SpeedyGoDb,
} from '../../../../../prisma/db';
import { PrismaService } from '../../../../infrastructure/database/database.module';
import {
  pgNow,
  pgVarchar,
} from '../../../../infrastructure/database/pg-values';
import { AdminPasswordRepository } from './admin-password.repository';

function assertIsolatedTestDb(): void {
  const raw = process.env['DATABASE_URL'];
  if (!raw) throw new Error('refused: DATABASE_URL is not set');
  const url = new URL(raw);
  const host = url.hostname;
  if (
    url.pathname !== '/speedygo_test' ||
    url.port !== '5433' ||
    (host !== '127.0.0.1' && host !== 'localhost')
  ) {
    throw new Error(
      'refused: target is not speedygo_test on 127.0.0.1:5433 (no operational DB)',
    );
  }
}

assertIsolatedTestDb();

const ACCOUNT = '01a1b10c-2000-7000-8000-00000000c101';

describe('Admin password credentials (db integration)', () => {
  let repo: AdminPasswordRepository;

  beforeAll(async () => {
    resetDbClient();
    repo = new AdminPasswordRepository(new PrismaService());
    const db = getDb();
    await cleanup(db);
    const now = pgNow();
    await db.orm.public.Account.create({
      id: ACCOUNT,
      phone: pgVarchar<32>('+213550019101'),
      email: null,
      status: pgVarchar<64>('ACTIVE'),
      createdAt: now,
      updatedAt: now,
    });
  });

  afterAll(async () => {
    try {
      await cleanup(getDb());
    } finally {
      await closeDb();
    }
  });

  it('inserts, reads and updates one credential per account', async () => {
    expect(await repo.findHashByAccountId(ACCOUNT)).toBeNull();

    await repo.upsertHash(ACCOUNT, '$argon2id$v=19$db-spec-first');
    const first = await repo.findHashByAccountId(ACCOUNT);
    expect(first?.passwordHash).toBe('$argon2id$v=19$db-spec-first');

    await repo.upsertHash(ACCOUNT, '$argon2id$v=19$db-spec-second');
    const second = await repo.findHashByAccountId(ACCOUNT);
    expect(second?.id).toBe(first?.id);
    expect(second?.passwordHash).toBe('$argon2id$v=19$db-spec-second');
  });
});

async function cleanup(db: SpeedyGoDb): Promise<void> {
  const plan = db.raw.sql`
      DELETE FROM admin_password_credentials WHERE account_id = ${ACCOUNT}::uuid
      RETURNING id
    `
    .returnsRow({ id: 'pg/uuid@1' })
    .build();
  for await (const _ of db.runtime().query(plan)) {
    /* drain */
  }
  try {
    await db.orm.public.Account.where({ id: ACCOUNT }).delete();
  } catch {
    /* absent */
  }
}
