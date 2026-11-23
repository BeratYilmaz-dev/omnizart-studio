/**
 * Omnizart Studio — Internationalization (i18n) & Theme Management
 * Supports English (en) and Turkish (tr), with automatic browser language detection
 * and real-time DOM translation without page reloading.
 */

export const STORAGE_LANG_KEY = 'omnizart_lang';
export const STORAGE_THEME_KEY = 'omnizart_theme';

export const translations = {
  en: {
    // Brand & Header
    brandTitle: 'omnizart',
    brandTag: '/ piano-to-midi',
    brandTagDemo: '/ daw preview',
    engineOnline: 'Engine ready',
    synthReady: 'Synth ready',
    tooltipTheme: 'Toggle theme',

    // Hero Section (Main App)
    heroTitleHtml: 'Audio-to-MIDI <span>for Piano</span>',
    heroDesc: 'Polyphonic piano note detection and MIDI transcription powered by deep neural networks.',
    badgeMaxTime: 'Up to 6 minutes (360s)',
    badgeMaxSize: 'Up to 35 MB audio',
    badgeModels: 'Piano & PianoV2 models',
    badgePrivacy: 'Client-side duration check',
    tooltipFreeProcessing: 'Cloud processing up to 6 minutes',
    tooltipAutoPurged: 'Audio files are automatically purged after conversion',

    // Hero Section (Demo Preview)
    heroTitleDemoHtml: 'Omnizart <span>DAW Preview</span>',
    heroDescDemo: 'Interactive canvas piano roll, playhead scrubber, zoom controls, and Web Audio synthesizer playback.',
    badgeBackUpload: 'Back to Upload',
    badgeSpacebar: 'Spacebar to Play/Pause',
    badgeAudition: 'Click Keys to Audition',

    // Visual Workflow Guide
    step1Title: 'Select Audio',
    step1Desc: 'Solo or polyphonic piano recording (MP3, WAV, FLAC)',
    step2Title: 'Neural Transcription',
    step2Desc: 'Deep neural net detects pitch, onset, and velocity',
    step3Title: 'Preview & Download',
    step3Desc: 'Audition in the browser DAW and export standard .MID',

    // Dropzone & File Upload
    dropzoneTitle: 'Drop a piano audio file here',
    browseTrigger: 'or browse files',
    dropzoneHint: 'MP3, WAV, FLAC · up to 35 MB & 6 min',
    removeFileTitle: 'Remove file',

    // Model Selector
    modelLabel: 'Model:',
    modelPiano: 'Standard',
    modelPianoDesc: 'Solo Piano',
    modelPianoV2: 'Enhanced',
    modelPianoV2Desc: 'Complex Chords',

    // Mode Picker & Multi-Track Band
    modeSingle: 'Single Instrument',
    modeSingleBadge: '~1–2 min',
    modeSingleDesc: 'Extract Piano, Drums, or Vocals individually',
    modeMulti: 'Full Multi-Track Band',
    modeMultiBadge: '~15–20s',
    modeMultiDesc: 'Extracts Drums, Vocals, and Keys with high-speed YourMT3 AI (~15–20s)',
    instrumentPiano: 'Piano',
    instrumentPianoV2: 'Piano V2',
    instrumentDrums: 'Drums',
    instrumentVocals: 'Vocals',

    // Arrangement Instrument & Hybrid Engine
    arrangementInstrumentLabel: 'Arrangement Timbre:',
    instrument_piano_grand: 'Grand Piano',
    instrument_guitar_acoustic: 'Acoustic Guitar',
    instrument_violin_strings: 'Violin',
    instrument_electric_piano: 'Electric Piano',
    badge_studio_stems: 'Studio Stems',
    badge_custom_edits: 'Custom Edits (Synth)',
    badge_synth_audio: 'Synthetic Audio',
    btn_reset_stems: 'Reset to Stems',
    tip_reset_stems: 'Revert edits to original studio stems',

    // Transcribe Button
    btnTranscribe: 'Transcribe to MIDI',
    errTurnstileRequired: 'Please complete the human verification check before transcribing.',

    // Progress Section
    progressTitle: 'Transcribing Audio to MIDI...',
    progressSubtitle: 'Neural network inference in progress',
    stage1: 'Uploading audio to storage...',
    stage2: 'Starting transcription runner...',
    stage3: 'Extracting acoustic harmonic spectra...',
    stage4: 'Inferring polyphonic notes and velocity...',
    stage5: 'Assembling MIDI tracks...',
    stageMultiDrums: 'Preprocessing & encoding audio (16 kHz)...',
    stageMultiVocals: 'YourMT3 high-speed neural transcription on GPU...',
    stageMultiKeys: 'Splitting and normalizing stems (Keys, Vocals, Drums)...',
    stageMultiMerge: 'Assembling 3-track MIDI and stem archive...',

    // Results Section
    resultTitle: 'Transcription Complete',
    resultMeta: 'Model: {model} · {notes} notes inferred',
    btnDownloadMidi: 'Download MIDI',
    btnDownloadZip: 'Download Stems (.zip)',
    btnDownloadPdf: 'Sheet Music (.pdf)',
    btnDownloadMusicxml: 'MusicXML',
    btnTranscribeAnother: 'Upload Another File',
    btnUploadNewAudio: 'Upload Audio',
    tabPianoRoll: 'Piano Roll',
    tabSheetMusic: 'Sheet Music',
    lblChords: 'Chords',
    crossfadeOriginal: 'Original',
    crossfadeTranscribed: 'Transcription',
    tipScoreZoomIn: 'Zoom in score',
    tipScoreZoomOut: 'Zoom out score',

    // Multi-Track DAW Mixer & Views
    trackKeys: 'Keys',
    trackDrums: 'Drums',
    trackVocals: 'Vocals',
    viewUnified: 'Unified View',
    viewStacked: 'Stacked Lanes',
    tooltipMute: 'Mute track',
    tooltipSolo: 'Solo track',

    // DAW Transport Controls
    play: 'Play',
    pause: 'Pause',
    tooltipPlayPause: 'Play / Pause (Spacebar)',
    tooltipRewind: 'Rewind to beginning',
    tool_stop: 'Stop & Rewind',
    tooltipZoomIn: 'Zoom in',
    tooltipZoomOut: 'Zoom out',
    tip_metronome: 'Metronome (On/Off)',
    metronome_on: 'Metronome Enabled',
    metronome_off: 'Metronome Disabled',
    lbl_meter: 'Meter',
    tip_apply_meter: 'Apply Time Signature to MIDI',
    btn_apply_meter: 'Apply',
    mode_synth: 'Solo Synth',
    mode_audio: 'Solo Audio',
    mode_mix: 'Mix (A-B)',
    synth_piano: '🎹 Acoustic Piano',
    synth_lead: '⚡ Neon Synth Lead',
    synth_bell: '🔔 Crystal Bell',
    synth_organ: '💨 Soft Flute / Organ',
    grid_none: 'Grid: None',
    grid_1_4: '1/4 Beat (Quarter)',
    grid_1_8: '1/8 Beat (Eighth)',
    grid_1_16: '1/16 Beat (Sixteenth)',
    grid_1_32: '1/32 Beat (Thirty-second)',
    btn_quantize: 'Snap to Grid',
    tool_undo: 'Undo',
    btn_octave_down: 'Octave -1 (-12)',
    btn_octave_up: 'Octave +1 (+12)',
    btn_transpose_down: '-1 Semitone',
    btn_transpose_up: '+1 Semitone',
    btn_delete: 'Delete Note',
    tool_toggle_bends: 'Toggle Pitch Bend Curves',
    tool_zoom_h_out: 'Zoom Out (Horizontal)',
    tool_zoom_h_in: 'Zoom In (Horizontal)',
    tool_zoom_v_out: 'Collapse (Vertical)',
    tool_zoom_v_in: 'Expand (Vertical)',
    tip_clear_canvas: 'Clear DAW Canvas',
    stat_source: 'Source:',

    // AI Music Theory & Analysis
    btnAiAnalyze: 'AI Theory Analysis',
    tooltipAiAnalyze: 'Music theory, key, chords, and multi-track analysis',
    aiDrawerTitle: 'AI Music Theory & Harmony',
    aiDrawerSubtitle: 'Harmonic analysis & interactive theory assistant',
    aiLoading: 'Analyzing harmonic spectra & chord structures...',
    aiPlaceholder: 'Ask a question about this song (e.g. "Suggest a bassline", "What key is this?")...',
    aiSend: 'Send',
    aiChipBass: 'Suggest a bassline',
    aiChipScale: 'What scale can I solo with?',
    aiChipTranspose: 'Transpose recommendation',
    aiChipChords: 'Explain chord progression',
    aiErrFailed: 'Could not generate analysis. Please try again.',

    // DAW Statistics Footer
    statNotes: 'Notes:',
    statPitchRange: 'Pitch Range:',
    statDuration: 'Duration:',
    engineBadge: 'Omnizart Neural Engine',

    // Legal & Trust Footer
    footerAbout: 'Omnizart • Acoustic piano transcription powered by deep neural networks.',
    footerPrivacy: 'Audio is processed in isolated containers and automatically purged. No audio or user data is retained.',

    // Validation & Error Alerts
    errNoFile: 'No audio file selected. Please choose a valid piano recording.',
    errFileSize: 'Audio file exceeds maximum 35 MB limit ({size} MB). Please choose a shorter or compressed audio file.',
    errDuration: 'Audio exceeds maximum allowed duration of 6 minutes / 360 seconds ({duration}s). Please trim your audio file.',
    errZeroDuration: 'Audio file duration is zero or empty. Please check your audio recording.',
    errInvalidAudio: 'Could not decode audio duration. File may be corrupted or in an unsupported format.',
    errFailed: 'Transcription Error: {message}',
    errNetwork: 'Network error communicating with transcription engine. Please try again.'
  },

  tr: {
    // Brand & Header
    brandTitle: 'omnizart',
    brandTag: '/ piyanodan-midi\'ye',
    brandTagDemo: '/ daw önizleme',
    engineOnline: 'Motor hazır',
    synthReady: 'Sentezleyici hazır',
    tooltipTheme: 'Temayı değiştir',

    // Hero Section (Main App)
    heroTitleHtml: 'Piyano için <span>Sesten-MIDI\'ye</span>',
    heroDesc: 'Derin yapay sinir ağları ile polifonik piyano nota tespiti ve MIDI transkripsiyonu.',
    badgeMaxTime: '6 dakikaya (360s) kadar',
    badgeMaxSize: '35 MB ses boyutuna kadar',
    badgeModels: 'Piano & PianoV2 modelleri',
    badgePrivacy: 'Tarayıcı içi süre kontrolü',
    tooltipFreeProcessing: '6 dakikaya kadar işleme',
    tooltipAutoPurged: 'Ses dosyaları dönüştürme sonrası otomatik silinir',

    // Hero Section (Demo Preview)
    heroTitleDemoHtml: 'Omnizart <span>DAW Önizleme</span>',
    heroDescDemo: 'Kanvas piyano rulosu, oynatma kafası, yakınlaştırma denetimleri ve Web Audio sentezleyici ile çok sesli piyano transkripsiyonu.',
    badgeBackUpload: 'Yüklemeye Dön',
    badgeSpacebar: 'Boşluk: Oynat / Duraklat',
    badgeAudition: 'Dinlemek için tuşlara tıklayın',

    // Visual Workflow Guide
    step1Title: 'Ses Seçin',
    step1Desc: 'Solo veya polifonik piyano kaydı (MP3, WAV, FLAC)',
    step2Title: 'Nöral Transkripsiyon',
    step2Desc: 'Derin öğrenme ile nota perdesi, basamak ve hız algılama',
    step3Title: 'Önizleyin ve İndirin',
    step3Desc: 'Tarayıcı DAW içinde dinleyin ve standart .MID indirin',

    // Dropzone & File Upload
    dropzoneTitle: 'Ses dosyasını buraya bırakın',
    browseTrigger: 'veya dosya seçin',
    dropzoneHint: 'MP3, WAV, FLAC · maks. 35 MB & 6 dk',
    removeFileTitle: 'Seçilen dosyayı kaldır',

    // Model Selector
    modelLabel: 'Model:',
    modelPiano: 'Standart',
    modelPianoDesc: 'Solo Piyano',
    modelPianoV2: 'Gelişmiş',
    modelPianoV2Desc: 'Karmaşık Akorlar',

    // Mode Picker & Multi-Track Band
    modeSingle: 'Tek Enstrüman',
    modeSingleBadge: '~1–2 dk',
    modeSingleDesc: 'Piyano, Davul veya Vokal parçalarını tekil olarak çıkarın',
    modeMulti: 'Çok Kanallı Grup',
    modeMultiBadge: '~15–20 sn',
    modeMultiDesc: 'YourMT3 yapay zekası ile Davul, Vokal ve Klavyeyi hızla ayrıştırır (~15–20 sn)',
    instrumentPiano: 'Piyano',
    instrumentPianoV2: 'Piyano V2',
    instrumentDrums: 'Davul',
    instrumentVocals: 'Vokal',

    // Arrangement Instrument & Hybrid Engine
    arrangementInstrumentLabel: 'Düzenleme Tınısı:',
    instrument_piano_grand: 'Kuyruklu Piyano',
    instrument_guitar_acoustic: 'Akustik Gitar',
    instrument_violin_strings: 'Keman',
    instrument_electric_piano: 'Elektro Piyano',
    badge_studio_stems: 'Stüdyo Kanalları',
    badge_custom_edits: 'Özel Düzenleme (Sentetik)',
    badge_synth_audio: 'Sentetik Ses',
    btn_reset_stems: 'Stüdyo Sesine Sıfırla',
    tip_reset_stems: 'Düzenlemeleri orijinal stüdyo sesine döndür',

    // Transcribe Button
    btnTranscribe: "MIDI'ye Dönüştür",
    errTurnstileRequired: 'Dönüştürmeden önce lütfen insan doğrulamasını tamamlayın.',

    // Progress Section
    progressTitle: 'Ses MIDI\'ye Dönüştürülüyor...',
    progressSubtitle: 'Yapay zeka çıkarımı devam ediyor',
    stage1: 'Ses depolamaya yükleniyor...',
    stage2: 'Transkripsiyon motoru başlatılıyor...',
    stage3: 'Akustik harmonik spektrum çıkarılıyor...',
    stage4: 'Çok sesli notalar ve hız algılanıyor...',
    stage5: 'MIDI kanalları birleştiriliyor...',
    stageMultiDrums: 'Ses ön işleme ve kodlama (16 kHz)...',
    stageMultiVocals: 'GPU üzerinde yüksek hızlı YourMT3 yapay zeka çıkarımı...',
    stageMultiKeys: 'Kanallar ayrıştırılıyor (Klavye, Vokal, Davul)...',
    stageMultiMerge: '3 kanallı MIDI ve kanal arşivi birleştiriliyor...',

    // Results Section
    resultTitle: 'Transkripsiyon Tamamlandı',
    resultMeta: 'Model: {model} · {notes} nota algılandı',
    btnDownloadMidi: 'MIDI İndir',
    btnDownloadZip: 'Kanalları İndir (.zip)',
    btnDownloadPdf: 'Notalar (.pdf)',
    btnDownloadMusicxml: 'MusicXML',
    btnTranscribeAnother: 'Başka Dosya Yükle',
    btnUploadNewAudio: 'Ses Yükle',
    tabPianoRoll: 'Piyano Rulosu',
    tabSheetMusic: 'Notalar',
    lblChords: 'Akorlar',
    crossfadeOriginal: 'Orijinal',
    crossfadeTranscribed: 'Transkript',
    tipScoreZoomIn: 'Notayı yakınlaştır',
    tipScoreZoomOut: 'Notayı uzaklaştır',

    // Multi-Track DAW Mixer & Views
    trackKeys: 'Klavye',
    trackDrums: 'Davul',
    trackVocals: 'Vokal',
    viewUnified: 'Birleşik Görünüm',
    viewStacked: 'Ayrı Kanallar',
    tooltipMute: 'Kanalı sessize al',
    tooltipSolo: 'Kanalı solo yap',

    // DAW Transport Controls
    play: 'Oynat',
    pause: 'Duraklat',
    tooltipPlayPause: 'Oynat / Duraklat (Boşluk)',
    tooltipRewind: 'Başa sar',
    tool_stop: 'Durdur',
    tooltipZoomIn: 'Yakınlaştır',
    tooltipZoomOut: 'Uzaklaştır',
    tip_metronome: 'Metronom (Aç/Kapat)',
    metronome_on: 'Metronom Açık',
    metronome_off: 'Metronom Kapalı',
    lbl_meter: 'Ölçü',
    tip_apply_meter: 'Ölçüyü Uygula',
    btn_apply_meter: 'Uygula',
    mode_synth: 'Solo Synth',
    mode_audio: 'Solo Ses',
    mode_mix: 'Mix (A-B)',
    synth_piano: '🎹 Akustik Piyano',
    synth_lead: '⚡ Neon Synth Lead',
    synth_bell: '🔔 Kristal Bell',
    synth_organ: '💨 Flüt / Org',
    grid_none: 'Izgara: Yok',
    grid_1_4: '1/4 Vuruş',
    grid_1_8: '1/8 Vuruş',
    grid_1_16: '1/16 Vuruş',
    grid_1_32: '1/32 Vuruş',
    btn_quantize: 'Kuantize Et',
    tool_undo: 'Geri Al',
    btn_octave_down: 'Oktav -1 (-12)',
    btn_octave_up: 'Oktav +1 (+12)',
    btn_transpose_down: '-1 Yarım Ton',
    btn_transpose_up: '+1 Yarım Ton',
    btn_delete: 'Sil',
    tool_toggle_bends: 'Pitch Bend Eğrilerini Aç/Kapat',
    tool_zoom_h_out: 'Yatay Küçült (Zoom X -)',
    tool_zoom_h_in: 'Yatay Büyüt (Zoom X +)',
    tool_zoom_v_out: 'Dikey Daralt (Zoom Y -)',
    tool_zoom_v_in: 'Dikey Genişlet (Zoom Y +)',
    tip_clear_canvas: 'Tuvali Temizle',
    stat_source: 'Kaynak:',

    // AI Music Theory & Analysis
    btnAiAnalyze: 'AI Teori Analizi',
    tooltipAiAnalyze: 'Müzik teorisi, tonalite, akorlar ve kanal analizi',
    aiDrawerTitle: 'AI Müzik Teorisi & Armoni',
    aiDrawerSubtitle: 'Armonik analiz ve etkileşimli teori asistanı',
    aiLoading: 'Armonik spektrum ve akor yapıları analiz ediliyor...',
    aiPlaceholder: 'Bu parça hakkında soru sorun (örn. "Bas partisi öner", "Hangi dizide?")...',
    aiSend: 'Gönder',
    aiChipBass: 'Bas partisi öner',
    aiChipScale: 'Hangi gamla solo atabilirim?',
    aiChipTranspose: 'Transpoze önerisi',
    aiChipChords: 'Akor yürüyüşünü açıkla',
    aiErrFailed: 'Analiz üretilemedi. Lütfen tekrar deneyin.',

    // DAW Statistics Footer
    statNotes: 'Nota:',
    statPitchRange: 'Perde Aralığı:',
    statDuration: 'Süre:',
    engineBadge: 'Omnizart Nöral Motoru',

    // Legal & Trust Footer
    footerAbout: 'Omnizart • Derin yapay sinir ağlarıyla güçlendirilmiş piyano transkripsiyonu.',
    footerPrivacy: 'Ses dosyaları izole konteynerlerde işlenir ve otomatik olarak silinir. Kullanıcı verisi saklanmaz.',

    // Validation & Error Alerts
    errNoFile: 'Ses dosyası seçilmedi. Lütfen geçerli bir piyano kaydı seçin.',
    errFileSize: 'Ses dosyası maksimum 35 MB sınırını aşıyor ({size} MB). Lütfen daha kısa veya sıkıştırılmış bir dosya seçin.',
    errDuration: 'Ses süresi maksimum 6 dakika / 360 saniye sınırını aşıyor ({duration}s). Lütfen ses dosyanızı kısaltın.',
    errZeroDuration: 'Ses dosyası süresi sıfır veya boş. Lütfen ses kaydınızı kontrol edin.',
    errInvalidAudio: 'Ses dosyası çözümlenemedi. Dosya bozuk veya desteklenmeyen bir formatta olabilir.',
    errFailed: 'Dönüştürme Hatası: {message}',
    errNetwork: 'Dönüştürme motoruyla iletişim kurulurken ağ hatası oluştu. Lütfen tekrar deneyin.'
  }
};

