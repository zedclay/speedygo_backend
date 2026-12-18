#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/83000c81c6df4cb28e7bd795721b9e6b77184c7d782ed75d89cba8b8b2102301/contract';
import startContract from '../../snapshots/83000c81c6df4cb28e7bd795721b9e6b77184c7d782ed75d89cba8b8b2102301/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ad9d49ee3773a999331a3428eb94009653db4f87ced5b41295385d4c28f2c3da/contract';
import endContract from '../../snapshots/ad9d49ee3773a999331a3428eb94009653db4f87ced5b41295385d4c28f2c3da/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  rawSql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'admin_password_credentials',
        columns: [
          col('account_id', 'uuid', {
            notNull: true,
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn('now()'),
            codecRef: {
              codecId: 'pg/timestamptz-string@1',
              typeParams: { precision: 6 },
            },
          }),
          col('id', 'uuid', {
            notNull: true,
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('password_hash', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn('now()'),
            codecRef: {
              codecId: 'pg/timestamptz-string@1',
              typeParams: { precision: 6 },
            },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      // Same objects as db/manual-sql/20261218_order_reference.sql; the
      // order_reference column DEFAULT below depends on them.
      rawSql({
        id: 'orders.order_reference.allocator',
        label:
          'Create order_reference_seq and speedygo order reference functions',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: {
            schema: 'public',
            objectType: 'dependency',
            name: 'speedygo_next_order_reference',
          },
        },
        precheck: [
          {
            description: 'speedygo_next_order_reference() does not exist yet',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'speedygo_next_order_reference'
            ) AS "result"`,
          },
        ],
        execute: [
          {
            description: 'create order_reference_seq',
            sql: `CREATE SEQUENCE IF NOT EXISTS public.order_reference_seq
  AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO CYCLE`,
          },
          {
            description: 'create speedygo_format_order_reference(bigint)',
            sql: `CREATE OR REPLACE FUNCTION public.speedygo_format_order_reference(n bigint)
RETURNS character varying
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT ('SG-' || CASE WHEN n < 1000000 THEN lpad(n::text, 6, '0') ELSE n::text END)::character varying
$$`,
          },
          {
            description: 'create speedygo_next_order_reference()',
            sql: `CREATE OR REPLACE FUNCTION public.speedygo_next_order_reference()
RETURNS character varying
LANGUAGE sql VOLATILE
AS $$
  SELECT public.speedygo_format_order_reference(nextval('public.order_reference_seq'))
$$`,
          },
        ],
        postcheck: [
          {
            description: 'speedygo_next_order_reference() exists',
            sql: `SELECT EXISTS (
              SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'speedygo_next_order_reference'
            ) AS "result"`,
          },
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'orders',
        column: col('order_reference', 'character varying(32)', {
          notNull: true,
          default: fn('speedygo_next_order_reference()'),
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'admin_password_credentials',
        constraint: 'admin_password_credentials_account_id_key',
        columns: ['account_id'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'orders',
        constraint: 'orders_order_reference_key',
        columns: ['order_reference'],
      }),
      rawSql({
        id: 'orders.order_reference.format_check',
        label:
          'Add check constraint "orders_order_reference_format_chk" on "orders"',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: {
            schema: 'public',
            objectType: 'checkConstraint',
            name: 'orders_order_reference_format_chk',
            table: 'orders',
          },
        },
        precheck: [
          {
            description: 'orders_order_reference_format_chk does not exist yet',
            sql: `SELECT NOT EXISTS (
              SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_reference_format_chk'
            ) AS "result"`,
          },
        ],
        execute: [
          {
            description: 'add orders_order_reference_format_chk',
            sql: `ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_reference_format_chk
  CHECK (order_reference ~ '^SG-[0-9]{6,}$')`,
          },
        ],
        postcheck: [
          {
            description: 'orders_order_reference_format_chk exists',
            sql: `SELECT EXISTS (
              SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_reference_format_chk'
            ) AS "result"`,
          },
        ],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'admin_password_credentials',
        foreignKey: {
          name: 'admin_password_credentials_account_id_fkey',
          columns: ['account_id'],
          references: { schema: 'public', table: 'accounts', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
