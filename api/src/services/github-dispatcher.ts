import type { TranscriptionModel } from '@omnizart/contract/types';

export interface DispatchWorkflowParams {
  jobId: string;
  audioUrl: string;
  midiPutUrl: string;
  callbackUrl: string;
  callbackToken: string;
  model: TranscriptionModel;
  zipPutUrl?: string;
  stemPutUrls?: Record<string, string>;
  pdfPutUrl?: string;
  musicxmlPutUrl?: string;
  format?: string;
  preferredInstrument?: string;
}

export interface IGitHubDispatcher {
  dispatch(params: DispatchWorkflowParams): Promise<void>;
}

export interface GitHubDispatcherConfig {
  owner: string;
  repo: string;
  token?: string;
  workflowFileName?: string;
  ref?: string;
  fetchFn?: typeof fetch;
}

export class GitHubWorkflowDispatcher implements IGitHubDispatcher {
  private owner: string;
  private repo: string;
  private token: string;
  private workflowFileName: string;
  private ref: string;
  private fetchFn: typeof fetch;

  constructor(config: GitHubDispatcherConfig) {
    this.owner = config.owner;
    this.repo = config.repo;
    const token =
      config.token ||
      (typeof process !== 'undefined'
        ? process.env?.GITHUB_TOKEN || process.env?.GH_TOKEN
        : undefined);

    if (!token) {
      throw new Error(
        'GitHubWorkflowDispatcher requires a GitHub access token (GITHUB_TOKEN or GH_TOKEN)'
      );
    }
    this.token = token;
    this.workflowFileName = config.workflowFileName || 'transcribe.yml';
    this.ref = config.ref || 'main';
    const rawFetch = config.fetchFn || fetch;
    this.fetchFn = (...args: Parameters<typeof fetch>) => rawFetch(...args);
  }

  async dispatch(params: DispatchWorkflowParams): Promise<void> {
    const url = `https://api.github.com/repos/${this.owner}/${this.repo}/actions/workflows/${this.workflowFileName}/dispatches`;

    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'omnizart-api',
      },
      body: JSON.stringify({
        ref: this.ref,
        inputs: {
          job_id: params.jobId,
          audio_url: params.audioUrl,
          midi_put_url: params.midiPutUrl,
          callback_url: params.callbackUrl,
          callback_token: params.callbackToken,
          model: params.model,
          zip_put_url: params.zipPutUrl || '',
        },
      }),
    });

    if (res.status !== 204 && res.status !== 200) {
      const errorText = await res.text().catch(() => '');
      throw new Error(
        `GitHub workflow dispatch failed (${res.status}): ${errorText || res.statusText}`
      );
    }
  }
}

export class MockGitHubDispatcher implements IGitHubDispatcher {
  public dispatches: DispatchWorkflowParams[] = [];
  public shouldFail: boolean = false;
  public failMessage: string = 'Simulated GitHub workflow dispatch error';

  async dispatch(params: DispatchWorkflowParams): Promise<void> {
    if (this.shouldFail) {
      throw new Error(this.failMessage);
    }
    this.dispatches.push({ ...params });
  }

  getDispatches(): DispatchWorkflowParams[] {
    return [...this.dispatches];
  }

  clear(): void {
    this.dispatches = [];
  }
}
