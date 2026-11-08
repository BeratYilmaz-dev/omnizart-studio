/**
 * @file sheet-viewer.js
 * Interactive Sheet Music Viewer powered by OpenSheetMusicDisplay (OSMD).
 * Handles in-browser score engraving, zoom, and synchronized playback cursor tracking.
 */

/**
 * Post-processes MusicXML text to:
 * 1. Eliminate colliding stems by removing explicit <stem>up</stem>/<stem>down</stem> tags,
 *    allowing OSMD to automatically compute optimal non-colliding stem directions.
 * 2. Convert secondary voice rests (<voice>2-9</voice>) to invisible <forward> tags so they
 *    do not collide with noteheads or stems on the staff while preserving measure timing.
 * 3. Enforce exactly 4 measures per row in browser OSMD engraving (<print new-system="yes"/>).
 * @param {string} musicXmlString
 * @param {number} measuresPerRow
 * @returns {string}
 */
export function formatMusicXmlForDisplay(musicXmlString, measuresPerRow = 4) {
  if (!musicXmlString || typeof musicXmlString !== 'string') return musicXmlString;
  if (!musicXmlString.includes('<measure')) {
    return musicXmlString;
  }

  // 1. Remove explicit <stem> tags so OSMD engraver automatically avoids colliding/crossing stems
  let cleaned = musicXmlString.replace(/<stem\b[^>]*>(?:up|down)<\/stem>/gi, '');

  // 2. Convert secondary voice rests (<voice>2-9</voice>) to invisible <forward> elements so they never collide with noteheads
  cleaned = cleaned.replace(/<note\b[^>]*>([\s\S]*?)<\/note>/gi, (match, inner) => {
    const isRest = /<rest\b/i.test(inner);
    const voiceMatch = inner.match(/<voice>([1-9]\d*)<\/voice>/i);
    const voiceNum = voiceMatch ? parseInt(voiceMatch[1], 10) : 1;

    if (isRest && voiceNum > 1) {
      const durMatch = inner.match(/<duration>(\d+)<\/duration>/i);
      if (durMatch) {
        return `<forward><duration>${durMatch[1]}</duration></forward>`;
      }
      return '';
    }
    return match;
  });

  // 3. Enforce exactly 4 measures per row via <print new-system="yes"/>
  let measureIndex = 0;
  return cleaned.replace(/(<measure\b[^>]*>)(?:\s*<print[^>]*\/>)?/gi, (match, measureTag) => {
    measureIndex += 1;
    if ((measureIndex - 1) % measuresPerRow === 0) {
      return `${measureTag}<print new-system="yes"/>`;
    }
    return measureTag;
  });
}

export class SheetViewer {
  constructor(containerElement, options = {}) {
    this.container = containerElement;
    this.options = options;
    this.osmdFactory = options.osmdFactory || null;
    this.osmd = null;
    this.isLoaded = false;
    this.currentMeasure = 0;
    this.measuresCount = 0;
    this.zoom = 1.0;
  }

  _getOsmdFactory() {
    if (this.osmdFactory) return this.osmdFactory;
    if (typeof window !== 'undefined' && window.opensheetmusicdisplay?.OpenSheetMusicDisplay) {
      return (container, opts) => new window.opensheetmusicdisplay.OpenSheetMusicDisplay(container, opts);
    }
    return null;
  }

  async loadScore(musicXmlDataOrUrl) {
    if (!this.container || !musicXmlDataOrUrl) return false;

    const factory = this._getOsmdFactory();
    if (!factory) {
      console.warn('[SheetViewer] OpenSheetMusicDisplay library not available');
      return false;
    }

    try {
      if (!this.osmd) {
        this.osmd = factory(this.container, {
          autoResize: true,
          newSystemFromXML: true,
          newPageFromXML: false,
          drawTitle: true,
          drawSubtitle: true,
          drawComposer: true,
          drawCredits: false,
          drawMeasureNumbers: true,
          measureNumberInterval: 4,
          drawingParameters: 'default',
          ...this.options.osmdOptions,
        });
      }

      let contentToLoad = musicXmlDataOrUrl;
      if (typeof musicXmlDataOrUrl === 'string') {
        if (musicXmlDataOrUrl.includes('<measure')) {
          contentToLoad = formatMusicXmlForDisplay(musicXmlDataOrUrl, 4);
        } else if (musicXmlDataOrUrl.startsWith('http') || musicXmlDataOrUrl.startsWith('/')) {
          try {
            const resp = await fetch(musicXmlDataOrUrl);
            if (resp.ok) {
              const text = await resp.text();
              contentToLoad = formatMusicXmlForDisplay(text, 4);
            }
          } catch (_) {}
        }
      }

      await this.osmd.load(contentToLoad);
      this.osmd.render();

      this.isLoaded = true;
      this.currentMeasure = 1;
      this.measuresCount = this.osmd.Sheet?.SourceMeasures?.length || 1;
      this.lastPlaybackTime = 0;

      if (this.osmd.cursor) {
        // Configure elegant slate/charcoal cursor that naturally complements black & white sheet music
        if (this.osmd.cursor.cursorOptions) {
          this.osmd.cursor.cursorOptions.color = '#334155';
          this.osmd.cursor.cursorOptions.alpha = 0.22;
          this.osmd.cursor.cursorOptions.follow = true;
          if (typeof this.osmd.cursor.updateStyle === 'function') {
            this.osmd.cursor.updateStyle(this.osmd.cursor.cursorElement?.width || 24, this.osmd.cursor.cursorOptions);
          }
        }
        this.osmd.cursor.show();
        this.osmd.cursor.reset();
      }

      return true;
    } catch (err) {
      console.warn('[SheetViewer] Failed to load MusicXML score:', err);
      this.isLoaded = false;
      return false;
    }
  }

