import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { JobRecord, JobStatus, TranscriptionModel, MidiStats } from '@omnizart/contract/types';
import {
  InMemoryJobRepository,
  D1JobRepository,
  type IJobRepository,
} from '../src/db/job-repository.ts';
import {
  R2Service,
  MockR2Service,
  type IR2Service,
} from '../src/storage/r2-service.ts';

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

describe('Job Repository Contract Tests', () => {
  const implementations: Array<{
    name: string;
    createRepo: () => { repo: IJobRepository; cleanup?: () => void };
  }> = [
    {
      name: 'InMemoryJobRepository',
      createRepo: () => ({ repo: new InMemoryJobRepository() }),
    },
    {
      name: 'D1JobRepository (SQLite in-memory test harness)',
      createRepo: () => {
        const sqlite = new DatabaseSync(':memory:');
        const schemaPath = resolve(__dirname, '../src/db/schema.sql');
        const schemaSql = readFileSync(schemaPath, 'utf8');
        sqlite.exec(schemaSql);
        const mockD1 = createMockD1Database(sqlite);
        return {
          repo: new D1JobRepository(mockD1 as any),
          cleanup: () => sqlite.close(),
        };
      },
    },
  ];

  for (const { name, createRepo } of implementations) {
    describe(name, () => {
      let repo: IJobRepository;
      let cleanup: (() => void) | undefined;

      beforeEach(() => {
        if (cleanup) cleanup();
        const instance = createRepo();
        repo = instance.repo;
        cleanup = instance.cleanup;
      });

      it('creates and retrieves a job by ID', async () => {
        const sampleJob: JobRecord = {
          id: 'job-123',
          status: 'created',
          model: 'Piano',
          audioFilename: 'test-song.mp3',
          durationSec: 180,
          sizeBytes: 15000000,
          createdAt: 1700000000000,
          updatedAt: 1700000000000,
        };

        await repo.create(sampleJob);
        const fetched = await repo.findById('job-123');

        assert.ok(fetched, 'Job should be found');
        assert.strictEqual(fetched.id, 'job-123');
        assert.strictEqual(fetched.status, 'created');
        assert.strictEqual(fetched.model, 'Piano');
        assert.strictEqual(fetched.audioFilename, 'test-song.mp3');
        assert.strictEqual(fetched.durationSec, 180);
        assert.strictEqual(fetched.sizeBytes, 15000000);
        assert.strictEqual(fetched.createdAt, 1700000000000);
        assert.strictEqual(fetched.updatedAt, 1700000000000);
        assert.strictEqual(fetched.error, undefined);
        assert.strictEqual(fetched.midiStats, undefined);
      });

      it('returns null when job ID is not found', async () => {
        const fetched = await repo.findById('non-existent-id');
        assert.strictEqual(fetched, null);
      });

      it('updates status to running and updates timestamp', async () => {
        const initialJob: JobRecord = {
          id: 'job-run-1',
          status: 'queued',
          model: 'PianoV2',
          audioFilename: 'piano.wav',
          durationSec: 240,
          sizeBytes: 25000000,
          createdAt: 1700000001000,
          updatedAt: 1700000001000,
        };
        await repo.create(initialJob);

        await repo.updateStatus('job-run-1', 'running');
        const updated = await repo.findById('job-run-1');

        assert.ok(updated);
        assert.strictEqual(updated.status, 'running');
        assert.ok(updated.updatedAt >= initialJob.updatedAt);
      });

      it('updates status to done with midiStats and duration', async () => {
        const initialJob: JobRecord = {
          id: 'job-done-1',
          status: 'running',
          model: 'Piano',
          audioFilename: 'solo.mp3',
          durationSec: 120,
          sizeBytes: 10000000,
          createdAt: 1700000002000,
          updatedAt: 1700000002000,
        };
        await repo.create(initialJob);

        const midiStats: MidiStats = {
          totalNotes: 342,
          minPitch: 28,
          maxPitch: 88,
          durationSec: 119.5,
        };

        await repo.updateStatus('job-done-1', 'done', {
          midiStats,
          durationSec: 119.5,
        });

        const updated = await repo.findById('job-done-1');
        assert.ok(updated);
        assert.strictEqual(updated.status, 'done');
        assert.deepStrictEqual(updated.midiStats, midiStats);
        assert.strictEqual(updated.durationSec, 119.5);
      });

      it('updates status to failed with error message', async () => {
        const initialJob: JobRecord = {
          id: 'job-fail-1',
          status: 'running',
          model: 'Piano',
          audioFilename: 'corrupt.mp3',
          durationSec: 60,
          sizeBytes: 5000000,
          createdAt: 1700000003000,
          updatedAt: 1700000003000,
        };
        await repo.create(initialJob);

        await repo.updateStatus('job-fail-1', 'failed', {
          error: 'Worker failed: Out of memory during transcription',
        });

        const updated = await repo.findById('job-fail-1');
        assert.ok(updated);
        assert.strictEqual(updated.status, 'failed');
        assert.strictEqual(
          updated.error,
          'Worker failed: Out of memory during transcription'
        );
      });

      it('correctly counts active jobs (queued and running only)', async () => {
        const jobs: JobRecord[] = [
          {
            id: 'job-c1',
            status: 'created',
            model: 'Piano',
            audioFilename: 'a.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1000,
            updatedAt: 1000,
          },
          {
            id: 'job-u1',
            status: 'uploaded',
            model: 'Piano',
            audioFilename: 'b.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1001,
            updatedAt: 1001,
          },
          {
            id: 'job-q1',
            status: 'queued',
            model: 'Piano',
            audioFilename: 'c.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1002,
            updatedAt: 1002,
          },
          {
            id: 'job-q2',
            status: 'queued',
            model: 'Piano',
            audioFilename: 'd.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1003,
            updatedAt: 1003,
          },
          {
            id: 'job-r1',
            status: 'running',
            model: 'Piano',
            audioFilename: 'e.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1004,
            updatedAt: 1004,
          },
          {
            id: 'job-d1',
            status: 'done',
            model: 'Piano',
            audioFilename: 'f.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1005,
            updatedAt: 1005,
          },
          {
            id: 'job-f1',
            status: 'failed',
            model: 'Piano',
            audioFilename: 'g.mp3',
            durationSec: 60,
            sizeBytes: 1000,
            createdAt: 1006,
            updatedAt: 1006,
          },
        ];

        for (const job of jobs) {
          await repo.create(job);
        }

        // Active should only be q1, q2, r1 -> 3
        const count = await repo.countActiveJobs();
        assert.strictEqual(count, 3);
        const runningCount = await repo.countRunningJobs();
        assert.strictEqual(runningCount, 1);
        const queuedCount = await repo.countQueuedJobs();
        assert.strictEqual(queuedCount, 2);
      });

      it('correctly calculates queue position based on creation order', async () => {
        const q1: JobRecord = {
          id: 'queue-job-1',
          status: 'queued',
          model: 'Piano',
          audioFilename: '1.mp3',
          durationSec: 60,
          sizeBytes: 1000,
          createdAt: 10000,
          updatedAt: 10000,
        };
        const q2: JobRecord = {
          id: 'queue-job-2',
          status: 'queued',
          model: 'Piano',
          audioFilename: '2.mp3',
          durationSec: 60,
          sizeBytes: 1000,
          createdAt: 20000,
          updatedAt: 20000,
        };
        const q3: JobRecord = {
          id: 'queue-job-3',
          status: 'queued',
          model: 'Piano',
          audioFilename: '3.mp3',
          durationSec: 60,
          sizeBytes: 1000,
          createdAt: 30000,
          updatedAt: 30000,
        };
        const runningJob: JobRecord = {
          id: 'running-job',
          status: 'running',
          model: 'Piano',
          audioFilename: 'run.mp3',
          durationSec: 60,
          sizeBytes: 1000,
          createdAt: 5000,
          updatedAt: 5000,
        };

        await repo.create(runningJob);
        await repo.create(q1);
        await repo.create(q2);
        await repo.create(q3);

        // Queue positions (how many queued jobs were created before this job):
        // q1 has 0 queued jobs before it
        assert.strictEqual(await repo.getQueuePosition('queue-job-1'), 0);
        // q2 has 1 queued job (q1) before it
        assert.strictEqual(await repo.getQueuePosition('queue-job-2'), 1);
        // q3 has 2 queued jobs (q1, q2) before it
        assert.strictEqual(await repo.getQueuePosition('queue-job-3'), 2);

        // Non-existent job
        assert.strictEqual(await repo.getQueuePosition('unknown-job'), 0);
      });
    });
  }
});

