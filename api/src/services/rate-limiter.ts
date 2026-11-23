import type { D1DatabaseLike } from '../db/job-repository.ts';

export interface IRateLimiter {
  isAllowed(ip: string, maxRequestsOverride?: number): boolean | Promise<boolean>;
  record(ip: string): void | Promise<void>;
  reset(): void | Promise<void>;
}

export class MemoryRateLimiter implements IRateLimiter {
  private requests = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number = 5, windowMs: number = 3600 * 1000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  isAllowed(ip: string, maxRequestsOverride?: number): boolean {
    const limit = maxRequestsOverride ?? this.maxRequests;
    const now = Date.now();
    const timestamps = (this.requests.get(ip) || []).filter(
      (ts) => now - ts < this.windowMs
    );
    return timestamps.length < limit;
  }

  record(ip: string): void {
    const now = Date.now();
    const timestamps = (this.requests.get(ip) || []).filter(
      (ts) => now - ts < this.windowMs
    );
    timestamps.push(now);
    this.requests.set(ip, timestamps);
  }

  reset(): void {
    this.requests.clear();
  }
}

/**
 * Persistent edge rate limiter backed by Cloudflare D1.
 * Shared across all Worker isolates and PoPs.
 */
export class D1RateLimiter implements IRateLimiter {
  private readonly db: D1DatabaseLike;
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(
    db: D1DatabaseLike,
    maxRequests: number = 5,
    windowMs: number = 3600 * 1000
  ) {
    this.db = db;
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  async isAllowed(ip: string, maxRequestsOverride?: number): Promise<boolean> {
    const limit = maxRequestsOverride ?? this.maxRequests;
    const cutoff = Date.now() - this.windowMs;
    const row = await this.db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM rate_limits WHERE ip = ? AND created_at > ?'
      )
      .bind(ip, cutoff)
      .first<{ cnt: number }>();
    const count = Number(row?.cnt ?? 0);
    return count < limit;
  }

  async record(ip: string): Promise<void> {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    await this.db
      .prepare('INSERT INTO rate_limits (ip, created_at) VALUES (?, ?)')
      .bind(ip, now)
      .run();
    // Opportunistically prune expired entries for this IP
    await this.db
      .prepare('DELETE FROM rate_limits WHERE ip = ? AND created_at <= ?')
      .bind(ip, cutoff)
      .run();
  }

  async reset(): Promise<void> {
    await this.db.prepare('DELETE FROM rate_limits').run();
  }
}

export class NoopRateLimiter implements IRateLimiter {
  isAllowed(_ip: string): boolean {
    return true;
  }
  record(_ip: string): void {}
  reset(): void {}
}
