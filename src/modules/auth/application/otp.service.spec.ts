import { ConfigService } from '@nestjs/config';
import { AuthError, AUTH_ERROR_CODES } from '../domain/auth.errors';
import type {
  ExternalOtpVerifyOutcome,
  ExternalOtpVerifier,
  OtpDelivery,
  OtpSenderPort,
} from '../domain/ports/otp-sender.port';
import { TestOtpSender } from '../infrastructure/otp/test-otp.sender';
import { hmacOtp } from '../infrastructure/otp/otp-hash';
import { MemoryOtpStore } from '../infrastructure/otp/memory-otp.store';
import { SmssakSmsError } from '../infrastructure/otp/smssak-sms.policy';
import { AuthSecurityLogger } from './auth-security.logger';
import { OtpService } from './otp.service';

const SECRET = 'unit-otp-hmac-secret-value-32chars!!';

class FakeSmssakSender implements OtpSenderPort, ExternalOtpVerifier {
  readonly verificationMode = 'smssak' as const;
  sends = 0;
  verifiedCodes: string[] = [];
  verifyResult: ExternalOtpVerifyOutcome = 'ok';

  send(_delivery: OtpDelivery): Promise<void> {
    this.sends += 1;
    return Promise.resolve();
  }

  verifyExternal(input: {
    identifier: string;
    code: string;
  }): Promise<ExternalOtpVerifyOutcome> {
    this.verifiedCodes.push(input.code);
    return Promise.resolve(this.verifyResult);
  }
}

function service(
  store = new MemoryOtpStore(),
  sender: OtpSenderPort = new TestOtpSender(),
  overrides: Record<string, unknown> = {},
) {
  const config = {
    get: (key: string, fallback?: unknown) => {
      const map: Record<string, unknown> = {
        'auth.otpHmacSecret': SECRET,
        'auth.defaultCountry': 'DZ',
        'auth.otpMaxRequestsPerHour': 5,
        'auth.otpMaxRequestsPerIpPerHour': 20,
        'auth.otpTtlSeconds': 300,
        'auth.otpResendCooldownSeconds': 60,
        'auth.otpMaxAttempts': 5,
        ...overrides,
      };
      return map[key] ?? fallback;
    },
  } as ConfigService;
  return {
    otp: new OtpService(store, sender, config, new AuthSecurityLogger()),
    store,
    sender,
  };
}

