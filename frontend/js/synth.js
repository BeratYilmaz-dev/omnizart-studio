/**
 * StudioSynth — High-Performance, Distortion-Free Web Audio Synthesizer
 * Uses real-time active voice pooling, soft polyphony limiting, and dynamics limiter.
 * Adapted for Omnizart Studio polyphonic playback.
 */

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
    this.maxPolyphony = 12;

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

  setMuted(muted) {
    this.isMuted = muted;
    this.setVolume(this.volume);
  }

  midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /**
   * Trigger a single note preview (e.g. clicking piano keys or roll notes)
   */
  triggerNote(pitch, velocity = 80, duration = 0.4) {
    this.init();
    if (!this.ctx) return;

    const freq = this.midiToFreq(pitch);
    const gainVal = Math.min(0.35, (velocity / 127) * 0.35);
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const voiceGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3000, now);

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
      // Warm acoustic-style piano
      osc.type = 'triangle';
      filter.frequency.setValueAtTime(2800, now);
      filter.frequency.exponentialRampToValueAtTime(800, now + duration);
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
        candidateNotes.push(n);
        if (candidateNotes.length >= this.maxPolyphony) break;
      }
    }

    candidateNotes.forEach((note) => {
      const noteId = `${note.pitch}_${note.start}`;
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
    const now = this.ctx.currentTime;
    const baseFreq = this.midiToFreq(note.pitch);
    const gainVal = Math.min(0.28, ((note.velocity || 80) / 127) * 0.28);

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
    const now = this.ctx.currentTime;
    try {
      voice.voiceGain.gain.cancelScheduledValues(now);
      voice.voiceGain.gain.setValueAtTime(voice.voiceGain.gain.value, now);
      voice.voiceGain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      voice.osc.stop(now + 0.04);
      setTimeout(() => {
        try {
          voice.osc.disconnect();
          voice.voiceGain.disconnect();
          voice.filter.disconnect();
        } catch (_) {}
      }, 50);
    } catch (_) {}

    this.activeVoices.delete(noteId);
  }

  stopVoices() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [_, voice] of this.activeVoices.entries()) {
      try {
        voice.voiceGain.gain.cancelScheduledValues(now);
        voice.voiceGain.gain.setValueAtTime(0.0001, now);
        voice.osc.stop(now);
        voice.osc.disconnect();
        voice.voiceGain.disconnect();
        voice.filter.disconnect();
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

