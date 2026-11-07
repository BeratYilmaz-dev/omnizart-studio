/**
 * Interactive HTML5 Canvas Piano Roll
 * Directly ported from basicpitch-studio with multi-track instrument coloring
 * and real-time Mute/Solo track filtering.
 */

import { parseMidi, isTrackAudible, getTrackForChannel } from './api-client.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function getNoteName(midi) {
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export function isBlackKey(midi) {
  return [1, 3, 6, 8, 10].includes(midi % 12);
}

// Multi-Track instrument color tokens for all 12 YourMT3 families + legacy keys
export const TRACK_COLORS = {
  dark: {
    piano: { base: '#f59e0b', light: '#fbbf24', border: '#d97706', rgb: '245, 158, 11' },
    guitar: { base: '#10b981', light: '#34d399', border: '#059669', rgb: '16, 185, 129' },
    bass: { base: '#6366f1', light: '#818cf8', border: '#4f46e5', rgb: '99, 102, 241' },
    drums: { base: '#f43f5e', light: '#fb7185', border: '#e11d48', rgb: '244, 63, 94' },
    strings: { base: '#8b5cf6', light: '#a78bfa', border: '#7c3aed', rgb: '139, 92, 246' },
    winds: { base: '#14b8a6', light: '#2dd4bf', border: '#0d9488', rgb: '20, 184, 166' },
    brass: { base: '#eab308', light: '#facc15', border: '#ca8a04', rgb: '234, 179, 8' },
    synth_lead: { base: '#ec4899', light: '#f472b6', border: '#db2777', rgb: '236, 72, 153' },
    synth_pad: { base: '#a855f7', light: '#c084fc', border: '#9333ea', rgb: '168, 85, 247' },
    chromatic_percussion: { base: '#06b6d4', light: '#22d3ee', border: '#0891b2', rgb: '6, 182, 212' },
    other: { base: '#64748b', light: '#94a3b8', border: '#475569', rgb: '100, 116, 139' },
    vocals: { base: '#38bdf8', light: '#7dd3fc', border: '#0284c7', rgb: '56, 189, 248' },
    keys: { base: '#f59e0b', light: '#fbbf24', border: '#d97706', rgb: '245, 158, 11' },
  },
  light: {
    piano: { base: '#d97706', light: '#b45309', border: '#92400e', rgb: '217, 119, 6' },
    guitar: { base: '#059669', light: '#047857', border: '#065f46', rgb: '5, 150, 105' },
    bass: { base: '#4f46e5', light: '#4338ca', border: '#3730a3', rgb: '79, 70, 229' },
    drums: { base: '#e11d48', light: '#be123c', border: '#9f1239', rgb: '225, 29, 72' },
    strings: { base: '#7c3aed', light: '#6d28d9', border: '#5b21b6', rgb: '124, 58, 237' },
    winds: { base: '#0d9488', light: '#0f766e', border: '#115e59', rgb: '13, 148, 136' },
    brass: { base: '#ca8a04', light: '#a16207', border: '#854d0e', rgb: '202, 138, 4' },
    synth_lead: { base: '#db2777', light: '#be185d', border: '#9d174d', rgb: '219, 39, 119' },
    synth_pad: { base: '#9333ea', light: '#7e22ce', border: '#6b21a8', rgb: '147, 51, 234' },
    chromatic_percussion: { base: '#0891b2', light: '#0e7490', border: '#155e75', rgb: '8, 145, 178' },
    other: { base: '#475569', light: '#334155', border: '#1e293b', rgb: '71, 85, 105' },
    vocals: { base: '#0284c7', light: '#0369a1', border: '#075985', rgb: '2, 132, 199' },
    keys: { base: '#d97706', light: '#b45309', border: '#92400e', rgb: '217, 119, 6' },
  },
};

