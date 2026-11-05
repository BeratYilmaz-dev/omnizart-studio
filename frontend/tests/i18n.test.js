import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  translations,
  t,
  getLanguage,
  setLanguage,
  detectLanguage,
  getTheme,
  setTheme,
  detectTheme,
  STORAGE_LANG_KEY,
  STORAGE_THEME_KEY
} from '../js/i18n.js';

import { validateAudioFile } from '../js/api-client.js';

// Setup minimal localStorage mock for Node environment tests
class LocalStorageMock {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return this.store[key] || null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

globalThis.localStorage = new LocalStorageMock();

describe('Internationalization (i18n) Engine', () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
    setLanguage('en');
  });

  it('contains complete dictionary parity between en and tr', () => {
    const enKeys = Object.keys(translations.en).sort();
    const trKeys = Object.keys(translations.tr).sort();

    assert.deepStrictEqual(
      trKeys,
      enKeys,
      'Turkish translations should match English keys 100%'
    );

    enKeys.forEach((key) => {
      assert.ok(
        translations.en[key] && translations.en[key].length > 0,
        `English key '${key}' should not be empty`
      );
      assert.ok(
        translations.tr[key] && translations.tr[key].length > 0,
        `Turkish key '${key}' should not be empty`
      );
    });
  });

  it('translates simple string keys in EN and TR', () => {
    assert.strictEqual(t('brandTitle', {}, 'en'), 'omnizart');
    assert.strictEqual(t('brandTitle', {}, 'tr'), 'omnizart');

    assert.strictEqual(t('btnTranscribe', {}, 'en'), 'Transcribe to MIDI');
    assert.strictEqual(t('btnTranscribe', {}, 'tr'), "MIDI'ye Dönüştür");

    assert.strictEqual(t('engineOnline', {}, 'en'), 'Engine ready');
    assert.strictEqual(t('engineOnline', {}, 'tr'), 'Motor hazır');
  });

  it('interpolates template parameters in strings', () => {
    const enMeta = t('resultMeta', { model: 'PianoV2', notes: 48 }, 'en');
    assert.strictEqual(enMeta, 'Model: PianoV2 · 48 notes inferred');

    const trMeta = t('resultMeta', { model: 'PianoV2', notes: 48 }, 'tr');
    assert.strictEqual(trMeta, 'Model: PianoV2 · 48 nota algılandı');

    const enSize = t('errFileSize', { size: '42.5' }, 'en');
    assert.match(enSize, /42\.5 MB/);

    const trSize = t('errFileSize', { size: '42.5' }, 'tr');
    assert.match(trSize, /42\.5 MB/);
  });

  it('falls back to English when key does not exist in target language', () => {
    // Temporarily delete a key from tr to test fallback
    const original = translations.tr.brandTag;
    delete translations.tr.brandTag;

    assert.strictEqual(t('brandTag', {}, 'tr'), '/ piano-to-midi');

    // Restore
    translations.tr.brandTag = original;
  });

  it('handles language switching and persistent storage', () => {
    assert.strictEqual(getLanguage(), 'en');

    setLanguage('tr');
    assert.strictEqual(getLanguage(), 'tr');
    assert.strictEqual(globalThis.localStorage.getItem(STORAGE_LANG_KEY), 'tr');

    setLanguage('en');
    assert.strictEqual(getLanguage(), 'en');
    assert.strictEqual(globalThis.localStorage.getItem(STORAGE_LANG_KEY), 'en');
  });

  it('auto-detects language from browser navigator or saved localStorage', () => {
    globalThis.localStorage.setItem(STORAGE_LANG_KEY, 'tr');
    assert.strictEqual(detectLanguage(), 'tr');

    globalThis.localStorage.clear();
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'language');
    try {
      Object.defineProperty(globalThis.navigator, 'language', {
        value: 'tr-TR',
        configurable: true,
        writable: true
      });
      assert.strictEqual(detectLanguage(), 'tr');

      Object.defineProperty(globalThis.navigator, 'language', {
        value: 'fr-FR',
        configurable: true,
        writable: true
      });
      assert.strictEqual(detectLanguage(), 'en');
    } finally {
      if (origDescriptor) {
        Object.defineProperty(globalThis.navigator, 'language', origDescriptor);
      }
    }
  });

  it('maps validateAudioFile error codes to translation keys', async () => {
    const nullRes = await validateAudioFile(null);
    assert.strictEqual(nullRes.errorCode, 'errNoFile');
    assert.ok(t(nullRes.errorCode, {}, 'tr').length > 0);

    const sizeRes = await validateAudioFile({ name: 'big.wav', size: 40000000 });
    assert.strictEqual(sizeRes.errorCode, 'errFileSize');
    assert.ok(t(sizeRes.errorCode, sizeRes.errorParams, 'tr').includes('MB'));

    const durRes = await validateAudioFile({ name: 'long.mp3', size: 1000, _duration: 400 });
    assert.strictEqual(durRes.errorCode, 'errDuration');
    assert.ok(t(durRes.errorCode, durRes.errorParams, 'tr').includes('360'));

    const zeroRes = await validateAudioFile({ name: 'zero.mp3', size: 1000, _duration: 0 });
    assert.strictEqual(zeroRes.errorCode, 'errZeroDuration');
    assert.ok(t(zeroRes.errorCode, {}, 'tr').length > 0);
  });
});

describe('Theme Management Engine', () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
    setTheme('dark');
  });

  it('defaults to dark theme when no preference stored', () => {
    assert.strictEqual(detectTheme(), 'dark');
    assert.strictEqual(getTheme(), 'dark');
  });

  it('switches between dark and light themes and updates storage', () => {
    setTheme('light');
    assert.strictEqual(getTheme(), 'light');
    assert.strictEqual(globalThis.localStorage.getItem(STORAGE_THEME_KEY), 'light');

    setTheme('dark');
    assert.strictEqual(getTheme(), 'dark');
    assert.strictEqual(globalThis.localStorage.getItem(STORAGE_THEME_KEY), 'dark');
  });

  it('invokes pianoRoll.setTheme callback when theme changes', () => {
    let calledTheme = null;
    const mockPianoRoll = {
      setTheme: (theme) => {
        calledTheme = theme;
      }
    };

    setTheme('light', mockPianoRoll);
    assert.strictEqual(calledTheme, 'light');

    setTheme('dark', mockPianoRoll);
    assert.strictEqual(calledTheme, 'dark');
  });

  it('ignores invalid theme names', () => {
    setTheme('invalid-theme');
    assert.strictEqual(getTheme(), 'dark');
  });
});
