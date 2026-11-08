/**
 * Omnizart Studio — API Client & Audio Utilities
 * Handles pre-flight audio validation, Cloudflare Worker job orchestration,
 * direct R2 binary uploads, polling, and zero-dependency in-browser MIDI parsing.
 */

import { resolveInstrumentFamily } from './soundfont-engine.js';

export const MAX_AUDIO_DURATION_SEC = 360; // 6 minutes
export const MAX_FILE_SIZE_BYTES = 36700160; // 35 MB

/**
 * Determine API Base URL.
 * Routes to live Cloudflare Worker when served on pages.dev, localhost, file://, or GitHub Pages.
 */
export function getApiBaseUrl() {
  if (typeof window !== 'undefined' && window.OMNIZART_API_BASE_URL) {
    return window.OMNIZART_API_BASE_URL.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname || '';
    if (host && !host.endsWith('workers.dev')) {
      return 'https://omnizart-api.beratyyilmaz.workers.dev';
    }
    if (window.location.protocol === 'file:') {
      return 'https://omnizart-api.beratyyilmaz.workers.dev';
    }
  }
  return '';
}

/**
 * Extract audio duration in seconds using HTML5 Audio element.
 * @param {File|Blob|object} file
 * @returns {Promise<number>}
 */
export async function getAudioDuration(file) {
  if (file && typeof file._duration === 'number') {
    return file._duration;
  }
  if (file && typeof file.durationSec === 'number') {
    return file.durationSec;
  }
  if (typeof Audio === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    throw new Error('Audio element or URL.createObjectURL not supported in this environment.');
  }

  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const objectUrl = URL.createObjectURL(file);

    const cleanup = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (_) {}
    };

    audio.preload = 'metadata';

    audio.onloadedmetadata = () => {
      const dur = audio.duration;
      cleanup();
      if (!dur || isNaN(dur) || dur === Infinity) {
        reject(new Error('Audio duration could not be determined.'));
      } else {
        resolve(dur);
      }
    };

    audio.onerror = () => {
      cleanup();
      reject(new Error('Failed to load audio metadata. The file may be corrupt or an unsupported format.'));
    };

    audio.src = objectUrl;
  });
}

/**
 * Validate an audio file before network transfer starts.
 * Rejects files > 35 MB or > 360 seconds.
 * @param {File|Blob|object} file
 * @param {object} [options]
 * @returns {Promise<{ valid: boolean, durationSec?: number, error?: string }>}
 */
export async function validateAudioFile(file, options = {}) {
  if (!file) {
    return { valid: false, error: 'No audio file provided.', errorCode: 'errNoFile' };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File size (${sizeMb} MB) exceeds maximum allowed limit of 35 MB.`,
      errorCode: 'errFileSize',
      errorParams: { size: sizeMb }
    };
  }

  try {
    const durationResolver = options.durationResolver || getAudioDuration;
    const duration = await durationResolver(file);

    if (!duration || isNaN(duration) || duration <= 0) {
      return {
        valid: false,
        error: 'Could not determine audio duration or audio is empty.',
        errorCode: 'errZeroDuration'
      };
    }

    if (duration > MAX_AUDIO_DURATION_SEC) {
      const mins = Math.floor(duration / 60);
      const secs = Math.round(duration % 60);
      return {
        valid: false,
        durationSec: duration,
        error: `Audio duration (${mins}m ${secs}s) exceeds maximum allowed limit of 6 minutes (360s).`,
        errorCode: 'errDuration',
        errorParams: { duration: Math.round(duration) }
      };
    }

    return {
      valid: true,
      durationSec: duration
    };
  } catch (err) {
    return {
      valid: false,
      error: `Invalid or unreadable audio file: ${err.message}`,
      errorCode: 'errInvalidAudio'
    };
  }
}

/**
 * Create a transcription job on the API.
 * @param {object} params
 * @param {string} params.filename
 * @param {number} params.sizeBytes
 * @param {number} params.durationSec
 * @param {'Piano'|'PianoV2'|'Drum'|'Vocal'|'MultiTrack'} [params.model='Piano']
 * @param {string} [params.turnstileToken='']
 * @param {typeof fetch} [fetchFn=fetch]
 * @returns {Promise<{ jobId: string, uploadUrl: string, maxSizeBytes?: number, maxDurationSec?: number }>}
 */
export async function createJob(params, fetchFn = fetch) {
  const {
    filename,
    sizeBytes,
    durationSec,
    model = 'Piano',
    turnstileToken = '',
    preferredInstrument = 'piano'
  } = params;

  const res = await fetchFn(`${getApiBaseUrl()}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename,
      sizeBytes,
      durationSec,
      model,
      turnstileToken,
      preferredInstrument
    })
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `Failed to create transcription job (status ${res.status})`);
  }

  return await res.json();
}

