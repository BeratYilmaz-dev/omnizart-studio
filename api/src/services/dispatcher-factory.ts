import type { AppBindings } from '../routes/jobs.ts';
import {
  type IGitHubDispatcher,
  GitHubWorkflowDispatcher,
  MockGitHubDispatcher,
} from './github-dispatcher.ts';
import { ModalDispatcher } from './modal-dispatcher.ts';

const defaultSharedMockDispatcher = new MockGitHubDispatcher();

/**
 * Resolves the appropriate job dispatcher based on runtime environment configuration.
 * Prioritizes Modal serverless GPU if MODAL_WEBHOOK_URL is set,
 * and gracefully falls back to GitHub Actions workflow dispatch.
 */
export function resolveDispatcher(
  env?: AppBindings,
  fetchFn?: typeof fetch
): IGitHubDispatcher {
  const modalWebhookUrl = env?.MODAL_WEBHOOK_URL?.trim();

  if (modalWebhookUrl) {
    return new ModalDispatcher(modalWebhookUrl, fetchFn);
  }

  const ghToken = env?.GITHUB_TOKEN || env?.GH_TOKEN;
  const owner = env?.GITHUB_OWNER;
  const repoName = env?.GITHUB_REPO;

  if (ghToken && owner && repoName) {
    return new GitHubWorkflowDispatcher({
      owner,
      repo: repoName,
      token: ghToken,
      fetchFn,
    });
  }

  return defaultSharedMockDispatcher;
}

