/**
 * Database integration: per-delivery handoff proof flag created by the Prisma
 * migration graph on disposable `speedygo_test` — no Redis / no HTTP E2E.
 *
 * Config: test/jest-isolated-db.json
 * Refuse: any DATABASE_URL other than 127.0.0.1|localhost:5433/speedygo_test
 */
import {
  closeDb,
  getDb,
  resetDbClient,
  type SpeedyGoDb,
} from '../../../../prisma/db';

type QueryPlan = Parameters<ReturnType<SpeedyGoDb['runtime']>['query']>[0];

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

async function texts(plan: QueryPlan): Promise<string[]> {
  const out: string[] = [];
  for await (const row of getDb().runtime().query(plan)) {
    out.push(String((row as { v: unknown }).v));
  }
  return out;
}

describe('Delivery handoff proof schema (db integration)', () => {
  beforeAll(() => {
    resetDbClient();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('deliveries.handoff_proof_required is boolean NOT NULL DEFAULT false (legacy unless set)', async () => {
    const db = getDb();
    const column = db.raw.sql`
        SELECT (data_type || '|' || is_nullable || '|' || column_default)::text AS v
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'deliveries'
          AND column_name = 'handoff_proof_required'
      `
      .returnsRow({ v: 'pg/text@1' })
      .build();
    expect(await texts(column)).toEqual(['boolean|NO|false']);
  });
});
