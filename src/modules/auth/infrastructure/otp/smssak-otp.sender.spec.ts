import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SmssakOtpSender } from './smssak-otp.sender';
import { SmssakSmsError } from './smssak-sms.policy';

const TO = '+213555123456';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SmssakOtpSender', () => {
  let dir: string;
  let keyFile: string;
  let fetchMock: jest.Mock;
  const realFetch = global.fetch;

  const senderWith = (overrides: Record<string, unknown> = {}) => {
    const values: Record<string, unknown> = {
      'auth.smssakProjectId': 'unit-project',
      'auth.smssakApiKeyFile': keyFile,
      'auth.defaultCountry': 'DZ',
      'auth.otpSmsDefaultLocale': 'fr',
      'auth.otpSmsTimeoutMs': 10_000,
      'auth.otpSmsAllowlist': TO,
      ...overrides,
    };
    return new SmssakOtpSender({
      get: (key: string, fallback?: unknown) =>
        key in values ? values[key] : fallback,
    } as never);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'smssak-otp-'));
    keyFile = join(dir, 'smssak-api-key');
    writeFileSync(keyFile, 'unit-smssak-key-not-for-production\n', {
      mode: 0o600,
    });
    fetchMock = jest.fn();
    global.fetch = fetchMock as never;
  });

  afterEach(() => {
    global.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  });

  const delivery = {
    channel: 'PHONE' as const,
    identifier: TO,
    purpose: 'AUTHENTICATE' as const,
    code: '000000',
  };

  it('POSTs send OTP with key header and ignores SpeedyGo code in body', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { success: 'SMS sent successfully.' }),
    );
    await senderWith().send(delivery);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('sendotp');
    expect((init.headers as Record<string, string>).key).toBe(
      'unit-smssak-key-not-for-production',
    );
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.phone).toBe(TO);
    expect(body.projectId).toBe('unit-project');
    expect(body.length).toBe(6);
    expect(body.otp).toBeUndefined();
    expect(body.code).toBeUndefined();
  });

  it('verifies OTP through the provider verify endpoint', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { user: { identifier: TO } }),
    );
    await expect(
      senderWith().verifyExternal({ identifier: TO, code: '654321' }),
    ).resolves.toBe('ok');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('verifyotp');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.otp).toBe('654321');
    expect(body.country).toBe('DZ');
  });

  it('maps insufficient funds and missing config', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(402, { message: 'Insufficient funds to send SMS.' }),
    );
    await expect(senderWith().send(delivery)).rejects.toMatchObject({
      kind: 'insufficient_funds',
    });
    await expect(
      senderWith({
        'auth.smssakApiKeyFile': '',
        'auth.smssakProjectId': '',
      }).send(delivery),
    ).rejects.toBeInstanceOf(SmssakSmsError);
  });

  it('treats network timeout as uncertain (no automatic retry)', async () => {
    fetchMock.mockRejectedValue(new Error('aborted'));
    await expect(senderWith().send(delivery)).rejects.toMatchObject({
      kind: 'uncertain',
    });
  });
});
