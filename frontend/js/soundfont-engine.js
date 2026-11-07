/**
 * SoundFontEngine — High-Fidelity Client-Side Sampled Playback Engine
 * 
 * Delivers MuseScore / Studio-grade acoustic audio in 100% Equal Temperament (A440):
 * - Alexander Holm Salamander Grand Piano (Yamaha C5) sample set across 30 minor-third anchors (A0-C8)
 * - Punchy real acoustic Drum Kit one-shots with round-robin humanization & hi-hat choke groups
 * - Click-free voice lifecycle: 3ms attack ramp, pitch-aware release envelope, dynamic velocity curve
 * - Key-tracking and velocity-driven dynamic biquad lowpass filtering (warm felt to bright strike)
 * - Algorithmic stereo convolution reverb (warm concert hall impulse response) & master compressor limiter
 * - Sustain pedal state support and anti-click voice stealing with 5ms ramp-down
 * - Multi-track DAW mixer integration with click-free 5ms Mute/Solo gain ramps
 * - Immediate offline fallback via embedded acoustic physical-modeled buffers
 */

import { isTrackAudible } from './api-client.js';

export const YOURMT3_FAMILIES = [
  'drums',
  'vocals',
  'bass',
  'guitar',
  'strings',
  'brass',
  'winds',
  'synth_lead',
  'synth_pad',
  'chromatic_percussion',
  'other',
  'piano'
];

/**
 * Maps General MIDI programs (0-127), is_drum flag, or track names into
 * the 12 canonical YourMT3 instrument families.
 *
 * @param {number|null} program 0..127
 * @param {boolean} isDrum
 * @param {string} trackName
 * @returns {string} One of YOURMT3_FAMILIES
 */
export function resolveInstrumentFamily(program = null, isDrum = false, trackName = '') {
  let prog = null;
  if (typeof program === 'number' && !isNaN(program)) {
    prog = Math.round(program);
  } else if (typeof program === 'string' && program.trim() !== '' && !isNaN(Number(program))) {
    prog = Math.round(Number(program));
  }

  const name = (typeof trackName === 'string' ? trackName : '').toLowerCase();

  // 1. drums: if isDrum === true or program in 112..119 or trackName includes 'drum' or 'percussion' (unless chromatic)
  const isDrumsProgram = prog !== null && prog >= 112 && prog <= 119;
  const isDrumsName = name.includes('drum') || (name.includes('percussion') && !name.includes('chromatic'));
  if (isDrum === true || isDrumsProgram || isDrumsName) {
    return 'drums';
  }

  // 2. vocals: if program in [52, 53, 54, 85, 91, 100, 101] or trackName includes 'vocal', 'voice', 'sing', 'choir'
  const isVocalsProgram = prog !== null && [52, 53, 54, 85, 91, 100, 101].includes(prog);
  const isVocalsName = name.includes('vocal') || name.includes('voice') || name.includes('sing') || name.includes('choir');
  if (isVocalsProgram || isVocalsName) {
    return 'vocals';
  }

  // 3. bass: if program in 32..39 or trackName includes 'bass' (unless 'contra' which is contrabass / strings)
  const isBassProgram = prog !== null && prog >= 32 && prog <= 39;
  const isBassName = name.includes('bass') && !name.includes('contra');
  if (isBassProgram || isBassName) {
    return 'bass';
  }

  // 4. guitar: if program in 24..31 or trackName includes 'guitar'
  const isGuitarProgram = prog !== null && prog >= 24 && prog <= 31;
  const isGuitarName = name.includes('guitar');
  if (isGuitarProgram || isGuitarName) {
    return 'guitar';
  }

  // 5. strings: if program in 40..51 or trackName includes 'string', 'violin', 'viola', 'cello', 'contra'
  const isStringsProgram = prog !== null && prog >= 40 && prog <= 51;
  const isStringsName = name.includes('string') || name.includes('violin') || name.includes('viola') || name.includes('cello') || name.includes('contra');
  if (isStringsProgram || isStringsName) {
    return 'strings';
  }

  // 6. brass: if program in 56..63 or trackName includes 'brass', 'trumpet', 'trombone', 'tuba', 'horn'
  const isBrassProgram = prog !== null && prog >= 56 && prog <= 63;
  const isBrassName = name.includes('brass') || name.includes('trumpet') || name.includes('trombone') || name.includes('tuba') || name.includes('horn');
  if (isBrassProgram || isBrassName) {
    return 'brass';
  }

  // 7. winds: if program in 64..79 or trackName includes 'wind', 'sax', 'flute', 'clarinet', 'oboe', 'pipe'
  const isWindsProgram = prog !== null && prog >= 64 && prog <= 79;
  const isWindsName = name.includes('wind') || name.includes('sax') || name.includes('flute') || name.includes('clarinet') || name.includes('oboe') || name.includes('pipe');
  if (isWindsProgram || isWindsName) {
    return 'winds';
  }

  // 8. synth_lead: if program in 80..87 or trackName includes 'lead'
  const isLeadProgram = prog !== null && prog >= 80 && prog <= 87;
  const isLeadName = name.includes('lead');
  if (isLeadProgram || isLeadName) {
    return 'synth_lead';
  }

  // 9. synth_pad: if program in 88..95 or trackName includes 'pad'
  const isPadProgram = prog !== null && prog >= 88 && prog <= 95;
  const isPadName = name.includes('pad');
  if (isPadProgram || isPadName) {
    return 'synth_pad';
  }

  // 10. chromatic_percussion: if program in 8..15 or trackName includes 'vibraphone', 'marimba', 'xylophone', 'bell', 'glockenspiel', 'celesta'
  const isChromProgram = prog !== null && prog >= 8 && prog <= 15;
  const isChromName = name.includes('vibraphone') || name.includes('marimba') || name.includes('xylophone') || name.includes('bell') || name.includes('glockenspiel') || name.includes('celesta') || name.includes('chromatic');
  if (isChromProgram || isChromName) {
    return 'chromatic_percussion';
  }

  // 11. other: if program in 55, 96..111, 120..127 or trackName includes 'sitar', 'banjo', 'ethnic', 'other'
  const isOtherProgram = prog !== null && (prog === 55 || (prog >= 96 && prog <= 111) || (prog >= 120 && prog <= 127));
  const isOtherName = name.includes('sitar') || name.includes('banjo') || name.includes('ethnic') || name === 'other';
  if (isOtherProgram || isOtherName) {
    return 'other';
  }

  // 12. piano: if program in 0..7, 16..23 or trackName includes 'piano', 'key', 'organ' (default fallback)
  const isPianoProgram = prog !== null && ((prog >= 0 && prog <= 7) || (prog >= 16 && prog <= 23));
  const isPianoName = name.includes('piano') || name.includes('key') || name.includes('organ');
  if (isPianoProgram || isPianoName) {
    return 'piano';
  }

  return 'piano';
}

