#!/usr/bin/env node
/**
 * Host-only Admin password setup.
 * - Binds email to an existing Admin account (uniqueness checked).
 * - Stores Argon2id hash only (never prints the password).
 * - Password is read via hidden stdin (not argv / env / logs).
 *
 * Usage (on host, from release backend tree):
 *   node scripts/setup-admin-password.mjs \
 *     --account-id 01a0b9ad-4fc7-7cfe-acbc-010bb4d1bfb9 \
 *     --email speedygo.delivery@gmail.com
 */
import { createInterface } from 'node:readline';
import { stdin as input, stdout as output, exit } from 'node:process';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { accountId: null, email: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--account-id') out.accountId = argv[++i];
    else if (a === '--email') out.email = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    else {
      console.error('Unknown argument (password must not be passed on argv).');
      exit(2);
    }
  }
  return out;
}

function readHidden(prompt) {
  return new Promise((resolvePromise, reject) => {
    const rl = createInterface({ input, output, terminal: true });
    const stdin = input;
    const wasRaw = stdin.isRaw;
    if (typeof stdin.setRawMode === 'function') {
      stdin.setRawMode(true);
    }
    output.write(prompt);
    let value = '';
    const onData = (chunk) => {
      const s = chunk.toString('utf8');
      for (const ch of s) {
        if (ch === '\n' || ch === '\r' || ch === '\u0004') {
          cleanup();
          output.write('\n');
          resolvePromise(value);
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          reject(new Error('cancelled'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        if (ch >= ' ' || ch === '\t') {
          value += ch;
        }
      }
    };
    function cleanup() {
      stdin.off('data', onData);
      if (typeof stdin.setRawMode === 'function') {
        stdin.setRawMode(wasRaw ?? false);
      }
      rl.close();
    }
    stdin.on('data', onData);
  });
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help || !args.accountId || !args.email) {
    console.error(
      'Usage: node scripts/setup-admin-password.mjs --account-id <uuid> --email <email>',
    );
    console.error('Password is prompted hidden on stdin (never pass on argv).');
    exit(args.help ? 0 : 2);
  }

  loadEnv({ path: resolve('/etc/speedygo/backend.env') });
  loadEnv({ path: resolve(ROOT, '.env') });

  const email = String(args.email).trim().toLowerCase();
  const accountId = String(args.accountId).trim();
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) {
    console.error('Invalid account id.');
    exit(2);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
    console.error('Invalid email.');
    exit(2);
  }

  const password = await readHidden('New Admin password (hidden): ');
  const confirm = await readHidden('Confirm password (hidden): ');
  if (password.length < 12 || password.length > 128) {
    console.error('Password must be 12–128 characters.');
    exit(2);
  }
  if (password !== confirm) {
    console.error('Passwords do not match.');
    exit(2);
  }

  // Dynamic import after env so Nest/Prisma see DATABASE_URL.
  const require = createRequire(import.meta.url);
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/src/app.module');
  const { AdminPasswordRepository } = require(
    '../dist/src/modules/auth/infrastructure/password/admin-password.repository',
  );
  const { Argon2PasswordHasher } = require(
    '../dist/src/modules/auth/infrastructure/password/argon2-password.hasher',
  );
  const { AccountRepository } = require(
    '../dist/src/modules/identity/account.repository',
  );

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const accounts = app.get(AccountRepository);
    const passwords = app.get(AdminPasswordRepository);
    const hasher = app.get(Argon2PasswordHasher);

    const account = await accounts.findById(accountId);
    if (!account) {
      console.error('Account not found.');
      exit(1);
    }
    const activeAdmin = await passwords.hasActiveAdminAccess(accountId);
    if (!activeAdmin) {
      console.error('Account does not have active Admin access.');
      exit(1);
    }

    const bind = await passwords.bindEmailIfAvailable(accountId, email);
    if (bind === 'conflict') {
      console.error('Email already bound to a different account.');
      exit(1);
    }
    if (bind === 'missing') {
      console.error('Account not found during email bind.');
      exit(1);
    }

    const passwordHash = await hasher.hash(password);
    await passwords.upsertHash(accountId, passwordHash);

    console.log(
      JSON.stringify({
        ok: true,
        accountId,
        emailBound: bind === 'already' ? 'unchanged' : 'set',
        credential: 'upserted',
        rolePermissions: 'reused existing Admin role',
      }),
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'setup failed');
  exit(1);
});