let currentLanguage = 'en';
let currentTheme = 'dark';

/**
 * Determine initial language preference.
 * Priority: localStorage -> browser language -> fallback 'en'
 */
export function detectLanguage() {
  if (typeof window !== 'undefined' && window.location && window.location.search) {
    const params = new URLSearchParams(window.location.search);
    const langParam = params.get('lang')?.toLowerCase();
    if (langParam === 'en' || langParam === 'tr') {
      return langParam;
    }
  }

  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_LANG_KEY);
    if (saved && (saved === 'en' || saved === 'tr')) {
      return saved;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.language) {
    const nav = navigator.language.toLowerCase();
    if (nav.startsWith('tr')) {
      return 'tr';
    }
  }

  return 'en';
}

/**
 * Get current active language ('en' | 'tr')
 */
export function getLanguage() {
  return currentLanguage;
}

/**
 * Translate a key with optional dynamic parameters.
 * @param {string} key
 * @param {Record<string, string|number>} [params]
 * @param {string} [lang]
 * @returns {string}
 */
export function t(key, params = {}, lang = currentLanguage) {
  const dict = translations[lang] || translations.en;
  let text = dict[key];

  if (text === undefined) {
    text = translations.en[key] !== undefined ? translations.en[key] : key;
  }

  if (params && typeof params === 'object') {
    Object.entries(params).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }

  return text;
}

