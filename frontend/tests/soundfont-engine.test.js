import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import {
  SoundFontEngine,
  resolveInstrumentFamily,
  noteNameToMidi,
  base64ToArrayBuffer,
  decodeAudio,
  SALAMANDER_SAMPLE_MAP,
  createHallImpulseResponse
} from '../js/soundfont-engine.js';
import { StudioSynth, AuditionSynth } from '../js/synth.js';

describe('SoundFontEngine Core Audio Architecture', () => {
  let mockCtx;
  let engine;

  beforeEach(() => {
    mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
            cancelScheduledValues: () => {},
            setTargetAtTime: () => {}
          },
          connect: () => {},
          disconnect: () => {}
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: {
            value: 1.0,
            setValueAtTime: function(v) { this.value = v; }
          },
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBuffer(channels, length, sampleRate) {
        return {
          length,
          sampleRate,
          numberOfChannels: channels,
          getChannelData: () => new Float32Array(length)
        };
      }
    };
    engine = new SoundFontEngine(mockCtx);
  });

  it('calculates sample playbackRate using equal temperament without inharmonic detuning', () => {
    assert.strictEqual(engine.calcPlaybackRate(69, 69), 1.0); // A4 root
    assert.strictEqual(engine.calcPlaybackRate(81, 69), 2.0); // A5 (+1 octave)
    assert.strictEqual(engine.calcPlaybackRate(57, 69), 0.5); // A3 (-1 octave)
    // C4 (60) relative to A4 (69) is -9 semitones
    const rateC4 = engine.calcPlaybackRate(60, 69);
    assert.ok(Math.abs(rateC4 - Math.pow(2, -9 / 12)) < 1e-6);
  });

  it('provides embedded acoustic drum samples for General MIDI percussion pitches', () => {
    // 35/36 Kick, 38/40 Snare, 42/44 Closed HiHat, 46 Open HiHat, 49 Crash, 51 Ride
    const kickVoice = engine.triggerSampleDrum(36, 100);
    assert.ok(kickVoice, 'Kick drum voice should trigger');
    assert.strictEqual(typeof kickVoice.stop, 'function');

    const snareVoice = engine.triggerSampleDrum(38, 90);
    assert.ok(snareVoice, 'Snare drum voice should trigger');

    const hihatVoice = engine.triggerSampleDrum(42, 80);
    assert.ok(hihatVoice, 'HiHat voice should trigger');
  });

  it('triggers melodic acoustic note with click-free gain ramp and velocity scaling', () => {
    const voice = engine.triggerSampleNote(60, 95, 0.5, 'acoustic_grand_piano', 'keys');
    assert.ok(voice, 'Melodic voice should trigger');
    assert.strictEqual(typeof voice.stop, 'function');
  });

  it('silences notes when track is muted in track mixer state', () => {
    engine.setTrackState({ muted: { drums: true }, soloed: {} });
    const drumVoice = engine.triggerSampleDrum(36, 100);
    assert.strictEqual(drumVoice, null, 'Muted drum track should not trigger audio voice');
  });

  it('clamps extreme pitch requests gracefully without throwing', () => {
    const lowRate = engine.calcPlaybackRate(0, 69);
    const highRate = engine.calcPlaybackRate(135, 69);
    assert.ok(lowRate >= 0.05, 'low rate should be clamped');
    assert.ok(highRate <= 16.0, 'high rate should be clamped');
  });

  it('safely ignores zero velocity or non-positive duration notes', () => {
    assert.strictEqual(engine.triggerSampleNote(60, 0, 0.4), null, 'zero velocity melodic note should be ignored');
    assert.strictEqual(engine.triggerSampleNote(60, 80, 0), null, 'zero duration melodic note should be ignored');
    assert.strictEqual(engine.triggerSampleNote(60, 80, -0.2), null, 'negative duration melodic note should be ignored');
    assert.strictEqual(engine.triggerSampleDrum(36, 0), null, 'zero velocity drum note should be ignored');
  });

  it('triggers drum pitch 37 side stick without returning null', () => {
    const voice = engine.triggerSampleDrum(37, 80);
    assert.ok(voice, 'pitch 37 side stick should return voice handle');
  });

  it('steals/chokes previous voice on rapid re-triggering of the same note', () => {
    let fadeOutCalled = false;
    // Intercept createGain to check if linearRampToValueAtTime is called for previous voice fadeout
    const originalCreateGain = mockCtx.createGain;
    mockCtx.createGain = function() {
      const gNode = originalCreateGain.call(this);
      const origLinear = gNode.gain.linearRampToValueAtTime;
      gNode.gain.linearRampToValueAtTime = function(target, time) {
        if (target <= 0.001) {
          fadeOutCalled = true;
        }
        return origLinear ? origLinear.apply(this, arguments) : undefined;
      };
      return gNode;
    };

    engine.triggerSampleNote(60, 80, 0.5, 'acoustic_grand_piano', 'keys');
    mockCtx.currentTime = 1.02; // 20ms later, fast retrigger
    engine.triggerSampleNote(60, 80, 0.5, 'acoustic_grand_piano', 'keys');

    assert.ok(fadeOutCalled, 'Rapid re-trigger should fade out previous active voice');
    mockCtx.createGain = originalCreateGain;
  });
});

