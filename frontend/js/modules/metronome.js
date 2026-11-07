/**
 * Omnizart Studio — High-Precision Web Audio Metronome Engine
 * Ported from Basic Pitch Studio.
 * Continuous, drift-free lookahead scheduler with linear-ramp click synthesis.
 * Resilient against tempo changes, background tabs, and browser suspend states.
 */

export class MetronomeEngine {
  constructor(options = {}) {
    this.ctx = null;
    this.masterGain = null;
    this.bpm = options.bpm || 120;
    this.timeSignature = options.timeSignature || '4/4';
    this.volume = 0.35; // Gentle, non-fatiguing background presence
    this.isRunning = false;

    this.nextNoteTime = 0.0;
    this.lastBeatTime = 0.0;
    this.currentBeat = 0;
    this.timerId = null;
    this.lookahead = 25.0; // Scheduler polling interval (ms)
    this.scheduleAheadTime = 0.10; // Schedule window into future (seconds)

    this.onTick = options.onTick || null;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setBpm(bpm) {
    this.bpm = Math.max(30, Math.min(300, Number(bpm) || 120));
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.isRunning && this.ctx) {
      const { beatSec } = this.getMeterInfo();
      const now = this.ctx.currentTime;
      if (this.lastBeatTime > 0) {
        this.nextNoteTime = Math.max(now + 0.005, this.lastBeatTime + beatSec);
      } else {
        this.nextNoteTime = now + 0.005;
      }
    }
  }

  setRhythmInfo(rhythm) {
    if (!rhythm) return;
    this.aksakSubdivisions = rhythm.subdivisions || null;
    if (rhythm.bpm) this.bpm = Math.max(30, Math.min(300, Number(rhythm.bpm) || 120));
    if (rhythm.time_signature) this.timeSignature = rhythm.time_signature;
    this.currentBeat = 0;
  }

  setTimeSignature(ts) {
    if (ts && typeof ts === 'string') {
      this.timeSignature = ts;
      this.currentBeat = 0;
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  getMeterInfo() {
    const parts = (this.timeSignature || '4/4').split('/');
    const num = Math.max(1, parseInt(parts[0], 10) || 4);
    const den = Math.max(1, parseInt(parts[1], 10) || 4);
    const unitSec = (60.0 / Math.max(30, this.bpm)) * (4.0 / den);

    let subdivisions = this.aksakSubdivisions;
    if (!subdivisions) {
      if (num === 9 && den === 8) subdivisions = [2, 2, 2, 3];
      else if (num === 7 && den === 8) subdivisions = [2, 2, 3];
      else if (num === 5 && den === 8) subdivisions = [2, 3];
      else if (num === 6 && den === 8) subdivisions = [3, 3];
      else subdivisions = Array(num).fill(1);
    }

    return {
      num,
      den,
      unitSec,
      subdivisions,
      beatSec: unitSec,
    };
  }

  nextNote() {
    const { subdivisions, unitSec } = this.getMeterInfo();
    const count = subdivisions.length;
    const durInUnits = subdivisions[this.currentBeat % count];
    const durSec = durInUnits * unitSec;

    this.lastBeatTime = this.nextNoteTime;
    this.nextNoteTime += durSec;
    this.currentBeat = (this.currentBeat + 1) % count;
  }

  scheduleNote(beatNumber, time) {
    if (!this.ctx || !this.masterGain) return;

    const isAccent = beatNumber === 0;
    const osc = this.ctx.createOscillator();
    const noteGain = this.ctx.createGain();

    osc.type = 'sine';
    // Clear, woody metronome clicks: High click for downbeat, crisp mid click for inner beats
    osc.frequency.setValueAtTime(isAccent ? 1600 : 950, time);

    const peakGain = isAccent ? 0.70 : 0.45;
    noteGain.gain.setValueAtTime(0.0001, time);
    noteGain.gain.linearRampToValueAtTime(peakGain, time + 0.001);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

    osc.connect(noteGain);
    noteGain.connect(this.masterGain);

    osc.start(time);
    osc.stop(time + 0.05);

    if (this.onTick) {
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      setTimeout(() => {
        if (this.isRunning && this.onTick) {
          this.onTick(beatNumber, isAccent);
        }
      }, delayMs);
    }
  }

  scheduler() {
    while (this.ctx && this.nextNoteTime < this.ctx.currentTime + this.scheduleAheadTime) {
      this.scheduleNote(this.currentBeat, this.nextNoteTime);
      this.nextNote();
    }
    if (this.isRunning) {
      this.timerId = setTimeout(() => this.scheduler(), this.lookahead);
    }
  }

  start() {
    if (this.isRunning) return;
    this.init();
    if (!this.ctx) return;

    this.isRunning = true;
    this.currentBeat = 0;
    this.lastBeatTime = 0.0;
    this.nextNoteTime = this.ctx.currentTime + 0.02;

    this.scheduler();
  }

  stop() {
    this.isRunning = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.currentBeat = 0;
    this.lastBeatTime = 0.0;
  }

  toggle() {
    if (this.isRunning) {
      this.stop();
      return false;
    } else {
      this.start();
      return true;
    }
  }
}