/**
 * Update all elements in the document with data-i18n attributes.
 * @param {string} [lang]
 */
export function updateDOMTranslations(lang = currentLanguage) {
  if (typeof document === 'undefined') return;

  // 1. Text elements: data-i18n
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (!key) return;

    // Check if element contains nested non-text children (like icon)
    const icon = el.querySelector('i');
    if (icon) {
      // Find direct text node or span
      const span = el.querySelector('span');
      if (span) {
        span.textContent = t(key, {}, lang);
      } else {
        // Keep icon, update following text
        const text = t(key, {}, lang);
        el.innerHTML = '';
        el.appendChild(icon);
        el.appendChild(document.createTextNode(' ' + text));
      }
    } else {
      el.textContent = t(key, {}, lang);
    }
  });

  // 2. HTML elements: data-i18n-html
  document.querySelectorAll('[data-i18n-html]').forEach((el) => {
    const key = el.getAttribute('data-i18n-html');
    if (key) {
      el.innerHTML = t(key, {}, lang);
    }
  });

  // 3. Title / tooltip elements: data-i18n-title
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) {
      el.setAttribute('title', t(key, {}, lang));
    }
  });

  // 4. Placeholder elements: data-i18n-placeholder
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) {
      el.setAttribute('placeholder', t(key, {}, lang));
    }
  });

  // 5. Update html lang attribute
  document.documentElement.setAttribute('lang', lang);

  // 6. Update language switcher button states
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    const btnLang = btn.getAttribute('data-lang');
    if (btnLang === lang) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
}

