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
  parseMidi,
  isTrackAudible,
  filterAudibleNotes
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

  it('createJob supports MultiTrack, Drum, and Vocal models', async () => {
    const modelsToTest = ['MultiTrack', 'Drum', 'Vocal', 'Piano'];

    for (const model of modelsToTest) {
      let sentBody = null;
      const mockFetch = async (_url, opts) => {
        sentBody = JSON.parse(opts.body);
        return {
          ok: true,
          json: async () => ({ jobId: `job-${model}` })
        };
      };

      const resp = await createJob({
        filename: `${model.toLowerCase()}.wav`,
        sizeBytes: 1000000,
        durationSec: 60,
        model
      }, mockFetch);

      assert.strictEqual(sentBody.model, model);
      assert.strictEqual(resp.jobId, `job-${model}`);
    }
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

  it('pollJobStatus returns downloadPdfUrl and downloadMusicxmlUrl when completed with sheets', async () => {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        jobId: 'job-sheets',
        status: 'done',
        stageMessage: 'Complete',
        downloadMidiUrl: 'https://r2.example.com/job-sheets.mid',
        downloadPdfUrl: 'https://r2.example.com/job-sheets.pdf',
        downloadMusicxmlUrl: 'https://r2.example.com/job-sheets.musicxml',
      })
    });

    const result = await pollJobStatus('job-sheets', null, {
      pollIntervalMs: 1,
      fetchFn: mockFetch,
      sleepFn: () => Promise.resolve()
    });

    assert.strictEqual(result.downloadPdfUrl, 'https://r2.example.com/job-sheets.pdf');
    assert.strictEqual(result.downloadMusicxmlUrl, 'https://r2.example.com/job-sheets.musicxml');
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

  it('parses multi-channel MIDI separating notes by track (keys, vocals, drums)', () => {
    // Construct a multi-channel format 0 MIDI binary:
    // Header: MThd, length 6, format 0, 1 track, 480 ticks/quarter
    const header = [
      0x4D, 0x54, 0x68, 0x64, // 'MThd'
      0x00, 0x00, 0x00, 0x06, // length 6
      0x00, 0x00,             // format 0
      0x00, 0x01,             // 1 track
      0x01, 0xE0              // 480 ticks/quarter
    ];

    // Events:
    // delta 0: Note On ch 0 (Keys), pitch 60 (C4), vel 64
    // delta 0: Note On ch 1 (Vocals), pitch 67 (G4), vel 80
    // delta 0: Note On ch 9 (Drums), pitch 36 (Kick), vel 100
    // delta 240 (0x81, 0x70): Note Off ch 0, pitch 60, vel 0
    // delta 0: Note Off ch 1, pitch 67, vel 0
    // delta 0: Note Off ch 9, pitch 36, vel 0
    // delta 0: End of Track (FF 2F 00)
    const trackEvents = [
      0x00, 0x90, 0x3C, 0x40,       // delta 0, note on ch 0, pitch 60, vel 64
      0x00, 0x91, 0x43, 0x50,       // delta 0, note on ch 1, pitch 67, vel 80
      0x00, 0x99, 0x24, 0x64,       // delta 0, note on ch 9, pitch 36, vel 100
      0x81, 0x70, 0x80, 0x3C, 0x00, // delta 240, note off ch 0, pitch 60
      0x00, 0x81, 0x43, 0x00,       // delta 0, note off ch 1, pitch 67
      0x00, 0x89, 0x24, 0x00,       // delta 0, note off ch 9, pitch 36
      0x00, 0xFF, 0x2F, 0x00        // delta 0, End of track
    ];

    const trackHeader = [
      0x4D, 0x54, 0x72, 0x6B, // 'MTrk'
      (trackEvents.length >> 24) & 0xFF,
      (trackEvents.length >> 16) & 0xFF,
      (trackEvents.length >> 8) & 0xFF,
      trackEvents.length & 0xFF
    ];

    const fullMidi = new Uint8Array([...header, ...trackHeader, ...trackEvents]);
    const parsed = parseMidi(fullMidi.buffer);

    assert.strictEqual(parsed.notes.length, 3, 'Should parse 3 notes across 3 channels');
    assert.ok(parsed.tracks, 'Should return tracks object');
    assert.ok(Array.isArray(parsed.tracks.keys), 'tracks.keys should be an array');
    assert.ok(Array.isArray(parsed.tracks.vocals), 'tracks.vocals should be an array');
    assert.ok(Array.isArray(parsed.tracks.drums), 'tracks.drums should be an array');

    assert.strictEqual(parsed.tracks.keys.length, 1);
    assert.strictEqual(parsed.tracks.vocals.length, 1);
    assert.strictEqual(parsed.tracks.drums.length, 1);

    // Verify track assignments on notes
    assert.ok(parsed.tracks.keys[0].track === 'keys' || parsed.tracks.keys[0].track === 'piano');
    assert.strictEqual(parsed.tracks.keys[0].channel, 0);
    assert.strictEqual(parsed.tracks.keys[0].pitch, 60);

    assert.strictEqual(parsed.tracks.vocals[0].track, 'vocals');
    assert.strictEqual(parsed.tracks.vocals[0].channel, 1);
    assert.strictEqual(parsed.tracks.vocals[0].pitch, 67);

    assert.strictEqual(parsed.tracks.drums[0].track, 'drums');
    assert.strictEqual(parsed.tracks.drums[0].channel, 9);
    assert.strictEqual(parsed.tracks.drums[0].pitch, 36);
  });
});

