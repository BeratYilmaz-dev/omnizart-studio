import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  getNoteName,
  isBlackKey,
  TRACK_COLORS,
  PianoRoll
} from '../js/pianoroll.js';

describe('PianoRoll Core Helpers & Track Palettes', () => {
  it('correctly maps MIDI numbers to note names with octave offsets', () => {
    assert.strictEqual(getNoteName(60), 'C4');
    assert.strictEqual(getNoteName(69), 'A4');
    assert.strictEqual(getNoteName(21), 'A0');
    assert.strictEqual(getNoteName(108), 'C8');
    assert.strictEqual(getNoteName(61), 'C#4');
    assert.strictEqual(getNoteName(70), 'A#4');
  });

  it('accurately identifies black and white keys on standard keyboard', () => {
    // White keys
    assert.strictEqual(isBlackKey(60), false); // C
    assert.strictEqual(isBlackKey(62), false); // D
    assert.strictEqual(isBlackKey(64), false); // E
    assert.strictEqual(isBlackKey(65), false); // F
    assert.strictEqual(isBlackKey(67), false); // G
    assert.strictEqual(isBlackKey(69), false); // A
    assert.strictEqual(isBlackKey(71), false); // B

    // Black keys
    assert.strictEqual(isBlackKey(61), true); // C#
    assert.strictEqual(isBlackKey(63), true); // D#
    assert.strictEqual(isBlackKey(66), true); // F#
    assert.strictEqual(isBlackKey(68), true); // G#
    assert.strictEqual(isBlackKey(70), true); // A#
  });

  it('defines distinct, accessible track color palettes for dark and light themes', () => {
    assert.ok(TRACK_COLORS.dark, 'dark palette must exist');
    assert.ok(TRACK_COLORS.light, 'light palette must exist');

    ['keys', 'drums', 'vocals'].forEach((track) => {
      assert.ok(TRACK_COLORS.dark[track], `dark.${track} must exist`);
      assert.ok(TRACK_COLORS.light[track], `light.${track} must exist`);
      assert.ok(TRACK_COLORS.dark[track].base, `dark.${track}.base must be defined`);
      assert.ok(TRACK_COLORS.light[track].base, `light.${track}.base must be defined`);
    });

    // Ensure distinct base colors across instruments
    assert.notStrictEqual(TRACK_COLORS.dark.keys.base, TRACK_COLORS.dark.drums.base);
    assert.notStrictEqual(TRACK_COLORS.dark.keys.base, TRACK_COLORS.dark.vocals.base);
    assert.notStrictEqual(TRACK_COLORS.dark.drums.base, TRACK_COLORS.dark.vocals.base);
  });
});

// Minimal DOM canvas mock for Node.js test environment
function createMockCanvas() {
  return {
    getContext: () => ({
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      closePath: () => {},
      roundRect: () => {},
      rect: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      fillText: () => {},
      resetTransform: () => {},
      scale: () => {},
    }),
    getBoundingClientRect: () => ({ width: 800, height: 500 }),
    addEventListener: () => {},
    style: {}
  };
}

