import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  getNoteName,
  isBlackKey,
  TRACK_COLORS,
  TOOLTIP_GLYPHS,
  PianoRoll
} from '../js/pianoroll.js';
import { StudioSynth } from '../js/synth.js';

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

    const expectedFamilies = [
      'piano', 'guitar', 'bass', 'drums', 'strings', 'winds',
      'brass', 'synth_lead', 'synth_pad', 'chromatic_percussion', 'other', 'vocals',
      'keys' // backward-compatibility
    ];

    expectedFamilies.forEach((track) => {
      assert.ok(TRACK_COLORS.dark[track], `dark.${track} must exist`);
      assert.ok(TRACK_COLORS.light[track], `light.${track} must exist`);
      assert.ok(TRACK_COLORS.dark[track].base, `dark.${track}.base must be defined`);
      assert.ok(TRACK_COLORS.dark[track].light, `dark.${track}.light must be defined`);
      assert.ok(TRACK_COLORS.dark[track].border, `dark.${track}.border must be defined`);
      assert.ok(TRACK_COLORS.dark[track].rgb, `dark.${track}.rgb must be defined`);

      assert.ok(TRACK_COLORS.light[track].base, `light.${track}.base must be defined`);
      assert.ok(TRACK_COLORS.light[track].light, `light.${track}.light must be defined`);
      assert.ok(TRACK_COLORS.light[track].border, `light.${track}.border must be defined`);
      assert.ok(TRACK_COLORS.light[track].rgb, `light.${track}.rgb must be defined`);
    });

    // Check specific rgb tokens from specification
    assert.strictEqual(TRACK_COLORS.dark.piano.rgb, '245, 158, 11');
    assert.strictEqual(TRACK_COLORS.dark.guitar.rgb, '16, 185, 129');
    assert.strictEqual(TRACK_COLORS.dark.bass.rgb, '99, 102, 241');
    assert.strictEqual(TRACK_COLORS.dark.drums.rgb, '244, 63, 94');
    assert.strictEqual(TRACK_COLORS.dark.strings.rgb, '139, 92, 246');
    assert.strictEqual(TRACK_COLORS.dark.winds.rgb, '20, 184, 166');
    assert.strictEqual(TRACK_COLORS.dark.brass.rgb, '234, 179, 8');
    assert.strictEqual(TRACK_COLORS.dark.synth_lead.rgb, '236, 72, 153');
    assert.strictEqual(TRACK_COLORS.dark.synth_pad.rgb, '168, 85, 247');
    assert.strictEqual(TRACK_COLORS.dark.chromatic_percussion.rgb, '6, 182, 212');
    assert.strictEqual(TRACK_COLORS.dark.other.rgb, '100, 116, 139');
    assert.strictEqual(TRACK_COLORS.dark.vocals.rgb, '56, 189, 248');

    // Ensure distinct base colors across key instruments
    assert.notStrictEqual(TRACK_COLORS.dark.piano.base, TRACK_COLORS.dark.drums.base);
    assert.notStrictEqual(TRACK_COLORS.dark.piano.base, TRACK_COLORS.dark.guitar.base);
    assert.notStrictEqual(TRACK_COLORS.dark.bass.base, TRACK_COLORS.dark.vocals.base);
  });

  it('provides fallback color token for arbitrary track names', () => {
    const palette = TRACK_COLORS.dark;
    const fallbackColor = palette['arbitrary_unknown_track'] || palette.keys;
    assert.ok(fallbackColor, 'Fallback color must resolve');
    assert.ok(fallbackColor.base);
    assert.ok(fallbackColor.rgb);
  });

  it('defines TOOLTIP_GLYPHS dictionary for all 12 YourMT3 families and keys', () => {
    assert.ok(TOOLTIP_GLYPHS, 'TOOLTIP_GLYPHS must be exported');
    const expected = {
      piano: '🎹 Piano',
      guitar: '🎸 Guitar',
      bass: '🎸 Bass',
      drums: '🥁 Drums',
      strings: '🎻 Strings',
      winds: '🎷 Winds',
      brass: '🎺 Brass',
      synth_lead: '🎛️ Synth Lead',
      synth_pad: '✨ Synth Pad',
      chromatic_percussion: '🔔 Mallet',
      other: '🪕 Other',
      vocals: '🎤 Vocals'
    };

    for (const [family, expectedLabel] of Object.entries(expected)) {
      assert.strictEqual(TOOLTIP_GLYPHS[family], expectedLabel);
    }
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

describe('StudioSynth High-Definition Procedural Acoustic & Drum Engine', () => {
  it('exports MIDI_DRUM_MAP with standard General MIDI drum pitches', async () => {
    const { MIDI_DRUM_MAP } = await import('../js/synth.js');
    assert.ok(MIDI_DRUM_MAP, 'MIDI_DRUM_MAP should be exported');
    assert.strictEqual(MIDI_DRUM_MAP[35], 'kick');
    assert.strictEqual(MIDI_DRUM_MAP[36], 'kick');
    assert.strictEqual(MIDI_DRUM_MAP[38], 'snare');
    assert.strictEqual(MIDI_DRUM_MAP[40], 'snare');
    assert.strictEqual(MIDI_DRUM_MAP[42], 'hihat_closed');
    assert.strictEqual(MIDI_DRUM_MAP[46], 'hihat_open');
    assert.strictEqual(MIDI_DRUM_MAP[49], 'crash');
  });

  it('initializes StudioSynth synchronously with zero external soundfont dependencies', async () => {
    const { StudioSynth } = await import('../js/synth.js');
    const synth = new StudioSynth();
    assert.strictEqual(synth.soundfontsReady, undefined);
    assert.strictEqual(typeof synth.calculatePianoCutoff, 'function');
  });

  it('calculatePianoCutoff calculates dynamic acoustic brightness from velocity', async () => {
    const { StudioSynth } = await import('../js/synth.js');
    const synth = new StudioSynth();
    const softCutoff = synth.calculatePianoCutoff(25);
    const midCutoff = synth.calculatePianoCutoff(75);
    const hardCutoff = synth.calculatePianoCutoff(125);

    assert.ok(softCutoff >= 1200 && softCutoff <= 1800, `soft cutoff ${softCutoff} should be warm`);
    assert.ok(hardCutoff >= 5500 && hardCutoff <= 6600, `hard cutoff ${hardCutoff} should be bright`);
    assert.ok(hardCutoff > midCutoff && midCutoff > softCutoff, 'cutoff must scale monotonically with velocity');
  });

  it('creates dual-layer acoustic piano voice with fundamental and harmonic overtone', async () => {
    const { StudioSynth } = await import('../js/synth.js');
    const synth = new StudioSynth();

    const createdOscs = [];
    const mockAudioContext = {
      currentTime: 1.0,
      sampleRate: 44100,
      createOscillator() {
        const osc = {
          frequency: { setValueAtTime: () => {} },
          detune: { setValueAtTime: (val) => { osc._detune = val; } },
          type: 'sine',
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
        createdOscs.push(osc);
        return osc;
      },
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
            cancelScheduledValues: () => {},
            value: 0.2,
          },
          connect: () => {},
          disconnect: () => {},
        };
      },
      createBiquadFilter() {
        return {
          frequency: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          Q: { setValueAtTime: () => {} },
          type: 'lowpass',
          connect: () => {},
          disconnect: () => {},
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
      },
      createBuffer() {
        return {
          getChannelData: () => new Float32Array(100),
        };
      },
    };

    synth.ctx = mockAudioContext;
    synth.limiter = mockAudioContext.createGain();

    synth.startVoice('keys_60_1.0', { pitch: 60, velocity: 100, track: 'keys' });

    // Must create at least 2 oscillators (Layer 1 Fundamental + Layer 2 Harmonic)
    assert.ok(createdOscs.length >= 2, `expected at least 2 oscillators for dual-layer piano, got ${createdOscs.length}`);
    const voice = synth.activeVoices.get('keys_60_1.0');
    assert.ok(voice, 'active voice should be tracked');
    assert.ok(voice.isDualLayer, 'voice should be marked as isDualLayer acoustic physical model');

    // Test stopVoice cleanly clears voice
    synth.stopVoice('keys_60_1.0', voice);
    assert.strictEqual(synth.activeVoices.has('keys_60_1.0'), false);
  });

  it('calculates inharmonic partial frequencies according to string stiffness formula', () => {
    const synth = new StudioSynth();
    const f0 = 440; // A4

    // Fundamental (n=1) must equal f0 exactly
    assert.strictEqual(synth.calculateInharmonicFreq(f0, 1), f0);

    // Partials (n=2..7) must be sharp of exact integer harmonics (fn > n * f0)
    for (let n = 2; n <= 7; n++) {
      const fn = synth.calculateInharmonicFreq(f0, n);
      const pureHarmonic = n * f0;
      assert.ok(fn > pureHarmonic, `partial ${n} (${fn} Hz) must be sharp of pure harmonic (${pureHarmonic} Hz)`);
      // Ratio fn / pureHarmonic should increase as n increases (higher partials are stiffer)
      const prevRatio = (synth.calculateInharmonicFreq(f0, n - 1) / ((n - 1) * f0));
      const curRatio = fn / pureHarmonic;
      assert.ok(curRatio >= prevRatio, `inharmonicity ratio must increase with partial index n: ${curRatio} >= ${prevRatio}`);
    }
  });

  it('implements pitch-aware key tracking in calculatePianoCutoff', () => {
    const synth = new StudioSynth();
    const vel = 80;

    const bassCutoff = synth.calculatePianoCutoff(vel, 21);   // A0 (27.5 Hz)
    const midCutoff = synth.calculatePianoCutoff(vel, 60);    // C4 (261.63 Hz)
    const trebleCutoff = synth.calculatePianoCutoff(vel, 96); // C7 (2093 Hz)

    assert.ok(trebleCutoff > midCutoff, `treble cutoff (${trebleCutoff}) must be higher than mid (${midCutoff}) to preserve brilliance`);
    assert.ok(midCutoff > bassCutoff, `mid cutoff (${midCutoff}) must be higher than bass (${bassCutoff}) to prevent harsh low-end buzz`);
  });

  it('instantiates full additive partial bank with true unison beating and two-stage decay buses', () => {
    const synth = new StudioSynth();
    const createdOscs = [];
    const detuneValues = [];

    const mockAudioContext = {
      currentTime: 2.0,
      sampleRate: 44100,
      createOscillator() {
        const osc = {
          frequency: { setValueAtTime: () => {} },
          detune: {
            setValueAtTime: (val) => {
              detuneValues.push(val);
              osc._detune = val;
            },
          },
          type: 'sine',
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
        createdOscs.push(osc);
        return osc;
      },
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
            cancelScheduledValues: () => {},
            value: 1.0,
          },
          connect: () => {},
          disconnect: () => {},
        };
      },
      createBiquadFilter() {
        return {
          frequency: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          Q: { setValueAtTime: () => {} },
          type: 'lowpass',
          connect: () => {},
          disconnect: () => {},
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
      },
      createBuffer() {
        return {
          getChannelData: () => new Float32Array(100),
        };
      },
    };

    synth.ctx = mockAudioContext;
    synth.limiter = mockAudioContext.createGain();

    // Trigger Middle C (pitch 60, > 120 Hz, so gets Unison String B)
    synth.startVoice('keys_60_2.0', { pitch: 60, velocity: 90, track: 'keys' });

    const voice = synth.activeVoices.get('keys_60_2.0');
    assert.ok(voice, 'active voice should exist');
    assert.ok(voice.isAdditivePiano, 'voice should be marked as isAdditivePiano');

    // 8 oscillators: String A + String B (unison) + 6 inharmonic partials (n=2..7)
    assert.strictEqual(voice.oscs.length, 8, 'should instantiate 8 sine oscillators for mid/treble piano note');
    assert.strictEqual(voice.buses.length, 3, 'should use 3 decay buses (body, mid, high)');

    // Unison detuning should have occurred (-1.2 and +1.2 cents)
    assert.ok(detuneValues.includes(-1.2), 'should detune String A by -1.2 cents for slow unison beating');
    assert.ok(detuneValues.includes(1.2), 'should detune String B by +1.2 cents for slow unison beating');

    synth.stopVoices();
    assert.strictEqual(synth.activeVoices.size, 0, 'stopVoices should cleanly clear all voices');
  });

  it('triggers physical-modeled drums across GM percussion pitches without errors', () => {
    const synth = new StudioSynth();
    const mockAudioContext = {
      currentTime: 10,
      sampleRate: 44100,
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          disconnect() {},
          start() {},
          stop() {},
        };
      },
      createGain() {
        return {
          gain: {
            setValueAtTime() {},
            linearRampToValueAtTime() {},
            exponentialRampToValueAtTime() {},
            cancelScheduledValues() {},
            value: 0.2,
          },
          connect() {},
          disconnect() {},
        };
      },
      createBiquadFilter() {
        return {
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          Q: { setValueAtTime() {} },
          type: 'lowpass',
          connect() {},
          disconnect() {},
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          connect() {},
          disconnect() {},
          start() {},
          stop() {},
        };
      },
      createBuffer() {
        return {
          getChannelData: () => new Float32Array(100),
        };
      },
    };

    synth.ctx = mockAudioContext;
    synth.limiter = mockAudioContext.createGain();

    // Test Kick (36), Snare (38), Hi-Hat (42), Tom (45), Crash (49)
    const pitches = [36, 38, 42, 45, 49];
    for (const p of pitches) {
      const handle = synth.triggerDrum(p, 90, 10);
      assert.ok(handle, `drum pitch ${p} should return a voice controller`);
      assert.strictEqual(typeof handle.stop, 'function');
      handle.stop(10.1);
    }
  });

  it('triggers vocal voice with LFO vibrato and disconnects cleanly in stopVoices', () => {
    const synth = new StudioSynth();
    let oscCount = 0;
    const mockAudioContext = {
      currentTime: 5,
      sampleRate: 44100,
      createOscillator() {
        oscCount++;
        return {
          type: 'sine',
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          disconnect() {},
          start() {},
          stop() {},
        };
      },
      createGain() {
        return {
          gain: {
            setValueAtTime() {},
            linearRampToValueAtTime() {},
            exponentialRampToValueAtTime() {},
            cancelScheduledValues() {},
            value: 0.2,
          },
          connect() {},
          disconnect() {},
        };
      },
      createBiquadFilter() {
        return {
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          Q: { setValueAtTime() {} },
          type: 'lowpass',
          connect() {},
          disconnect() {},
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          connect() {},
          disconnect() {},
          start() {},
          stop() {},
        };
      },
      createBuffer() {
        return {
          getChannelData: () => new Float32Array(100),
        };
      },
    };

    synth.ctx = mockAudioContext;
    synth.limiter = mockAudioContext.createGain();

    synth.startVoice('vocals_69_0.0', { pitch: 69, velocity: 85, track: 'vocals' });
    const voice = synth.activeVoices.get('vocals_69_0.0');
    assert.ok(voice, 'vocal active voice should exist');
    assert.ok(voice.lfo, 'vocal voice must have vibrato LFO');
    assert.ok(oscCount >= 2, 'vocal voice must have created both audio osc and vibrato LFO osc');

    synth.stopVoices();
    assert.strictEqual(synth.activeVoices.size, 0, 'stopVoices must clear all active voices');
  });
});
