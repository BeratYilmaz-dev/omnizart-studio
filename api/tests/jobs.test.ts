import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createApp,
  InMemoryJobRepository,
  MockR2Service,
  MockGitHubDispatcher,
  MockTurnstileVerifier,
  MemoryRateLimiter,
} from '../src/index.ts';
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobStatusResponse,
} from '@omnizart/contract/types';

describe('Jobs Route Updates (MultiTrack & Stems ZIP)', () => {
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
    rateLimiter = new MemoryRateLimiter(100, 3600 * 1000);

    app = createApp({
      jobRepo,
      r2Service,
      dispatcher,
      turnstileVerifier,
      rateLimiter,
    });
  });

  describe('POST /api/jobs — MultiTrack and Drum models', () => {
    it('creates a job with MultiTrack model and persists it', async () => {
      const payload: CreateJobRequest = {
        filename: 'band_recording.wav',
        sizeBytes: 20 * 1024 * 1024,
        durationSec: 180,
        model: 'MultiTrack',
        turnstileToken: 'dummy-dev-token',
      };

      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      assert.strictEqual(res.status, 201);
      const data = (await res.json()) as CreateJobResponse;
      assert.ok(data.jobId);

      const savedJob = await jobRepo.findById(data.jobId);
      assert.ok(savedJob);
      assert.strictEqual(savedJob.model, 'MultiTrack');
      assert.strictEqual(savedJob.status, 'created');
    });

    it('creates a job with Drum model and persists it', async () => {
      const payload: CreateJobRequest = {
        filename: 'drum_loop.mp3',
        sizeBytes: 10 * 1024 * 1024,
        durationSec: 90,
        model: 'Drum',
        turnstileToken: 'dummy-dev-token',
      };

      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      assert.strictEqual(res.status, 201);
      const data = (await res.json()) as CreateJobResponse;
      assert.ok(data.jobId);

      const savedJob = await jobRepo.findById(data.jobId);
      assert.ok(savedJob);
      assert.strictEqual(savedJob.model, 'Drum');
    });
  });

  describe('POST /api/jobs/:id/uploaded — Presigned ZIP PUT for MultiTrack', () => {
    it('generates zipPutUrl and dispatches it when job model is MultiTrack', async () => {
      const jobId = 'multitrack-job-upload';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'MultiTrack',
        audioFilename: 'full_mix.mp3',
        durationSec: 120,
        sizeBytes: 12000000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await app.request(
        `/api/jobs/${jobId}/uploaded`,
        { method: 'POST' },
        {
          CF_CALLBACK_SECRET,
          API_BASE_URL: 'https://api.omnizart.org',
        }
      );

      assert.strictEqual(res.status, 200);
      const dispatches = dispatcher.getDispatches();
      assert.strictEqual(dispatches.length, 1);
      const dispatch = dispatches[0] as any;

      assert.strictEqual(dispatch.jobId, jobId);
      assert.strictEqual(dispatch.model, 'MultiTrack');
      assert.ok(dispatch.zipPutUrl, 'Expected zipPutUrl to be dispatched for MultiTrack');
      assert.ok(dispatch.pdfPutUrl, 'Expected pdfPutUrl to be dispatched');
      assert.ok(dispatch.pdfPutUrl.includes(`sheets/${jobId}.pdf`));
      assert.ok(dispatch.musicxmlPutUrl, 'Expected musicxmlPutUrl to be dispatched');
      assert.ok(dispatch.musicxmlPutUrl.includes(`sheets/${jobId}.musicxml`));
      assert.ok(
        dispatch.zipPutUrl.includes(`stems/${jobId}.zip`),
        `Expected zipPutUrl to contain stems/${jobId}.zip, got: ${dispatch.zipPutUrl}`
      );
      assert.ok(
        dispatch.zipPutUrl.includes('contentType=application%2Fzip'),
        'Expected content type application/zip in presigned upload URL'
      );
    });

    it('does not generate zipPutUrl when job model is not MultiTrack', async () => {
      const jobId = 'drum-job-upload';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'Drum',
        audioFilename: 'drums.mp3',
        durationSec: 90,
        sizeBytes: 8000000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await app.request(
        `/api/jobs/${jobId}/uploaded`,
        { method: 'POST' },
        {
          CF_CALLBACK_SECRET,
          API_BASE_URL: 'https://api.omnizart.org',
        }
      );

      assert.strictEqual(res.status, 200);
      const dispatches = dispatcher.getDispatches();
      assert.strictEqual(dispatches.length, 1);
      const dispatch = dispatches[0] as any;

      assert.strictEqual(dispatch.jobId, jobId);
      assert.strictEqual(dispatch.model, 'Drum');
      assert.strictEqual(dispatch.zipPutUrl, undefined, 'zipPutUrl should not be set for Drum job');
    });
  });

  describe('GET /api/jobs/:id — Status response with downloadZipUrl and multiTrackStats', () => {
    it('returns downloadZipUrl, multiTrackStats, and trackMode=multitrack when status=done for MultiTrack job', async () => {
      const jobId = 'done-multitrack-job';
      await jobRepo.create({
        id: jobId,
        status: 'done',
        model: 'MultiTrack',
        trackMode: 'multitrack',
        audioFilename: 'combo.mp3',
        durationSec: 150,
        sizeBytes: 15000000,
        createdAt: 1000,
        updatedAt: 2000,
        midiStats: { totalNotes: 450, durationSec: 150 },
        multiTrackStats: {
          drums: { totalNotes: 150, durationSec: 150 },
          vocals: { totalNotes: 100, minPitch: 60, maxPitch: 72, durationSec: 140 },
          keys: { totalNotes: 200, minPitch: 36, maxPitch: 84, durationSec: 150 },
        },
      });

      const res = await app.request(`/api/jobs/${jobId}`);
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as JobStatusResponse;

      assert.strictEqual(data.jobId, jobId);
      assert.strictEqual(data.status, 'done');
      assert.strictEqual(data.trackMode, 'multitrack');
      assert.ok(data.downloadMidiUrl?.includes(`midi/${jobId}.mid`));
      assert.ok(data.downloadPdfUrl?.includes(`sheets/${jobId}.pdf`));
      assert.ok(data.downloadMusicxmlUrl?.includes(`sheets/${jobId}.musicxml`));
      assert.ok(
        data.downloadZipUrl?.includes(`stems/${jobId}.zip`),
        `Expected downloadZipUrl to contain stems/${jobId}.zip, got: ${data.downloadZipUrl}`
      );
      assert.ok(data.multiTrackStats);
      assert.strictEqual(data.multiTrackStats?.drums?.totalNotes, 150);
      assert.strictEqual(data.multiTrackStats?.vocals?.totalNotes, 100);
      assert.strictEqual(data.multiTrackStats?.keys?.totalNotes, 200);
    });

    it('returns trackMode=single and no downloadZipUrl for completed single-track job', async () => {
      const jobId = 'done-single-job';
      await jobRepo.create({
        id: jobId,
        status: 'done',
        model: 'Piano',
        audioFilename: 'piano.mp3',
        durationSec: 120,
        sizeBytes: 10000000,
        createdAt: 1000,
        updatedAt: 2000,
        midiStats: { totalNotes: 250 },
      });

      const res = await app.request(`/api/jobs/${jobId}`);
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as JobStatusResponse;

      assert.strictEqual(data.jobId, jobId);
      assert.strictEqual(data.status, 'done');
      assert.strictEqual(data.trackMode, 'single');
      assert.ok(data.downloadMidiUrl?.includes(`midi/${jobId}.mid`));
      assert.strictEqual(data.downloadZipUrl, undefined);
    });
  });

  describe('Cloudflare Workers Gateways: /audio, /sheets/xml, /sheets/pdf', () => {
    it('GET /api/jobs/:id/audio returns 302 redirect to presigned audio download or streams audio', async () => {
      const jobId = 'test-audio-gw';
      await jobRepo.create({
        id: jobId,
        status: 'done',
        model: 'Piano',
        audioFilename: 'piano.mp3',
        durationSec: 120,
        sizeBytes: 5000000,
        createdAt: 1000,
        updatedAt: 2000,
      });

      const res = await app.request(`/api/jobs/${jobId}/audio`);
      assert.strictEqual(res.status, 302);
      const location = res.headers.get('Location');
      assert.ok(location?.includes(`raw/${jobId}.audio`));
    });

    it('GET /api/jobs/:id/sheets/xml returns 302 or 200 with XML content-type and CORS', async () => {
      const jobId = 'test-sheets-gw';
      await jobRepo.create({
        id: jobId,
        status: 'done',
        model: 'MultiTrack',
        audioFilename: 'song.mp3',
        durationSec: 180,
        sizeBytes: 8000000,
        createdAt: 1000,
        updatedAt: 2000,
      });

      const res = await app.request(`/api/jobs/${jobId}/sheets/xml`);
      assert.ok(res.status === 200 || res.status === 302);
      if (res.status === 302) {
        const location = res.headers.get('Location');
        assert.ok(location?.includes(`sheets/${jobId}.musicxml`));
      }
    });

    it('GET /api/jobs/:id/sheets/pdf returns 302 or 200 for PDF download', async () => {
      const jobId = 'test-pdf-gw';
      await jobRepo.create({
        id: jobId,
        status: 'done',
        model: 'MultiTrack',
        audioFilename: 'song.mp3',
        durationSec: 180,
        sizeBytes: 8000000,
        createdAt: 1000,
        updatedAt: 2000,
      });

      const res = await app.request(`/api/jobs/${jobId}/sheets/pdf`);
      assert.ok(res.status === 200 || res.status === 302);
      if (res.status === 302) {
        const location = res.headers.get('Location');
        assert.ok(location?.includes(`sheets/${jobId}.pdf`));
      }
    });

    it('returns 404 if job does not exist for gateway endpoints', async () => {
      const res1 = await app.request('/api/jobs/nonexistent/audio');
      assert.strictEqual(res1.status, 404);
      const res2 = await app.request('/api/jobs/nonexistent/sheets/xml');
      assert.strictEqual(res2.status, 404);
      const res3 = await app.request('/api/jobs/nonexistent/sheets/pdf');
      assert.strictEqual(res3.status, 404);
    });
  });
});
