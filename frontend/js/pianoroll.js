/**
 * Interactive HTML5 Canvas Piano Roll & Multi-Track Audition DAW Engine
 * Supports Unified Piano Roll View & Stacked Lanes View with synchronized playhead,
 * track-specific color tokens (Keys/Amber, Drums/Coral, Vocals/Cyan),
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

// Track color palette definitions
export const TRACK_COLORS = {
  dark: {
    keys: { base: '#f59e0b', light: '#fbbf24', border: '#d97706', rgb: '245, 158, 11' },
    drums: { base: '#f43f5e', light: '#fb7185', border: '#e11d48', rgb: '244, 63, 94' },
    vocals: { base: '#06b6d4', light: '#22d3ee', border: '#0891b2', rgb: '6, 182, 212' }
  },
  light: {
    keys: { base: '#d97706', light: '#b45309', border: '#92400e', rgb: '217, 119, 6' },
    drums: { base: '#e11d48', light: '#be123c', border: '#9f1239', rgb: '225, 29, 72' },
    vocals: { base: '#0891b2', light: '#0e7490', border: '#155e75', rgb: '8, 145, 178' }
  }
};

export class PianoRoll {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.notes = [];
    this.tracks = { keys: [], vocals: [], drums: [] };
    this.duration = 10;
    this.playheadTime = 0;
    this.showPitchBends = false;
    this.bpm = options.bpm || 120;
    this.timeSignature = options.timeSignature || '4/4';

    // Viewport Mode: 'unified' | 'stacked'
    this.viewMode = options.viewMode || 'unified';

    // Track state: muted & soloed
    this.trackState = {
      muted: {},
      soloed: {}
    };

    // Layout & Viewport config
    this.pixelsPerSecond = 140;
    this.noteHeight = 18;
    this.keyWidth = 60;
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

  /**
   * Switch between Unified Roll and Stacked Lanes views.
   * Preserves playhead time, playback state, and zoom level.
   * @param {'unified'|'stacked'} mode
   */
  setViewMode(mode) {
    const next = mode === 'stacked' ? 'stacked' : 'unified';
    if (this.viewMode === next) return;
    this.viewMode = next;
    this.resize();
  }

  /**
   * Update active mute/solo state for tracks.
   * @param {{ muted?: object, soloed?: object }} trackState
   */
  setTrackState(trackState) {
    this.trackState = trackState || { muted: {}, soloed: {} };
    this.render();
  }

  isTrackAudible(track) {
    return isTrackAudible(track || 'keys', this.trackState);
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
      this.setNotes(parsed.notes, parsed.duration, parsed.minPitch, parsed.maxPitch, parsed.tracks);
      return parsed;
    } else if (Array.isArray(source)) {
      this.setNotes(source, totalDuration);
      return { notes: source, duration: totalDuration || this.duration, tracks: this.tracks };
    }
  }

  setNotes(notes, totalDuration, minPitch, maxPitch, tracks = null) {
    this.notes = notes || [];
    this.duration = Math.max(1.0, totalDuration || 10.0);

    if (tracks && tracks.keys && tracks.vocals && tracks.drums) {
      this.tracks = tracks;
    } else {
      this.tracks = { keys: [], vocals: [], drums: [] };
      for (const n of this.notes) {
        const trk = n.track || getTrackForChannel(n.channel);
        n.track = trk;
        if (trk === 'drums') this.tracks.drums.push(n);
        else if (trk === 'vocals') this.tracks.vocals.push(n);
        else this.tracks.keys.push(n);
      }
    }

    if (this.notes.length > 0) {
      const minP = this.notes.reduce((min, n) => (n.pitch < min ? n.pitch : min), this.notes[0].pitch);
      const maxP = this.notes.reduce((max, n) => (n.pitch > max ? n.pitch : max), this.notes[0].pitch);
      this.minMidi = Math.max(21, (minPitch !== undefined ? minPitch : minP) - 3);
      this.maxMidi = Math.min(108, (maxPitch !== undefined ? maxPitch : maxP) + 3);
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

    // Auto-scroll viewport to center on the active note range (like BasicPitch Studio)
    if (this.notes.length > 0 && typeof window !== 'undefined' && this.canvas.parentElement) {
      const avgMidi = Math.round((this.minMidi + this.maxMidi) / 2);
      const targetY = this.midiToY(avgMidi);
      const parentH = this.canvas.parentElement.clientHeight || 500;
      this.canvas.parentElement.scrollTop = Math.max(0, targetY - (parentH / 2));
    }
  }

  resize() {
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const rect = this.canvas.getBoundingClientRect();
    this.width = rect.width || 800;

    let containerHeight;
    if (this.viewMode === 'stacked') {
      // 3 lanes of at least 160px each + ruler
      const parentH = (typeof window !== 'undefined' && this.canvas.parentElement?.clientHeight) || 500;
      containerHeight = Math.max(480, Math.min(660, parentH));
    } else {
      const totalKeys = (this.maxMidi - this.minMidi + 1);
      const reqH = this.rulerHeight + (totalKeys * this.noteHeight);
      containerHeight = Math.max(460, reqH);
    }

    this.canvas.width = this.width * dpr;
    this.canvas.height = containerHeight * dpr;
    if (this.canvas.style) {
      this.canvas.style.height = `${containerHeight}px`;
    }
    this.height = containerHeight;

    this.ctx.resetTransform();
    this.ctx.scale(dpr, dpr);
    this.render();
  }

  setPlayhead(seconds) {
    this.playheadTime = Math.max(0, Math.min(this.duration, seconds));
    const px = this.timeToX(this.playheadTime);
    const margin = 120;
    const maxScrollX = Math.max(0, (this.duration * this.pixelsPerSecond) - (this.width - this.keyWidth) + 80);
    if (px > this.width - margin) {
      this.scrollX = Math.min(maxScrollX, this.scrollX + (px - (this.width - margin)));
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
    if (this.viewMode === 'stacked') return;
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

    const touchProxy = (t) => ({ clientX: t.clientX, clientY: t.clientY, button: 0 });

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

    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.isPanning || e.button === 2) {
        e.preventDefault();
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) {
        this.zoom(e.deltaY < 0 ? 1 : -1);
      } else {
        const maxScrollX = Math.max(0, (this.duration * this.pixelsPerSecond) - (this.width - this.keyWidth) + 80);
        this.scrollX = Math.max(0, Math.min(maxScrollX, this.scrollX + (e.deltaX || e.deltaY)));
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

    // Piano key or Lane Header clicked on the left strip
    if (x < this.keyWidth) {
      if (y > this.rulerHeight && this.synth) {
        if (this.viewMode === 'stacked') {
          // Audition sound for clicked lane
          const laneHeight = (this.height - this.rulerHeight) / 3;
          const laneIdx = Math.floor((y - this.rulerHeight) / laneHeight);
          const track = laneIdx === 1 ? 'drums' : (laneIdx === 2 ? 'vocals' : 'keys');
          const samplePitch = track === 'drums' ? 36 : (track === 'vocals' ? 67 : 60);
          this.synth.triggerNote(samplePitch, 95, 0.4, track);
        } else {
          const pitch = this.yToMidi(y);
          if (pitch !== null) {
            this.synth.triggerNote(pitch, 90, 0.4, 'keys');
          }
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

    // Note clicked -> audition and select
    const clickedNote = this.findNoteAt(x, y);
    if (clickedNote) {
      this.selectedNote = clickedNote;
      if (this.synth) {
        this.synth.triggerNote(
          clickedNote.pitch,
          clickedNote.velocity || 80,
          0.45,
          clickedNote.track || 'keys'
        );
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
      if (e.altKey || e.shiftKey) {
        this.isPanning = true;
      } else {
        this.seekToX(x);
        this.isDraggingPlayhead = true;
      }
    } else if (e.button === 1 || e.button === 2) {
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
      const maxScrollX = Math.max(0, (this.duration * this.pixelsPerSecond) - (this.width - this.keyWidth) + 80);
      this.scrollX = Math.max(0, Math.min(maxScrollX, this.scrollX - (x - this.lastMouseX)));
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
    const timePad = Math.max(0.08, 12 / this.pixelsPerSecond);

    // In Stacked Lanes mode, locate note within respective lane
    if (this.viewMode === 'stacked') {
      const laneHeight = (this.height - this.rulerHeight) / 3;
      const laneIdx = Math.floor((y - this.rulerHeight) / laneHeight);
      const laneTrack = laneIdx === 1 ? 'drums' : (laneIdx === 2 ? 'vocals' : 'keys');
      const laneNotes = this.tracks[laneTrack] || [];

      for (let i = laneNotes.length - 1; i >= 0; i--) {
        const n = laneNotes[i];
        if (time >= (n.start - timePad) && time <= (Math.max(n.end, n.start + timePad) + timePad)) {
          return n;
        }
      }
      return null;
    }

    // Unified Roll mode: pitch-based lookup
    const midi = this.yToMidi(y);
    if (midi === null) return null;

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
    const { width: w, height: h } = this;
    if (!w || !h) return;
    const isLight = (this.theme === 'light');

    if (this.viewMode === 'stacked') {
      this.renderStackedLanes(isLight);
    } else {
      this.renderUnifiedRoll(isLight);
    }
  }

  // ==========================================
  // VIEWPORT 1: UNIFIED ROLL VIEW
  // ==========================================
  renderUnifiedRoll(isLight) {
    const { ctx, width: w, height: h } = this;
    ctx.clearRect(0, 0, w, h);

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

    // 2. Vertical musical grid
    this.renderVerticalGrid(isLight);

    // 3. Render all active unmuted/muted notes with instrument color tokens
    this.renderUnifiedNotes(isLight);

    // 4. Render piano keys, ruler, playhead, and tooltip
    this.renderPianoKeys(isLight);
    this.renderRuler(isLight);
    this.renderPlayhead(isLight);

    if (this.hoveredNote) {
      this.renderTooltip(this.hoveredNote, isLight);
    }
  }

  renderUnifiedNotes(isLight) {
    const ctx = this.ctx;
    const pal = isLight ? TRACK_COLORS.light : TRACK_COLORS.dark;

    for (let i = 0; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.pitch < this.minMidi || note.pitch > this.maxMidi) continue;

      const x = this.timeToX(note.start);
      const noteW = Math.max(3, (note.duration || (note.end - note.start)) * this.pixelsPerSecond);
      const y = this.midiToY(note.pitch);
      if (x + noteW < this.keyWidth || x > this.width) continue;

      const isSel = this.selectedNote === note;
      const isHov = this.hoveredNote === note;
      const track = note.track || 'keys';
      const isAudible = this.isTrackAudible(track);
      const trackColors = pal[track] || pal.keys;
      const velRatio = Math.max(0.3, (note.velocity || 80) / 127);

      if (!isAudible) {
        // Silenced / muted notes rendered subtly dimmed
        ctx.fillStyle = `rgba(${trackColors.rgb}, 0.18)`;
      } else if (isSel) {
        ctx.fillStyle = '#ef4444';
      } else if (isHov) {
        ctx.fillStyle = trackColors.light;
      } else {
        ctx.fillStyle = `rgba(${trackColors.rgb}, ${0.72 + velRatio * 0.28})`;
      }

      const drawX = Math.max(this.keyWidth, x);
      const drawW = Math.max(6, ((x < this.keyWidth) ? (x + noteW - this.keyWidth) : noteW) - 1);

      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(drawX, y + 1, drawW, this.noteHeight - 2, 2);
      } else {
        ctx.rect(drawX, y + 1, drawW, this.noteHeight - 2);
      }
      ctx.fill();

      ctx.strokeStyle = !isAudible
        ? `rgba(${trackColors.rgb}, 0.25)`
        : (isSel || isHov ? '#ffffff' : 'rgba(0, 0, 0, 0.4)');
      ctx.lineWidth = isSel ? 2 : (isHov ? 1.5 : 0.8);
      ctx.stroke();

      if (drawW > 18 && isAudible) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.min(10, this.noteHeight - 5)}px 'JetBrains Mono', monospace`;
        ctx.fillText(getNoteName(note.pitch), drawX + 3, y + this.noteHeight - 4);
      }
    }
  }

  // ==========================================
  // VIEWPORT 2: STACKED LANES VIEW
  // ==========================================
  renderStackedLanes(isLight) {
    const { ctx, width: w, height: h, rulerHeight: rh, keyWidth: kw } = this;
    ctx.clearRect(0, 0, w, h);

    const laneHeight = Math.floor((h - rh) / 3);
    const lanes = [
      { id: 'keys', glyph: '🎹', title: 'Keys', track: 'keys', notes: this.tracks.keys },
      { id: 'drums', glyph: '🥁', title: 'Drums', track: 'drums', notes: this.tracks.drums },
      { id: 'vocals', glyph: '🎤', title: 'Vocals', track: 'vocals', notes: this.tracks.vocals }
    ];

    // 1. Lane backgrounds & borders
    lanes.forEach((lane, idx) => {
      const top = rh + (idx * laneHeight);
      const isAudible = this.isTrackAudible(lane.track);

      ctx.fillStyle = isLight
        ? (idx % 2 === 0 ? '#ffffff' : '#f8fafc')
        : (idx % 2 === 0 ? '#11141a' : '#0c0e12');
      ctx.fillRect(kw, top, w - kw, laneHeight);

      if (!isAudible) {
        ctx.fillStyle = isLight ? 'rgba(235, 240, 245, 0.65)' : 'rgba(7, 9, 12, 0.65)';
        ctx.fillRect(kw, top, w - kw, laneHeight);
      }

      // Horizontal subtle guide line inside lane
      ctx.strokeStyle = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(kw, top + laneHeight / 2);
      ctx.lineTo(w, top + laneHeight / 2);
      ctx.stroke();

      // Lane bottom divider
      ctx.strokeStyle = isLight ? '#cbd5e1' : '#262d3a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, top + laneHeight);
      ctx.lineTo(w, top + laneHeight);
      ctx.stroke();
    });

    // 2. Vertical musical grid lines across all lanes
    this.renderVerticalGrid(isLight);

    // 3. Render notes inside each lane
    lanes.forEach((lane, idx) => {
      const top = rh + (idx * laneHeight);
      const isAudible = this.isTrackAudible(lane.track);
      this.renderLaneNotes(lane, top, laneHeight, isLight, isAudible);
    });

    // 4. Render lane headers on left
    lanes.forEach((lane, idx) => {
      const top = rh + (idx * laneHeight);
      const isAudible = this.isTrackAudible(lane.track);
      this.renderLaneHeader(lane, top, laneHeight, isLight, isAudible);
    });

    // 5. Top ruler & playhead
    this.renderRuler(isLight);
    this.renderPlayhead(isLight);

    if (this.hoveredNote) {
      this.renderTooltip(this.hoveredNote, isLight);
    }
  }

  renderLaneHeader(lane, top, laneHeight, isLight, isAudible) {
    const { ctx, keyWidth: kw } = this;
    const pal = isLight ? TRACK_COLORS.light : TRACK_COLORS.dark;
    const colorObj = pal[lane.track] || pal.keys;

    // Header container
    ctx.fillStyle = isLight ? '#f1f5f9' : '#141822';
    ctx.fillRect(0, top, kw, laneHeight);

    // Colored left edge accent bar
    ctx.fillStyle = colorObj.base;
    ctx.fillRect(0, top, 4, laneHeight);

    // Track glyph
    ctx.font = '16px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(lane.glyph, kw / 2, top + (laneHeight / 2) - 6);

    // Track label
    ctx.fillStyle = isAudible
      ? (isLight ? '#0f172a' : '#f8fafc')
      : (isLight ? '#94a3b8' : '#64748b');
    ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(lane.title, kw / 2, top + (laneHeight / 2) + 12);

    ctx.textAlign = 'left';

    // Vertical right border for header
    ctx.strokeStyle = isLight ? '#cbd5e1' : '#262d3a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(kw, top);
    ctx.lineTo(kw, top + laneHeight);
    ctx.stroke();
  }

  renderLaneNotes(lane, top, laneHeight, isLight, isAudible) {
    const { ctx, keyWidth: kw, width: w } = this;
    const notes = lane.notes || [];
    if (!notes.length) return;

    const pal = isLight ? TRACK_COLORS.light : TRACK_COLORS.dark;
    const colorObj = pal[lane.track] || pal.keys;

    let minP = 48;
    let maxP = 72;
    if (lane.track === 'drums') {
      minP = 35;
      maxP = 51;
    } else {
      minP = notes.reduce((m, n) => (n.pitch < m ? n.pitch : m), notes[0].pitch);
      maxP = notes.reduce((m, n) => (n.pitch > m ? n.pitch : m), notes[0].pitch);
    }
    const pitchSpan = Math.max(12, maxP - minP);
    const pad = 12;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const x = this.timeToX(note.start);
      const noteW = Math.max(3, (note.duration || (note.end - note.start)) * this.pixelsPerSecond);
      if (x + noteW < kw || x > w) continue;

      const pClamped = Math.max(minP, Math.min(maxP, note.pitch));
      const rel = (maxP - pClamped) / pitchSpan;
      const noteY = top + pad + (rel * (laneHeight - (pad * 2) - 10));
      const noteH = Math.max(5, Math.min(12, (laneHeight - (pad * 2)) / 14));

      const isSel = this.selectedNote === note;
      const isHov = this.hoveredNote === note;
      const velRatio = Math.max(0.3, (note.velocity || 80) / 127);

      if (!isAudible) {
        ctx.fillStyle = `rgba(${colorObj.rgb}, 0.18)`;
      } else if (isSel) {
        ctx.fillStyle = '#ef4444';
      } else if (isHov) {
        ctx.fillStyle = colorObj.light;
      } else {
        ctx.fillStyle = `rgba(${colorObj.rgb}, ${0.75 + velRatio * 0.25})`;
      }

      const drawX = Math.max(kw, x);
      const drawW = Math.max(5, ((x < kw) ? (x + noteW - kw) : noteW) - 1);

      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(drawX, noteY, drawW, noteH, 2);
      } else {
        ctx.rect(drawX, noteY, drawW, noteH);
      }
      ctx.fill();

      ctx.strokeStyle = !isAudible
        ? `rgba(${colorObj.rgb}, 0.25)`
        : (isSel || isHov ? '#ffffff' : 'rgba(0, 0, 0, 0.4)');
      ctx.lineWidth = isSel ? 1.8 : (isHov ? 1.4 : 0.8);
      ctx.stroke();
    }
  }

  // ==========================================
  // SHARED RENDERING COMPONENTS
  // ==========================================
  renderVerticalGrid(isLight) {
    const { ctx, width: w, height: h, rulerHeight: rh, keyWidth: kw } = this;
    const meter = this.getMeterInfo();
    const vStart = Math.max(0, (this.scrollX - 20) / this.pixelsPerSecond);
    const vEnd = (this.scrollX + w - kw + 20) / this.pixelsPerSecond;

    const { barSec, unitSec } = meter;
    const barPx = barSec * this.pixelsPerSecond;
    let barStep = 1;
    while (barStep * barPx < 25) barStep *= 2;

    const sBar = Math.max(0, Math.floor(vStart / barSec));
    const eBar = Math.ceil(vEnd / barSec) + 1;

    for (let m = sBar; m <= eBar; m++) {
      const barStartTime = m * barSec;
      const xBar = this.timeToX(barStartTime);

      if (xBar >= kw && xBar <= w && (m % barStep === 0)) {
        ctx.strokeStyle = isLight ? '#cbd5e1' : '#384152';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(xBar, rh);
        ctx.lineTo(xBar, h);
        ctx.stroke();
      }

      if (barPx >= 35 && (m % barStep === 0)) {
        for (let b = 1; b < meter.num; b++) {
          const beatTime = barStartTime + (b * unitSec);
          const xBeat = this.timeToX(beatTime);
          if (xBeat >= kw && xBeat <= w) {
            ctx.strokeStyle = isLight ? '#eef2f7' : '#1a1d25';
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            ctx.moveTo(xBeat, rh);
            ctx.lineTo(xBeat, h);
            ctx.stroke();
          }
        }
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
          isBlack ? 3 : w - 24,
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
    const y = Math.max(this.rulerHeight + 8, Math.min(this.height - 58, (this.viewMode === 'stacked' ? 50 : this.midiToY(note.pitch) - 54)));
    const freq = (440 * Math.pow(2, (note.pitch - 69) / 12)).toFixed(1);
    const track = note.track || 'keys';

    ctx.fillStyle = isLight ? '#ffffff' : '#181b22';
    ctx.strokeStyle = isLight ? '#cbd5e1' : '#38bdf8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, 165, 52, 4);
    } else {
      ctx.rect(x, y, 165, 52);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isLight ? '#0f172a' : '#f1f3f7';
    ctx.font = '600 11px "Inter", sans-serif';
    ctx.fillText(`${getNoteName(note.pitch)} (${track}) · ${freq} Hz`, x + 8, y + 16);

    ctx.fillStyle = isLight ? '#64748b' : '#8b94a5';
    ctx.font = '10px "JetBrains Mono", monospace';
    const dur = note.duration || (note.end - note.start);
    ctx.fillText(`${note.start.toFixed(2)}s — ${(note.end || (note.start + dur)).toFixed(2)}s (${dur.toFixed(2)}s)`, x + 8, y + 32);
    ctx.fillText(`Velocity: ${note.velocity || 80}`, x + 8, y + 45);
  }
}

if (typeof window !== 'undefined') {
  window.PianoRoll = PianoRoll;
  window.getNoteName = getNoteName;
  window.TRACK_COLORS = TRACK_COLORS;
}
