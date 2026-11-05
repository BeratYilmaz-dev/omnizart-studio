import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { formatMarkdown, AnalysisUI } from '../js/modules/analysis-ui.js';

describe('AI Analysis Markdown Formatter', () => {
  it('formats bold, italic, and heading markdown tags into clean HTML', () => {
    const raw = '### 1. 🎼 **Key Analysis**\nThis piece is in *C Major*.';
    const formatted = formatMarkdown(raw);

    assert.ok(formatted.includes('<h4>1. 🎼 <strong>Key Analysis</strong></h4>'));
    assert.ok(formatted.includes('<em>C Major</em>'));
  });

  it('safely escapes HTML characters preventing injection', () => {
    const unsafe = '<script>alert("xss")</script> & <b>test</b>';
    const formatted = formatMarkdown(unsafe);

    assert.ok(!formatted.includes('<script>'));
    assert.ok(formatted.includes('&lt;script&gt;'));
    assert.ok(formatted.includes('&amp;'));
  });

  it('handles null, undefined, and empty string gracefully', () => {
    assert.strictEqual(formatMarkdown(''), '');
    assert.strictEqual(formatMarkdown(null), '');
    assert.strictEqual(formatMarkdown(undefined), '');
  });
});

describe('AnalysisUI State Machine & Session Lifecycle', () => {
  function createMockElement(id = '') {
    return {
      id,
      disabled: false,
      classList: {
        add: () => {},
        remove: () => {},
        toggle: () => {},
      },
      addEventListener: () => {},
      appendChild: () => {},
      style: {},
      value: '',
      innerHTML: '',
    };
  }

  beforeEach(() => {
    globalThis.document = {
      getElementById: (id) => createMockElement(id),
      createElement: () => createMockElement(),
      querySelectorAll: () => [],
      documentElement: {
        getAttribute: () => 'dark',
      },
    };
    globalThis.window = {
      addEventListener: () => {},
    };
  });

  it('initializes with closed drawer and unanalyzed state', () => {
    const ui = new AnalysisUI({ apiEndpoint: '/api/analyze' });
    assert.strictEqual(ui.isOpen, false);
    assert.strictEqual(ui.hasAnalyzed, false);
    assert.strictEqual(ui.chatHistory.length, 0);
  });

  it('enables session and updates current notes', () => {
    const ui = new AnalysisUI();
    const mockMidi = {
      notes: [{ pitch: 60, start: 0, end: 1, duration: 1 }],
      duration: 5,
    };

    ui.enableSession(mockMidi, 'Song 1');
    assert.strictEqual(ui.currentNotes.length, 1);
    assert.strictEqual(ui.currentDuration, 5);
    assert.strictEqual(ui.currentTitle, 'Song 1');
    assert.strictEqual(ui.hasAnalyzed, false);
  });

  it('disables session and closes drawer on track reset', () => {
    const ui = new AnalysisUI();
    ui.enableSession({ notes: [{ pitch: 60 }], duration: 1 });
    ui.isOpen = true;

    ui.disableSession();
    assert.strictEqual(ui.isOpen, false);
    assert.strictEqual(ui.currentNotes.length, 0);
    assert.strictEqual(ui.hasAnalyzed, false);
  });
});

