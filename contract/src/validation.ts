import {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MODELS,
  ALLOWED_CALLBACK_STATUSES,
  ALLOWED_INSTRUMENTS
} from './types.ts';
import type { ValidationResult } from './types.ts';

export {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MODELS,
  ALLOWED_JOB_STATUSES,
  ALLOWED_CALLBACK_STATUSES,
  ALLOWED_INSTRUMENTS
} from './types.ts';

/**
 * Validates incoming CreateJobRequest against contract constraints:
 * - filename: required non-empty string
 * - sizeBytes: finite number > 0 and <= 36,700,160 (35MB)
 * - durationSec: finite number > 0 and <= 360 (6 minutes)
 * - model: 'Piano' | 'PianoV2' | 'Drum' | 'Vocal' | 'MultiTrack'
 * - turnstileToken: required non-empty string
 */
export function validateCreateJobRequest(req: unknown): ValidationResult {
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return { valid: false, error: 'Request body must be a valid JSON object' };
  }

  const r = req as Record<string, unknown>;

  if (typeof r.filename !== 'string' || r.filename.trim() === '') {
    return { valid: false, error: 'Field "filename" is required and must be a non-empty string' };
  }

  if (typeof r.sizeBytes !== 'number' || !Number.isFinite(r.sizeBytes) || r.sizeBytes <= 0) {
    return { valid: false, error: 'Field "sizeBytes" must be a positive number' };
  }

  if (r.sizeBytes > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size exceeds maximum allowed size of ${MAX_FILE_SIZE_BYTES} bytes (35 MB)`
    };
  }

  if (typeof r.durationSec !== 'number' || !Number.isFinite(r.durationSec) || r.durationSec <= 0) {
    return { valid: false, error: 'Field "durationSec" must be a positive number' };
  }

  if (r.durationSec > MAX_AUDIO_DURATION_SEC) {
    return {
      valid: false,
      error: `Audio duration exceeds maximum allowed duration of ${MAX_AUDIO_DURATION_SEC} seconds (6 minutes)`
    };
  }

  if (typeof r.model !== 'string' || !(ALLOWED_MODELS as readonly string[]).includes(r.model)) {
    return {
      valid: false,
      error: `Invalid model "${String(r.model)}". Allowed models: ${ALLOWED_MODELS.join(', ')}`
    };
  }

  if (typeof r.turnstileToken !== 'string' || r.turnstileToken.trim() === '') {
    return { valid: false, error: 'Field "turnstileToken" is required for bot verification' };
  }

  if (r.preferredInstrument !== undefined) {
    if (
      typeof r.preferredInstrument !== 'string' ||
      !(ALLOWED_INSTRUMENTS as readonly string[]).includes(r.preferredInstrument)
    ) {
      return {
        valid: false,
        error: `Invalid preferredInstrument "${String(r.preferredInstrument)}". Allowed instruments: ${ALLOWED_INSTRUMENTS.join(', ')}`
      };
    }
  }

  return { valid: true };
}

/**
 * Helper to validate a MidiStats object.
 */
function validateMidiStatsObject(m: unknown, fieldName: string): ValidationResult {
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    return { valid: false, error: `Field "${fieldName}" must be an object if provided` };
  }

  const s = m as Record<string, unknown>;

  if (typeof s.totalNotes !== 'number' || !Number.isFinite(s.totalNotes) || s.totalNotes < 0) {
    return { valid: false, error: `Field "${fieldName}.totalNotes" must be a non-negative number` };
  }

  if (s.minPitch !== undefined && (typeof s.minPitch !== 'number' || !Number.isFinite(s.minPitch))) {
    return { valid: false, error: `Field "${fieldName}.minPitch" must be a number if provided` };
  }

  if (s.maxPitch !== undefined && (typeof s.maxPitch !== 'number' || !Number.isFinite(s.maxPitch))) {
    return { valid: false, error: `Field "${fieldName}.maxPitch" must be a number if provided` };
  }

  if (
    s.durationSec !== undefined &&
    (typeof s.durationSec !== 'number' || !Number.isFinite(s.durationSec) || s.durationSec < 0)
  ) {
    return { valid: false, error: `Field "${fieldName}.durationSec" must be a non-negative number if provided` };
  }

  return { valid: true };
}

/**
 * Validates worker CallbackPayload against contract constraints:
 * - status: 'running' | 'done' | 'failed'
 * - error: optional string
 * - midiStats: optional object with totalNotes >= 0
 * - downloadZipUrl: optional string
 * - multiTrackStats: optional object with optional drums, vocals, keys MidiStats
 */
export function validateCallbackPayload(payload: unknown): ValidationResult {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Callback payload must be a valid JSON object' };
  }

  const p = payload as Record<string, unknown>;

  if (
    typeof p.status !== 'string' ||
    !(ALLOWED_CALLBACK_STATUSES as readonly string[]).includes(p.status)
  ) {
    return {
      valid: false,
      error: `Invalid callback status "${String(p.status)}". Allowed statuses: ${ALLOWED_CALLBACK_STATUSES.join(', ')}`
    };
  }

  if (p.error !== undefined && typeof p.error !== 'string') {
    return { valid: false, error: 'Field "error" must be a string if provided' };
  }

  if (p.hasAudioStems !== undefined && typeof p.hasAudioStems !== 'boolean') {
    return { valid: false, error: 'Field "hasAudioStems" must be a boolean if provided' };
  }

  if (p.midiStats !== undefined) {
    const res = validateMidiStatsObject(p.midiStats, 'midiStats');
    if (!res.valid) {
      return res;
    }
  }

  if (p.downloadZipUrl !== undefined && typeof p.downloadZipUrl !== 'string') {
    return { valid: false, error: 'Field "downloadZipUrl" must be a string if provided' };
  }

  if (p.downloadPdfUrl !== undefined && typeof p.downloadPdfUrl !== 'string') {
    return { valid: false, error: 'Field "downloadPdfUrl" must be a string if provided' };
  }

  if (p.downloadMusicxmlUrl !== undefined && typeof p.downloadMusicxmlUrl !== 'string') {
    return { valid: false, error: 'Field "downloadMusicxmlUrl" must be a string if provided' };
  }

  if (p.multiTrackStats !== undefined) {
    if (!p.multiTrackStats || typeof p.multiTrackStats !== 'object' || Array.isArray(p.multiTrackStats)) {
      return { valid: false, error: 'Field "multiTrackStats" must be an object if provided' };
    }

    const mts = p.multiTrackStats as Record<string, unknown>;
    for (const [stem, stemVal] of Object.entries(mts)) {
      if (stemVal !== undefined) {
        const res = validateMidiStatsObject(stemVal, `multiTrackStats.${stem}`);
        if (!res.valid) {
          return res;
        }
      }
    }
  }

  if (p.trackMode !== undefined && p.trackMode !== 'single' && p.trackMode !== 'multitrack') {
    return { valid: false, error: 'Field "trackMode" must be "single" or "multitrack" if provided' };
  }

  if (p.stageMessage !== undefined && typeof p.stageMessage !== 'string') {
    return { valid: false, error: 'Field "stageMessage" must be a string if provided' };
  }

  if (
    p.progressPercent !== undefined &&
    (typeof p.progressPercent !== 'number' || !Number.isFinite(p.progressPercent) || p.progressPercent < 0 || p.progressPercent > 100)
  ) {
    return { valid: false, error: 'Field "progressPercent" must be a number between 0 and 100 if provided' };
  }

  return { valid: true };
}

/**
 * Validates incoming AnalysisRequest:
 * - notes: required Array
 * - language: optional 'en' | 'tr'
 * - question: optional string <= 1000 characters
 * - history: optional Array
 */
export function validateAnalysisRequest(data: unknown): ValidationResult {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, error: 'Request body must be a valid JSON object' };
  }

  const req = data as Record<string, unknown>;

  if (!Array.isArray(req.notes)) {
    return { valid: false, error: 'Field "notes" must be an array of note objects' };
  }

  if (req.language !== undefined && req.language !== 'en' && req.language !== 'tr') {
    return { valid: false, error: 'Field "language" must be either "en" or "tr"' };
  }

  if (req.question !== undefined) {
    if (typeof req.question !== 'string' || req.question.length > 1000) {
      return { valid: false, error: 'Field "question" must be a string up to 1000 characters' };
    }
  }

  if (req.history !== undefined && !Array.isArray(req.history)) {
    return { valid: false, error: 'Field "history" must be an array of chat messages' };
  }

  return { valid: true };
}
