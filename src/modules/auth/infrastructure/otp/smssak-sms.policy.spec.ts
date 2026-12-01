import {
  buildSmssakSendBody,
  buildSmssakVerifyBody,
  classifySmssakSendHttp,
  classifySmssakVerifyHttp,
  sanitizeSmssakErrorBody,
  smssakPhoneE164,
} from './smssak-sms.policy';

describe('smssak-sms.policy', () => {
  it('builds send/verify bodies with DZ and E.164 phone', () => {
    expect(
      buildSmssakSendBody({
        country: 'DZ',
        phoneE164: '+213555123456',
        projectId: 'proj',
        length: 6,
        lang: 'fr',
      }),
    ).toEqual({
      country: 'DZ',
      phone: '+213555123456',
      projectId: 'proj',
      type: 'sms',
      length: 6,
      lang: 'fr',
    });
    expect(
      buildSmssakVerifyBody({
        country: 'DZ',
        phoneE164: '+213555123456',
        projectId: 'proj',
        otp: '123456',
      }),
    ).toEqual({
      country: 'DZ',
      phone: '+213555123456',
      projectId: 'proj',
      otp: '123456',
    });
  });

  it('accepts Algerian E.164 phones only', () => {
    expect(smssakPhoneE164('+213555123456')).toBe('+213555123456');
    expect(() => smssakPhoneE164('0555123456')).toThrow(/smssak_sms_rejected/);
  });

  it('classifies send outcomes including funds and rate limits', () => {
    expect(
      classifySmssakSendHttp(200, { success: 'SMS sent successfully.' }).kind,
    ).toBe('accepted');
    expect(
      classifySmssakSendHttp(402, {
        message: 'Insufficient funds to send SMS.',
      }).kind,
    ).toBe('insufficient_funds');
    expect(
      classifySmssakSendHttp(429, {
        message: 'Too many OTP requests. Please try again after an hour.',
      }).kind,
    ).toBe('rate_limited');
    expect(classifySmssakSendHttp(503, null).kind).toBe('uncertain');
  });

  it('classifies verify outcomes and redacts OTP digits in logs', () => {
    expect(
      classifySmssakVerifyHttp(200, {
        user: { identifier: '+213555123456' },
      }).kind,
    ).toBe('ok');
    expect(
      classifySmssakVerifyHttp(400, { message: 'Invalid OTP.' }).kind,
    ).toBe('invalid');
    expect(
      classifySmssakVerifyHttp(400, { message: 'OTP has expired.' }).kind,
    ).toBe('expired');
    expect(
      sanitizeSmssakErrorBody({ message: 'code 123456 rejected' }).message,
    ).toBe('code [redacted] rejected');
  });
});
