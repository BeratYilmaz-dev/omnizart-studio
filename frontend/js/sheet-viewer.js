/**
 * @file sheet-viewer.js
 * Interactive Sheet Music Viewer powered by OpenSheetMusicDisplay (OSMD).
 * Handles in-browser score engraving, zoom, and synchronized playback cursor tracking.
 */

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
          drawTitle: true,
          drawSubtitle: true,
          drawComposer: true,
          drawCredits: false,
          drawingParameters: 'compacttight',
          ...this.options.osmdOptions,
        });
      }

      await this.osmd.load(musicXmlDataOrUrl);
      this.osmd.render();

      this.isLoaded = true;
      this.currentMeasure = 1;
      this.measuresCount = this.osmd.Sheet?.SourceMeasures?.length || 1;

      if (this.osmd.cursor) {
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

  syncCursor(playbackTimeSec, totalDurationSec) {
    if (!this.isLoaded || !this.measuresCount || !totalDurationSec || totalDurationSec <= 0) {
      return;
    }

    const progress = Math.max(0, Math.min(1, playbackTimeSec / totalDurationSec));
    const targetMeasure = Math.min(
      this.measuresCount,
      Math.max(1, Math.floor(progress * this.measuresCount) + 1)
    );

    if (targetMeasure !== this.currentMeasure) {
      this.currentMeasure = targetMeasure;
      if (this.osmd?.cursor) {
        const iterMeasure = this.osmd.cursor.iterator?.currentMeasureIndex;
        if (iterMeasure !== undefined && iterMeasure < targetMeasure - 1) {
          if (typeof this.osmd.cursor.next === 'function') {
            this.osmd.cursor.next();
          }
        }
      }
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
    if (this.osmd?.cursor) {
      this.osmd.cursor.hide();
    }
    if (this.container) {
      this.container.innerHTML = '';
    }
  }
}
