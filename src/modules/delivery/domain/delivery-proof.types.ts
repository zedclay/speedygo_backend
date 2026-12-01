/**
 * CU036 Customer→Driver delivery proof types and crypto helpers.
 *
 * Distinct from DeliveryPickupHandoff (Merchant→Driver pickup, ME021).
 * Seal-key suffix: `delivery-proof-seal` — never reuse `pickup-handoff-seal`.
 *
 * Runtime storage strategy (no-migration path):
 *   DB  : DeliveryProof.deliveryPinHash  → HMAC-SHA256(secret, code)
 *         DeliveryProof.verifiedAt       → non-null means consumed
 *   Redis dp:{deliveryId} JSON           → codeSealed, assignmentId,
 *                                          assignmentVersion, attemptCount,
 *                                          maxAttempts, expiresAt, lockedUntil
 *
 * When contract.prisma additive columns are migrated the repository can
 * switch to DB-only reads; the service interface does not change.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

// ---------------------------------------------------------------------------
// Status vocabulary
// ---------------------------------------------------------------------------

export const DELIVERY_PROOF_STATUS_PENDING = 'PENDING';
export const DELIVERY_PROOF_STATUS_CONSUMED = 'CONSUMED';
export const DELIVERY_PROOF_STATUS_INVALIDATED = 'INVALIDATED';
export const DELIVERY_PROOF_STATUS_EXPIRED = 'EXPIRED';
export const DELIVERY_PROOF_STATUS_LOCKED = 'LOCKED';

export const DELIVERY_PROOF_STATUSES = [
  DELIVERY_PROOF_STATUS_PENDING,
  DELIVERY_PROOF_STATUS_CONSUMED,
  DELIVERY_PROOF_STATUS_INVALIDATED,
  DELIVERY_PROOF_STATUS_EXPIRED,
  DELIVERY_PROOF_STATUS_LOCKED,
] as const;

export type DeliveryProofStatus = (typeof DELIVERY_PROOF_STATUSES)[number];

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export const DELIVERY_PROOF_TTL_MS = 30 * 60 * 1000; // 30 min
export const DELIVERY_PROOF_MAX_ATTEMPTS = 5;
export const DELIVERY_PROOF_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 min

// Eligible delivery statuses for proof issuance (Customer may open the
// code screen once the order is on the way / arrived).
export const DELIVERY_PROOF_ELIGIBLE_STATUSES = [
  'PICKED_UP',
  'IN_TRANSIT',
  'ARRIVED_CUSTOMER',
] as const;

// ---------------------------------------------------------------------------
// Record (Redis meta + DB columns)
// ---------------------------------------------------------------------------

export type DeliveryProofRecord = {
  deliveryId: string;
  assignmentId: string;
  assignmentVersion: number;
  /** HMAC-SHA256 hex of the code — stored in DeliveryProof.deliveryPinHash */
  codeHash: string;
  /** AES-256-GCM sealed code — stored in Redis for cold-relaunch re-display */
  codeSealed: string;
  status: DeliveryProofStatus;
  attemptCount: number;
  maxAttempts: number;
  /** ISO string */
  expiresAt: string;
  /** ISO string | null */
  lockedUntil: string | null;
  /** ISO string | null — non-null means CONSUMED */
  verifiedAt: string | null;
};

/** What the Customer-facing GET proof response shows (never exposes codeHash / codeSealed). */
export type CustomerDeliveryProofView = {
  /** 4-digit code shown to the Customer to share with the Driver */
  deliveryCode: string;
  status: DeliveryProofStatus;
  expiresAt: string;
  assignmentId: string;
  assignmentVersion: number;
  attemptsRemaining: number;
};

/** Body the Driver sends with complete-delivery when a pending proof exists. */
export type CompleteDeliveryBody = {
  deliveryCode?: string;
  assignmentId?: string;
  assignmentVersion?: number;
};

// ---------------------------------------------------------------------------
// Code generation and crypto
// ---------------------------------------------------------------------------

export function generateDeliveryProofCode(): string {
  return randomInt(0, 10_000).toString().padStart(4, '0');
}

export function hashDeliveryProofCode(secret: string, code: string): string {
  return createHmac('sha256', secret).update(code, 'utf8').digest('hex');
}

export function deliveryProofCodeMatches(
  secret: string,
  code: string,
  storedHash: string,
): boolean {
  const computed = hashDeliveryProofCode(secret, code);
  const a = Buffer.from(computed);
  const b = Buffer.from(storedHash);
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

/** Distinct key suffix from pickup-handoff-seal — must never be shared. */
function deriveDeliveryProofSealKey(secret: string): Buffer {
  return createHash('sha256')
    .update(`${secret}:delivery-proof-seal`, 'utf8')
    .digest();
}

export function sealDeliveryProofCode(secret: string, code: string): string {
  const key = deriveDeliveryProofSealKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function unsealDeliveryProofCode(secret: string, sealed: string): string {
  const payload = Buffer.from(sealed, 'base64');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const key = deriveDeliveryProofSealKey(secret);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString('utf8');
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function deliveryProofExpiresAt(now: Date): string {
  return new Date(now.getTime() + DELIVERY_PROOF_TTL_MS).toISOString();
}

export function deliveryProofLockedUntil(now: Date): string {
  return new Date(now.getTime() + DELIVERY_PROOF_LOCK_DURATION_MS).toISOString();
}

export function isDeliveryProofExpired(expiresAt: string, now: Date): boolean {
  return Date.parse(expiresAt) <= now.getTime();
}

export function isDeliveryProofLocked(
  lockedUntil: string | null,
  now: Date,
): boolean {
  return lockedUntil !== null && Date.parse(lockedUntil) > now.getTime();
}

export function deliveryProofAttemptsRemaining(
  attemptCount: number,
  maxAttempts: number,
): number {
  return Math.max(0, maxAttempts - attemptCount);
}

export function toCustomerDeliveryProofView(
  record: DeliveryProofRecord,
  code: string,
): CustomerDeliveryProofView {
  return {
    deliveryCode: code,
    status: record.status,
    expiresAt: record.expiresAt,
    assignmentId: record.assignmentId,
    assignmentVersion: record.assignmentVersion,
    attemptsRemaining: deliveryProofAttemptsRemaining(
      record.attemptCount,
      record.maxAttempts,
    ),
  };
}

export function isDeliveryProofEligibleStatus(status: string): boolean {
  return (DELIVERY_PROOF_ELIGIBLE_STATUSES as readonly string[]).includes(
    status,
  );
}
