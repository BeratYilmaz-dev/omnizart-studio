/**
 * @file chord-analyzer.js
 * Algorithmic Harmonic Analysis & Beat Grid Engine.
 * Pure JavaScript pitch-class set template matcher for chord progression detection.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const CHORD_TEMPLATES = [
  { quality: 'maj', label: '', intervals: [0, 4, 7], weight: 1.0 },
  { quality: 'min', label: 'm', intervals: [0, 3, 7], weight: 1.0 },
  { quality: '7', label: '7', intervals: [0, 4, 7, 10], weight: 1.05 },
  { quality: 'maj7', label: 'maj7', intervals: [0, 4, 7, 11], weight: 1.05 },
  { quality: 'min7', label: 'm7', intervals: [0, 3, 7, 10], weight: 1.05 },
  { quality: 'sus4', label: 'sus4', intervals: [0, 5, 7], weight: 0.95 },
  { quality: 'sus2', label: 'sus2', intervals: [0, 2, 7], weight: 0.95 },
  { quality: 'dim', label: 'dim', intervals: [0, 3, 6], weight: 0.9 },
  { quality: 'dim7', label: 'dim7', intervals: [0, 3, 6, 9], weight: 0.95 },
  { quality: 'm7b5', label: 'm7b5', intervals: [0, 3, 6, 10], weight: 0.95 },
  { quality: 'aug', label: 'aug', intervals: [0, 4, 8], weight: 0.9 },
];

/**
 * Convert MIDI pitch number to note name without octave.
 * @param {number} pitch - MIDI note number (0-127)
 * @returns {string} - Note name (e.g., 'C', 'F#')
 */
export function pitchToNoteName(pitch) {
  const p = typeof pitch === 'number' ? pitch : parseInt(pitch, 10);
  if (isNaN(p)) return 'C';
  return NOTE_NAMES[((p % 12) + 12) % 12];
}

/**
 * Detect best matching chord from an array of MIDI pitch numbers or note objects.
 * @param {Array<number|Object>} pitches - Array of MIDI note numbers or note objects
 * @returns {Object} - Detected chord descriptor
 */
export function detectChordFromPitches(pitches) {
  if (!pitches || pitches.length === 0) {
    return {
      symbol: '-',
      root: null,
      quality: null,
      bass: null,
      confidence: 0,
    };
  }

  // Safely extract numeric pitches
  const numericPitches = [];
  for (const item of pitches) {
    if (typeof item === 'number' && !isNaN(item)) {
      numericPitches.push(Math.round(item));
    } else if (item && typeof item === 'object') {
      const p = item.pitch ?? item.midi;
      if (typeof p === 'number' && !isNaN(p)) {
        numericPitches.push(Math.round(p));
      }
    }
  }

  if (numericPitches.length === 0) {
    return {
      symbol: '-',
      root: null,
      quality: null,
      bass: null,
      confidence: 0,
    };
  }

  // Find lowest pitch (bass note)
  let lowestPitch = numericPitches[0];
  for (let i = 1; i < numericPitches.length; i++) {
    if (numericPitches[i] < lowestPitch) lowestPitch = numericPitches[i];
  }
  const bassPc = ((lowestPitch % 12) + 12) % 12;
  const bassName = NOTE_NAMES[bassPc];

  // Build pitch class set and histogram
  const pcSet = new Set();
  const pcCounts = new Array(12).fill(0);
  for (const p of numericPitches) {
    const pc = ((p % 12) + 12) % 12;
    pcSet.add(pc);
    pcCounts[pc] += 1;
  }

  let bestMatch = null;
  let highestScore = -1;

  for (let rootPc = 0; rootPc < 12; rootPc++) {
    const rootName = NOTE_NAMES[rootPc];

    for (const tpl of CHORD_TEMPLATES) {
      // Required pitch classes for this candidate chord
      const expectedPcs = tpl.intervals.map((intv) => (rootPc + intv) % 12);

      let hits = 0;
      for (const epc of expectedPcs) {
        if (pcSet.has(epc)) hits += 1;
      }

      // Penalty for active notes that don't belong to the chord
      let extras = 0;
      for (const pc of pcSet) {
        if (!expectedPcs.includes(pc)) extras += 1;
      }

      const matchRatio = hits / expectedPcs.length;
      const penalty = extras * 0.15;
      let score = (matchRatio - penalty) * tpl.weight;

      // Bonus if lowest note is the root
      if (bassPc === rootPc) {
        score += 0.15;
      }

      if (score > highestScore && hits >= 2) {
        highestScore = score;
        bestMatch = {
          root: rootName,
          quality: tpl.quality,
          label: tpl.label,
          rootPc,
        };
      }
    }
  }

  if (!bestMatch || highestScore <= 0.2) {
    // Single pitch or ambiguous
    const fallbackRoot = NOTE_NAMES[bassPc];
    return {
      symbol: fallbackRoot,
      root: fallbackRoot,
      quality: 'single',
      bass: fallbackRoot,
      confidence: 0.3,
    };
  }

  let symbol = `${bestMatch.root}${bestMatch.label}`;
  if (bassPc !== bestMatch.rootPc) {
    symbol = `${symbol}/${bassName}`;
  }

  return {
    symbol,
    root: bestMatch.root,
    quality: bestMatch.quality,
    bass: bassName,
    confidence: Math.min(1.0, Math.max(0.0, highestScore)),
  };
}

