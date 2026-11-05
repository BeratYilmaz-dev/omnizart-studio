/**
 * StudioSynth — High-Performance, Distortion-Free Web Audio Synthesizer
 * Multi-Timbral Synthesis Engine for Omnizart Studio:
 * - Grand Piano bank for keys & accompaniment
 * - White-noise & frequency-sweep synthesis for percussion (Kick, Snare, Hi-Hat, Toms)
 * - Warm triangle/sine oscillator with gentle vibrato for vocals
 * - Track Mixer integration: real-time Mute/Solo filtering
 */

import { isTrackAudible } from './api-client.js';

function getOrCreateNoiseBuffer(ctx) {
  if (ctx._noiseBuffer) return ctx._noiseBuffer;
  const bufferSize = ctx.sampleRate * 2; // 2 seconds of white noise
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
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
    this.preset = 'piano'; // 'piano' | 'synth' | 'bell' | 'organ'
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

  init() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();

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

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setPreset(presetName) {
    this.preset = presetName;
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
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

  /**
   * Update active mute/solo state for tracks.
   * Silences active voices belonging to newly muted tracks immediately.
   * @param {{ muted?: Record<string, boolean>|Set<string>, soloed?: Record<string, boolean>|Set<string> }} state
   */
  setTrackState(state) {
    this.trackState = state || { muted: {}, soloed: {} };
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
  triggerNote(pitch, velocity = 80, duration = 0.4, track = 'keys') {
    this.init();
    if (!this.ctx) return;
    if (this.trackState && !this.isTrackAudible(track)) return;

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

    // Keys / Piano synthesis: polyphonic grand piano oscillator bank
    const freq = this.midiToFreq(pitch);
    const gainVal = Math.min(0.35, velRatio * 0.35);

    const osc = this.ctx.createOscillator();
    const voiceGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2800, now);
    filter.frequency.exponentialRampToValueAtTime(800, now + duration);

    if (this.preset === 'synth') {
      osc.type = 'sawtooth';
      filter.frequency.setValueAtTime(1800, now);
      filter.frequency.exponentialRampToValueAtTime(600, now + duration);
    } else if (this.preset === 'bell') {
      osc.type = 'sine';
      filter.frequency.setValueAtTime(4500, now);
    } else if (this.preset === 'organ') {
      osc.type = 'sine';
      filter.frequency.setValueAtTime(2400, now);
    } else {
      osc.type = 'triangle';
    }

    osc.frequency.setValueAtTime(freq, now);

    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.015);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(voiceGain);
    voiceGain.connect(filter);
    filter.connect(this.limiter);

    osc.start(now);
    osc.stop(now + duration + 0.05);

    setTimeout(() => {
      try {
        osc.disconnect();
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

    const now = this.ctx.currentTime;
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

    // 3. Keys / Grand Piano
    const baseFreq = this.midiToFreq(note.pitch);
    const gainVal = Math.min(0.28, velRatio * 0.28);

    const osc = this.ctx.createOscillator();
    const voiceGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    filter.type = 'lowpass';

    if (this.preset === 'synth') {
      osc.type = 'sawtooth';
      filter.frequency.setValueAtTime(1800, now);
    } else if (this.preset === 'bell') {
      osc.type = 'sine';
      filter.frequency.setValueAtTime(4500, now);
    } else if (this.preset === 'organ') {
      osc.type = 'sine';
      filter.frequency.setValueAtTime(2200, now);
    } else {
      osc.type = 'triangle';
      filter.frequency.setValueAtTime(2800, now);
    }

    osc.frequency.setValueAtTime(baseFreq, now);

    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(gainVal, now + 0.015);

    osc.connect(voiceGain);
    voiceGain.connect(filter);
    filter.connect(this.limiter);

    osc.start(now);

    this.activeVoices.set(noteId, {
      osc,
      voiceGain,
      filter,
      baseFreq,
      note,
      gainVal
    });
  }

  stopVoice(noteId, voice) {
    if (!voice) return;
    if (voice.isDrum) {
      if (voice.drumVoice && typeof voice.drumVoice.stop === 'function') {
        try { voice.drumVoice.stop(this.ctx.currentTime); } catch (_) {}
      }
      this.activeVoices.delete(noteId);
      return;
    }

    const now = this.ctx.currentTime;
    try {
      voice.voiceGain.gain.cancelScheduledValues(now);
      voice.voiceGain.gain.setValueAtTime(voice.voiceGain.gain.value, now);
      voice.voiceGain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      voice.osc.stop(now + 0.04);
      if (voice.lfo) {
        voice.lfo.stop(now + 0.04);
      }
      setTimeout(() => {
        try {
          voice.osc.disconnect();
          voice.voiceGain.disconnect();
          voice.filter.disconnect();
          if (voice.lfo) voice.lfo.disconnect();
          if (voice.lfoGain) voice.lfoGain.disconnect();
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
        voice.voiceGain.gain.cancelScheduledValues(now);
        voice.voiceGain.gain.setValueAtTime(0.0001, now);
        voice.osc.stop(now);
        if (voice.lfo) voice.lfo.stop(now);
        voice.osc.disconnect();
        voice.voiceGain.disconnect();
        voice.filter.disconnect();
        if (voice.lfo) voice.lfo.disconnect();
        if (voice.lfoGain) voice.lfoGain.disconnect();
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

if (typeof window !== 'undefined') {
  window.StudioSynth = StudioSynth;
}
