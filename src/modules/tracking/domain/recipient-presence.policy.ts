import {
  DELIVERY_STATUS_ARRIVED_CUSTOMER,
  DELIVERY_STATUS_IN_TRANSIT,
  DELIVERY_STATUS_PICKED_UP,
} from '../../delivery/domain/delivery.policy';
import { isValidLocation } from '../../matching/domain/matching.policy';
import { recipientPresenceLocationInvalid } from './recipient-presence.errors';
import {
  RECIPIENT_PRESENCE_STATUS_ACTIVE,
  RECIPIENT_PRESENCE_STATUS_ENDED,
  RECIPIENT_PRESENCE_STATUS_IDLE,
  RECIPIENT_PRESENCE_STATUS_LIVE,
  RECIPIENT_PRESENCE_STATUS_STALE,
  type LocationUpdateInput,
  type RecipientPresenceStatus,
} from './recipient-presence.types';

const PRESENCE_ELIGIBLE_STATUSES = [
  DELIVERY_STATUS_PICKED_UP,
  DELIVERY_STATUS_IN_TRANSIT,
  DELIVERY_STATUS_ARRIVED_CUSTOMER,
] as const;

export function isRecipientPresenceEligibleStatus(status: string): boolean {
  return (PRESENCE_ELIGIBLE_STATUSES as readonly string[]).includes(status);
}

export function parseRecipientLocationUpdate(
  input: LocationUpdateInput,
  maxAccuracyMeters: number,
): {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
} {
  const latitude = asFiniteNumber(input.latitude);
  const longitude = asFiniteNumber(input.longitude);
  if (!isValidLocation(latitude, longitude)) {
    throw recipientPresenceLocationInvalid();
  }
  let accuracyMeters: number | null = null;
  if (input.accuracyMeters !== undefined && input.accuracyMeters !== null) {
    const accuracy = asFiniteNumber(input.accuracyMeters);
    if (accuracy < 0 || accuracy > maxAccuracyMeters) {
      throw recipientPresenceLocationInvalid();
    }
    accuracyMeters = accuracy;
  }
  return { latitude, longitude, accuracyMeters };
}

export function recipientPresenceStatusFor(input: {
  hasSession: boolean;
  expiresAt: string | null;
  recordedAt: string | null;
  maxAgeMs: number;
  nowMs?: number;
}): RecipientPresenceStatus {
  if (!input.hasSession) {
    return RECIPIENT_PRESENCE_STATUS_IDLE;
  }
  const now = input.nowMs ?? Date.now();
  if (input.expiresAt && Date.parse(input.expiresAt) <= now) {
    return RECIPIENT_PRESENCE_STATUS_ENDED;
  }
  if (!input.recordedAt) {
    return RECIPIENT_PRESENCE_STATUS_ACTIVE;
  }
  const age = now - Date.parse(input.recordedAt);
  if (!Number.isFinite(age) || age > input.maxAgeMs) {
    return RECIPIENT_PRESENCE_STATUS_STALE;
  }
  return RECIPIENT_PRESENCE_STATUS_LIVE;
}

function asFiniteNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  throw recipientPresenceLocationInvalid();
}