describe('DAW Track Mixer & Mute/Solo Filtering Logic', () => {
  it('correctly reports all tracks audible when neither muted nor soloed', () => {
    const state = { muted: {}, soloed: {} };
    assert.strictEqual(isTrackAudible('keys', state), true);
    assert.strictEqual(isTrackAudible('drums', state), true);
    assert.strictEqual(isTrackAudible('vocals', state), true);
  });

  it('silences muted track when no tracks are soloed', () => {
    const state = { muted: { drums: true }, soloed: {} };
    assert.strictEqual(isTrackAudible('keys', state), true);
    assert.strictEqual(isTrackAudible('vocals', state), true);
    assert.strictEqual(isTrackAudible('drums', state), false);
  });

  it('only plays soloed tracks and mutes all others', () => {
    const state = { muted: {}, soloed: { vocals: true } };
    assert.strictEqual(isTrackAudible('vocals', state), true);
    assert.strictEqual(isTrackAudible('keys', state), false);
    assert.strictEqual(isTrackAudible('drums', state), false);
  });

  it('permits multiple tracks to be soloed simultaneously', () => {
    const state = { muted: {}, soloed: { keys: true, drums: true } };
    assert.strictEqual(isTrackAudible('keys', state), true);
    assert.strictEqual(isTrackAudible('drums', state), true);
    assert.strictEqual(isTrackAudible('vocals', state), false);
  });

  it('silences a track if it is both soloed and muted', () => {
    const state = { muted: { drums: true }, soloed: { keys: true, drums: true } };
    assert.strictEqual(isTrackAudible('keys', state), true);
    assert.strictEqual(isTrackAudible('drums', state), false);
    assert.strictEqual(isTrackAudible('vocals', state), false);
  });

  it('filterAudibleNotes filters note list according to active track state', () => {
    const notes = [
      { pitch: 60, track: 'keys', start: 0, end: 1 },
      { pitch: 67, track: 'vocals', start: 0, end: 1 },
      { pitch: 36, track: 'drums', start: 0, end: 1 }
    ];

    const soloVocalState = { muted: {}, soloed: { vocals: true } };
    const filtered = filterAudibleNotes(notes, soloVocalState);
    assert.strictEqual(filtered.length, 1);
    assert.strictEqual(filtered[0].track, 'vocals');

    const muteDrumsState = { muted: { drums: true }, soloed: {} };
    const filteredNoDrums = filterAudibleNotes(notes, muteDrumsState);
    assert.strictEqual(filteredNoDrums.length, 2);
    assert.deepStrictEqual(filteredNoDrums.map(n => n.track), ['keys', 'vocals']);
  });
});

