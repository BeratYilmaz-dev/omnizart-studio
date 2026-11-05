import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDispatcher } from '../src/services/dispatcher-factory.ts';
import { ModalDispatcher } from '../src/services/modal-dispatcher.ts';
import { GitHubWorkflowDispatcher, MockGitHubDispatcher } from '../src/services/github-dispatcher.ts';

describe('Dispatcher Factory', () => {
  it('returns ModalDispatcher when MODAL_WEBHOOK_URL is provided', () => {
    const env = {
      MODAL_WEBHOOK_URL: 'https://modal.example.com/transcribe',
    };
    const dispatcher = resolveDispatcher(env as any);
    assert.ok(dispatcher instanceof ModalDispatcher);
  });

  it('falls back to GitHubWorkflowDispatcher when MODAL_WEBHOOK_URL is not set but GitHub credentials exist', () => {
    const env = {
      GITHUB_TOKEN: 'gh_test_token_123',
      GITHUB_OWNER: 'test-owner',
      GITHUB_REPO: 'test-repo',
    };
    const dispatcher = resolveDispatcher(env as any);
    assert.ok(dispatcher instanceof GitHubWorkflowDispatcher);
  });

  it('falls back to MockGitHubDispatcher when neither Modal nor GitHub credentials are provided', () => {
    const env = {};
    const dispatcher = resolveDispatcher(env as any);
    assert.ok(dispatcher instanceof MockGitHubDispatcher);
  });

  it('ignores empty string or whitespace MODAL_WEBHOOK_URL and falls back', () => {
    const env = {
      MODAL_WEBHOOK_URL: '   ',
      GITHUB_TOKEN: 'gh_token',
      GITHUB_OWNER: 'owner',
      GITHUB_REPO: 'repo',
    };
    const dispatcher = resolveDispatcher(env as any);
    assert.ok(dispatcher instanceof GitHubWorkflowDispatcher);
  });
});

