import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { IdentityModule } from '../identity/identity.module';
import { AuthService } from './application/auth.service';
import { AuthSecurityLogger } from './application/auth-security.logger';
import { OtpService } from './application/otp.service';
import { SessionService } from './application/session.service';
import { OTP_SENDER } from './domain/ports/otp-sender.port';
import { OTP_STORE } from './domain/ports/otp-store.port';
import { ConsoleOtpSender } from './infrastructure/otp/console-otp.sender';
import { DisabledOtpSender } from './infrastructure/otp/disabled-otp.sender';
import { SmssakOtpSender } from './infrastructure/otp/smssak-otp.sender';
import { TestOtpSender } from './infrastructure/otp/test-otp.sender';
import { Argon2PasswordHasher } from './infrastructure/password/argon2-password.hasher';
import { AdminPasswordRepository } from './infrastructure/password/admin-password.repository';
import { AdminPasswordRateLimit } from './infrastructure/redis/admin-password-rate-limit';
import { RedisOtpStore } from './infrastructure/redis/redis-otp.store';
import { TokenService } from './infrastructure/token/token.service';
import { AuthController } from './presentation/http/auth.controller';
import { AuthGuard } from './presentation/http/guards/auth.guard';

function otpSenderFactory(config: ConfigService) {
  const transport = config.get<string>('auth.otpTransport', 'disabled');
  const nodeEnv = config.get<string>('nodeEnv', 'development');
  if (
    nodeEnv === 'production' &&
    (transport === 'console' || transport === 'test')
  ) {
    throw new Error(`OTP_TRANSPORT=${transport} is forbidden in production`);
  }
  if (transport === 'console') {
    return new ConsoleOtpSender();
  }
  if (transport === 'test') {
    return new TestOtpSender();
  }
  if (transport === 'smssak') {
    return new SmssakOtpSender(config);
  }
  if (transport === 'disabled') {
    return new DisabledOtpSender();
  }
  // Infobip is not selected on this tree — do not dual-send or silently switch.
  throw new Error(
    `Unknown or unsupported OTP_TRANSPORT=${transport} (supported: console|test|smssak|disabled)`,
  );
}

@Module({
  imports: [IdentityModule],
  controllers: [AuthController],
  providers: [
    AuthSecurityLogger,
    TokenService,
    OtpService,
    SessionService,
    AuthService,
    Argon2PasswordHasher,
    AdminPasswordRepository,
    AdminPasswordRateLimit,
    RedisOtpStore,
    { provide: OTP_STORE, useExisting: RedisOtpStore },
    {
      provide: OTP_SENDER,
      useFactory: (config: ConfigService, testSender: TestOtpSender) => {
        const transport = config.get<string>('auth.otpTransport', 'disabled');
        if (transport === 'test') {
          return testSender;
        }
        return otpSenderFactory(config);
      },
      inject: [ConfigService, TestOtpSender],
    },
    TestOtpSender,
    AuthGuard,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [
    AuthService,
    OtpService,
    SessionService,
    TokenService,
    AuthSecurityLogger,
    OTP_SENDER,
    TestOtpSender,
  ],
})
export class AuthModule {}
