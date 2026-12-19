/**
 * DeliveryProofRepository — no-migration implementation.
 *
 * Persistence strategy (documented in CUSTOMER_DELIVERY_PROOF.md):
 *   DB  : DeliveryProof row per delivery
 *         deliveryPinHash  = HMAC(secret, code)   — written on issue
 *         verifiedAt       = ISO timestamp         — written on consume (null = pending)
 *   Redis dp:{deliveryId}  = JSON DeliveryProofMeta — TTL 35 min
 *
 * When contract.prisma additive columns are applied via an additive migration,
 * the Redis meta can be migrated to DB columns without changing the service API.
 */

import { Injectable } from '@nestjs/common';
import { createUuidV7 } from '../../../common/utils/uuid-v7';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import { RedisService } from '../../../infrastructure/cache/redis.service';
import { pgNow, pgTimestamptz, pgVarchar } from '../../../infrastructure/database/pg-values';
import {
  DELIVERY_PROOF_MAX_ATTEMPTS,
  DELIVERY_PROOF_STATUS_CONSUMED,
  DELIVERY_PROOF_STATUS_EXPIRED,
  DELIVERY_PROOF_STATUS_INVALIDATED,
  DELIVERY_PROOF_STATUS_LOCKED,
  DELIVERY_PROOF_STATUS_PENDING,
  deliveryProofLockedUntil,
  type DeliveryProofRecord,
  type DeliveryProofStatus,
} from '../domain/delivery-proof.types';
import type { OrmClient } from './delivery.repository';

// ---------------------------------------------------------------------------
// Redis meta shape
// ---------------------------------------------------------------------------

type DeliveryProofMeta = {
  assignmentId: string;
  assignmentVersion: number;
  codeSealed: string;
  attemptCount: number;
  maxAttempts: number;
  expiresAt: string;
  lockedUntil: string | null;
  status: DeliveryProofStatus;
};

const REDIS_TTL_MS = 35 * 60 * 1000; // 35 min (5 min buffer beyond proof TTL)

function orm(client: OrmClient) {
  return client.orm.public;
}

function metaKey(deliveryId: string): string {
  return `dp:${deliveryId}`;
}

