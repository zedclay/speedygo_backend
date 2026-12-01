#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/83000c81c6df4cb28e7bd795721b9e6b77184c7d782ed75d89cba8b8b2102301/contract';
import endContract from '../../snapshots/83000c81c6df4cb28e7bd795721b9e6b77184c7d782ed75d89cba8b8b2102301/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f2f8d3dd52add96c6cd1d154f4b9dd9f2b18b394a0a878dd4e58841edaacbd3b/contract';
import startContract from '../../snapshots/f2f8d3dd52add96c6cd1d154f4b9dd9f2b18b394a0a878dd4e58841edaacbd3b/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: 'public',
        table: 'product_images',
        constraint: 'product_images_product_id_key',
      }),
      this.addColumn({
        schema: 'public',
        table: 'addresses',
        column: col('recipient_name', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'addresses',
        column: col('recipient_phone', 'character varying(32)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'cart_items',
        column: col('note', 'character varying(200)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('assignment_id', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('assignment_version', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('attempt_count', 'int4', {
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('code_sealed', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('expires_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-string@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('locked_until', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-string@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('max_attempts', 'int4', {
          default: lit(5),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'delivery_proofs',
        column: col('status', 'character varying(64)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 64 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'order_delivery_address_snapshots',
        column: col('recipient_name', 'character varying(100)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'order_delivery_address_snapshots',
        column: col('recipient_phone', 'character varying(32)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 32 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'order_items',
        column: col('note_snapshot', 'character varying(200)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'product_images',
        column: col('is_cover', 'bool', {
          notNull: true,
          default: lit(true),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'product_images',
        column: col('sort_order', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'product_images',
        constraint: 'product_images_sort_order_nonneg_eb4b5508',
        expression: 'sort_order >= 0',
      }),
      this.createIndex({
        schema: 'public',
        table: 'product_images',
        index: 'product_images_one_cover_per_product_5e319ddd',
        columns: ['product_id'],
        extras: { where: '(is_cover = true)', unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'product_images',
        index: 'product_images_product_sort_a5aabb17',
        columns: ['product_id', 'sort_order'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
