export const RECIPIENT_PRESENCE_STATUS_IDLE = 'IDLE';
export const RECIPIENT_PRESENCE_STATUS_ACTIVE = 'ACTIVE';
export const RECIPIENT_PRESENCE_STATUS_LIVE = 'LIVE';
export const RECIPIENT_PRESENCE_STATUS_STALE = 'STALE';
export const RECIPIENT_PRESENCE_STATUS_ENDED = 'ENDED';

export type RecipientPresenceStatus =
  | typeof RECIPIENT_PRESENCE_STATUS_IDLE
  | typeof RECIPIENT_PRESENCE_STATUS_ACTIVE
  | typeof RECIPIENT_PRESENCE_STATUS_LIVE
  | typeof RECIPIENT_PRESENCE_STATUS_STALE
  | typeof RECIPIENT_PRESENCE_STATUS_ENDED;

export type RecipientPresenceEndReason =
  | 'STOPPED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'REASSIGNED'
  | 'INELIGIBLE';

export type RecipientPresenceSession = {
  orderId: string;
  deliveryId: string;
  assignmentId: string;
  customerProfileId: string;
  viewerDriverId: string;
  startedAt: string;
  expiresAt: string;
};

export type RecipientPresenceSample = {
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters: number | null;
};

export type RecipientPresenceLocationView = {
  orderId: string;
  deliveryId: string;
  assignmentId: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters: number | null;
};

export type RecipientPresenceSnapshot = {
  orderId: string;
  deliveryId: string | null;
  assignmentId: string | null;
  viewerDriverId: string | null;
  status: RecipientPresenceStatus;
  startedAt: string | null;
  expiresAt: string | null;
  remainingMs: number | null;
  endReason: RecipientPresenceEndReason | null;
  location: RecipientPresenceLocationView | null;
};

export type RecipientPresencePublishResult = {
  recordedAt: string;
  applied: boolean;
  broadcast: boolean;
  room: string | null;
  snapshot: RecipientPresenceSnapshot;
};

export type LocationUpdateInput = {
  latitude: unknown;
  longitude: unknown;
  accuracyMeters?: unknown;
};
