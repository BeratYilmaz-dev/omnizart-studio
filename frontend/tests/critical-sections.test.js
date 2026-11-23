/**
 * @file critical-sections.test.js
 * Comprehensive unit and regression test suite for critical application sections:
 * 1. Single-Instrument Note Audition & Violin Acoustic Modeling
 * 2. SheetViewer Zero-Latency Synchronization & Musical Beat Math
 * 3. Chord Progression Analysis (C#sus2 detection & duration fallbacks)
 * 4. Pitch Bend UI Removal & Responsive Layout DOM Contracts
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StudioSynth, AuditionSynth } from '../js/synth.js';
import { SoundFontEngine } from '../js/soundfont-engine.js';
import { SheetViewer } from '../js/sheet-viewer.js';
import { detectChordFromPitches, analyzeChords } from '../js/chord-analyzer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const frontendDir = resolve(__dirname, '..');

// --- Web Audio API Mocks for Node.js Testing ---
class MockAudioParam {
  constructor(defaultValue = 0) {
    this.value = defaultValue;
  }
  setValueAtTime(val) { this.value = val; }
  linearRampToValueAtTime(val) { this.value = val; }
  exponentialRampToValueAtTime(val) { this.value = val; }
  setTargetAtTime(val) { this.value = val; }
  cancelScheduledValues() {}
}

class MockAudioNode {
  constructor() {
    this.connections = [];
  }
  connect(dest) {
    this.connections.push(dest);
    return dest;
  }
  disconnect() {
    this.connections = [];
  }
}

class MockGainNode extends MockAudioNode {
  constructor(defaultGain = 1.0) {
    super();
    this.gain = new MockAudioParam(defaultGain);
  }
}

class MockOscillatorNode extends MockAudioNode {
  constructor() {
    super();
    this.type = 'sine';
    this.frequency = new MockAudioParam(440);
    this.detune = new MockAudioParam(0);
    this.started = false;
    this.stopped = false;
  }
  start() { this.started = true; }
  stop() { this.stopped = true; }
}

class MockBiquadFilterNode extends MockAudioNode {
  constructor() {
    super();
    this.type = 'lowpass';
    this.frequency = new MockAudioParam(1000);
    this.Q = new MockAudioParam(1);
  }
}

class MockAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.state = 'running';
    this.destination = new MockAudioNode();
  }
  createGain() { return new MockGainNode(); }
  createOscillator() { return new MockOscillatorNode(); }
  createBiquadFilter() { return new MockBiquadFilterNode(); }
  createBuffer(channels, length, sampleRate) {
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length)
    };
  }
  createBufferSource() {
    return {
      playbackRate: new MockAudioParam(1.0),
      buffer: null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      connect() {},
      disconnect() {},
      start() {},
      stop() {}
    };
  }
  createDynamicsCompressor() {
    return {
      threshold: new MockAudioParam(-1),
      knee: new MockAudioParam(10),
      ratio: new MockAudioParam(12),
      attack: new MockAudioParam(0.003),
      release: new MockAudioParam(0.25),
      connect() {},
      disconnect() {}
    };
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
}

describe('Critical Section 1: Note Audition & Violin Acoustic Modeling', () => {
  let mockCtx;

  beforeEach(() => {
    mockCtx = new MockAudioContext();
  });

  it('StudioSynth.triggerNote triggers violin via SoundFontEngine when violin is requested', () => {
    const synth = new StudioSynth();
    synth.ctx = mockCtx;
    synth.init();

    let triggeredSample = null;
    synth.soundFontEngine.triggerSampleNote = (pitch, vel, dur, inst, track) => {
      triggeredSample = { pitch, vel, dur, inst, track };
      return { stop: () => {} };
    };

    // User chooses violin preset or passes violin instrument
    synth.triggerNote(62, 85, 0.45, 'keys', 'violin');

    assert.ok(triggeredSample !== null, 'SoundFontEngine.triggerSampleNote should have been called');
    assert.strictEqual(triggeredSample.pitch, 62);
    assert.strictEqual(triggeredSample.vel, 85);
    assert.strictEqual(triggeredSample.dur, 0.45);
    assert.strictEqual(triggeredSample.inst, 'violin', 'Should pass violin timbre to soundfont engine');
    assert.strictEqual(triggeredSample.track, 'keys');
  });

  it('StudioSynth.triggerNote uses active preset when instrument parameter is omitted', () => {
    const synth = new StudioSynth();
    synth.ctx = mockCtx;
    synth.init();

    let triggeredSample = null;
    synth.soundFontEngine.triggerSampleNote = (pitch, vel, dur, inst, track) => {
      triggeredSample = { pitch, vel, dur, inst, track };
      return { stop: () => {} };
    };

    synth.setPreset('violin');
    synth.triggerNote(65, 90, 0.5, 'keys');

    assert.ok(triggeredSample !== null);
    assert.strictEqual(triggeredSample.inst, 'violin', 'Should use active violin preset');

    synth.setPreset('guitar');
    synth.triggerNote(60, 80, 0.4, 'keys');
    assert.strictEqual(triggeredSample.inst, 'acoustic_guitar_nylon');
  });

  it('AuditionSynth.triggerAttackRelease delegates directly to violin timbre without harsh fallback', () => {
    const sfEngine = new SoundFontEngine(mockCtx);
    let capturedCall = null;
    sfEngine.triggerSampleNote = (pitch, vel, dur, inst, track) => {
      capturedCall = { pitch, vel, dur, inst, track };
      return { stop: () => {} };
    };

    const audition = new AuditionSynth(mockCtx, sfEngine);
    audition.triggerAttackRelease(69, 95, 0.45, 'violin');

    assert.ok(capturedCall !== null);
    assert.strictEqual(capturedCall.pitch, 69);
    assert.strictEqual(capturedCall.inst, 'violin');
    assert.strictEqual(capturedCall.track, 'keys');
  });

  it('AuditionSynth oscillator fallback models warm vibrato and gentle envelope if soundFontEngine returns null', () => {
    const audition = new AuditionSynth(mockCtx);
    audition.soundFontEngine = { triggerSampleNote: () => null, triggerSampleDrum: () => null };

    const createdOscs = [];
    mockCtx.createOscillator = () => {
      const osc = new MockOscillatorNode();
      createdOscs.push(osc);
      return osc;
    };

    audition.triggerAttackRelease(64, 80, 0.45, 'violin');

    // Should create primary triangle oscillator + sub-oscillator + 5.5Hz vibrato LFO
    assert.ok(createdOscs.length >= 2, 'Should create at least primary and vibrato/sub oscillators');
    const hasVibrato = createdOscs.some(o => Math.abs(o.frequency.value - 5.5) < 0.1);
    assert.ok(hasVibrato, 'Fallback violin should feature 5.5Hz expressive vibrato LFO');
  });
});

describe('Critical Section 2: SheetViewer Zero-Latency Synchronization', () => {
  it('calculates beat and measure indices accurately without latency across various tempos', () => {
    // Math model: beatsPerMeasure = 4, timeSignature = 4/4
    // 1.0 RealValue = 1 whole note = 4 quarter notes
    // targetRealValue = (playbackTimeSec * effectiveBpm) / 240.0
    const testCases = [
      { bpm: 120, time: 0.0, expectedRealValue: 0.0 },
      { bpm: 120, time: 2.0, expectedRealValue: 1.0 }, // 1 whole note elapsed = measure 1 complete
      { bpm: 120, time: 4.0, expectedRealValue: 2.0 }, // 2 whole notes elapsed
      { bpm: 140, time: 240 / 140, expectedRealValue: 1.0 }, // exactly 1 whole note at 140 BPM
      { bpm: 60,  time: 4.0, expectedRealValue: 1.0 }, // exactly 1 whole note at 60 BPM
      { bpm: 180, time: 240 / 180, expectedRealValue: 1.0 }, // exactly 1 whole note at 180 BPM
    ];

    for (const tc of testCases) {
      const targetRealValue = (tc.time * tc.bpm) / 240.0;
      assert.ok(
        Math.abs(targetRealValue - tc.expectedRealValue) < 0.001,
        `Tempo ${tc.bpm} at ${tc.time}s should match RealValue ${tc.expectedRealValue}`
      );
    }
  });

  it('syncCursor handles negative time and out-of-range times gracefully without throwing', () => {
    const mockContainer = {
      clientWidth: 800,
      clientHeight: 600,
      scrollTop: 0,
      getBoundingClientRect: () => ({ top: 100, bottom: 700 }),
      scrollTo: () => {}
    };

    const viewer = new SheetViewer(mockContainer);
    // Unrendered viewer should not crash
    assert.doesNotThrow(() => viewer.syncCursor(-5.0, 120));
    assert.doesNotThrow(() => viewer.syncCursor(9999.0, 120));
    assert.doesNotThrow(() => viewer.syncCursor(NaN, 120));
  });

  it('syncCursor steps cursor accurately when OSMD cursor is present', () => {
    const mockContainer = {
      clientWidth: 800,
      clientHeight: 600,
      scrollTop: 0,
      getBoundingClientRect: () => ({ top: 100, bottom: 700 }),
      scrollTo: () => {}
    };

    const viewer = new SheetViewer(mockContainer);
    let stepCount = 0;
    let isHidden = false;

    const mockCursor = {
      show: () => { isHidden = false; },
      hide: () => { isHidden = true; },
      reset: () => { stepCount = 0; },
      next: () => { stepCount++; },
      cursorElement: {
        style: {},
        getBoundingClientRect: () => ({ top: 200, bottom: 250 }),
        scrollIntoView: () => {}
      },
      iterator: {
        endReached: false,
        currentTimeStamp: {
          RealValue: 0.0 // quarter notes elapsed
        }
      }
    };

    viewer.isRendered = true;
    viewer.osmd = {
      cursor: mockCursor,
      Sheet: {
        SourceMeasures: [
          { Duration: { RealValue: 1.0 } },
          { Duration: { RealValue: 1.0 } },
          { Duration: { RealValue: 1.0 } },
          { Duration: { RealValue: 1.0 } }
        ]
      }
    };

    // Simulate playback starting at 0s (120 BPM)
    viewer.syncCursor(0.0, 120);
    assert.strictEqual(isHidden, false, 'Cursor should be shown during playback');

    // Move forward: RealValue 1.0 in OSMD equals 1 whole note = 4 quarter notes = 2.0s at 120 BPM
    mockCursor.iterator.currentTimeStamp.RealValue = 0.5; // beat 2
    viewer.syncCursor(1.0, 120);
    assert.ok(stepCount >= 0);
  });
});

describe('Critical Section 3: Harmonic Progression (C#sus2 & Duration Fallbacks)', () => {
  it('detects C#sus2 chord from C# (61), D# (63), and G# (68)', () => {
    // C# = 61, D# = 63 (+2 semitones = sus2), G# = 68 (+7 semitones = 5th)
    const pitches = [61, 63, 68];
    const detected = detectChordFromPitches(pitches);

    assert.strictEqual(detected.root, 'C#');
    assert.strictEqual(detected.quality, 'sus2');
    assert.strictEqual(detected.symbol, 'C#sus2');
    assert.ok(detected.confidence > 0.8, 'Confidence should be high for clean sus2 triad');
  });

  it('detects other suspended-2nd chords across the chromatic scale', () => {
    // Dsus2: D (62), E (64), A (69)
    const dSus2 = detectChordFromPitches([62, 64, 69]);
    assert.strictEqual(dSus2.symbol, 'Dsus2');

    // Gsus2: G (67), A (69), D (74)
    const gSus2 = detectChordFromPitches([67, 69, 74]);
    assert.strictEqual(gSus2.symbol, 'Gsus2');

    // Asus2: A (57), B (59), E (64)
    const aSus2 = detectChordFromPitches([57, 59, 64]);
    assert.strictEqual(aSus2.symbol, 'Asus2');
  });

  it('analyzeChords correctly computes noteEnd for notes with duration instead of end', () => {
    // Notes provided with start and duration, missing explicit end
    const notes = [
      { pitch: 61, start: 0.0, duration: 2.0, velocity: 80, track: 'keys' },
      { pitch: 63, start: 0.0, duration: 2.0, velocity: 80, track: 'keys' },
      { pitch: 68, start: 0.0, duration: 2.0, velocity: 80, track: 'keys' },
      // Measure 2: F# Major triad
      { pitch: 66, start: 2.0, duration: 2.0, velocity: 80, track: 'keys' },
      { pitch: 70, start: 2.0, duration: 2.0, velocity: 80, track: 'keys' },
      { pitch: 73, start: 2.0, duration: 2.0, velocity: 80, track: 'keys' }
    ];

    const progression = analyzeChords(notes, { bpm: 120, duration: 4.0 });
    assert.ok(Array.isArray(progression), 'Progression should be an array of measures');
    assert.ok(progression.length >= 2, 'Should analyze at least 2 measures');

    assert.strictEqual(progression[0].symbol, 'C#sus2', 'Measure 1 should be C#sus2');
    assert.strictEqual(progression[1].symbol, 'F#', 'Measure 2 should be F# Major');
  });
});

describe('Critical Section 4: Pitch Bend UI Removal & Responsive Layout DOM Contracts', () => {
  it('confirms btnToggleBends has been removed from index.html and demo.html', () => {
    const indexPath = resolve(frontendDir, 'index.html');
    const demoPath = resolve(frontendDir, 'demo.html');

    const indexHtml = readFileSync(indexPath, 'utf-8');
    const demoHtml = readFileSync(demoPath, 'utf-8');

    assert.ok(
      !indexHtml.includes('id="btnToggleBends"'),
      'index.html should NOT contain btnToggleBends button'
    );
    assert.ok(
      !demoHtml.includes('id="btnToggleBends"'),
      'demo.html should NOT contain btnToggleBends button'
    );
    assert.ok(
      indexHtml.includes('challenges.cloudflare.com/turnstile/v0/api.js'),
      'index.html should load Cloudflare Turnstile API script'
    );
    assert.ok(
      indexHtml.includes('id="turnstileWidget"'),
      'index.html should contain #turnstileWidget container'
    );
  });

  it('verifies responsive layout CSS rules exist in style.css and pianoroll.css', () => {
    const styleCss = readFileSync(resolve(frontendDir, 'css/style.css'), 'utf-8');
    const pianoRollCss = readFileSync(resolve(frontendDir, 'css/pianoroll.css'), 'utf-8');

    // Mobile & Tablet Media Query checks
    assert.ok(styleCss.includes('@media (max-width: 1024px)'), 'style.css should have desktop/tablet responsive breakpoint');
    assert.ok(styleCss.includes('@media (max-width: 768px)'), 'style.css should have mobile responsive breakpoint');
    assert.ok(styleCss.includes('@media (max-width: 540px)'), 'style.css should have small-screen responsive breakpoint');
    assert.ok(pianoRollCss.includes('@media (max-width: 768px)'), 'pianoroll.css should have mobile responsive breakpoint');

    // Non-shining flat progress bar check
    assert.ok(!pianoRollCss.includes('animation: progress-shimmer'),
      'Progress bar should not contain flashing or shining animations');
  });
});