describe('OtpService', () => {
  it('delivers a valid OTP and consumes it once', async () => {
    const { otp, store, sender } = service();
    const testSender = sender as TestOtpSender;
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '127.0.0.1',
    });
    expect(testSender.lastCode).toMatch(/^\d{6}$/);
    const raw = JSON.stringify([...store.challenges.values()][0]?.challenge);
    expect(raw).not.toContain(testSender.lastCode);
    const identifier = await otp.consume({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      code: testSender.lastCode!,
    });
    expect(identifier).toBe('+213550123456');
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: testSender.lastCode!,
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_OTP_EXPIRED });
  });

  it('rejects an invalid OTP and expires after max attempts', async () => {
    const { otp } = service();
    await otp.request({
      channel: 'EMAIL',
      identifier: 'User@Example.COM',
      purpose: 'AUTHENTICATE',
      ip: '10.0.0.1',
    });
    for (let i = 0; i < 4; i += 1) {
      await expect(
        otp.consume({
          channel: 'EMAIL',
          identifier: 'user@example.com',
          purpose: 'AUTHENTICATE',
          code: '000000',
        }),
      ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_INVALID_OTP });
    }
    await expect(
      otp.consume({
        channel: 'EMAIL',
        identifier: 'user@example.com',
        purpose: 'AUTHENTICATE',
        code: '000000',
      }),
    ).rejects.toMatchObject({
      code: AUTH_ERROR_CODES.AUTH_OTP_ATTEMPTS_EXCEEDED,
    });
  });

  it('enforces resend cooldown and hourly rate limits', async () => {
    const { otp } = service();
    const req = {
      channel: 'PHONE' as const,
      identifier: '0550123456',
      purpose: 'AUTHENTICATE' as const,
      ip: '8.8.8.8',
    };
    await otp.request(req);
    await expect(otp.request(req)).rejects.toBeInstanceOf(AuthError);
    await expect(otp.request(req)).rejects.toMatchObject({
      code: AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
    });
  });

  it('treats an expired challenge as missing', async () => {
    const store = new MemoryOtpStore();
    const sender = new TestOtpSender();
    const { otp } = service(store, sender);
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '1.1.1.1',
    });
    const key = [...store.challenges.keys()][0];
    const entry = store.challenges.get(key)!;
    entry.expiresAtMs = Date.now() - 1;
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: sender.lastCode!,
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_OTP_EXPIRED });
  });

  it('uses HMAC context so raw SHA-256 of the code is not stored', async () => {
    const { store, sender, otp } = service();
    const testSender = sender as TestOtpSender;
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '1.2.3.4',
    });
    const stored = [...store.challenges.values()][0].challenge.codeHash;
    const expected = hmacOtp({
      secret: SECRET,
      identifier: '+213550123456',
      purpose: 'AUTHENTICATE',
      channel: 'PHONE',
      code: testSender.lastCode!,
    });
    expect(stored).toBe(expected);
    expect(stored).not.toBe(testSender.lastCode);
  });

  it('verifies SMSSAK OTPs via provider and enforces single-use locally', async () => {
    const store = new MemoryOtpStore();
    const sender = new FakeSmssakSender();
    const { otp } = service(store, sender);
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '5.5.5.5',
      audience: 'CUSTOMER',
    });
    expect(sender.sends).toBe(1);
    const challenge = [...store.challenges.values()][0].challenge;
    expect(challenge.verificationMode).toBe('smssak');
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: '654321',
        audience: 'CUSTOMER',
      }),
    ).resolves.toBe('+213550123456');
    expect(sender.verifiedCodes).toEqual(['654321']);
    expect(store.challenges.size).toBe(0);
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: '654321',
        audience: 'CUSTOMER',
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_OTP_EXPIRED });
  });

  it('rejects SMSSAK verification for a different audience', async () => {
    const store = new MemoryOtpStore();
    const sender = new FakeSmssakSender();
    const { otp } = service(store, sender);
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '5.5.5.6',
      audience: 'CUSTOMER',
    });
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: '111111',
        audience: 'DRIVER',
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_INVALID_OTP });
    expect(sender.verifiedCodes).toEqual([]);
  });

  it('maps invalid and expired SMSSAK verify results', async () => {
    const store = new MemoryOtpStore();
    const sender = new FakeSmssakSender();
    sender.verifyResult = 'invalid';
    const { otp } = service(store, sender, { 'auth.otpMaxAttempts': 2 });
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '5.5.5.7',
    });
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: '000001',
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_INVALID_OTP });
    sender.verifyResult = 'expired';
    await expect(
      otp.consume({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        code: '000002',
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_OTP_EXPIRED });
  });

  it('keeps the SMSSAK challenge after an uncertain send timeout', async () => {
    const store = new MemoryOtpStore();
    const sender: OtpSenderPort & ExternalOtpVerifier = {
      verificationMode: 'smssak',
      send: () => Promise.reject(new SmssakSmsError('uncertain')),
      verifyExternal: () => Promise.resolve('ok'),
    };
    const { otp } = service(store, sender);
    await otp.request({
      channel: 'PHONE',
      identifier: '0550123456',
      purpose: 'AUTHENTICATE',
      ip: '5.5.5.8',
    });
    expect(store.challenges.size).toBe(1);
  });

  it('deletes the challenge after a definite SMSSAK send failure', async () => {
    const store = new MemoryOtpStore();
    const sender: OtpSenderPort & ExternalOtpVerifier = {
      verificationMode: 'smssak',
      send: () => Promise.reject(new SmssakSmsError('rejected', 400, 'BAD')),
      verifyExternal: () => Promise.resolve('ok'),
    };
    const { otp } = service(store, sender);
    await expect(
      otp.request({
        channel: 'PHONE',
        identifier: '0550123456',
        purpose: 'AUTHENTICATE',
        ip: '5.5.5.9',
      }),
    ).rejects.toMatchObject({ code: AUTH_ERROR_CODES.AUTH_OTP_DELIVERY_FAILED });
    expect(store.challenges.size).toBe(0);
  });
});