describe('Cloudflare R2 Storage Service', () => {
  describe('MockR2Service', () => {
    const mockR2 = new MockR2Service();

    it('generates deterministic presigned upload URL with default 15 min expiration', async () => {
      const url = await mockR2.createPresignedUploadUrl('uploads/audio-123.mp3', 'audio/mpeg');
      assert.ok(url.startsWith('https://r2.test.mock/upload/uploads/audio-123.mp3'));
      assert.ok(url.includes('contentType=audio%2Fmpeg'));
      assert.ok(url.includes('expiresIn=900'));
    });

    it('generates deterministic presigned download URL with default 60 min expiration', async () => {
      const url = await mockR2.createPresignedDownloadUrl('outputs/midi-123.mid');
      assert.ok(url.startsWith('https://r2.test.mock/download/outputs/midi-123.mid'));
      assert.ok(url.includes('expiresIn=3600'));
    });

    it('allows custom expiration lifetimes', async () => {
      const upUrl = await mockR2.createPresignedUploadUrl('test.wav', 'audio/wav', 300);
      assert.ok(upUrl.includes('expiresIn=300'));

      const downUrl = await mockR2.createPresignedDownloadUrl('test.mid', 1800);
      assert.ok(downUrl.includes('expiresIn=1800'));
    });
  });

  describe('R2Service (AWS SDK SigV4 URL Generator)', () => {
    const r2Service = new R2Service({
      accountId: 'test-account-id',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key-1234567890',
      bucketName: 'omnizart-storage',
    });

    it('generates valid SigV4 presigned upload PUT URL', async () => {
      const uploadUrl = await r2Service.createPresignedUploadUrl('uploads/audio-123.mp3', 'audio/mpeg');
      const parsed = new URL(uploadUrl);

      assert.strictEqual(parsed.hostname, 'omnizart-storage.test-account-id.r2.cloudflarestorage.com');
      assert.strictEqual(parsed.pathname, '/uploads/audio-123.mp3');
      assert.ok(parsed.searchParams.has('X-Amz-Signature'));
      assert.ok(parsed.searchParams.has('X-Amz-Credential'));
      assert.strictEqual(parsed.searchParams.get('X-Amz-Expires'), '900');
    });

    it('generates valid SigV4 presigned download GET URL', async () => {
      const downloadUrl = await r2Service.createPresignedDownloadUrl('outputs/midi-123.mid');
      const parsed = new URL(downloadUrl);

      assert.strictEqual(parsed.hostname, 'omnizart-storage.test-account-id.r2.cloudflarestorage.com');
      assert.strictEqual(parsed.pathname, '/outputs/midi-123.mid');
      assert.ok(parsed.searchParams.has('X-Amz-Signature'));
      assert.ok(parsed.searchParams.has('X-Amz-Credential'));
      assert.strictEqual(parsed.searchParams.get('X-Amz-Expires'), '3600');
    });

    it('respects custom expiration parameters', async () => {
      const customUrl = await r2Service.createPresignedUploadUrl('uploads/quick.mp3', 'audio/mp3', 300);
      const parsed = new URL(customUrl);
      assert.strictEqual(parsed.searchParams.get('X-Amz-Expires'), '300');
    });
  });
});
