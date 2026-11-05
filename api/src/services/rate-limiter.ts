export interface IRateLimiter {
  isAllowed(ip: string): boolean;
  record(ip: string): void;
  reset(): void;
}

export class MemoryRateLimiter implements IRateLimiter {
  private requests = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number = 5, windowMs: number = 3600 * 1000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  isAllowed(ip: string): boolean {
    const now = Date.now();
    const timestamps = (this.requests.get(ip) || []).filter(
      (ts) => now - ts < this.windowMs
    );
    return timestamps.length < this.maxRequests;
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

export class NoopRateLimiter implements IRateLimiter {
  isAllowed(_ip: string): boolean {
    return true;
  }
  record(_ip: string): void {}
  reset(): void {}
}