/**
 * Upload audio file directly to R2 presigned PUT URL with progress reporting.
 * @param {string} uploadUrl
 * @param {File|Blob} file
 * @param {(pct: number) => void} [onProgress]
 * @param {number} [maxRetries=3]
 * @returns {Promise<void>}
 */
export async function uploadAudioToR2(uploadUrl, file, onProgress, maxRetries = 3) {
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt++;
    try {
      await new Promise((resolve, reject) => {
        // If XMLHttpRequest is available (browser), use it for real upload progress
        if (typeof XMLHttpRequest !== 'undefined') {
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', uploadUrl, true);
          xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

          if (xhr.upload && onProgress) {
            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable && e.total > 0) {
                const pct = Math.round((e.loaded / e.total) * 100);
                onProgress(pct);
              }
            };
          }

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              if (onProgress) onProgress(100);
              resolve();
            } else {
              const err = new Error(`Storage upload failed with status ${xhr.status}: ${xhr.statusText}`);
              err.status = xhr.status;
              reject(err);
            }
          };

          xhr.onerror = () => {
            const err = new Error('Network error during file upload to storage.');
            err.status = 0;
            reject(err);
          };
          xhr.ontimeout = () => {
            const err = new Error('Upload to storage timed out.');
            err.status = 408;
            reject(err);
          };
          xhr.send(file);
          return;
        }

        // Fallback using standard fetch
        fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        })
          .then((res) => {
            if (res.ok) {
              if (onProgress) onProgress(100);
              resolve();
            } else {
              const err = new Error(`Storage upload failed with status ${res.status}`);
              err.status = res.status;
              reject(err);
            }
          })
          .catch((err) => {
            const wrapped = new Error(`Storage upload failed: ${err.message}`);
            wrapped.status = 0;
            reject(wrapped);
          });
      });
      return; // Upload succeeded
    } catch (err) {
      const status = err.status || 0;
      const isTransient = status === 0 || (status >= 500 && status <= 504) || status === 408;
      if (attempt < maxRetries && isTransient) {
        console.warn(`[uploadAudioToR2] Transient storage upload error (${err.message}). Retrying attempt ${attempt + 1}/${maxRetries}...`);
        await new Promise((r) => setTimeout(r, attempt * 1000));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Notify the API that client upload to R2 has finished.
 * @param {string} jobId
 * @param {typeof fetch} [fetchFn=fetch]
 * @returns {Promise<{ status: string }>}
 */
export async function notifyUploaded(jobId, fetchFn = fetch) {
  const res = await fetchFn(`${getApiBaseUrl()}/api/jobs/${jobId}/uploaded`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `Failed to notify upload completion (status ${res.status})`);
  }

  return await res.json().catch(() => ({ status: 'queued' }));
}

/**
 * Poll job status until status is 'done' or 'failed'.
 * @param {string} jobId
 * @param {(status: object) => void} [onUpdate]
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function pollJobStatus(jobId, onUpdate, options = {}) {
  const {
    pollIntervalMs = 2500,
    maxAttempts = 280, // ~11.5 minutes max polling (supports large audio & multi-stem transcription)
    maxConsecutiveErrors = 3,
    fetchFn = fetch,
    sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = options;

  let attempts = 0;
  let consecutiveErrors = 0;
  let lastError = null;

  while (attempts < maxAttempts) {
    attempts++;

    try {
      const res = await fetchFn(`${getApiBaseUrl()}/api/jobs/${jobId}`);
      if (!res.ok) {
        consecutiveErrors++;
        const errData = await res.json().catch(() => ({}));
        lastError = new Error(errData.error || `Failed to fetch job status (status ${res.status})`);
        if (consecutiveErrors >= maxConsecutiveErrors) {
          throw lastError;
        }
      } else {
        const data = await res.json();
        consecutiveErrors = 0;
        lastError = null;

        if (onUpdate && typeof onUpdate === 'function') {
          onUpdate(data);
        }

        if (data.status === 'done' || data.status === 'failed') {
          return data;
        }
      }
    } catch (err) {
      if (consecutiveErrors >= maxConsecutiveErrors) {
        throw err;
      }
      consecutiveErrors++;
      lastError = err;
      if (consecutiveErrors >= maxConsecutiveErrors) {
        throw new Error(err.message || 'Job status polling failed after consecutive errors');
      }
    }

    await sleepFn(pollIntervalMs);
  }

  throw new Error('Transcription job polling timed out.');
}

/**
 * Fetch a MIDI file from download URL as an ArrayBuffer.
 * @param {string} downloadMidiUrl
 * @param {typeof fetch} [fetchFn=fetch]
 * @returns {Promise<ArrayBuffer>}
 */
export async function fetchMidiFile(downloadMidiUrl, fetchFn = fetch) {
  const res = await fetchFn(downloadMidiUrl);
  if (!res.ok) {
    throw new Error(`Failed to download MIDI file (status ${res.status})`);
  }
  return await res.arrayBuffer();
}

/**
 * Map MIDI channel (0-indexed) to track instrument category.
 * Channel 9 (MIDI Ch 10): drums
 * Channel 1 (MIDI Ch 2): vocals
 * Channel 0 (MIDI Ch 1) or any other: keys
 * @param {number} channel
 * @returns {'drums'|'vocals'|'keys'}
 */
export function getTrackForChannel(channel) {
  if (channel === 9) return 'drums';
  if (channel === 1) return 'vocals';
  return 'keys';
}

/**
 * Determine whether a track ('keys'|'drums'|'vocals') is audible given current mute/solo state.
 * @param {string} track
 * @param {{ muted?: Record<string, boolean>|Set<string>, soloed?: Record<string, boolean>|Set<string> }} trackState
 * @returns {boolean}
 */
export function isTrackAudible(track, trackState = {}) {
  const { muted = {}, soloed = {} } = trackState;

  const isTrackMuted = muted instanceof Set ? muted.has(track) : Boolean(muted[track]);
  const isTrackSoloed = soloed instanceof Set ? soloed.has(track) : Boolean(soloed[track]);

  let hasAnySolo = false;
  if (soloed instanceof Set) {
    hasAnySolo = soloed.size > 0;
  } else if (soloed && typeof soloed === 'object') {
    hasAnySolo = Object.values(soloed).some(Boolean);
  }

  if (hasAnySolo) {
    return isTrackSoloed && !isTrackMuted;
  }
  return !isTrackMuted;
}

/**
 * Filter an array of notes to only those belonging to currently audible tracks.
 * @param {Array<object>} notes
 * @param {{ muted?: Record<string, boolean>|Set<string>, soloed?: Record<string, boolean>|Set<string> }} trackState
 * @returns {Array<object>}
 */
export function filterAudibleNotes(notes = [], trackState = {}) {
  return notes.filter((n) => isTrackAudible(n.track || 'keys', trackState));
}

/**
 * Parse standard MIDI format 0/1 binary ArrayBuffer into note event list.
 * Zero-dependency pure JavaScript implementation.
 * @param {ArrayBuffer} arrayBuffer
 * @returns {{ notes: Array<{ pitch: number, start: number, end: number, duration: number, velocity: number, channel: number, track: string }>, tracks: { keys: Array<object>, vocals: Array<object>, drums: Array<object> }, duration: number, minPitch: number, maxPitch: number, totalNotes: number }}
 */
export function parseMidi(arrayBuffer) {
  const data = new DataView(arrayBuffer);
  let offset = 0;

  function readString(len) {
    let s = '';
    for (let i = 0; i < len; i++) {
      s += String.fromCharCode(data.getUint8(offset++));
    }
    return s;
  }

  function readUint32() {
    const v = data.getUint32(offset);
    offset += 4;
    return v;
  }

  function readUint16() {
    const v = data.getUint16(offset);
    offset += 2;
    return v;
  }

  function readVarLen() {
    let v = 0;
    while (offset < data.byteLength) {
      const b = data.getUint8(offset++);
      v = (v << 7) | (b & 0x7F);
      if (!(b & 0x80)) break;
    }
    return v;
  }

  if (data.byteLength < 14) {
    throw new Error('Invalid MIDI file: data too small.');
  }

  const headerChunk = readString(4);
  if (headerChunk !== 'MThd') {
    throw new Error(`Invalid MIDI file: expected 'MThd' header, found '${headerChunk}'`);
  }

  const headerLen = readUint32();
  const format = readUint16();
  const numTracks = readUint16();
  const timeDivision = readUint16();

  if (headerLen > 6) {
    offset += (headerLen - 6);
  }

  let ticksPerQuarter = timeDivision;
  if (timeDivision & 0x8000) {
    ticksPerQuarter = 480; // Standard SMPTE fallback
  }

  const allEvents = [];

  for (let t = 0; t < numTracks; t++) {
    if (offset >= data.byteLength) break;
    let trackChunk = readString(4);

    if (trackChunk !== 'MTrk') {
      let found = false;
      while (offset <= data.byteLength - 4) {
        if (data.getUint8(offset) === 0x4D &&
            data.getUint8(offset + 1) === 0x54 &&
            data.getUint8(offset + 2) === 0x72 &&
            data.getUint8(offset + 3) === 0x6B) {
          offset += 4;
          found = true;
          break;
        }
        offset++;
      }
      if (!found) break;
    }

    const trackLength = readUint32();
    const trackEnd = offset + trackLength;
    let currentTick = 0;
    let runningStatus = 0;
    let currentTrackName = '';
    const trackEventsStartIdx = allEvents.length;

    while (offset < trackEnd && offset < data.byteLength) {
      const delta = readVarLen();
      currentTick += delta;

      let status = data.getUint8(offset);
      if (status >= 0x80) {
        runningStatus = status;
        offset++;
      } else {
        status = runningStatus;
      }

      const eventType = status & 0xF0;
      const channel = status & 0x0F;

      if (status === 0xFF) {
        // Meta event
        const metaType = data.getUint8(offset++);
        const metaLength = readVarLen();
        if (metaType === 0x51 && metaLength === 3) {
          // Set tempo
          const m0 = data.getUint8(offset);
          const m1 = data.getUint8(offset + 1);
          const m2 = data.getUint8(offset + 2);
          const usPerQuarter = (m0 << 16) | (m1 << 8) | m2;
          allEvents.push({ tick: currentTick, type: 'tempo', usPerQuarter });
        } else if (metaType === 0x03) {
          // Track Name
          let name = '';
          for (let i = 0; i < metaLength; i++) {
            name += String.fromCharCode(data.getUint8(offset + i));
          }
          currentTrackName = name;
          for (let i = trackEventsStartIdx; i < allEvents.length; i++) {
            if (!allEvents[i].trackName) {
              allEvents[i].trackName = name;
            }
          }
        }
        offset += metaLength;
      } else if (status === 0xF0 || status === 0xF7) {
        // SysEx
        const sysLength = readVarLen();
        offset += sysLength;
      } else if (eventType === 0x90) {
        // Note On (or Note Off if velocity == 0)
        const pitch = data.getUint8(offset++);
        const velocity = data.getUint8(offset++);
        allEvents.push({
          tick: currentTick,
          type: velocity > 0 ? 'noteOn' : 'noteOff',
          channel,
          pitch,
          velocity,
          trackName: currentTrackName,
          trackIndex: t
        });
      } else if (eventType === 0x80) {
        // Note Off
        const pitch = data.getUint8(offset++);
        const velocity = data.getUint8(offset++);
        allEvents.push({
          tick: currentTick,
          type: 'noteOff',
          channel,
          pitch,
          velocity,
          trackName: currentTrackName,
          trackIndex: t
        });
      } else if (eventType === 0xC0) {
        // Program Change
        const program = data.getUint8(offset++);
        allEvents.push({
          tick: currentTick,
          type: 'programChange',
          channel,
          program
        });
      } else if (eventType === 0xD0) {
        offset++;
      } else {
        offset += 2;
      }
    }
    offset = Math.min(trackEnd, data.byteLength);
  }

  // Sort events by tick, prioritizing tempo and program changes before notes at the same tick
  const EVENT_ORDER = {
    tempo: 0,
    programChange: 1,
    noteOff: 2,
    noteOn: 3
  };
  allEvents.sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    const ordA = EVENT_ORDER[a.type] ?? 4;
    const ordB = EVENT_ORDER[b.type] ?? 4;
    return ordA - ordB;
  });

  let currentTick = 0;
  let currentSec = 0;
  let usPerQuarter = 500000; // default 120 BPM
  const notes = [];
  const openNotes = new Map();
  const channelPrograms = new Map();

  for (const ev of allEvents) {
    const deltaTicks = ev.tick - currentTick;
    if (deltaTicks > 0) {
      currentSec += (deltaTicks / ticksPerQuarter) * (usPerQuarter / 1000000);
      currentTick = ev.tick;
    }

    if (ev.type === 'tempo') {
      usPerQuarter = ev.usPerQuarter;
    } else if (ev.type === 'programChange') {
      channelPrograms.set(ev.channel, ev.program);
    } else if (ev.type === 'noteOn') {
      const key = `${ev.channel}_${ev.pitch}`;
      if (openNotes.has(key)) {
        const prev = openNotes.get(key);
        prev.end = currentSec;
        prev.duration = Math.max(0.01, prev.end - prev.start);
        notes.push(prev);
      }
      const currentTrackName = ev.trackName || '';
      const program = channelPrograms.get(ev.channel);
      const effectiveTrackName = currentTrackName || (program === undefined && ev.channel === 1 ? 'vocals' : '');
      const family = resolveInstrumentFamily(program, ev.channel === 9, effectiveTrackName);

      openNotes.set(key, {
        pitch: ev.pitch,
        start: Number(currentSec.toFixed(4)),
        velocity: ev.velocity,
        channel: ev.channel,
        track: family,
        program: program !== undefined ? program : null,
        trackName: currentTrackName
      });
    } else if (ev.type === 'noteOff') {
      const key = `${ev.channel}_${ev.pitch}`;
      if (openNotes.has(key)) {
        const note = openNotes.get(key);
        openNotes.delete(key);
        note.end = Number(currentSec.toFixed(4));
        note.duration = Number(Math.max(0.01, note.end - note.start).toFixed(4));
        notes.push(note);
      }
    }
  }

  // Close any remaining active notes
  for (const [key, note] of openNotes.entries()) {
    note.end = Number(Math.max(currentSec, note.start + 0.1).toFixed(4));
    note.duration = Number((note.end - note.start).toFixed(4));
    notes.push(note);
  }

  notes.sort((a, b) => (a.start - b.start) || (a.pitch - b.pitch));

  // Partition notes into dynamic tracks
  const tracks = {
    keys: [],
    vocals: [],
    drums: []
  };

  for (const n of notes) {
    const family = n.track || 'piano';
    if (!tracks[family]) {
      tracks[family] = [];
    }
    tracks[family].push(n);

    // Backward compatibility: map piano/keys to tracks.keys
    if (family === 'piano' || family === 'keys') {
      if (family !== 'keys') {
        tracks.keys.push(n);
      }
    }
  }

  let minPitch = 48;
  let maxPitch = 84;
  let duration = 0;

  if (notes.length > 0) {
    minPitch = notes.reduce((min, n) => (n.pitch < min ? n.pitch : min), notes[0].pitch);
    maxPitch = notes.reduce((max, n) => (n.pitch > max ? n.pitch : max), notes[0].pitch);
    duration = notes.reduce((max, n) => (n.end > max ? n.end : max), 0);
  }

  return {
    notes,
    tracks,
    duration: Number(duration.toFixed(3)),
    minPitch,
    maxPitch,
    totalNotes: notes.length
  };
}