export const MIDI_DRUM_MAP = {
  35: 'kick',
  36: 'kick',
  37: 'side_stick',
  38: 'snare',
  40: 'snare',
  41: 'tom_low',
  42: 'hihat_closed',
  43: 'tom_low',
  44: 'pedal_hihat',
  45: 'tom_mid',
  46: 'hihat_open',
  47: 'tom_mid',
  48: 'tom_high',
  49: 'crash',
  50: 'tom_high',
  51: 'ride',
};

/**
 * 30 Alexander Holm Salamander Grand Piano (Yamaha C5) sample anchors.
 * Minor-third intervals guarantee maximum pitch shift is <= 1 semitone across 88 keys.
 */
export const SALAMANDER_SAMPLE_MAP = {
  21: 'A0.mp3',
  24: 'C1.mp3',
  27: 'Ds1.mp3',
  30: 'Fs1.mp3',
  33: 'A1.mp3',
  36: 'C2.mp3',
  39: 'Ds2.mp3',
  42: 'Fs2.mp3',
  45: 'A2.mp3',
  48: 'C3.mp3',
  51: 'Ds3.mp3',
  54: 'Fs3.mp3',
  57: 'A3.mp3',
  60: 'C4.mp3',
  63: 'Ds4.mp3',
  66: 'Fs4.mp3',
  69: 'A4.mp3',
  72: 'C5.mp3',
  75: 'Ds5.mp3',
  78: 'Fs5.mp3',
  81: 'A5.mp3',
  84: 'C6.mp3',
  87: 'Ds6.mp3',
  90: 'Fs6.mp3',
  93: 'A6.mp3',
  96: 'C7.mp3',
  99: 'Ds7.mp3',
  102: 'Fs7.mp3',
  105: 'A7.mp3',
  108: 'C8.mp3'
};

export const DRUM_SAMPLE_MAP = {
  35: 'kick.mp3',
  36: 'kick.mp3',
  37: 'snare.mp3',
  38: 'snare.mp3',
  40: 'snare.mp3',
  41: 'tom3.mp3',
  42: 'hihat.mp3',
  43: 'tom3.mp3',
  44: 'hihat.mp3',
  45: 'tom2.mp3',
  46: 'hihat.mp3',
  47: 'tom2.mp3',
  48: 'tom1.mp3',
  49: 'hihat.mp3',
  50: 'tom1.mp3',
  51: 'hihat.mp3'
};

/**
 * Convert standard scientific pitch notation to MIDI note number.
 * e.g. "C4" -> 60, "A0" -> 21, "B1" -> 35, "Db2" -> 37, "C8" -> 108
 */
