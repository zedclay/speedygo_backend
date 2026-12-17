import { AppError } from '../../../common/errors/app.error';

export const RECIPIENT_PRESENCE_ERROR_CODES = {
  RECIPIENT_PRESENCE_NOT_FOUND: 'RECIPIENT_PRESENCE_NOT_FOUND',
  RECIPIENT_PRESENCE_NOT_ALLOWED: 'RECIPIENT_PRESENCE_NOT_ALLOWED',
  RECIPIENT_PRESENCE_NOT_ACTIVE: 'RECIPIENT_PRESENCE_NOT_ACTIVE',
  RECIPIENT_PRESENCE_LOCATION_INVALID: 'RECIPIENT_PRESENCE_LOCATION_INVALID',
  RECIPIENT_PRESENCE_RATE_LIMITED: 'RECIPIENT_PRESENCE_RATE_LIMITED',
  RECIPIENT_PRESENCE_STORE_UNAVAILABLE: 'RECIPIENT_PRESENCE_STORE_UNAVAILABLE',
} as const;

export type RecipientPresenceErrorCode =
  (typeof RECIPIENT_PRESENCE_ERROR_CODES)[keyof typeof RECIPIENT_PRESENCE_ERROR_CODES];

export class RecipientPresenceError extends AppError {
  constructor(
    code: RecipientPresenceErrorCode,
    message: string,
    httpStatus: number,
  ) {
    super(code, message, httpStatus);
    this.name = 'RecipientPresenceError';
  }

  declare readonly code: RecipientPresenceErrorCode;
}

export function recipientPresenceNotFound(): RecipientPresenceError {
  return new RecipientPresenceError(
    RECIPIENT_PRESENCE_ERROR_CODES.RECIPIENT_PRESENCE_NOT_FOUND,
    'Recipient presence is not available',
    404,
  );
}

export function recipientPresenceNotAllowed(): RecipientPresenceError {
  return new RecipientPresenceError(
    RECIPIENT_PRESENCE_ERROR_CODES.RECIPIENT_PRESENCE_NOT_ALLOWED,
    'Recipient presence is not allowed',
    409,
  );
}

export function recipientPresenceNotActive(): RecipientPresenceError {
  return new RecipientPresenceError(
    RECIPIENT_PRESENCE_ERROR_CODES.RECIPIENT_PRESENCE_NOT_ACTIVE,
    'Recipient presence session is not active',
    409,
  );
}

export function recipientPresenceLocationInvalid(): RecipientPresenceError {
  return new RecipientPresenceError(
    RECIPIENT_PRESENCE_ERROR_CODES.RECIPIENT_PRESENCE_LOCATION_INVALID,
    'Recipient location is invalid',
    400,
  );
}

export function recipientPresenceRateLimited(): RecipientPresenceError {
  return new RecipientPresenceError(
    RECIPIENT_PRESENCE_ERROR_CODES.RECIPIENT_PRESENCE_RATE_LIMITED,
    'Recipient location updates are rate limited',
    429,
  );
}

export function recipientPresenceStoreUnavailable(): RecipientPresenceError {
  return new RecipientPresenceError(
    RECIPIENT_PRESENCE_ERROR_CODES.RECIPIENT_PRESENCE_STORE_UNAVAILABLE,
    'Recipient presence store is unavailable',
    503,
  );
}