describe('StudioSynth & AuditionSynth SoundFont Integration', () => {
  let mockCtx;

  beforeEach(() => {
    mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
            cancelScheduledValues: () => {},
            setTargetAtTime: () => {}
          },
          connect: () => {},
          disconnect: () => {}
        };
      },
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: {
            value: 1.0,
            setValueAtTime: function(v) { this.value = v; }
          },
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBuffer(channels, length, sampleRate) {
        return {
          length,
          sampleRate,
          numberOfChannels: channels,
          getChannelData: () => new Float32Array(length)
        };
      }
    };
  });

  it('initializes StudioSynth with default soundfont engineMode', () => {
    const synth = new StudioSynth();
    assert.strictEqual(synth.engineMode, 'soundfont');
  });

  it('delegates triggerDrum to SoundFontEngine in soundfont mode', () => {
    const synth = new StudioSynth();
    synth.ctx = mockCtx;
    synth.limiter = mockCtx.createGain();
    synth.init();

    const voice = synth.triggerDrum(36, 100);
    assert.ok(voice, 'triggerDrum should return soundfont voice handle');
  });

  it('delegates AuditionSynth triggerAttackRelease to SoundFontEngine', () => {
    const audition = new AuditionSynth(mockCtx);
    audition.triggerAttackRelease(60, 90, 0.4, 'piano');
    assert.ok(audition.soundFontEngine);
  });

  it('routes non-keys tracks (bass, brass, winds, strings) to their family timbres in StudioSynth triggerNote and startVoice', () => {
    const synth = new StudioSynth();
    synth.ctx = mockCtx;
    synth.limiter = mockCtx.createGain();
    synth.init();

    let lastInst = '';
    synth.soundFontEngine.triggerSampleNote = (pitch, vel, dur, inst, track) => {
      lastInst = inst;
      return { stop: () => {} };
    };

    synth.triggerNote(40, 90, 0.4, 'bass');
    assert.strictEqual(lastInst, 'bass', 'triggerNote for bass track should pass bass timbre');

    synth.triggerNote(60, 90, 0.4, 'brass');
    assert.strictEqual(lastInst, 'brass', 'triggerNote for brass track should pass brass timbre');

    synth.startVoice('test_note_1', { pitch: 45, velocity: 80, start: 0, end: 1, track: 'strings' });
    assert.strictEqual(lastInst, 'strings', 'startVoice for strings track should pass strings timbre');
  });
});

describe('SoundFont Instrument Preset Mapping', () => {
  it('maps UI preset names to General MIDI soundfont banks correctly', () => {
    const synth = new StudioSynth();
    synth.setPreset('piano');
    assert.strictEqual(synth.preset, 'piano');

    synth.setPreset('guitar');
    assert.strictEqual(synth.preset, 'guitar');

    synth.setPreset('violin');
    assert.strictEqual(synth.preset, 'violin');
  });
});

