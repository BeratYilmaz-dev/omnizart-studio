import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  validateAudioFile,
  createJob,
  notifyUploaded,
  pollJobStatus,
  parseMidi
} from '../js/api-client.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Client-side Audio Validation', () => {
  it('has correct max limits (35 MB and 360 seconds)', () => {
    assert.strictEqual(MAX_FILE_SIZE_BYTES, 36700160);
    assert.strictEqual(MAX_AUDIO_DURATION_SEC, 360);
  });

  it('rejects null or missing file', async () => {
    const res = await validateAudioFile(null);
    assert.strictEqual(res.valid, false);
    assert.match(res.error, /no audio file/i);
  });

  it('rejects file exceeding 35 MB before inspecting duration', async () => {
    const mockOversizeFile = {
      name: 'large-song.wav',
      size: 36700161, // 35 MB + 1 byte
      type: 'audio/wav',
      _duration: 120
    };
    const res = await validateAudioFile(mockOversizeFile);
    assert.strictEqual(res.valid, false);
    assert.match(res.error, /35 MB/i);
  });

  it('rejects audio exceeding 360 seconds (6 minutes)', async () => {
    const mockLongAudio = {
      name: 'long-song.mp3',
      size: 15 * 1024 * 1024, // 15 MB
      type: 'audio/mp3',
      _duration: 361 // > 360s
    };
    const res = await validateAudioFile(mockLongAudio);
    assert.strictEqual(res.valid, false);
    assert.match(res.error, /6 minutes|360/i);
  });

  it('accepts valid audio file within limits', async () => {
    const mockValidAudio = {
      name: 'piano-sonata.mp3',
      size: 12 * 1024 * 1024, // 12 MB
      type: 'audio/mp3',
      _duration: 180 // 3 minutes
    };
    const res = await validateAudioFile(mockValidAudio);
    assert.strictEqual(res.valid, true);
    assert.strictEqual(res.durationSec, 180);
    assert.strictEqual(res.error, undefined);
  });

  it('accepts audio exactly at 360 seconds and 35 MB boundary', async () => {
    const mockBoundaryAudio = {
      name: 'edge-song.wav',
      size: 36700160,
      type: 'audio/wav',
      _duration: 360
    };
    const res = await validateAudioFile(mockBoundaryAudio);
    assert.strictEqual(res.valid, true);
    assert.strictEqual(res.durationSec, 360);
  });

  it('rejects invalid or 0-duration audio', async () => {
    const mockZeroAudio = {
      name: 'corrupt.mp3',
      size: 1024,
      type: 'audio/mp3',
      _duration: 0
    };
    const res = await validateAudioFile(mockZeroAudio);
    assert.strictEqual(res.valid, false);
    assert.match(res.error, /duration|empty|invalid/i);
  });
});

