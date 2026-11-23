import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  createApp,
  TurnstileVerifier,
  D1RateLimiter,
  MemoryRateLimiter,
  InMemoryJobRepository,
  MockR2Service,
  MockGitHubDispatcher,
  MockTurnstileVerifier,
} from '../src/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function createMockD1Database(sqliteDb: DatabaseSync) {
  return {
    prepare(query: string) {
      let boundParams: any[] = [];
      const prepared = {
        bind(...params: any[]) {
          boundParams = params;
          return prepared;
        },
        async first<T = unknown>(col?: string): Promise<T | null> {
          const stmt = sqliteDb.prepare(query);
          const row = stmt.get(...boundParams) as any;
          if (!row) return null;
          if (col) return (row[col] ?? null) as T;
          return row as T;
        },
        async all<T = unknown>(): Promise<{ results: T[]; success: boolean; meta: any }> {
          const stmt = sqliteDb.prepare(query);
          const results = stmt.all(...boundParams) as T[];
          return { results, success: true, meta: {} };
        },
        async run(): Promise<{ success: boolean; meta: any }> {
          const stmt = sqliteDb.prepare(query);
          stmt.run(...boundParams);
          return { success: true, meta: {} };
        },
      };
      return prepared;
    },
  };
}

describe('Bot Protection & Persistent Rate Limiting', () => {
  describe('TurnstileVerifier strict enforcement', () => {
    it('rejects dummy-dev-token and empty tokens when secretKey is configured', async () => {
      let fetchCalled = false;
      const mockFetch = (async () => {
        fetchCalled = true;
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }) as typeof fetch;

      const verifier = new TurnstileVerifier('real-prod-secret', mockFetch);

      const resDummy = await verifier.verify('dummy-dev-token', '198.51.100.1');
      assert.strictEqual(resDummy.success, false);
      assert.ok(resDummy.error?.includes('missing or invalid token'));
      assert.strictEqual(fetchCalled, false);

      const resEmpty = await verifier.verify('', '198.51.100.1');
      assert.strictEqual(resEmpty.success, false);
      assert.strictEqual(fetchCalled, false);
    });

    it('verifies real tokens against Cloudflare siteverify endpoint', async () => {
      let capturedBody = '';
      const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        capturedBody = String(init?.body || '');
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }) as typeof fetch;

      const verifier = new TurnstileVerifier('real-prod-secret', mockFetch);
      const res = await verifier.verify('cf-real-token-abc', '203.0.113.5');

      assert.strictEqual(res.success, true);
      assert.ok(capturedBody.includes('secret=real-prod-secret'));
      assert.ok(capturedBody.includes('response=cf-real-token-abc'));
      assert.ok(capturedBody.includes('remoteip=203.0.113.5'));
    });

    it('allows dev bypass only when secretKey is undefined', async () => {
      const verifier = new TurnstileVerifier(undefined);
      const res = await verifier.verify('dummy-dev-token');
      assert.strictEqual(res.success, true);
    });
  });

  describe('D1RateLimiter (SQLite-backed edge persistence)', () => {
    let sqliteDb: DatabaseSync;
    let d1: ReturnType<typeof createMockD1Database>;
    let limiter: D1RateLimiter;

    beforeEach(() => {
      sqliteDb = new DatabaseSync(':memory:');
      const schemaSql = readFileSync(
        resolve(__dirname, '../src/db/schema.sql'),
        'utf-8'
      );
      sqliteDb.exec(schemaSql);
      d1 = createMockD1Database(sqliteDb);
      limiter = new D1RateLimiter(d1, 5, 3600 * 1000);
    });

    it('enforces maxRequests across separate D1RateLimiter instances (simulating edge isolates)', async () => {
      const ip = '198.51.100.77';

      for (let i = 0; i < 5; i++) {
        assert.strictEqual(await limiter.isAllowed(ip), true);
        await limiter.record(ip);
      }

      // A brand-new isolate with a new D1RateLimiter instance must still see the 5 hits
      const secondIsolateLimiter = new D1RateLimiter(d1, 5, 3600 * 1000);
      assert.strictEqual(await secondIsolateLimiter.isAllowed(ip), false);

      // Different IP remains allowed
      assert.strictEqual(await secondIsolateLimiter.isAllowed('203.0.113.88'), true);
    });

    it('supports maxRequestsOverride for higher-quota endpoints like /api/analyze', async () => {
      const key = 'analyze:198.51.100.10';
      for (let i = 0; i < 6; i++) {
        assert.strictEqual(await limiter.isAllowed(key, 30), true);
        await limiter.record(key);
      }
      assert.strictEqual(await limiter.isAllowed(key, 30), true);
      assert.strictEqual(await limiter.isAllowed(key), false); // default limit 5 would block
    });
  });

  describe('/api/config & /api/analyze rate limiting', () => {
    it('exposes turnstileSiteKey on GET /api/config', async () => {
      const app = createApp({
        jobRepo: new InMemoryJobRepository(),
        r2Service: new MockR2Service(),
        dispatcher: new MockGitHubDispatcher(),
        turnstileVerifier: new MockTurnstileVerifier(),
        rateLimiter: new MemoryRateLimiter(5, 3600 * 1000),
      });

      const res = await app.request('/api/config', {}, {
        TURNSTILE_SITE_KEY: '0x4AAAAAAATestSiteKey',
      });
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as { turnstileSiteKey: string | null };
      assert.strictEqual(data.turnstileSiteKey, '0x4AAAAAAATestSiteKey');
    });

    it('enforces rate limit on POST /api/analyze after 30 requests per IP', async () => {
      const app = createApp({
        jobRepo: new InMemoryJobRepository(),
        r2Service: new MockR2Service(),
        dispatcher: new MockGitHubDispatcher(),
        turnstileVerifier: new MockTurnstileVerifier(),
        rateLimiter: new MemoryRateLimiter(5, 3600 * 1000),
      });

      const validAnalyzeBody = JSON.stringify({
        notes: [{ pitch: 60, start: 0, end: 1, velocity: 80, track: 'keys' }],
        bpm: 120,
        language: 'en',
        mode: 'summary',
      });

      const ip = '198.51.100.99';
      for (let i = 0; i < 30; i++) {
        const res = await app.request('/api/analyze', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': ip,
          },
          body: validAnalyzeBody,
        });
        assert.strictEqual(res.status, 200);
      }

      const blockedRes = await app.request('/api/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': ip,
        },
        body: validAnalyzeBody,
      });
      assert.strictEqual(blockedRes.status, 429);
    });
  });
});