/**
 * Set active language, persist to localStorage, and update DOM.
 * @param {'en'|'tr'} lang
 */
export function setLanguage(lang) {
  if (lang !== 'en' && lang !== 'tr') return;
  currentLanguage = lang;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_LANG_KEY, lang);
  }
  updateDOMTranslations(lang);
}

/**
 * Initialize language selector buttons and initial translation.
 */
export function initI18n() {
  currentLanguage = detectLanguage();
  updateDOMTranslations(currentLanguage);

  if (typeof document !== 'undefined') {
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const selectedLang = btn.getAttribute('data-lang');
        if (selectedLang) {
          setLanguage(selectedLang);
        }
      });
    });
  }

  return currentLanguage;
}

/**
 * Determine initial theme preference.
 * Priority: localStorage -> default 'dark'
 */
export function detectTheme() {
  if (typeof window !== 'undefined' && window.location && window.location.search) {
    const params = new URLSearchParams(window.location.search);
    const themeParam = params.get('theme')?.toLowerCase();
    if (themeParam === 'light' || themeParam === 'dark') {
      return themeParam;
    }
  }

  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  }
  return 'dark';
}

/**
 * Get current active theme ('dark' | 'light')
 */
export function getTheme() {
  return currentTheme;
}

/**
 * Set active theme ('dark' | 'light'), persist, update data-theme attribute,
 * and inform PianoRoll canvas instance if provided.
 * @param {'dark'|'light'} theme
 * @param {object} [pianoRoll]
 */
export function setTheme(theme, pianoRoll = null) {
  if (theme !== 'dark' && theme !== 'light') return;
  currentTheme = theme;

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_THEME_KEY, theme);
  }

  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);

    // Update toggle button tooltip and accessibility state
    const toggleBtn = document.getElementById('themeToggle');
    if (toggleBtn) {
      toggleBtn.setAttribute('data-current-theme', theme);
      toggleBtn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
    }
  }

  if (pianoRoll && typeof pianoRoll.setTheme === 'function') {
    pianoRoll.setTheme(theme);
  }
}

/**
 * Initialize theme toggle button and restore saved preference.
 * @param {object} [pianoRoll]
 */
export function initTheme(pianoRoll = null) {
  currentTheme = detectTheme();
  setTheme(currentTheme, pianoRoll);

  if (typeof document !== 'undefined') {
    const toggleBtn = document.getElementById('themeToggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
        setTheme(nextTheme, pianoRoll);
      });
    }
  }

  return currentTheme;
}
