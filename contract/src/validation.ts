import {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MODELS,
  ALLOWED_CALLBACK_STATUSES
} from './types.ts';
import type { ValidationResult } from './types.ts';

export {
  MAX_AUDIO_DURATION_SEC,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MODELS,
  ALLOWED_JOB_STATUSES,
  ALLOWED_CALLBACK_STATUSES
} from './types.ts';

/**
 * Validates incoming CreateJobRequest against contract constraints:
 * - filename: required non-empty string
 * - sizeBytes: finite number > 0 and <= 36,700,160 (35MB)
 * - durationSec: finite number > 0 and <= 360 (6 minutes)
 * - model: exactly 'Piano' | 'PianoV2'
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

  return { valid: true };
}

/**
 * Validates worker CallbackPayload against contract constraints:
 * - status: 'running' | 'done' | 'failed'
 * - error: optional string
 * - midiStats: optional object with totalNotes >= 0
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

  if (p.midiStats !== undefined) {
    if (!p.midiStats || typeof p.midiStats !== 'object' || Array.isArray(p.midiStats)) {
      return { valid: false, error: 'Field "midiStats" must be an object if provided' };
    }

    const m = p.midiStats as Record<string, unknown>;

    if (typeof m.totalNotes !== 'number' || !Number.isFinite(m.totalNotes) || m.totalNotes < 0) {
      return { valid: false, error: 'Field "midiStats.totalNotes" must be a non-negative number' };
    }

    if (m.minPitch !== undefined && (typeof m.minPitch !== 'number' || !Number.isFinite(m.minPitch))) {
      return { valid: false, error: 'Field "midiStats.minPitch" must be a number if provided' };
    }

    if (m.maxPitch !== undefined && (typeof m.maxPitch !== 'number' || !Number.isFinite(m.maxPitch))) {
      return { valid: false, error: 'Field "midiStats.maxPitch" must be a number if provided' };
    }

    if (
      m.durationSec !== undefined &&
      (typeof m.durationSec !== 'number' || !Number.isFinite(m.durationSec) || m.durationSec < 0)
    ) {
      return { valid: false, error: 'Field "midiStats.durationSec" must be a non-negative number if provided' };
    }
  }

  return { valid: true };
}
