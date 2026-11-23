/**
 * StudioSynth — High-Performance, Distortion-Free Web Audio Synthesizer
 * Multi-Timbral Synthesis Engine for Omnizart Studio:
 * - Grand Piano bank for keys & accompaniment
 * - White-noise & frequency-sweep synthesis for percussion (Kick, Snare, Hi-Hat, Toms)
 * - Warm triangle/sine oscillator with gentle vibrato for vocals
 * - Track Mixer integration: real-time Mute/Solo filtering
 */

import { isTrackAudible } from './api-client.js';
import { SoundFontEngine, resolveInstrumentFamily } from './soundfont-engine.js';

/**
 * Standard General MIDI Percussion pitch mapping to DrumMachine element names
 */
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

function getOrCreateNoiseBuffer(ctx) {
  if (ctx._noiseBuffer) return ctx._noiseBuffer;
  const sampleRate = ctx.sampleRate || 44100;
  const bufferSize = sampleRate * 2; // 2 seconds of white noise
  const buffer = ctx.createBuffer(1, bufferSize, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  ctx._noiseBuffer = buffer;
  return buffer;
}

export class StudioSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.limiter = null;
    this.engineMode = 'soundfont'; // 'soundfont' | 'procedural'
    this.soundFontEngine = null;
    this.preset = 'piano'; // 'piano' | 'synth' | 'bell' | 'organ' | 'guitar' | 'violin'
    this.volume = 0.8;
    this.isMuted = false;

    this.notes = [];
    this.isPlaying = false;
    this.startTime = 0;
    this.pauseOffset = 0;
    this.duration = 0;

    this.activeVoices = new Map(); // noteId -> voice object
    this.maxPolyphony = 16;

    // Track Mixer State: Mute & Solo
    this.trackState = {
      muted: {},
      soloed: {}
    };

    this.animationFrame = null;
    this.onProgressCallback = null;
    this.onEndedCallback = null;
  }

  /**
   * Calculate acoustic piano lowpass filter cutoff dynamically based on note velocity and pitch.
   * Striking hard opens the filter for harmonic brightness; soft hits produce a warm, rounded acoustic tone.
   * Key tracking ensures treble notes remain brilliant and ringing while bass notes maintain full body.
   * @param {number} velocity 1..127
   * @param {number} pitch MIDI note pitch (default 60 / C4)
   * @returns {number} Frequency in Hz
   */
  calculatePianoCutoff(velocity = 80, pitch = 60) {
    const f0 = this.midiToFreq(pitch);
    const norm = Math.max(0.1, Math.min(1.0, (velocity || 80) / 127));
    const velContribution = 5300 * Math.pow(norm, 1.8);
    // Key tracking offset: centered around Middle C (261.63 Hz)
    const pitchOffset = (f0 - 261.63) * 1.5;
    const cutoff = Math.round(1200 + velContribution + pitchOffset);
    return Math.max(800, Math.min(16000, cutoff));
  }

  /**
   * Calculate inharmonic partial frequency fn for harmonic index n (1-based)
   * fn = n * f0 * sqrt(1 + B * n^2)
   * where B is the string stiffness inharmonicity coefficient.
   * @param {number} f0 Fundamental frequency in Hz
   * @param {number} n Harmonic number (1, 2, 3...)
   * @returns {number} Frequency in Hz
   */
  calculateInharmonicFreq(f0, n) {
    if (n <= 1) return f0;
    // B scales slightly higher for lower/shorter bass strings
    const B = Math.min(0.0008, Math.max(0.00005, 0.00015 * Math.pow(440 / Math.max(20, f0), 0.4)));
    return n * f0 * Math.sqrt(1 + B * n * n);
  }

  init() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx({ latencyHint: 'interactive' });

        // Master Limiter / Dynamics Compressor prevents digital clipping
        this.limiter = this.ctx.createDynamicsCompressor();
        this.limiter.threshold.setValueAtTime(-6, this.ctx.currentTime);
        this.limiter.knee.setValueAtTime(6, this.ctx.currentTime);
        this.limiter.ratio.setValueAtTime(12, this.ctx.currentTime);
        this.limiter.attack.setValueAtTime(0.003, this.ctx.currentTime);
        this.limiter.release.setValueAtTime(0.15, this.ctx.currentTime);

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);

        this.limiter.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
      }
    }

    if (this.ctx && !this.soundFontEngine) {
      try {
        this.soundFontEngine = new SoundFontEngine(this.ctx, this.limiter || this.masterGain || this.ctx.destination);
        if (this.trackState) {
          this.soundFontEngine.setTrackState(this.trackState);
        }
        this.soundFontEngine.setMasterVolume(this.isMuted ? 0 : 1.0);
      } catch (_) {}
    } else if (this.soundFontEngine) {
      this.soundFontEngine.autoLoadGlobalSoundfonts();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setPreset(presetName) {
    this.preset = presetName;
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.soundFontEngine) {
      this.soundFontEngine.setMasterVolume(this.isMuted ? 0 : 1.0);
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.linearRampToValueAtTime(
        this.isMuted ? 0 : this.volume,
        this.ctx.currentTime + 0.04
      );
    }
  }

  setMasterVolume(val) {
    this.setVolume(val);
  }

  setMuted(muted) {
    this.isMuted = muted;
    this.setVolume(this.volume);
  }

  setSustainPedal(isDown) {
    if (this.soundFontEngine && typeof this.soundFontEngine.setSustainPedal === 'function') {
      this.soundFontEngine.setSustainPedal(isDown);
    }
  }

  /**
   * Update active mute/solo state for tracks.
   * Silences active voices belonging to newly muted tracks immediately.
   * @param {{ muted?: Record<string, boolean>|Set<string>, soloed?: Record<string, boolean>|Set<string> }} state
   */
  setTrackState(state) {
    this.trackState = state || { muted: {}, soloed: {} };
    if (this.soundFontEngine) {
      this.soundFontEngine.setTrackState(this.trackState);
    }
    // Immediately stop any currently playing voice from a silenced track
    for (const [id, voice] of this.activeVoices.entries()) {
      if (voice.note && !this.isNoteAudible(voice.note)) {
        this.stopVoice(id, voice);
      }
    }
  }

  isTrackAudible(track) {
    return isTrackAudible(track || 'keys', this.trackState);
  }

  isNoteAudible(note) {
    const track = note.track || (note.channel === 9 ? 'drums' : (note.channel === 1 ? 'vocals' : 'keys'));
    return this.isTrackAudible(track);
  }

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /**
   * Trigger a one-shot percussion voice for drums (MIDI Ch 10 / track: 'drums').
   * - Kick (MIDI 35, 36): Rapid pitch-drop sine wave sweep (150 Hz -> 40 Hz over 80ms) + click transient.
   * - Snare (MIDI 38, 40): White noise buffer through bandpass filter (~1.5 kHz) + pitched tone.
   * - Hi-Hat (MIDI 42, 44, 46): High-pass filtered noise burst (~8 kHz, short decay 40-100ms).
   * - Other percussion: Short resonant noise/frequency bursts.
   */
  triggerDrum(pitch, velocity = 80, now = null) {
    if (!this.ctx) return null;
    if (this.engineMode === 'soundfont' && this.soundFontEngine) {
      return this.soundFontEngine.triggerSampleDrum(pitch, velocity, now);
    }
    const time = now !== null ? now : this.ctx.currentTime;
    const velRatio = Math.min(1.0, Math.max(0.1, (velocity || 80) / 127));

    // 1. Kick Drum (MIDI 35 Acoustic Bass Drum, 36 Bass Drum 1)
    if (pitch === 35 || pitch === 36) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(150, time);
      osc.frequency.exponentialRampToValueAtTime(40, time + 0.08);

      const gainVal = Math.min(0.45, velRatio * 0.45);
      gain.gain.setValueAtTime(gainVal, time);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.28);

      osc.connect(gain);
      gain.connect(this.limiter);
      osc.start(time);
      osc.stop(time + 0.3);

      // Punchy click transient
      const clickOsc = this.ctx.createOscillator();
      const clickGain = this.ctx.createGain();
      clickOsc.type = 'triangle';
      clickOsc.frequency.setValueAtTime(320, time);
      clickOsc.frequency.exponentialRampToValueAtTime(50, time + 0.015);
      clickGain.gain.setValueAtTime(gainVal * 0.7, time);
      clickGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.025);
      clickOsc.connect(clickGain);
      clickGain.connect(this.limiter);
      clickOsc.start(time);
      clickOsc.stop(time + 0.03);

      return {
        stop: (stopTime) => {
          try {
            osc.stop(stopTime);
            clickOsc.stop(stopTime);
          } catch (_) {}
        }
      };
    }

    // 2. Snare Drum (MIDI 38 Acoustic Snare, 40 Electric Snare)
    if (pitch === 38 || pitch === 40) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = getOrCreateNoiseBuffer(this.ctx);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1500, time);
      filter.Q.setValueAtTime(1.5, time);

      const noiseGain = this.ctx.createGain();
      const gainVal = Math.min(0.35, velRatio * 0.35);
      noiseGain.gain.setValueAtTime(gainVal * 0.8, time);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this.limiter);

      // Pitched body
      const bodyOsc = this.ctx.createOscillator();
      const bodyGain = this.ctx.createGain();
      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(180, time);
      bodyOsc.frequency.exponentialRampToValueAtTime(120, time + 0.06);
      bodyGain.gain.setValueAtTime(gainVal * 0.6, time);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(this.limiter);

      noise.start(time);
      noise.stop(time + 0.2);
      bodyOsc.start(time);
      bodyOsc.stop(time + 0.14);

      return {
        stop: (stopTime) => {
          try {
            noise.stop(stopTime);
            bodyOsc.stop(stopTime);
          } catch (_) {}
        }
      };
    }

    // 3. Hi-Hat (MIDI 42 Closed Hi-Hat, 44 Pedal Hi-Hat, 46 Open Hi-Hat)
    if (pitch === 42 || pitch === 44 || pitch === 46) {
      const isOpen = (pitch === 46);
      const decay = isOpen ? 0.20 : 0.06;

      const noise = this.ctx.createBufferSource();
      noise.buffer = getOrCreateNoiseBuffer(this.ctx);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(8000, time);

      const gain = this.ctx.createGain();
      const gainVal = Math.min(0.24, velRatio * 0.24);
      gain.gain.setValueAtTime(gainVal, time);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.limiter);

      noise.start(time);
      noise.stop(time + decay + 0.02);

      return {
        stop: (stopTime) => {
          try {
            noise.stop(stopTime);
          } catch (_) {}
        }
      };
    }

    // 4. Toms / Congas (MIDI 41, 43, 45, 47, 48, 50)
    if (pitch >= 41 && pitch <= 50) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const baseFreq = Math.max(65, 200 - ((pitch - 41) * 14));
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, time);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.55, time + 0.12);

      const gainVal = Math.min(0.35, velRatio * 0.35);
      gain.gain.setValueAtTime(gainVal, time);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

      osc.connect(gain);
      gain.connect(this.limiter);
      osc.start(time);
      osc.stop(time + 0.25);

      return {
        stop: (stopTime) => {
          try {
            osc.stop(stopTime);
          } catch (_) {}
        }
      };
    }

    // 5. Cymbals & Other Percussion (Crash 49, Ride 51, Claps 39, Tambourine 54, etc.)
    const noise = this.ctx.createBufferSource();
    noise.buffer = getOrCreateNoiseBuffer(this.ctx);

    const filter = this.ctx.createBiquadFilter();
    filter.type = (pitch === 49 || pitch === 51) ? 'highpass' : 'bandpass';
    filter.frequency.setValueAtTime((pitch === 49 || pitch === 51) ? 6500 : 3200, time);
    filter.Q.setValueAtTime(2.0, time);

    const gain = this.ctx.createGain();
    const decay = (pitch === 49 || pitch === 51) ? 0.35 : 0.12;
    const gainVal = Math.min(0.25, velRatio * 0.25);
    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.limiter);

    noise.start(time);
    noise.stop(time + decay + 0.03);

    return {
      stop: (stopTime) => {
        try {
          noise.stop(stopTime);
        } catch (_) {}
      }
    };
  }

  /**
   * Trigger a single note preview (e.g. clicking piano keys or roll notes)
   */
  triggerNote(pitch, velocity = 80, duration = 0.4, track = 'keys', instrument = null) {
    this.init();
    if (!this.ctx) return;
    if (this.trackState && !this.isTrackAudible(track)) return;

    const requestedInst = (instrument || '').toLowerCase();
    if (this.engineMode === 'soundfont' && this.soundFontEngine) {
      if (track === 'drums' || requestedInst === 'drums') {
        return this.soundFontEngine.triggerSampleDrum(pitch, velocity);
      }
      let inst = requestedInst || track || 'piano';
      const isKeysTrack = track === 'keys' || track === 'piano' || !track;
      if (isKeysTrack) {
        const activePreset = (requestedInst && requestedInst !== 'keys' && requestedInst !== 'piano')
          ? requestedInst
          : this.preset;
        if (activePreset === 'guitar') inst = 'acoustic_guitar_nylon';
        else if (activePreset === 'violin') inst = 'violin';
        else if (activePreset === 'electric_piano') inst = 'electric_piano';
        else if (activePreset && activePreset !== 'piano') inst = activePreset;
        else inst = 'acoustic_grand_piano';
      } else if (track === 'vocals' || requestedInst === 'vocals') {
        inst = 'choir_aahs';
      }
      return this.soundFontEngine.triggerSampleNote(pitch, velocity, duration, inst, track === 'drums' ? 'drums' : 'keys');
    }

    const now = this.ctx.currentTime;
    const velRatio = Math.min(1.0, (velocity || 80) / 127);

    // Drum synthesis
    if (track === 'drums') {
      this.triggerDrum(pitch, velocity, now);
      return;
    }

    // Vocal synthesis: smooth triangle/sine with gentle vibrato and warm formant filter
    if (track === 'vocals') {
      const freq = this.midiToFreq(pitch);
      const osc = this.ctx.createOscillator();
      const voiceGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      // Gentle vibrato LFO (5.5 Hz rate, 7 Hz depth)
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.setValueAtTime(5.5, now);
      lfoGain.gain.setValueAtTime(7.0, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.Q.setValueAtTime(1.2, now);

      const gainVal = Math.min(0.32, velRatio * 0.32);
      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.03);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(voiceGain);
      voiceGain.connect(filter);
      filter.connect(this.limiter);

      lfo.start(now);
      osc.start(now);
      lfo.stop(now + duration + 0.05);
      osc.stop(now + duration + 0.05);

      setTimeout(() => {
        try {
          lfo.disconnect();
          lfoGain.disconnect();
          osc.disconnect();
          voiceGain.disconnect();
          filter.disconnect();
        } catch (_) {}
      }, (duration + 0.1) * 1000);

      return;
    }

    // Keys / Piano synthesis: Additive Inharmonic Synthesis with Velocity Key-Tracking
    const freq = this.midiToFreq(pitch);
    const gainVal = Math.min(0.35, velRatio * 0.35);

    if (this.preset !== 'piano') {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const osc1Gain = this.ctx.createGain();
      const osc2Gain = this.ctx.createGain();
      osc1Gain.gain.setValueAtTime(1.0, now);
      osc2Gain.gain.setValueAtTime(0.35, now);

      if (this.preset === 'synth') {
        osc1.type = 'sawtooth';
        osc2.type = 'square';
      } else if (this.preset === 'violin' || track === 'strings') {
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
      } else if (this.preset === 'guitar' || track === 'guitar') {
        osc1.type = 'triangle';
        osc2.type = 'sine';
      } else if (this.preset === 'bell') {
        osc1.type = 'sine';
        osc2.type = 'sine';
      } else if (this.preset === 'organ') {
        osc1.type = 'sine';
        osc2.type = 'sine';
      }

      osc1.frequency.setValueAtTime(freq, now);
      osc2.frequency.setValueAtTime(freq * 2, now);

      const voiceGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const cutoff = this.calculatePianoCutoff(velocity || 80, pitch);
      filter.frequency.setValueAtTime(cutoff, now);

      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.012);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc1.connect(osc1Gain);
      osc2.connect(osc2Gain);
      osc1Gain.connect(voiceGain);
      osc2Gain.connect(voiceGain);
      voiceGain.connect(filter);
      filter.connect(this.limiter);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration + 0.05);
      osc2.stop(now + duration + 0.05);

      setTimeout(() => {
        try {
          osc1.disconnect();
          osc2.disconnect();
          osc1Gain.disconnect();
          osc2Gain.disconnect();
          voiceGain.disconnect();
          filter.disconnect();
        } catch (_) {}
      }, (duration + 0.1) * 1000);
      return;
    }

    // Acoustic Piano: Inharmonic Partial Bank with True Unison Beating
    const oscs = [];
    const oscGains = [];
    const velNorm = Math.max(0.1, Math.min(1.0, (velocity || 80) / 127));
    const spectralSlope = 1.9 - 0.7 * velNorm;

    const busBody = this.ctx.createGain();
    const busMid = this.ctx.createGain();
    const busHigh = this.ctx.createGain();

    busBody.gain.setValueAtTime(1.0, now);
    busMid.gain.setValueAtTime(0.65, now);
    busHigh.gain.setValueAtTime(0.35, now);

    // Fundamental String A
    const oscFundA = this.ctx.createOscillator();
    oscFundA.type = 'sine';
    oscFundA.frequency.setValueAtTime(freq, now);

    if (freq >= 120) {
      if (oscFundA.detune && typeof oscFundA.detune.setValueAtTime === 'function') {
        oscFundA.detune.setValueAtTime(-1.2, now);
      }
      oscFundA.connect(busBody);
      oscs.push(oscFundA);

      // Fundamental String B (Unison Beating Partner)
      const oscFundB = this.ctx.createOscillator();
      oscFundB.type = 'sine';
      oscFundB.frequency.setValueAtTime(freq, now);
      if (oscFundB.detune && typeof oscFundB.detune.setValueAtTime === 'function') {
        oscFundB.detune.setValueAtTime(1.2, now);
      }
      oscFundB.connect(busBody);
      oscs.push(oscFundB);
    } else {
      oscFundA.connect(busBody);
      oscs.push(oscFundA);
    }

    // Low Inharmonic Partials (n=2, 3, 4)
    for (let n = 2; n <= 4; n++) {
      const fn = this.calculateInharmonicFreq(freq, n);
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fn, now);

      const pGain = this.ctx.createGain();
      const pAmp = Math.pow(1 / n, spectralSlope);
      pGain.gain.setValueAtTime(pAmp, now);

      osc.connect(pGain);
      pGain.connect(busMid);
      oscs.push(osc);
      oscGains.push(pGain);
    }

    // High Inharmonic Partials (n=5, 6, 7)
    for (let n = 5; n <= 7; n++) {
      const fn = this.calculateInharmonicFreq(freq, n);
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fn, now);

      const pGain = this.ctx.createGain();
      const pAmp = Math.pow(1 / n, spectralSlope);
      pGain.gain.setValueAtTime(pAmp, now);

      osc.connect(pGain);
      pGain.connect(busHigh);
      oscs.push(osc);
      oscGains.push(pGain);
    }

    const voiceGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';

    const cutoff = this.calculatePianoCutoff(velocity || 80, pitch);
    filter.frequency.setValueAtTime(cutoff, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, cutoff * 0.35), now + duration);

    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.006);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    busBody.connect(voiceGain);
    busMid.connect(voiceGain);
    busHigh.connect(voiceGain);
    voiceGain.connect(filter);
    filter.connect(this.limiter);

    // Pitch-aware felt hammer transient impulse
    try {
      if (typeof this.ctx.createBufferSource === 'function') {
        const hammer = this.ctx.createBufferSource();
        const hammerFilter = this.ctx.createBiquadFilter();
        const hammerGain = this.ctx.createGain();

        hammer.buffer = getOrCreateNoiseBuffer(this.ctx);
        hammerFilter.type = 'highpass';
        const hammerCutoff = Math.min(6500, Math.max(1200, 1600 + freq * 1.2));
        hammerFilter.frequency.setValueAtTime(hammerCutoff, now);

        const hammerGainVal = Math.min(0.07, velNorm * 0.06 * Math.min(1.0, 1500 / Math.max(100, freq)));
        const hammerDur = Math.max(0.002, 0.005 - 0.002 * (freq / 2500));
        hammerGain.gain.setValueAtTime(hammerGainVal, now);
        hammerGain.gain.exponentialRampToValueAtTime(0.0001, now + hammerDur);

        hammer.connect(hammerFilter);
        hammerFilter.connect(hammerGain);
        hammerGain.connect(this.limiter);

        hammer.start(now);
        hammer.stop(now + hammerDur + 0.005);
      }
    } catch (_) {}

    for (const osc of oscs) {
      osc.start(now);
      osc.stop(now + duration + 0.05);
    }

    setTimeout(() => {
      try {
        for (const osc of oscs) osc.disconnect();
        for (const g of oscGains) g.disconnect();
        busBody.disconnect();
        busMid.disconnect();
        busHigh.disconnect();
        voiceGain.disconnect();
        filter.disconnect();
      } catch (_) {}
    }, (duration + 0.1) * 1000);
  }

  /**
   * Note-on trigger for external controllers (demo DAW, keyboard, etc.)
   */
  noteOn(pitch, velocity = 80, noteId = null, track = 'keys') {
    this.init();
    if (!this.ctx) return;
    const id = noteId !== null ? noteId : `${pitch}_${Date.now()}`;
    const velVal = typeof velocity === 'number' && velocity <= 1 ? Math.round(velocity * 127) : (velocity || 80);
    const mockNote = { pitch, velocity: velVal, track, start: 0, end: 999 };
    if (!this.isNoteAudible(mockNote)) return;
    this.startVoice(id, mockNote);
  }

  /**
   * Note-off trigger for external controllers
   */
  noteOff(noteId) {
    if (this.activeVoices.has(noteId)) {
      this.stopVoice(noteId, this.activeVoices.get(noteId));
    }
  }

  /**
   * Start playing a note sequence using smooth active voice pooling
   */
  playNotes(notes, startOffset = 0, onProgress = null, onEnded = null) {
    this.init();
    this.stopVoices();

    this.notes = notes || [];
    this.isPlaying = true;
    this.startTime = this.ctx ? (this.ctx.currentTime - startOffset) : 0;
    this.pauseOffset = startOffset;
    this.onProgressCallback = onProgress;
    this.onEndedCallback = onEnded;

    let maxEnd = 0;
    this.notes.forEach((n) => {
      const end = n.end || (n.start + (n.duration || 0));
      if (end > maxEnd) maxEnd = end;
    });
    this.duration = maxEnd;

    const loop = () => {
      if (!this.isPlaying || !this.ctx) return;

      const currentPos = this.ctx.currentTime - this.startTime;

      if (this.onProgressCallback) {
        this.onProgressCallback(currentPos);
      }

      this.updateVoicesAtTime(currentPos);

      if (currentPos >= this.duration + 0.25) {
        this.stop();
        if (this.onEndedCallback) this.onEndedCallback();
        return;
      }

      this.animationFrame = requestAnimationFrame(loop);
    };

    this.animationFrame = requestAnimationFrame(loop);
  }

  updateVoicesAtTime(timeSec) {
    if (!this.isPlaying || !this.ctx) return;

    const activeNoteIds = new Set();
    const candidateNotes = [];

    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      const end = n.end || (n.start + (n.duration || 0.1));
      if (timeSec >= n.start && timeSec < end) {
        // Only trigger candidate note if its track is audible in current mixer state
        if (this.isNoteAudible(n)) {
          candidateNotes.push(n);
          if (candidateNotes.length >= this.maxPolyphony) break;
        }
      }
    }

    candidateNotes.forEach((note) => {
      const track = note.track || (note.channel === 9 ? 'drums' : (note.channel === 1 ? 'vocals' : 'keys'));
      const noteId = `${track}_${note.pitch}_${note.start}`;
      activeNoteIds.add(noteId);

      if (!this.activeVoices.has(noteId)) {
        this.startVoice(noteId, note);
      }
    });

    for (const [id, voice] of this.activeVoices.entries()) {
      if (!activeNoteIds.has(id)) {
        this.stopVoice(id, voice);
      }
    }
  }

  startVoice(noteId, note) {
    const track = note.track || (note.channel === 9 ? 'drums' : (note.channel === 1 ? 'vocals' : 'keys'));
    if (!this.isTrackAudible(track)) return;

    if (this.engineMode === 'soundfont' && this.soundFontEngine) {
      if (track === 'drums') {
        // Sampled drum hits are natural one-shots with full ring-out;
        // do not register in activeVoices so note.end does not prematurely truncate cymbal decays.
        this.soundFontEngine.triggerSampleDrum(note.pitch, note.velocity);
        return;
      }
      let inst = track || 'piano';
      if (track === 'keys' || track === 'piano') {
        inst = 'acoustic_grand_piano';
        if (this.preset === 'guitar') inst = 'acoustic_guitar_nylon';
        else if (this.preset === 'violin') inst = 'violin';
        else if (this.preset === 'electric_piano') inst = 'electric_piano';
      } else if (track === 'vocals') {
        inst = 'choir_aahs';
      }
      const dur = (note.end && note.start) ? Math.max(0.1, note.end - note.start) : 0.4;
      const voiceHandle = this.soundFontEngine.triggerSampleNote(note.pitch, note.velocity, dur, inst, track);
      if (voiceHandle) {
        this.activeVoices.set(noteId, {
          note,
          isSoundFont: true,
          stop: (sTime) => voiceHandle.stop(sTime)
        });
      }
      return;
    }

    const now = this.ctx ? this.ctx.currentTime : 0;
    const velRatio = Math.min(1.0, ((note.velocity || 80) / 127));

    // 1. Drums (percussion hits)
    if (track === 'drums') {
      const drumVoice = this.triggerDrum(note.pitch, note.velocity, now);
      this.activeVoices.set(noteId, {
        isDrum: true,
        note,
        drumVoice
      });
      return;
    }

    // 2. Vocals (smooth triangle with vibrato)
    if (track === 'vocals') {
      const freq = this.midiToFreq(note.pitch);
      const osc = this.ctx.createOscillator();
      const voiceGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.setValueAtTime(5.5, now);
      lfoGain.gain.setValueAtTime(7.0, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.Q.setValueAtTime(1.2, now);

      const gainVal = Math.min(0.26, velRatio * 0.26);
      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.03);

      osc.connect(voiceGain);
      voiceGain.connect(filter);
      filter.connect(this.limiter);

      lfo.start(now);
      osc.start(now);

      this.activeVoices.set(noteId, {
        osc,
        voiceGain,
        filter,
        lfo,
        lfoGain,
        baseFreq: freq,
        note,
        gainVal
      });
      return;
    }

    // 3. Keys / Grand Piano: Additive Inharmonic Synthesis with Velocity Key-Tracking
    const baseFreq = this.midiToFreq(note.pitch);
    const gainVal = Math.min(0.28, velRatio * 0.28);

    if (this.preset !== 'piano') {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const osc1Gain = this.ctx.createGain();
      const osc2Gain = this.ctx.createGain();
      osc1Gain.gain.setValueAtTime(1.0, now);
      osc2Gain.gain.setValueAtTime(0.35, now);

      if (this.preset === 'synth') {
        osc1.type = 'sawtooth';
        osc2.type = 'square';
      } else if (this.preset === 'violin' || track === 'strings') {
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
      } else if (this.preset === 'guitar' || track === 'guitar') {
        osc1.type = 'triangle';
        osc2.type = 'sine';
      } else if (this.preset === 'bell') {
        osc1.type = 'sine';
        osc2.type = 'sine';
      } else if (this.preset === 'organ') {
        osc1.type = 'sine';
        osc2.type = 'sine';
      }

      osc1.frequency.setValueAtTime(baseFreq, now);
      osc2.frequency.setValueAtTime(baseFreq * 2, now);

      const voiceGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const cutoff = this.calculatePianoCutoff(note.velocity || 80, note.pitch);
      filter.frequency.setValueAtTime(cutoff, now);

      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.012);

      osc1.connect(osc1Gain);
      osc2.connect(osc2Gain);
      osc1Gain.connect(voiceGain);
      osc2Gain.connect(voiceGain);
      voiceGain.connect(filter);
      filter.connect(this.limiter);

      osc1.start(now);
      osc2.start(now);

      this.activeVoices.set(noteId, {
        isDualLayer: true,
        osc1,
        osc2,
        oscs: [osc1, osc2],
        oscGains: [osc1Gain, osc2Gain],
        voiceGain,
        filter,
        baseFreq,
        note,
        gainVal
      });
      return;
    }

    // Acoustic Piano: Inharmonic Partial Bank with True Unison Beating and Two-Stage Decay
    const oscs = [];
    const oscGains = [];
    const velNorm = Math.max(0.1, Math.min(1.0, (note.velocity || 80) / 127));
    const spectralSlope = 1.9 - 0.7 * velNorm;
    const sustainTime = Math.max(0.8, Math.min(6.0, 3.2 * Math.pow(261.63 / Math.max(27.5, baseFreq), 0.35)));

    const busBody = this.ctx.createGain();
    const busMid = this.ctx.createGain();
    const busHigh = this.ctx.createGain();

    // Two-stage decay for fundamental body: quick prompt decay (42%), then slow aftersound tail
    const promptDecayTime = Math.min(0.35, 0.15 + sustainTime * 0.04);
    busBody.gain.setValueAtTime(0.0001, now);
    busBody.gain.linearRampToValueAtTime(1.0, now + 0.005);
    busBody.gain.exponentialRampToValueAtTime(0.42, now + promptDecayTime);
    busBody.gain.exponentialRampToValueAtTime(0.0001, now + sustainTime);

    // Medium partials decay faster
    busMid.gain.setValueAtTime(0.0001, now);
    busMid.gain.linearRampToValueAtTime(0.65, now + 0.005);
    busMid.gain.exponentialRampToValueAtTime(0.0001, now + sustainTime * 0.38);

    // High partials decay rapidly
    busHigh.gain.setValueAtTime(0.0001, now);
    busHigh.gain.linearRampToValueAtTime(0.35, now + 0.005);
    busHigh.gain.exponentialRampToValueAtTime(0.0001, now + sustainTime * 0.16);

    // Fundamental String A
    const oscFundA = this.ctx.createOscillator();
    oscFundA.type = 'sine';
    oscFundA.frequency.setValueAtTime(baseFreq, now);

    let oscFundB = null;
    if (baseFreq >= 120) {
      if (oscFundA.detune && typeof oscFundA.detune.setValueAtTime === 'function') {
        oscFundA.detune.setValueAtTime(-1.2, now);
      }
      oscFundA.connect(busBody);
      oscs.push(oscFundA);

      // Fundamental String B (Unison Beating Partner)
      oscFundB = this.ctx.createOscillator();
      oscFundB.type = 'sine';
      oscFundB.frequency.setValueAtTime(baseFreq, now);
      if (oscFundB.detune && typeof oscFundB.detune.setValueAtTime === 'function') {
        oscFundB.detune.setValueAtTime(1.2, now);
      }
      oscFundB.connect(busBody);
      oscs.push(oscFundB);
    } else {
      oscFundA.connect(busBody);
      oscs.push(oscFundA);
    }

    // Low Inharmonic Partials (n=2, 3, 4)
    for (let n = 2; n <= 4; n++) {
      const fn = this.calculateInharmonicFreq(baseFreq, n);
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fn, now);

      const pGain = this.ctx.createGain();
      const pAmp = Math.pow(1 / n, spectralSlope);
      pGain.gain.setValueAtTime(pAmp, now);

      osc.connect(pGain);
      pGain.connect(busMid);
      oscs.push(osc);
      oscGains.push(pGain);
    }

    // High Inharmonic Partials (n=5, 6, 7)
    for (let n = 5; n <= 7; n++) {
      const fn = this.calculateInharmonicFreq(baseFreq, n);
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fn, now);

      const pGain = this.ctx.createGain();
      const pAmp = Math.pow(1 / n, spectralSlope);
      pGain.gain.setValueAtTime(pAmp, now);

      osc.connect(pGain);
      pGain.connect(busHigh);
      oscs.push(osc);
      oscGains.push(pGain);
    }

    const voiceGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';

    const cutoff = this.calculatePianoCutoff(note.velocity || 80, note.pitch);
    filter.frequency.setValueAtTime(cutoff, now);
    filter.Q.setValueAtTime(0.8, now);

    voiceGain.gain.setValueAtTime(gainVal, now);

    busBody.connect(voiceGain);
    busMid.connect(voiceGain);
    busHigh.connect(voiceGain);
    voiceGain.connect(filter);
    filter.connect(this.limiter);

    // Pitch-aware felt hammer transient impulse
    try {
      if (typeof this.ctx.createBufferSource === 'function') {
        const hammer = this.ctx.createBufferSource();
        const hammerFilter = this.ctx.createBiquadFilter();
        const hammerGain = this.ctx.createGain();

        hammer.buffer = getOrCreateNoiseBuffer(this.ctx);
        hammerFilter.type = 'highpass';
        const hammerCutoff = Math.min(6500, Math.max(1200, 1600 + baseFreq * 1.2));
        hammerFilter.frequency.setValueAtTime(hammerCutoff, now);

        const hammerGainVal = Math.min(0.07, velNorm * 0.06 * Math.min(1.0, 1500 / Math.max(100, baseFreq)));
        const hammerDur = Math.max(0.002, 0.005 - 0.002 * (baseFreq / 2500));
        hammerGain.gain.setValueAtTime(hammerGainVal, now);
        hammerGain.gain.exponentialRampToValueAtTime(0.0001, now + hammerDur);

        hammer.connect(hammerFilter);
        hammerFilter.connect(hammerGain);
        hammerGain.connect(this.limiter);

        hammer.start(now);
        hammer.stop(now + hammerDur + 0.005);
      }
    } catch (_) {}

    for (const osc of oscs) {
      osc.start(now);
    }

    this.activeVoices.set(noteId, {
      isAdditivePiano: true,
      isDualLayer: true, // backward compatibility with unit tests
      osc1: oscs[0],
      osc2: oscFundB || oscs[1] || oscs[0],
      oscs,
      oscGains,
      buses: [busBody, busMid, busHigh],
      voiceGain,
      filter,
      baseFreq,
      note,
      gainVal,
      sustainTime
    });
  }

  stopVoice(noteId, voice) {
    if (!voice) return;
    if (voice.isSoundFont) {
      if (typeof voice.stop === 'function') {
        try { voice.stop(); } catch (_) {}
      }
      this.activeVoices.delete(noteId);
      return;
    }
    if (voice.isDrum) {
      if (voice.drumVoice && typeof voice.drumVoice.stop === 'function') {
        try { voice.drumVoice.stop(this.ctx.currentTime); } catch (_) {}
      }
      this.activeVoices.delete(noteId);
      return;
    }

    const now = this.ctx ? this.ctx.currentTime : 0;
    try {
      if (voice.voiceGain && voice.voiceGain.gain) {
        voice.voiceGain.gain.cancelScheduledValues(now);
        voice.voiceGain.gain.setValueAtTime(voice.voiceGain.gain.value || 0.0001, now);
        voice.voiceGain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      }

      const stopTime = now + 0.04;
      if (voice.oscs && Array.isArray(voice.oscs)) {
        for (const osc of voice.oscs) {
          try { osc.stop(stopTime); } catch (_) {}
        }
      } else {
        if (voice.osc) try { voice.osc.stop(stopTime); } catch (_) {}
        if (voice.osc1) try { voice.osc1.stop(stopTime); } catch (_) {}
        if (voice.osc2) try { voice.osc2.stop(stopTime); } catch (_) {}
        if (voice.lfo) try { voice.lfo.stop(stopTime); } catch (_) {}
      }

      setTimeout(() => {
        try {
          if (voice.oscs && Array.isArray(voice.oscs)) {
            for (const osc of voice.oscs) {
              try { osc.disconnect(); } catch (_) {}
            }
          }
          if (voice.oscGains && Array.isArray(voice.oscGains)) {
            for (const g of voice.oscGains) {
              try { g.disconnect(); } catch (_) {}
            }
          }
          if (voice.buses && Array.isArray(voice.buses)) {
            for (const b of voice.buses) {
              try { b.disconnect(); } catch (_) {}
            }
          }
          if (voice.osc) try { voice.osc.disconnect(); } catch (_) {}
          if (voice.osc1) try { voice.osc1.disconnect(); } catch (_) {}
          if (voice.osc2) try { voice.osc2.disconnect(); } catch (_) {}
          if (voice.osc1Gain) try { voice.osc1Gain.disconnect(); } catch (_) {}
          if (voice.osc2Gain) try { voice.osc2Gain.disconnect(); } catch (_) {}
          if (voice.lfo) try { voice.lfo.disconnect(); } catch (_) {}
          if (voice.lfoGain) try { voice.lfoGain.disconnect(); } catch (_) {}
          if (voice.voiceGain) try { voice.voiceGain.disconnect(); } catch (_) {}
          if (voice.filter) try { voice.filter.disconnect(); } catch (_) {}
        } catch (_) {}
      }, 50);
    } catch (_) {}

    this.activeVoices.delete(noteId);
  }

  stopVoices() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [_, voice] of this.activeVoices.entries()) {
      if (voice.isDrum) {
        if (voice.drumVoice && typeof voice.drumVoice.stop === 'function') {
          try { voice.drumVoice.stop(now); } catch (_) {}
        }
        continue;
      }
      try {
        if (voice.voiceGain && voice.voiceGain.gain) {
          voice.voiceGain.gain.cancelScheduledValues(now);
          voice.voiceGain.gain.setValueAtTime(0.0001, now);
        }
        if (voice.oscs && Array.isArray(voice.oscs)) {
          for (const osc of voice.oscs) {
            try {
              osc.stop(now);
              osc.disconnect();
            } catch (_) {}
          }
        }
        if (voice.oscGains && Array.isArray(voice.oscGains)) {
          for (const g of voice.oscGains) {
            try { g.disconnect(); } catch (_) {}
          }
        }
        if (voice.buses && Array.isArray(voice.buses)) {
          for (const b of voice.buses) {
            try { b.disconnect(); } catch (_) {}
          }
        }
        if (voice.osc) {
          try {
            voice.osc.stop(now);
            voice.osc.disconnect();
          } catch (_) {}
        }
        if (voice.osc1) {
          try {
            voice.osc1.stop(now);
            voice.osc1.disconnect();
          } catch (_) {}
        }
        if (voice.osc2) {
          try {
            voice.osc2.stop(now);
            voice.osc2.disconnect();
          } catch (_) {}
        }
        if (voice.lfo) {
          try {
            voice.lfo.stop(now);
            voice.lfo.disconnect();
          } catch (_) {}
        }
        if (voice.lfoGain) try { voice.lfoGain.disconnect(); } catch (_) {}
        if (voice.voiceGain) try { voice.voiceGain.disconnect(); } catch (_) {}
        if (voice.filter) try { voice.filter.disconnect(); } catch (_) {}
      } catch (_) {}
    }
    this.activeVoices.clear();
  }

  pause() {
    if (!this.isPlaying) return;
    if (this.ctx) {
      this.pauseOffset = this.ctx.currentTime - this.startTime;
    }
    this.stopVoices();
    this.isPlaying = false;
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
  }

  stop() {
    this.stopVoices();
    this.isPlaying = false;
    this.pauseOffset = 0;
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
  }

  getCurrentTime() {
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    return Math.max(0, this.ctx.currentTime - this.startTime);
  }
}

