import { ConfigService } from '@nestjs/config';
import { AUTH_ERROR_CODES } from '../domain/auth.errors';
import { TokenService } from '../infrastructure/token/token.service';
import { AuthSecurityLogger } from './auth-security.logger';
import { AuthService } from './auth.service';

describe('AuthService.loginAdminPassword', () => {
  const tokens = new TokenService({
    get: (key: string, fallback?: unknown) =>
      key === 'auth.jwtAccessSecret'
        ? 'unit-jwt-access-secret-32-chars!!'
        : key === 'auth.jwtAccessTtlSeconds'
          ? 900
          : key === 'auth.sessionTtlDays'
            ? 30
            : fallback,
  } as ConfigService);

  const owner = {
    id: '01a0b9ad-4fc7-7cfe-acbc-010bb4d1bfb9',
    status: 'ACTIVE',
    phone: '+213549445167',
    email: 'speedygo.delivery@gmail.com',
  };

  function build(opts: {
    account?: typeof owner | null;
    credential?: { passwordHash: string } | null;
    activeAdmin?: boolean;
    verifyOk?: boolean;
    rateLimited?: boolean;
  }) {
    const accounts = {
      findByIdentifier: () => Promise.resolve(opts.account ?? null),
      createAuthenticatedSession: jest.fn((input: { sessionId: string }) =>
        Promise.resolve({ sessionId: input.sessionId, deviceId: 'dev' }),
      ),
    };
    const passwords = {
      findHashByAccountId: () =>
        Promise.resolve(
          opts.credential
            ? { id: 'c', accountId: owner.id, passwordHash: opts.credential.passwordHash }
            : null,
        ),
      hasActiveAdminAccess: () => Promise.resolve(opts.activeAdmin ?? false),
    };
    const hasher = {
      verify: () => Promise.resolve(opts.verifyOk ?? false),
    };
    const rateLimit = {
      assertAllowed: jest.fn(() =>
        opts.rateLimited
          ? Promise.reject({
              code: AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
              httpStatus: 429,
            })
          : Promise.resolve(),
      ),
      recordFailure: jest.fn(() => Promise.resolve()),
      clearFailures: jest.fn(() => Promise.resolve()),
    };
    const service = new AuthService(
      {} as never,
      {} as never,
      accounts as never,
      tokens,
      {
        get: (_k: string, fb?: unknown) => fb ?? 30,
      } as ConfigService,
      new AuthSecurityLogger(),
      passwords as never,
      hasher as never,
      rateLimit as never,
    );
    return { service, rateLimit, accounts };
  }

  const input = {
    email: 'speedygo.delivery@gmail.com',
    password: 'correct-horse-battery',
    device: { platform: 'web' as const, appVersion: 'admin-web-1.0.0' },
    ip: '127.0.0.1',
  };

  it('issues a session for active admin + correct password', async () => {
    const { service, rateLimit, accounts } = build({
      account: owner,
      credential: { passwordHash: 'hash' },
      activeAdmin: true,
      verifyOk: true,
    });
    const pair = await service.loginAdminPassword(input);
    expect(pair.accessToken).toBeTruthy();
    expect(pair.refreshToken).toContain('.');
    expect(accounts.createAuthenticatedSession).toHaveBeenCalled();
    expect(rateLimit.clearFailures).toHaveBeenCalled();
    expect(rateLimit.recordFailure).not.toHaveBeenCalled();
  });

  it('rejects wrong password with generic credentials error', async () => {
    const { service, rateLimit } = build({
      account: owner,
      credential: { passwordHash: 'hash' },
      activeAdmin: true,
      verifyOk: false,
    });
    await expect(service.loginAdminPassword(input)).rejects.toMatchObject({
      code: AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    });
    expect(rateLimit.recordFailure).toHaveBeenCalled();
  });

  it('rejects non-admin accounts with the same generic error', async () => {
    const { service, rateLimit } = build({
      account: owner,
      credential: { passwordHash: 'hash' },
      activeAdmin: false,
      verifyOk: true,
    });
    await expect(service.loginAdminPassword(input)).rejects.toMatchObject({
      code: AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    });
    expect(rateLimit.recordFailure).toHaveBeenCalled();
  });

  it('propagates rate limiting before credential checks', async () => {
    const { service } = build({ rateLimited: true });
    await expect(service.loginAdminPassword(input)).rejects.toMatchObject({
      code: AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
    });
  });
});
