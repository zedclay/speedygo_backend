import { AppError } from '../../../common/errors/app.error';

export const DELIVERY_PROOF_ERROR_CODES = {
  DELIVERY_PROOF_NOT_FOUND: 'DELIVERY_PROOF_NOT_FOUND',
  DELIVERY_PROOF_INVALID_STATE: 'DELIVERY_PROOF_INVALID_STATE',
  DELIVERY_PROOF_CODE_INVALID: 'DELIVERY_PROOF_CODE_INVALID',
  DELIVERY_PROOF_EXPIRED: 'DELIVERY_PROOF_EXPIRED',
  DELIVERY_PROOF_LOCKED: 'DELIVERY_PROOF_LOCKED',
  DELIVERY_PROOF_ALREADY_CONSUMED: 'DELIVERY_PROOF_ALREADY_CONSUMED',
  DELIVERY_PROOF_ASSIGNMENT_CONFLICT: 'DELIVERY_PROOF_ASSIGNMENT_CONFLICT',
  /** Returned to Driver on complete-delivery when a pending proof awaits */
  DELIVERY_PROOF_REQUIRED: 'DELIVERY_PROOF_REQUIRED',
} as const;

export type DeliveryProofErrorCode =
  (typeof DELIVERY_PROOF_ERROR_CODES)[keyof typeof DELIVERY_PROOF_ERROR_CODES];

export class DeliveryProofError extends AppError {
  constructor(
    code: DeliveryProofErrorCode,
    message: string,
    httpStatus: number,
    details?: Record<string, unknown>,
  ) {
    super(code, message, httpStatus, details);
    this.name = 'DeliveryProofError';
  }

  declare readonly code: DeliveryProofErrorCode;
}

export function deliveryProofNotFound(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_NOT_FOUND,
    'Delivery proof was not found',
    404,
  );
}

export function deliveryProofInvalidState(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_INVALID_STATE,
    'Delivery proof is not eligible in the current Delivery state',
    409,
  );
}

export function deliveryProofCodeInvalid(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_CODE_INVALID,
    'Delivery proof code is missing or invalid',
    409,
  );
}

export function deliveryProofExpired(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_EXPIRED,
    'Delivery proof code has expired',
    409,
  );
}

export function deliveryProofLocked(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_LOCKED,
    'Delivery proof verification is temporarily locked',
    429,
  );
}

export function deliveryProofAlreadyConsumed(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_ALREADY_CONSUMED,
    'Delivery proof was already consumed',
    409,
  );
}

export function deliveryProofAssignmentConflict(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_ASSIGNMENT_CONFLICT,
    'Delivery proof assignment does not match the current Driver assignment',
    409,
  );
}

export function deliveryProofRequired(): DeliveryProofError {
  return new DeliveryProofError(
    DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_REQUIRED,
    'A pending delivery proof exists — deliveryCode, assignmentId, and assignmentVersion are required to complete delivery',
    409,
    { hint: 'Ask the customer for their 4-digit delivery code' },
  );
}