export const TOOLTIP_GLYPHS = {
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
  vocals: '🎤 Vocals',
  keys: '🎹 Keys'
};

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
    this.undoStack = [];

    // Track state: muted & soloed
    this.trackState = {
      muted: {},
      soloed: {},
    };

    this.synth = options.synth || null;
    this.onSeekCallback = options.onSeek || null;
    this.onNotesChangeCallback = options.onNotesChange || null;
    this.onNoteSelectCallback = options.onNoteSelect || null;
    this.onKeyAudition = options.onKeyAudition || null;
    this.onNoteAudition = options.onNoteAudition || null;

    const docTheme = typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-theme')
      : null;
    this.theme = options.theme || docTheme || 'dark';

    this.initEvents();
    if (typeof window !== 'undefined' && window.ResizeObserver && this.canvas?.parentElement) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.canvas.parentElement && this.canvas.parentElement.clientWidth > 0) {
          this.resize();
        }
      });
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    this.resize();
  }

  setTheme(theme) {
    this.theme = theme;
    this.render();
  }

  setBpm(bpm) {
    this.bpm = Math.max(30, Math.min(300, Number(bpm) || 120));
    this.render();
  }

  setRhythmInfo(rhythm) {
    if (!rhythm) return;
    this.aksakSubdivisions = rhythm.subdivisions || null;
    if (rhythm.bpm) this.bpm = Math.max(30, Math.min(300, Number(rhythm.bpm) || 120));
    if (rhythm.time_signature) this.timeSignature = rhythm.time_signature;
    this.render();
  }

  setTimeSignature(ts) {
    if (ts && typeof ts === 'string') {
      this.timeSignature = ts;
      this.render();
    }
  }

  getMeterInfo() {
    const parts = (this.timeSignature || '4/4').split('/');
    const num = Math.max(1, parseInt(parts[0], 10) || 4);
    const den = Math.max(1, parseInt(parts[1], 10) || 4);
    const bpm = Math.max(30, this.bpm || 120);
    const unitSec = (60.0 / bpm) * (4.0 / den);

    let subdivisions = this.aksakSubdivisions;
    if (!subdivisions) {
      if (num === 9 && den === 8) subdivisions = [2, 2, 2, 3];
      else if (num === 7 && den === 8) subdivisions = [2, 2, 3];
      else if (num === 5 && den === 8) subdivisions = [2, 3];
      else if (num === 6 && den === 8) subdivisions = [3, 3];
      else subdivisions = Array(num).fill(1);
    }

    const barSec = unitSec * num;
    return {
      num,
      den,
      bpm,
      unitSec,
      subdivisions,
      beatSec: unitSec,
      barSec,
    };
  }

  saveState() {
    if (!this.notes) return;
    this.undoStack.push(
      this.notes.map((n) => ({
        ...n,
        pitch_bends: n.pitch_bends ? [...n.pitch_bends] : [],
      }))
    );
    if (this.undoStack.length > 30) this.undoStack.shift();
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    this.notes = this.undoStack.pop();
    this.selectedNote = null;
    this.onNoteSelectCallback?.(null);
    this.onNotesChangeCallback?.(this.notes);
    this.render();
    return true;
  }

  deleteSelectedNote() {
    if (!this.selectedNote) return null;
    const target = this.selectedNote;
    const success = this.deleteNote(target);
    return success ? target : null;
  }

  deleteNote(note) {
    if (!note || !this.notes) return false;
    this.saveState();
    const idx = this.notes.indexOf(note);
    if (idx !== -1) this.notes.splice(idx, 1);
    if (this.selectedNote === note) {
      this.selectedNote = null;
      this.onNoteSelectCallback?.(null);
    }
    if (this.hoveredNote === note) this.hoveredNote = null;
    this.onNotesChangeCallback?.(this.notes);
    this.render();
    return true;
  }

  transpose(semitones) {
    if (!this.notes?.length) return 0;
    this.saveState();
    this.notes.forEach((n) => {
      n.pitch = Math.max(12, Math.min(127, n.pitch + semitones));
    });
    const pitches = this.notes.map((n) => n.pitch);
    this.minMidi = Math.max(0, Math.min(...pitches) - 2);
    this.maxMidi = Math.min(127, Math.max(...pitches) + 2);
    this.resize();
    this.onNotesChangeCallback?.(this.notes);
    return semitones;
  }

  clear() {
    if (this.notes?.length) this.saveState();
    this.notes = [];
    this.selectedNote = null;
    this.hoveredNote = null;
    this.playheadTime = 0;
    this.onNotesChangeCallback?.(this.notes);
    this.render();
  }

  quantize(gridDivision) {
    const div = parseInt(gridDivision, 10);
    if (!this.notes?.length || isNaN(div) || div <= 0) {
      return { success: false, snappedCount: 0, totalCount: this.notes?.length || 0 };
    }
    this.saveState();
    const gridSec = (60.0 / Math.max(30, this.bpm || 120)) * (4.0 / div);
    let snappedCount = 0;

    this.notes.forEach((note) => {
      const rawStart = Number(note.start) || 0;
      const rawDur =
        Number(note.duration) || (Number(note.end) - rawStart) || gridSec;
      const sStart = Math.max(0, Math.round(rawStart / gridSec) * gridSec);
      const sDur = Math.max(gridSec * 0.5, Math.round(rawDur / gridSec) * gridSec);

      if (Math.abs(sStart - rawStart) > 0.001 || Math.abs(sDur - rawDur) > 0.001) snappedCount++;
      note.start = Number(sStart.toFixed(4));
      note.duration = Number(sDur.toFixed(4));
      note.end = Number((note.start + note.duration).toFixed(4));
    });

    this.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    this.onNotesChangeCallback?.(this.notes);
    this.render();
    return { success: true, snappedCount, totalCount: this.notes.length, division: div, gridSec };
  }

  setSynth(synth) {
    this.synth = synth;
  }

  /**
   * Set track mute/solo state for multi-track display.
   * @param {{ muted?: object, soloed?: object }} trackState
   */
  setTrackState(trackState) {
    this.trackState = trackState || { muted: {}, soloed: {} };
    this.render();
  }

  isTrackAudible(track) {
    return isTrackAudible(track || 'keys', this.trackState);
  }

  /**
   * Backwards-compatible viewMode setter (single unified table).
   */
  setViewMode(_mode) {
    // Single unified view mode is active
  }

  /**
   * Load notes array with optional duration, bounds, and tracks.
   */
  setNotes(notes, totalDuration, minPitch, maxPitch, tracks) {
    this.notes = notes || [];
    this.duration = Math.max(1.0, totalDuration || 10.0);
    this.tracks = tracks || { keys: [], vocals: [], drums: [] };

    if (this.notes.length > 0) {
      const pitches = this.notes.map((n) => n.pitch);
      this.minMidi = Math.max(21, minPitch !== undefined ? minPitch - 2 : Math.min(...pitches) - 3);
      this.maxMidi = Math.min(108, maxPitch !== undefined ? maxPitch + 2 : Math.max(...pitches) + 3);
    } else {
      this.minMidi = 48;
      this.maxMidi = 84;
    }

    const parent = this.canvas?.parentElement;
    const availW = ((parent && parent.clientWidth > 0) ? parent.clientWidth : (this.canvas.clientWidth || 800)) - this.keyWidth;
    this.pixelsPerSecond =
      this.duration * 120 < availW ? Math.max(100, (availW - 40) / this.duration) : 140;
    this.scrollX = 0;
    this.playheadTime = 0;
    this.resize();
  }

  loadSource(source, totalDuration) {
    if (source instanceof ArrayBuffer) {
      const parsed = parseMidi(source);
      this.setNotes(parsed.notes, parsed.duration, parsed.minPitch, parsed.maxPitch, parsed.tracks);
      return parsed;
    } else if (Array.isArray(source)) {
      this.setNotes(source, totalDuration);
      return { notes: source, duration: totalDuration || this.duration, tracks: this.tracks };
    }
  }

  resize() {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const parent = this.canvas?.parentElement;
    const parentW = (parent && parent.clientWidth > 0) ? parent.clientWidth : 0;
    const rect = this.canvas.getBoundingClientRect
      ? this.canvas.getBoundingClientRect()
      : { width: 800, height: 460 };
    // Prioritize parent element's clientWidth when available to span full width of roll-viewport
    this.width = parentW || rect.width || 800;
    const totalKeys = this.maxMidi - this.minMidi + 1;
    const reqH = this.rulerHeight + totalKeys * this.noteHeight;
    const containerHeight = Math.max(rect.height || 420, reqH);

    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(containerHeight * dpr);
    this.height = containerHeight;

    if (this.canvas.style) {
      this.canvas.style.width = '100%';
      this.canvas.style.height = `${containerHeight}px`;
    }

    if (this.ctx.setTransform) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else {
      if (this.ctx.resetTransform) {
        this.ctx.resetTransform();
      }
      this.ctx.scale(dpr, dpr);
    }
    this.render();
  }

  setPlayhead(seconds) {
    this.playheadTime = Math.max(0, seconds);
    const px = this.timeToX(this.playheadTime);
    const margin = 100;
    if (px > this.width - margin) {
      this.scrollX += px - (this.width - margin);
    } else if (px < this.keyWidth && this.scrollX > 0) {
      this.scrollX = Math.max(0, this.playheadTime * this.pixelsPerSecond - 40);
    }
    this.render();
  }

  zoom(delta) {
    const centerTime =
      (this.scrollX + (this.width - this.keyWidth) / 2) / this.pixelsPerSecond;
    const factor = delta > 0 ? 1.25 : 0.8;
    this.pixelsPerSecond = Math.max(30, Math.min(600, this.pixelsPerSecond * factor));
    this.scrollX = Math.max(
      0,
      centerTime * this.pixelsPerSecond - (this.width - this.keyWidth) / 2
    );
    this.render();
  }

  zoomVertical(delta) {
    const factor = delta > 0 ? 1.2 : 0.85;
    this.noteHeight = Math.max(12, Math.min(36, Math.round(this.noteHeight * factor)));
    this.resize();
  }

  initEvents() {
    if (typeof window === 'undefined' || !this.canvas.addEventListener) return;

    window.addEventListener('resize', () => this.resize());
    
    // Fast pointerdown for instant zero-latency note auditioning & touch interaction
    let lastDownTime = 0;
    const handleDown = (e) => {
      const now = performance.now();
      if (now - lastDownTime < 35) return;
      lastDownTime = now;
      this.onMouseDown(e);
    };

    if (typeof window !== 'undefined' && window.PointerEvent) {
      this.canvas.addEventListener('pointerdown', handleDown);
    } else {
      this.canvas.addEventListener('mousedown', handleDown);
    }
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', () => {
      this.isDraggingPlayhead = false;
      this.isPanning = false;
    });

    // Touch events for mobile scrub and navigation
    const touchProxy = (t) => ({
      clientX: t.clientX,
      clientY: t.clientY,
      preventDefault: () => {},
    });
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 1) {
          this.onMouseDown(touchProxy(e.touches[0]));
        }
      },
      { passive: true }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length === 1 && (this.isDraggingPlayhead || this.isPanning)) {
          this.onMouseMove(touchProxy(e.touches[0]));
        }
      },
      { passive: true }
    );

    window.addEventListener('touchend', () => {
      this.isDraggingPlayhead = false;
      this.isPanning = false;
    });

    const deleteDirectly = (e) => {
      e.preventDefault();
      const { x, y } = this.getCanvasCoords(e);
      const note = this.findNoteAt(x, y);
      if (note) this.deleteNote(note);
    };
    this.canvas.addEventListener('contextmenu', deleteDirectly);
    this.canvas.addEventListener('dblclick', deleteDirectly);

    window.addEventListener('keydown', (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedNote) {
        if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName))
          return;
        e.preventDefault();
        this.deleteSelectedNote();
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.ctrlKey) {
          this.zoom(e.deltaY < 0 ? 1 : -1);
        } else {
          this.scrollX = Math.max(0, this.scrollX + (e.deltaX || e.deltaY));
          this.render();
        }
      },
      { passive: false }
    );
  }

  getCanvasCoords(e) {
    if (!this.canvas.getBoundingClientRect) return { x: 0, y: 0 };
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  onMouseDown(e) {
    const { x, y } = this.getCanvasCoords(e);
    this.lastMouseX = x;

    if (x < this.keyWidth) {
      if (y > this.rulerHeight) {
        const pitch = this.yToMidi(y);
        if (pitch !== null) {
          if (this.onKeyAudition) {
            this.onKeyAudition(pitch, 90);
          } else if (this.synth) {
            this.synth.triggerNote(pitch, 90, 0.4);
          }
        }
      }
      return;
    }

    if (y <= this.rulerHeight) {
      this.isDraggingPlayhead = true;
      this.seekToX(x);
      return;
    }

    const clickedNote = this.findNoteAt(x, y);
    if (clickedNote) {
      this.selectedNote = clickedNote;
      if (this.onNoteAudition) {
        this.onNoteAudition(clickedNote.pitch, clickedNote.velocity, clickedNote.track);
      } else if (this.synth) {
        this.synth.triggerNote(clickedNote.pitch, clickedNote.velocity, 0.45, clickedNote.track);
      }
      this.onNoteSelectCallback?.(clickedNote);
      this.render();
      return;
    }

    if (this.selectedNote) {
      this.selectedNote = null;
      this.onNoteSelectCallback?.(null);
      this.render();
    }

    if (e.button === 0 || e.button === undefined) {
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
        if (this.canvas.style) {
          this.canvas.style.cursor = hovered ? 'pointer' : 'crosshair';
        }
        this.render();
      }
    } else if (this.canvas.style) {
      this.canvas.style.cursor =
        x < this.keyWidth && y > this.rulerHeight
          ? 'pointer'
          : y <= this.rulerHeight
          ? 'ew-resize'
          : 'default';
    }
  }

  seekToX(x) {
    this.playheadTime = Math.min(
      this.duration,
      Math.max(0, (x - this.keyWidth + this.scrollX) / this.pixelsPerSecond)
    );
    this.onSeekCallback?.(this.playheadTime);
    this.render();
  }

  midiToY(midi) {
    return this.rulerHeight + (this.maxMidi - midi) * this.noteHeight;
  }

  yToMidi(y) {
    if (y < this.rulerHeight) return null;
    const midi = this.maxMidi - Math.floor((y - this.rulerHeight) / this.noteHeight);
    return midi >= this.minMidi && midi <= this.maxMidi ? midi : null;
  }

  timeToX(seconds) {
    return this.keyWidth + seconds * this.pixelsPerSecond - this.scrollX;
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
      if (
        pitchDiff === 0 ||
        (pitchDiff === 1 && (yOffset < 4 || yOffset > this.noteHeight - 4))
      ) {
        if (
          time >= n.start - timePad &&
          time <= Math.max(n.end, n.start + timePad) + timePad
        ) {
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
    const isLight = this.theme === 'light';

    // 1. Background pitch rows (batched drawing)
    for (let midi = this.maxMidi; midi >= this.minMidi; midi--) {
      const y = this.midiToY(midi);
      const isBlack = isBlackKey(midi);
      ctx.fillStyle = isLight
        ? isBlack
          ? '#eef2f6'
          : '#ffffff'
        : isBlack
        ? '#0d0e12'
        : '#12141a';
      ctx.fillRect(this.keyWidth, y, w - this.keyWidth, this.noteHeight);

      ctx.strokeStyle =
        midi % 12 === 0
          ? isLight
            ? '#cbd5e1'
            : '#2b313d'
          : isLight
          ? '#e2e6ed'
          : '#1a1d24';
      ctx.lineWidth = midi % 12 === 0 ? 1 : 0.5;
      ctx.beginPath();
      ctx.moveTo(this.keyWidth, y + this.noteHeight);
      ctx.lineTo(w, y + this.noteHeight);
      ctx.stroke();
    }

    // 2. Vertical Musical Grid (Bars & Beats)
    const meter = this.getMeterInfo();
    const vStart = Math.max(0, (this.scrollX - 20) / this.pixelsPerSecond);
    const vEnd = (this.scrollX + w - this.keyWidth + 20) / this.pixelsPerSecond;

    const { barSec, unitSec, subdivisions } = meter;
    const barPx = barSec * this.pixelsPerSecond;
    let barStep = 1;
    while (barStep * barPx < 25) barStep *= 2;

    const sBar = Math.max(0, Math.floor(vStart / barSec));
    const eBar = Math.ceil(vEnd / barSec) + 1;

    for (let m = sBar; m <= eBar; m++) {
      const barStartTime = m * barSec;
      const xBar = this.timeToX(barStartTime);

      // Draw solid measure bar line
      if (xBar >= this.keyWidth && xBar <= w && m % barStep === 0) {
        ctx.strokeStyle = isLight ? '#cbd5e1' : '#384152';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(xBar, this.rulerHeight);
        ctx.lineTo(xBar, h);
        ctx.stroke();
      }

      // Draw asymmetric beat subdivision lines within measure
      if (
        barPx >= 35 &&
        subdivisions &&
        subdivisions.length > 1 &&
        m % barStep === 0
      ) {
        let accUnits = 0;
        for (let sIdx = 0; sIdx < subdivisions.length - 1; sIdx++) {
          accUnits += subdivisions[sIdx];
          const beatTime = barStartTime + accUnits * unitSec;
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

    // 3. Notes, Piano Keys, Ruler, Playhead & Tooltip
    this.renderNotes(isLight);
    this.renderPianoKeys(isLight);
    this.renderRuler(isLight);
    this.renderPlayhead(isLight);
    if (this.hoveredNote) this.renderTooltip(this.hoveredNote, isLight);
  }

  renderNotes(isLight) {
    const ctx = this.ctx;
    const themeKey = isLight ? 'light' : 'dark';
    const palette = TRACK_COLORS[themeKey];

    for (let i = 0; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.pitch < this.minMidi || note.pitch > this.maxMidi) continue;

      const track = note.track || 'keys';
      const isAudible = this.isTrackAudible(track);

      const x = this.timeToX(note.start);
      const noteW = Math.max(3, note.duration * this.pixelsPerSecond);
      const y = this.midiToY(note.pitch);
      if (x + noteW < this.keyWidth || x > this.width) continue;

      const isSel = this.selectedNote === note;
      const isHov = this.hoveredNote === note;
      const velRatio = Math.max(0.3, (note.velocity || 80) / 127);
      const trackColor = palette[track] || palette.keys;

      if (isSel) {
        ctx.fillStyle = '#ef4444';
      } else if (isHov) {
        ctx.fillStyle = isLight ? trackColor.border : trackColor.light;
      } else if (!isAudible) {
        // Dimmed out when track is muted in the mixer
        ctx.fillStyle = `rgba(${trackColor.rgb}, 0.15)`;
      } else {
        const alpha = (0.75 + velRatio * 0.25).toFixed(2);
        ctx.fillStyle = `rgba(${trackColor.rgb}, ${alpha})`;
      }

      const drawX = Math.max(this.keyWidth, x);
      const drawW = Math.max(
        6,
        (x < this.keyWidth ? x + noteW - this.keyWidth : noteW) - 1
      );

      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(drawX, y + 1, drawW, this.noteHeight - 2, 2);
      } else {
        ctx.rect(drawX, y + 1, drawW, this.noteHeight - 2);
      }
      ctx.fill();

      ctx.strokeStyle = isSel || isHov
        ? '#ffffff'
        : !isAudible
        ? 'rgba(0, 0, 0, 0.1)'
        : isLight
        ? trackColor.border
        : 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = isSel ? 2 : isHov ? 1.5 : 0.8;
      ctx.stroke();

      if (drawW > 18 && isAudible) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.min(10, this.noteHeight - 5)}px 'JetBrains Mono', monospace`;
        ctx.fillText(getNoteName(note.pitch), drawX + 3, y + this.noteHeight - 4);
      }

      if (this.showPitchBends && note.pitch_bends?.length > 1 && isAudible) {
        this.renderPitchBends(note, drawX, drawW, y);
      }
    }
  }

  renderPitchBends(note, noteX, noteW, noteY) {
    const ctx = this.ctx;
    const bends = note.pitch_bends;
    const stepX = noteW / (bends.length - 1);
    const centerY = noteY + this.noteHeight / 2;

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let j = 0; j < bends.length; j++) {
      const bx = noteX + j * stepX;
      const by = Math.max(
        noteY,
        Math.min(
          noteY + this.noteHeight,
          centerY - bends[j] * 0.03125 * (this.noteHeight * 0.65)
        )
      );
      if (j === 0) ctx.moveTo(bx, by);
      else ctx.lineTo(bx, by);
    }
    ctx.stroke();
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
        ? isBlack
          ? '#1e293b'
          : '#ffffff'
        : isBlack
        ? '#181b22'
        : '#e2e8f0';
      ctx.strokeStyle = isLight ? '#cbd5e1' : '#262a34';
      ctx.lineWidth = 0.5;
      ctx.fillRect(0, y, keyW, this.noteHeight);
      ctx.strokeRect(0, y, keyW, this.noteHeight);

      if (!isBlack || this.noteHeight >= 18) {
        ctx.fillStyle = isLight
          ? isBlack
            ? '#94a3b8'
            : '#0f172a'
          : isBlack
          ? '#64748b'
          : '#0f172a';
        ctx.font = `600 ${Math.min(9, this.noteHeight - 6)}px 'JetBrains Mono', monospace`;
        ctx.fillText(
          getNoteName(midi),
          isBlack ? 3 : w - 22,
          y + this.noteHeight - (this.noteHeight > 16 ? 5 : 3)
        );
      }

      // Orange dot on C keys (C1, C2, C3...)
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
    const meter = this.getMeterInfo();
    ctx.fillStyle = isLight ? '#475569' : '#f59e0b';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillText(this.timeSignature || '4/4', 6, rh - 9);

    const vStart = Math.max(0, (this.scrollX - 20) / this.pixelsPerSecond);
    const vEnd = (this.scrollX + w - kw + 20) / this.pixelsPerSecond;

    const { barSec, unitSec, subdivisions } = meter;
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

      // Subdivisions ticks on ruler
      if (barPx >= 45 && subdivisions && subdivisions.length > 1) {
        let acc = 0;
        for (let sIdx = 0; sIdx < subdivisions.length - 1; sIdx++) {
          acc += subdivisions[sIdx];
          const xSub = this.timeToX(barStartTime + acc * unitSec);
          if (xSub >= kw && xSub <= w) {
            ctx.strokeStyle = isLight ? '#cbd5e1' : '#282e3a';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(xSub, rh - 6);
            ctx.lineTo(xSub, rh);
            ctx.stroke();
          }
        }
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
    if (ctx.closePath) ctx.closePath();
    ctx.fill();
  }

  renderTooltip(note, isLight) {
    const ctx = this.ctx;
    const x = Math.min(
      this.width - 190,
      Math.max(this.keyWidth + 10, this.timeToX(note.start))
    );
    const y = Math.max(this.rulerHeight + 8, this.midiToY(note.pitch) - 58);
    const freq = (440 * Math.pow(2, (note.pitch - 69) / 12)).toFixed(1);
    const track = note.track || 'piano';
    const trackLabel = TOOLTIP_GLYPHS[track] || TOOLTIP_GLYPHS.keys || '🎹 Piano';

    ctx.fillStyle = isLight ? '#ffffff' : '#181b22';
    ctx.strokeStyle = isLight ? '#cbd5e1' : '#38bdf8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, 180, 52, 4);
    } else {
      ctx.rect(x, y, 180, 52);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isLight ? '#0f172a' : '#f1f3f7';
    ctx.font = '600 11px "Inter", sans-serif';
    ctx.fillText(`${trackLabel} · ${getNoteName(note.pitch)} (${freq} Hz)`, x + 8, y + 16);

    ctx.fillStyle = isLight ? '#64748b' : '#8b94a5';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText(
      `${note.start.toFixed(2)}s — ${note.end.toFixed(2)}s (${note.duration.toFixed(2)}s)`,
      x + 8,
      y + 32
    );
    ctx.fillText(`vel: ${note.velocity || 80}`, x + 8, y + 45);
  }
}

if (typeof window !== 'undefined') {
  window.PianoRoll = PianoRoll;
}
