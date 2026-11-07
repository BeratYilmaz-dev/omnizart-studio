import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createApp,
  InMemoryJobRepository,
  MockR2Service,
  MockGitHubDispatcher,
  GitHubWorkflowDispatcher,
  MockTurnstileVerifier,
  MemoryRateLimiter,
  NoopRateLimiter,
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  type IJobRepository,
  type IR2Service,
  type IGitHubDispatcher,
} from '../src/index.ts';
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobStatusResponse,
  CallbackPayload,
  JobRecord,
} from '@omnizart/contract/types';

describe('Omnizart API Handler Tests', () => {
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
    rateLimiter = new MemoryRateLimiter(5, 3600 * 1000);

    app = createApp({
      jobRepo,
      r2Service,
      dispatcher,
      turnstileVerifier,
      rateLimiter,
    });
  });

  const validJobPayload: CreateJobRequest = {
    filename: 'piano-solo.mp3',
    sizeBytes: 15 * 1024 * 1024,
    durationSec: 180,
    model: 'Piano',
    turnstileToken: 'dummy-dev-token',
  };

  describe('POST /api/jobs — Job Creation & Validation', () => {
    it('creates a job and returns HTTP 201 with upload URL and constraints', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validJobPayload),
      });

      assert.strictEqual(res.status, 201);
      const data = (await res.json()) as CreateJobResponse;

      assert.ok(data.jobId);
      assert.strictEqual(typeof data.jobId, 'string');
      assert.ok(data.uploadUrl.includes(`raw/${data.jobId}.audio`));
      assert.strictEqual(data.maxSizeBytes, MAX_FILE_SIZE_BYTES);
      assert.strictEqual(data.maxDurationSec, MAX_AUDIO_DURATION_SEC);

      // Verify job was persisted in repository
      const savedJob = await jobRepo.findById(data.jobId);
      assert.ok(savedJob);
      assert.strictEqual(savedJob.status, 'created');
      assert.strictEqual(savedJob.audioFilename, 'piano-solo.mp3');
      assert.strictEqual(savedJob.model, 'Piano');
      assert.strictEqual(savedJob.durationSec, 180);
      assert.strictEqual(savedJob.sizeBytes, 15 * 1024 * 1024);
    });

    it('creates a job with PianoV2 model', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...validJobPayload,
          model: 'PianoV2',
        }),
      });

      assert.strictEqual(res.status, 201);
      const data = (await res.json()) as CreateJobResponse;
      const savedJob = await jobRepo.findById(data.jobId);
      assert.strictEqual(savedJob?.model, 'PianoV2');
    });

    it('rejects audio duration exceeding 360 seconds (6 minutes) with HTTP 400', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...validJobPayload,
          durationSec: 361,
        }),
      });

      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('Audio duration exceeds maximum'));
    });

    it('rejects audio file size exceeding 35 MB with HTTP 400', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...validJobPayload,
          sizeBytes: 36700161, // 35 MB + 1 byte
        }),
      });

      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('File size exceeds maximum'));
    });

    it('rejects non-positive duration or size with HTTP 400', async () => {
      const res1 = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validJobPayload, durationSec: 0 }),
      });
      assert.strictEqual(res1.status, 400);

      const res2 = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validJobPayload, sizeBytes: -10 }),
      });
      assert.strictEqual(res2.status, 400);
    });

    it('rejects invalid model name with HTTP 400', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validJobPayload, model: 'Violin' }),
      });

      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('Invalid model'));
    });

    it('rejects missing or empty filename with HTTP 400', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validJobPayload, filename: '   ' }),
      });

      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('filename'));
    });

    it('rejects missing or empty turnstileToken with HTTP 400', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validJobPayload, turnstileToken: '' }),
      });

      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('turnstileToken'));
    });

    it('rejects invalid turnstile token with HTTP 403', async () => {
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...validJobPayload,
          turnstileToken: 'bot-invalid-token',
        }),
      });

      assert.strictEqual(res.status, 403);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('Turnstile verification failed'));
    });

    it('enforces queue limit (HTTP 429 "Queue is full" when queued count >= 5)', async () => {
      // Pre-populate 5 queued jobs in repository
      for (let i = 1; i <= 5; i++) {
        await jobRepo.create({
          id: `existing-queued-${i}`,
          status: 'queued',
          model: 'Piano',
          audioFilename: `queued-${i}.mp3`,
          durationSec: 60,
          sizeBytes: 1000,
          createdAt: 1000 + i,
          updatedAt: 1000 + i,
        });
      }

      const queuedCount = await jobRepo.countQueuedJobs();
      assert.strictEqual(queuedCount, 5);

      // Attempting to create a new job should now return HTTP 429 "Queue is full"
      const res = await app.request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validJobPayload),
      });

      assert.strictEqual(res.status, 429);
      const err = (await res.json()) as { error: string };
      assert.strictEqual(err.error, 'Queue is full');
    });

    it('enforces IP rate limiting (maximum 5 creations per IP per hour)', async () => {
      const ip = '198.51.100.42';

      // 5 successful requests from this IP
      for (let i = 0; i < 5; i++) {
        const res = await app.request('/api/jobs', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': ip,
          },
          body: JSON.stringify(validJobPayload),
        });
        assert.strictEqual(res.status, 201);
      }

      // 6th request from same IP within the hour should be blocked
      const res6 = await app.request('/api/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': ip,
        },
        body: JSON.stringify(validJobPayload),
      });

      assert.strictEqual(res6.status, 429);
      const err = (await res6.json()) as { error: string };
      assert.ok(err.error.includes('Rate limit exceeded'));

      // A different IP should still be allowed
      const resOther = await app.request('/api/jobs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.99',
        },
        body: JSON.stringify(validJobPayload),
      });
      assert.strictEqual(resOther.status, 201);
    });
  });

  describe('POST /api/jobs/:id/uploaded — Upload Completion & Dispatcher', () => {
    it('returns HTTP 404 for unknown job ID', async () => {
      const res = await app.request('/api/jobs/nonexistent-id/uploaded', {
        method: 'POST',
      });
      assert.strictEqual(res.status, 404);
      const err = (await res.json()) as { error: string };
      assert.strictEqual(err.error, 'Job not found');
    });

    it('returns HTTP 400 if job is not in created status', async () => {
      await jobRepo.create({
        id: 'job-already-queued',
        status: 'queued',
        model: 'Piano',
        audioFilename: 'test.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        createdAt: 1000,
        updatedAt: 1000,
      });

      const res = await app.request('/api/jobs/job-already-queued/uploaded', {
        method: 'POST',
      });
      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('expected "created"'));
    });

    it('successfully transitions job to queued and triggers GitHub Actions workflow dispatch', async () => {
      const jobId = 'job-dispatch-test';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'PianoV2',
        audioFilename: 'bach.wav',
        durationSec: 120,
        sizeBytes: 8000000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await app.request(
        `/api/jobs/${jobId}/uploaded`,
        {
          method: 'POST',
        },
        {
          CF_CALLBACK_SECRET,
          API_BASE_URL: 'https://api.omnizart.org',
        }
      );

      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as { status: string };
      assert.strictEqual(body.status, 'queued');

      // Verify status in repository
      const updatedJob = await jobRepo.findById(jobId);
      assert.strictEqual(updatedJob?.status, 'queued');

      // Verify GitHub dispatcher was invoked with exact required parameters
      const dispatches = dispatcher.getDispatches();
      assert.strictEqual(dispatches.length, 1);
      const dispatch = dispatches[0];

      assert.strictEqual(dispatch.jobId, jobId);
      assert.ok(dispatch.audioUrl.includes(`raw/${jobId}.audio`));
      assert.ok(dispatch.midiPutUrl.includes(`midi/${jobId}.mid`));
      assert.strictEqual(
        dispatch.callbackUrl,
        `https://api.omnizart.org/api/internal/jobs/${jobId}/callback`
      );
      assert.strictEqual(dispatch.callbackToken, CF_CALLBACK_SECRET);
      assert.strictEqual(dispatch.model, 'PianoV2');
    });

    it('generates stemPutUrls for MultiTrack job on uploaded notification', async () => {
      const jobId = 'job-multitrack-stems';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'MultiTrack',
        audioFilename: 'ensemble.wav',
        durationSec: 120,
        sizeBytes: 8000000,
        preferredInstrument: 'violin',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await app.request(`/api/jobs/${jobId}/uploaded`, {
        method: 'POST',
      });
      assert.strictEqual(res.status, 200);

      const dispatches = dispatcher.getDispatches();
      assert.strictEqual(dispatches.length, 1);
      const d = dispatches[0];
      assert.ok(d.stemPutUrls);
      assert.ok(d.stemPutUrls.keys?.includes(`audio/${jobId}_keys.mp3`));
      assert.ok(d.stemPutUrls.vocals?.includes(`audio/${jobId}_vocals.mp3`));
      assert.ok(d.stemPutUrls.drums?.includes(`audio/${jobId}_drums.mp3`));
      assert.ok(d.stemPutUrls.strings?.includes(`audio/${jobId}_strings.mp3`));
      assert.strictEqual(d.preferredInstrument, 'violin');
    });

    it('generates single stemPutUrl for single-track job on uploaded notification', async () => {
      const jobId = 'job-piano-single-stem';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'Piano',
        audioFilename: 'piano.wav',
        durationSec: 60,
        sizeBytes: 4000000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await app.request(`/api/jobs/${jobId}/uploaded`, {
        method: 'POST',
      });
      assert.strictEqual(res.status, 200);

      const dispatches = dispatcher.getDispatches();
      assert.strictEqual(dispatches.length, 1);
      const d = dispatches[0];
      assert.ok(d.stemPutUrls);
      assert.ok(d.stemPutUrls.keys?.includes(`audio/${jobId}_keys.mp3`));
      assert.strictEqual(d.stemPutUrls.drums, undefined);
      assert.strictEqual(d.stemPutUrls.vocals, undefined);
    });

    it('returns HTTP 500 and marks job failed if dispatcher fails', async () => {
      dispatcher.shouldFail = true;
      dispatcher.failMessage = 'GitHub API rate limit exceeded';

      const jobId = 'job-fail-dispatch';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'Piano',
        audioFilename: 'test.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await app.request(`/api/jobs/${jobId}/uploaded`, {
        method: 'POST',
      });

      assert.strictEqual(res.status, 500);
      const updatedJob = await jobRepo.findById(jobId);
      assert.strictEqual(updatedJob?.status, 'failed');
      assert.ok(updatedJob?.error?.includes('GitHub API rate limit exceeded'));
    });
  });

  describe('GET /api/jobs/:id — Lifecycle Polling & Status Responses', () => {
    it('returns HTTP 404 for unknown job ID', async () => {
      const res = await app.request('/api/jobs/missing-job');
      assert.strictEqual(res.status, 404);
    });

    it('returns status and stageMessage for created job', async () => {
      await jobRepo.create({
        id: 'job-life-created',
        status: 'created',
        model: 'Piano',
        audioFilename: 'song.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        createdAt: 1000,
        updatedAt: 1000,
      });

      const res = await app.request('/api/jobs/job-life-created');
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as JobStatusResponse;
      assert.strictEqual(body.status, 'created');
      assert.strictEqual(body.stageMessage, 'Waiting for audio upload');
    });

    it('returns status, queuePosition, and estimatedWaitSec for queued job', async () => {
      // q1 is ahead of q2
      await jobRepo.create({
        id: 'job-q1',
        status: 'queued',
        model: 'Piano',
        audioFilename: '1.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        createdAt: 1000,
        updatedAt: 1000,
      });

      await jobRepo.create({
        id: 'job-q2',
        status: 'queued',
        model: 'Piano',
        audioFilename: '2.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        createdAt: 2000,
        updatedAt: 2000,
      });

      const resQ1 = await app.request('/api/jobs/job-q1');
      assert.strictEqual(resQ1.status, 200);
      const bodyQ1 = (await resQ1.json()) as JobStatusResponse;
      assert.strictEqual(bodyQ1.status, 'queued');
      assert.strictEqual(bodyQ1.queuePosition, 1);
      assert.strictEqual(bodyQ1.estimatedWaitSec, 30);
      assert.ok(bodyQ1.stageMessage.includes('position 1'));

      const resQ2 = await app.request('/api/jobs/job-q2');
      assert.strictEqual(resQ2.status, 200);
      const bodyQ2 = (await resQ2.json()) as JobStatusResponse;
      assert.strictEqual(bodyQ2.status, 'queued');
      assert.strictEqual(bodyQ2.queuePosition, 2);
      assert.strictEqual(bodyQ2.estimatedWaitSec, 60);
      assert.ok(bodyQ2.stageMessage.includes('position 2'));
    });

    it('returns status and stageMessage for running job', async () => {
      await jobRepo.create({
        id: 'job-life-running',
        status: 'running',
        model: 'Piano',
        audioFilename: 'song.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        createdAt: 1000,
        updatedAt: 1000,
      });

      const res = await app.request('/api/jobs/job-life-running');
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as JobStatusResponse;
      assert.strictEqual(body.status, 'running');
      assert.ok(body.stageMessage.includes('Omnizart'));
    });

    it('returns status, downloadMidiUrl, and midiStats for done job', async () => {
      const midiStats = {
        totalNotes: 450,
        minPitch: 21,
        maxPitch: 108,
        durationSec: 119.5,
      };

      await jobRepo.create({
        id: 'job-life-done',
        status: 'done',
        model: 'Piano',
        audioFilename: 'song.mp3',
        durationSec: 120,
        sizeBytes: 5000000,
        midiStats,
        createdAt: 1000,
        updatedAt: 1000,
      });

      const res = await app.request('/api/jobs/job-life-done');
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as JobStatusResponse;
      assert.strictEqual(body.status, 'done');
      assert.strictEqual(body.stageMessage, 'Transcription complete');
      assert.ok(body.downloadMidiUrl?.includes('midi/job-life-done.mid'));
      assert.deepStrictEqual(body.midiStats, midiStats);
    });

    it('persists has_audio_stems and returns presigned stemAudioUrls on status done', async () => {
      const jobId = 'job-audio-stems-done';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'MultiTrack',
        audioFilename: 'song.mp3',
        durationSec: 100,
        sizeBytes: 5000000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      // Runner reports done with hasAudioStems: true
      const callbackRes = await app.request(
        `/api/internal/jobs/${jobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({
            status: 'done',
            hasAudioStems: true,
            midiStats: { totalNotes: 500 },
          }),
        },
        { CF_CALLBACK_SECRET }
      );
      assert.strictEqual(callbackRes.status, 200);

      // Verify repository updated
      const savedJob = await jobRepo.findById(jobId);
      assert.strictEqual(savedJob?.hasAudioStems, true);

      // Verify GET /api/jobs/:id returns stemAudioUrls
      const getRes = await app.request(`/api/jobs/${jobId}`);
      assert.strictEqual(getRes.status, 200);
      const data = (await getRes.json()) as JobStatusResponse;
      assert.ok(data.stemAudioUrls);
      assert.ok(data.stemAudioUrls.keys?.includes(`audio/${jobId}_keys.mp3`));
      assert.ok(data.stemAudioUrls.vocals?.includes(`audio/${jobId}_vocals.mp3`));
      assert.ok(data.stemAudioUrls.drums?.includes(`audio/${jobId}_drums.mp3`));
    });

    it('supports dynamic 12-family multiTrackStats and generates stemAudioUrls for all stems', async () => {
      const jobId = 'job-12-family-multitrack';
      await jobRepo.create({
        id: jobId,
        status: 'created',
        model: 'MultiTrack',
        trackMode: 'multitrack',
        audioFilename: 'full-orchestra.mp3',
        durationSec: 120,
        sizeBytes: 8000000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      const multiTrackStats = {
        bass: { totalNotes: 140, durationSec: 120, minPitch: 28, maxPitch: 55 },
        guitar: { totalNotes: 210, durationSec: 120, minPitch: 40, maxPitch: 76 },
        drums: { totalNotes: 320, durationSec: 120 },
        brass: { totalNotes: 85, durationSec: 100, minPitch: 48, maxPitch: 72 },
        strings: { totalNotes: 190, durationSec: 120, minPitch: 36, maxPitch: 84 },
        synth_lead: { totalNotes: 110, durationSec: 90, minPitch: 60, maxPitch: 88 },
      };

      const callbackRes = await app.request(
        `/api/internal/jobs/${jobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({
            status: 'done',
            hasAudioStems: true,
            trackMode: 'multitrack',
            midiStats: { totalNotes: 1055, durationSec: 120 },
            multiTrackStats,
          }),
        },
        { CF_CALLBACK_SECRET }
      );
      assert.strictEqual(callbackRes.status, 200);

      const savedJob = await jobRepo.findById(jobId);
      assert.strictEqual(savedJob?.status, 'done');
      assert.deepStrictEqual(savedJob?.multiTrackStats, multiTrackStats);

      const getRes = await app.request(`/api/jobs/${jobId}`);
      assert.strictEqual(getRes.status, 200);
      const data = (await getRes.json()) as JobStatusResponse;

      assert.strictEqual(data.status, 'done');
      assert.strictEqual(data.trackMode, 'multitrack');
      assert.deepStrictEqual(data.multiTrackStats, multiTrackStats);
      assert.ok(data.stemAudioUrls);
      assert.ok(data.stemAudioUrls.bass?.includes(`audio/${jobId}_bass.mp3`));
      assert.ok(data.stemAudioUrls.guitar?.includes(`audio/${jobId}_guitar.mp3`));
      assert.ok(data.stemAudioUrls.drums?.includes(`audio/${jobId}_drums.mp3`));
      assert.ok(data.stemAudioUrls.brass?.includes(`audio/${jobId}_brass.mp3`));
      assert.ok(data.stemAudioUrls.strings?.includes(`audio/${jobId}_strings.mp3`));
      assert.ok(data.stemAudioUrls.synth_lead?.includes(`audio/${jobId}_synth_lead.mp3`));
    });

    it('returns status, error, and stageMessage for failed job', async () => {
      await jobRepo.create({
        id: 'job-life-failed',
        status: 'failed',
        model: 'Piano',
        audioFilename: 'corrupt.mp3',
        durationSec: 60,
        sizeBytes: 1000,
        error: 'CUDA out of memory error in worker container',
        createdAt: 1000,
        updatedAt: 1000,
      });

      const res = await app.request('/api/jobs/job-life-failed');
      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as JobStatusResponse;
      assert.strictEqual(body.status, 'failed');
      assert.strictEqual(body.error, 'CUDA out of memory error in worker container');
      assert.ok(body.stageMessage.includes('CUDA out of memory'));
    });
  });

  describe('POST /api/internal/jobs/:id/callback — Runner Webhook & Auth', () => {
    const callbackJobId = 'job-callback-target';

    beforeEach(async () => {
      await jobRepo.create({
        id: callbackJobId,
        status: 'queued',
        model: 'Piano',
        audioFilename: 'test.mp3',
        durationSec: 90,
        sizeBytes: 2000000,
        createdAt: 1000,
        updatedAt: 1000,
      });
    });

    it('rejects requests without Authorization header with HTTP 401', async () => {
      const res = await app.request(
        `/api/internal/jobs/${callbackJobId}/callback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'running' }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 401);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('Unauthorized'));
    });

    it('rejects requests with invalid bearer token with HTTP 401', async () => {
      const res = await app.request(
        `/api/internal/jobs/${callbackJobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer wrong-secret-token',
          },
          body: JSON.stringify({ status: 'running' }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 401);
    });

    it('rejects invalid callback payload with HTTP 400', async () => {
      const res = await app.request(
        `/api/internal/jobs/${callbackJobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({ status: 'unknown-status' }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.ok(err.error.includes('Invalid callback status'));
    });

    it('returns HTTP 404 if target job ID is not found', async () => {
      const res = await app.request(
        `/api/internal/jobs/nonexistent-id/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({ status: 'running' }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 404);
    });

    it('updates status to running on runner start notification', async () => {
      const res = await app.request(
        `/api/internal/jobs/${callbackJobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({ status: 'running' }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as { success: boolean; status: string };
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.status, 'running');

      const updated = await jobRepo.findById(callbackJobId);
      assert.strictEqual(updated?.status, 'running');
    });

    it('updates status to done with midiStats on runner completion', async () => {
      const midiStats = {
        totalNotes: 620,
        minPitch: 24,
        maxPitch: 104,
        durationSec: 89.2,
      };

      const res = await app.request(
        `/api/internal/jobs/${callbackJobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({
            status: 'done',
            midiStats,
          }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 200);
      const updated = await jobRepo.findById(callbackJobId);
      assert.strictEqual(updated?.status, 'done');
      assert.deepStrictEqual(updated?.midiStats, midiStats);
    });

    it('updates status to failed with error on runner failure', async () => {
      const res = await app.request(
        `/api/internal/jobs/${callbackJobId}/callback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${CF_CALLBACK_SECRET}`,
          },
          body: JSON.stringify({
            status: 'failed',
            error: 'Omnizart CLI exited with status 137 (OOM killed)',
          }),
        },
        { CF_CALLBACK_SECRET }
      );

      assert.strictEqual(res.status, 200);
      const updated = await jobRepo.findById(callbackJobId);
      assert.strictEqual(updated?.status, 'failed');
      assert.strictEqual(
        updated?.error,
        'Omnizart CLI exited with status 137 (OOM killed)'
      );
    });
  });

  describe('GitHubWorkflowDispatcher Unit Tests', () => {
    it('dispatches workflow to GitHub Actions API with proper authentication and payload', async () => {
      let capturedUrl = '';
      let capturedInit: RequestInit | undefined;

      const mockFetch: typeof fetch = async (url, init) => {
        capturedUrl = url.toString();
        capturedInit = init;
        return new Response(null, { status: 204 });
      };

      const dispatcher = new GitHubWorkflowDispatcher({
        owner: 'test-owner',
        repo: 'test-repo',
        token: 'ghp_fake_token_123',
        workflowFileName: 'transcribe.yml',
        ref: 'main',
        fetchFn: mockFetch,
      });

      await dispatcher.dispatch({
        jobId: 'disp-job-1',
        audioUrl: 'https://r2.test/raw/disp-job-1.audio',
        midiPutUrl: 'https://r2.test/midi/disp-job-1.mid',
        callbackUrl: 'https://api.test/callback',
        callbackToken: 'cb-tok-99',
        model: 'PianoV2',
      });

      assert.strictEqual(
        capturedUrl,
        'https://api.github.com/repos/test-owner/test-repo/actions/workflows/transcribe.yml/dispatches'
      );
      assert.strictEqual(capturedInit?.method, 'POST');

      const headers = capturedInit?.headers as Record<string, string>;
      assert.strictEqual(headers['Authorization'], 'Bearer ghp_fake_token_123');
      assert.strictEqual(headers['Accept'], 'application/vnd.github+json');
      assert.strictEqual(headers['X-GitHub-Api-Version'], '2022-11-28');

      const body = JSON.parse(capturedInit?.body as string);
      assert.strictEqual(body.ref, 'main');
      assert.strictEqual(body.inputs.job_id, 'disp-job-1');
      assert.strictEqual(
        body.inputs.audio_url,
        'https://r2.test/raw/disp-job-1.audio'
      );
      assert.strictEqual(
        body.inputs.midi_put_url,
        'https://r2.test/midi/disp-job-1.mid'
      );
      assert.strictEqual(body.inputs.callback_url, 'https://api.test/callback');
      assert.strictEqual(body.inputs.callback_token, 'cb-tok-99');
      assert.strictEqual(body.inputs.model, 'PianoV2');
    });

    it('throws descriptive error on non-204 responses', async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response(
          JSON.stringify({ message: 'Resource not accessible by personal access token' }),
          { status: 403, statusText: 'Forbidden' }
        );
      };

      const dispatcher = new GitHubWorkflowDispatcher({
        owner: 'test-owner',
        repo: 'test-repo',
        token: 'ghp_bad_token',
        fetchFn: mockFetch,
      });

      await assert.rejects(
        async () => {
          await dispatcher.dispatch({
            jobId: 'fail-job',
            audioUrl: 'https://r2/audio',
            midiPutUrl: 'https://r2/midi',
            callbackUrl: 'https://api/cb',
            callbackToken: 'tok',
            model: 'Piano',
          });
        },
        /GitHub workflow dispatch failed \(403\)/
      );
    });
  });

  describe('CORS and General API Health', () => {
    it('sets CORS headers on all requests', async () => {
      const res = await app.request('/health');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get('access-control-allow-origin'), '*');
    });

    it('responds to root discovery endpoint', async () => {
      const res = await app.request('/');
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as { service: string; status: string };
      assert.strictEqual(data.service, 'omnizart-api');
      assert.strictEqual(data.status, 'healthy');
    });
  });
});
