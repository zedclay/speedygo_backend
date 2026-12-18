#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1f8be6bd9663d6698b3c797c5c3a3c30b1a5428a9f1a6f196097429250c6d5bc/contract';
import endContract from '../../snapshots/1f8be6bd9663d6698b3c797c5c3a3c30b1a5428a9f1a6f196097429250c6d5bc/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ad9d49ee3773a999331a3428eb94009653db4f87ced5b41295385d4c28f2c3da/contract';
import startContract from '../../snapshots/ad9d49ee3773a999331a3428eb94009653db4f87ced5b41295385d4c28f2c3da/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'deliveries',
        column: col('handoff_proof_required', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
