export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/** Einfacher In-Memory-Rate-Limiter (festes Zeitfenster pro Schlüssel, z. B. Client-IP). */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly windowMs: number,
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  consume(key: string): RateLimitResult {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
      this.cleanup(now);
    }
    bucket.count += 1;
    const allowed = bucket.count <= this.max;
    return {
      allowed,
      retryAfterMs: allowed ? 0 : Math.max(0, bucket.resetAt - now),
      remaining: Math.max(0, this.max - bucket.count),
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private cleanup(now: number): void {
    if (this.buckets.size < 500) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
