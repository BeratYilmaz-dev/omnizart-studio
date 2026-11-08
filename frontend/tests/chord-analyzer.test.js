import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeChords,
  detectChordFromPitches,
  pitchToNoteName,
  extractTempoMap,
} from '../js/chord-analyzer.js';

describe('Harmonic & Beat Grid Engine (chord-analyzer)', () => {
  describe('detectChordFromPitches', () => {
    it('detects C Major triad (C4, E4, G4)', () => {
      // 60 = C4, 64 = E4, 67 = G4
      const result = detectChordFromPitches([60, 64, 67]);
      assert.strictEqual(result.symbol, 'C');
      assert.strictEqual(result.root, 'C');
      assert.strictEqual(result.quality, 'maj');
    });

    it('detects A Minor triad (A3, C4, E4)', () => {
      // 57 = A3, 60 = C4, 64 = E4
      const result = detectChordFromPitches([57, 60, 64]);
      assert.strictEqual(result.symbol, 'Am');
      assert.strictEqual(result.root, 'A');
      assert.strictEqual(result.quality, 'min');
    });

    it('detects G Dominant 7th (G3, B3, D4, F4)', () => {
      // 55 = G3, 59 = B3, 62 = D4, 65 = F4
      const result = detectChordFromPitches([55, 59, 62, 65]);
      assert.strictEqual(result.symbol, 'G7');
      assert.strictEqual(result.root, 'G');
      assert.strictEqual(result.quality, '7');
    });

    it('detects F Major 7th (F3, A3, C4, E4)', () => {
      // 53 = F3, 57 = A3, 60 = C4, 64 = E4
      const result = detectChordFromPitches([53, 57, 60, 64]);
      assert.strictEqual(result.symbol, 'Fmaj7');
      assert.strictEqual(result.root, 'F');
      assert.strictEqual(result.quality, 'maj7');
    });

    it('detects D Minor 7th (D4, F4, A4, C5)', () => {
      // 62 = D4, 65 = F4, 69 = A4, 72 = C5
      const result = detectChordFromPitches([62, 65, 69, 72]);
      assert.strictEqual(result.symbol, 'Dm7');
      assert.strictEqual(result.root, 'D');
      assert.strictEqual(result.quality, 'min7');
    });

    it('detects inversions (e.g., C/E first inversion)', () => {
      // Lowest pitch is E3 (52), notes are E3, G3, C4 (60)
      const result = detectChordFromPitches([52, 55, 60]);
      assert.strictEqual(result.root, 'C');
      assert.strictEqual(result.bass, 'E');
      assert.strictEqual(result.symbol, 'C/E');
    });

    it('detects suspended chords (Gsus4: G, C, D)', () => {
      // 55 = G3, 60 = C4, 62 = D4
      const result = detectChordFromPitches([55, 60, 62]);
      assert.strictEqual(result.symbol, 'Gsus4');
      assert.strictEqual(result.root, 'G');
    });

    it('handles empty pitch array gracefully', () => {
      const result = detectChordFromPitches([]);
      assert.strictEqual(result.symbol, '-');
      assert.strictEqual(result.root, null);
    });
  });

  describe('analyzeChords over temporal measures', () => {
    it('analyzes a multi-bar chord progression', () => {
      // 120 BPM, 4/4 meter = 2.0s per measure.
      // Measure 1: C Major (0.0s - 2.0s)
      // Measure 2: G Major (2.0s - 4.0s)
      // Measure 3: A Minor (4.0s - 6.0s)
      // Measure 4: F Major (6.0s - 8.0s)
      const notes = [
        // Bar 1: C (60, 64, 67)
        { pitch: 60, startTime: 0.0, endTime: 1.9, velocity: 80 },
        { pitch: 64, startTime: 0.0, endTime: 1.9, velocity: 80 },
        { pitch: 67, startTime: 0.0, endTime: 1.9, velocity: 80 },
        // Bar 2: G (55, 59, 62)
        { pitch: 55, startTime: 2.0, endTime: 3.9, velocity: 80 },
        { pitch: 59, startTime: 2.0, endTime: 3.9, velocity: 80 },
        { pitch: 62, startTime: 2.0, endTime: 3.9, velocity: 80 },
        // Bar 3: Am (57, 60, 64)
        { pitch: 57, startTime: 4.0, endTime: 5.9, velocity: 80 },
        { pitch: 60, startTime: 4.0, endTime: 5.9, velocity: 80 },
        { pitch: 64, startTime: 4.0, endTime: 5.9, velocity: 80 },
        // Bar 4: F (53, 57, 60)
        { pitch: 53, startTime: 6.0, endTime: 7.9, velocity: 80 },
        { pitch: 57, startTime: 6.0, endTime: 7.9, velocity: 80 },
        { pitch: 60, startTime: 6.0, endTime: 7.9, velocity: 80 },
      ];

      const progression = analyzeChords(notes, { bpm: 120, beatsPerBar: 4 });
      assert.strictEqual(progression.length, 4);
      assert.strictEqual(progression[0].measure, 1);
      assert.strictEqual(progression[0].symbol, 'C');
      assert.strictEqual(progression[1].measure, 2);
      assert.strictEqual(progression[1].symbol, 'G');
      assert.strictEqual(progression[2].measure, 3);
      assert.strictEqual(progression[2].symbol, 'Am');
      assert.strictEqual(progression[3].measure, 4);
      assert.strictEqual(progression[3].symbol, 'F');
    });

    it('filters out drum track notes from pitch calculation', () => {
      const notes = [
        // Drums on channel 10 / track 'drums'
        { pitch: 36, startTime: 0.0, endTime: 0.5, velocity: 100, track: 'drums' },
        { pitch: 38, startTime: 0.5, endTime: 1.0, velocity: 100, track: 'drums' },
        // Pitch notes
        { pitch: 60, startTime: 0.0, endTime: 1.9, velocity: 80, track: 'keys' },
        { pitch: 64, startTime: 0.0, endTime: 1.9, velocity: 80, track: 'keys' },
        { pitch: 67, startTime: 0.0, endTime: 1.9, velocity: 80, track: 'keys' },
      ];

      const progression = analyzeChords(notes, { bpm: 120 });
      assert.strictEqual(progression[0].symbol, 'C');
    });
  });

  describe('extractTempoMap', () => {
    it('returns default 120 BPM when note distribution is uniform or empty', () => {
      const tempo = extractTempoMap([]);
      assert.strictEqual(tempo.bpm, 120);
      assert.strictEqual(tempo.beatsPerBar, 4);
    });

    it('estimates BPM from rhythmic onset periodicities', () => {
      // Notes every 0.5 seconds = 120 BPM
      const notes = [
        { startTime: 0.0 },
        { startTime: 0.5 },
        { startTime: 1.0 },
        { startTime: 1.5 },
        { startTime: 2.0 },
        { startTime: 2.5 },
      ];
      const tempo = extractTempoMap(notes);
      assert.strictEqual(Math.round(tempo.bpm), 120);
    });
  });
});

