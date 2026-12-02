import { createHash, randomBytes } from 'node:crypto';

export type ApiKeyScope = 'evaluate:write' | 'rules:write' | 'cases:write' | 'read:all';

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string; // e.g. sk_live_a1b2c3
  keyHash: string; // SHA-256 hex (never store plaintext)
  scopes: ApiKeyScope[];
  rateLimitPerMin: number;
  revoked: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

export function generateApiKey(env: 'live' | 'test' = 'live'): { rawKey: string; prefix: string; keyHash: string } {
  const token = randomBytes(24).toString('base64url');
  const rawKey = `sk_${env}_${token}`;
  return {
    rawKey,
    prefix: rawKey.slice(0, 15),
    keyHash: hashApiKey(rawKey),
  };
}

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

/**
 * Token-Bucket Rate Limiter for API keys & evaluation endpoints.
 */
export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  public consume(
    key: string,
    limitPerMinute: number
  ): { allowed: boolean; limit: number; remaining: number; resetEpochSec: number } {
    const now = Date.now();
    const refillRatePerMs = limitPerMinute / 60_000;
    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = { tokens: limitPerMinute, lastRefillMs: now };
      this.buckets.set(key, bucket);
    } else {
      const elapsed = Math.max(0, now - bucket.lastRefillMs);
      bucket.tokens = Math.min(limitPerMinute, bucket.tokens + elapsed * refillRatePerMs);
      bucket.lastRefillMs = now;
    }

    const resetEpochSec = Math.ceil((now + ((limitPerMinute - bucket.tokens) / Math.max(refillRatePerMs, 1e-9))) / 1000);

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return {
        allowed: true,
        limit: limitPerMinute,
        remaining: Math.floor(bucket.tokens),
        resetEpochSec,
      };
    }

    return {
      allowed: false,
      limit: limitPerMinute,
      remaining: 0,
      resetEpochSec,
    };
  }
}