export function noteNameToMidi(noteName) {
  if (typeof noteName !== 'string') return null;
  const match = noteName.match(/^([A-Ga-g])([b#]?)(-?\d+)$/);
  if (!match) return null;
  const letter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = parseInt(match[3], 10);
  const letterPitches = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pitch = letterPitches[letter];
  if (accidental === '#') pitch += 1;
  else if (accidental === 'b') pitch -= 1;
  return (octave + 1) * 12 + pitch;
}

/**
 * Convert Base64 or Data URI string to ArrayBuffer.
 */
export function base64ToArrayBuffer(base64OrDataUri) {
  if (!base64OrDataUri || typeof base64OrDataUri !== 'string') return null;
  let base64 = base64OrDataUri;
  const commaIdx = base64.indexOf(',');
  if (commaIdx >= 0) {
    base64 = base64.slice(commaIdx + 1);
  }
  base64 = base64.trim();
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(base64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  if (typeof atob === 'function') {
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
  }
  return null;
}

/**
 * Decode audio ArrayBuffer using Web Audio API decodeAudioData.
 * Gracefully handles callback and promise-based implementations.
 */
export async function decodeAudio(ctx, arrayBuffer) {
  if (!ctx || typeof ctx.decodeAudioData !== 'function' || !arrayBuffer) return null;
  return new Promise((resolve) => {
    try {
      const res = ctx.decodeAudioData(
        arrayBuffer,
        (decoded) => resolve(decoded),
        (_) => resolve(null)
      );
      if (res && typeof res.then === 'function') {
        res.then(resolve).catch(() => resolve(null));
      }
    } catch (_) {
      resolve(null);
    }
  });
}

/**
 * Load an AudioBuffer from an audio file URL using fetch.
 */
export async function loadAudioBufferFromUrl(ctx, url) {
  if (!ctx || !url || typeof fetch !== 'function') return null;
  try {
    const res = await fetch(url);
    if (!res || !res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    return await decodeAudio(ctx, arrayBuf);
  } catch (_) {
    return null;
  }
}

/**
 * Generate a 2-channel stereo concert hall impulse response.
 * Includes discrete early reflections and frequency-dependent late decay (air absorption).
 */
export function createHallImpulseResponse(ctx, duration = 1.8, decay = 2.4) {
  if (!ctx || typeof ctx.createBuffer !== 'function') return null;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.floor(sampleRate * duration);
  try {
    const irBuffer = ctx.createBuffer(2, length, sampleRate);
    const left = irBuffer.getChannelData(0);
    const right = irBuffer.getChannelData(1);

    // Early reflections (ms, gain, pan L/R)
    const earlyReflections = [
      { delayMs: 14, gain: 0.70, panL: 0.8, panR: 0.2 },
      { delayMs: 26, gain: 0.55, panL: 0.2, panR: 0.8 },
      { delayMs: 41, gain: 0.45, panL: 0.7, panR: 0.3 },
      { delayMs: 58, gain: 0.35, panL: 0.3, panR: 0.7 },
      { delayMs: 76, gain: 0.25, panL: 0.5, panR: 0.5 }
    ];

    for (const er of earlyReflections) {
      const idx = Math.floor((er.delayMs / 1000) * sampleRate);
      if (idx < length) {
        left[idx] += er.gain * er.panL;
        right[idx] += er.gain * er.panR;
      }
    }

    // Late diffuse tail with progressive 1-pole lowpass damping (air absorption)
    let lFilter = 0;
    let rFilter = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const env = Math.pow(Math.max(0, 1 - t / duration), decay);
      const whiteL = (Math.random() * 2 - 1);
      const whiteR = (Math.random() * 2 - 1);
      // High frequencies decay faster over time
      const lpAlpha = Math.max(0.12, 0.75 - 0.5 * (t / duration));
      lFilter += lpAlpha * (whiteL - lFilter);
      rFilter += lpAlpha * (whiteR - rFilter);

      left[i] += lFilter * env * 0.32;
      right[i] += rFilter * env * 0.32;
    }

    return irBuffer;
  } catch (_) {
    return null;
  }
}

const _cachedDrumBuffers = new WeakMap();
const _cachedMelodicBuffers = new WeakMap();

/**
 * Generate embedded acoustic drum buffers without white noise or sub-bass sweeps.
 * Uses decaying bandlimited modal physical resonance (wood shell + bronze cymbals).
 */
function createEmbeddedDrumBuffers(ctx) {
  if (!ctx || typeof ctx.createBuffer !== 'function') return new Map();
  if (_cachedDrumBuffers.has(ctx)) return _cachedDrumBuffers.get(ctx);

  const sampleRate = ctx.sampleRate || 44100;
  const drumBuffers = new Map();

  function buildBuffer(durationSec, renderFn) {
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    renderFn(data, sampleRate, length);
    return buffer;
  }

  // 1. Kick (35, 36) - Punchy 64Hz wood/skin resonance (NO 40Hz sub sweep, NO click boom)
  const kickBuf = buildBuffer(0.25, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const f = 64 - 10 * Math.min(1, t / 0.05);
      const env = Math.exp(-18 * t);
      const sample = (Math.sin(2 * Math.PI * f * t) * 0.85 + Math.sin(2 * Math.PI * (f * 1.8) * t) * 0.15) * env;
      data[i] = sample;
    }
  });
  drumBuffers.set('kick', kickBuf);
  drumBuffers.set(35, kickBuf);
  drumBuffers.set(36, kickBuf);

  // 2. Snare (38, 40) - Resonant wood shell (185Hz + 310Hz) + high-frequency wire snap
  const snareBuf = buildBuffer(0.22, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const envBody = Math.exp(-22 * t);
      const envWires = Math.exp(-32 * t);
      const body = (Math.sin(2 * Math.PI * 185 * t) * 0.5 + Math.sin(2 * Math.PI * 310 * t) * 0.3) * envBody;
      const wires = (Math.sin(2 * Math.PI * 1250 * t) * 0.2 +
                     Math.sin(2 * Math.PI * 1920 * t) * 0.2 +
                     Math.sin(2 * Math.PI * 2850 * t) * 0.15 +
                     Math.sin(2 * Math.PI * 4100 * t) * 0.1) * envWires;
      data[i] = body + wires;
    }
  });
  drumBuffers.set('snare', snareBuf);
  drumBuffers.set(38, snareBuf);
  drumBuffers.set(40, snareBuf);
  drumBuffers.set('side_stick', snareBuf);
  drumBuffers.set(37, snareBuf);

  // 3. Closed Hi-Hat (42, 44) - Ultra-crisp bronze cymbal contact (0.06s)
  const hihatClosedBuf = buildBuffer(0.06, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-75 * t);
      const cymbal = (Math.sin(2 * Math.PI * 3820 * t) * 0.35 +
                      Math.sin(2 * Math.PI * 5940 * t) * 0.35 +
                      Math.sin(2 * Math.PI * 8120 * t) * 0.2 +
                      Math.sin(2 * Math.PI * 10450 * t) * 0.1) * env;
      data[i] = cymbal;
    }
  });
  drumBuffers.set('hihat_closed', hihatClosedBuf);
  drumBuffers.set(42, hihatClosedBuf);
  drumBuffers.set(44, hihatClosedBuf);

  // 4. Open Hi-Hat (46) - Shimmering bronze cymbal decay (0.35s)
  const hihatOpenBuf = buildBuffer(0.35, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-12 * t);
      const cymbal = (Math.sin(2 * Math.PI * 3820 * t) * 0.3 +
                      Math.sin(2 * Math.PI * 5940 * t) * 0.3 +
                      Math.sin(2 * Math.PI * 7780 * t) * 0.25 +
                      Math.sin(2 * Math.PI * 9600 * t) * 0.15) * env;
      data[i] = cymbal;
    }
  });
  drumBuffers.set('hihat_open', hihatOpenBuf);
  drumBuffers.set(46, hihatOpenBuf);

  // 5. Crash Cymbal (49) - Rich bronze crash wash (0.65s)
  const crashBuf = buildBuffer(0.65, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-6.5 * t);
      const crash = (Math.sin(2 * Math.PI * 2240 * t) * 0.25 +
                     Math.sin(2 * Math.PI * 3420 * t) * 0.3 +
                     Math.sin(2 * Math.PI * 5130 * t) * 0.25 +
                     Math.sin(2 * Math.PI * 7890 * t) * 0.2) * env;
      data[i] = crash;
    }
  });
  drumBuffers.set('crash', crashBuf);
  drumBuffers.set(49, crashBuf);

  // 6. Ride Cymbal (51) - Focused bronze bell ping (0.55s)
  const rideBuf = buildBuffer(0.55, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-7.5 * t);
      const ride = (Math.sin(2 * Math.PI * 2950 * t) * 0.4 +
                    Math.sin(2 * Math.PI * 4680 * t) * 0.35 +
                    Math.sin(2 * Math.PI * 7200 * t) * 0.25) * env;
      data[i] = ride;
    }
  });
  drumBuffers.set('ride', rideBuf);
  drumBuffers.set(51, rideBuf);

  // 7. Toms (Low 41/43, Mid 45/47, High 48/50)
  const lowTom = buildBuffer(0.3, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      data[i] = Math.sin(2 * Math.PI * 98 * t) * Math.exp(-12 * t);
    }
  });
  drumBuffers.set('tom_low', lowTom);
  drumBuffers.set(41, lowTom);
  drumBuffers.set(43, lowTom);

  const midTom = buildBuffer(0.28, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      data[i] = Math.sin(2 * Math.PI * 135 * t) * Math.exp(-13 * t);
    }
  });
  drumBuffers.set('tom_mid', midTom);
  drumBuffers.set(45, midTom);
  drumBuffers.set(47, midTom);

  const highTom = buildBuffer(0.25, (data, sr, len) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      data[i] = Math.sin(2 * Math.PI * 175 * t) * Math.exp(-14 * t);
    }
  });
  drumBuffers.set('tom_high', highTom);
  drumBuffers.set(48, highTom);
  drumBuffers.set(50, highTom);

  _cachedDrumBuffers.set(ctx, drumBuffers);
  return drumBuffers;
}

/**
 * Generate embedded acoustic melodic instrument buffers across key octaves.
 * Strictly 100% Equal Temperament A440, with natural harmonic roll-off.
 */
