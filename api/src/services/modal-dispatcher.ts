import type { DispatchWorkflowParams, IGitHubDispatcher } from './github-dispatcher.ts';

export interface ModalDispatcherConfig {
  webhookUrl: string;
  fetchFn?: typeof fetch;
}

export class ModalDispatcher implements IGitHubDispatcher {
  private webhookUrl: string;
  private fetchFn: typeof fetch;

  constructor(config: ModalDispatcherConfig | string, fetchFn?: typeof fetch) {
    if (typeof config === 'string') {
      this.webhookUrl = config;
      const rawFetch = fetchFn || fetch;
      this.fetchFn = (...args: Parameters<typeof fetch>) => rawFetch(...args);
    } else {
      this.webhookUrl = config.webhookUrl;
      const rawFetch = config.fetchFn || fetchFn || fetch;
      this.fetchFn = (...args: Parameters<typeof fetch>) => rawFetch(...args);
    }

    if (!this.webhookUrl || typeof this.webhookUrl !== 'string' || !this.webhookUrl.trim()) {
      throw new Error('ModalDispatcher requires a valid webhookUrl');
    }
  }

  async dispatch(params: DispatchWorkflowParams): Promise<void> {
    const payload = {
      job_id: params.jobId,
      audio_url: params.audioUrl,
      midi_put_url: params.midiPutUrl,
      zip_put_url: params.zipPutUrl || '',
      callback_url: params.callbackUrl,
      callback_token: params.callbackToken,
      model: params.model,
      stem_put_urls: params.stemPutUrls,
      stemPutUrls: params.stemPutUrls,
      pdf_put_url: params.pdfPutUrl || '',
      pdfPutUrl: params.pdfPutUrl || '',
      musicxml_put_url: params.musicxmlPutUrl || '',
      musicxmlPutUrl: params.musicxmlPutUrl || '',
      format: params.format || 'all',
      preferred_instrument: params.preferredInstrument || 'piano',
      preferredInstrument: params.preferredInstrument || 'piano',
    };

    const res = await this.fetchFn(this.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.callbackToken}`,
        'User-Agent': 'omnizart-api',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw new Error(
        `Modal dispatch failed with status ${res.status} (${res.statusText}): ${errorText}`
      );
    }
  }
}