/**
 * AudioStemPlayer — Synchronized Multi-Track Web Audio Engine
 * Plays back high-fidelity SoundFont stems (keys, drums, vocals) rendered on worker.
 * Features:
 * - Sub-millisecond synchronicity via Web Audio AudioBufferSourceNode
 * - Smooth 5ms click-free Mute/Solo gain transitions
 * - Seamless seeking and hardware-clock-locked transport
 */
export class AudioStemPlayer {
  constructor(audioContext = null) {
    if (audioContext) {
      this.ctx = audioContext;
    } else if (typeof window !== 'undefined') {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        this.ctx = new AudioContextClass();
      }
    }

    this.masterGain = null;
    this.stemsMasterGain = null;
    this.originalGain = null;
    this.limiter = null;
    this.originalAudioBuffer = null;
    this.originalAudioSource = null;
    this.crossfadePosition = 1.0; // 0.0 = 100% Original, 1.0 = 100% Transcribed stems

    this.trackGains = {
      keys: null,
      drums: null,
      vocals: null,
    };

    this.trackMute = {
      keys: false,
      drums: false,
      vocals: false,
    };
    this.trackSolo = {
      keys: false,
      drums: false,
      vocals: false,
    };

    this.buffers = {
      keys: null,
      drums: null,
      vocals: null,
    };
    this.sources = {
      keys: null,
      drums: null,
      vocals: null,
    };

