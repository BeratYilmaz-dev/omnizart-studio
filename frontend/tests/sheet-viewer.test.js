import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SheetViewer, formatMusicXmlForDisplay } from '../js/sheet-viewer.js';

function createMockContainer() {
  return {
    innerHTML: '',
    appendChild(child) {},
    style: {},
    classList: {
      add() {},
      remove() {},
      contains() { return false; },
    },
  };
}

function createMockOsmd() {
  let zoomLevel = 1.0;
  let cursorIndex = 0;
  return {
    zoom: 1.0,
    cursor: {
      showCalled: false,
      hidden: true,
      show() { this.showCalled = true; this.hidden = false; },
      hide() { this.hidden = true; },
      reset() { cursorIndex = 0; },
      next() { cursorIndex++; },
      get iterator() {
        return {
          currentMeasureIndex: cursorIndex,
        };
      },
    },
    load(data) {
      if (data === 'invalid-xml') {
        return Promise.reject(new Error('Invalid MusicXML format'));
      }
      return Promise.resolve();
    },
    render() {},
    Sheet: {
      SourceMeasures: new Array(16),
    },
  };
}

describe('Interactive Sheet Music Viewer (SheetViewer)', () => {
  it('initializes with container element and unrendered state', () => {
    const container = createMockContainer();
    const viewer = new SheetViewer(container);

    assert.strictEqual(viewer.container, container);
    assert.strictEqual(viewer.isLoaded, false);
    assert.strictEqual(viewer.currentMeasure, 0);
  });

  it('loads MusicXML score using injected OSMD factory', async () => {
    const container = createMockContainer();
    const mockOsmd = createMockOsmd();
    const viewer = new SheetViewer(container, {
      osmdFactory: () => mockOsmd,
    });

    const success = await viewer.loadScore('<score-partwise>...</score-partwise>');
    assert.strictEqual(success, true);
    assert.strictEqual(viewer.isLoaded, true);
    assert.strictEqual(viewer.measuresCount, 16);
    assert.strictEqual(mockOsmd.cursor.showCalled, true);
  });

  it('handles load errors gracefully without throwing unhandled exceptions', async () => {
    const container = createMockContainer();
    const mockOsmd = createMockOsmd();
    const viewer = new SheetViewer(container, {
      osmdFactory: () => mockOsmd,
    });

    const success = await viewer.loadScore('invalid-xml');
    assert.strictEqual(success, false);
    assert.strictEqual(viewer.isLoaded, false);
  });

  it('syncCursor maps playback time smoothly to score measure progression', async () => {
    const container = createMockContainer();
    const mockOsmd = createMockOsmd();
    const viewer = new SheetViewer(container, {
      osmdFactory: () => mockOsmd,
    });

    await viewer.loadScore('<score-partwise>...</score-partwise>');
    // 16 measures over 32 seconds = 2.0s per measure
    viewer.syncCursor(5.0, 32.0);
    // At 5.0s, measure should be 3 (1-indexed, since Bar 1 is 0-2s, Bar 2 is 2-4s, Bar 3 is 4-6s)
    assert.strictEqual(viewer.currentMeasure, 3);

    viewer.syncCursor(10.0, 32.0);
    // At 10.0s, bar 6 begins (10.0s - 12.0s)
    assert.strictEqual(viewer.currentMeasure, 6);
  });

  it('setZoom adjusts OSMD zoom level and re-renders', async () => {
    const container = createMockContainer();
    const mockOsmd = createMockOsmd();
    const viewer = new SheetViewer(container, {
      osmdFactory: () => mockOsmd,
    });

    await viewer.loadScore('<score-partwise>...</score-partwise>');
    viewer.setZoom(1.25);
    assert.strictEqual(viewer.zoom, 1.25);
    assert.strictEqual(mockOsmd.zoom, 1.25);
  });

  it('clear() resets internal state and hides score', async () => {
    const container = createMockContainer();
    const mockOsmd = createMockOsmd();
    const viewer = new SheetViewer(container, {
      osmdFactory: () => mockOsmd,
    });

    await viewer.loadScore('<score-partwise>...</score-partwise>');
    viewer.clear();
    assert.strictEqual(viewer.isLoaded, false);
    assert.strictEqual(viewer.currentMeasure, 0);
  });

  it('formatMusicXmlForDisplay injects system breaks every 4 measures', () => {
    const xml = `
      <score-partwise>
        <part id="P1">
          <measure number="1"><note/></measure>
          <measure number="2"><note/></measure>
          <measure number="3"><note/></measure>
          <measure number="4"><note/></measure>
          <measure number="5"><note/></measure>
          <measure number="6"><note/></measure>
        </part>
      </score-partwise>
    `;
    const formatted = formatMusicXmlForDisplay(xml, 4);
    assert.ok(formatted.includes('<measure number="1"><print new-system="yes"/>'));
    assert.ok(!formatted.includes('<measure number="2"><print new-system="yes"/>'));
    assert.ok(formatted.includes('<measure number="5"><print new-system="yes"/>'));
  });

  it('formatMusicXmlForDisplay strips stems and converts secondary voice rests to forward', () => {
    const rawXml = `
      <score-partwise>
        <part id="P1">
          <measure number="1">
            <note><pitch><step>C</step><octave>4</octave></pitch><voice>1</voice><stem>up</stem></note>
            <backup><duration>4</duration></backup>
            <note><rest/><duration>2</duration><voice>2</voice></note>
            <note><pitch><step>E</step><octave>4</octave></pitch><voice>2</voice><stem>down</stem></note>
          </measure>
        </part>
      </score-partwise>
    `;
    const formatted = formatMusicXmlForDisplay(rawXml, 4);
    assert.ok(!formatted.includes('<stem>up</stem>'));
    assert.ok(!formatted.includes('<stem>down</stem>'));
    assert.ok(!formatted.includes('<rest/>'));
    assert.ok(formatted.includes('<forward><duration>2</duration></forward>'));
  });
});
