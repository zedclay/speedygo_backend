import { Injectable } from '@nestjs/common';
import { hash, verify, type Options } from 'argon2';

/** Argon2id parameters — OWASP-aligned baseline for interactive logins. */
const ARGON2_OPTIONS: Options = {
  type: 2, // argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class Argon2PasswordHasher {
  hash(plain: string): Promise<string> {
    return hash(plain, ARGON2_OPTIONS);
  }

  verify(passwordHash: string, plain: string): Promise<boolean> {
    return verify(passwordHash, plain, ARGON2_OPTIONS);
  }
}