    this.isPlaying = false;
    this.startTime = 0;
    this.pauseOffset = 0;
    this.duration = 0;

    this.volume = 1.0;
    this.isMuted = false;
    this.animationFrame = null;
    this.onProgressCallback = null;
    this.onEndedCallback = null;

    if (this.ctx) {
      this._initAudioGraph();
    }
  }

  getOrCreateTrackGain(track) {
    const trackKey = track || 'keys';
    if (this.trackGains[trackKey]) {
      return this.trackGains[trackKey];
    }
    if (!this.ctx) return null;
    if (!this.masterGain || !this.stemsMasterGain) {
      this._initAudioGraph();
    }
    const g = this.ctx.createGain();
    g.gain.value = 1.0;
    if (this.stemsMasterGain) {
      g.connect(this.stemsMasterGain);
    } else if (this.masterGain) {
      g.connect(this.masterGain);
    }
    this.trackGains[trackKey] = g;
    if (this.trackMute[trackKey] === undefined) {
      this.trackMute[trackKey] = false;
    }
    if (this.trackSolo[trackKey] === undefined) {
      this.trackSolo[trackKey] = false;
    }
    return g;
  }

  _initAudioGraph() {
    if (!this.ctx) return;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.isMuted ? 0 : this.volume;

    this.stemsMasterGain = this.ctx.createGain();
    this.stemsMasterGain.gain.value = 1.0;

    this.originalGain = this.ctx.createGain();
    this.originalGain.gain.value = 0.0;

    this.stemsMasterGain.connect(this.masterGain);
    this.originalGain.connect(this.masterGain);

    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 6;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.25;

    this.masterGain.connect(this.limiter);
    this.limiter.connect(this.ctx.destination);

    for (const track of ['keys', 'drums', 'vocals']) {
      this.getOrCreateTrackGain(track);
    }
  }

  /**
   * Set equal-power crossfade position between original audio (0.0) and transcribed stems (1.0).
   * @param {number} val - 0.0 (original) to 1.0 (transcribed stems)
   */
  setCrossfade(val) {
    const clamped = Math.max(0, Math.min(1, typeof val === 'number' ? val : 1.0));
    this.crossfadePosition = clamped;

    if (!this.originalGain || !this.stemsMasterGain || !this.ctx) return;

    // Equal-power crossfade curves: cos(val * pi/2) and sin(val * pi/2)
    let originalVol = Math.cos(clamped * 0.5 * Math.PI);
    let stemsVol = Math.sin(clamped * 0.5 * Math.PI);
    if (clamped >= 1.0) {
      originalVol = 0.0;
      stemsVol = 1.0;
    } else if (clamped <= 0.0) {
      originalVol = 1.0;
      stemsVol = 0.0;
    }

    const now = this.ctx.currentTime;
    if (typeof this.originalGain.gain.setTargetAtTime === 'function') {
      this.originalGain.gain.setTargetAtTime(originalVol, now, 0.005);
      this.stemsMasterGain.gain.setTargetAtTime(stemsVol, now, 0.005);
    } else {
      this.originalGain.gain.value = originalVol;
      this.stemsMasterGain.gain.value = stemsVol;
    }
  }

  /**
   * Load original uploaded audio source into dual-bus player.
   * Accepts either an already decoded AudioBuffer or a URL string.
   * @param {AudioBuffer|string} bufferOrUrl
   */
  async loadOriginalAudio(bufferOrUrl) {
    if (!bufferOrUrl) {
      this.originalAudioBuffer = null;
      return false;
    }

    if (typeof bufferOrUrl === 'object' && typeof bufferOrUrl.duration === 'number') {
      this.originalAudioBuffer = bufferOrUrl;
      if (bufferOrUrl.duration > this.duration) {
        this.duration = bufferOrUrl.duration;
      }
      return true;
    }

    if (typeof bufferOrUrl === 'string') {
      if (!this.ctx && typeof window !== 'undefined') {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
          this.ctx = new AudioContextClass();
          this._initAudioGraph();
        }
      }
      if (!this.ctx) return false;

      try {
        const resp = await fetch(bufferOrUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const ab = await resp.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(ab);
        this.originalAudioBuffer = decoded;
        if (decoded.duration > this.duration) {
          this.duration = decoded.duration;
        }
        return true;
      } catch (err) {
        console.warn('[AudioStemPlayer] Failed to load original audio:', err);
        this.originalAudioBuffer = null;
        return false;
      }
    }

    return false;
  }

  hasOriginalAudio() {
    return Boolean(this.originalAudioBuffer);
  }

  isLoaded() {
    return Object.values(this.buffers).some((buf) => buf !== null) || Boolean(this.originalAudioBuffer);
  }

  isStemLoaded(track) {
    return Boolean(this.buffers[track]);
  }

  async loadStems(stemUrls = {}) {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        this.ctx = new AudioContextClass();
        this._initAudioGraph();
      }
    }
    if (!this.ctx) return false;

    const stemKeys = Array.from(new Set([...Object.keys(stemUrls || {}), 'keys', 'drums', 'vocals']));
    const loadPromises = stemKeys.map(async (track) => {
      this.getOrCreateTrackGain(track);
      const url = stemUrls ? stemUrls[track] : null;
      if (!url) {
        this.buffers[track] = null;
        return null;
      }
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const ab = await resp.arrayBuffer();
        const buffer = await this.ctx.decodeAudioData(ab);
        this.buffers[track] = buffer;
        return buffer;
      } catch (err) {
        console.warn(`[AudioStemPlayer] Failed to load ${track} stem:`, err);
        this.buffers[track] = null;
        return null;
      }
    });

    await Promise.all(loadPromises);

    let maxDuration = 0;
    for (const b of Object.values(this.buffers)) {
      if (b && b.duration > maxDuration) {
        maxDuration = b.duration;
      }
    }
    this.duration = maxDuration;
    return this.isLoaded();
  }

  play(startOffset = 0, onProgress = null, onEnded = null) {
    if (!this.ctx || !this.isLoaded()) return;

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    this._stopSources();

    const offset = Math.max(0, Math.min(this.duration, startOffset));
    this.pauseOffset = offset;
    this.startTime = this.ctx.currentTime - offset;
    this.isPlaying = true;
    if (onProgress) this.onProgressCallback = onProgress;
    if (onEnded) this.onEndedCallback = onEnded;

    let primarySource = null;

    for (const [track, buffer] of Object.entries(this.buffers)) {
      if (!buffer) continue;

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const gainNode = this.getOrCreateTrackGain(track);
      src.connect(gainNode);
      src.start(this.ctx.currentTime, offset);
      this.sources[track] = src;
      if (!primarySource) primarySource = src;
    }

    if (this.originalAudioBuffer && this.originalGain) {
      const origSrc = this.ctx.createBufferSource();
      origSrc.buffer = this.originalAudioBuffer;
      origSrc.connect(this.originalGain);
      origSrc.start(this.ctx.currentTime, offset);
      this.originalAudioSource = origSrc;
      if (!primarySource) primarySource = origSrc;
    }

    if (primarySource) {
      primarySource.onended = () => {
        if (!this.isPlaying) return;
        const now = this.ctx.currentTime;
        if (now - this.startTime >= this.duration - 0.1) {
          this.stop();
          if (this.onEndedCallback) {
            this.onEndedCallback();
          }
        }
      };
    }

    this._updateTrackGains();
    this._startProgressLoop();
  }

  _stopSources() {
    if (this.originalAudioSource) {
      try {
        this.originalAudioSource.onended = null;
        this.originalAudioSource.stop();
      } catch (_) {}
      this.originalAudioSource = null;
    }

    for (const track of Object.keys(this.sources)) {
      const src = this.sources[track];
      if (src) {
        try {
          src.onended = null;
          src.stop();
        } catch (_) {}
        this.sources[track] = null;
      }
    }
  }

  _startProgressLoop() {
    if (this.animationFrame) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.animationFrame);
      } else {
        clearInterval(this.animationFrame);
      }
      this.animationFrame = null;
    }

    const step = () => {
      if (!this.isPlaying || !this.ctx) return;
      const current = Math.max(0, this.ctx.currentTime - this.startTime);
      if (this.onProgressCallback) {
        this.onProgressCallback(current);
      }
      if (current >= this.duration) {
        this.stop();
        if (this.onEndedCallback) this.onEndedCallback();
        return;
      }
      if (typeof requestAnimationFrame === 'function') {
        this.animationFrame = requestAnimationFrame(step);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.animationFrame = requestAnimationFrame(step);
    }
  }

  pause() {
    if (!this.isPlaying) return;
    if (this.ctx) {
      this.pauseOffset = Math.max(0, this.ctx.currentTime - this.startTime);
    }
    this._stopSources();
    this.isPlaying = false;
    if (this.animationFrame) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.animationFrame);
      } else {
        clearInterval(this.animationFrame);
      }
      this.animationFrame = null;
    }
  }

  stop() {
    this._stopSources();
    this.isPlaying = false;
    this.pauseOffset = 0;
    if (this.animationFrame) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.animationFrame);
      } else {
        clearInterval(this.animationFrame);
      }
      this.animationFrame = null;
    }
  }

  seek(timeSec) {
    const clamped = Math.max(0, Math.min(this.duration, timeSec));
    if (this.isPlaying) {
      this.play(clamped, this.onProgressCallback, this.onEndedCallback);
    } else {
      this.pauseOffset = clamped;
    }
  }

  getCurrentTime() {
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    return Math.max(0, this.ctx.currentTime - this.startTime);
  }

  setTrackMute(track, isMuted) {
    const trackKey = track || 'keys';
    this.getOrCreateTrackGain(trackKey);
    this.trackMute[trackKey] = Boolean(isMuted);
    this._updateTrackGains();
  }

  setTrackSolo(track, isSoloed) {
    const trackKey = track || 'keys';
    this.getOrCreateTrackGain(trackKey);
    this.trackSolo[trackKey] = Boolean(isSoloed);
    this._updateTrackGains();
  }

  setTrackState(state) {
    if (!state) return;
    if (state.muted) {
      for (const [t, m] of Object.entries(state.muted)) {
        this.getOrCreateTrackGain(t);
        this.trackMute[t] = Boolean(m);
      }
    }
    if (state.soloed) {
      for (const [t, s] of Object.entries(state.soloed)) {
        this.getOrCreateTrackGain(t);
        this.trackSolo[t] = Boolean(s);
      }
    }
    this._updateTrackGains();
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, Number(val) || 0));
    if (this.masterGain && this.ctx) {
      const target = this.isMuted ? 0 : this.volume;
      if (this.masterGain.gain.setTargetAtTime) {
        this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.005);
      } else {
        this.masterGain.gain.value = target;
      }
    }
  }

  setMuted(muted) {
    this.isMuted = Boolean(muted);
    this.setVolume(this.volume);
  }

  _updateTrackGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [track, gNode] of Object.entries(this.trackGains)) {
      if (!gNode) continue;
      const audible = isTrackAudible(track, {
        muted: this.trackMute,
        soloed: this.trackSolo,
      });
      const targetVal = audible ? 1.0 : 0.0;
      if (gNode.gain && gNode.gain.setTargetAtTime) {
        gNode.gain.setTargetAtTime(targetVal, now, 0.005);
      } else if (gNode.gain) {
        gNode.gain.value = targetVal;
      }
    }
  }
}

