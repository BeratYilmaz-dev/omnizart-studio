import { Hono } from 'hono';
import type { CallbackPayload } from '@omnizart/contract/types';
import { validateCallbackPayload } from '@omnizart/contract/validation';
import type { AppContext } from './jobs.ts';

export const callbackRouter = new Hono<AppContext>();

/**
 * POST /api/internal/jobs/:id/callback
 * Webhook endpoint for the GitHub Actions runner.
 * Authenticated via Authorization: Bearer <CF_CALLBACK_SECRET>.
 * Updates job status to 'running', 'done', or 'failed'.
 */
callbackRouter.post('/:id/callback', async (c) => {
  const id = c.req.param('id');
  const jobRepo = c.get('jobRepo');

  // 1. Authenticate runner callback via Bearer token
  const authHeader = c.req.header('Authorization');
  const expectedSecret = c.env?.CF_CALLBACK_SECRET || 'dev-callback-secret';
  const expectedBearer = `Bearer ${expectedSecret}`;

  if (!authHeader || authHeader !== expectedBearer) {
    return c.json(
      { error: 'Unauthorized: Invalid or missing authorization token' },
      401
    );
  }

  // 2. Parse body
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON callback payload' }, 400);
  }

  // 3. Contract validation
  const validation = validateCallbackPayload(body);
  if (!validation.valid) {
    return c.json({ error: validation.error }, 400);
  }

  const payload = body as CallbackPayload;

  // 4. Verify job exists
  const job = await jobRepo.findById(id);
  if (!job) {
    return c.json({ error: 'Job not found' }, 404);
  }

  // 5. Update job state according to runner report
  if (payload.status === 'running') {
    await jobRepo.updateStatus(id, 'running', {
      stageMessage: payload.stageMessage,
      progressPercent: payload.progressPercent,
    });
  } else if (payload.status === 'done') {
    await jobRepo.updateStatus(id, 'done', {
      midiStats: payload.midiStats,
      multiTrackStats: payload.multiTrackStats,
      trackMode: payload.trackMode,
      hasAudioStems: payload.hasAudioStems,
      stageMessage: payload.stageMessage || 'Transcription complete',
      progressPercent: 100,
    });
  } else if (payload.status === 'failed') {
    await jobRepo.updateStatus(id, 'failed', {
      error: payload.error || 'Runner reported job failure',
    });
  }

  return c.json({ success: true, status: payload.status }, 200);
});
