import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createUuidV7 } from '../../../common/utils/uuid-v7';
import { AccountRepository } from '../../identity/account.repository';
import {
  authAccountBlocked,
  authInvalidCredentials,
  authInvalidToken,
} from '../domain/auth.errors';
import type { AuthAudience } from '../domain/auth-audience';
import { normalizeEmail } from '../domain/identity';
import type {
  AuthChannel,
  DeviceMetadata,
  OtpPurpose,
  TokenPair,
} from '../domain/auth.types';
import { Argon2PasswordHasher } from '../infrastructure/password/argon2-password.hasher';
import { AdminPasswordRepository } from '../infrastructure/password/admin-password.repository';
import { AdminPasswordRateLimit } from '../infrastructure/redis/admin-password-rate-limit';
import { TokenService } from '../infrastructure/token/token.service';
import { AuthSecurityLogger } from './auth-security.logger';
import { OtpService } from './otp.service';
import { SessionService } from './session.service';

/** Timing-safe dummy Argon2id hash — never a real credential. */
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

@Injectable()
export class AuthService {
  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly accounts: AccountRepository,
    private readonly tokens: TokenService,
    private readonly config: ConfigService,
    private readonly security: AuthSecurityLogger,
    private readonly passwords: AdminPasswordRepository,
    private readonly hasher: Argon2PasswordHasher,
    private readonly passwordRateLimit: AdminPasswordRateLimit,
  ) {}

  async requestOtp(input: {
    channel: AuthChannel;
    identifier: string;
    purpose: OtpPurpose;
    ip: string;
    audience?: AuthAudience | null;
  }): Promise<{ accepted: true }> {
    await this.otp.request(input);
    return { accepted: true };
  }

  async verifyOtp(input: {
    channel: AuthChannel;
    identifier: string;
    purpose: OtpPurpose;
    code: string;
    device: DeviceMetadata;
    ip: string;
    audience?: AuthAudience | null;
  }): Promise<TokenPair> {
    const identifier = await this.otp.consume(input);
    const existing = await this.accounts.findByIdentifier(
      input.channel,
      identifier,
    );
    const account =
      existing ??
      (await this.accounts.createMinimal(input.channel, identifier));
    if (account.status === 'SUSPENDED' || account.status === 'DISABLED') {
      this.security.emit('authentication_blocked_account_status', {
        accountId: account.id,
        status: account.status,
      });
      throw authAccountBlocked(account.status);
    }

    return this.issueSession(account.id, input.device, input.ip);
  }

  /**
   * Admin-only email/password sign-in.
   * Generic failures for missing account, wrong password, non-admin, or inactive role.
   */
  async loginAdminPassword(input: {
    email: string;
    password: string;
    device: DeviceMetadata;
    ip: string;
  }): Promise<TokenPair> {
    const email = normalizeEmail(input.email);
    const ip = input.ip || 'unknown';
    await this.passwordRateLimit.assertAllowed(email, ip);

    const account = await this.accounts.findByIdentifier('EMAIL', email);
    const credential = account
      ? await this.passwords.findHashByAccountId(account.id)
      : null;
    const hash = credential?.passwordHash ?? DUMMY_ARGON2_HASH;
    let passwordOk = false;
    try {
      passwordOk = await this.hasher.verify(hash, input.password);
    } catch {
      passwordOk = false;
    }

    const activeAdmin =
      account != null &&
      (await this.passwords.hasActiveAdminAccess(account.id));
    const accountOk =
      account != null &&
      account.status === 'ACTIVE' &&
      Boolean(credential) &&
      passwordOk &&
      activeAdmin;

    if (!accountOk) {
      await this.passwordRateLimit.recordFailure(email, ip);
      this.security.emit('admin_password_login_failed', {
        reason: 'invalid_or_unauthorized',
      });
      throw authInvalidCredentials();
    }

    await this.passwordRateLimit.clearFailures(email, ip);
    this.security.emit('admin_password_login_succeeded', {
      accountId: account!.id,
    });
    return this.issueSession(account!.id, input.device, ip);
  }

  private async issueSession(
    accountId: string,
    device: DeviceMetadata,
    ip: string,
  ): Promise<TokenPair> {
    const sessionId = createUuidV7();
    const issued = this.tokens.issueRefreshToken(sessionId);
    const days = this.config.get<number>('auth.sessionTtlDays', 30);
    const expiresAt = new Date(
      Date.now() + days * 24 * 60 * 60 * 1000,
    ).toISOString();
    await this.accounts.createAuthenticatedSession({
      sessionId,
      accountId,
      device,
      refreshTokenHash: issued.hash,
      ipAddress: ip === 'unknown' ? null : ip,
      expiresAt,
    });
    this.security.emit('session_created', {
      accountId,
      sessionId,
    });
    return {
      accessToken: this.tokens.signAccessToken(accountId, sessionId),
      refreshToken: issued.token,
      expiresIn: this.tokens.accessTtlSeconds(),
      tokenType: 'Bearer',
    };
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const rotated = await this.sessions.refresh(refreshToken);
    return {
      accessToken: rotated.accessToken,
      refreshToken: rotated.refreshToken,
      expiresIn: rotated.expiresIn,
      tokenType: 'Bearer',
    };
  }

  /** See SessionService.revokeAllSessionsForAccount — for future admin/status flows. */
  revokeAllSessionsForAccount(accountId: string): Promise<string[]> {
    return this.sessions.revokeAllSessionsForAccount(accountId);
  }

  async me(accountId: string) {
    const account = await this.accounts.findById(accountId);
    if (!account) {
      throw authInvalidToken();
    }
    const profiles = await this.accounts.profileFlags(accountId);
    return {
      account: {
        id: account.id,
        phone: account.phone,
        email: account.email,
        status: account.status,
      },
      profiles,
    };
  }
}