describe('PianoRoll Class Interface & Mock Operations', () => {
  it('initializes with default options and meter info', () => {
    const canvas = createMockCanvas();
    const pr = new PianoRoll(canvas, { bpm: 128, timeSignature: '4/4' });

    assert.strictEqual(pr.bpm, 128);
    assert.strictEqual(pr.timeSignature, '4/4');
    assert.strictEqual(pr.minMidi, 48);
    assert.strictEqual(pr.maxMidi, 84);

    const meter = pr.getMeterInfo();
    assert.strictEqual(meter.num, 4);
    assert.strictEqual(meter.den, 4);
    assert.strictEqual(meter.bpm, 128);
    assert.ok(meter.barSec > 0);
  });

  it('supports multi-track notes and calculates pitch bounds', () => {
    const canvas = createMockCanvas();
    const pr = new PianoRoll(canvas);

    const mockNotes = [
      { pitch: 36, start: 0, end: 1, duration: 1, track: 'drums', velocity: 100 },
      { pitch: 60, start: 0, end: 2, duration: 2, track: 'keys', velocity: 80 },
      { pitch: 72, start: 1, end: 3, duration: 2, track: 'vocals', velocity: 90 },
    ];

    pr.setNotes(mockNotes, 5.0);

    assert.strictEqual(pr.notes.length, 3);
    assert.strictEqual(pr.duration, 5.0);
    // Min pitch was 36 (drums), max was 72 (vocals) with padding
    assert.ok(pr.minMidi <= 36);
    assert.ok(pr.maxMidi >= 72);
  });

  it('respects trackState for mute/solo filtering', () => {
    const canvas = createMockCanvas();
    const pr = new PianoRoll(canvas);

    // Default: all audible
    assert.strictEqual(pr.isTrackAudible('keys'), true);
    assert.strictEqual(pr.isTrackAudible('drums'), true);
    assert.strictEqual(pr.isTrackAudible('vocals'), true);

    // Mute drums
    pr.setTrackState({
      muted: { drums: true },
      soloed: {}
    });
    assert.strictEqual(pr.isTrackAudible('keys'), true);
    assert.strictEqual(pr.isTrackAudible('vocals'), true);
    assert.strictEqual(pr.isTrackAudible('drums'), false);

    // Solo vocals
    pr.setTrackState({
      muted: { drums: true },
      soloed: { vocals: true }
    });
    assert.strictEqual(pr.isTrackAudible('vocals'), true);
    assert.strictEqual(pr.isTrackAudible('keys'), false);
    assert.strictEqual(pr.isTrackAudible('drums'), false);
  });

  it('maintains backwards-compatible setViewMode and zoom methods', () => {
    const canvas = createMockCanvas();
    const pr = new PianoRoll(canvas);

    // Should not throw
    pr.setViewMode('unified');
    pr.setViewMode('stacked');

    const origPps = pr.pixelsPerSecond;
    pr.zoom(1);
    assert.ok(pr.pixelsPerSecond > origPps);
    pr.zoom(-1);
    assert.ok(pr.pixelsPerSecond <= origPps * 1.05);

    pr.setPlayhead(2.5);
    assert.strictEqual(pr.playheadTime, 2.5);
  });

  it('supports quantizing notes to rhythm grid, undoing changes, and transposing', () => {
    const canvas = createMockCanvas();
    const pr = new PianoRoll(canvas, { bpm: 120 });
    const notes = [
      { pitch: 60, start: 0.12, duration: 0.48, end: 0.60 },
      { pitch: 64, start: 0.53, duration: 0.45, end: 0.98 }
    ];
    pr.setNotes(notes, 4.0);

    // Initial state
    assert.strictEqual(pr.canUndo(), false);

    // Quantize 1/4 note grid at 120 bpm (gridSec = 0.5s)
    const qResult = pr.quantize(4);
    assert.strictEqual(qResult.success, true);
    assert.strictEqual(pr.canUndo(), true);

    // Notes snapped
    assert.strictEqual(pr.notes[0].start, 0.0);
    assert.strictEqual(pr.notes[1].start, 0.5);

    // Undo returns original positions
    const undone = pr.undo();
    assert.strictEqual(undone, true);
    assert.strictEqual(pr.notes[0].start, 0.12);

    // Transpose +12 semitones (1 octave)
    pr.transpose(12);
    assert.strictEqual(pr.notes[0].pitch, 72);
    assert.strictEqual(pr.notes[1].pitch, 76);

    // Delete note
    pr.selectedNote = pr.notes[0];
    const deleted = pr.deleteSelectedNote();
    assert.ok(deleted);
    assert.strictEqual(pr.notes.length, 1);
    assert.strictEqual(pr.notes[0].pitch, 76);

    // Vertical zoom increases/decreases note height
    const initialH = pr.noteHeight;
    pr.zoomVertical(1);
    assert.ok(pr.noteHeight >= initialH);
    pr.zoomVertical(-1);

    // Clear canvas
    pr.clear();
    assert.strictEqual(pr.notes.length, 0);
  });
});

describe('Metronome Engine & Aksak Rhythm Calculations', () => {
  it('correctly calculates aksak 9/8, 7/8, and 5/8 meter subdivisions', () => {
    const canvas = createMockCanvas();
    const pr = new PianoRoll(canvas, { bpm: 120, timeSignature: '9/8' });
    const meter98 = pr.getMeterInfo();
    assert.deepStrictEqual(meter98.subdivisions, [2, 2, 2, 3]);

    pr.setTimeSignature('7/8');
    const meter78 = pr.getMeterInfo();
    assert.deepStrictEqual(meter78.subdivisions, [2, 2, 3]);

    pr.setTimeSignature('5/8');
    const meter58 = pr.getMeterInfo();
    assert.deepStrictEqual(meter58.subdivisions, [2, 3]);
  });
});