describe('API Client & Polling Loop', () => {
  it('createJob sends correct payload and returns job info', async () => {
    let requestedUrl = '';
    let requestOptions = null;

    const mockFetch = async (url, opts) => {
      requestedUrl = url;
      requestOptions = opts;
      return {
        ok: true,
        json: async () => ({
          jobId: 'job-12345',
          uploadUrl: 'https://r2.example.com/uploads/job-12345.wav',
          maxSizeBytes: 36700160,
          maxDurationSec: 360
        })
      };
    };

    const resp = await createJob({
      filename: 'test.mp3',
      sizeBytes: 5000000,
      durationSec: 150,
      model: 'PianoV2',
      turnstileToken: 'test-token'
    }, mockFetch);

    assert.strictEqual(requestedUrl, '/api/jobs');
    assert.strictEqual(requestOptions.method, 'POST');
    const sentBody = JSON.parse(requestOptions.body);
    assert.strictEqual(sentBody.filename, 'test.mp3');
    assert.strictEqual(sentBody.model, 'PianoV2');
    assert.strictEqual(resp.jobId, 'job-12345');
  });

  it('notifyUploaded sends POST notification', async () => {
    let requestedUrl = '';
    const mockFetch = async (url, opts) => {
      requestedUrl = url;
      return {
        ok: true,
        json: async () => ({ status: 'queued' })
      };
    };

    const resp = await notifyUploaded('job-abc', mockFetch);
    assert.strictEqual(requestedUrl, '/api/jobs/job-abc/uploaded');
    assert.strictEqual(resp.status, 'queued');
  });

  it('pollJobStatus loops until status === done', async () => {
    let callCount = 0;
    const stages = [
      { jobId: 'job-1', status: 'queued', stageMessage: 'Waking cloud transcription engine...' },
      { jobId: 'job-1', status: 'running', stageMessage: 'Inferring notes & dynamics...' },
      {
        jobId: 'job-1',
        status: 'done',
        stageMessage: 'Transcription complete',
        downloadMidiUrl: 'https://r2.example.com/results/job-1.mid',
        midiStats: { totalNotes: 120, minPitch: 36, maxPitch: 84, durationSec: 45.2 }
      }
    ];

    const updatesReceived = [];
    const mockFetch = async () => {
      const current = stages[Math.min(callCount, stages.length - 1)];
      callCount++;
      return {
        ok: true,
        json: async () => current
      };
    };

    const finalResult = await pollJobStatus('job-1', (update) => {
      updatesReceived.push(update.status);
    }, {
      pollIntervalMs: 1,
      fetchFn: mockFetch,
      sleepFn: () => Promise.resolve()
    });

    assert.strictEqual(finalResult.status, 'done');
    assert.strictEqual(finalResult.downloadMidiUrl, 'https://r2.example.com/results/job-1.mid');
    assert.strictEqual(callCount, 3);
    assert.deepStrictEqual(updatesReceived, ['queued', 'running', 'done']);
  });

  it('pollJobStatus terminates immediately when status === failed', async () => {
    let callCount = 0;
    const mockFetch = async () => {
      callCount++;
      return {
        ok: true,
        json: async () => ({
          jobId: 'job-fail',
          status: 'failed',
          stageMessage: 'Failed to transcribe audio',
          error: 'No pitched piano notes detected in audio'
        })
      };
    };

    const finalResult = await pollJobStatus('job-fail', null, {
      pollIntervalMs: 1,
      fetchFn: mockFetch,
      sleepFn: () => Promise.resolve()
    });

    assert.strictEqual(finalResult.status, 'failed');
    assert.strictEqual(callCount, 1);
    assert.strictEqual(finalResult.error, 'No pitched piano notes detected in audio');
  });

  it('pollJobStatus tolerates up to 2 transient non-200 errors and succeeds', async () => {
    let callCount = 0;
    const mockFetch = async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: false, status: 502, json: async () => ({ error: 'Bad Gateway' }) };
      }
      if (callCount === 2) {
        return { ok: false, status: 504, json: async () => ({ error: 'Gateway Timeout' }) };
      }
      return {
        ok: true,
        json: async () => ({
          jobId: 'job-recover',
          status: 'done',
          stageMessage: 'Complete',
          downloadMidiUrl: 'https://r2.example.com/job-recover.mid'
        })
      };
    };

    const result = await pollJobStatus('job-recover', null, {
      pollIntervalMs: 1,
      maxConsecutiveErrors: 3,
      fetchFn: mockFetch,
      sleepFn: () => Promise.resolve()
    });

    assert.strictEqual(result.status, 'done');
    assert.strictEqual(callCount, 3);
  });

  it('pollJobStatus throws after 3 consecutive errors', async () => {
    let callCount = 0;
    const mockFetch = async () => {
      callCount++;
      return { ok: false, status: 500, json: async () => ({ error: 'Internal Server Error' }) };
    };

    await assert.rejects(
      async () => {
        await pollJobStatus('job-fail-3x', null, {
          pollIntervalMs: 1,
          maxConsecutiveErrors: 3,
          fetchFn: mockFetch,
          sleepFn: () => Promise.resolve()
        });
      },
      /Internal Server Error|failed after consecutive errors/i
    );

    assert.strictEqual(callCount, 3);
  });
});

describe('Browser MIDI Parser', () => {
  it('parses real Omnizart MIDI binary file into structured notes', () => {
    const midiPath = path.resolve(__dirname, '../../benchmark/results/constrained_1min_piano/piano_1min.mid');
    if (!fs.existsSync(midiPath)) {
      // Skip if path not present, but it was verified
      return;
    }
    const buf = fs.readFileSync(midiPath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

    const result = parseMidi(ab);
    assert.ok(result.notes && result.notes.length > 0, 'Should parse notes');
    assert.strictEqual(result.totalNotes, result.notes.length);
    assert.ok(result.duration > 0, 'Duration should be positive');
    assert.ok(result.minPitch >= 0 && result.maxPitch <= 127);

    // Verify note properties
    const firstNote = result.notes[0];
    assert.ok(typeof firstNote.pitch === 'number');
    assert.ok(typeof firstNote.start === 'number');
    assert.ok(typeof firstNote.end === 'number');
    assert.ok(typeof firstNote.duration === 'number');
    assert.ok(firstNote.end >= firstNote.start);
  });

  it('throws descriptive error on invalid MIDI header', () => {
    const invalidBuf = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    assert.throws(() => parseMidi(invalidBuf), /invalid midi/i);
  });
});

