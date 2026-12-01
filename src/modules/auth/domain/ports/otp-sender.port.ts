import type { AuthChannel, OtpPurpose } from '../auth.types';

export const OTP_SENDER = Symbol('OTP_SENDER');

export type OtpDelivery = {
  channel: AuthChannel;
  identifier: string;
  purpose: OtpPurpose;
  code: string;
};

export interface OtpSenderPort {
  send(delivery: OtpDelivery): Promise<void>;
}

/** Provider-generated OTP (SMSSAK). SpeedyGo still owns session issuance. */
export type ExternalOtpVerifyOutcome =
  | 'ok'
  | 'invalid'
  | 'expired'
  | 'failed';

export type ExternalOtpVerificationMode = 'smssak';

export interface ExternalOtpVerifier {
  readonly verificationMode: ExternalOtpVerificationMode;
  verifyExternal(input: {
    identifier: string;
    code: string;
  }): Promise<ExternalOtpVerifyOutcome>;
}

export function isExternalOtpVerifier(
  sender: OtpSenderPort,
): sender is OtpSenderPort & ExternalOtpVerifier {
  const candidate = sender as unknown as Partial<ExternalOtpVerifier>;
  return (
    typeof sender === 'object' &&
    sender !== null &&
    candidate.verificationMode === 'smssak' &&
    typeof candidate.verifyExternal === 'function'
  );
}
