import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { AudioStemPlayer, AuditionSynth } from '../js/synth.js';

function createMockAudioContext() {
  const gainsCreated = [];
  const sourcesCreated = [];
  const compressorsCreated = [];

  const ctx = {
    currentTime: 10.0,
    sampleRate: 44100,
    state: 'running',
    resume: async () => { ctx.state = 'running'; },
    createGain() {
      const g = {
        gain: {
          value: 1.0,
          setValueAtTime: (val, time) => { g.gain.value = val; },
          setTargetAtTime: (val, time, timeConstant) => {
            g.gain.targetValue = val;
            g.gain.timeConstant = timeConstant;
            g.gain.value = val;
          },
        },
        connect: (dest) => { g._destination = dest; },
        disconnect: () => {},
      };
      gainsCreated.push(g);
      return g;
    },
    createDynamicsCompressor() {
      const c = {
        threshold: { value: -3 },
        knee: { value: 12 },
        ratio: { value: 6 },
        attack: { value: 0.003 },
        release: { value: 0.25 },
        connect: (dest) => { c._destination = dest; },
      };
      compressorsCreated.push(c);
      return c;
    },
    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          value: 440,
          setValueAtTime: (val) => {},
        },
        connect: () => {},
        disconnect: () => {},
        start: () => {},
        stop: () => {},
      };
    },
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: {
          value: 1000,
          setValueAtTime: (val) => {},
          exponentialRampToValueAtTime: (val, time) => {},
        },
        connect: () => {},
        disconnect: () => {},
      };
    },
    createBufferSource() {
      const src = {
        buffer: null,
        playbackRate: { value: 1.0 },
        connect: (dest) => { src._destination = dest; },
        disconnect: () => {},
        start: (when, offset) => {
          src.started = true;
          src.startTime = when;
          src.startOffset = offset;
        },
        stop: (when) => {
          src.stopped = true;
          src.stopTime = when;
          if (src.onended) src.onended();
        },
      };
      sourcesCreated.push(src);
      return src;
    },
    async decodeAudioData(arrayBuffer) {
      return {
        duration: 45.0,
        length: 45 * 44100,
        sampleRate: 44100,
        numberOfChannels: 2,
      };
    },
    destination: { _isDestination: true },
    _gainsCreated: gainsCreated,
    _sourcesCreated: sourcesCreated,
    _compressorsCreated: compressorsCreated,
  };
  return ctx;
}

