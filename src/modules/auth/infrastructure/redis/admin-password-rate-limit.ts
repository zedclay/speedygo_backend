import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { RedisService } from '../../../../infrastructure/cache/redis.service';
import { authRateLimited } from '../../domain/auth.errors';

@Injectable()
export class AdminPasswordRateLimit {
  private readonly maxFails: number;
  private readonly windowSec: number;

  constructor(
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    this.maxFails = config.get<number>('auth.adminPasswordMaxFails', 8);
    this.windowSec = config.get<number>(
      'auth.adminPasswordFailWindowSec',
      900,
    );
  }

  private emailKey(emailNormalized: string): string {
    const h = createHash('sha256')
      .update(emailNormalized, 'utf8')
      .digest('hex');
    return `speedygo:auth:admin-password:fail:email:${h}`;
  }

  private ipKey(ip: string): string {
    const h = createHash('sha256').update(ip, 'utf8').digest('hex');
    return `speedygo:auth:admin-password:fail:ip:${h}`;
  }

  async assertAllowed(emailNormalized: string, ip: string): Promise<void> {
    const client = this.redis.getClient();
    const [emailCount, ipCount] = await Promise.all([
      client.get(this.emailKey(emailNormalized)),
      client.get(this.ipKey(ip)),
    ]);
    if (
      Number(emailCount ?? 0) >= this.maxFails ||
      Number(ipCount ?? 0) >= this.maxFails
    ) {
      throw authRateLimited();
    }
  }

  async recordFailure(emailNormalized: string, ip: string): Promise<void> {
    const client = this.redis.getClient();
    await Promise.all([
      this.bump(client, this.emailKey(emailNormalized)),
      this.bump(client, this.ipKey(ip)),
    ]);
  }

  private async bump(
    client: ReturnType<RedisService['getClient']>,
    key: string,
  ): Promise<void> {
    const n = await client.incr(key);
    if (n === 1) {
      await client.expire(key, this.windowSec);
    }
  }

  async clearFailures(emailNormalized: string, ip: string): Promise<void> {
    await this.redis
      .getClient()
      .del(this.emailKey(emailNormalized), this.ipKey(ip));
  }
}
