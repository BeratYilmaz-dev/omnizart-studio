import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ModalDispatcher } from '../src/services/modal-dispatcher.ts';

describe('ModalDispatcher', () => {
  it('sends POST request to configured modal webhook with job payload', async () => {
    let calledUrl = '';
    let calledBody: any = null;
    let calledHeaders: any = null;

    const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
      calledUrl = url.toString();
      calledHeaders = init?.headers;
      calledBody = JSON.parse(init?.body as string);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };

    const dispatcher = new ModalDispatcher('https://modal.example.com/transcribe', fetchMock);
    await dispatcher.dispatch({
      jobId: 'job-123',
      audioUrl: 'https://r2.example.com/in.wav',
      midiPutUrl: 'https://r2.example.com/out.mid',
      zipPutUrl: 'https://r2.example.com/stems.zip',
      callbackUrl: 'https://api.example.com/cb',
      callbackToken: 'token-abc',
      model: 'Piano',
    });

    assert.equal(calledUrl, 'https://modal.example.com/transcribe');
    assert.equal((calledHeaders as any)?.Authorization, 'Bearer token-abc');
    assert.equal(calledBody.job_id, 'job-123');
    assert.equal(calledBody.audio_url, 'https://r2.example.com/in.wav');
    assert.equal(calledBody.midi_put_url, 'https://r2.example.com/out.mid');
    assert.equal(calledBody.zip_put_url, 'https://r2.example.com/stems.zip');
    assert.equal(calledBody.callback_url, 'https://api.example.com/cb');
    assert.equal(calledBody.callback_token, 'token-abc');
    assert.equal(calledBody.model, 'Piano');
  });

  it('throws descriptive error on non-200 responses from modal webhook', async () => {
    const fetchMock = async () => {
      return new Response(JSON.stringify({ error: 'GPU capacity exceeded' }), {
        status: 503,
        statusText: 'Service Unavailable',
      });
    };

    const dispatcher = new ModalDispatcher('https://modal.example.com/transcribe', fetchMock);

    await assert.rejects(
      async () => {
        await dispatcher.dispatch({
          jobId: 'job-err',
          audioUrl: 'https://r2.example.com/in.wav',
          midiPutUrl: 'https://r2.example.com/out.mid',
          callbackUrl: 'https://api.example.com/cb',
          callbackToken: 'token-abc',
          model: 'MultiTrack',
        });
      },
      /Modal dispatch failed with status 503/
    );
  });

  it('throws when initialized without a valid webhook URL', () => {
    assert.throws(() => {
      new ModalDispatcher('');
    }, /ModalDispatcher requires a valid webhookUrl/);
  });
});