  setBpm(bpm) {
    if (typeof bpm === 'number' && bpm > 0) {
      this.bpm = bpm;
    }
  }

  syncCursor(playbackTimeSec, totalDurationSec, options = {}) {
    if (!this.isLoaded || !this.measuresCount || !totalDurationSec || totalDurationSec <= 0) {
      return;
    }

    const effectiveBpm = options?.bpm || this.bpm || 120;
    const totalMeasures = this.measuresCount || 1;

    // Direct mathematical musical timestamp mapping:
    // In MusicXML / OSMD, 1.0 RealValue = 1 whole note (4 quarter notes in 4/4).
    // At effectiveBpm: 1 quarter note = 60 / bpm sec; 1 whole note = 240 / bpm sec.
    // targetRealValue precisely matches note onset timestamps in the score with zero audio drift.
    const targetRealValue = (playbackTimeSec * effectiveBpm) / 240.0;

    const progress = Math.max(0, Math.min(1, playbackTimeSec / totalDurationSec));
    const targetMeasure = Math.min(
      totalMeasures,
      Math.max(1, Math.floor(progress * totalMeasures) + 1)
    );

    this.currentMeasure = targetMeasure;

    if (!this.osmd?.cursor) return;

    try {
      const cursor = this.osmd.cursor;
      const iter = cursor.iterator;

      const getMeasureIndex = () => {
        const idx = iter?.currentMeasureIndex ?? iter?.CurrentMeasureIndex;
        return typeof idx === 'number' ? idx : 0;
      };

      const getRealValue = () => {
        const ts = iter?.currentTimeStamp || iter?.CurrentTimeStamp;
        if (ts && typeof ts.RealValue === 'number') {
          return ts.RealValue;
        }
        return getMeasureIndex();
      };

      const isEnd = () => Boolean(iter?.endReached || iter?.EndReached);

      // Only reset the cursor if playback jumped backwards (seek, rewind, loop)
      // Never reset during regular forward playback to completely eliminate cursor flashing
      if (typeof this.lastPlaybackTime === 'number' && playbackTimeSec < this.lastPlaybackTime - 0.25) {
        if (typeof cursor.reset === 'function') {
          cursor.reset();
        }
      }
      this.lastPlaybackTime = playbackTimeSec;

      // Advance smoothly note-by-note with ZERO latency:
      // The cursor sits on the current note and steps forward the instant the next onset is reached.
      let steps = 0;
      while (!isEnd() && steps < 60) {
        const currentPos = getRealValue();
        const currentMIdx = getMeasureIndex();

        // Check if cursor is already on the currently sounding note
        if (typeof iter?.currentTimeStamp?.RealValue === 'number') {
          let noteDuration = 0.25; // default quarter note
          try {
            const entries = iter.currentVoiceEntries || iter.CurrentVoiceEntries;
            if (entries && entries.length > 0 && entries[0].Notes && entries[0].Notes.length > 0) {
              const len = entries[0].Notes[0].Length?.RealValue;
              if (typeof len === 'number' && len > 0) {
                noteDuration = len;
              }
            }
          } catch (_) {}

          // Zero latency: stay on current note until playback timestamp reaches the next note onset
          if (targetRealValue < currentPos + noteDuration) {
            break;
          }
        } else if (currentMIdx >= targetMeasure - 1) {
          break;
        }

        const prevPos = currentPos;
        const prevMIdx = currentMIdx;
        if (typeof cursor.next === 'function') {
          cursor.next();
        }
        steps++;

        if (getRealValue() === prevPos && getMeasureIndex() === prevMIdx) {
          break; // Avoid infinite loop if cursor.next() doesn't advance
        }
      }

      // Smooth auto-scroll score viewport to follow the cursor down multiple staves/systems
      const cursorImg = this.container?.querySelector?.('[id^="cursorImg-"]');
      if (cursorImg && this.container && typeof cursorImg.getBoundingClientRect === 'function') {
        const viewport = (typeof this.container.closest === 'function' ? this.container.closest('.sheet-music-viewport') : null) || this.container.parentElement;
        if (viewport && typeof viewport.getBoundingClientRect === 'function') {
          const vRect = viewport.getBoundingClientRect();
          const cRect = cursorImg.getBoundingClientRect();
          if (cRect && vRect && (cRect.top < vRect.top + 20 || cRect.bottom > vRect.bottom - 30)) {
            if (typeof cursorImg.scrollIntoView === 'function') {
              cursorImg.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }
        }
      }
    } catch (err) {
      console.warn('[SheetViewer] Error syncing cursor:', err);
    }
  }

  render() {
    if (this.osmd && this.isLoaded && typeof this.osmd.render === 'function') {
      try {
        this.osmd.render();
      } catch (_) {}
    }
  }

  setZoom(scale) {
    this.zoom = Math.max(0.5, Math.min(2.5, scale));
    if (this.osmd) {
      this.osmd.zoom = this.zoom;
      if (typeof this.osmd.render === 'function') {
        this.osmd.render();
      }
    }
  }

  clear() {
    this.isLoaded = false;
    this.currentMeasure = 0;
    this.measuresCount = 0;
    this.lastPlaybackTime = 0;
    if (this.osmd?.cursor) {
      this.osmd.cursor.hide();
    }
    if (this.container) {
      this.container.innerHTML = '';
    }
  }
}

