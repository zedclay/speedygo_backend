import { adminInvalidInput } from './admin.errors';

/** Stitch “Catégorie” allowlist (CUSTOMER_INTERNAL_NOTES_FOUNDATION.md). */
export const CUSTOMER_NOTE_CATEGORIES = Object.freeze([
  'GENERAL',
  'SUPPORT',
  'SECURITY',
  'PAYMENT',
] as const);
export type CustomerNoteCategory = (typeof CUSTOMER_NOTE_CATEGORIES)[number];

export const CUSTOMER_NOTE_BODY_MAX = 4000;
export const CUSTOMER_LIFECYCLE_AUDIT_NOTE_MAX = 500;

/** Account.status values the Admin customer lifecycle routes operate on. */
export const CUSTOMER_ACCOUNT_STATUS_ACTIVE = 'ACTIVE';
export const CUSTOMER_ACCOUNT_STATUS_SUSPENDED = 'SUSPENDED';

export function parseCustomerNoteCategory(raw: unknown): CustomerNoteCategory {
  if (
    typeof raw === 'string' &&
    (CUSTOMER_NOTE_CATEGORIES as readonly string[]).includes(raw)
  ) {
    return raw as CustomerNoteCategory;
  }
  throw adminInvalidInput(
    `category must be one of ${CUSTOMER_NOTE_CATEGORIES.join(', ')}`,
  );
}

export function normalizeCustomerNoteBody(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw adminInvalidInput('body is required');
  }
  const body = raw.trim();
  if (body.length < 1 || body.length > CUSTOMER_NOTE_BODY_MAX) {
    throw adminInvalidInput(
      `body must be between 1 and ${CUSTOMER_NOTE_BODY_MAX} characters`,
    );
  }
  return body;
}

/** Optional audit-only note. Empty/whitespace collapses to null. */
export function normalizeLifecycleAuditNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw adminInvalidInput('auditNote must be a string');
  }
  const note = raw.trim();
  if (note.length === 0) {
    return null;
  }
  if (note.length > CUSTOMER_LIFECYCLE_AUDIT_NOTE_MAX) {
    throw adminInvalidInput(
      `auditNote must be at most ${CUSTOMER_LIFECYCLE_AUDIT_NOTE_MAX} characters`,
    );
  }
  return note;
}
