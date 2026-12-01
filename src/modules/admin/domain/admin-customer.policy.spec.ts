import {
  CUSTOMER_LIFECYCLE_AUDIT_NOTE_MAX,
  CUSTOMER_NOTE_BODY_MAX,
  normalizeCustomerNoteBody,
  normalizeLifecycleAuditNote,
  parseCustomerNoteCategory,
} from './admin-customer.policy';
import { ADMIN_ERROR_CODES } from './admin.errors';

describe('admin customer policy', () => {
  it('accepts allowlisted categories only', () => {
    for (const code of ['GENERAL', 'SUPPORT', 'SECURITY', 'PAYMENT']) {
      expect(parseCustomerNoteCategory(code)).toBe(code);
    }
    try {
      parseCustomerNoteCategory('SYSTEM');
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toMatchObject({
        code: ADMIN_ERROR_CODES.ADMIN_INVALID_INPUT,
      });
    }
    expect(() => parseCustomerNoteCategory(undefined)).toThrow();
  });

  it('trims note body and enforces 1..4000', () => {
    expect(normalizeCustomerNoteBody('  hello  ')).toBe('hello');
    expect(() => normalizeCustomerNoteBody('   ')).toThrow();
    expect(() => normalizeCustomerNoteBody(42)).toThrow();
    expect(() =>
      normalizeCustomerNoteBody('x'.repeat(CUSTOMER_NOTE_BODY_MAX + 1)),
    ).toThrow();
    expect(
      normalizeCustomerNoteBody('x'.repeat(CUSTOMER_NOTE_BODY_MAX)),
    ).toHaveLength(CUSTOMER_NOTE_BODY_MAX);
  });

  it('normalizes optional lifecycle audit note', () => {
    expect(normalizeLifecycleAuditNote(undefined)).toBeNull();
    expect(normalizeLifecycleAuditNote('   ')).toBeNull();
    expect(normalizeLifecycleAuditNote(' abuse ')).toBe('abuse');
    expect(() =>
      normalizeLifecycleAuditNote(
        'x'.repeat(CUSTOMER_LIFECYCLE_AUDIT_NOTE_MAX + 1),
      ),
    ).toThrow();
    expect(() => normalizeLifecycleAuditNote(5)).toThrow();
  });
});
