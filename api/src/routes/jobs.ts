import { Hono } from 'hono';
import {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
} from '@omnizart/contract/types';
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobRecord,
  JobStatusResponse,
  StemAudioUrls,
} from '@omnizart/contract/types';
import { validateCreateJobRequest } from '@omnizart/contract/validation';
import type { IJobRepository } from '../db/job-repository.ts';
import type { IR2Service } from '../storage/r2-service.ts';
import type { IGitHubDispatcher } from '../services/github-dispatcher.ts';
import type { ITurnstileVerifier } from '../services/turnstile-verifier.ts';
import type { IRateLimiter } from '../services/rate-limiter.ts';

export interface AppBindings {
  DB?: any;
  BUCKET?: any;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  R2_ENDPOINT?: string;
  GITHUB_TOKEN?: string;
  GH_TOKEN?: string;
  GITHUB_OWNER?: string;
  GITHUB_REPO?: string;
  CF_CALLBACK_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  API_BASE_URL?: string;
  DISABLE_RATE_LIMIT?: string;
  MODAL_WEBHOOK_URL?: string;
  AI?: any;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
}

export interface AppVariables {
  jobRepo: IJobRepository;
  r2Service: IR2Service;
  dispatcher: IGitHubDispatcher;
  turnstileVerifier: ITurnstileVerifier;
  rateLimiter: IRateLimiter;
}

export type AppContext = {
  Bindings: AppBindings;
  Variables: AppVariables;
};

export const jobsRouter = new Hono<AppContext>();

function getClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp;
  const xForwardedFor = req.headers.get('x-forwarded-for');
  if (xForwardedFor) {
    return xForwardedFor.split(',')[0].trim();
  }
  return '127.0.0.1';
}

function getAudioContentType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'm4a':
      return 'audio/mp4';
    case 'mid':
    case 'midi':
      return 'audio/midi';
    default:
      return 'application/octet-stream';
  }
}

/**
 * POST /api/jobs: Create a new transcription job
 * Enforces rate limits, queue capacity (max 5 queued, max 2 runners),
 * audio duration (max 360s), file size (max 35MB), and Turnstile bot verification.
 */
jobsRouter.post('/', async (c) => {
  const jobRepo = c.get('jobRepo');
  const r2Service = c.get('r2Service');
  const turnstileVerifier = c.get('turnstileVerifier');
  const rateLimiter = c.get('rateLimiter');

  const clientIp = getClientIp(c.req.raw);

  // 1. Rate limiting check (5 per IP per hour)
  const rateLimitDisabled = c.env?.DISABLE_RATE_LIMIT === 'true';
  if (!rateLimitDisabled && rateLimiter && !rateLimiter.isAllowed(clientIp)) {
    return c.json(
      { error: 'Rate limit exceeded: maximum 5 jobs per IP per hour' },
      429
    );
  }

  // 2. Queue capacity & concurrency check
  // Max 2 active runners; if >= 2 active, up to 5 jobs can queue.
  // If queued count >= 5, return HTTP 429 ("Queue is full").
  const queuedCount = jobRepo.countQueuedJobs
    ? await jobRepo.countQueuedJobs()
    : await jobRepo.countActiveJobs();

  if (queuedCount >= 5) {
    return c.json({ error: 'Queue is full' }, 429);
  }

  // 3. Body parse and validation
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const validation = validateCreateJobRequest(body);
  if (!validation.valid) {
    return c.json({ error: validation.error }, 400);
  }

  const req = body as CreateJobRequest;

  // 4. Bot verification (Turnstile)
  const turnstileResult = await turnstileVerifier.verify(
    req.turnstileToken,
    clientIp
  );
  if (!turnstileResult.success) {
    return c.json(
      { error: turnstileResult.error || 'Turnstile verification failed' },
      403
    );
  }

  // 5. Generate job and presigned upload URL
  const jobId = crypto.randomUUID();
  const storageKey = `raw/${jobId}.audio`;
  const contentType = getAudioContentType(req.filename);

  const uploadUrl = await r2Service.createPresignedUploadUrl(
    storageKey,
    contentType
  );

  const now = Date.now();
  const jobRecord: JobRecord = {
    id: jobId,
    status: 'created',
    model: req.model,
    audioFilename: req.filename,
    durationSec: req.durationSec,
    sizeBytes: req.sizeBytes,
    preferredInstrument: req.preferredInstrument || 'piano',
    hasAudioStems: false,
    createdAt: now,
    updatedAt: now,
  };

  await jobRepo.create(jobRecord);

  // Record rate limit hit
  if (!rateLimitDisabled && rateLimiter) {
    rateLimiter.record(clientIp);
  }

  const response: CreateJobResponse = {
    jobId,
    uploadUrl,
    maxSizeBytes: MAX_FILE_SIZE_BYTES,
    maxDurationSec: MAX_AUDIO_DURATION_SEC,
  };

  return c.json(response, 201);
});