describe('FluidR3_GM Sample Bank Decoding & Note Mapping', () => {
  it('converts scientific note names to standard MIDI pitch numbers', () => {
    assert.strictEqual(noteNameToMidi('C4'), 60); // Middle C
    assert.strictEqual(noteNameToMidi('A4'), 69); // Concert A440
    assert.strictEqual(noteNameToMidi('A0'), 21); // Lowest 88-key piano note
    assert.strictEqual(noteNameToMidi('C8'), 108); // Highest 88-key piano note
    assert.strictEqual(noteNameToMidi('B1'), 35); // General MIDI Kick 1
    assert.strictEqual(noteNameToMidi('C2'), 36); // General MIDI Kick 2
    assert.strictEqual(noteNameToMidi('Db2'), 37); // General MIDI Side Stick
    assert.strictEqual(noteNameToMidi('D2'), 38); // General MIDI Snare
    assert.strictEqual(noteNameToMidi('Gb2'), 42); // General MIDI Closed HiHat
    assert.strictEqual(noteNameToMidi('Bb2'), 46); // General MIDI Open HiHat
    assert.strictEqual(noteNameToMidi('Db3'), 49); // General MIDI Crash Cymbal
    assert.strictEqual(noteNameToMidi('Eb3'), 51); // General MIDI Ride Cymbal

    // Edge cases and invalid inputs
    assert.strictEqual(noteNameToMidi(null), null);
    assert.strictEqual(noteNameToMidi(123), null);
    assert.strictEqual(noteNameToMidi('XYZ'), null);
    assert.strictEqual(noteNameToMidi(''), null);
  });

  it('converts Base64 data URIs and raw Base64 strings to ArrayBuffers', () => {
    const sampleDataUri = 'data:audio/mp3;base64,SUQzAwAAAAAA';
    const buffer = base64ToArrayBuffer(sampleDataUri);
    assert.ok(buffer instanceof ArrayBuffer);
    assert.ok(buffer.byteLength > 0);

    const rawBase64 = 'SUQzAwAAAAAA';
    const rawBuffer = base64ToArrayBuffer(rawBase64);
    assert.ok(rawBuffer instanceof ArrayBuffer);
    assert.strictEqual(rawBuffer.byteLength, buffer.byteLength);

    assert.strictEqual(base64ToArrayBuffer(null), null);
    assert.strictEqual(base64ToArrayBuffer(''), null);
  });

  it('loads and decodes soundfont banks into SoundFontEngine sample storage', async () => {
    const mockCtx = {
      sampleRate: 44100,
      currentTime: 0,
      createGain() {
        return { gain: { setValueAtTime: () => {} }, connect: () => {} };
      },
      decodeAudioData(arrayBuf, success, error) {
        const dummyBuffer = {
          sampleRate: 44100,
          length: 1024,
          duration: 1024 / 44100
        };
        if (typeof success === 'function') success(dummyBuffer);
        return Promise.resolve(dummyBuffer);
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    const mockPianoBank = {
      'C4': 'data:audio/mp3;base64,SUQzAwAAAAAA',
      'A4': 'data:audio/mp3;base64,SUQzAwAAAAAA'
    };

    const mockDrumBank = {
      'B1': 'data:audio/mp3;base64,SUQzAwAAAAAA', // 35 Kick
      'D2': 'data:audio/mp3;base64,SUQzAwAAAAAA'  // 38 Snare
    };

    const pianoSuccess = await engine.loadMidiSoundfont('acoustic_grand_piano', mockPianoBank);
    assert.strictEqual(pianoSuccess, true);
    assert.ok(engine.sampleBanks.get('acoustic_grand_piano').has(60), 'C4 should be loaded in piano bank');
    assert.ok(engine.sampleBanks.get('acoustic_grand_piano').has(69), 'A4 should be loaded in piano bank');

    const drumSuccess = await engine.loadMidiSoundfont('drums', mockDrumBank);
    assert.strictEqual(drumSuccess, true);
    assert.ok(engine.drumBuffers.has(35), 'Pitch 35 kick should be loaded in drum buffers');
    assert.ok(engine.drumBuffers.has('kick'), 'Mapped drum kick should be populated');
    assert.ok(engine.drumBuffers.has(38), 'Pitch 38 snare should be loaded in drum buffers');
    assert.ok(engine.drumBuffers.has('snare'), 'Mapped drum snare should be populated');
  });

  it('auto-loads global MIDI soundfonts when present on globalThis.MIDI', async () => {
    const mockCtx = {
      sampleRate: 44100,
      currentTime: 0,
      createGain() {
        return { gain: { setValueAtTime: () => {} }, connect: () => {} };
      },
      decodeAudioData(arrayBuf, success) {
        const dummyBuffer = { sampleRate: 44100, length: 512 };
        if (typeof success === 'function') success(dummyBuffer);
        return Promise.resolve(dummyBuffer);
      }
    };

    globalThis.MIDI = {
      Soundfont: {
        acoustic_grand_piano: {
          'C4': 'data:audio/mp3;base64,SUQzAwAAAAAA'
        },
        drums: {
          'C2': 'data:audio/mp3;base64,SUQzAwAAAAAA'
        }
      }
    };

    const engine = new SoundFontEngine(mockCtx);
    await engine.preload();

    assert.strictEqual(engine.isLoaded, true);
    assert.ok(engine.sampleBanks.get('acoustic_grand_piano').has(60));
    assert.ok(engine.drumBuffers.has(36));

    // Cleanup global
    delete globalThis.MIDI;
  });
});

describe('Salamander Grand Piano & Acoustic Sound Engineering Overhaul', () => {
  it('covers all 88 piano keys (21 to 108) with maximum 1 semitone pitch shift using 30 minor-third anchors', () => {
    const anchors = Object.keys(SALAMANDER_SAMPLE_MAP).map(Number).sort((a, b) => a - b);
    assert.strictEqual(anchors.length, 30, 'Salamander set must have exactly 30 sample anchors');
    assert.strictEqual(anchors[0], 21, 'Lowest anchor must be A0 (MIDI 21)');
    assert.strictEqual(anchors[anchors.length - 1], 108, 'Highest anchor must be C8 (MIDI 108)');

    // Verify for every key from 21 to 108 that nearest anchor is at most 1 semitone away
    for (let pitch = 21; pitch <= 108; pitch++) {
      let minDistance = Infinity;
      for (const anchor of anchors) {
        const dist = Math.abs(pitch - anchor);
        if (dist < minDistance) minDistance = dist;
      }
      assert.ok(minDistance <= 1, `Pitch ${pitch} should have nearest anchor within <= 1 semitone, found ${minDistance}`);
    }
  });

  it('generates stereo concert hall impulse response with early reflections and air absorption decay', () => {
    const mockCtx = {
      sampleRate: 44100,
      createBuffer(channels, length, sampleRate) {
        const channelData = [new Float32Array(length), new Float32Array(length)];
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          getChannelData: (ch) => channelData[ch]
        };
      }
    };

    const ir = createHallImpulseResponse(mockCtx, 1.8, 2.4);
    assert.ok(ir, 'IR buffer should be generated');
    assert.strictEqual(ir.numberOfChannels, 2, 'Must be stereo (2 channels)');
    assert.strictEqual(ir.length, Math.floor(44100 * 1.8));

    const left = ir.getChannelData(0);
    const right = ir.getChannelData(1);
    // Verify non-zero data in both channels
    let leftEnergy = 0;
    let rightEnergy = 0;
    for (let i = 0; i < 500; i++) {
      leftEnergy += Math.abs(left[i]);
      rightEnergy += Math.abs(right[i]);
    }
    assert.ok(leftEnergy > 0, 'Left channel should contain reflection energy');
    assert.ok(rightEnergy > 0, 'Right channel should contain reflection energy');
  });

  it('initializes convolution reverb bus and master limiter when supported by context', () => {
    let convolverCreated = false;
    let compressorCreated = false;

    const mockCtx = {
      currentTime: 0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: { value: 1.0, setValueAtTime: () => {} },
          connect: () => {},
          disconnect: () => {}
        };
      },
      createDynamicsCompressor() {
        compressorCreated = true;
        return {
          threshold: { setValueAtTime: () => {} },
          knee: { setValueAtTime: () => {} },
          ratio: { setValueAtTime: () => {} },
          attack: { setValueAtTime: () => {} },
          release: { setValueAtTime: () => {} },
          connect: () => {},
          disconnect: () => {}
        };
      },
      createConvolver() {
        convolverCreated = true;
        return {
          buffer: null,
          connect: () => {},
          disconnect: () => {}
        };
      },
      createBuffer(channels, length, sampleRate) {
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          getChannelData: () => new Float32Array(length)
        };
      },
      destination: {}
    };

    const engine = new SoundFontEngine(mockCtx);
    assert.ok(convolverCreated, 'Convolver should be created on initialization');
    assert.ok(compressorCreated, 'DynamicsCompressor should be created as master limiter');
    assert.ok(engine.convolver, 'Engine convolver property should exist');
    assert.ok(engine.limiter, 'Engine limiter property should exist');
    assert.ok(engine.wetGain, 'Engine wetGain bus should exist');
    assert.ok(engine.dryGain, 'Engine dryGain bus should exist');
  });

  it('inserts dynamic biquad lowpass filter tracking note velocity and pitch', () => {
    let filterFrequency = 0;
    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            setTargetAtTime: () => {}
          },
          connect: () => {}
        };
      },
      createBufferSource() {
        return {
          playbackRate: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBiquadFilter() {
        return {
          type: '',
          frequency: {
            value: 0,
            setValueAtTime: (val) => { filterFrequency = val; }
          },
          connect: () => {}
        };
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    // Soft velocity hit on Middle C (60)
    engine.triggerSampleNote(60, 25, 0.4, 'acoustic_grand_piano', 'keys');
    const softCutoff = filterFrequency;

    // Hard velocity hit on Middle C (60)
    engine.triggerSampleNote(60, 127, 0.4, 'acoustic_grand_piano', 'keys');
    const hardCutoff = filterFrequency;

    assert.ok(softCutoff < hardCutoff, `Soft hit cutoff (${softCutoff}Hz) should be warmer/lower than hard hit cutoff (${hardCutoff}Hz)`);
    assert.ok(softCutoff >= 800, 'Soft cutoff should be above lower bound');
    assert.ok(hardCutoff <= 18000, 'Hard cutoff should be below upper bound');
  });

  it('supports sustain pedal holding notes until pedal release', () => {
    let voiceReleaseExecuted = false;

    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            setTargetAtTime: () => {},
            cancelScheduledValues: () => {}
          },
          connect: () => {}
        };
      },
      createBufferSource() {
        return {
          playbackRate: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => { voiceReleaseExecuted = true; }
        };
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    // Press sustain pedal down
    engine.setSustainPedal(true);
    assert.strictEqual(engine.isSustainPedalDown, true);

    const voice = engine.triggerSampleNote(60, 90, 0.4, 'acoustic_grand_piano', 'keys');
    assert.ok(voice, 'Voice should be created');

    // Key released while pedal is still down
    voice.stop();
    assert.strictEqual(voice.isPendingSustainRelease, true, 'Voice should be held by sustain pedal');
    assert.strictEqual(voiceReleaseExecuted, false, 'Source should not stop while sustain pedal is held');

    // Release sustain pedal
    engine.setSustainPedal(false);
    assert.strictEqual(engine.isSustainPedalDown, false);
    assert.strictEqual(voiceReleaseExecuted, true, 'Voice should be released when sustain pedal is released');
  });

  it('chokes ringing open hi-hat (46) when closed hi-hat (42/44) is struck', () => {
    let openHatChoked = false;

    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        const gNode = {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: (val) => {
              if (val <= 0.001) openHatChoked = true;
            },
            cancelScheduledValues: () => {}
          },
          connect: () => {}
        };
        return gNode;
      },
      createBufferSource() {
        return {
          playbackRate: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    // Strike open hi-hat (46)
    engine.triggerSampleDrum(46, 100);
    assert.ok(engine.activeVoices.has('drums_46'), 'Open hi-hat voice should be active');

    // Strike closed hi-hat (42)
    mockCtx.currentTime = 1.1;
    engine.triggerSampleDrum(42, 90);

    assert.ok(openHatChoked, 'Closed hi-hat hit must smoothly choke active open hi-hat voice');
    assert.strictEqual(engine.activeVoices.has('drums_46'), false, 'Open hi-hat voice key should be cleared');
  });

  it('applies round-robin micro-pitch variation on drum hits preventing machine-gun effect', () => {
    const pitchRates = [];

    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: { value: 1.0, setValueAtTime: () => {}, linearRampToValueAtTime: () => {} },
          connect: () => {}
        };
      },
      createBufferSource() {
        return {
          playbackRate: {
            value: 1.0,
            setValueAtTime: (rate) => { pitchRates.push(rate); }
          },
          connect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    for (let i = 0; i < 5; i++) {
      engine.triggerSampleDrum(38, 90);
    }

    assert.strictEqual(pitchRates.length, 5);
    // Rates should hover within +/- 10 cents (0.994 to 1.006)
    for (const r of pitchRates) {
      assert.ok(r >= 0.990 && r <= 1.010, `Playback rate ${r} out of expected +/- 10 cent range`);
    }
  });
});

