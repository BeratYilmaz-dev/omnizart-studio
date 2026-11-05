/**
 * Interactive HTML5 Canvas Piano Roll
 * Adapted for Omnizart Studio — High-Performance Zero-Dependency DAW Engine
 */

import { parseMidi } from './api-client.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function getNoteName(midi) {
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export function isBlackKey(midi) {
  return [1, 3, 6, 8, 10].includes(midi % 12);
}

export class PianoRoll {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.notes = [];
    this.duration = 10;
    this.playheadTime = 0;
    this.showPitchBends = false;
    this.bpm = options.bpm || 120;
    this.timeSignature = options.timeSignature || '4/4';

    // Layout & Viewport config
    this.pixelsPerSecond = 140;
    this.noteHeight = 18;
    this.keyWidth = 56;
    this.rulerHeight = 28;
    this.scrollX = 0;
    this.minMidi = 48; // C3
    this.maxMidi = 84; // C6

    this.hoveredNote = null;
    this.selectedNote = null;
    this.isDraggingPlayhead = false;
    this.isPanning = false;
    this.lastMouseX = 0;

    this.synth = options.synth || null;
    this.onSeekCallback = options.onSeek || null;
    this.onNoteSelectCallback = options.onNoteSelect || null;
    this.theme = 'dark';

