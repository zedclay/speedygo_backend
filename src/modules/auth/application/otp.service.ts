import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { identifierHash, normalizeIdentifier } from '../domain/identity';
import {
  authInvalidOtp,
  authOtpAttemptsExceeded,
  authOtpDeliveryFailed,
  authOtpExpired,
  authRateLimited,
} from '../domain/auth.errors';
import {
  SmssakSmsError,
  isUncertainSmssakOutcome,
} from '../infrastructure/otp/smssak-sms.policy';
import {
  OTP_SENDER,
  isExternalOtpVerifier,
  type OtpSenderPort,
} from '../domain/ports/otp-sender.port';
import { OTP_STORE, type OtpStorePort } from '../domain/ports/otp-store.port';
import type { AuthAudience } from '../domain/auth-audience';
import type { AuthChannel, OtpPurpose } from '../domain/auth.types';
import { generateNumericOtp, hmacOtp } from '../infrastructure/otp/otp-hash';
import { AuthSecurityLogger } from './auth-security.logger';

/** Placeholder never sent; SMSSAK generates the real code. */
const EXTERNAL_OTP_PLACEHOLDER = '000000';

@Injectable()
export class OtpService {
  constructor(
    @Inject(OTP_STORE) private readonly store: OtpStorePort,
    @Inject(OTP_SENDER) private readonly sender: OtpSenderPort,
    private readonly config: ConfigService,
    private readonly security: AuthSecurityLogger,
  ) {}

  private hmacSecret(): string {
    return this.config.get<string>('auth.otpHmacSecret', '');
  }

  normalize(channel: AuthChannel, identifier: string): string {
    return normalizeIdentifier(
      channel,
      identifier,
      this.config.get<string>('auth.defaultCountry', 'DZ'),
    );
  }

  async request(input: {
    channel: AuthChannel;
    identifier: string;
    purpose: OtpPurpose;
    ip: string;
    audience?: AuthAudience | null;
  }): Promise<void> {
    const identifier = this.normalize(input.channel, input.identifier);
    const hash = identifierHash(identifier);
    const ipHash = createHash('sha256').update(input.ip, 'utf8').digest('hex');

    const maxId = this.config.get<number>('auth.otpMaxRequestsPerHour', 5);
    const maxIp = this.config.get<number>(
      'auth.otpMaxRequestsPerIpPerHour',
      20,
    );
    const hourly = await this.store.incrementHourly(
      input.purpose,
      input.channel,
      hash,
    );
    const ipHourly = await this.store.incrementIpHourly(ipHash);
    if (hourly > maxId || ipHourly > maxIp) {
      this.security.emit('otp_requested', {
        channel: input.channel,
        identifierHash: hash,
        rateLimited: true,
      });
      throw authRateLimited();
    }

    if (await this.store.isCoolingDown(input.purpose, input.channel, hash)) {
      throw authRateLimited();
    }

    const ttl = this.config.get<number>('auth.otpTtlSeconds', 300);
    const cooldown = this.config.get<number>(
      'auth.otpResendCooldownSeconds',
      60,
    );
    const external = isExternalOtpVerifier(this.sender);
    const code = external ? EXTERNAL_OTP_PLACEHOLDER : generateNumericOtp(6);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttl * 1000);
    const codeHash = hmacOtp({
      secret: this.hmacSecret(),
      identifier,
      purpose: input.purpose,
      channel: input.channel,
      code,
      audience: input.audience,
    });
    const sendGeneration = randomUUID();

