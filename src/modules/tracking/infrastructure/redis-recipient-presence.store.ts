import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../infrastructure/cache/redis.service';
import { recipientPresenceStoreUnavailable } from '../domain/recipient-presence.errors';
import type {
  RecipientPresenceEndReason,
  RecipientPresenceSample,
  RecipientPresenceSession,
} from '../domain/recipient-presence.types';

const UPSERT_SAMPLE_IF_NEWER_LUA = `
local loc = KEYS[1]
local recordedAt = ARGV[1]
local latitude = ARGV[2]
local longitude = ARGV[3]
local accuracy = ARGV[4]
local ttl = tonumber(ARGV[5])
local current = redis.call('HGET', loc, 'recordedAt')
if current and current >= recordedAt then
  return 0
end
if accuracy ~= '' then
  redis.call('HSET', loc, 'latitude', latitude, 'longitude', longitude, 'recordedAt', recordedAt, 'accuracyMeters', accuracy)
else
  redis.call('HSET', loc, 'latitude', latitude, 'longitude', longitude, 'recordedAt', recordedAt)
  redis.call('HDEL', loc, 'accuracyMeters')
end
if ttl > 0 then
  redis.call('PEXPIRE', loc, ttl)
end
return 1
`;

@Injectable()
export class RedisRecipientPresenceStore {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  private prefix(): string {
    return this.config.get<string>(
      'recipientPresence.redisKeyPrefix',
      'recipient-presence:',
    );
  }

  private sessionKey(orderId: string): string {
    return `${this.prefix()}session:${orderId}`;
  }

  private sampleKey(orderId: string, assignmentId: string): string {
    return `${this.prefix()}sample:${orderId}:${assignmentId}`;
  }

  private rateKey(orderId: string, assignmentId: string): string {
    return `${this.prefix()}rate:${orderId}:${assignmentId}`;
  }

  private sessionTtlMs(): number {
    return this.config.get<number>('recipientPresence.sessionTtlMs', 900_000);
  }

  private sampleTtlMs(): number {
    return this.config.get<number>('recipientPresence.locationTtlMs', 120_000);
  }

  private minUpdateIntervalMs(): number {
    return this.config.get<number>(
      'recipientPresence.minUpdateIntervalMs',
      1000,
    );
  }

  async saveSession(session: RecipientPresenceSession): Promise<void> {
    try {
      const client = this.redis.getClient();
      const ttl = Math.max(
        1,
        Date.parse(session.expiresAt) - Date.now(),
      );
      await client
        .multi()
        .hset(this.sessionKey(session.orderId), {
          orderId: session.orderId,
          deliveryId: session.deliveryId,
          assignmentId: session.assignmentId,
          customerProfileId: session.customerProfileId,
          viewerDriverId: session.viewerDriverId,
          startedAt: session.startedAt,
          expiresAt: session.expiresAt,
        })
        .pexpire(this.sessionKey(session.orderId), ttl)
        .exec();
    } catch {
      throw recipientPresenceStoreUnavailable();
    }
  }

  async getSession(orderId: string): Promise<RecipientPresenceSession | null> {
    try {
      const row = await this.redis
        .getClient()
        .hgetall(this.sessionKey(orderId));
      if (!row || !row.orderId || !row.assignmentId) {
        return null;
      }
      return {
        orderId: row.orderId,
        deliveryId: row.deliveryId,
        assignmentId: row.assignmentId,
        customerProfileId: row.customerProfileId,
        viewerDriverId: row.viewerDriverId,
        startedAt: row.startedAt,
        expiresAt: row.expiresAt,
      };
    } catch {
      throw recipientPresenceStoreUnavailable();
    }
  }

  async deleteSession(
    orderId: string,
    assignmentId?: string | null,
  ): Promise<void> {
    try {
      const client = this.redis.getClient();
      const keys = [this.sessionKey(orderId)];
      if (assignmentId) {
        keys.push(
          this.sampleKey(orderId, assignmentId),
          this.rateKey(orderId, assignmentId),
        );
      }
      await client.del(...keys);
    } catch {
      throw recipientPresenceStoreUnavailable();
    }
  }

  async upsertSampleIfNewer(
    orderId: string,
    assignmentId: string,
    sample: RecipientPresenceSample,
  ): Promise<{ applied: boolean; sample: RecipientPresenceSample }> {
    try {
      const client = this.redis.getClient();
      const applied = await client.eval(
        UPSERT_SAMPLE_IF_NEWER_LUA,
        1,
        this.sampleKey(orderId, assignmentId),
        sample.recordedAt,
        String(sample.latitude),
        String(sample.longitude),
        sample.accuracyMeters == null ? '' : String(sample.accuracyMeters),
        String(this.sampleTtlMs()),
      );
      return {
        applied: Number(applied) === 1,
        sample,
      };
    } catch {
      throw recipientPresenceStoreUnavailable();
    }
  }

  async getSample(
    orderId: string,
    assignmentId: string,
  ): Promise<RecipientPresenceSample | null> {
    try {
      const row = await this.redis
        .getClient()
        .hgetall(this.sampleKey(orderId, assignmentId));
      if (!row || !row.recordedAt) {
        return null;
      }
      const latitude = Number(row.latitude);
      const longitude = Number(row.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return null;
      }
      return {
        latitude,
        longitude,
        recordedAt: row.recordedAt,
        accuracyMeters:
          row.accuracyMeters != null && row.accuracyMeters !== ''
            ? Number(row.accuracyMeters)
            : null,
      };
    } catch {
      throw recipientPresenceStoreUnavailable();
    }
  }

  async consumeRateLimit(
    orderId: string,
    assignmentId: string,
  ): Promise<boolean> {
    try {
      const client = this.redis.getClient();
      const key = this.rateKey(orderId, assignmentId);
      const interval = this.minUpdateIntervalMs();
      const result = await client.set(key, '1', 'PX', interval, 'NX');
      return result === 'OK';
    } catch {
      throw recipientPresenceStoreUnavailable();
    }
  }

  /** Marker for ended reason (short TTL) so bootstrap can show ENDED briefly. */
  async markEnded(
    orderId: string,
    reason: RecipientPresenceEndReason,
  ): Promise<void> {
    try {
      const key = `${this.prefix()}ended:${orderId}`;
      await this.redis.getClient().set(key, reason, 'PX', 60_000);
    } catch {
      // best-effort
    }
  }

  async getEndedReason(
    orderId: string,
  ): Promise<RecipientPresenceEndReason | null> {
    try {
      const value = await this.redis
        .getClient()
        .get(`${this.prefix()}ended:${orderId}`);
      return (value as RecipientPresenceEndReason | null) ?? null;
    } catch {
      return null;
    }
  }

  defaultSessionTtlMs(): number {
    return this.sessionTtlMs();
  }
}
