import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateCreateJobRequest,
  validateCallbackPayload,
  validateAnalysisRequest,
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MODELS,
  ALLOWED_JOB_STATUSES
} from '../src/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('Contract Validation', () => {
  describe('Global Constraints', () => {
    it('defines max audio duration of 360 seconds verbatim', () => {
      assert.strictEqual(MAX_AUDIO_DURATION_SEC, 360);
    });

    it('defines max file size of 35 MB (36,700,160 bytes) verbatim', () => {
      assert.strictEqual(MAX_FILE_SIZE_BYTES, 36700160);
    });

    it('defines allowed models verbatim as Piano, PianoV2, Drum, Vocal, and MultiTrack', () => {
      assert.deepStrictEqual(
        [...ALLOWED_MODELS],
        ['Piano', 'PianoV2', 'Drum', 'Vocal', 'MultiTrack']
      );
    });

    it('defines allowed job statuses verbatim', () => {
      assert.deepStrictEqual(
        [...ALLOWED_JOB_STATUSES],
        ['created', 'uploaded', 'queued', 'running', 'done', 'failed', 'expired']
      );
    });
  });

  describe('validateCreateJobRequest', () => {
    it('rejects audio duration exceeding 360 seconds', () => {
      const invalid = {
        filename: 'test.wav',
        sizeBytes: 1000,
        durationSec: 361,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(invalid);
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /duration/i);
    });

    it('rejects audio size exceeding 35 MB', () => {
      const invalid = {
        filename: 'test.wav',
        sizeBytes: 36 * 1024 * 1024,
        durationSec: 120,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(invalid);
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /size/i);
    });

    it('accepts valid 6-minute job request at upper boundary', () => {
      const valid = {
        filename: 'sonata.wav',
        sizeBytes: 25 * 1024 * 1024,
        durationSec: 360,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(valid);
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.error, undefined);
    });

    it('accepts valid job request with optional preferredInstrument', () => {
      const valid = {
        filename: 'guitar.mp3',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'MultiTrack',
        turnstileToken: 'tok',
        preferredInstrument: 'guitar',
      };
      assert.strictEqual(validateCreateJobRequest(valid).valid, true);
    });

    it('rejects invalid preferredInstrument', () => {
      const invalid = {
        filename: 'guitar.mp3',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'MultiTrack',
        turnstileToken: 'tok',
        preferredInstrument: 'synthesizer-999',
      };
      const res = validateCreateJobRequest(invalid);
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /preferredInstrument/i);
    });

    it('accepts valid job request with PianoV2 model', () => {
      const valid = {
        filename: 'bach.mp3',
        sizeBytes: MAX_FILE_SIZE_BYTES,
        durationSec: 180,
        model: 'PianoV2',
        turnstileToken: 'valid-turnstile-token'
      };
      const res = validateCreateJobRequest(valid);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid job request with Drum model', () => {
      const valid = {
        filename: 'drums.wav',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'Drum',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(valid);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid job request with Vocal model', () => {
      const valid = {
        filename: 'vocals.wav',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'Vocal',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(valid);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid job request with MultiTrack model', () => {
      const valid = {
        filename: 'full-song.wav',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'MultiTrack',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(valid);
      assert.strictEqual(res.valid, true);
    });

    it('rejects invalid model name', () => {
      const invalid = {
        filename: 'test.wav',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'Guitar',
        turnstileToken: 'tok'
      };
      const res = validateCreateJobRequest(invalid);
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /model/i);
    });

    it('rejects missing or empty filename', () => {
      const missing = {
        filename: '',
        sizeBytes: 1000,
        durationSec: 60,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      assert.strictEqual(validateCreateJobRequest(missing).valid, false);

      const noName = {
        sizeBytes: 1000,
        durationSec: 60,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      assert.strictEqual(validateCreateJobRequest(noName).valid, false);
    });

    it('rejects non-positive duration', () => {
      const zeroDuration = {
        filename: 'test.wav',
        sizeBytes: 1000,
        durationSec: 0,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      assert.strictEqual(validateCreateJobRequest(zeroDuration).valid, false);

      const negDuration = {
        filename: 'test.wav',
        sizeBytes: 1000,
        durationSec: -5,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      assert.strictEqual(validateCreateJobRequest(negDuration).valid, false);
    });

    it('rejects non-positive file size', () => {
      const zeroSize = {
        filename: 'test.wav',
        sizeBytes: 0,
        durationSec: 10,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      assert.strictEqual(validateCreateJobRequest(zeroSize).valid, false);

      const negSize = {
        filename: 'test.wav',
        sizeBytes: -100,
        durationSec: 10,
        model: 'Piano',
        turnstileToken: 'tok'
      };
      assert.strictEqual(validateCreateJobRequest(negSize).valid, false);
    });

    it('rejects missing or empty turnstile token', () => {
      const missingTok = {
        filename: 'test.wav',
        sizeBytes: 1000,
        durationSec: 10,
        model: 'Piano'
      };
      assert.strictEqual(validateCreateJobRequest(missingTok).valid, false);

      const emptyTok = {
        filename: 'test.wav',
        sizeBytes: 1000,
        durationSec: 10,
        model: 'Piano',
        turnstileToken: '   '
      };
      assert.strictEqual(validateCreateJobRequest(emptyTok).valid, false);
    });

    it('rejects non-object request payloads', () => {
      assert.strictEqual(validateCreateJobRequest(null).valid, false);
      assert.strictEqual(validateCreateJobRequest(undefined).valid, false);
      assert.strictEqual(validateCreateJobRequest('string').valid, false);
      assert.strictEqual(validateCreateJobRequest([1, 2, 3]).valid, false);
    });
  });

  describe('validateCallbackPayload', () => {
    it('accepts valid running status', () => {
      const payload = { status: 'running' };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('accepts running status with live stageMessage and progressPercent', () => {
      const payload = {
        status: 'running',
        stageMessage: 'Drums stem completed on GPU 1 (1/3)',
        progressPercent: 35
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid callback payload with hasAudioStems flag', () => {
      const payload = {
        status: 'done',
        hasAudioStems: true,
        midiStats: { totalNotes: 100 },
      };
      const result = validateCallbackPayload(payload);
      assert.strictEqual(result.valid, true);
    });

    it('rejects invalid hasAudioStems in callback payload', () => {
      const payload = {
        status: 'done',
        hasAudioStems: 'yes',
      };
      const result = validateCallbackPayload(payload);
      assert.strictEqual(result.valid, false);
      assert.match(result.error || '', /hasAudioStems/i);
    });

    it('rejects invalid progressPercent in callback payload', () => {
      assert.strictEqual(
        validateCallbackPayload({ status: 'running', progressPercent: -5 }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({ status: 'running', progressPercent: 120 }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({ status: 'running', progressPercent: '50' }).valid,
        false
      );
    });

    it('accepts valid done status with full midiStats', () => {
      const payload = {
        status: 'done',
        midiStats: {
          totalNotes: 320,
          minPitch: 21,
          maxPitch: 108,
          durationSec: 180.25
        }
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid done status with minimal midiStats', () => {
      const payload = {
        status: 'done',
        midiStats: {
          totalNotes: 0
        }
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid done status with downloadZipUrl and multiTrackStats', () => {
      const payload = {
        status: 'done',
        downloadZipUrl: 'https://storage.local/jobs/123/all-stems.zip',
        multiTrackStats: {
          drums: { totalNotes: 140, durationSec: 60 },
          vocals: { totalNotes: 85, durationSec: 58 },
          keys: { totalNotes: 320, durationSec: 60 }
        }
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid done status with partial multiTrackStats', () => {
      const payload = {
        status: 'done',
        multiTrackStats: {
          drums: { totalNotes: 140 }
        }
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('accepts multiTrackStats with arbitrary YourMT3 instrument families (bass, guitar, brass, synth_lead, etc.)', () => {
      const payload = {
        status: 'done',
        trackMode: 'multitrack',
        multiTrackStats: {
          bass: { totalNotes: 140, durationSec: 30.0 },
          guitar: { totalNotes: 210, durationSec: 30.0 },
          drums: { totalNotes: 320, durationSec: 30.0 },
          brass: { totalNotes: 75, durationSec: 30.0 },
          synth_lead: { totalNotes: 180, minPitch: 60, maxPitch: 84 },
          strings: { totalNotes: 95 }
        }
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.error, undefined);
    });

    it('rejects invalid stats in dynamic instrument families (e.g. bass with negative totalNotes or invalid types)', () => {
      const invalidNegative = {
        status: 'done',
        multiTrackStats: {
          bass: { totalNotes: -5 }
        }
      };
      const res1 = validateCallbackPayload(invalidNegative);
      assert.strictEqual(res1.valid, false);
      assert.match(res1.error || '', /multiTrackStats\.bass\.totalNotes/i);

      const invalidType = {
        status: 'done',
        multiTrackStats: {
          guitar: 'not-an-object'
        }
      };
      const res2 = validateCallbackPayload(invalidType);
      assert.strictEqual(res2.valid, false);
      assert.match(res2.error || '', /multiTrackStats\.guitar/i);
    });

    it('rejects invalid downloadZipUrl in callback payload', () => {
      const invalid = {
        status: 'done',
        downloadZipUrl: 12345
      };
      const res = validateCallbackPayload(invalid);
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /downloadZipUrl/i);
    });

    it('rejects invalid multiTrackStats in callback payload', () => {
      assert.strictEqual(
        validateCallbackPayload({ status: 'done', multiTrackStats: 'not-an-object' }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({
          status: 'done',
          multiTrackStats: { drums: { totalNotes: -5 } }
        }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({
          status: 'done',
          multiTrackStats: { drums: 'invalid' }
        }).valid,
        false
      );
    });

    it('accepts valid failed status with error message', () => {
      const payload = {
        status: 'failed',
        error: 'CUDA out of memory / process killed'
      };
      const res = validateCallbackPayload(payload);
      assert.strictEqual(res.valid, true);
    });

    it('rejects invalid callback status', () => {
      const invalid = { status: 'queued' };
      const res = validateCallbackPayload(invalid);
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /status/i);
    });

    it('rejects non-object callback payloads', () => {
      assert.strictEqual(validateCallbackPayload(null).valid, false);
      assert.strictEqual(validateCallbackPayload(undefined).valid, false);
      assert.strictEqual(validateCallbackPayload('running').valid, false);
    });

    it('rejects invalid error field type', () => {
      const invalid = { status: 'failed', error: 12345 };
      assert.strictEqual(validateCallbackPayload(invalid).valid, false);
    });

    it('rejects invalid midiStats (non-object or negative totalNotes)', () => {
      assert.strictEqual(
        validateCallbackPayload({ status: 'done', midiStats: 'stats' }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({ status: 'done', midiStats: { totalNotes: -1 } }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({ status: 'done', midiStats: { totalNotes: 'many' } }).valid,
        false
      );
      assert.strictEqual(
        validateCallbackPayload({ status: 'done', midiStats: { totalNotes: 10, minPitch: 'low' } }).valid,
        false
      );
    });
  });

  describe('validateAnalysisRequest', () => {
    it('accepts valid initial analysis request with notes array', () => {
      const validReq = {
        notes: [
          { pitch: 60, start: 0, end: 1, duration: 1, velocity: 80, track: 'keys' },
          { pitch: 64, start: 0, end: 1, duration: 1, velocity: 80, track: 'keys' }
        ],
        duration: 10,
        language: 'en'
      };
      const res = validateAnalysisRequest(validReq);
      assert.strictEqual(res.valid, true);
    });

    it('accepts valid follow-up question with history', () => {
      const followUp = {
        notes: [{ pitch: 60, start: 0, end: 1, duration: 1 }],
        question: 'What chords should the bass play?',
        history: [
          { role: 'user', content: 'Analyze this track' },
          { role: 'assistant', content: 'This track is in C Major.' }
        ],
        language: 'tr'
      };
      const res = validateAnalysisRequest(followUp);
      assert.strictEqual(res.valid, true);
    });

    it('rejects missing or non-array notes', () => {
      assert.strictEqual(validateAnalysisRequest({}).valid, false);
      assert.strictEqual(validateAnalysisRequest({ notes: 'not-an-array' }).valid, false);
    });

    it('rejects invalid language option', () => {
      const badLang = {
        notes: [],
        language: 'de'
      };
      assert.strictEqual(validateAnalysisRequest(badLang).valid, false);
    });

    it('rejects excessively long question string (>1000 chars)', () => {
      const longQ = {
        notes: [],
        question: 'a'.repeat(1001)
      };
      assert.strictEqual(validateAnalysisRequest(longQ).valid, false);
    });

    it('rejects non-object payload', () => {
      assert.strictEqual(validateAnalysisRequest(null).valid, false);
      assert.strictEqual(validateAnalysisRequest('string').valid, false);
    });
  });

  describe('JSON Schema (job.schema.json)', () => {
    it('is valid JSON and contains required schema definitions', () => {
      const schemaPath = resolve(__dirname, '../src/schemas/job.schema.json');
      const content = readFileSync(schemaPath, 'utf8');
      const schema = JSON.parse(content);

      assert.ok(schema.$schema, 'has $schema');
      assert.ok(schema.definitions, 'has definitions');
      assert.ok(schema.definitions.JobRecord, 'has JobRecord definition');
      assert.ok(schema.definitions.CreateJobRequest, 'has CreateJobRequest definition');
      assert.ok(schema.definitions.JobStatus, 'has JobStatus definition');
      assert.ok(schema.definitions.TranscriptionModel, 'has TranscriptionModel definition');
      assert.ok(schema.definitions.CallbackPayload, 'has CallbackPayload definition');

      // Verify enum constraints in schema
      assert.deepStrictEqual(
        schema.definitions.TranscriptionModel.enum,
        ['Piano', 'PianoV2', 'Drum', 'Vocal', 'MultiTrack']
      );
      assert.deepStrictEqual(
        schema.definitions.JobStatus.enum,
        ['created', 'uploaded', 'queued', 'running', 'done', 'failed', 'expired']
      );

      // Verify numeric constraints in schema
      const reqProps = schema.definitions.CreateJobRequest.properties;
      assert.strictEqual(reqProps.durationSec.maximum, 360);
      assert.strictEqual(reqProps.sizeBytes.maximum, 36700160);
    });
  });
});