/**
 * POST /api/jobs/:id/uploaded: Client signals upload completion to R2.
 * Transitions status from 'created' to 'queued' and dispatches GitHub Actions runner.
 */
jobsRouter.post('/:id/uploaded', async (c) => {
  const id = c.req.param('id');
  const jobRepo = c.get('jobRepo');
  const r2Service = c.get('r2Service');
  const dispatcher = c.get('dispatcher');

  const job = await jobRepo.findById(id);
  if (!job) {
    return c.json({ error: 'Job not found' }, 404);
  }

  if (job.status !== 'created') {
    return c.json(
      { error: `Job status is "${job.status}", expected "created"` },
      400
    );
  }

  // Mark job as queued
  await jobRepo.updateStatus(id, 'queued');

  // Generate input audio presigned GET URL and output MIDI presigned PUT URL
  const audioKey = `raw/${id}.audio`;
  const midiKey = `midi/${id}.mid`;

  const audioUrl = await r2Service.createPresignedDownloadUrl(audioKey);
  const midiPutUrl = await r2Service.createPresignedUploadUrl(
    midiKey,
    'audio/midi'
  );

  let zipPutUrl: string | undefined = undefined;
  if (job.model === 'MultiTrack') {
    zipPutUrl = await r2Service.createPresignedUploadUrl(
      `stems/${id}.zip`,
      'application/zip'
    );
  }

  // Generate presigned stem audio PUT URLs
  const stemPutUrls: Record<string, string> = {};
  if (job.model === 'MultiTrack') {
    const [keysPut, vocalsPut, drumsPut] = await Promise.all([
      r2Service.createPresignedUploadUrl(`audio/${id}_keys.mp3`, 'audio/mpeg'),
      r2Service.createPresignedUploadUrl(`audio/${id}_vocals.mp3`, 'audio/mpeg'),
      r2Service.createPresignedUploadUrl(`audio/${id}_drums.mp3`, 'audio/mpeg'),
    ]);
    stemPutUrls.keys = keysPut;
    stemPutUrls.vocals = vocalsPut;
    stemPutUrls.drums = drumsPut;
  } else if (job.model === 'Drum') {
    stemPutUrls.drums = await r2Service.createPresignedUploadUrl(`audio/${id}_drums.mp3`, 'audio/mpeg');
  } else if (job.model === 'Vocal') {
    stemPutUrls.vocals = await r2Service.createPresignedUploadUrl(`audio/${id}_vocals.mp3`, 'audio/mpeg');
  } else {
    // Piano, PianoV2
    stemPutUrls.keys = await r2Service.createPresignedUploadUrl(`audio/${id}_keys.mp3`, 'audio/mpeg');
  }

  // Compute callback URL
  const reqUrl = new URL(c.req.url);
  const apiBaseUrl = c.env?.API_BASE_URL || `${reqUrl.protocol}//${reqUrl.host}`;
  const callbackUrl = `${apiBaseUrl}/api/internal/jobs/${id}/callback`;
  const callbackToken = c.env?.CF_CALLBACK_SECRET || 'dev-callback-secret';

  try {
    await dispatcher.dispatch({
      jobId: id,
      audioUrl,
      midiPutUrl,
      ...(zipPutUrl ? { zipPutUrl } : {}),
      stemPutUrls,
      preferredInstrument: job.preferredInstrument || 'piano',
      callbackUrl,
      callbackToken,
      model: job.model,
    });
  } catch (err: any) {
    await jobRepo.updateStatus(id, 'failed', {
      error: `Failed to dispatch runner: ${err.message}`,
    });
    return c.json(
      { error: `Failed to trigger transcription workflow: ${err.message}` },
      500
    );
  }

  return c.json({ status: 'queued' }, 200);
});

/**
 * GET /api/jobs/:id: Retrieve current job status, queue position,
 * stage message, and download URL when completed.
 */
jobsRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const jobRepo = c.get('jobRepo');
  const r2Service = c.get('r2Service');

  const job = await jobRepo.findById(id);
  if (!job) {
    return c.json({ error: 'Job not found' }, 404);
  }

  if (job.status === 'done') {
    const downloadMidiUrl = await r2Service.createPresignedDownloadUrl(
      `midi/${id}.mid`
    );
    let downloadZipUrl: string | undefined = undefined;
    if (job.model === 'MultiTrack' || job.trackMode === 'multitrack') {
      downloadZipUrl = await r2Service.createPresignedDownloadUrl(
        `stems/${id}.zip`
      );
    }
    const trackMode = job.trackMode || (job.model === 'MultiTrack' ? 'multitrack' : 'single');

    let stemAudioUrls: StemAudioUrls | undefined = undefined;
    if (job.hasAudioStems) {
      if (job.model === 'MultiTrack' || job.trackMode === 'multitrack') {
        const [keysUrl, vocalsUrl, drumsUrl] = await Promise.all([
          r2Service.createPresignedDownloadUrl(`audio/${id}_keys.mp3`),
          r2Service.createPresignedDownloadUrl(`audio/${id}_vocals.mp3`),
          r2Service.createPresignedDownloadUrl(`audio/${id}_drums.mp3`),
        ]);
        stemAudioUrls = {
          keys: keysUrl,
          vocals: vocalsUrl,
          drums: drumsUrl,
        };
      } else if (job.model === 'Drum') {
        stemAudioUrls = {
          drums: await r2Service.createPresignedDownloadUrl(`audio/${id}_drums.mp3`),
        };
      } else if (job.model === 'Vocal') {
        stemAudioUrls = {
          vocals: await r2Service.createPresignedDownloadUrl(`audio/${id}_vocals.mp3`),
        };
      } else {
        stemAudioUrls = {
          keys: await r2Service.createPresignedDownloadUrl(`audio/${id}_keys.mp3`),
        };
      }
    }

    const res: JobStatusResponse = {
      jobId: job.id,
      status: 'done',
      stageMessage: 'Transcription complete',
      downloadMidiUrl,
      ...(downloadZipUrl ? { downloadZipUrl } : {}),
      ...(stemAudioUrls ? { stemAudioUrls } : {}),
      hasAudioStems: Boolean(job.hasAudioStems),
      preferredInstrument: job.preferredInstrument,
      midiStats: job.midiStats,
      ...(job.multiTrackStats ? { multiTrackStats: job.multiTrackStats } : {}),
      trackMode,
    };
    return c.json(res, 200);
  }

  if (job.status === 'queued') {
    const queuePos = await jobRepo.getQueuePosition(id);
    const queuePosition = queuePos + 1; // 1-indexed position in line
    const estimatedWaitSec = queuePosition * 30;
    const res: JobStatusResponse = {
      jobId: job.id,
      status: 'queued',
      stageMessage: `Queued at position ${queuePosition}. Estimated wait: ${estimatedWaitSec}s`,
      queuePosition,
      estimatedWaitSec,
    };
    return c.json(res, 200);
  }

  if (job.status === 'running') {
    const res: JobStatusResponse = {
      jobId: job.id,
      status: 'running',
      stageMessage: job.stageMessage || 'Transcribing audio with Omnizart...',
      ...(job.progressPercent !== undefined ? { progressPercent: job.progressPercent } : {}),
    };
    return c.json(res, 200);
  }

  if (job.status === 'failed') {
    const res: JobStatusResponse = {
      jobId: job.id,
      status: 'failed',
      stageMessage: job.error ? `Failed: ${job.error}` : 'Transcription failed',
      error: job.error,
    };
    return c.json(res, 200);
  }

  if (job.status === 'created') {
    const res: JobStatusResponse = {
      jobId: job.id,
      status: 'created',
      stageMessage: 'Waiting for audio upload',
    };
    return c.json(res, 200);
  }

  if (job.status === 'uploaded') {
    const res: JobStatusResponse = {
      jobId: job.id,
      status: 'uploaded',
      stageMessage: 'Audio uploaded, queuing transcription',
    };
    return c.json(res, 200);
  }

  const res: JobStatusResponse = {
    jobId: job.id,
    status: job.status,
    stageMessage: `Job status is ${job.status}`,
  };
  return c.json(res, 200);
});