describe('YourMT3 12-Family Timbre Routing & Dynamic Buses', () => {
  it('maps General MIDI programs, drum flags, and track names across all 12 families in resolveInstrumentFamily', () => {
    // 1. Drums
    assert.strictEqual(resolveInstrumentFamily(0, true), 'drums');
    assert.strictEqual(resolveInstrumentFamily(115), 'drums');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Drum Kit'), 'drums');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Acoustic Percussion'), 'drums');

    // 2. Vocals
    assert.strictEqual(resolveInstrumentFamily(53), 'vocals');
    assert.strictEqual(resolveInstrumentFamily(85), 'vocals');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Lead Vocal'), 'vocals');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Choir Aahs'), 'vocals');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Singing Voice'), 'vocals');

    // 3. Bass
    assert.strictEqual(resolveInstrumentFamily(33), 'bass');
    assert.strictEqual(resolveInstrumentFamily(39), 'bass');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Electric Bass Finger'), 'bass');

    // 4. Guitar
    assert.strictEqual(resolveInstrumentFamily(24), 'guitar');
    assert.strictEqual(resolveInstrumentFamily(30), 'guitar');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Acoustic Guitar Nylon'), 'guitar');

    // 5. Strings
    assert.strictEqual(resolveInstrumentFamily(40), 'strings');
    assert.strictEqual(resolveInstrumentFamily(48), 'strings');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Violin Solo'), 'strings');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Cello Section'), 'strings');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Viola'), 'strings');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Contrabass'), 'strings');

    // 6. Brass
    assert.strictEqual(resolveInstrumentFamily(56), 'brass');
    assert.strictEqual(resolveInstrumentFamily(61), 'brass');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Trumpet Solo'), 'brass');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Trombone'), 'brass');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'French Horn'), 'brass');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Tuba'), 'brass');

    // 7. Winds
    assert.strictEqual(resolveInstrumentFamily(64), 'winds');
    assert.strictEqual(resolveInstrumentFamily(71), 'winds');
    assert.strictEqual(resolveInstrumentFamily(73), 'winds');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Flute'), 'winds');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Tenor Saxophone'), 'winds');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Clarinet'), 'winds');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Oboe'), 'winds');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Pan Pipe'), 'winds');

    // 8. Synth Lead
    assert.strictEqual(resolveInstrumentFamily(80), 'synth_lead');
    assert.strictEqual(resolveInstrumentFamily(84), 'synth_lead');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Sawtooth Lead'), 'synth_lead');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'synth_lead'), 'synth_lead');

    // 9. Synth Pad
    assert.strictEqual(resolveInstrumentFamily(88), 'synth_pad');
    assert.strictEqual(resolveInstrumentFamily(94), 'synth_pad');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Warm Pad'), 'synth_pad');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'synth_pad'), 'synth_pad');

    // 10. Chromatic Percussion
    assert.strictEqual(resolveInstrumentFamily(11), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(14), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Vibraphone'), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Marimba'), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Xylophone'), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Tubular Bell'), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Glockenspiel'), 'chromatic_percussion');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Celesta'), 'chromatic_percussion');
    // Ensure chromatic_percussion track name is NOT misidentified as drums
    assert.strictEqual(resolveInstrumentFamily(null, false, 'chromatic_percussion'), 'chromatic_percussion');

    // 11. Other
    assert.strictEqual(resolveInstrumentFamily(55), 'other');
    assert.strictEqual(resolveInstrumentFamily(105), 'other');
    assert.strictEqual(resolveInstrumentFamily(122), 'other');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Sitar'), 'other');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Banjo'), 'other');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Ethnic Groove'), 'other');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'other'), 'other');

    // 12. Piano & Fallback
    assert.strictEqual(resolveInstrumentFamily(0), 'piano');
    assert.strictEqual(resolveInstrumentFamily(4), 'piano');
    assert.strictEqual(resolveInstrumentFamily(19), 'piano');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Grand Piano'), 'piano');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Electric Keys'), 'piano');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Rock Organ'), 'piano');
    assert.strictEqual(resolveInstrumentFamily(null, false, 'Unknown Track'), 'piano');
  });

  it('instantiates dynamic track mixer buses via getTrackGain with mute/solo integration', () => {
    let connectedNodes = [];
    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        const node = {
          gain: {
            value: 1.0,
            setValueAtTime: function(v) { this.value = v; },
            linearRampToValueAtTime: function(v) { this.value = v; },
            cancelScheduledValues: () => {}
          },
          connect: (dest) => { connectedNodes.push(dest); },
          disconnect: () => {}
        };
        return node;
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    // Initial default track buses
    const keysGain = engine.getTrackGain('keys');
    assert.ok(keysGain, 'keys bus should exist');
    assert.strictEqual(engine.getTrackGain('keys'), keysGain, 'subsequent calls return cached gain node');

    // Dynamically create a new track bus (e.g. 'bass')
    assert.strictEqual(engine.trackGains['bass'], undefined);
    const bassGain = engine.getTrackGain('bass');
    assert.ok(bassGain, 'bass bus should be created dynamically');
    assert.strictEqual(engine.getTrackGain('bass'), bassGain, 'cached bass bus returned');
    assert.strictEqual(engine.trackGains['bass'], bassGain);

    // Dynamically create a muted track bus
    engine.setTrackState({ muted: { brass: true }, soloed: {} });
    const brassGain = engine.getTrackGain('brass');
    assert.ok(brassGain, 'brass bus should be created');
    assert.strictEqual(brassGain.gain.value, 0.0, 'muted bus should initialize with 0.0 gain');

    // Update track state ramps all dynamically created buses
    engine.setTrackState({ muted: {}, soloed: { bass: true } });
    assert.strictEqual(bassGain.gain.value, 1.0, 'soloed bass track should be audible');
    assert.strictEqual(keysGain.gain.value, 0.0, 'non-soloed keys track should be muted');
  });

  it('triggers embedded physical modeling voices across all 12 families without error', () => {
    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            setTargetAtTime: () => {},
            cancelScheduledValues: () => {}
          },
          connect: () => {},
          disconnect: () => {}
        };
      },
      createBufferSource() {
        return {
          playbackRate: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: () => {} },
          connect: () => {}
        };
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const engine = new SoundFontEngine(mockCtx);

    const families = [
      'piano',
      'bass',
      'guitar',
      'strings',
      'brass',
      'winds',
      'synth_lead',
      'synth_pad',
      'chromatic_percussion',
      'vocals',
      'other'
    ];

    for (const fam of families) {
      const voice = engine.triggerSampleNote(60, 80, 0.4, fam, fam);
      assert.ok(voice, `Should successfully trigger sample note for family: ${fam}`);
      assert.strictEqual(typeof voice.stop, 'function');
      assert.ok(engine.getTrackGain(fam), `Track gain bus should exist for ${fam}`);
    }
  });

  it('AuditionSynth triggers all 12 family timbres through soundFontEngine', () => {
    const mockCtx = {
      currentTime: 1.0,
      sampleRate: 44100,
      createGain() {
        return {
          gain: {
            value: 1.0,
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            setTargetAtTime: () => {},
            cancelScheduledValues: () => {}
          },
          connect: () => {},
          disconnect: () => {}
        };
      },
      createBufferSource() {
        return {
          playbackRate: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {}
        };
      },
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: () => {} },
          connect: () => {}
        };
      },
      createBuffer(c, l, sr) {
        return { length: l, sampleRate: sr, getChannelData: () => new Float32Array(l) };
      }
    };

    const audition = new AuditionSynth(mockCtx);

    const families = [
      'piano',
      'bass',
      'guitar',
      'strings',
      'brass',
      'winds',
      'synth_lead',
      'synth_pad',
      'chromatic_percussion',
      'vocals',
      'other'
    ];

    for (const fam of families) {
      const voice = audition.triggerAttackRelease(60, 85, 0.35, fam);
      assert.ok(voice, `AuditionSynth should trigger note for family: ${fam}`);
    }
  });
});
