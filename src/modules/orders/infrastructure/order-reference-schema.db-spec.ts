/**
 * Database integration: short order reference objects created by the Prisma
 * migration graph on disposable `speedygo_test` (allocator function,
 * sequence-backed column DEFAULT, UNIQUE and format CHECK) — no Redis / no
 * HTTP E2E.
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

describe('Order reference schema (db integration)', () => {
  beforeAll(() => {
    resetDbClient();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('allocates increasing SG- references from the sequence', async () => {
    const db = getDb();
    const plan = db.raw.sql`
        SELECT speedygo_next_order_reference()::text AS v
        UNION ALL
        SELECT speedygo_next_order_reference()::text
      `
      .returnsRow({ v: 'pg/text@1' })
      .build();
    const [a, b] = await texts(plan);
    expect(a).toMatch(/^SG-\d{6,}$/);
    expect(b).toMatch(/^SG-\d{6,}$/);
    expect(Number(b.slice(3))).toBeGreaterThan(Number(a.slice(3)));
  });

  it('formats seven-digit numbers without truncation', async () => {
    const db = getDb();
    const plan = db.raw.sql`
        SELECT speedygo_format_order_reference(1234567)::text AS v
      `
      .returnsRow({ v: 'pg/text@1' })
      .build();
    expect(await texts(plan)).toEqual(['SG-1234567']);
  });

  it('orders.order_reference is NOT NULL with the allocator DEFAULT, UNIQUE and format CHECK', async () => {
    const db = getDb();
    const column = db.raw.sql`
        SELECT (is_nullable || '|' || column_default)::text AS v
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'orders'
          AND column_name = 'order_reference'
      `
      .returnsRow({ v: 'pg/text@1' })
      .build();
    expect(await texts(column)).toEqual(['NO|speedygo_next_order_reference()']);

    const constraints = db.raw.sql`
        SELECT (conname::text || '|' || contype::text) AS v
        FROM pg_constraint
        WHERE conrelid = 'public.orders'::regclass
          AND conname IN ('orders_order_reference_key', 'orders_order_reference_format_chk')
        ORDER BY conname
      `
      .returnsRow({ v: 'pg/text@1' })
      .build();
    expect(await texts(constraints)).toEqual([
      'orders_order_reference_format_chk|c',
      'orders_order_reference_key|u',
    ]);
  });
});
