import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createApp,
  InMemoryJobRepository,
  D1JobRepository,
  MockR2Service,
  MockGitHubDispatcher,
  MockTurnstileVerifier,
  MemoryRateLimiter,
} from '../src/index.ts';
import type {
  JobRecord,
  MultiTrackStats,
  MidiStats,
} from '@omnizart/contract/types';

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
        async run<T = unknown>(): Promise<{ success: boolean; meta: any }> {
          const stmt = sqliteDb.prepare(query);
          stmt.run(...boundParams);
          return { success: true, meta: {} };
        },
      };
      return prepared;
    },
  };
}

describe('Callback Route & Storage Updates (MultiTrack & trackMode)', () => {
  let jobRepo: InMemoryJobRepository;
  let r2Service: MockR2Service;
  let dispatcher: MockGitHubDispatcher;
  let turnstileVerifier: MockTurnstileVerifier;
  let rateLimiter: MemoryRateLimiter;
  let app: ReturnType<typeof createApp>;

  const CF_CALLBACK_SECRET = 'test-secret-token-123';

  beforeEach(() => {
    jobRepo = new InMemoryJobRepository();
    r2Service = new MockR2Service('https://r2.example.com');
    dispatcher = new MockGitHubDispatcher();
    turnstileVerifier = new MockTurnstileVerifier(['valid-turnstile-token']);
    rateLimiter = new MemoryRateLimiter();

    app = createApp({
      jobRepo,
      r2Service,
      dispatcher,
      turnstileVerifier,
      rateLimiter,
    });
  });

  it('updates job with multiTrackStats and trackMode=multitrack when runner reports done', async () => {
    const jobId = 'callback-multitrack-test';
    await jobRepo.create({
      id: jobId,
      status: 'running',
      model: 'MultiTrack',
      audioFilename: 'full.wav',
      durationSec: 180,
      sizeBytes: 20000000,
      createdAt: 1000,
      updatedAt: 1000,
    });

    const multiTrackStats: MultiTrackStats = {
      drums: { totalNotes: 180, durationSec: 175 },
      vocals: { totalNotes: 95, minPitch: 55, maxPitch: 79, durationSec: 160 },
      keys: { totalNotes: 320, minPitch: 24, maxPitch: 88, durationSec: 180 },
    };

    const midiStats: MidiStats = {
      totalNotes: 595,
      minPitch: 24,
      maxPitch: 88,
      durationSec: 180,
    };

    const res = await app.request(
      `/api/internal/jobs/${jobId}/callback`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
        },
        body: JSON.stringify({
          status: 'done',
          midiStats,
          multiTrackStats,
          trackMode: 'multitrack',
        }),
      },
      {
        CF_CALLBACK_SECRET,
      }
    );

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as { success: boolean; status: string };
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.status, 'done');

    const updatedJob = await jobRepo.findById(jobId);
    assert.ok(updatedJob);
    assert.strictEqual(updatedJob.status, 'done');
    assert.strictEqual(updatedJob.trackMode, 'multitrack');
    assert.deepStrictEqual(updatedJob.midiStats, midiStats);
    assert.deepStrictEqual(updatedJob.multiTrackStats, multiTrackStats);
  });

  it('updates job with trackMode=single for single track callback', async () => {
    const jobId = 'callback-single-test';
    await jobRepo.create({
      id: jobId,
      status: 'running',
      model: 'Piano',
      audioFilename: 'piano.wav',
      durationSec: 120,
      sizeBytes: 10000000,
      createdAt: 1000,
      updatedAt: 1000,
    });

    const res = await app.request(
      `/api/internal/jobs/${jobId}/callback`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
        },
        body: JSON.stringify({
          status: 'done',
          midiStats: { totalNotes: 140 },
          trackMode: 'single',
        }),
      },
      {
        CF_CALLBACK_SECRET,
      }
    );

    assert.strictEqual(res.status, 200);
    const updatedJob = await jobRepo.findById(jobId);
    assert.ok(updatedJob);
    assert.strictEqual(updatedJob.status, 'done');
    assert.strictEqual(updatedJob.trackMode, 'single');
  });

  it('D1JobRepository persists and retrieves multiTrackStats and trackMode', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const schemaPath = resolve(__dirname, '../src/db/schema.sql');
    const schemaSql = readFileSync(schemaPath, 'utf8');
    sqlite.exec(schemaSql);
    const mockD1 = createMockD1Database(sqlite);
    const d1Repo = new D1JobRepository(mockD1 as any);

    const initialJob: JobRecord = {
      id: 'd1-job-multi',
      status: 'running',
      model: 'MultiTrack',
      audioFilename: 'song.mp3',
      durationSec: 200,
      sizeBytes: 15000000,
      createdAt: 1000,
      updatedAt: 1000,
    };
    await d1Repo.create(initialJob);

    const multiTrackStats: MultiTrackStats = {
      drums: { totalNotes: 120 },
      vocals: { totalNotes: 80 },
      keys: { totalNotes: 210 },
    };

    await d1Repo.updateStatus('d1-job-multi', 'done', {
      midiStats: { totalNotes: 410 },
      multiTrackStats,
      trackMode: 'multitrack',
    });

    const retrieved = await d1Repo.findById('d1-job-multi');
    assert.ok(retrieved);
    assert.strictEqual(retrieved.status, 'done');
    assert.strictEqual(retrieved.trackMode, 'multitrack');
    assert.deepStrictEqual(retrieved.multiTrackStats, multiTrackStats);

    sqlite.close();
  });
});
