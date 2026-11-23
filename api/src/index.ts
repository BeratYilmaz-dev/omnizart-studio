import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  type IJobRepository,
  InMemoryJobRepository,
  D1JobRepository,
} from './db/job-repository.ts';
import {
  type IR2Service,
  MockR2Service,
  R2Service,
} from './storage/r2-service.ts';
import {
  type IGitHubDispatcher,
  MockGitHubDispatcher,
  GitHubWorkflowDispatcher,
} from './services/github-dispatcher.ts';
import {
  type ITurnstileVerifier,
  TurnstileVerifier,
  MockTurnstileVerifier,
} from './services/turnstile-verifier.ts';
import {
  type IRateLimiter,
  MemoryRateLimiter,
  D1RateLimiter,
  NoopRateLimiter,
} from './services/rate-limiter.ts';
import { resolveDispatcher } from './services/dispatcher-factory.ts';
import {
  jobsRouter,
  type AppContext,
  type AppBindings,
  type AppVariables,
} from './routes/jobs.ts';
import { callbackRouter } from './routes/callback.ts';
import { analyzeRouter } from './routes/analyze.ts';

export * from './db/job-repository.ts';
export * from './storage/r2-service.ts';
export * from './services/github-dispatcher.ts';
export * from './services/modal-dispatcher.ts';
export * from './services/dispatcher-factory.ts';
export * from './services/turnstile-verifier.ts';
export * from './services/rate-limiter.ts';
export * from './services/ai-analyst.ts';
export * from './routes/jobs.ts';
export * from './routes/callback.ts';
export * from './routes/analyze.ts';
export {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MODELS,
  ALLOWED_JOB_STATUSES,
} from '@omnizart/contract/types';

export interface AppDependencies {
  jobRepo?: IJobRepository;
  r2Service?: IR2Service;
  dispatcher?: IGitHubDispatcher;
  turnstileVerifier?: ITurnstileVerifier;
  rateLimiter?: IRateLimiter;
}

const defaultSharedInMemoryRepo = new InMemoryJobRepository();
const defaultSharedMockR2 = new MockR2Service();
const defaultSharedMockDispatcher = new MockGitHubDispatcher();
const defaultSharedRateLimiter = new MemoryRateLimiter();

/**
 * Creates and configures the Hono application instance.
 * Accepts optional dependency injections for unit/integration testing.
 */
export function createApp(deps?: AppDependencies): Hono<AppContext> {
  const app = new Hono<AppContext>();

  // Enable CORS for all incoming client origins
  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
      exposeHeaders: ['Content-Length'],
      maxAge: 86400,
    })
  );

  // Dependency injection middleware
  app.use('*', async (c, next) => {
    // 1. Job Repository
    let repo = deps?.jobRepo;
    if (!repo) {
      if (c.env?.DB) {
        repo = new D1JobRepository(c.env.DB);
      } else {
        repo = defaultSharedInMemoryRepo;
      }
    }
    c.set('jobRepo', repo);

    // 2. R2 Storage Service
    let r2 = deps?.r2Service;
    if (!r2) {
      if (
        c.env?.R2_ACCOUNT_ID &&
        c.env?.R2_ACCESS_KEY_ID &&
        c.env?.R2_SECRET_ACCESS_KEY &&
        c.env?.R2_BUCKET_NAME
      ) {
        r2 = new R2Service({
          accountId: c.env.R2_ACCOUNT_ID,
          accessKeyId: c.env.R2_ACCESS_KEY_ID,
          secretAccessKey: c.env.R2_SECRET_ACCESS_KEY,
          bucketName: c.env.R2_BUCKET_NAME,
          endpoint: c.env.R2_ENDPOINT,
        });
      } else {
        r2 = defaultSharedMockR2;
      }
    }
    c.set('r2Service', r2);

    // 3. Transcription Dispatcher (Modal GPU with fallback to GitHub Actions)
    let disp = deps?.dispatcher;
    if (!disp) {
      disp = resolveDispatcher(c.env);
    }
    c.set('dispatcher', disp);

    // 4. Cloudflare Turnstile Verifier
    let turnstile = deps?.turnstileVerifier;
    if (!turnstile) {
      turnstile = new TurnstileVerifier(c.env?.TURNSTILE_SECRET_KEY);
    }
    c.set('turnstileVerifier', turnstile);

    // 5. IP Rate Limiter (persistent D1-backed in production, in-memory fallback for local/tests)
    let limiter = deps?.rateLimiter;
    if (!limiter) {
      if (c.env?.DB) {
        limiter = new D1RateLimiter(c.env.DB, 5, 3600 * 1000);
      } else {
        limiter = defaultSharedRateLimiter;
      }
    }
    c.set('rateLimiter', limiter);

    await next();
  });

  // Health and discovery endpoints
  app.get('/', (c) =>
    c.json({
      service: 'omnizart-api',
      version: '1.0.0',
      status: 'healthy',
    })
  );

  app.get('/health', (c) => c.json({ status: 'ok' }));

  app.get('/api/config', (c) =>
    c.json({
      turnstileSiteKey: c.env?.TURNSTILE_SITE_KEY || null,
    })
  );

  // Mount API routes
  app.route('/api/jobs', jobsRouter);
  app.route('/api/internal/jobs', callbackRouter);
  app.route('/api/analyze', analyzeRouter);

  // Fallback aliases without /api prefix
  app.route('/jobs', jobsRouter);
  app.route('/internal/jobs', callbackRouter);
  app.route('/analyze', analyzeRouter);

  return app;
}

export const app = createApp();
export default app;
