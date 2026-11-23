/**
 * Omnizart Studio — Main Application Controller
 * Orchestrates file validation, Cloudflare Worker job lifecycle,
 * R2 uploads, honest multi-stage progress, and interactive Canvas/Web Audio DAW.
 */

import {
  validateAudioFile,
  createJob,
  uploadAudioToR2,
  notifyUploaded,
  pollJobStatus,
  fetchMidiFile,
  parseMidi,
  getApiBaseUrl,
} from './api-client.js';

import { PianoRoll, getNoteName, TRACK_COLORS, TOOLTIP_GLYPHS } from './pianoroll.js';
import { StudioSynth, AudioStemPlayer, AuditionSynth } from './synth.js';
import { MetronomeEngine } from './modules/metronome.js';
import { initI18n, initTheme, t } from './i18n.js';
import { AnalysisUI } from './modules/analysis-ui.js';
import { SheetViewer } from './sheet-viewer.js';
import { analyzeChords, extractTempoMap } from './chord-analyzer.js';
import {
  shouldPlayStudioStems,
  invalidateStemsOnEdit,
  restoreStudioStems,
  getPlaybackBadgeInfo,
} from './app-helpers.js';

function initApp() {
  // DOM Elements
  const uploadCard = document.getElementById('uploadCard');
  const progressCard = document.getElementById('progressCard');
  const resultsCard = document.getElementById('resultsCard');

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('audioFileInput');
  const selectedFilePill = document.getElementById('selectedFilePill');
  const selectedFileName = document.getElementById('selectedFileName');
  const selectedFileMeta = document.getElementById('selectedFileMeta');
  const btnRemoveFile = document.getElementById('btnRemoveFile');

  const errorAlert = document.getElementById('errorAlert');
  const errorMessage = document.getElementById('errorMessage');
  const btnTranscribe = document.getElementById('btnTranscribe');

  const modeCardSingle = document.getElementById('modeCardSingle');
  const modeCardMulti = document.getElementById('modeCardMulti');
  const singleInstrumentSubpicker = document.getElementById('singleInstrumentSubpicker');
  const multiTrackHelper = document.getElementById('multiTrackHelper');
  const modelPillBtns = document.querySelectorAll('#singleInstrumentSubpicker .model-pill-btn');

  // Upfront Arrangement Instrument Selector Deck
  const arrangementInstrumentDeck = document.getElementById('arrangementInstrumentDeck');
  const instrumentPillBtns = document.querySelectorAll('#instrumentPills .model-pill-btn');

  // Progress Elements
  const elapsedTimeEl = document.getElementById('elapsedTime');
  const liveStageSubtitle = document.getElementById('liveStageSubtitle');
  const progressBarFill = document.getElementById('progressBarFill');
  const stages = [
    document.getElementById('stage1'),
    document.getElementById('stage2'),
    document.getElementById('stage3'),
    document.getElementById('stage4'),
    document.getElementById('stage5')
  ];

  // Results & Transport Elements
  const canvas = document.getElementById('pianoRollCanvas');
  const resultTrackTitle = document.getElementById('resultTrackTitle');
  const resultTrackMeta = document.getElementById('resultTrackMeta');
  const downloadMidiBtn = document.getElementById('downloadMidiBtn');
  const downloadZipBtn = document.getElementById('downloadZipBtn');
  const downloadPdfBtn = document.getElementById('downloadPdfBtn');
  const downloadMusicxmlBtn = document.getElementById('downloadMusicxmlBtn');
  const btnReset = document.getElementById('btnReset');

  const trackMixerStrip = document.getElementById('mixerTrackContainer') ||
                          document.getElementById('mixerTracksList') ||
                          document.getElementById('trackMixerStrip');
  const initialMixerHtml = trackMixerStrip ? trackMixerStrip.innerHTML : '';
  const badgeKeysCount = document.getElementById('badgeKeysCount');
  const badgeDrumsCount = document.getElementById('badgeDrumsCount');
  const badgeVocalsCount = document.getElementById('badgeVocalsCount');
  const keysInstrumentSelect = document.getElementById('keysInstrumentSelect');

  // Hybrid Playback Status & Controls
  const playbackModeBadge = document.getElementById('playbackModeBadge');
  const playbackModeBadgeText = document.getElementById('playbackModeBadgeText');
  const btnResetStems = document.getElementById('btnResetStems');

  const btnPlay = document.getElementById('btnPlay');
  const playBtnText = document.getElementById('playBtnText');
  const btnStop = document.getElementById('btnStop');
  const btnRewind = document.getElementById('btnRewind');
  const timeDisplay = document.getElementById('timeDisplay');
  const volumeSlider = document.getElementById('volumeSlider');
  const transportBpm = document.getElementById('transportBpm');
  const btnTransportTap = document.getElementById('btnTransportTap');
  const btnMetronome = document.getElementById('btnMetronome');
  const transportMeterSelect = document.getElementById('transportMeterSelect');
  const btnApplyMeter = document.getElementById('btnApplyMeter');
  const synthSelect = document.getElementById('synthSelect');
  const modePills = document.querySelectorAll('.mode-pill');
  const quantizeSelect = document.getElementById('quantizeSelect');
  const btnApplyQuantize = document.getElementById('btnApplyQuantize');
  const btnUndoNotes = document.getElementById('btnUndoNotes');
  const btnOctaveDown = document.getElementById('btnOctaveDown');
  const btnOctaveUp = document.getElementById('btnOctaveUp');
  const btnTransposeDown = document.getElementById('btnTransposeDown');
  const btnTransposeUp = document.getElementById('btnTransposeUp');
  const btnDeleteNote = document.getElementById('btnDeleteNote');
  const btnDeleteLabel = document.getElementById('btnDeleteLabel');
  const btnZoomIn = document.getElementById('btnZoomIn');
  const btnZoomOut = document.getElementById('btnZoomOut');
  const btnZoomVIn = document.getElementById('btnZoomVIn');
  const btnZoomVOut = document.getElementById('btnZoomVOut');
  const btnClearCanvas = document.getElementById('btnClearCanvas');
  const studioToast = document.getElementById('studioToast');

  const statNotesCount = document.getElementById('statNotesCount');
  const statPitchRange = document.getElementById('statPitchRange');
  const statDuration = document.getElementById('statDuration');
  const statSource = document.getElementById('statSource');

  // View Switcher & Sheet Music Viewer Elements
  const tabPianoRoll = document.getElementById('tabPianoRoll');
  const tabSheetMusic = document.getElementById('tabSheetMusic');
  const pianoRollViewport = document.getElementById('pianoRollViewport');
  const sheetMusicViewport = document.getElementById('sheetMusicViewport');
  const osmdScoreContainer = document.getElementById('osmdScoreContainer');
  const btnScoreZoomIn = document.getElementById('btnScoreZoomIn');
  const btnScoreZoomOut = document.getElementById('btnScoreZoomOut');
  const scoreZoomLabel = document.getElementById('scoreZoomLabel');

  // Chord Progression Strip Elements
  const chordProgressionStrip = document.getElementById('chordProgressionStrip');
  const chordProgressionTrack = document.getElementById('chordProgressionTrack');

  // Interactive Playback Scrubber Elements
  const playbackScrubberContainer = document.getElementById('playbackScrubberContainer');
  const playbackScrubberTrack = document.getElementById('playbackScrubberTrack');
  const playbackScrubberFill = document.getElementById('playbackScrubberFill');
  const playbackScrubberHandle = document.getElementById('playbackScrubberHandle');

  // A/B Crossfader Elements
  const crossfaderContainer = document.getElementById('crossfaderContainer');
  const crossfaderSlider = document.getElementById('crossfaderSlider');

  // Engines
  const nativeAudio = new Audio();
  nativeAudio.preload = 'auto';
  const metronome = new MetronomeEngine({ bpm: 120, timeSignature: '4/4' });
  const synth = new StudioSynth();
  const audioStemPlayer = new AudioStemPlayer();
  const auditionSynth = new AuditionSynth(synth.ctx, synth.soundFontEngine);
  const pianoRoll = new PianoRoll(canvas, {
    synth,
    onKeyAudition: (pitch, vel) => {
      const activeInst = (keysInstrumentSelect && keysInstrumentSelect.value) || currentPreferredInstrument || synth.preset || 'piano';
      synth.triggerNote(pitch, vel, 0.45, 'keys', activeInst);
    },
    onNoteAudition: (pitch, vel, track) => {
      const family = track || 'piano';
      const activeInst = (family === 'keys' || family === 'piano')
        ? ((keysInstrumentSelect && keysInstrumentSelect.value) || currentPreferredInstrument || synth.preset || 'piano')
        : family;
      synth.triggerNote(pitch, vel, 0.45, family === 'drums' ? 'drums' : 'keys', activeInst);
    },
  });
  const analysisUI = new AnalysisUI({ apiEndpoint: `${getApiBaseUrl()}/api/analyze` });

  if (typeof window !== 'undefined') {
    window.pianoRoll = pianoRoll;
    window.studioSynth = synth;
    window.audioStemPlayer = audioStemPlayer;
    window.auditionSynth = auditionSynth;
    window.metronome = metronome;
  }

  // Preload SoundFont engine core sample banks in the background
  try {
    synth.init();
    if (synth.soundFontEngine && typeof synth.soundFontEngine.preload === 'function') {
      synth.soundFontEngine.preload(['acoustic_grand_piano', 'standard_drum_kit']).catch(() => {});
    }
  } catch (_) {}

  // Toast Notification Helper
  function showToast(message, icon = 'fa-circle-check') {
    if (!studioToast) return;
    studioToast.innerHTML = `<i class="fa-solid ${icon}"></i> <span>${message}</span>`;
    studioToast.classList.add('show');
    clearTimeout(studioToast._timer);
    studioToast._timer = setTimeout(() => {
      studioToast.classList.remove('show');
    }, 2800);
  }

  // Initialize Theme and Internationalization
  initTheme(pianoRoll);
  initI18n();

  // State
  let currentFile = null;
  let currentMode = 'single';
  let currentSingleModel = 'Piano';
  let currentModel = 'Piano';
  let currentPreferredInstrument = 'piano';
  let isScorePristine = true;
  let originalTranscribedNotes = [];
  let activeStemUrls = null;
  let currentNotes = [];
  let currentTrackDuration = 0;
  let timerInterval = null;
  let playbackMode = 'synth'; // 'synth' | 'audio' | 'mix'
  let syncAnimationFrame = null;
  let timerStartSeconds = 0;
  let currentBpm = 120;

  let activeView = 'pianoroll';
  let activeMusicxmlUrl = null;
  let currentScoreZoom = 1.0;
  const sheetViewer = osmdScoreContainer ? new SheetViewer(osmdScoreContainer) : null;

  function switchView(view) {
    activeView = view;
    if (view === 'pianoroll') {
      if (tabPianoRoll) tabPianoRoll.classList.add('active');
      if (tabSheetMusic) tabSheetMusic.classList.remove('active');
      if (pianoRollViewport) pianoRollViewport.style.display = 'block';
      if (sheetMusicViewport) sheetMusicViewport.style.display = 'none';
      if (chordProgressionStrip && currentNotes.length > 0 && chordProgressionTrack && chordProgressionTrack.children.length > 0) {
        chordProgressionStrip.style.display = 'flex';
      }
    } else if (view === 'sheetmusic') {
      if (tabPianoRoll) tabPianoRoll.classList.remove('active');
      if (tabSheetMusic) tabSheetMusic.classList.add('active');
      if (pianoRollViewport) pianoRollViewport.style.display = 'none';
      if (sheetMusicViewport) sheetMusicViewport.style.display = 'block';
      if (chordProgressionStrip && currentNotes.length > 0 && chordProgressionTrack && chordProgressionTrack.children.length > 0) {
        chordProgressionStrip.style.display = 'flex';
      }
      if (sheetViewer) {
        if (!sheetViewer.isLoaded && activeMusicxmlUrl) {
          sheetViewer.loadScore(activeMusicxmlUrl);
        } else if (sheetViewer.isLoaded) {
          requestAnimationFrame(() => sheetViewer.render());
        }
      }
    }
  }

  if (tabPianoRoll) tabPianoRoll.addEventListener('click', () => switchView('pianoroll'));
  if (tabSheetMusic) tabSheetMusic.addEventListener('click', () => switchView('sheetmusic'));

  if (btnScoreZoomIn && sheetViewer) {
    btnScoreZoomIn.addEventListener('click', () => {
      currentScoreZoom = Math.min(2.0, currentScoreZoom + 0.15);
      sheetViewer.setZoom(currentScoreZoom);
      if (scoreZoomLabel) scoreZoomLabel.textContent = `${Math.round(currentScoreZoom * 100)}%`;
    });
  }
  if (btnScoreZoomOut && sheetViewer) {
    btnScoreZoomOut.addEventListener('click', () => {
      currentScoreZoom = Math.max(0.5, currentScoreZoom - 0.15);
      sheetViewer.setZoom(currentScoreZoom);
      if (scoreZoomLabel) scoreZoomLabel.textContent = `${Math.round(currentScoreZoom * 100)}%`;
    });
  }

  if (crossfaderSlider) {
    crossfaderSlider.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      audioStemPlayer.setCrossfade(val);
    });
  }

  const trackMixerState = {
    muted: { keys: false, drums: false, vocals: false },
    soloed: { keys: false, drums: false, vocals: false }
  };

  // 1. Dual-Mode Selector & Sub-Picker Setup
  function setMode(mode) {
    currentMode = mode;
    if (mode === 'single') {
      if (modeCardSingle) {
        modeCardSingle.classList.add('active');
        modeCardSingle.setAttribute('aria-checked', 'true');
      }
      if (modeCardMulti) {
        modeCardMulti.classList.remove('active');
        modeCardMulti.setAttribute('aria-checked', 'false');
      }
      if (singleInstrumentSubpicker) {
        singleInstrumentSubpicker.style.display = 'flex';
      }
      if (multiTrackHelper) {
        multiTrackHelper.style.display = 'none';
      }
      currentModel = currentSingleModel;
    } else {
      if (modeCardMulti) {
        modeCardMulti.classList.add('active');
        modeCardMulti.setAttribute('aria-checked', 'true');
      }
      if (modeCardSingle) {
        modeCardSingle.classList.remove('active');
        modeCardSingle.setAttribute('aria-checked', 'false');
      }
      if (singleInstrumentSubpicker) {
        singleInstrumentSubpicker.style.display = 'none';
      }
      if (multiTrackHelper) {
        multiTrackHelper.style.display = 'flex';
      }
      currentModel = 'MultiTrack';
    }
  }

  if (modeCardSingle) {
    modeCardSingle.addEventListener('click', () => setMode('single'));
  }
  if (modeCardMulti) {
    modeCardMulti.addEventListener('click', () => setMode('multitrack'));
  }

  modelPillBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      modelPillBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentSingleModel = btn.dataset.model || 'Piano';
      if (currentMode === 'single') {
        currentModel = currentSingleModel;
      }
    });
  });

  // Upfront Arrangement Instrument Selector Deck Pills
  instrumentPillBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      instrumentPillBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentPreferredInstrument = btn.dataset.instrument || 'piano';
      if (keysInstrumentSelect) {
        keysInstrumentSelect.value = currentPreferredInstrument;
      }
    });
  });

  // 2. Dropzone & File Selection
  dropzone.addEventListener('click', () => fileInput.click());

  ['dragenter', 'dragover'].forEach((eventName) => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach((eventName) => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
    });
  });

  dropzone.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelected(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFileSelected(e.target.files[0]);
    }
  });

  btnRemoveFile.addEventListener('click', () => {
    resetSelectedFile();
  });

  function showError(msg) {
    errorMessage.textContent = msg;
    errorAlert.classList.add('active');
  }

  function hideError() {
    errorAlert.classList.remove('active');
  }

  function resetSelectedFile() {
    currentFile = null;
    try {
      nativeAudio.pause();
      nativeAudio.removeAttribute('src');
      nativeAudio.load();
    } catch (_) {}
    fileInput.value = '';
    selectedFilePill.classList.remove('active');
    btnTranscribe.disabled = true;
    hideError();
  }

  function getLocalizedValidationError(validation) {
    if (validation.errorCode) {
      return t(validation.errorCode, validation.errorParams);
    }
    const err = validation.error || '';
    if (/35 MB/i.test(err)) {
      return t('errFileSize', { size: '35' });
    }
    if (/6 minutes|360/i.test(err)) {
      return t('errDuration', { duration: '360' });
    }
    if (/duration|empty/i.test(err)) {
      return t('errZeroDuration');
    }
    if (/no audio file/i.test(err)) {
      return t('errNoFile');
    }
    if (/corrupted|unsupported/i.test(err)) {
      return t('errInvalidAudio');
    }
    return err || t('errInvalidAudio');
  }

  async function handleFileSelected(file) {
    hideError();
    btnTranscribe.disabled = true;

    // Run client validation
    const validation = await validateAudioFile(file);
    if (!validation.valid) {
      showError(getLocalizedValidationError(validation));
      selectedFilePill.classList.remove('active');
      currentFile = null;
      return;
    }

    currentFile = file;
    currentFile._duration = validation.durationSec;

    try {
      nativeAudio.src = URL.createObjectURL(file);
      nativeAudio.currentTime = 0;
    } catch (e) {
      console.warn('Could not load native audio blob:', e);
    }

    if (audioStemPlayer?.ctx && file) {
      file.arrayBuffer().then((ab) => {
        return audioStemPlayer.ctx.decodeAudioData(ab.slice(0));
      }).then((decodedBuffer) => {
        audioStemPlayer.loadOriginalAudio(decodedBuffer);
      }).catch((err) => {
        console.warn('Could not decode original audio for stem player:', err);
      });
    }

    // Display file summary pill
    selectedFileName.textContent = file.name;
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    const durSec = validation.durationSec || 0;
    const mins = Math.floor(durSec / 60).toString().padStart(2, '0');
    const secs = Math.floor(durSec % 60).toString().padStart(2, '0');
    selectedFileMeta.textContent = `${sizeMb} MB · ${mins}:${secs}`;

    selectedFilePill.classList.add('active');
    btnTranscribe.disabled = false;
  }

  let activeTurnstileWidgetId = null;
  let activeTurnstileSiteKey = null;

  async function initTurnstileWidget() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const container = document.getElementById('turnstileWidget');
    if (!container) return;

    const metaKey = document.querySelector('meta[name="turnstile-site-key"]')?.getAttribute('content');
    activeTurnstileSiteKey = metaKey || window.OMNIZART_TURNSTILE_SITE_KEY || null;

    if (!activeTurnstileSiteKey) {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/config`);
        if (res.ok) {
          const cfg = await res.json();
          if (cfg?.turnstileSiteKey) activeTurnstileSiteKey = cfg.turnstileSiteKey;
        }
      } catch (_) {}
    }

    if (!activeTurnstileSiteKey) return;

    const renderWidget = () => {
      if (!window.turnstile || typeof window.turnstile.render !== 'function') return false;
      if (activeTurnstileWidgetId !== null) return true;
      const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      activeTurnstileWidgetId = window.turnstile.render(container, {
        sitekey: activeTurnstileSiteKey,
        theme,
      });
      return true;
    };

    if (!renderWidget()) {
      let attempts = 0;
      const timer = setInterval(() => {
        attempts += 1;
        if (renderWidget() || attempts >= 40) {
          clearInterval(timer);
        }
      }, 250);
    }
  }

  initTurnstileWidget();

  // 3. Transcription Job Orchestration
  btnTranscribe.addEventListener('click', async () => {
    if (!currentFile) return;

    const isLocalHost = typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    let turnstileToken = '';
    if (typeof window !== 'undefined' && window.turnstile && activeTurnstileWidgetId !== null) {
      turnstileToken = window.turnstile.getResponse(activeTurnstileWidgetId) || '';
      if (!turnstileToken) {
        showToast(t('errTurnstileRequired') || 'Please complete the human verification check.', 'fa-shield-halved');
        return;
      }
    } else if (isLocalHost || !activeTurnstileSiteKey) {
      turnstileToken = (typeof window !== 'undefined' && window.turnstile?.getResponse?.()) || 'dummy-dev-token';
    } else {
      showToast(t('errTurnstileRequired') || 'Please complete the human verification check.', 'fa-shield-halved');
      return;
    }

    // Switch views to progress
    uploadCard.style.display = 'none';
    resultsCard.classList.remove('active');
    const mainEl = document.querySelector('.app-main');
    if (mainEl) mainEl.classList.remove('daw-wide-mode');
    progressCard.classList.add('active');

    // Reset progress UI
    resetStages();
    startTimer();

    try {
      // Stage 1: Uploading Audio directly to R2
      configureStagesForModel(currentModel);
      setStageActive(0);
      updateProgressBar(5);

      const jobResponse = await createJob({
        filename: currentFile.name,
        sizeBytes: currentFile.size,
        durationSec: Math.round(currentFile._duration || 60),
        model: currentModel,
        preferredInstrument: currentPreferredInstrument,
        turnstileToken
      });
      if (typeof window !== 'undefined' && window.turnstile && activeTurnstileWidgetId !== null) {
        try { window.turnstile.reset(activeTurnstileWidgetId); } catch (_) {}
      }

      const { jobId, uploadUrl } = jobResponse;

      await uploadAudioToR2(uploadUrl, currentFile, (pct) => {
        // Map upload progress to 5% - 25% of overall bar
        const overall = 5 + Math.round(pct * 0.20);
        updateProgressBar(overall);
      });

      await notifyUploaded(jobId);
      setStageCompleted(0);

      // Stage 2: Waking cloud transcription engine (~20-30s)
      setStageActive(1);
      updateProgressBar(30);

      // Stage 3-5: Poll for Worker processing
      let runningStartTime = null;
      const jobResult = await pollJobStatus(jobId, (update) => {
        const isMulti = currentModel === 'MultiTrack' || update.model === 'MultiTrack';

        if (update.stageMessage && liveStageSubtitle) {
          liveStageSubtitle.removeAttribute('data-i18n');
          liveStageSubtitle.textContent = update.stageMessage;
        }

        if (update.status === 'running') {
          if (!runningStartTime) runningStartTime = Date.now();
          setStageCompleted(0);

          if (typeof update.progressPercent === 'number' && update.progressPercent > 0) {
            updateProgressBar(update.progressPercent);
          }

          if (isMulti) {
            configureStagesForModel('MultiTrack');

            if (typeof update.progressPercent !== 'number' || update.progressPercent <= 0) {
              const runningSec = (Date.now() - runningStartTime) / 1000;
              if (runningSec < 85) {
                // Parallel stem extraction across concurrent GPU workers
                setStageActive(1);
                setStageActive(2);
                setStageActive(3);
                updateProgressBar(30 + Math.min(52, Math.floor(runningSec * 0.62)));
              } else {
                setStageCompleted(1);
                setStageCompleted(2);
                setStageCompleted(3);
                setStageActive(4);
                updateProgressBar(84 + Math.min(12, Math.floor((runningSec - 85) * 0.15)));
              }
            } else {
              // During parallel processing, all 3 stem stages are actively underway until ready
              setStageActive(1);
              setStageActive(2);
              setStageActive(3);
            }

            if (update.stageMessage) {
              const msg = update.stageMessage.toLowerCase();
              if (msg.includes('drum') && (msg.includes('ready') || msg.includes('transcribed') || msg.includes('completed') || msg.includes('hazır'))) {
                setStageCompleted(1);
              }
              if (msg.includes('vocal') && (msg.includes('ready') || msg.includes('transcribed') || msg.includes('completed') || msg.includes('hazır'))) {
                setStageCompleted(2);
              }
              if ((msg.includes('keys') || msg.includes('pop') || msg.includes('harmonic')) && (msg.includes('ready') || msg.includes('transcribed') || msg.includes('completed') || msg.includes('hazır'))) {
                setStageCompleted(3);
              }
              if (msg.includes('merge') || msg.includes('assembling') || msg.includes('birleştiriliyor') || msg.includes('archive')) {
                setStageCompleted(1);
                setStageCompleted(2);
                setStageCompleted(3);
                setStageActive(4);
              }
            }
          } else {
            setStageCompleted(1);
            setStageActive(2);
            if (typeof update.progressPercent !== 'number' || update.progressPercent <= 0) {
              updateProgressBar(55);
            }

            // If worker provides custom stage text or status
            if (update.stageMessage && update.stageMessage.toLowerCase().includes('inferring')) {
              setStageCompleted(2);
              setStageActive(3);
              if (typeof update.progressPercent !== 'number' || update.progressPercent <= 0) {
                updateProgressBar(75);
              }
            }
          }
        }
      });

      if (jobResult.status === 'failed') {
        throw new Error(jobResult.error || 'Cloud transcription failed.');
      }

      // Stage 5: Finalizing MIDI
      setStageCompleted(1);
      setStageCompleted(2);
      setStageCompleted(3);
      setStageActive(4);
      updateProgressBar(90);

      // Fetch resulting MIDI binary and parse into notes
      const midiBuffer = await fetchMidiFile(jobResult.downloadMidiUrl);
      const parsedMidi = parseMidi(midiBuffer);

      setStageCompleted(4);
      updateProgressBar(100);
      stopTimer();

      // Display results
      displayResults(jobResult, parsedMidi, midiBuffer);
    } catch (err) {
      stopTimer();
      alert(t('errFailed', { message: err.message }));
      // Return to upload card
      progressCard.classList.remove('active');
      uploadCard.style.display = 'block';
    }
  });

  // 4. Progress Bar & Stages Helpers
  function configureStagesForModel(model) {
    const isMulti = model === 'MultiTrack';
    const stage2Text = document.querySelector('#stage2 .stage-text');
    const stage3Text = document.querySelector('#stage3 .stage-text');
    const stage4Text = document.querySelector('#stage4 .stage-text');
    const stage5Text = document.querySelector('#stage5 .stage-text');

    if (isMulti) {
      if (stage2Text) {
        stage2Text.setAttribute('data-i18n', 'stageMultiDrums');
        stage2Text.textContent = t('stageMultiDrums');
      }
      if (stage3Text) {
        stage3Text.setAttribute('data-i18n', 'stageMultiVocals');
        stage3Text.textContent = t('stageMultiVocals');
      }
      if (stage4Text) {
        stage4Text.setAttribute('data-i18n', 'stageMultiKeys');
        stage4Text.textContent = t('stageMultiKeys');
      }
      if (stage5Text) {
        stage5Text.setAttribute('data-i18n', 'stageMultiMerge');
        stage5Text.textContent = t('stageMultiMerge');
      }
    } else {
      if (stage2Text) {
        stage2Text.setAttribute('data-i18n', 'stage2');
        stage2Text.textContent = t('stage2');
      }
      if (stage3Text) {
        stage3Text.setAttribute('data-i18n', 'stage3');
        stage3Text.textContent = t('stage3');
      }
      if (stage4Text) {
        stage4Text.setAttribute('data-i18n', 'stage4');
        stage4Text.textContent = t('stage4');
      }
      if (stage5Text) {
        stage5Text.setAttribute('data-i18n', 'stage5');
        stage5Text.textContent = t('stage5');
      }
    }
  }

  function resetStages() {
    configureStagesForModel(currentModel);
    if (liveStageSubtitle) {
      liveStageSubtitle.setAttribute('data-i18n', 'progressSubtitle');
      liveStageSubtitle.textContent = t('progressSubtitle');
    }
    stages.forEach((st) => {
      if (!st) return;
      st.className = 'stage-item';
      const icon = st.querySelector('.stage-icon i');
      if (icon) {
        icon.className = 'fa-solid fa-circle-notch';
      }
    });
    updateProgressBar(0);
  }

  function setStageActive(index) {
    if (!stages[index]) return;
    stages[index].className = 'stage-item active';
    const icon = stages[index].querySelector('.stage-icon i');
    if (icon) {
      icon.className = 'fa-solid fa-spinner fa-spin';
    }
  }

  function setStageCompleted(index) {
    if (!stages[index]) return;
    stages[index].className = 'stage-item completed';
    const icon = stages[index].querySelector('.stage-icon i');
    if (icon) {
      icon.className = 'fa-solid fa-circle-check';
    }
  }

  function updateProgressBar(pct) {
    progressBarFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  }

  function startTimer() {
    timerStartSeconds = Date.now();
    elapsedTimeEl.textContent = '00:00';
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - timerStartSeconds) / 1000);
      const mins = Math.floor(elapsed / 60).toString().padStart(2, '0');
      const secs = (elapsed % 60).toString().padStart(2, '0');
      elapsedTimeEl.textContent = `${mins}:${secs}`;
    }, 1000);
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  // 5. Results Presentation
  function updatePlaybackBadge() {
    const hasStems = Boolean(activeStemUrls && audioStemPlayer.isLoaded());
    const badgeInfo = getPlaybackBadgeInfo(isScorePristine, hasStems);

    if (playbackModeBadge) {
      playbackModeBadge.className = `badge ${badgeInfo.class}`;
      const icon = playbackModeBadge.querySelector('i');
      if (icon) icon.className = badgeInfo.icon;
      if (playbackModeBadgeText) {
        playbackModeBadgeText.setAttribute('data-i18n', badgeInfo.textKey);
        playbackModeBadgeText.textContent = t(badgeInfo.textKey);
      }
    }

    if (btnResetStems) {
      btnResetStems.style.display = (!isScorePristine && activeStemUrls) ? 'inline-flex' : 'none';
    }
  }

  function invalidateScore() {
    if (!isScorePristine) return;
    isScorePristine = false;
    updatePlaybackBadge();

    // If currently playing via audioStemPlayer, transition smoothly to synth
    if (audioStemPlayer.isPlaying) {
      const curTime = audioStemPlayer.getCurrentTime();
      audioStemPlayer.stop();
      if (playbackMode !== 'audio') {
        synth.playNotes(currentNotes, curTime, (pos) => {
          if (playbackMode === 'synth') {
            pianoRoll.setPlayhead(pos);
            updateTimeDisplay(pos, currentTrackDuration);
          }
        }, () => stopPlayback());
      }
    }
  }

  function updateChordProgression(notes, options = {}) {
    if (!chordProgressionTrack) return;
    try {
      const bpm = options.bpm || currentBpm || 120;
      const duration = options.duration || currentTrackDuration || 0;
      const chords = analyzeChords(notes, { bpm, duration });
      chordProgressionTrack.innerHTML = '';
      if (chords && chords.length > 0) {
        for (const c of chords) {
          const b = document.createElement('div');
          b.className = 'chord-badge';
          b.dataset.startTime = c.startTime;
          b.dataset.endTime = c.endTime;
          b.dataset.measure = c.measure;
          b.title = `m.${c.measure}: ${c.symbol} (${c.startTime.toFixed(1)}s - ${c.endTime.toFixed(1)}s)`;
          b.innerHTML = `<span class="chord-symbol">${c.symbol}</span><span class="chord-measure">m.${c.measure}</span>`;
          b.addEventListener('click', () => {
            seekPlayback(c.startTime);
          });
          chordProgressionTrack.appendChild(b);
        }
        if (chordProgressionStrip) {
          chordProgressionStrip.style.display = 'flex';
        }
      } else if (chordProgressionStrip) {
        chordProgressionStrip.style.display = 'none';
      }
    } catch (chordErr) {
      console.warn('Chord analysis failed:', chordErr);
    }
  }

  function scrollActiveChordIntoView(badge) {
    if (!chordProgressionStrip || !badge) return;
    const stripRect = chordProgressionStrip.getBoundingClientRect();
    const badgeRect = badge.getBoundingClientRect();
    const currentScroll = chordProgressionStrip.scrollLeft;
    const relativeLeft = badgeRect.left - stripRect.left + currentScroll;
    const targetScroll = relativeLeft - (chordProgressionStrip.clientWidth / 2) + (badgeRect.width / 2);
    chordProgressionStrip.scrollTo({ left: Math.max(0, targetScroll), behavior: 'smooth' });
  }

  if (chordProgressionStrip) {
    chordProgressionStrip.addEventListener('wheel', (e) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        chordProgressionStrip.scrollLeft += e.deltaY;
      }
    }, { passive: false });
  }

  function displayResults(jobResult, parsedMidi, midiBuffer) {
    uploadCard.style.display = 'none';
    progressCard.classList.remove('active');
    resultsCard.classList.add('active');
    const mainEl = document.querySelector('.app-main');
    if (mainEl) mainEl.classList.add('daw-wide-mode');

    currentNotes = parsedMidi.notes;
    originalTranscribedNotes = (parsedMidi.notes || []).map((n) => ({ ...n }));
    currentTrackDuration = parsedMidi.duration;
    isScorePristine = true;
    activeStemUrls = jobResult.stemAudioUrls || null;

    if (keysInstrumentSelect) {
      keysInstrumentSelect.value = currentPreferredInstrument;
    }

    if (activeStemUrls) {
      audioStemPlayer.loadStems(activeStemUrls).then(() => {
        updatePlaybackBadge();
      }).catch((err) => {
        console.warn('Stem preload failed, fallback to synth:', err);
        updatePlaybackBadge();
      });
    }
    updatePlaybackBadge();

    // Populate track info
    const effectiveModel = jobResult.model || currentModel;
    resultTrackTitle.textContent = currentFile ? currentFile.name : t('resultTitle');
    resultTrackMeta.textContent = t('resultMeta', { model: effectiveModel, notes: parsedMidi.totalNotes });

    // Download button link with Blob URL to prevent cross-origin download issues
    if (midiBuffer) {
      const midiBlob = new Blob([midiBuffer], { type: 'audio/midi' });
      downloadMidiBtn.href = URL.createObjectURL(midiBlob);
    } else {
      downloadMidiBtn.href = jobResult.downloadMidiUrl || '#';
    }
    const baseName = currentFile ? currentFile.name.replace(/\.[^/.]+$/, '') : 'piano_transcription';
    downloadMidiBtn.download = `${baseName}_omnizart.mid`;

    // Stems ZIP download button
    if (jobResult.downloadZipUrl && downloadZipBtn) {
      downloadZipBtn.href = jobResult.downloadZipUrl;
      downloadZipBtn.download = `${baseName}_stems.zip`;
      downloadZipBtn.style.display = 'inline-flex';
    } else if (downloadZipBtn) {
      downloadZipBtn.style.display = 'none';
    }

    // Sheet Music PDF download button
    if (jobResult.downloadPdfUrl && downloadPdfBtn) {
      downloadPdfBtn.href = jobResult.downloadPdfUrl;
      downloadPdfBtn.download = `${baseName}_score.pdf`;
      downloadPdfBtn.style.display = 'inline-flex';
    } else if (downloadPdfBtn) {
      downloadPdfBtn.style.display = 'none';
    }

    // Sheet Music MusicXML download button
    if (jobResult.downloadMusicxmlUrl && downloadMusicxmlBtn) {
      downloadMusicxmlBtn.href = jobResult.downloadMusicxmlUrl;
      downloadMusicxmlBtn.download = `${baseName}_score.musicxml`;
      downloadMusicxmlBtn.style.display = 'inline-flex';
    } else if (downloadMusicxmlBtn) {
      downloadMusicxmlBtn.style.display = 'none';
    }

    activeMusicxmlUrl = jobResult.downloadMusicxmlUrl || null;

    // Harmonic & Beat Grid Analysis
    try {
      const tempoMap = extractTempoMap(parsedMidi.notes);
      let songBpm = (tempoMap && tempoMap.bpm) ? tempoMap.bpm : 120;
      if (transportBpm) {
        if (transportBpm.value === '120' && tempoMap && tempoMap.bpm) {
          transportBpm.value = tempoMap.bpm;
          songBpm = tempoMap.bpm;
        } else if (transportBpm.value) {
          songBpm = parseInt(transportBpm.value, 10) || songBpm;
        }
      }
      currentBpm = songBpm;
      if (metronome) metronome.setBpm(songBpm);

      updateChordProgression(parsedMidi.notes, { bpm: songBpm, duration: parsedMidi.duration });
    } catch (chordErr) {
      console.warn('Chord analysis failed:', chordErr);
    }

    // A/B Crossfader availability
    if (audioStemPlayer.hasOriginalAudio()) {
      if (crossfaderContainer) crossfaderContainer.style.display = 'inline-flex';
      audioStemPlayer.setCrossfade(1.0);
      if (crossfaderSlider) crossfaderSlider.value = 1.0;
    } else if (jobResult.jobId) {
      const apiBase = getApiBaseUrl();
      const gatewayAudioUrl = `${apiBase}/api/jobs/${jobResult.jobId}/audio`;
      audioStemPlayer.loadOriginalAudio(gatewayAudioUrl).then((loaded) => {
        if (loaded && crossfaderContainer) {
          crossfaderContainer.style.display = 'inline-flex';
          audioStemPlayer.setCrossfade(1.0);
          if (crossfaderSlider) crossfaderSlider.value = 1.0;
        }
      }).catch(() => {});
    }

    // Determine if multi-track (MultiTrack model, multitrack mode, downloadZipUrl present, or notes detected on multiple tracks)
    const tracksObj = parsedMidi.tracks || { keys: [], vocals: [], drums: [] };
    const distinctTrackNames = new Set(parsedMidi.notes.map((n) => n.track || 'piano'));
    const isMultiTrack = (effectiveModel === 'MultiTrack') ||
      (jobResult.trackMode === 'multitrack') ||
      Boolean(jobResult.downloadZipUrl) ||
      (distinctTrackNames.size > 1);

    renderMixerStrips(parsedMidi.notes, isMultiTrack);

    // Reset mute/solo state
    resetMixerState();

    // Statistics
    statNotesCount.textContent = parsedMidi.totalNotes;
    statPitchRange.textContent = `${getNoteName(parsedMidi.minPitch)} – ${getNoteName(parsedMidi.maxPitch)}`;
    statDuration.textContent = `${parsedMidi.duration.toFixed(1)}s`;
    if (statSource) statSource.textContent = effectiveModel;

    // Reset toolbar edit action states
    if (btnUndoNotes) btnUndoNotes.disabled = true;
    if (btnDeleteNote) {
      btnDeleteNote.disabled = true;
      if (btnDeleteLabel) btnDeleteLabel.textContent = t('btn_delete');
    }

    // Load notes into canvas piano roll
    pianoRoll.setNotes(
      parsedMidi.notes,
      parsedMidi.duration,
      parsedMidi.minPitch,
      parsedMidi.maxPitch,
      tracksObj
    );

    // Refresh canvas sizing when container is active
    requestAnimationFrame(() => {
      pianoRoll.resize();
    });

    // Enable AI Music Theory Analysis drawer
    analysisUI.enableSession(parsedMidi, currentFile ? currentFile.name : null);

    updateTimeDisplay(0, currentTrackDuration);
    stopPlayback();
  }

  function updateMixerBadges(notes = currentNotes) {
    if (!trackMixerStrip) return;
    const trackCounts = {};
    for (const note of notes) {
      const trk = note.track || 'piano';
      trackCounts[trk] = (trackCounts[trk] || 0) + 1;
    }
    trackMixerStrip.querySelectorAll('.mixer-track-strip').forEach((strip) => {
      const track = strip.dataset.track;
      const badge = strip.querySelector('.track-badge');
      if (badge && track) {
        const count = trackCounts[track] || 0;
        badge.textContent = `${count} notes`;
      }
    });
  }

  function renderMixerStrips(notes = currentNotes, isMultiTrack = false) {
    if (!trackMixerStrip) return;

    if (!isMultiTrack) {
      trackMixerStrip.style.display = 'none';
      return;
    }

    trackMixerStrip.style.display = 'flex';

    // Count notes per track
    const trackCounts = {};
    for (const note of notes) {
      const trk = note.track || 'piano';
      trackCounts[trk] = (trackCounts[trk] || 0) + 1;
    }

    const activeTracks = Object.keys(trackCounts);
    const hasCustomTracks = activeTracks.some((t) => t !== 'keys' && t !== 'drums' && t !== 'vocals');

    if (!hasCustomTracks && initialMixerHtml) {
      trackMixerStrip.innerHTML = initialMixerHtml;
      const bKeys = document.getElementById('badgeKeysCount');
      const bDrums = document.getElementById('badgeDrumsCount');
      const bVocals = document.getElementById('badgeVocalsCount');
      if (bKeys) bKeys.textContent = `${trackCounts.keys || 0} notes`;
      if (bDrums) bDrums.textContent = `${trackCounts.drums || 0} notes`;
      if (bVocals) bVocals.textContent = `${trackCounts.vocals || 0} notes`;
      wireMixerButtons();
      return;
    }

    const currentTheme = (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light') ? 'light' : 'dark';
    const palette = TRACK_COLORS[currentTheme] || TRACK_COLORS.dark;

    let html = '';
    for (const track of activeTracks) {
      const count = trackCounts[track] || 0;
      const colorToken = palette[track] || palette.keys || palette.piano || { base: '#f59e0b' };
      const trackColor = colorToken.base;
      const glyphEntry = (TOOLTIP_GLYPHS && TOOLTIP_GLYPHS[track]) ? TOOLTIP_GLYPHS[track] : `🎹 ${track}`;
      const parts = glyphEntry.split(' ');
      const glyph = parts[0];
      const label = parts.slice(1).join(' ') || track;
      const isMuted = Boolean(trackMixerState.muted[track]);
      const isSoloed = Boolean(trackMixerState.soloed[track]);

      html += `
        <div class="mixer-track-strip ${isMuted ? 'muted' : ''} ${isSoloed ? 'soloed' : ''}" data-track="${track}">
          <div class="mixer-track-header">
            <span class="track-color-indicator ${track}" style="background-color: ${trackColor};"></span>
            <span class="track-glyph">${glyph}</span>
            <span class="track-name">${label}</span>
            <span class="track-badge">${count} notes</span>
          </div>
          <div class="mixer-controls">
            <button type="button" class="btn-mixer-toggle btn-mute ${isMuted ? 'active' : ''}" data-track="${track}" title="Mute track" data-i18n-title="tooltipMute">M</button>
            <button type="button" class="btn-mixer-toggle btn-solo ${isSoloed ? 'active' : ''}" data-track="${track}" title="Solo track" data-i18n-title="tooltipSolo">S</button>
          </div>
        </div>
      `;
    }

    trackMixerStrip.innerHTML = html;
    wireMixerButtons();
  }

  function resetMixerState() {
    trackMixerState.muted = {};
    trackMixerState.soloed = {};

    if (trackMixerStrip) {
      trackMixerStrip.querySelectorAll('.btn-mixer-toggle').forEach((btn) => {
        btn.classList.remove('active');
      });
      trackMixerStrip.querySelectorAll('.mixer-track-strip').forEach((strip) => {
        strip.classList.remove('muted', 'soloed');
      });
    }

    pianoRoll.setTrackState(trackMixerState);
    synth.setTrackState(trackMixerState);
    if (typeof audioStemPlayer.setTrackState === 'function') {
      audioStemPlayer.setTrackState(trackMixerState);
    }
  }

  function wireMixerButtons() {
    if (!trackMixerStrip) return;

    trackMixerStrip.querySelectorAll('.btn-mixer-toggle.btn-mute').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const track = btn.dataset.track;
        if (!track) return;
        trackMixerState.muted[track] = !trackMixerState.muted[track];
        btn.classList.toggle('active', Boolean(trackMixerState.muted[track]));

        const strip = btn.closest('.mixer-track-strip');
        if (strip) {
          strip.classList.toggle('muted', Boolean(trackMixerState.muted[track]));
        }

        pianoRoll.setTrackState(trackMixerState);
        synth.setTrackState(trackMixerState);
        if (typeof audioStemPlayer.setTrackState === 'function') {
          audioStemPlayer.setTrackState(trackMixerState);
        }
        if (typeof audioStemPlayer.setTrackMute === 'function') {
          audioStemPlayer.setTrackMute(track, Boolean(trackMixerState.muted[track]));
        }
      };
    });

    trackMixerStrip.querySelectorAll('.btn-mixer-toggle.btn-solo').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const track = btn.dataset.track;
        if (!track) return;
        trackMixerState.soloed[track] = !trackMixerState.soloed[track];
        btn.classList.toggle('active', Boolean(trackMixerState.soloed[track]));

        const strip = btn.closest('.mixer-track-strip');
        if (strip) {
          strip.classList.toggle('soloed', Boolean(trackMixerState.soloed[track]));
        }

        pianoRoll.setTrackState(trackMixerState);
        synth.setTrackState(trackMixerState);
        if (typeof audioStemPlayer.setTrackState === 'function') {
          audioStemPlayer.setTrackState(trackMixerState);
        }
        if (typeof audioStemPlayer.setTrackSolo === 'function') {
          audioStemPlayer.setTrackSolo(track, Boolean(trackMixerState.soloed[track]));
        }
      };
    });
  }

  // Initial binding of mixer buttons
  wireMixerButtons();

  // 6. Audio Synthesis & Transport Controls
  function applyPlaybackModeVolumes() {
    const masterVol = parseFloat(volumeSlider ? volumeSlider.value : 0.8);
    if (playbackMode === 'synth') {
      audioStemPlayer.setMuted(false);
      audioStemPlayer.setVolume(masterVol);
      synth.setMuted(false);
      synth.setVolume(masterVol);
      nativeAudio.muted = true;
    } else if (playbackMode === 'audio') {
      audioStemPlayer.setMuted(true);
      synth.setMuted(true);
      nativeAudio.muted = false;
      nativeAudio.volume = masterVol;
    } else {
      // 'mix'
      audioStemPlayer.setMuted(false);
      audioStemPlayer.setVolume(masterVol * 0.7);
      synth.setMuted(false);
      synth.setVolume(masterVol * 0.7);
      nativeAudio.muted = false;
      nativeAudio.volume = masterVol * 0.7;
    }
  }

  function startPlayback() {
    if (!currentNotes.length && (!activeStemUrls || !audioStemPlayer.isLoaded())) {
      showToast(t('errNoFile') || 'Please transcribe or load an audio file first', 'fa-circle-info');
      return;
    }

    if (!currentTrackDuration || currentTrackDuration <= 0) {
      if (audioStemPlayer.duration > 0) {
        currentTrackDuration = audioStemPlayer.duration;
      } else if (currentNotes.length > 0) {
        currentTrackDuration = Math.max(...currentNotes.map((n) => n.end || (n.start + (n.duration || 0))));
      }
    }

    let startPos = pianoRoll.playheadTime || 0;
    if (currentTrackDuration > 0 && startPos >= currentTrackDuration - 0.1) {
      pianoRoll.setPlayhead(0);
      startPos = 0;
      updateTimeDisplay(0, currentTrackDuration);
    }

    applyPlaybackModeVolumes();

    const useStems = shouldPlayStudioStems(Boolean(activeStemUrls), isScorePristine, audioStemPlayer.isLoaded());

    if (playbackMode !== 'synth' && nativeAudio.src) {
      nativeAudio.currentTime = startPos;
      nativeAudio.play().catch((e) => console.warn('Audio play error:', e));
    }

    if (playbackMode !== 'audio') {
      if (useStems) {
        // Fallback: If any active track's stem audio failed to load or is missing,
        // synthesize those missing notes in parallel so no track is ever silent!
        const missingTrackNotes = currentNotes.filter((n) => {
          const trk = n.track || 'keys';
          return !audioStemPlayer.isStemLoaded(trk);
        });
        if (missingTrackNotes.length > 0) {
          synth.playNotes(missingTrackNotes, startPos, null, null);
        }

        audioStemPlayer.play(startPos, (currentTime) => {
          if (playbackMode === 'synth') {
            pianoRoll.setPlayhead(currentTime);
            updateTimeDisplay(currentTime, currentTrackDuration);
          }
        }, () => {
          synth.stop();
          stopPlayback();
        });
      } else {
        synth.playNotes(currentNotes, startPos, (currentTime) => {
          if (playbackMode === 'synth') {
            pianoRoll.setPlayhead(currentTime);
            updateTimeDisplay(currentTime, currentTrackDuration);
          }
        }, () => {
          stopPlayback();
        });
      }
    }

    if (syncAnimationFrame) {
      cancelAnimationFrame(syncAnimationFrame);
    }

    const syncLoop = () => {
      const isAnyPlaying = audioStemPlayer.isPlaying || synth.isPlaying || (playbackMode !== 'synth' && !nativeAudio.paused);
      if (!isAnyPlaying) return;

      const currentTime = (playbackMode !== 'synth' && !nativeAudio.paused)
        ? nativeAudio.currentTime
        : (audioStemPlayer.isPlaying ? audioStemPlayer.getCurrentTime() : synth.getCurrentTime());

      pianoRoll.setPlayhead(currentTime);
      updateTimeDisplay(currentTime, currentTrackDuration);
      updatePlaybackProgressBar(currentTime, currentTrackDuration);

      // Sync active chord badge in progression strip
      if (chordProgressionTrack && chordProgressionTrack.children.length > 0) {
        for (const badge of chordProgressionTrack.children) {
          const start = parseFloat(badge.dataset.startTime || '0');
          const end = parseFloat(badge.dataset.endTime || '0');
          if (currentTime >= start && currentTime < end) {
            if (!badge.classList.contains('active')) {
              badge.classList.add('active');
              scrollActiveChordIntoView(badge);
            }
          } else {
            badge.classList.remove('active');
          }
        }
      }

      // Sync sheet music score cursor
      if (sheetViewer && sheetViewer.isLoaded) {
        sheetViewer.syncCursor(currentTime, currentTrackDuration, { bpm: currentBpm });
      }

      if (currentTrackDuration > 0 && currentTime >= currentTrackDuration) {
        stopPlayback();
        return;
      }
      syncAnimationFrame = requestAnimationFrame(syncLoop);
    };
    syncAnimationFrame = requestAnimationFrame(syncLoop);

    btnPlay.classList.add('primary');
    btnPlay.querySelector('i').className = 'fa-solid fa-pause';
    playBtnText.textContent = t('pause');
  }

  function updatePlaybackProgressBar(timeSec, totalDuration) {
    if (!playbackScrubberFill) return;
    const dur = totalDuration > 0 ? totalDuration : (currentTrackDuration || 1);
    const pct = Math.max(0, Math.min(100, (timeSec / dur) * 100));
    playbackScrubberFill.style.width = `${pct}%`;
    if (playbackScrubberHandle) {
      playbackScrubberHandle.style.left = `${pct}%`;
    }
  }

  function pausePlayback() {
    audioStemPlayer.pause();
    synth.pause();
    try { nativeAudio.pause(); } catch (_) {}
    if (syncAnimationFrame) {
      cancelAnimationFrame(syncAnimationFrame);
      syncAnimationFrame = null;
    }
    btnPlay.classList.remove('primary');
    btnPlay.querySelector('i').className = 'fa-solid fa-play';
    playBtnText.textContent = t('play');
  }

  function stopPlayback() {
    audioStemPlayer.stop();
    synth.stop();
    try {
      nativeAudio.pause();
      nativeAudio.currentTime = 0;
    } catch (_) {}
    if (syncAnimationFrame) {
      cancelAnimationFrame(syncAnimationFrame);
      syncAnimationFrame = null;
    }
    btnPlay.classList.remove('primary');
    btnPlay.querySelector('i').className = 'fa-solid fa-play';
    playBtnText.textContent = t('play');
    updatePlaybackProgressBar(0, currentTrackDuration);
    if (sheetViewer && sheetViewer.isLoaded) {
      sheetViewer.syncCursor(0, currentTrackDuration, { bpm: currentBpm });
    }
  }

  function seekPlayback(timeSec) {
    const totalDur = currentTrackDuration || audioStemPlayer.duration || 10;
    timeSec = Math.max(0, Math.min(totalDur, timeSec));
    pianoRoll.setPlayhead(timeSec);
    try { nativeAudio.currentTime = timeSec; } catch (_) {}
    updateTimeDisplay(timeSec, totalDur);
    updatePlaybackProgressBar(timeSec, totalDur);

    // Sync active chord badge in progression strip
    if (chordProgressionTrack && chordProgressionTrack.children.length > 0) {
      for (const badge of chordProgressionTrack.children) {
        const start = parseFloat(badge.dataset.startTime || '0');
        const end = parseFloat(badge.dataset.endTime || '0');
        if (timeSec >= start && timeSec < end) {
          badge.classList.add('active');
          scrollActiveChordIntoView(badge);
        } else {
          badge.classList.remove('active');
        }
      }
    }

    // Sync sheet music score cursor
    if (sheetViewer && sheetViewer.isLoaded) {
      sheetViewer.syncCursor(timeSec, totalDur, { bpm: currentBpm });
    }

    const isAnyPlaying = audioStemPlayer.isPlaying || synth.isPlaying || (playbackMode !== 'synth' && !nativeAudio.paused);
    if (isAnyPlaying) {
      audioStemPlayer.stop();
      synth.stop();
      if (playbackMode !== 'synth' && nativeAudio.src) {
        nativeAudio.currentTime = timeSec;
        nativeAudio.play().catch(() => {});
      }
      if (playbackMode !== 'audio') {
        const useStems = shouldPlayStudioStems(Boolean(activeStemUrls), isScorePristine, audioStemPlayer.isLoaded());
        if (useStems) {
          const missingTrackNotes = currentNotes.filter((n) => {
            const trk = n.track || 'keys';
            return !audioStemPlayer.isStemLoaded(trk);
          });
          if (missingTrackNotes.length > 0) {
            synth.playNotes(missingTrackNotes, timeSec, null, null);
          }

          audioStemPlayer.play(timeSec, (pos) => {
            if (playbackMode === 'synth') {
              pianoRoll.setPlayhead(pos);
              updateTimeDisplay(pos, totalDur);
              updatePlaybackProgressBar(pos, totalDur);
            }
          }, () => {
            synth.stop();
            stopPlayback();
          });
        } else {
          synth.playNotes(currentNotes, timeSec, (pos) => {
            if (playbackMode === 'synth') {
              pianoRoll.setPlayhead(pos);
              updateTimeDisplay(pos, totalDur);
              updatePlaybackProgressBar(pos, totalDur);
            }
          }, () => stopPlayback());
        }
      }
    } else {
      audioStemPlayer.seek(timeSec);
      synth.pauseOffset = timeSec;
    }
  }

  btnPlay.addEventListener('click', () => {
    if (audioStemPlayer.isPlaying || synth.isPlaying || (playbackMode !== 'synth' && !nativeAudio.paused)) {
      pausePlayback();
    } else {
      startPlayback();
    }
  });

  if (btnStop) {
    btnStop.addEventListener('click', () => {
      stopPlayback();
      pianoRoll.setPlayhead(0);
      try { nativeAudio.currentTime = 0; } catch (_) {}
      updateTimeDisplay(0, currentTrackDuration);
      updatePlaybackProgressBar(0, currentTrackDuration);
      if (sheetViewer && sheetViewer.isLoaded) {
        sheetViewer.syncCursor(0, currentTrackDuration, { bpm: currentBpm });
      }
    });
  }

  btnRewind.addEventListener('click', () => {
    stopPlayback();
    pianoRoll.setPlayhead(0);
    try { nativeAudio.currentTime = 0; } catch (_) {}
    updateTimeDisplay(0, currentTrackDuration);
    updatePlaybackProgressBar(0, currentTrackDuration);
    if (sheetViewer && sheetViewer.isLoaded) {
      sheetViewer.syncCursor(0, currentTrackDuration, { bpm: currentBpm });
    }
  });

  pianoRoll.onSeekCallback = (timeSec) => seekPlayback(timeSec);

  if (playbackScrubberTrack) {
    const handleScrub = (e) => {
      const rect = playbackScrubberTrack.getBoundingClientRect();
      const clientX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const totalDur = currentTrackDuration || audioStemPlayer.duration || 10;
      seekPlayback(ratio * totalDur);
    };

    playbackScrubberTrack.addEventListener('click', handleScrub);

    let isDraggingScrubber = false;
    playbackScrubberTrack.addEventListener('mousedown', (e) => {
      isDraggingScrubber = true;
      handleScrub(e);
    });
    window.addEventListener('mousemove', (e) => {
      if (isDraggingScrubber) handleScrub(e);
    });
    window.addEventListener('mouseup', () => {
      isDraggingScrubber = false;
    });

    playbackScrubberTrack.addEventListener('touchstart', (e) => {
      isDraggingScrubber = true;
      handleScrub(e);
    }, { passive: true });
    window.addEventListener('touchmove', (e) => {
      if (isDraggingScrubber) handleScrub(e);
    }, { passive: true });
    window.addEventListener('touchend', () => {
      isDraggingScrubber = false;
    });
  }

  volumeSlider.addEventListener('input', () => {
    applyPlaybackModeVolumes();
  });

  // BPM & TAP tempo calculator
  let tapHistory = [];
  function setAppBpm(newBpm, updateInput = true) {
    const val = Math.max(30, Math.min(300, parseInt(newBpm, 10) || 120));
    if (transportBpm && updateInput) transportBpm.value = val;
    pianoRoll.setBpm(val);
    metronome.setBpm(val);
  }

  if (btnTransportTap) {
    btnTransportTap.addEventListener('click', () => {
      const now = performance.now();
      tapHistory.push(now);
      if (tapHistory.length > 5) tapHistory.shift();

      if (tapHistory.length >= 2) {
        const intervals = [];
        for (let i = 1; i < tapHistory.length; i++) {
          const diff = tapHistory[i] - tapHistory[i - 1];
          if (diff > 2500) {
            tapHistory = [now];
            return;
          }
          intervals.push(diff);
        }
        if (intervals.length > 0) {
          const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
          const calculated = Math.max(40, Math.min(300, Math.round(60000 / avg)));
          setAppBpm(calculated, true);
          showToast(`Tempo: ${calculated} BPM`, 'fa-bolt');
        }
      }
    });
  }

  if (transportBpm) {
    transportBpm.addEventListener('input', () => {
      const num = parseInt(transportBpm.value, 10);
      if (!isNaN(num) && num >= 30 && num <= 300) {
        setAppBpm(num, false);
      }
    });
    const onCommit = () => {
      const num = Math.max(30, Math.min(300, parseInt(transportBpm.value, 10) || 120));
      transportBpm.value = num;
      setAppBpm(num, true);
    };
    transportBpm.addEventListener('change', onCommit);
    transportBpm.addEventListener('blur', onCommit);
  }

  // Metronome toggle
  if (btnMetronome) {
    btnMetronome.addEventListener('click', () => {
      const active = metronome.toggle();
      btnMetronome.classList.toggle('active', active);
      const msg = active ? t('metronome_on') : t('metronome_off');
      showToast(msg, 'fa-stopwatch');
    });
  }

  // Meter selector
  const applyMeter = (meter) => {
    pianoRoll.setTimeSignature(meter);
    metronome.setTimeSignature(meter);
    if (transportMeterSelect) transportMeterSelect.value = meter;
    showToast(`${t('lbl_meter')}: ${meter}`, 'fa-check');
  };

  if (transportMeterSelect) {
    transportMeterSelect.addEventListener('change', () => applyMeter(transportMeterSelect.value));
  }
  if (btnApplyMeter && transportMeterSelect) {
    btnApplyMeter.addEventListener('click', () => applyMeter(transportMeterSelect.value));
  }

  // Synth Preset Selector & Audio Mode Pills
  if (synthSelect) {
    synthSelect.addEventListener('change', () => {
      synth.setPreset(synthSelect.value);
      currentPreferredInstrument = synthSelect.value;
      const label = synthSelect.options[synthSelect.selectedIndex]?.text || synthSelect.value;
      showToast(label, 'fa-sliders');
    });
  }

  modePills.forEach((pill) => {
    pill.addEventListener('click', () => {
      modePills.forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      playbackMode = pill.dataset.mode || 'synth';
      applyPlaybackModeVolumes();
      showToast(pill.textContent.trim(), 'fa-headphones');
    });
  });

  // Quantize, Undo, Delete, Transpose
  if (btnApplyQuantize && quantizeSelect) {
    btnApplyQuantize.addEventListener('click', () => {
      const val = quantizeSelect.value;
      if (val === 'none') {
        showToast(t('grid_none'), 'fa-circle-info');
        return;
      }
      const result = pianoRoll.quantize(val);
      if (result && result.success) {
        currentNotes = pianoRoll.notes;
        invalidateScore();
        updateChordProgression(currentNotes, { bpm: currentBpm, duration: currentTrackDuration });
        const msg = result.snappedCount > 0
          ? `${result.snappedCount} / ${result.totalCount} -> 1/${result.division}`
          : `1/${result.division}`;
        showToast(`${t('btn_quantize')}: ${msg}`, 'fa-wand-magic-sparkles');
        if (btnUndoNotes) btnUndoNotes.disabled = !pianoRoll.canUndo();
      }
    });
  }

  if (btnUndoNotes) {
    btnUndoNotes.addEventListener('click', () => {
      if (pianoRoll.undo()) {
        currentNotes = pianoRoll.notes;
        invalidateScore();
        updateChordProgression(currentNotes, { bpm: currentBpm, duration: currentTrackDuration });
        showToast(t('tool_undo'), 'fa-rotate-left');
        btnUndoNotes.disabled = !pianoRoll.canUndo();
      }
    });
  }

  if (btnDeleteNote) {
    btnDeleteNote.addEventListener('click', () => {
      const deleted = pianoRoll.deleteSelectedNote();
      if (deleted) {
        currentNotes = pianoRoll.notes;
        invalidateScore();
        updateChordProgression(currentNotes, { bpm: currentBpm, duration: currentTrackDuration });
        showToast(t('btn_delete'), 'fa-trash-can');
        btnDeleteNote.disabled = true;
        if (btnDeleteLabel) btnDeleteLabel.textContent = t('btn_delete');
        if (btnUndoNotes) btnUndoNotes.disabled = !pianoRoll.canUndo();
      }
    });
  }

  pianoRoll.onNoteSelectCallback = (note) => {
    if (btnDeleteNote) {
      btnDeleteNote.disabled = !note;
      if (btnDeleteLabel) {
        btnDeleteLabel.textContent = note ? `${t('btn_delete')} (${getNoteName(note.pitch)})` : t('btn_delete');
      }
    }
  };

  pianoRoll.onNotesChangeCallback = (notes) => {
    currentNotes = notes;
    invalidateScore();
    if (statNotesCount) statNotesCount.textContent = notes.length;
    if (btnUndoNotes) btnUndoNotes.disabled = !pianoRoll.canUndo();
    updateMixerBadges(notes);
    updateChordProgression(notes, { bpm: currentBpm, duration: currentTrackDuration });
  };

  const transposeActions = [
    { btn: btnOctaveDown, semi: -12, label: '-12' },
    { btn: btnOctaveUp, semi: 12, label: '+12' },
    { btn: btnTransposeDown, semi: -1, label: '-1' },
    { btn: btnTransposeUp, semi: 1, label: '+1' },
  ];
  transposeActions.forEach(({ btn, semi, label }) => {
    if (btn) {
      btn.addEventListener('click', () => {
        if (!currentNotes.length) return;
        pianoRoll.transpose(semi);
        currentNotes = pianoRoll.notes;
        invalidateScore();
        updateChordProgression(currentNotes, { bpm: currentBpm, duration: currentTrackDuration });
        showToast(`${semi > 0 ? '+' : ''}${semi} (${label})`, semi > 0 ? 'fa-chevron-up' : 'fa-chevron-down');
        if (btnUndoNotes) btnUndoNotes.disabled = !pianoRoll.canUndo();
      });
    }
  });

  // Zoom & Clear
  btnZoomIn.addEventListener('click', () => pianoRoll.zoom(1));
  btnZoomOut.addEventListener('click', () => pianoRoll.zoom(-1));
  if (btnZoomVIn) {
    btnZoomVIn.addEventListener('click', () => pianoRoll.zoomVertical(1));
  }
  if (btnZoomVOut) {
    btnZoomVOut.addEventListener('click', () => pianoRoll.zoomVertical(-1));
  }

  if (btnClearCanvas) {
    btnClearCanvas.addEventListener('click', () => {
      if (!currentNotes.length) return;
      if (window.confirm(t('tip_clear_canvas') + '?')) {
        stopPlayback();
        pianoRoll.clear();
        currentNotes = [];
        invalidateScore();
        updateChordProgression([], { bpm: currentBpm, duration: 0 });
        if (statNotesCount) statNotesCount.textContent = '0';
        showToast(t('tip_clear_canvas'), 'fa-rotate-right');
        if (btnUndoNotes) btnUndoNotes.disabled = !pianoRoll.canUndo();
      }
    });
  }

  // Live Keys Timbre Selector in Mixer Strip
  if (keysInstrumentSelect) {
    keysInstrumentSelect.addEventListener('change', (e) => {
      currentPreferredInstrument = e.target.value;
      if (synthSelect) {
        synth.setPreset(currentPreferredInstrument);
      }
      if (activeStemUrls && isScorePristine) {
        invalidateScore();
      }
      const selectedOption = keysInstrumentSelect.options[keysInstrumentSelect.selectedIndex];
      const instName = selectedOption ? selectedOption.textContent : e.target.value;
      showToast(`${t('badge_custom_edits')} (${instName})`, 'fa-sliders');
    });
  }

  // Reset to Pristine Studio Stems
  if (btnResetStems) {
    btnResetStems.addEventListener('click', () => {
      if (!originalTranscribedNotes.length) return;
      currentNotes = originalTranscribedNotes.map((n) => ({ ...n }));
      const tracksObj = {
        keys: currentNotes.filter((n) => n.track === 'keys'),
        vocals: currentNotes.filter((n) => n.track === 'vocals'),
        drums: currentNotes.filter((n) => n.track === 'drums'),
      };
      pianoRoll.setNotes(
        currentNotes,
        currentTrackDuration,
        pianoRoll.minPitch,
        pianoRoll.maxPitch,
        tracksObj
      );
      isScorePristine = true;
      updatePlaybackBadge();
      updateChordProgression(currentNotes, { bpm: currentBpm, duration: currentTrackDuration });
      showToast(t('badge_studio_stems'), 'fa-compact-disc');

      if (synth.isPlaying) {
        const curTime = synth.getCurrentTime();
        synth.stop();
        if (shouldPlayStudioStems(Boolean(activeStemUrls), isScorePristine, audioStemPlayer.isLoaded()) && playbackMode !== 'audio') {
          const missingTrackNotes = currentNotes.filter((n) => {
            const trk = n.track || 'keys';
            return !audioStemPlayer.isStemLoaded(trk);
          });
          if (missingTrackNotes.length > 0) {
            synth.playNotes(missingTrackNotes, curTime, null, null);
          }

          audioStemPlayer.play(curTime, (pos) => {
            if (playbackMode === 'synth') {
              pianoRoll.setPlayhead(pos);
              updateTimeDisplay(pos, currentTrackDuration);
            }
          }, () => {
            synth.stop();
            stopPlayback();
          });
        }
      }
    });
  }

  // Spacebar hotkey
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.code === 'Space' && resultsCard.classList.contains('active')) {
      e.preventDefault();
      if (audioStemPlayer.isPlaying || synth.isPlaying || (playbackMode !== 'synth' && !nativeAudio.paused)) {
        pausePlayback();
      } else {
        startPlayback();
      }
    }
  });

  function updateTimeDisplay(current, total) {
    const format = (t) => {
      const m = Math.floor(t / 60).toString().padStart(2, '0');
      const s = Math.floor(t % 60).toString().padStart(2, '0');
      const ms = Math.floor((t % 1) * 100).toString().padStart(2, '0');
      return `${m}:${s}.${ms}`;
    };
    timeDisplay.textContent = `${format(current)} / ${format(total)}`;
  }

  // 7. Transcribe Another Track / Reset
  btnReset.addEventListener('click', () => {
    stopPlayback();
    audioStemPlayer.stop();
    activeStemUrls = null;
    isScorePristine = true;
    originalTranscribedNotes = [];
    updatePlaybackBadge();
    resetMixerState();
    analysisUI.disableSession();
    if (trackMixerStrip) trackMixerStrip.style.display = 'none';
    if (downloadZipBtn) downloadZipBtn.style.display = 'none';
    if (downloadPdfBtn) downloadPdfBtn.style.display = 'none';
    if (downloadMusicxmlBtn) downloadMusicxmlBtn.style.display = 'none';
    switchView('pianoroll');
    if (chordProgressionStrip) chordProgressionStrip.style.display = 'none';
    if (chordProgressionTrack) chordProgressionTrack.innerHTML = '';
    if (crossfaderContainer) crossfaderContainer.style.display = 'none';
    if (crossfaderSlider) crossfaderSlider.value = 1;
    if (sheetViewer) sheetViewer.clear();
    activeMusicxmlUrl = null;
    pianoRoll.setNotes([], 10);
    resultsCard.classList.remove('active');
    const mainEl = document.querySelector('.app-main');
    if (mainEl) mainEl.classList.remove('daw-wide-mode');
    uploadCard.style.display = 'block';
    resetSelectedFile();
  });

  // 8. Demo/Preview Mode support for manual inspection & visual regression testing
  function launchDemoArrangement() {
    const demoNotes = [
      { pitch: 36, start: 0.0, end: 0.5, duration: 0.5, track: 'drums', velocity: 100 },
      { pitch: 38, start: 1.0, end: 1.5, duration: 0.5, track: 'drums', velocity: 95 },
      { pitch: 42, start: 0.5, end: 0.75, duration: 0.25, track: 'drums', velocity: 90 },
      { pitch: 42, start: 1.5, end: 1.75, duration: 0.25, track: 'drums', velocity: 90 },
      { pitch: 60, start: 0.0, end: 2.0, duration: 2.0, track: 'keys', velocity: 80 },
      { pitch: 64, start: 0.0, end: 2.0, duration: 2.0, track: 'keys', velocity: 75 },
      { pitch: 67, start: 0.0, end: 2.0, duration: 2.0, track: 'keys', velocity: 85 },
      { pitch: 62, start: 2.0, end: 4.0, duration: 2.0, track: 'keys', velocity: 80 },
      { pitch: 65, start: 2.0, end: 4.0, duration: 2.0, track: 'keys', velocity: 75 },
      { pitch: 69, start: 2.0, end: 4.0, duration: 2.0, track: 'keys', velocity: 85 },
      { pitch: 72, start: 0.5, end: 1.5, duration: 1.0, track: 'vocals', velocity: 92 },
      { pitch: 74, start: 1.5, end: 2.5, duration: 1.0, track: 'vocals', velocity: 96 },
      { pitch: 76, start: 2.5, end: 3.5, duration: 1.0, track: 'vocals', velocity: 94 },
    ];
    const demoTracks = {
      drums: demoNotes.filter((n) => n.track === 'drums'),
      keys: demoNotes.filter((n) => n.track === 'keys'),
      vocals: demoNotes.filter((n) => n.track === 'vocals'),
    };
    displayResults(
      {
        model: 'MultiTrack',
        downloadMidiUrl: '#',
        downloadZipUrl: '#',
        trackMode: 'multitrack',
      },
      {
        notes: demoNotes,
        duration: 4.0,
        totalNotes: demoNotes.length,
        minPitch: 36,
        maxPitch: 76,
        tracks: demoTracks,
      },
      null
    );
  }

  const navDemoBtn = document.getElementById('navDemoBtn');
  if (navDemoBtn) {
    navDemoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      launchDemoArrangement();
    });
  }

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('demo') === '1' || window.location.hash === '#demo') {
    launchDemoArrangement();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}

