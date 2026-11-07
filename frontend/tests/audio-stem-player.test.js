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