/**
 * Slices musical notes into measures and computes the chord progression.
 * @param {Array<Object>} notes - Array of note objects { pitch, start/startTime, end/endTime, duration, velocity, track }
 * @param {Object} options - Configuration options { bpm: number, beatsPerBar: number, duration: number }
 * @returns {Array<Object>} - Chord progression per measure
 */
export const noteStart = (n) => (n.startTime ?? n.start ?? n.time ?? 0);
export const noteEnd = (n) => (
  n.endTime ??
  n.end ??
  (noteStart(n) + (n.duration || n.durationSec || 0.25))
);

export function analyzeChords(notes, options = {}) {
  if (!notes || notes.length === 0) return [];

  // Exclude non-pitched / drum tracks
  const pitchedNotes = notes.filter((n) => {
    const trk = (n.track || '').toLowerCase();
    return trk !== 'drums' && trk !== 'drum' && trk !== 'percussion';
  });

  if (pitchedNotes.length === 0) return [];

  const bpm = Math.max(30, options.bpm || 120);
  const beatsPerBar = Math.max(1, options.beatsPerBar || 4);
  const barDuration = (60 / bpm) * beatsPerBar;

  let maxEndTime = options.duration || 0;
  for (const n of pitchedNotes) {
    const end = noteEnd(n);
    if (end > maxEndTime) maxEndTime = end;
  }

  const totalBars = Math.max(1, Math.ceil(maxEndTime / barDuration));
  const progression = [];

  for (let barIdx = 0; barIdx < totalBars; barIdx++) {
    const barStart = barIdx * barDuration;
    const barEnd = barStart + barDuration;

    // Collect notes sounding in this bar
    const barPitches = [];
    for (const n of pitchedNotes) {
      if (noteStart(n) < barEnd && noteEnd(n) > barStart) {
        barPitches.push(n.pitch);
      }
    }

    const chord = detectChordFromPitches(barPitches);
    progression.push({
      measure: barIdx + 1,
      startTime: barStart,
      endTime: barEnd,
      symbol: chord.symbol,
      root: chord.root,
      quality: chord.quality,
      bass: chord.bass,
      confidence: chord.confidence,
    });
  }

  return progression;
}

/**
 * Estimates BPM from rhythmic onset intervals across notes.
 * @param {Array<Object>} notes - Note array
 * @returns {Object} - { bpm: number, beatsPerBar: number }
 */
export function extractTempoMap(notes) {
  if (!notes || notes.length < 4) {
    return { bpm: 120, beatsPerBar: 4 };
  }

  const onsets = notes
    .map((n) => noteStart(n))
    .filter((t) => typeof t === 'number')
    .sort((a, b) => a - b);

  const diffs = [];
  for (let i = 1; i < onsets.length; i++) {
    const dt = onsets[i] - onsets[i - 1];
    if (dt >= 0.15 && dt <= 2.0) {
      diffs.push(dt);
    }
  }

  if (diffs.length < 3) {
    return { bpm: 120, beatsPerBar: 4 };
  }

  // Find median interval
  diffs.sort((a, b) => a - b);
  let medianDt = diffs[Math.floor(diffs.length / 2)];

  // Convert to beat range (approx 60 - 180 BPM)
  while (medianDt < 0.33) medianDt *= 2; // if 16th notes, scale to beat
  while (medianDt > 1.0) medianDt /= 2;

  const estimatedBpm = Math.round(60 / medianDt);
  const clampedBpm = Math.min(220, Math.max(60, estimatedBpm));

  return {
    bpm: clampedBpm,
    beatsPerBar: 4,
  };
}