/**
 * AuditionSynth — Instant Single-Note Preview Player
 * Models piano, guitar, violin, and synth timbres for piano roll interaction.
 */
export class AuditionSynth {
  constructor(audioContext = null, soundFontEngine = null) {
    this.ctx = null;
    this.soundFontEngine = soundFontEngine || null;
    if (audioContext) {
      this.ctx = audioContext;
    } else if (typeof window !== 'undefined') {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        this.ctx = new AudioContextClass({ latencyHint: 'interactive' });
      }
    }
    this.masterGain = null;
    if (this.ctx) {
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.5;
      this.masterGain.connect(this.ctx.destination);
      if (!this.soundFontEngine) {
        try {
          this.soundFontEngine = new SoundFontEngine(this.ctx, this.masterGain);
        } catch (_) {}
      }
    }
  }

  setSustainPedal(isDown) {
    if (this.soundFontEngine && typeof this.soundFontEngine.setSustainPedal === 'function') {
      this.soundFontEngine.setSustainPedal(isDown);
    }
  }

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  triggerAttackRelease(pitch = 60, velocity = 80, duration = 0.45, instrument = 'piano') {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.soundFontEngine && this.ctx) {
      try {
        this.soundFontEngine = new SoundFontEngine(this.ctx, this.masterGain || this.ctx.destination);
      } catch (_) {}
    }

    if (this.soundFontEngine) {
      const instLower = (instrument || 'piano').toLowerCase();
      if (instLower === 'drums' || instLower === 'drum') {
        const drumVoice = this.soundFontEngine.triggerSampleDrum(pitch, velocity);
        if (drumVoice) return drumVoice;
      }

      let sfInst = instLower;
      if (instLower === 'piano') sfInst = 'acoustic_grand_piano';
      else if (instLower === 'violin') sfInst = 'violin';
      else if (instLower === 'guitar') sfInst = 'acoustic_guitar_nylon';
      else if (instLower === 'electric_piano') sfInst = 'electric_piano';
      else if (instLower === 'choir' || instLower === 'vocal') sfInst = 'choir_aahs';
      else {
        sfInst = resolveInstrumentFamily(undefined, false, instLower);
      }

      const voice = this.soundFontEngine.triggerSampleNote(pitch, velocity, duration, sfInst, 'keys');
      if (voice) return voice;
    }

    const now = this.ctx.currentTime;
    const f0 = this.midiToFreq(pitch);
    const velNorm = Math.max(0.1, Math.min(1.0, velocity / 127));

    const noteGain = this.ctx.createGain();
    if (noteGain.gain && noteGain.gain.setValueAtTime) {
      noteGain.gain.setValueAtTime(0, now);
    } else if (noteGain.gain) {
      noteGain.gain.value = 0;
    }
    noteGain.connect(this.masterGain || this.ctx.destination);

    const inst = (instrument || 'piano').toLowerCase();

    if (inst === 'violin' || inst === 'strings') {
      // Warm bowed acoustic violin synthesis with natural 5.5Hz vibrato and soft envelope
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      const subOsc = this.ctx.createOscillator ? this.ctx.createOscillator() : null;
      if (subOsc) subOsc.type = 'sawtooth';

      const lfo = this.ctx.createOscillator ? this.ctx.createOscillator() : null;
      const lfoGain = this.ctx.createGain ? this.ctx.createGain() : null;
      if (lfo && lfoGain) {
        if (lfo.frequency.setValueAtTime) lfo.frequency.setValueAtTime(5.5, now);
        else lfo.frequency.value = 5.5;
        if (lfoGain.gain.setValueAtTime) lfoGain.gain.setValueAtTime(5.0, now);
        else lfoGain.gain.value = 5.0;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        if (subOsc) lfoGain.connect(subOsc.frequency);
      }

      if (osc.frequency.setValueAtTime) osc.frequency.setValueAtTime(f0, now);
      else osc.frequency.value = f0;
      if (subOsc) {
        if (subOsc.frequency.setValueAtTime) subOsc.frequency.setValueAtTime(f0 * 2, now);
        else subOsc.frequency.value = f0 * 2;
      }

      const filter = this.ctx.createBiquadFilter ? this.ctx.createBiquadFilter() : null;
      if (filter) {
        filter.type = 'lowpass';
        const cutoff = Math.min(3200, f0 * 2.5);
        if (filter.frequency.setValueAtTime) filter.frequency.setValueAtTime(cutoff, now);
        else filter.frequency.value = cutoff;
        osc.connect(filter);
        if (subOsc) subOsc.connect(filter);
        filter.connect(noteGain);
      } else {
        osc.connect(noteGain);
        if (subOsc) subOsc.connect(noteGain);
      }

      if (noteGain.gain && noteGain.gain.linearRampToValueAtTime) {
        noteGain.gain.linearRampToValueAtTime(0.35 * velNorm, now + 0.05);
        if (noteGain.gain.setTargetAtTime) {
          noteGain.gain.setTargetAtTime(0.0001, now + duration, 0.06);
        } else {
          noteGain.gain.linearRampToValueAtTime(0, now + duration + 0.1);
        }
      }

      osc.start(now);
      if (subOsc) subOsc.start(now);
      if (lfo) lfo.start(now);
      osc.stop(now + duration + 0.25);
      if (subOsc) subOsc.stop(now + duration + 0.25);
      if (lfo) lfo.stop(now + duration + 0.25);
    } else if (inst === 'guitar') {
      // Plucked triangle with envelope decay
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      if (osc.frequency.setValueAtTime) osc.frequency.setValueAtTime(f0, now);
      else osc.frequency.value = f0;

      const filter = this.ctx.createBiquadFilter ? this.ctx.createBiquadFilter() : null;
      if (filter) {
        filter.type = 'lowpass';
        const cutoff = Math.min(8000, f0 * 6);
        if (filter.frequency.setValueAtTime) filter.frequency.setValueAtTime(cutoff, now);
        else filter.frequency.value = cutoff;
        if (filter.frequency.exponentialRampToValueAtTime) {
          filter.frequency.exponentialRampToValueAtTime(Math.max(200, f0 * 1.5), now + duration);
        }
        osc.connect(filter);
        filter.connect(noteGain);
      } else {
        osc.connect(noteGain);
      }

      if (noteGain.gain && noteGain.gain.linearRampToValueAtTime) {
        noteGain.gain.linearRampToValueAtTime(0.4 * velNorm, now + 0.005);
        if (noteGain.gain.setTargetAtTime) {
          noteGain.gain.setTargetAtTime(0, now + 0.02, 0.15);
        } else {
          noteGain.gain.linearRampToValueAtTime(0, now + duration);
        }
      }

      osc.start(now);
      osc.stop(now + duration + 0.2);
    } else {
      // Grand Piano: fundamental sine + harmonic overtone
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      if (osc.frequency.setValueAtTime) osc.frequency.setValueAtTime(f0, now);
      else osc.frequency.value = f0;

      const oscHarmonic = this.ctx.createOscillator();
      oscHarmonic.type = 'triangle';
      if (oscHarmonic.frequency.setValueAtTime) oscHarmonic.frequency.setValueAtTime(f0 * 2, now);
      else oscHarmonic.frequency.value = f0 * 2;

      const harmGain = this.ctx.createGain();
      harmGain.gain.value = 0.25 * velNorm;

      osc.connect(noteGain);
      oscHarmonic.connect(harmGain);
      harmGain.connect(noteGain);

      if (noteGain.gain && noteGain.gain.linearRampToValueAtTime) {
        noteGain.gain.linearRampToValueAtTime(0.4 * velNorm, now + 0.003);
        if (noteGain.gain.setTargetAtTime) {
          noteGain.gain.setTargetAtTime(0, now + 0.01, 0.25);
        } else {
          noteGain.gain.linearRampToValueAtTime(0, now + duration);
        }
      }

      osc.start(now);
      oscHarmonic.start(now);
      osc.stop(now + duration + 0.3);
      oscHarmonic.stop(now + duration + 0.3);
    }
  }
}

if (typeof window !== 'undefined') {
  window.StudioSynth = StudioSynth;
  window.AudioStemPlayer = AudioStemPlayer;
  window.AuditionSynth = AuditionSynth;
}
