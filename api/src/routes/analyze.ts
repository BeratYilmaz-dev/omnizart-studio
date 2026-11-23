import { Hono } from 'hono';
import { validateAnalysisRequest } from '@omnizart/contract/validation';
import type { AnalysisRequest } from '@omnizart/contract/types';
import { getClientIp, type AppContext } from './jobs.ts';
import { runAnalysis } from '../services/ai-analyst.ts';

export const analyzeRouter = new Hono<AppContext>();

const ANALYZE_MAX_REQUESTS_PER_HOUR = 30;

/**
 * POST /api/analyze — AI Music Theory Analysis & Interactive Q&A
 */
analyzeRouter.post('/', async (c) => {
  const rateLimiter = c.get('rateLimiter');
  const rateLimitDisabled = c.env?.DISABLE_RATE_LIMIT === 'true';
  const rateKey = `analyze:${getClientIp(c.req.raw)}`;

  if (
    !rateLimitDisabled &&
    rateLimiter &&
    !(await rateLimiter.isAllowed(rateKey, ANALYZE_MAX_REQUESTS_PER_HOUR))
  ) {
    return c.json(
      { success: false, error: 'Rate limit exceeded: maximum 30 AI analysis requests per IP per hour' },
      429
    );
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'Malformed JSON payload' }, 400);
  }

  const validation = validateAnalysisRequest(body);
  if (!validation.valid) {
    return c.json({ success: false, error: validation.error }, 400);
  }

  const req = body as AnalysisRequest;

  try {
    const result = await runAnalysis({
      req,
      env: c.env,
    });
    if (!rateLimitDisabled && rateLimiter) {
      await rateLimiter.record(rateKey);
    }
    return c.json(result, 200);
  } catch (err: any) {
    return c.json({
      success: false,
      error: `Analysis execution failed: ${err?.message || String(err)}`,
    }, 500);
  }
});

/**
 * GET /api/analyze/status — Query active LLM backend capability
 */
analyzeRouter.get('/status', (c) => {
  const hasGroq = Boolean(c.env?.GROQ_API_KEY?.trim());
  const hasWorkersAI = Boolean(c.env?.AI);

  const provider = hasGroq
    ? 'groq'
    : hasWorkersAI
    ? 'workers-ai'
    : 'fallback';

  return c.json({
    status: 'ready',
    provider,
    supportedLanguages: ['en', 'tr'],
  });
});