    await this.store.saveChallenge(
      input.purpose,
      input.channel,
      hash,
      {
        codeHash,
        createdAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        attemptCount: 0,
        requestCount: hourly,
        channel: input.channel,
        purpose: input.purpose,
        sendGeneration,
        ...(external
          ? {
              verificationMode: 'smssak' as const,
              audience: input.audience ?? null,
            }
          : {}),
      },
      ttl,
    );
    await this.store.markCooldown(input.purpose, input.channel, hash, cooldown);
    try {
      await this.sender.send({
        channel: input.channel,
        identifier,
        purpose: input.purpose,
        code,
      });
    } catch (error) {
      if (isUncertainSmssakOutcome(error)) {
        // Keep challenge; no automatic resend after ambiguous timeout.
        this.security.emit('otp_delivery_uncertain', {
          channel: input.channel,
          identifierHash: hash,
          purpose: input.purpose,
        });
      } else {
        await this.store.deleteChallengeIfGeneration(
          input.purpose,
          input.channel,
          hash,
          sendGeneration,
        );
        if (error instanceof SmssakSmsError) {
          if (error.kind === 'rate_limited') {
            throw authRateLimited();
          }
          throw authOtpDeliveryFailed();
        }
        throw error;
      }
    }
    this.security.emit('otp_requested', {
      channel: input.channel,
      identifierHash: hash,
      purpose: input.purpose,
    });
  }

  async consume(input: {
    channel: AuthChannel;
    identifier: string;
    purpose: OtpPurpose;
    code: string;
    audience?: AuthAudience | null;
  }): Promise<string> {
    const identifier = this.normalize(input.channel, input.identifier);
    const hash = identifierHash(identifier);
    const challenge = await this.store.getChallenge(
      input.purpose,
      input.channel,
      hash,
    );

    if (challenge?.verificationMode === 'smssak') {
      return this.consumeExternal({
        channel: input.channel,
        purpose: input.purpose,
        identifier,
        hash,
        code: input.code,
        audience: input.audience,
        challengeAudience: challenge.audience,
      });
    }

    const codeHash = hmacOtp({
      secret: this.hmacSecret(),
      identifier,
      purpose: input.purpose,
      channel: input.channel,
      code: input.code,
      audience: input.audience,
    });
    const maxAttempts = this.config.get<number>('auth.otpMaxAttempts', 5);
    const result = await this.store.consumeIfMatch(
      input.purpose,
      input.channel,
      hash,
      codeHash,
      maxAttempts,
    );
    if (result.outcome === 'ok') {
      this.security.emit('otp_verified', {
        channel: input.channel,
        identifierHash: hash,
        purpose: input.purpose,
      });
      return identifier;
    }
    this.security.emit('otp_verification_failed', {
      channel: input.channel,
      identifierHash: hash,
      purpose: input.purpose,
    });
    if (result.outcome === 'missing') {
      throw authOtpExpired();
    }
    if (result.attemptsExceeded) {
      throw authOtpAttemptsExceeded();
    }
    throw authInvalidOtp();
  }

  private async consumeExternal(input: {
    channel: AuthChannel;
    purpose: OtpPurpose;
    identifier: string;
    hash: string;
    code: string;
    audience?: AuthAudience | null;
    challengeAudience?: AuthAudience | null;
  }): Promise<string> {
    const maxAttempts = this.config.get<number>('auth.otpMaxAttempts', 5);
    const boundAudience = input.challengeAudience ?? null;
    const requestAudience = input.audience ?? null;
    if (boundAudience !== requestAudience) {
      await this.bumpExternalAttempt(input, maxAttempts);
      this.security.emit('otp_verification_failed', {
        channel: input.channel,
        identifierHash: input.hash,
        purpose: input.purpose,
      });
      throw authInvalidOtp();
    }
    if (!isExternalOtpVerifier(this.sender)) {
      await this.store.deleteChallenge(
        input.purpose,
        input.channel,
        input.hash,
      );
      throw authOtpDeliveryFailed();
    }

    let outcome: 'ok' | 'invalid' | 'expired' | 'failed';
    try {
      outcome = await this.sender.verifyExternal({
        identifier: input.identifier,
        code: input.code,
      });
    } catch (error) {
      if (isUncertainSmssakOutcome(error) || error instanceof SmssakSmsError) {
        this.security.emit('otp_verification_failed', {
          channel: input.channel,
          identifierHash: input.hash,
          purpose: input.purpose,
        });
        throw authOtpDeliveryFailed();
      }
      throw error;
    }

    if (outcome === 'ok') {
      // SMSSAK does not invalidate early; SpeedyGo enforces single-use locally.
      await this.store.deleteChallenge(
        input.purpose,
        input.channel,
        input.hash,
      );
      this.security.emit('otp_verified', {
        channel: input.channel,
        identifierHash: input.hash,
        purpose: input.purpose,
      });
      return input.identifier;
    }

    this.security.emit('otp_verification_failed', {
      channel: input.channel,
      identifierHash: input.hash,
      purpose: input.purpose,
    });

    if (outcome === 'expired') {
      await this.store.deleteChallenge(
        input.purpose,
        input.channel,
        input.hash,
      );
      throw authOtpExpired();
    }

    const exceeded = await this.bumpExternalAttempt(input, maxAttempts);
    if (exceeded) {
      throw authOtpAttemptsExceeded();
    }
    throw authInvalidOtp();
  }

  /** Bump attempts via mismatch path without consuming a real code. */
  private async bumpExternalAttempt(
    input: {
      purpose: OtpPurpose;
      channel: AuthChannel;
      hash: string;
    },
    maxAttempts: number,
  ): Promise<boolean> {
    const result = await this.store.consumeIfMatch(
      input.purpose,
      input.channel,
      input.hash,
      `external-mismatch:${randomUUID()}`,
      maxAttempts,
    );
    return result.outcome === 'mismatch' && result.attemptsExceeded;
  }
}