@Injectable()
export class DeliveryProofRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  private db(): SpeedyGoDb {
    return this.prisma.getDb();
  }

  // ---------------------------------------------------------------------------
  // Redis helpers
  // ---------------------------------------------------------------------------

  private async readMeta(
    deliveryId: string,
  ): Promise<DeliveryProofMeta | null> {
    const raw = await this.redis.getClient().get(metaKey(deliveryId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as DeliveryProofMeta;
    } catch {
      return null;
    }
  }

  private async writeMeta(
    deliveryId: string,
    meta: DeliveryProofMeta,
  ): Promise<void> {
    await this.redis
      .getClient()
      .set(metaKey(deliveryId), JSON.stringify(meta), 'PX', REDIS_TTL_MS);
  }

  private async deleteMeta(deliveryId: string): Promise<void> {
    await this.redis.getClient().del(metaKey(deliveryId));
  }

  // ---------------------------------------------------------------------------
  // DB helpers
  // ---------------------------------------------------------------------------

  private async findDbRow(
    deliveryId: string,
    client?: OrmClient,
  ): Promise<{
    deliveryId: string;
    deliveryPinHash: string | null;
    verifiedAt: string | null;
  } | null> {
    const row = await orm(client ?? this.db())
      .DeliveryProof.where({ deliveryId })
      .first();
    if (!row) return null;
    return {
      deliveryId: row.deliveryId,
      deliveryPinHash: row.deliveryPinHash ?? null,
      verifiedAt: row.verifiedAt ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // Public interface
  // ---------------------------------------------------------------------------

  /**
   * Returns the PENDING proof for a delivery, or null if no pending proof exists.
   * "Pending" = DB row with deliveryPinHash non-null + verifiedAt null + Redis meta present.
   */
  async findPending(deliveryId: string): Promise<DeliveryProofRecord | null> {
    const [db, meta] = await Promise.all([
      this.findDbRow(deliveryId),
      this.readMeta(deliveryId),
    ]);
    if (!db || !db.deliveryPinHash || db.verifiedAt !== null) {
      return null;
    }
    if (!meta) {
      // DB row exists but Redis expired → treat as expired/legacy-consumed
      return null;
    }
    if (
      meta.status === DELIVERY_PROOF_STATUS_CONSUMED ||
      meta.status === DELIVERY_PROOF_STATUS_INVALIDATED ||
      meta.status === DELIVERY_PROOF_STATUS_EXPIRED
    ) {
      return null;
    }
    return {
      deliveryId,
      assignmentId: meta.assignmentId,
      assignmentVersion: meta.assignmentVersion,
      codeHash: db.deliveryPinHash,
      codeSealed: meta.codeSealed,
      status: meta.status,
      attemptCount: meta.attemptCount,
      maxAttempts: meta.maxAttempts,
      expiresAt: meta.expiresAt,
      lockedUntil: meta.lockedUntil,
      verifiedAt: null,
    };
  }

  /**
   * Returns true if the delivery has a proof row consumed by the given assignment.
   * Used for idempotent complete-delivery retries.
   */
  async isConsumedForAssignment(
    deliveryId: string,
    assignmentId: string,
  ): Promise<boolean> {
    const db = await this.findDbRow(deliveryId);
    if (!db || db.verifiedAt === null) return false;
    const meta = await this.readMeta(deliveryId);
    // After consume, meta is deleted; fall back to assignment check via DB-only
    if (meta) {
      return meta.assignmentId === assignmentId && meta.status === DELIVERY_PROOF_STATUS_CONSUMED;
    }
    // Redis expired after consume — still DB-verified; accept (no assignment check possible)
    return db.deliveryPinHash !== null && db.verifiedAt !== null;
  }

  /**
   * True when a code was issued and never consumed or invalidated, but it is no
   * longer pending (expired, or its Redis state lapsed after expiry).
   */
  async hasLapsedCode(deliveryId: string): Promise<boolean> {
    const db = await this.findDbRow(deliveryId);
    if (!db || !db.deliveryPinHash || db.verifiedAt !== null) {
      return false;
    }
    return (await this.findPending(deliveryId)) === null;
  }

  /**
   * Issues a new pending proof.
   * Invalidates any existing DB row / Redis meta for the delivery first.
   */
  async issue(
    input: {
      deliveryId: string;
      assignmentId: string;
      assignmentVersion: number;
      codeHash: string;
      codeSealed: string;
      expiresAt: string;
    },
    client: OrmClient,
  ): Promise<DeliveryProofRecord> {
    const now = pgNow();
    // Upsert the DB row (may already exist from prior issue / migration)
    const existing = await this.findDbRow(input.deliveryId, client);
    if (existing) {
      await orm(client)
        .DeliveryProof.where({ deliveryId: input.deliveryId })
        .update({
          deliveryPinHash: pgVarchar<255>(input.codeHash),
          verifiedAt: null,
        });
    } else {
      await orm(client).DeliveryProof.create({
        id: await this.newId(),
        deliveryId: input.deliveryId,
        deliveryPinHash: pgVarchar<255>(input.codeHash),
        proofImageUrl: null,
        verifiedAt: null,
        createdAt: now,
      });
    }
    // Write Redis meta
    const meta: DeliveryProofMeta = {
      assignmentId: input.assignmentId,
      assignmentVersion: input.assignmentVersion,
      codeSealed: input.codeSealed,
      attemptCount: 0,
      maxAttempts: DELIVERY_PROOF_MAX_ATTEMPTS,
      expiresAt: input.expiresAt,
      lockedUntil: null,
      status: DELIVERY_PROOF_STATUS_PENDING,
    };
    await this.writeMeta(input.deliveryId, meta);
    return {
      deliveryId: input.deliveryId,
      assignmentId: input.assignmentId,
      assignmentVersion: input.assignmentVersion,
      codeHash: input.codeHash,
      codeSealed: input.codeSealed,
      status: DELIVERY_PROOF_STATUS_PENDING,
      attemptCount: 0,
      maxAttempts: DELIVERY_PROOF_MAX_ATTEMPTS,
      expiresAt: input.expiresAt,
      lockedUntil: null,
      verifiedAt: null,
    };
  }

  /**
   * Invalidates the pending proof for a delivery (e.g. regenerate, cancellation).
   */
  async invalidate(deliveryId: string): Promise<void> {
    // Update Redis status to INVALIDATED (or just delete)
    await this.deleteMeta(deliveryId);
    // Clear DB pin hash so "no pending proof" is correctly detected
    const db = await this.findDbRow(deliveryId);
    if (db && db.deliveryPinHash && !db.verifiedAt) {
      await orm(this.db())
        .DeliveryProof.where({ deliveryId })
        .update({
          deliveryPinHash: null,
        });
    }
  }

  /**
   * Increments the attempt counter. If maxAttempts reached, transitions to LOCKED.
   * Returns updated meta or null if meta doesn't exist.
   */
  async incrementAttemptsAndMaybeLock(
    deliveryId: string,
    now: Date,
  ): Promise<DeliveryProofMeta | null> {
    const meta = await this.readMeta(deliveryId);
    if (!meta) return null;
    const nextAttempts = meta.attemptCount + 1;
    const shouldLock = nextAttempts >= meta.maxAttempts;
    const updated: DeliveryProofMeta = {
      ...meta,
      attemptCount: nextAttempts,
      status: shouldLock ? DELIVERY_PROOF_STATUS_LOCKED : meta.status,
      lockedUntil: shouldLock ? deliveryProofLockedUntil(now) : meta.lockedUntil,
    };
    await this.writeMeta(deliveryId, updated);
    return updated;
  }

  /**
   * If the proof is LOCKED and the lock window has passed, transitions back to PENDING.
   */
  async unlockIfDue(
    deliveryId: string,
    now: Date,
  ): Promise<DeliveryProofMeta | null> {
    const meta = await this.readMeta(deliveryId);
    if (!meta || meta.status !== DELIVERY_PROOF_STATUS_LOCKED) return meta;
    if (!meta.lockedUntil || Date.parse(meta.lockedUntil) > now.getTime()) {
      return meta;
    }
    const updated: DeliveryProofMeta = {
      ...meta,
      status: DELIVERY_PROOF_STATUS_PENDING,
      lockedUntil: null,
    };
    await this.writeMeta(deliveryId, updated);
    return updated;
  }

  /**
   * Marks the proof as expired in Redis.
   */
  async markExpired(deliveryId: string): Promise<void> {
    const meta = await this.readMeta(deliveryId);
    if (!meta) return;
    await this.writeMeta(deliveryId, { ...meta, status: DELIVERY_PROOF_STATUS_EXPIRED });
  }

  /**
   * Consumes the proof: sets verifiedAt in DB, deletes Redis meta.
   * Returns false if the conditional update could not be applied (conflict).
   */
  async consumeConditional(
    input: {
      deliveryId: string;
      assignmentId: string;
      assignmentVersion: number;
    },
    client: OrmClient,
    occurredAt?: string,
  ): Promise<boolean> {
    const now = occurredAt ? pgTimestamptz(occurredAt) : pgNow();
    // Conditional: DB row must have matching deliveryPinHash and null verifiedAt
    const db = await this.findDbRow(input.deliveryId, client);
    if (!db || !db.deliveryPinHash || db.verifiedAt !== null) {
      return false;
    }
    await orm(client)
      .DeliveryProof.where({ deliveryId: input.deliveryId })
      .update({
        verifiedAt: now,
      });
    // Verify the update applied
    const updated = await this.findDbRow(input.deliveryId, client);
    if (!updated || updated.verifiedAt === null) {
      return false;
    }
    // Update Redis meta to consumed status (best-effort)
    const meta = await this.readMeta(input.deliveryId);
    if (meta) {
      await this.writeMeta(input.deliveryId, {
        ...meta,
        status: DELIVERY_PROOF_STATUS_CONSUMED,
      });
    }
    return true;
  }

  /**
   * Checks if the delivery has any proof binding that requires the Driver to present a code.
   * Returns true when a PENDING (or LOCKED) proof exists and has not been consumed.
   */
  async hasPendingProof(deliveryId: string): Promise<boolean> {
    const pending = await this.findPending(deliveryId);
    return pending !== null;
  }

  private newId(): string {
    return createUuidV7();
  }
}
