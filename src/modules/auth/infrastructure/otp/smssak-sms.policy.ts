/** Official npm `smssak` package endpoints (Cloud Run). Override via env if SMSSAK publishes a new host. */
export const SMSSAK_DEFAULT_SEND_OTP_URL =
  'https://sendotp-47lvvvrp4a-uc.a.run.app';
export const SMSSAK_DEFAULT_VERIFY_OTP_URL =
  'https://verifyotp-47lvvvrp4a-uc.a.run.app';

export type SmssakSmsErrorKind =
  | 'rejected'
  | 'unauthorized'
  | 'rate_limited'
  | 'insufficient_funds'
  | 'uncertain'
  | 'not_configured'
  | 'not_allowed'
  | 'channel_unsupported'
  | 'invalid_otp'
  | 'expired_otp';

export class SmssakSmsError extends Error {
  constructor(
    readonly kind: SmssakSmsErrorKind,
    readonly httpStatus: number | null = null,
    readonly providerMessage: string | null = null,
  ) {
    super(`smssak_sms_${kind}`);
    this.name = 'SmssakSmsError';
  }
}

export function isUncertainSmssakOutcome(error: unknown): boolean {
  return error instanceof SmssakSmsError && error.kind === 'uncertain';
}

export function isDefiniteSmssakFailure(error: unknown): boolean {
  return error instanceof SmssakSmsError && error.kind !== 'uncertain';
}

/** SMSSAK SMS accepts Algerian MSISDN as +213… */
export function smssakPhoneE164(identifier: string): string {
  const trimmed = identifier.trim().replace(/\s+/g, '');
  if (!trimmed.startsWith('+213') || trimmed.length < 12) {
    throw new SmssakSmsError('rejected', null, 'INVALID_PHONE');
  }
  return trimmed;
}

export function assertSmssakHttpsUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) {
    throw new SmssakSmsError('not_configured');
  }
  return trimmed.replace(/\/+$/, '');
}

export function smssakCountryCode(defaultCountry: string): string {
  const code = defaultCountry.trim().toUpperCase() || 'DZ';
  if (code !== 'DZ') {
    throw new SmssakSmsError('rejected', null, 'COUNTRY_UNSUPPORTED_FOR_SMS');
  }
  return code;
}

export function buildSmssakSendBody(input: {
  country: string;
  phoneE164: string;
  projectId: string;
  length?: 4 | 6;
  lang?: string;
  type?: 'sms' | 'whatsapp';
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    country: input.country,
    phone: input.phoneE164,
    projectId: input.projectId,
    type: input.type ?? 'sms',
    length: input.length ?? 6,
  };
  if (input.lang) {
    body.lang = input.lang;
  }
  return body;
}

export function buildSmssakVerifyBody(input: {
  country: string;
  phoneE164: string;
  projectId: string;
  otp: string;
}): Record<string, unknown> {
  return {
    country: input.country,
    phone: input.phoneE164,
    projectId: input.projectId,
    otp: input.otp,
  };
}

export function parseSmsAllowlist(raw: string): Set<string> | null {
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (items.length === 0) {
    return null;
  }
  return new Set(items);
}

function readMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const rec = body as Record<string, unknown>;
  if (typeof rec.message === 'string' && rec.message) {
    return rec.message;
  }
  if (typeof rec.error === 'string' && rec.error) {
    return rec.error;
  }
  if (typeof rec.success === 'string' && rec.success) {
    return rec.success;
  }
  return null;
}

/** Redact secrets and OTP digits from provider bodies before logging. */
export function sanitizeSmssakErrorBody(body: unknown): {
  message: string | null;
  success: boolean | null;
} {
  if (!body || typeof body !== 'object') {
    return { message: null, success: null };
  }
  const rec = body as Record<string, unknown>;
  const message = readMessage(body);
  const success =
    typeof rec.success === 'string' || rec.success === true
      ? true
      : typeof rec.user === 'object' && rec.user
        ? true
        : null;
  return {
    message: message
      ? message.replace(/\b\d{4,8}\b/g, '[redacted]')
      : null,
    success,
  };
}

export function classifySmssakSendHttp(
  httpStatus: number,
  body: unknown,
): {
  kind:
    | 'accepted'
    | 'rejected'
    | 'unauthorized'
    | 'rate_limited'
    | 'insufficient_funds'
    | 'uncertain';
  message: string | null;
} {
  const message = readMessage(body);
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 404) {
    const lower = (message ?? '').toLowerCase();
    if (lower.includes('project not found')) {
      return { kind: 'rejected', message };
    }
    if (
      lower.includes('invalid api key') ||
      lower.includes('unauthorized') ||
      lower.includes('missing key')
    ) {
      return { kind: 'unauthorized', message };
    }
    if (httpStatus === 404) {
      return { kind: 'rejected', message };
    }
    return { kind: 'unauthorized', message };
  }
  if (httpStatus === 402) {
    return { kind: 'insufficient_funds', message };
  }
  if (httpStatus === 429) {
    return { kind: 'rate_limited', message };
  }
  if (httpStatus >= 500) {
    return { kind: 'uncertain', message };
  }
  if (httpStatus < 200 || httpStatus >= 300) {
    return { kind: 'rejected', message };
  }
  return { kind: 'accepted', message };
}

export function classifySmssakVerifyHttp(
  httpStatus: number,
  body: unknown,
): {
  kind: 'ok' | 'invalid' | 'expired' | 'unauthorized' | 'rejected' | 'uncertain';
  message: string | null;
} {
  const message = readMessage(body);
  const lower = (message ?? '').toLowerCase();
  if (httpStatus === 401 || httpStatus === 403) {
    return { kind: 'unauthorized', message };
  }
  if (httpStatus === 404) {
    if (lower.includes('otp') || lower.includes('expired')) {
      return { kind: 'expired', message };
    }
    if (lower.includes('api key')) {
      return { kind: 'unauthorized', message };
    }
    return { kind: 'expired', message };
  }
  if (httpStatus >= 500) {
    return { kind: 'uncertain', message };
  }
  if (httpStatus === 400) {
    if (lower.includes('expired')) {
      return { kind: 'expired', message };
    }
    if (lower.includes('invalid otp') || lower.includes('otp')) {
      return { kind: 'invalid', message };
    }
    return { kind: 'invalid', message };
  }
  if (httpStatus < 200 || httpStatus >= 300) {
    return { kind: 'rejected', message };
  }
  const rec = body as { user?: unknown } | null;
  if (rec && typeof rec === 'object' && rec.user) {
    return { kind: 'ok', message };
  }
  if (typeof (body as { success?: unknown } | null)?.success !== 'undefined') {
    return { kind: 'ok', message };
  }
  return { kind: 'ok', message };
}
