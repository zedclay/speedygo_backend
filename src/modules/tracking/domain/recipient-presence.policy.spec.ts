import {
  isRecipientPresenceEligibleStatus,
  parseRecipientLocationUpdate,
  recipientPresenceStatusFor,
} from './recipient-presence.policy';
import { RecipientPresenceError } from './recipient-presence.errors';

describe('recipient-presence.policy', () => {
  it('allows only post-pickup delivery statuses', () => {
    expect(isRecipientPresenceEligibleStatus('PICKED_UP')).toBe(true);
    expect(isRecipientPresenceEligibleStatus('IN_TRANSIT')).toBe(true);
    expect(isRecipientPresenceEligibleStatus('ARRIVED_CUSTOMER')).toBe(true);
    expect(isRecipientPresenceEligibleStatus('AT_PICKUP')).toBe(false);
    expect(isRecipientPresenceEligibleStatus('DELIVERED')).toBe(false);
  });

  it('rejects invalid coordinates and poor accuracy', () => {
    expect(() =>
      parseRecipientLocationUpdate(
        { latitude: 35.1, longitude: -0.6, accuracyMeters: 50 },
        100,
      ),
    ).not.toThrow();
    expect(() =>
      parseRecipientLocationUpdate(
        { latitude: 35.1, longitude: -0.6, accuracyMeters: 250 },
        100,
      ),
    ).toThrow(RecipientPresenceError);
    expect(() =>
      parseRecipientLocationUpdate({ latitude: 999, longitude: 0 }, 100),
    ).toThrow(RecipientPresenceError);
  });

  it('maps session freshness to presence status', () => {
    const now = Date.parse('2026-12-17T12:00:00.000Z');
    expect(
      recipientPresenceStatusFor({
        hasSession: false,
        expiresAt: null,
        recordedAt: null,
        maxAgeMs: 45_000,
        nowMs: now,
      }),
    ).toBe('IDLE');
    expect(
      recipientPresenceStatusFor({
        hasSession: true,
        expiresAt: '2026-12-17T12:10:00.000Z',
        recordedAt: null,
        maxAgeMs: 45_000,
        nowMs: now,
      }),
    ).toBe('ACTIVE');
    expect(
      recipientPresenceStatusFor({
        hasSession: true,
        expiresAt: '2026-12-17T12:10:00.000Z',
        recordedAt: '2026-12-17T11:59:50.000Z',
        maxAgeMs: 45_000,
        nowMs: now,
      }),
    ).toBe('LIVE');
    expect(
      recipientPresenceStatusFor({
        hasSession: true,
        expiresAt: '2026-12-17T12:10:00.000Z',
        recordedAt: '2026-12-17T11:58:00.000Z',
        maxAgeMs: 45_000,
        nowMs: now,
      }),
    ).toBe('STALE');
    expect(
      recipientPresenceStatusFor({
        hasSession: true,
        expiresAt: '2026-12-17T11:59:00.000Z',
        recordedAt: '2026-12-17T11:59:50.000Z',
        maxAgeMs: 45_000,
        nowMs: now,
      }),
    ).toBe('ENDED');
  });
});