function createEmbeddedMelodicBuffers(ctx, instrument = 'acoustic_grand_piano') {
  if (!ctx || typeof ctx.createBuffer !== 'function') return new Map();
  if (!_cachedMelodicBuffers.has(ctx)) {
    _cachedMelodicBuffers.set(ctx, new Map());
  }
  const ctxCache = _cachedMelodicBuffers.get(ctx);
  if (ctxCache.has(instrument)) return ctxCache.get(instrument);

  const sampleRate = ctx.sampleRate || 44100;
  const buffers = new Map();
  const rootPitches = [21, 36, 48, 60, 72, 84, 96, 108];

  const instKey = (instrument || 'acoustic_grand_piano').toLowerCase();

  for (const pitch of rootPitches) {
    const f0 = 440 * Math.pow(2, (pitch - 69) / 12);
  const isSustained = instKey === 'strings' || instKey === 'violin' || instKey === 'winds' || instKey === 'brass' || instKey === 'synth_pad';
  const dur = isSustained ? 3.0 : (pitch < 48 ? 0.8 : (pitch < 72 ? 0.6 : 0.4));
  const length = Math.floor(sampleRate * dur);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sample = 0;

    if (instKey === 'acoustic_grand_piano' || instKey === 'piano') {
      const env = Math.exp((-2.2 - (pitch / 36)) * t);
      sample = (
        Math.sin(2 * Math.PI * f0 * t) * 0.65 +
        Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.22 +
        Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.08 +
        Math.sin(2 * Math.PI * (f0 * 4) * t) * 0.05
      ) * env;
    } else if (instKey === 'bass') {
      // Rich 41Hz-120Hz fundamental with pluck transient and smooth low decay
      const env = Math.exp((-1.6 - (pitch / 48)) * t);
      const pluck = Math.exp(-60 * t) * 0.30 * Math.sin(2 * Math.PI * (f0 * 3.5) * t);
      sample = (
        Math.sin(2 * Math.PI * f0 * t) * 0.70 +
        Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.22 +
        Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.08 +
        pluck
      ) * env;
    } else if (instKey === 'guitar' || instKey === 'acoustic_guitar_nylon') {
      // Plucked string decay
      const env = Math.exp((-3.5 - (pitch / 40)) * t);
      const pluck = Math.exp(-80 * t) * 0.25 * Math.sin(2 * Math.PI * (f0 * 4) * t);
      sample = (
        Math.sin(2 * Math.PI * f0 * t) * 0.65 +
        Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.22 +
        Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.10 +
        Math.sin(2 * Math.PI * (f0 * 5) * t) * 0.03 +
        pluck
      ) * env;
    } else if (instKey === 'strings' || instKey === 'violin') {
      // Warm bowed sustained harmonic envelope with gentle 5.5Hz vibrato
      const vibrato = 1.0 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t);
      const freq = f0 * vibrato;
      const env = t < 0.06 ? (t / 0.06) : Math.exp(-0.35 * (t - 0.06));
      sample = (
        Math.sin(2 * Math.PI * freq * t) * 0.48 +
        Math.sin(2 * Math.PI * (freq * 2) * t) * 0.28 +
        Math.sin(2 * Math.PI * (freq * 3) * t) * 0.16 +
        Math.sin(2 * Math.PI * (freq * 4) * t) * 0.08 +
        Math.sin(2 * Math.PI * (freq * 5) * t) * 0.04 +
        Math.sin(2 * Math.PI * (freq * 6) * t) * 0.02
      ) * env;
      } else if (instKey === 'brass') {
        // Warm horn/brass section overtone resonance
        const env = Math.exp(-1.8 * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.38 +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.28 +
          Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.18 +
          Math.sin(2 * Math.PI * (f0 * 4) * t) * 0.10 +
          Math.sin(2 * Math.PI * (f0 * 5) * t) * 0.06
        ) * env;
      } else if (instKey === 'winds') {
        // Breathy flute/reed acoustic overtone
        const env = Math.exp(-1.6 * t);
        const breath = (Math.sin(2 * Math.PI * 1850 * t) * 0.03 + Math.sin(2 * Math.PI * 3200 * t) * 0.02) * Math.exp(-8 * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.75 +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.15 +
          Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.07 +
          Math.sin(2 * Math.PI * (f0 * 4) * t) * 0.03 +
          breath
        ) * env;
      } else if (instKey === 'chromatic_percussion') {
        // Bright mallet bell ping
        const env = Math.exp((-3.0 - (pitch / 32)) * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.55 +
          Math.sin(2 * Math.PI * (f0 * 2.76) * t) * 0.25 * Math.exp(-5 * t) +
          Math.sin(2 * Math.PI * (f0 * 5.4) * t) * 0.15 * Math.exp(-10 * t) +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.05
        ) * env;
      } else if (instKey === 'synth_lead') {
        // Punchy dual-sawtooth lead
        const env = Math.exp(-1.8 * t);
        const detune = 1.004;
        let saw1 = 0;
        let saw2 = 0;
        for (let h = 1; h <= 6; h++) {
          saw1 += (Math.sin(2 * Math.PI * f0 * h * t) / h);
          saw2 += (Math.sin(2 * Math.PI * f0 * detune * h * t) / h);
        }
        sample = (saw1 * 0.4 + saw2 * 0.4) * 0.5 * env;
      } else if (instKey === 'synth_pad') {
        // Smooth detuned ambient pad
        const env = Math.exp(-1.1 * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.35 +
          Math.sin(2 * Math.PI * (f0 * 1.005) * t) * 0.30 +
          Math.sin(2 * Math.PI * (f0 * 0.995) * t) * 0.25 +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.10
        ) * env;
      } else if (instKey === 'vocals' || instKey === 'choir_aahs') {
        // Vocal formant decay
        const env = Math.exp(-2.2 * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.55 +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.25 +
          Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.15 +
          Math.sin(2 * Math.PI * 800 * t) * 0.05 * Math.exp(-4 * t)
        ) * env;
      } else if (instKey === 'electric_piano') {
        const env = Math.exp((-3.5 - (pitch / 45)) * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.70 +
          Math.sin(2 * Math.PI * (f0 * 7) * t) * 0.15 * Math.exp(-15 * t) +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.15
        ) * env;
      } else {
        // 'other' - default warm pluck/bell
        const env = Math.exp((-2.8 - (pitch / 40)) * t);
        sample = (
          Math.sin(2 * Math.PI * f0 * t) * 0.60 +
          Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.25 +
          Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.15
        ) * env;
      }

      data[i] = Math.max(-1.0, Math.min(1.0, sample));
    }
    buffers.set(pitch, buffer);
  }

  ctxCache.set(instrument, buffers);
  return buffers;
}