describe('AudioStemPlayer Synchronized Playback Engine', () => {
  let mockCtx;

  beforeEach(() => {
    mockCtx = createMockAudioContext();
  });

  it('initializes with all 3 track gain nodes and master limiter', () => {
    const player = new AudioStemPlayer(mockCtx);
    assert.strictEqual(player.isLoaded(), false);
    assert.ok(player.trackGains.keys);
    assert.ok(player.trackGains.drums);
    assert.ok(player.trackGains.vocals);
    assert.ok(player.masterGain);
    assert.ok(player.limiter);
  });

  it('loads stems from URLs and decodes audio buffers in parallel', async () => {
    const player = new AudioStemPlayer(mockCtx);

    // Mock global fetch
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      return {
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(1024),
      };
    };

    try {
      const loaded = await player.loadStems({
        keys: 'https://cdn.test/keys.mp3',
        drums: 'https://cdn.test/drums.mp3',
        vocals: 'https://cdn.test/vocals.mp3',
      });
      assert.strictEqual(loaded, true);
      assert.strictEqual(player.isLoaded(), true);
      assert.strictEqual(player.duration, 45.0);
      assert.ok(player.buffers.keys);
      assert.ok(player.buffers.drums);
      assert.ok(player.buffers.vocals);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('synchronizes buffer sources to audio hardware clock on play', async () => {
    const player = new AudioStemPlayer(mockCtx);
    player.buffers.keys = { duration: 30.0 };
    player.buffers.drums = { duration: 30.0 };
    player.duration = 30.0;

    let progressCalls = 0;
    player.play(5.0, (progressSec) => { progressCalls++; });

    assert.strictEqual(player.isPlaying, true);
    assert.strictEqual(mockCtx._sourcesCreated.length, 2);

    const keysSrc = mockCtx._sourcesCreated[0];
    const drumsSrc = mockCtx._sourcesCreated[1];
    assert.strictEqual(keysSrc.started, true);
    assert.strictEqual(drumsSrc.started, true);
    assert.strictEqual(keysSrc.startOffset, 5.0);
    assert.strictEqual(drumsSrc.startOffset, 5.0);
  });

  it('applies smooth 5ms gain ramps on mute/solo transitions', () => {
    const player = new AudioStemPlayer(mockCtx);
    player.setTrackMute('keys', true);

    const keysGain = player.trackGains.keys;
    assert.strictEqual(keysGain.gain.targetValue, 0.0);
    assert.strictEqual(keysGain.gain.timeConstant, 0.005);

    player.setTrackMute('keys', false);
    assert.strictEqual(keysGain.gain.targetValue, 1.0);
    assert.strictEqual(keysGain.gain.timeConstant, 0.005);
  });

  it('soloing a track smoothly mutes all other tracks', () => {
    const player = new AudioStemPlayer(mockCtx);
    player.setTrackSolo('vocals', true);

    assert.strictEqual(player.trackGains.vocals.gain.targetValue, 1.0);
    assert.strictEqual(player.trackGains.keys.gain.targetValue, 0.0);
    assert.strictEqual(player.trackGains.drums.gain.targetValue, 0.0);

    // Unsolo restores tracks
    player.setTrackSolo('vocals', false);
    assert.strictEqual(player.trackGains.vocals.gain.targetValue, 1.0);
    assert.strictEqual(player.trackGains.keys.gain.targetValue, 1.0);
    assert.strictEqual(player.trackGains.drums.gain.targetValue, 1.0);
  });

  it('seeks cleanly by stopping current sources and restarting at new offset', () => {
    const player = new AudioStemPlayer(mockCtx);
    player.buffers.keys = { duration: 60.0 };
    player.duration = 60.0;

    player.play(0.0);
    assert.strictEqual(mockCtx._sourcesCreated.length, 1);
    const initialSrc = mockCtx._sourcesCreated[0];

    player.seek(25.0);
    assert.strictEqual(initialSrc.stopped, true);
    assert.strictEqual(mockCtx._sourcesCreated.length, 2);
    const seekSrc = mockCtx._sourcesCreated[1];
    assert.strictEqual(seekSrc.startOffset, 25.0);
  });

  it('controls volume and muting smoothly via masterGain', () => {
    const player = new AudioStemPlayer(mockCtx);
    player.setVolume(0.5);
    assert.strictEqual(player.volume, 0.5);
    assert.strictEqual(player.masterGain.gain.targetValue, 0.5);

    player.setMuted(true);
    assert.strictEqual(player.isMuted, true);
    assert.strictEqual(player.masterGain.gain.targetValue, 0.0);

    player.setMuted(false);
    assert.strictEqual(player.isMuted, false);
    assert.strictEqual(player.masterGain.gain.targetValue, 0.5);
  });

  it('loads and plays dynamic 12-family stems (including strings) without hardcoded 3-stem limit', async () => {
    const player = new AudioStemPlayer(mockCtx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(512),
    });

    try {
      const loaded = await player.loadStems({
        keys: 'https://cdn.test/keys.mp3',
        strings: 'https://cdn.test/strings.mp3',
        bass: 'https://cdn.test/bass.mp3',
        brass: 'https://cdn.test/brass.mp3',
      });
      assert.strictEqual(loaded, true);
      assert.ok(player.buffers.strings, 'strings stem buffer should be loaded');
      assert.ok(player.buffers.bass, 'bass stem buffer should be loaded');
      assert.ok(player.buffers.brass, 'brass stem buffer should be loaded');
      assert.ok(player.trackGains.strings, 'strings gain node should be created');

      player.play(0);
      assert.strictEqual(player.isPlaying, true);
      // keys, strings, bass, brass = 4 sources
      assert.strictEqual(mockCtx._sourcesCreated.length, 4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('mutes and solos strings and other dynamic tracks via setTrackMute, setTrackSolo, and setTrackState', () => {
    const player = new AudioStemPlayer(mockCtx);
    player.getOrCreateTrackGain('strings');

    player.setTrackMute('strings', true);
    assert.strictEqual(player.trackGains.strings.gain.targetValue, 0.0);

    player.setTrackMute('strings', false);
    assert.strictEqual(player.trackGains.strings.gain.targetValue, 1.0);

    player.setTrackSolo('strings', true);
    assert.strictEqual(player.trackGains.strings.gain.targetValue, 1.0);
    assert.strictEqual(player.trackGains.keys.gain.targetValue, 0.0);

    // setTrackState bulk update
    player.setTrackState({
      muted: { strings: true },
      soloed: { strings: false },
    });
    assert.strictEqual(player.trackGains.strings.gain.targetValue, 0.0);
  });

  describe('Dual-Bus Synchronized A/B Crossfader', () => {
    it('initializes with stemsMasterGain and originalGain connected to masterGain', () => {
      const player = new AudioStemPlayer(mockCtx);
      assert.ok(player.originalGain, 'originalGain should exist');
      assert.ok(player.stemsMasterGain, 'stemsMasterGain should exist');
      assert.strictEqual(player.crossfadePosition, 1.0); // Defaults to transcribed stems
    });

    it('setCrossfade adjusts originalGain and stemsMasterGain with equal-power curves', () => {
      const player = new AudioStemPlayer(mockCtx);

      // 1.0 = 100% Transcribed stems
      player.setCrossfade(1.0);
      assert.strictEqual(player.crossfadePosition, 1.0);
      assert.strictEqual(player.originalGain.gain.targetValue, 0.0);
      assert.strictEqual(player.stemsMasterGain.gain.targetValue, 1.0);

      // 0.0 = 100% Original audio
      player.setCrossfade(0.0);
      assert.strictEqual(player.crossfadePosition, 0.0);
      assert.strictEqual(player.originalGain.gain.targetValue, 1.0);
      assert.strictEqual(player.stemsMasterGain.gain.targetValue, 0.0);

      // 0.5 = Equal-power center
      player.setCrossfade(0.5);
      const expectedCenter = Math.cos(0.5 * 0.5 * Math.PI); // cos(pi/4) ~= 0.7071
      assert.ok(Math.abs(player.originalGain.gain.targetValue - expectedCenter) < 0.01);
      assert.ok(Math.abs(player.stemsMasterGain.gain.targetValue - expectedCenter) < 0.01);
    });

    it('loadOriginalAudio loads buffer and play() starts both original and stems simultaneously', () => {
      const player = new AudioStemPlayer(mockCtx);
      const mockOriginalBuffer = { duration: 50.0 };
      player.buffers.keys = { duration: 50.0 };
      player.duration = 50.0;

      player.loadOriginalAudio(mockOriginalBuffer);
      assert.strictEqual(player.hasOriginalAudio(), true);

      player.play(0);
      assert.strictEqual(player.isPlaying, true);
      // 1 stem source + 1 original audio source = 2 sources created
      assert.strictEqual(mockCtx._sourcesCreated.length, 2);
    });

    it('seek() restarts both original audio source and stem sources at the seek offset', () => {
      const player = new AudioStemPlayer(mockCtx);
      player.buffers.keys = { duration: 60.0 };
      player.loadOriginalAudio({ duration: 60.0 });
      player.duration = 60.0;

      player.play(0);
      assert.strictEqual(mockCtx._sourcesCreated.length, 2);

      player.seek(15.0);
      // Previous 2 sources stopped, 2 new sources started
      assert.strictEqual(mockCtx._sourcesCreated.length, 4);
      assert.strictEqual(mockCtx._sourcesCreated[2].startOffset, 15.0);
      assert.strictEqual(mockCtx._sourcesCreated[3].startOffset, 15.0);
    });
  });
});

describe('AuditionSynth Preview Player', () => {
  it('triggers attack-release note preview with chosen instrument timbre', () => {
    const mockCtx = createMockAudioContext();
    const audition = new AuditionSynth(mockCtx);

    assert.doesNotThrow(() => {
      audition.triggerAttackRelease(60, 80, 0.3, 'piano');
      audition.triggerAttackRelease(64, 90, 0.3, 'guitar');
      audition.triggerAttackRelease(67, 75, 0.3, 'violin');
    });
  });
});