    this.initEvents();
    this.resize();
  }

  setTheme(theme) {
    this.theme = theme;
    this.render();
  }

  setSynth(synth) {
    this.synth = synth;
  }

  setBpm(bpm) {
    this.bpm = Math.max(30, Math.min(300, Number(bpm) || 120));
    this.render();
  }

  getMeterInfo() {
    const parts = (this.timeSignature || '4/4').split('/');
    const num = Math.max(1, parseInt(parts[0], 10) || 4);
    const den = Math.max(1, parseInt(parts[1], 10) || 4);
    const bpm = Math.max(30, this.bpm || 120);
    const unitSec = (60.0 / bpm) * (4.0 / den);
    const barSec = unitSec * num;

    return {
      num,
      den,
      bpm,
      unitSec,
      barSec
    };
  }

  /**
   * Load notes from an ArrayBuffer (MIDI file) or parsed note array.
   * @param {ArrayBuffer|Array<object>} source
   * @param {number} [totalDuration]
   */
  loadSource(source, totalDuration) {
    if (source instanceof ArrayBuffer) {
      const parsed = parseMidi(source);
      this.setNotes(parsed.notes, parsed.duration, parsed.minPitch, parsed.maxPitch);
      return parsed;
    } else if (Array.isArray(source)) {
      this.setNotes(source, totalDuration);
      return { notes: source, duration: totalDuration || this.duration };
    }
  }

  setNotes(notes, totalDuration, minPitch, maxPitch) {
    this.notes = notes || [];
    this.duration = Math.max(1.0, totalDuration || 10.0);

    if (this.notes.length > 0) {
      const minP = this.notes.reduce((min, n) => (n.pitch < min ? n.pitch : min), this.notes[0].pitch);
      const maxP = this.notes.reduce((max, n) => (n.pitch > max ? n.pitch : max), this.notes[0].pitch);
      this.minMidi = minPitch !== undefined ? minPitch : Math.max(21, minP - 2);
      this.maxMidi = maxPitch !== undefined ? maxPitch : Math.min(108, maxP + 2);
    } else {
      this.minMidi = 48;
      this.maxMidi = 84;
    }

    const availW = (this.canvas.clientWidth || 800) - this.keyWidth;
    this.pixelsPerSecond = (this.duration * 120 < availW)
      ? Math.max(80, (availW - 40) / this.duration)
      : 140;

    this.scrollX = 0;
    this.playheadTime = 0;
    this.resize();
  }

  resize() {
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const rect = this.canvas.getBoundingClientRect();
    this.width = rect.width || 800;
    const totalKeys = (this.maxMidi - this.minMidi + 1);
    const reqH = this.rulerHeight + (totalKeys * this.noteHeight);
    const containerHeight = Math.max(rect.height || 420, reqH);

    this.canvas.width = this.width * dpr;
    this.canvas.height = containerHeight * dpr;
    this.height = containerHeight;

    this.ctx.resetTransform();
    this.ctx.scale(dpr, dpr);
    this.render();
  }

  setPlayhead(seconds) {
    this.playheadTime = Math.max(0, Math.min(this.duration, seconds));
    const px = this.timeToX(this.playheadTime);
    const margin = 120;
    if (px > this.width - margin) {
      this.scrollX += (px - (this.width - margin));
    } else if (px < this.keyWidth + 20 && this.scrollX > 0) {
      this.scrollX = Math.max(0, (this.playheadTime * this.pixelsPerSecond) - 40);
    }
    this.render();
  }

  zoom(delta) {
    const centerTime = (this.scrollX + (this.width - this.keyWidth) / 2) / this.pixelsPerSecond;
    const factor = delta > 0 ? 1.25 : 0.8;
    this.pixelsPerSecond = Math.max(30, Math.min(600, this.pixelsPerSecond * factor));
    this.scrollX = Math.max(0, (centerTime * this.pixelsPerSecond) - (this.width - this.keyWidth) / 2);
    this.render();
  }

  zoomVertical(delta) {
    const factor = delta > 0 ? 1.2 : 0.85;
    this.noteHeight = Math.max(12, Math.min(36, Math.round(this.noteHeight * factor)));
    this.resize();
  }

  initEvents() {
    if (typeof window === 'undefined') return;

    window.addEventListener('resize', () => this.resize());
    this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', () => {
      this.isDraggingPlayhead = false;
      this.isPanning = false;
    });

    // Touch events for mobile scrub and navigation
    const touchProxy = (t) => ({ clientX: t.clientX, clientY: t.clientY, preventDefault: () => {} });

    this.canvas.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        this.onMouseDown(touchProxy(e.touches[0]));
      }
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1 && (this.isDraggingPlayhead || this.isPanning)) {
        this.onMouseMove(touchProxy(e.touches[0]));
      }
    }, { passive: true });

    window.addEventListener('touchend', () => {
      this.isDraggingPlayhead = false;
      this.isPanning = false;
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) {
        this.zoom(e.deltaY < 0 ? 1 : -1);
      } else {
        this.scrollX = Math.max(0, this.scrollX + (e.deltaX || e.deltaY));
        this.render();
      }
    }, { passive: false });
  }

  getCanvasCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  onMouseDown(e) {
    const { x, y } = this.getCanvasCoords(e);
    this.lastMouseX = x;

    // Piano key clicked
    if (x < this.keyWidth) {
      if (y > this.rulerHeight) {
        const pitch = this.yToMidi(y);
        if (pitch !== null && this.synth) {
          this.synth.triggerNote(pitch, 90, 0.4);
        }
      }
      return;
    }

    // Ruler clicked -> scrub playhead
    if (y <= this.rulerHeight) {
      this.isDraggingPlayhead = true;
      this.seekToX(x);
      return;
    }

    // Note clicked -> preview note
    const clickedNote = this.findNoteAt(x, y);
    if (clickedNote) {
      this.selectedNote = clickedNote;
      if (this.synth) {
        this.synth.triggerNote(clickedNote.pitch, clickedNote.velocity || 80, 0.45);
      }
      if (this.onNoteSelectCallback) {
        this.onNoteSelectCallback(clickedNote);
      }
      this.render();
      return;
    }

    if (this.selectedNote) {
      this.selectedNote = null;
      if (this.onNoteSelectCallback) this.onNoteSelectCallback(null);
      this.render();
    }

    if (e.button === 0) {
      this.seekToX(x);
      this.isDraggingPlayhead = true;
    } else if (e.button === 1) {
      this.isPanning = true;
    }
  }

  onMouseMove(e) {
    const { x, y } = this.getCanvasCoords(e);
    if (this.isDraggingPlayhead) {
      this.seekToX(x);
      return;
    }
    if (this.isPanning) {
      this.scrollX = Math.max(0, this.scrollX - (x - this.lastMouseX));
      this.lastMouseX = x;
      this.render();
      return;
    }

    if (x >= this.keyWidth && y > this.rulerHeight) {
      const hovered = this.findNoteAt(x, y);
      if (hovered !== this.hoveredNote) {
        this.hoveredNote = hovered;
        this.canvas.style.cursor = hovered ? 'pointer' : 'crosshair';
        this.render();
      }
    } else {
      this.canvas.style.cursor = (x < this.keyWidth && y > this.rulerHeight)
        ? 'pointer'
        : (y <= this.rulerHeight ? 'ew-resize' : 'default');
    }
  }

  seekToX(x) {
    this.playheadTime = Math.min(
      this.duration,
      Math.max(0, (x - this.keyWidth + this.scrollX) / this.pixelsPerSecond)
    );
    if (this.onSeekCallback) {
      this.onSeekCallback(this.playheadTime);
    }
    this.render();
  }

  midiToY(midi) {
    return this.rulerHeight + ((this.maxMidi - midi) * this.noteHeight);
  }

  yToMidi(y) {
    if (y < this.rulerHeight) return null;
    const midi = this.maxMidi - Math.floor((y - this.rulerHeight) / this.noteHeight);
    return (midi >= this.minMidi && midi <= this.maxMidi) ? midi : null;
  }

  timeToX(seconds) {
    return this.keyWidth + (seconds * this.pixelsPerSecond) - this.scrollX;
  }

  findNoteAt(x, y) {
    if (x < this.keyWidth || y < this.rulerHeight) return null;
    const time = (x - this.keyWidth + this.scrollX) / this.pixelsPerSecond;
    const midi = this.yToMidi(y);
    if (midi === null) return null;

    const timePad = Math.max(0.08, 12 / this.pixelsPerSecond);
    const yOffset = (y - this.rulerHeight) % this.noteHeight;

    for (let i = this.notes.length - 1; i >= 0; i--) {
      const n = this.notes[i];
      const pitchDiff = Math.abs(n.pitch - midi);
      if (pitchDiff === 0 || (pitchDiff === 1 && (yOffset < 4 || yOffset > this.noteHeight - 4))) {
        if (time >= (n.start - timePad) && time <= (Math.max(n.end, n.start + timePad) + timePad)) {
          return n;
        }
      }
    }
    return null;
  }

  render() {
    const { ctx, width: w, height: h } = this;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const isLight = (this.theme === 'light');

    // 1. Background pitch rows
    for (let midi = this.maxMidi; midi >= this.minMidi; midi--) {
      const y = this.midiToY(midi);
      const isBlack = isBlackKey(midi);
      ctx.fillStyle = isLight
        ? (isBlack ? '#eef2f6' : '#ffffff')
        : (isBlack ? '#0d0e12' : '#12141a');
      ctx.fillRect(this.keyWidth, y, w - this.keyWidth, this.noteHeight);

      ctx.strokeStyle = (midi % 12 === 0)
        ? (isLight ? '#cbd5e1' : '#2b313d')
        : (isLight ? '#e2e6ed' : '#1a1d24');
      ctx.lineWidth = (midi % 12 === 0) ? 1 : 0.5;
      ctx.beginPath();
      ctx.moveTo(this.keyWidth, y + this.noteHeight);
      ctx.lineTo(w, y + this.noteHeight);
      ctx.stroke();
    }

    // 2. Vertical musical grid (measures & beats)
    const meter = this.getMeterInfo();
    const vStart = Math.max(0, (this.scrollX - 20) / this.pixelsPerSecond);
    const vEnd = (this.scrollX + w - this.keyWidth + 20) / this.pixelsPerSecond;

    const { barSec, unitSec } = meter;
    const barPx = barSec * this.pixelsPerSecond;
    let barStep = 1;
    while (barStep * barPx < 25) barStep *= 2;

    const sBar = Math.max(0, Math.floor(vStart / barSec));
    const eBar = Math.ceil(vEnd / barSec) + 1;

    for (let m = sBar; m <= eBar; m++) {
      const barStartTime = m * barSec;
      const xBar = this.timeToX(barStartTime);

      if (xBar >= this.keyWidth && xBar <= w && (m % barStep === 0)) {
        ctx.strokeStyle = isLight ? '#cbd5e1' : '#384152';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(xBar, this.rulerHeight);
        ctx.lineTo(xBar, h);
        ctx.stroke();
      }

      if (barPx >= 35 && (m % barStep === 0)) {
        for (let b = 1; b < meter.num; b++) {
          const beatTime = barStartTime + (b * unitSec);
          const xBeat = this.timeToX(beatTime);
          if (xBeat >= this.keyWidth && xBeat <= w) {
            ctx.strokeStyle = isLight ? '#eef2f7' : '#1a1d25';
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            ctx.moveTo(xBeat, this.rulerHeight);
            ctx.lineTo(xBeat, h);
            ctx.stroke();
          }
        }
      }
    }

    // 3. Render notes, piano keys, ruler, and playhead
    this.renderNotes(isLight);
    this.renderPianoKeys(isLight);
    this.renderRuler(isLight);
    this.renderPlayhead(isLight);
    if (this.hoveredNote) {
      this.renderTooltip(this.hoveredNote, isLight);
    }
  }

  renderNotes(isLight) {
    const ctx = this.ctx;
    for (let i = 0; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.pitch < this.minMidi || note.pitch > this.maxMidi) continue;

      const x = this.timeToX(note.start);
      const noteW = Math.max(3, (note.duration || (note.end - note.start)) * this.pixelsPerSecond);
      const y = this.midiToY(note.pitch);
      if (x + noteW < this.keyWidth || x > this.width) continue;

      const isSel = this.selectedNote === note;
      const isHov = this.hoveredNote === note;
      const velRatio = Math.max(0.3, (note.velocity || 80) / 127);

      ctx.fillStyle = isSel
        ? '#ef4444'
        : (isHov
          ? (isLight ? '#d97706' : '#fbbf24')
          : (isLight ? `rgba(217, 119, 6, ${0.8 + velRatio * 0.2})` : `rgba(245, 158, 11, ${0.75 + velRatio * 0.25})`));

      const drawX = Math.max(this.keyWidth, x);
      const drawW = Math.max(6, ((x < this.keyWidth) ? (x + noteW - this.keyWidth) : noteW) - 1);

      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(drawX, y + 1, drawW, this.noteHeight - 2, 2);
      } else {
        ctx.rect(drawX, y + 1, drawW, this.noteHeight - 2);
      }
      ctx.fill();

      ctx.strokeStyle = (isSel || isHov) ? '#ffffff' : 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = isSel ? 2 : (isHov ? 1.5 : 0.8);
      ctx.stroke();

      if (drawW > 18) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.min(10, this.noteHeight - 5)}px 'JetBrains Mono', monospace`;
        ctx.fillText(getNoteName(note.pitch), drawX + 3, y + this.noteHeight - 4);
      }
    }
  }

  renderPianoKeys(isLight) {
    const { ctx, keyWidth: w, rulerHeight: rh, height: h } = this;
    ctx.fillStyle = isLight ? '#f8fafc' : '#0c0d10';
    ctx.fillRect(0, rh, w, h - rh);

    for (let midi = this.maxMidi; midi >= this.minMidi; midi--) {
      const y = this.midiToY(midi);
      const isBlack = isBlackKey(midi);
      const keyW = isBlack ? w * 0.62 : w;

      ctx.fillStyle = isLight
        ? (isBlack ? '#1e293b' : '#ffffff')
        : (isBlack ? '#181b22' : '#e2e8f0');
      ctx.strokeStyle = isLight ? '#cbd5e1' : '#262a34';
      ctx.lineWidth = 0.5;
      ctx.fillRect(0, y, keyW, this.noteHeight);
      ctx.strokeRect(0, y, keyW, this.noteHeight);

      if (!isBlack || this.noteHeight >= 18) {
        ctx.fillStyle = isLight
          ? (isBlack ? '#94a3b8' : '#0f172a')
          : (isBlack ? '#64748b' : '#0f172a');
        ctx.font = `600 ${Math.min(9, this.noteHeight - 6)}px 'JetBrains Mono', monospace`;
        ctx.fillText(
          getNoteName(midi),
          isBlack ? 3 : w - 22,
          y + this.noteHeight - (this.noteHeight > 16 ? 5 : 3)
        );
      }

      if (midi % 12 === 0) {
        ctx.fillStyle = isLight ? '#d97706' : '#f59e0b';
        ctx.beginPath();
        ctx.arc(w - 5, y + this.noteHeight / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.strokeStyle = isLight ? '#cbd5e1' : '#2c323e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w, rh);
    ctx.lineTo(w, h);
    ctx.stroke();
  }

  renderRuler(isLight) {
    const { ctx, width: w, rulerHeight: rh, keyWidth: kw } = this;
    ctx.fillStyle = isLight ? '#f8fafc' : '#111318';
    ctx.fillRect(0, 0, w, rh);

    ctx.fillStyle = isLight ? '#eef2f6' : '#181b22';
    ctx.fillRect(0, 0, kw, rh);
    ctx.fillStyle = isLight ? '#475569' : '#f59e0b';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillText(this.timeSignature || '4/4', 6, rh - 9);

    const vStart = Math.max(0, (this.scrollX - 20) / this.pixelsPerSecond);
    const vEnd = (this.scrollX + w - kw + 20) / this.pixelsPerSecond;

    const meter = this.getMeterInfo();
    const { barSec } = meter;
    const barPx = barSec * this.pixelsPerSecond;
    let barStep = 1;
    while (barStep * barPx < 42) barStep *= 2;

    const sBar = Math.max(0, Math.floor(vStart / barSec));
    const eBar = Math.ceil(vEnd / barSec) + 1;

    for (let m = sBar; m <= eBar; m++) {
      const barStartTime = m * barSec;
      const x = this.timeToX(barStartTime);
      if (x < kw || x > w) continue;

      const barNum = m + 1;

      ctx.strokeStyle = isLight ? '#94a3b8' : '#475062';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, rh);
      ctx.stroke();

      if ((barNum - 1) % barStep === 0) {
        ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
        ctx.font = '700 10.5px "JetBrains Mono", monospace';
        ctx.fillText(`${barNum}`, x + 4, 12);

        ctx.fillStyle = isLight ? '#64748b' : '#6b7280';
        ctx.font = '500 8.5px "JetBrains Mono", monospace';
        ctx.fillText(`${barStartTime.toFixed(1)}s`, x + 4, rh - 3);
      }
    }

    ctx.strokeStyle = isLight ? '#cbd5e1' : '#232730';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rh);
    ctx.lineTo(w, rh);
    ctx.stroke();
  }

  renderPlayhead(isLight) {
    const x = this.timeToX(this.playheadTime);
    if (x < this.keyWidth || x > this.width) return;
    const ctx = this.ctx;

    ctx.strokeStyle = isLight ? '#0f172a' : '#f8fafc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, this.height);
    ctx.stroke();

    ctx.fillStyle = isLight ? '#d97706' : '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(x - 5, 0);
    ctx.lineTo(x + 5, 0);
    ctx.lineTo(x, this.rulerHeight - 2);
    ctx.closePath();
    ctx.fill();
  }

  renderTooltip(note, isLight) {
    const ctx = this.ctx;
    const x = Math.min(this.width - 170, Math.max(this.keyWidth + 10, this.timeToX(note.start)));
    const y = Math.max(this.rulerHeight + 8, this.midiToY(note.pitch) - 54);
    const freq = (440 * Math.pow(2, (note.pitch - 69) / 12)).toFixed(1);

    ctx.fillStyle = isLight ? '#ffffff' : '#181b22';
    ctx.strokeStyle = isLight ? '#cbd5e1' : '#38bdf8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, 160, 48, 4);
    } else {
      ctx.rect(x, y, 160, 48);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isLight ? '#0f172a' : '#f1f3f7';
    ctx.font = '600 11px "Inter", sans-serif';
    ctx.fillText(`${getNoteName(note.pitch)} · ${freq} Hz`, x + 8, y + 16);

    ctx.fillStyle = isLight ? '#64748b' : '#8b94a5';
    ctx.font = '10px "JetBrains Mono", monospace';
    const dur = note.duration || (note.end - note.start);
    ctx.fillText(`${note.start.toFixed(2)}s — ${(note.end || (note.start + dur)).toFixed(2)}s (${dur.toFixed(2)}s)`, x + 8, y + 30);
    ctx.fillText(`Velocity: ${note.velocity || 80}`, x + 8, y + 42);
  }
}

if (typeof window !== 'undefined') {
  window.PianoRoll = PianoRoll;
  window.getNoteName = getNoteName;
}