export class SoundFontEngine {
  constructor(audioContext = null, destinationNode = null) {
    this.ctx = audioContext;
    this.destination = destinationNode;

    // Track Mixer Buses: keys, drums, vocals
    this.trackGains = {
      keys: null,
      drums: null,
      vocals: null
    };

    this.masterGain = null;
    this.limiter = null;
    this.convolver = null;
    this.wetGain = null;
    this.dryGain = null;

    this.trackState = { muted: {}, soloed: {} };
    this.isSustainPedalDown = false;

    // Sample storage: instrumentName -> Map<pitch, AudioBuffer>
    this.sampleBanks = new Map();
    this.drumBuffers = new Map();
    this.activeVoices = new Map(); // voiceKey -> handle
    this.isLoaded = false;
    this.loadingPromise = null;

    if (this.ctx) {
      this.initBuses();
      this.initEmbeddedBuffers();
      this.autoLoadGlobalSoundfonts();
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        this.preload().catch(() => {});
      }
    }
  }

  initBuses() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime || 0;

    this.masterGain = this.ctx.createGain();
    if (this.masterGain.gain && this.masterGain.gain.setValueAtTime) {
      this.masterGain.gain.setValueAtTime(1.0, now);
    } else if (this.masterGain.gain) {
      this.masterGain.gain.value = 1.0;
    }

    // Master Limiter / DynamicsCompressor to eliminate clipping clicks during polyphony
    if (typeof this.ctx.createDynamicsCompressor === 'function') {
      try {
        this.limiter = this.ctx.createDynamicsCompressor();
        if (this.limiter.threshold && this.limiter.threshold.setValueAtTime) {
          this.limiter.threshold.setValueAtTime(-1.0, now);
          this.limiter.knee.setValueAtTime(10, now);
          this.limiter.ratio.setValueAtTime(12, now);
          this.limiter.attack.setValueAtTime(0.003, now);
          this.limiter.release.setValueAtTime(0.25, now);
        }
        this.masterGain.connect(this.limiter);
        if (this.destination) {
          this.limiter.connect(this.destination);
        } else if (this.ctx.destination) {
          this.limiter.connect(this.ctx.destination);
        }
      } catch (_) {
        this.limiter = null;
      }
    }

    if (!this.limiter) {
      if (this.destination) {
        this.masterGain.connect(this.destination);
      } else if (this.ctx.destination) {
        this.masterGain.connect(this.ctx.destination);
      }
    }

    // Convolution Reverb Bus (Warm 1.8s concert hall IR)
    if (typeof this.ctx.createConvolver === 'function') {
      try {
        this.convolver = this.ctx.createConvolver();
        const ir = createHallImpulseResponse(this.ctx, 1.8, 2.4);
        if (ir) {
          this.convolver.buffer = ir;
        }

        this.wetGain = this.ctx.createGain();
        if (this.wetGain.gain && this.wetGain.gain.setValueAtTime) {
          this.wetGain.gain.setValueAtTime(0.16, now);
        } else if (this.wetGain.gain) {
          this.wetGain.gain.value = 0.16;
        }

        this.convolver.connect(this.wetGain);
        this.wetGain.connect(this.masterGain);

        this.dryGain = this.ctx.createGain();
        if (this.dryGain.gain && this.dryGain.gain.setValueAtTime) {
          this.dryGain.gain.setValueAtTime(0.84, now);
        } else if (this.dryGain.gain) {
          this.dryGain.gain.value = 0.84;
        }
        this.dryGain.connect(this.masterGain);
      } catch (_) {
        this.convolver = null;
        this.wetGain = null;
        this.dryGain = null;
      }
    }

    const tracks = ['keys', 'drums', 'vocals'];
    for (const track of tracks) {
      this.getTrackGain(track);
    }
  }

  /**
   * Return existing GainNode for the track or instantiate one dynamically.
   * Connects to dryGain/convolver or masterGain, sets initial gain based on trackState.
   *
   * @param {string} track Track name or family key (e.g. 'keys', 'drums', 'bass', 'brass')
   * @returns {GainNode|null}
   */
  getTrackGain(track) {
    const trackKey = track || 'keys';
    if (this.trackGains[trackKey]) {
      return this.trackGains[trackKey];
    }
    if (!this.ctx || typeof this.ctx.createGain !== 'function') return null;

    const now = this.ctx.currentTime || 0;
    const g = this.ctx.createGain();
    const audible = this.isTrackAudible(trackKey);
    const targetGain = audible ? 1.0 : 0.0;

    if (g.gain && g.gain.setValueAtTime) {
      g.gain.setValueAtTime(targetGain, now);
    } else if (g.gain) {
      g.gain.value = targetGain;
    }

    if (this.dryGain && this.convolver) {
      g.connect(this.dryGain);
      g.connect(this.convolver);
    } else if (this.masterGain) {
      g.connect(this.masterGain);
    } else if (this.destination) {
      g.connect(this.destination);
    } else if (this.ctx.destination) {
      g.connect(this.ctx.destination);
    }

    this.trackGains[trackKey] = g;
    return g;
  }

  initEmbeddedBuffers() {
    if (!this.ctx) return;
    this.drumBuffers = createEmbeddedDrumBuffers(this.ctx);

    const pianoBank = createEmbeddedMelodicBuffers(this.ctx, 'acoustic_grand_piano');
    this.sampleBanks.set('acoustic_grand_piano', pianoBank);
    this.sampleBanks.set('piano', pianoBank);
  }

  setSustainPedal(isDown) {
    this.isSustainPedalDown = !!isDown;
    if (!this.isSustainPedalDown) {
      const now = this.ctx ? this.ctx.currentTime : 0;
      for (const [key, voice] of this.activeVoices.entries()) {
        if (voice && voice.isPendingSustainRelease) {
          if (typeof voice.executeRelease === 'function') {
            voice.executeRelease(now);
          }
          this.activeVoices.delete(key);
        }
      }
    }
  }

  /**
   * Calculate playbackRate for pitch shifting from a sampled root pitch.
   * Clamped to [0.05, 16.0] to prevent audio hardware underflows/crashes.
   */
  calcPlaybackRate(targetPitch, rootPitch) {
    const semitoneDelta = targetPitch - rootPitch;
    const rate = Math.pow(2, semitoneDelta / 12);
    return Math.max(0.05, Math.min(16.0, rate));
  }

  /**
   * Find nearest root sample pitch in the bank for a requested MIDI note number.
   * Resolves instrument family if unknown and falls back to embedded physical modeling bank.
   */
  findNearestSample(instrument, pitch) {
    const instKey = (instrument || 'piano').toLowerCase();
    let bank = this.sampleBanks.get(instKey);
    if (!bank || bank.size === 0) {
      if (instKey === 'electric_piano' && this.ctx) {
        bank = createEmbeddedMelodicBuffers(this.ctx, 'electric_piano');
        this.sampleBanks.set('electric_piano', bank);
      }
    }
    if (!bank || bank.size === 0) {
      const family = resolveInstrumentFamily(undefined, false, instKey);
      bank = this.sampleBanks.get(family);
      if (!bank || bank.size === 0) {
        if (family === 'strings') bank = this.sampleBanks.get('violin');
        else if (family === 'guitar') bank = this.sampleBanks.get('acoustic_guitar_nylon');
        else if (family === 'vocals') bank = this.sampleBanks.get('choir_aahs');
        else if (family === 'piano') bank = this.sampleBanks.get('acoustic_grand_piano');
      }
      if ((!bank || bank.size === 0) && this.ctx) {
        const targetFamily = family || 'piano';
        bank = createEmbeddedMelodicBuffers(this.ctx, targetFamily);
        this.sampleBanks.set(targetFamily, bank);
        this.sampleBanks.set(instKey, bank);
      }
      if (!bank || bank.size === 0) {
        bank = this.sampleBanks.get('acoustic_grand_piano') || this.sampleBanks.get('piano');
      }
    }
    if (!bank || bank.size === 0) return null;

    let closestPitch = null;
    let minDistance = Infinity;

    for (const samplePitch of bank.keys()) {
      const dist = Math.abs(pitch - samplePitch);
      if (dist < minDistance) {
        minDistance = dist;
        closestPitch = samplePitch;
      }
    }

    if (closestPitch === null) return null;
    return {
      rootPitch: closestPitch,
      buffer: bank.get(closestPitch)
    };
  }

  registerSample(instrument, pitch, audioBuffer) {
    if (!this.sampleBanks.has(instrument)) {
      this.sampleBanks.set(instrument, new Map());
    }
    this.sampleBanks.get(instrument).set(pitch, audioBuffer);
  }

  async loadSalamanderSamples(baseUrl = 'assets/soundfonts/salamander') {
    if (!this.ctx || typeof fetch !== 'function') return false;
    const entries = Object.entries(SALAMANDER_SAMPLE_MAP);
    // Prioritize Middle C (60) outwards so auditioning is ready instantly
    entries.sort((a, b) => Math.abs(Number(a[0]) - 60) - Math.abs(Number(b[0]) - 60));

    const promises = entries.map(async ([pitchStr, fileName]) => {
      const pitch = Number(pitchStr);
      const url = `${baseUrl}/${fileName}`;
      const buffer = await loadAudioBufferFromUrl(this.ctx, url);
      if (buffer) {
        if (!this.sampleBanks.has('acoustic_grand_piano')) {
          this.sampleBanks.set('acoustic_grand_piano', new Map());
        }
        this.sampleBanks.get('acoustic_grand_piano').set(pitch, buffer);
      }
    });

    await Promise.all(promises);
    return true;
  }

  async loadDrumSamples(baseUrl = 'assets/soundfonts/drums') {
    if (!this.ctx || typeof fetch !== 'function') return false;
    const files = [
      { pitch: 36, name: 'kick', file: 'kick.mp3' },
      { pitch: 35, name: 'kick', file: 'kick.mp3' },
      { pitch: 38, name: 'snare', file: 'snare.mp3' },
      { pitch: 40, name: 'snare', file: 'snare.mp3' },
      { pitch: 37, name: 'side_stick', file: 'snare.mp3' },
      { pitch: 42, name: 'hihat_closed', file: 'hihat.mp3' },
      { pitch: 44, name: 'pedal_hihat', file: 'hihat.mp3' },
      { pitch: 46, name: 'hihat_open', file: 'hihat.mp3' },
      { pitch: 48, name: 'tom1', file: 'tom1.mp3' },
      { pitch: 50, name: 'tom_high', file: 'tom1.mp3' },
      { pitch: 45, name: 'tom2', file: 'tom2.mp3' },
      { pitch: 47, name: 'tom_mid', file: 'tom2.mp3' },
      { pitch: 41, name: 'tom3', file: 'tom3.mp3' },
      { pitch: 43, name: 'tom_low', file: 'tom3.mp3' }
    ];

    const uniqueFiles = ['kick.mp3', 'snare.mp3', 'hihat.mp3', 'tom1.mp3', 'tom2.mp3', 'tom3.mp3'];
    const loadedBuffers = new Map();

    await Promise.all(uniqueFiles.map(async (f) => {
      const buf = await loadAudioBufferFromUrl(this.ctx, `${baseUrl}/${f}`);
      if (buf) loadedBuffers.set(f, buf);
    }));

    for (const item of files) {
      const buf = loadedBuffers.get(item.file);
      if (buf) {
        this.drumBuffers.set(item.pitch, buf);
        this.drumBuffers.set(item.name, buf);
      }
    }
    return true;
  }

  autoLoadGlobalSoundfonts() {
    const midiGlobal = (typeof window !== 'undefined' && window.MIDI) ||
                       (typeof globalThis !== 'undefined' && globalThis.MIDI);
    if (!midiGlobal || !midiGlobal.Soundfont) return;

    const loads = [];
    if (midiGlobal.Soundfont.acoustic_grand_piano) {
      loads.push(this.loadMidiSoundfont('acoustic_grand_piano', midiGlobal.Soundfont.acoustic_grand_piano));
    }
    if (midiGlobal.Soundfont.drums) {
      loads.push(this.loadMidiSoundfont('drums', midiGlobal.Soundfont.drums));
    }
    if (loads.length > 0) {
      this.loadingPromise = Promise.all(loads).then(() => {
        this.isLoaded = true;
      });
    }
  }

  async loadMidiSoundfont(instrument, soundfontObj, batchSize = 12) {
    if (!this.ctx || typeof this.ctx.decodeAudioData !== 'function' || !soundfontObj) return false;
    const isDrums = instrument === 'drums' || instrument === 'standard_drum_kit';

    const entries = Object.entries(soundfontObj).map(([noteName, dataUri]) => {
      const pitch = noteNameToMidi(noteName);
      return { noteName, pitch, dataUri };
    }).filter(e => e.pitch !== null);

    entries.sort((a, b) => Math.abs(a.pitch - 60) - Math.abs(b.pitch - 60));

    for (let i = 0; i < entries.length; i += batchSize) {
      const chunk = entries.slice(i, i + batchSize);
      await Promise.all(chunk.map(async (item) => {
        const arrayBuf = base64ToArrayBuffer(item.dataUri);
        if (!arrayBuf) return;
        const audioBuf = await decodeAudio(this.ctx, arrayBuf);
        if (!audioBuf) return;

        if (isDrums) {
          this.drumBuffers.set(item.pitch, audioBuf);
          const mappedName = MIDI_DRUM_MAP[item.pitch];
          if (mappedName) {
            this.drumBuffers.set(mappedName, audioBuf);
          }
        } else {
          if (!this.sampleBanks.has(instrument)) {
            this.sampleBanks.set(instrument, new Map());
          }
          this.sampleBanks.get(instrument).set(item.pitch, audioBuf);
        }
      }));
    }
    return true;
  }

  async preload(instruments = ['acoustic_grand_piano', 'standard_drum_kit']) {
    const tasks = [];
    if (typeof fetch === 'function' && typeof window !== 'undefined') {
      tasks.push(this.loadSalamanderSamples().catch(() => {}));
      tasks.push(this.loadDrumSamples().catch(() => {}));
    }
    this.autoLoadGlobalSoundfonts();
    if (this.loadingPromise) {
      tasks.push(this.loadingPromise);
    }
    await Promise.all(tasks);
    this.isLoaded = true;
  }

  setTrackState(trackState) {
    this.trackState = trackState || { muted: {}, soloed: {} };
    if (!this.ctx) return;
    const now = this.ctx.currentTime || 0;

    for (const [track, gainNode] of Object.entries(this.trackGains)) {
      if (!gainNode || !gainNode.gain) continue;
      const audible = isTrackAudible(track, this.trackState);
      const targetGain = audible ? 1.0 : 0.0;
      try {
        if (gainNode.gain.cancelScheduledValues) {
          gainNode.gain.cancelScheduledValues(now);
          if (gainNode.gain.setValueAtTime) {
            gainNode.gain.setValueAtTime(gainNode.gain.value, now);
          }
        }
        if (gainNode.gain.linearRampToValueAtTime) {
          gainNode.gain.linearRampToValueAtTime(targetGain, now + 0.005);
        } else {
          gainNode.gain.value = targetGain;
        }
      } catch (_) {
        gainNode.gain.value = targetGain;
      }
    }
  }

  setMasterVolume(val) {
    if (this.masterGain && this.ctx) {
      const clamped = Math.max(0, Math.min(1, val));
      const now = this.ctx.currentTime || 0;
      try {
        if (this.masterGain.gain.linearRampToValueAtTime) {
          this.masterGain.gain.linearRampToValueAtTime(clamped, now + 0.02);
        } else {
          this.masterGain.gain.value = clamped;
        }
      } catch (_) {
        this.masterGain.gain.value = clamped;
      }
    }
  }

  isTrackAudible(track) {
    return isTrackAudible(track, this.trackState);
  }

  /**
   * Trigger a clean, punchy acoustic drum sample one-shot.
   * Round-robin micro-pitch (+-10 cents) & micro-velocity (+-3%) humanization.
   * Closed hi-hat (42, 44) automatically chokes ringing open hi-hat (46) smoothly.
   */
  triggerSampleDrum(pitch, velocity = 80, now = null) {
    if (!pitch || velocity <= 0) return null;
    if (!this.ctx) return null;
    if (!this.isTrackAudible('drums')) return null;

    const time = now !== null ? now : (this.ctx.currentTime || 0);

    // Hi-hat choke group: closed hi-hat (42) or pedal hi-hat (44) chokes ringing open hi-hat (46)
    if (pitch === 42 || pitch === 44) {
      const openHatVoice = this.activeVoices.get('drums_46');
      if (openHatVoice) {
        try {
          if (openHatVoice.gainNode && openHatVoice.gainNode.gain) {
            if (openHatVoice.gainNode.gain.cancelScheduledValues) {
              openHatVoice.gainNode.gain.cancelScheduledValues(time);
            }
            if (openHatVoice.gainNode.gain.setValueAtTime) {
              openHatVoice.gainNode.gain.setValueAtTime(openHatVoice.gainNode.gain.value, time);
            }
            if (openHatVoice.gainNode.gain.linearRampToValueAtTime) {
              openHatVoice.gainNode.gain.linearRampToValueAtTime(0.0001, time + 0.005);
            }
          }
          if (openHatVoice.source && typeof openHatVoice.source.stop === 'function') {
            openHatVoice.source.stop(time + 0.006);
          }
        } catch (_) {}
        this.activeVoices.delete('drums_46');
      }
    }

    // Voice stealing / choking for same drum element with smooth 5ms fade
    const voiceKey = `drums_${pitch}`;
    const prevVoice = this.activeVoices.get(voiceKey);
    if (prevVoice) {
      try {
        if (prevVoice.gainNode && prevVoice.gainNode.gain) {
          if (prevVoice.gainNode.gain.cancelScheduledValues) {
            prevVoice.gainNode.gain.cancelScheduledValues(time);
          }
          if (prevVoice.gainNode.gain.setValueAtTime) {
            prevVoice.gainNode.gain.setValueAtTime(prevVoice.gainNode.gain.value, time);
          }
          if (prevVoice.gainNode.gain.linearRampToValueAtTime) {
            prevVoice.gainNode.gain.linearRampToValueAtTime(0.0001, time + 0.005);
          }
        }
        if (prevVoice.source && typeof prevVoice.source.stop === 'function') {
          prevVoice.source.stop(time + 0.006);
        }
      } catch (_) {}
    }

    // Lookup drum sample buffer
    let buf = this.drumBuffers.get(pitch);
    if (!buf) {
      const elementName = MIDI_DRUM_MAP[pitch] || 'snare';
      buf = this.drumBuffers.get(elementName);
    }
    if (!buf) return null;

    const source = this.ctx.createBufferSource();
    source.buffer = buf;

    // Round-robin micro-pitch variation (+-10 cents) to prevent machine-gun effect
    const cents = (Math.random() * 20 - 10);
    const playbackRate = Math.pow(2, cents / 1200);
    try {
      if (source.playbackRate && source.playbackRate.setValueAtTime) {
        source.playbackRate.setValueAtTime(playbackRate, time);
      } else if (source.playbackRate) {
        source.playbackRate.value = playbackRate;
      }
    } catch (_) {}

    // Round-robin micro-velocity variation (+-3%)
    const velVariation = 1.0 + (Math.random() * 0.06 - 0.03);
    const velNorm = Math.min(1.0, Math.max(0.05, (velocity / 127) * velVariation));
    const peakGain = Math.min(0.85, velNorm * 0.75);

    const voiceGain = this.ctx.createGain();
    try {
      if (voiceGain.gain.setValueAtTime) {
        voiceGain.gain.setValueAtTime(0.0001, time);
        if (voiceGain.gain.linearRampToValueAtTime) {
          voiceGain.gain.linearRampToValueAtTime(peakGain, time + 0.002);
        } else {
          voiceGain.gain.value = peakGain;
        }
      } else {
        voiceGain.gain.value = peakGain;
      }
    } catch (_) {
      voiceGain.gain.value = peakGain;
    }

    source.connect(voiceGain);
    const bus = this.getTrackGain('drums') || this.masterGain || this.ctx.destination;
    voiceGain.connect(bus);

    source.start(time);

    const handle = {
      source,
      gainNode: voiceGain,
      stop: (stopTime) => {
        try {
          const sTime = stopTime !== undefined ? stopTime : (this.ctx ? this.ctx.currentTime : 0);
          if (voiceGain.gain.cancelScheduledValues) {
            voiceGain.gain.cancelScheduledValues(sTime);
            if (voiceGain.gain.setValueAtTime) {
              voiceGain.gain.setValueAtTime(voiceGain.gain.value, sTime);
            }
          }
          if (voiceGain.gain.linearRampToValueAtTime) {
            voiceGain.gain.linearRampToValueAtTime(0.0001, sTime + 0.005);
          } else {
            voiceGain.gain.value = 0.0001;
          }
          source.stop(sTime + 0.006);
        } catch (_) {}
      }
    };
    this.activeVoices.set(voiceKey, handle);
    return handle;
  }

  /**
   * Trigger an acoustic melodic note in standard Equal Temperament (A440).
   * - 3ms linear attack ramp kills onset clicks
   * - Dynamic velocity curve: gain = (vel / 127)^1.4 * 0.8
   * - Key-tracking and velocity-driven biquad lowpass filter (1800Hz warm felt to 14000Hz bright strike)
   * - Pitch-aware exponential release envelope (longer bass decay, shorter treble)
   * - Retrigger voice stealing with smooth 5ms fade
   * - Sustain pedal support
   */
  triggerSampleNote(pitch, velocity = 80, duration = 0.4, instrument = 'acoustic_grand_piano', track = 'keys', now = null) {
    if (!pitch || velocity <= 0 || (duration !== undefined && duration <= 0)) return null;
    if (!this.ctx) return null;
    if (!this.isTrackAudible(track)) return null;

    const time = now !== null ? now : (this.ctx.currentTime || 0);
    const dur = Math.max(0.05, duration || 0.4);
    const velNorm = Math.min(1.0, Math.max(0.05, velocity / 127));

    // Voice stealing / choking for same note on same track with smooth 5ms fade
    const voiceKey = `${track}_${pitch}`;
    const prevVoice = this.activeVoices.get(voiceKey);
    if (prevVoice) {
      try {
        const nowTime = time;
        if (prevVoice.gainNode && prevVoice.gainNode.gain) {
          if (prevVoice.gainNode.gain.cancelScheduledValues) {
            prevVoice.gainNode.gain.cancelScheduledValues(nowTime);
          }
          if (prevVoice.gainNode.gain.setValueAtTime) {
            prevVoice.gainNode.gain.setValueAtTime(prevVoice.gainNode.gain.value, nowTime);
          }
          if (prevVoice.gainNode.gain.linearRampToValueAtTime) {
            prevVoice.gainNode.gain.linearRampToValueAtTime(0.0001, nowTime + 0.005);
          }
        }
        if (prevVoice.source && typeof prevVoice.source.stop === 'function') {
          prevVoice.source.stop(nowTime + 0.006);
        }
      } catch (_) {}
    }

    const sampleMatch = this.findNearestSample(instrument, pitch);
    if (!sampleMatch || !sampleMatch.buffer) return null;

    const rate = this.calcPlaybackRate(pitch, sampleMatch.rootPitch);
    const source = this.ctx.createBufferSource();
    source.buffer = sampleMatch.buffer;

    const family = resolveInstrumentFamily(undefined, false, instrument || track);
    const isSustained = family === 'strings' || family === 'winds' || family === 'brass' || family === 'synth_pad';
    if (isSustained && sampleMatch.buffer && sampleMatch.buffer.duration > 0.4) {
      source.loop = true;
      source.loopStart = 0.12;
      source.loopEnd = Math.max(0.3, sampleMatch.buffer.duration - 0.08);
    }

    try {
      if (source.playbackRate && source.playbackRate.setValueAtTime) {
        source.playbackRate.setValueAtTime(rate, time);
      } else if (source.playbackRate) {
        source.playbackRate.value = rate;
      }
    } catch (_) {
      source.playbackRate.value = rate;
    }

    // Dynamic velocity response: power curve for acoustic touch sensitivity
    const peakGain = Math.min(0.85, Math.pow(velNorm, 1.4) * 0.8);
    const voiceGain = this.ctx.createGain();

    // Pitch-aware release duration: bass copper wound strings ring longer than high treble
    const rel = pitch < 48 ? 0.45 : (pitch <= 72 ? 0.28 : 0.16);

    try {
      // 3ms click-free attack
      if (voiceGain.gain.setValueAtTime) {
        voiceGain.gain.setValueAtTime(0.0001, time);
        if (voiceGain.gain.linearRampToValueAtTime) {
          voiceGain.gain.linearRampToValueAtTime(peakGain, time + 0.003);
        } else {
          voiceGain.gain.value = peakGain;
        }
      } else {
        voiceGain.gain.value = peakGain;
      }

      // Smooth decay / release envelope
      if (voiceGain.gain.setTargetAtTime) {
        voiceGain.gain.setTargetAtTime(0.0001, time + dur, rel / 4);
      } else if (voiceGain.gain.linearRampToValueAtTime) {
        voiceGain.gain.linearRampToValueAtTime(0.0001, time + dur + rel);
      }
    } catch (_) {
      voiceGain.gain.value = peakGain;
    }

    // Velocity-tracking and key-tracking lowpass filter (warm felt soft notes, bright hard strikes)
    let filter = null;
    if (typeof this.ctx.createBiquadFilter === 'function') {
      try {
        filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        const baseCutoff = 1800 + (14000 - 1800) * Math.pow(velNorm, 1.2);
        const keyTracking = (pitch - 60) * 35;
        const cutoff = Math.max(800, Math.min(18000, baseCutoff + keyTracking));
        if (filter.frequency.setValueAtTime) {
          filter.frequency.setValueAtTime(cutoff, time);
        } else {
          filter.frequency.value = cutoff;
        }
      } catch (_) {
        filter = null;
      }
    }

    if (filter) {
      source.connect(filter);
      filter.connect(voiceGain);
    } else {
      source.connect(voiceGain);
    }

    const bus = this.getTrackGain(track) || this.masterGain || this.ctx.destination;
    voiceGain.connect(bus);

    source.start(time);
    if (!this.isSustainPedalDown) {
      try {
        source.stop(time + dur + rel + 0.1);
      } catch (_) {}
    }

    const handle = {
      source,
      gainNode: voiceGain,
      filter,
      pitch,
      track,
      isPendingSustainRelease: false,
      executeRelease: (stopTime) => {
        try {
          const sTime = stopTime !== undefined ? stopTime : (this.ctx ? this.ctx.currentTime : 0);
          if (voiceGain.gain.cancelScheduledValues) {
            voiceGain.gain.cancelScheduledValues(sTime);
            if (voiceGain.gain.setValueAtTime) {
              voiceGain.gain.setValueAtTime(voiceGain.gain.value, sTime);
            }
          }
          if (voiceGain.gain.setTargetAtTime) {
            voiceGain.gain.setTargetAtTime(0.0001, sTime, rel / 4);
          } else if (voiceGain.gain.linearRampToValueAtTime) {
            voiceGain.gain.linearRampToValueAtTime(0.0001, sTime + rel);
          } else {
            voiceGain.gain.value = 0.0001;
          }
          source.stop(sTime + rel + 0.05);
        } catch (_) {}
      },
      stop: (stopTime) => {
        if (this.isSustainPedalDown) {
          handle.isPendingSustainRelease = true;
          return;
        }
        handle.executeRelease(stopTime);
        this.activeVoices.delete(voiceKey);
      }
    };

    this.activeVoices.set(voiceKey, handle);
    return handle;
  }
}
