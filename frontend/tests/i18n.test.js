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

  it('translates multi-instrument mode selector and stage keys in EN and TR', () => {
    const requiredKeys = [
      'modeSingle',
      'modeSingleBadge',
      'modeSingleDesc',
      'modeMulti',
      'modeMultiBadge',
      'modeMultiDesc',
      'instrumentPiano',
      'instrumentDrums',
      'instrumentVocals',
      'stageMultiDrums',
      'stageMultiVocals',
      'stageMultiKeys',
      'stageMultiMerge'
    ];

    requiredKeys.forEach((key) => {
      assert.ok(translations.en[key], `Missing English key: ${key}`);
      assert.ok(translations.tr[key], `Missing Turkish key: ${key}`);
    });

    // Check English translations
    assert.strictEqual(t('modeSingle', {}, 'en'), 'Single Instrument');
    assert.strictEqual(t('modeSingleBadge', {}, 'en'), '~1–2 min');
    assert.strictEqual(t('modeSingleDesc', {}, 'en'), 'Extract Piano, Drums, or Vocals individually');
    assert.strictEqual(t('modeMulti', {}, 'en'), 'Full Multi-Track Band');
    assert.strictEqual(t('modeMultiBadge', {}, 'en'), '~15–20s');
    assert.strictEqual(t('modeMultiDesc', {}, 'en'), 'Extracts Drums, Vocals, and Keys with high-speed YourMT3 AI (~15–20s)');
    assert.strictEqual(t('instrumentPiano', {}, 'en'), 'Piano');
    assert.strictEqual(t('instrumentDrums', {}, 'en'), 'Drums');
    assert.strictEqual(t('instrumentVocals', {}, 'en'), 'Vocals');
    assert.strictEqual(t('stageMultiDrums', {}, 'en'), 'Preprocessing & encoding audio (16 kHz)...');
    assert.strictEqual(t('stageMultiVocals', {}, 'en'), 'YourMT3 high-speed neural transcription on GPU...');
    assert.strictEqual(t('stageMultiKeys', {}, 'en'), 'Splitting and normalizing stems (Keys, Vocals, Drums)...');
    assert.strictEqual(t('stageMultiMerge', {}, 'en'), 'Assembling 3-track MIDI and stem archive...');

    // Check Turkish translations
    assert.strictEqual(t('modeSingle', {}, 'tr'), 'Tek Enstrüman');
    assert.strictEqual(t('modeSingleBadge', {}, 'tr'), '~1–2 dk');
    assert.strictEqual(t('modeSingleDesc', {}, 'tr'), 'Piyano, Davul veya Vokal parçalarını tekil olarak çıkarın');
    assert.strictEqual(t('modeMulti', {}, 'tr'), 'Çok Kanallı Grup');
    assert.strictEqual(t('modeMultiBadge', {}, 'tr'), '~15–20 sn');
    assert.strictEqual(t('modeMultiDesc', {}, 'tr'), 'YourMT3 yapay zekası ile Davul, Vokal ve Klavyeyi hızla ayrıştırır (~15–20 sn)');
    assert.strictEqual(t('instrumentPiano', {}, 'tr'), 'Piyano');
    assert.strictEqual(t('instrumentDrums', {}, 'tr'), 'Davul');
    assert.strictEqual(t('instrumentVocals', {}, 'tr'), 'Vokal');
    assert.strictEqual(t('stageMultiDrums', {}, 'tr'), 'Ses ön işleme ve kodlama (16 kHz)...');
    assert.strictEqual(t('stageMultiVocals', {}, 'tr'), 'GPU üzerinde yüksek hızlı YourMT3 yapay zeka çıkarımı...');
    assert.strictEqual(t('stageMultiKeys', {}, 'tr'), 'Kanallar ayrıştırılıyor (Klavye, Vokal, Davul)...');
    assert.strictEqual(t('stageMultiMerge', {}, 'tr'), '3 kanallı MIDI ve kanal arşivi birleştiriliyor...');
  });

  it('translates multi-track DAW audition and mixer keys in EN and TR', () => {
    const requiredDawKeys = [
      'btnDownloadZip',
      'btnDownloadPdf',
      'btnDownloadMusicxml',
      'trackKeys',
      'trackDrums',
      'trackVocals',
      'viewUnified',
      'viewStacked',
      'tooltipMute',
      'tooltipSolo'
    ];

    requiredDawKeys.forEach((key) => {
      assert.ok(translations.en[key], `Missing English DAW key: ${key}`);
      assert.ok(translations.tr[key], `Missing Turkish DAW key: ${key}`);
    });

    // Check English translations
    assert.strictEqual(t('btnDownloadZip', {}, 'en'), 'Download Stems (.zip)');
    assert.strictEqual(t('trackKeys', {}, 'en'), 'Keys');
    assert.strictEqual(t('trackDrums', {}, 'en'), 'Drums');
    assert.strictEqual(t('trackVocals', {}, 'en'), 'Vocals');
    assert.strictEqual(t('viewUnified', {}, 'en'), 'Unified View');
    assert.strictEqual(t('viewStacked', {}, 'en'), 'Stacked Lanes');
    assert.strictEqual(t('tooltipMute', {}, 'en'), 'Mute track');
    assert.strictEqual(t('tooltipSolo', {}, 'en'), 'Solo track');

    // Check Turkish translations
    assert.strictEqual(t('btnDownloadZip', {}, 'tr'), 'Kanalları İndir (.zip)');
    assert.strictEqual(t('trackKeys', {}, 'tr'), 'Klavye');
    assert.strictEqual(t('trackDrums', {}, 'tr'), 'Davul');
    assert.strictEqual(t('trackVocals', {}, 'tr'), 'Vokal');
    assert.strictEqual(t('viewUnified', {}, 'tr'), 'Birleşik Görünüm');
    assert.strictEqual(t('viewStacked', {}, 'tr'), 'Ayrı Kanallar');
    assert.strictEqual(t('tooltipMute', {}, 'tr'), 'Kanalı sessize al');
    assert.strictEqual(t('tooltipSolo', {}, 'tr'), 'Kanalı solo yap');
  });

  it('updates DOM elements with mode picker and stage keys on language change', () => {
    const mockElements = [
      {
        dataset: { i18n: 'modeSingle' },
        getAttribute: (attr) => (attr === 'data-i18n' ? 'modeSingle' : null),
        querySelector: () => null,
        textContent: ''
      },
      {
        dataset: { i18n: 'modeMulti' },
        getAttribute: (attr) => (attr === 'data-i18n' ? 'modeMulti' : null),
        querySelector: () => null,
        textContent: ''
      },
      {
        dataset: { i18n: 'instrumentDrums' },
        getAttribute: (attr) => (attr === 'data-i18n' ? 'instrumentDrums' : null),
        querySelector: () => null,
        textContent: ''
      },
      {
        dataset: { i18n: 'stageMultiMerge' },
        getAttribute: (attr) => (attr === 'data-i18n' ? 'stageMultiMerge' : null),
        querySelector: () => null,
        textContent: ''
      }
    ];

    const prevDoc = globalThis.document;
    try {
      globalThis.document = {
        querySelectorAll: (selector) => {
          if (selector === '[data-i18n]') return mockElements;
          return [];
        },
        documentElement: {
          setAttribute: () => {}
        }
      };

      setLanguage('tr');
      assert.strictEqual(mockElements[0].textContent, 'Tek Enstrüman');
      assert.strictEqual(mockElements[1].textContent, 'Çok Kanallı Grup');
      assert.strictEqual(mockElements[2].textContent, 'Davul');
      assert.strictEqual(mockElements[3].textContent, '3 kanallı MIDI ve kanal arşivi birleştiriliyor...');

      setLanguage('en');
      assert.strictEqual(mockElements[0].textContent, 'Single Instrument');
      assert.strictEqual(mockElements[1].textContent, 'Full Multi-Track Band');
      assert.strictEqual(mockElements[2].textContent, 'Drums');
      assert.strictEqual(mockElements[3].textContent, 'Assembling 3-track MIDI and stem archive...');
    } finally {
      globalThis.document = prevDoc;
    }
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
