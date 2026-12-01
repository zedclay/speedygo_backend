import { readFileSync } from 'node:fs';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  ExternalOtpVerifyOutcome,
  ExternalOtpVerifier,
  OtpDelivery,
  OtpSenderPort,
} from '../../domain/ports/otp-sender.port';
import {
  SmssakSmsError,
  SMSSAK_DEFAULT_SEND_OTP_URL,
  SMSSAK_DEFAULT_VERIFY_OTP_URL,
  assertSmssakHttpsUrl,
  buildSmssakSendBody,
  buildSmssakVerifyBody,
  classifySmssakSendHttp,
  classifySmssakVerifyHttp,
  parseSmsAllowlist,
  sanitizeSmssakErrorBody,
  smssakCountryCode,
  smssakPhoneE164,
} from './smssak-sms.policy';

/**
 * SMSSAK generates and verifies the OTP. SpeedyGo still keeps a local challenge
 * (audience/purpose/expiry/attempts/single-use). Do not put SpeedyGo's code in SMS.
 */
@Injectable()
export class SmssakOtpSender implements OtpSenderPort, ExternalOtpVerifier {
  readonly verificationMode = 'smssak' as const;
  private readonly logger = new Logger(SmssakOtpSender.name);
  private apiKey: string | null | undefined;

  constructor(private readonly config: ConfigService) {}

  send(delivery: OtpDelivery): Promise<void> {
    return this.sendOtp(delivery);
  }

  async verifyExternal(input: {
    identifier: string;
    code: string;
  }): Promise<ExternalOtpVerifyOutcome> {
    const apiKey = this.loadApiKey();
    const projectId = this.projectId();
    const country = smssakCountryCode(
      this.config.get<string>('auth.defaultCountry', 'DZ'),
    );
    const phone = smssakPhoneE164(input.identifier);
    const url = assertSmssakHttpsUrl(this.verifyUrl());
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          key: apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(
          buildSmssakVerifyBody({
            country,
            phoneE164: phone,
            projectId,
            otp: input.code,
          }),
        ),
        signal: AbortSignal.timeout(this.timeoutMs()),
      });
    } catch {
      throw new SmssakSmsError('uncertain');
    }
    const body: unknown = await res.json().catch(() => null);
    const classified = classifySmssakVerifyHttp(res.status, body);
    if (classified.kind === 'ok') {
      this.logger.log('otp smssak verify accepted');
      return 'ok';
    }
    if (classified.kind === 'invalid') {
      return 'invalid';
    }
    if (classified.kind === 'expired') {
      return 'expired';
    }
    const sanitized = sanitizeSmssakErrorBody(body);
    this.logger.warn(
      `otp smssak verify ${classified.kind} http=${res.status} message=${sanitized.message ?? 'none'}`,
    );
    if (classified.kind === 'unauthorized') {
      throw new SmssakSmsError('unauthorized', res.status, classified.message);
    }
    if (classified.kind === 'uncertain') {
      throw new SmssakSmsError('uncertain', res.status, classified.message);
    }
    throw new SmssakSmsError('rejected', res.status, classified.message);
  }

  private async sendOtp(delivery: OtpDelivery): Promise<void> {
    if (delivery.channel !== 'PHONE') {
      throw new SmssakSmsError('channel_unsupported');
    }
    const apiKey = this.loadApiKey();
    const projectId = this.projectId();
    const allowlist = parseSmsAllowlist(
      this.config.get<string>('auth.otpSmsAllowlist', ''),
    );
    if (allowlist && !allowlist.has(delivery.identifier)) {
      throw new SmssakSmsError('not_allowed');
    }
    const country = smssakCountryCode(
      this.config.get<string>('auth.defaultCountry', 'DZ'),
    );
    const phone = smssakPhoneE164(delivery.identifier);
    const locale = this.config
      .get<string>('auth.otpSmsDefaultLocale', 'fr')
      .trim()
      .toLowerCase();
    const lang = locale === 'ar' || locale === 'en' || locale === 'fr' ? locale : 'fr';
    const url = assertSmssakHttpsUrl(this.sendUrl());
    const payload = buildSmssakSendBody({
      country,
      phoneE164: phone,
      projectId,
      length: 6,
      lang,
      type: 'sms',
    });
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          key: apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.timeoutMs()),
      });
    } catch {
      throw new SmssakSmsError('uncertain');
    }
    const body: unknown = await res.json().catch(() => null);
    const classified = classifySmssakSendHttp(res.status, body);
    if (classified.kind === 'accepted') {
      this.logger.log('otp smssak send accepted');
      return;
    }
    const sanitized = sanitizeSmssakErrorBody(body);
    this.logger.warn(
      `otp smssak send ${classified.kind} http=${res.status} message=${sanitized.message ?? 'none'}`,
    );
    throw new SmssakSmsError(
      classified.kind,
      res.status,
      classified.message,
    );
  }

  private loadApiKey(): string {
    if (this.apiKey !== undefined) {
      if (!this.apiKey) {
        throw new SmssakSmsError('not_configured');
      }
      return this.apiKey;
    }
    const inline = this.config.get<string>('auth.smssakApiKey', '').trim();
    if (inline) {
      this.apiKey = inline;
      return inline;
    }
    const file = this.config.get<string>('auth.smssakApiKeyFile', '').trim();
    if (!file) {
      this.apiKey = null;
      throw new SmssakSmsError('not_configured');
    }
    try {
      const raw = readFileSync(file, 'utf8').trim();
      if (!raw) {
        this.apiKey = null;
        throw new SmssakSmsError('not_configured');
      }
      this.apiKey = raw;
      return raw;
    } catch (error) {
      if (error instanceof SmssakSmsError) {
        throw error;
      }
      this.apiKey = null;
      throw new SmssakSmsError('not_configured');
    }
  }

  private projectId(): string {
    const id = this.config.get<string>('auth.smssakProjectId', '').trim();
    if (!id) {
      throw new SmssakSmsError('not_configured');
    }
    return id;
  }

  private sendUrl(): string {
    return (
      this.config.get<string>('auth.smssakSendOtpUrl', '').trim() ||
      SMSSAK_DEFAULT_SEND_OTP_URL
    );
  }

  private verifyUrl(): string {
    return (
      this.config.get<string>('auth.smssakVerifyOtpUrl', '').trim() ||
      SMSSAK_DEFAULT_VERIFY_OTP_URL
    );
  }

  private timeoutMs(): number {
    return this.config.get<number>('auth.otpSmsTimeoutMs', 10_000);
  }
}
