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
  parseMidi
} from './api-client.js';

import { PianoRoll, getNoteName } from './pianoroll.js';
import { StudioSynth } from './synth.js';
import { initI18n, initTheme, t } from './i18n.js';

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

  const modelPillBtns = document.querySelectorAll('.model-pill-btn');

  // Progress Elements
  const elapsedTimeEl = document.getElementById('elapsedTime');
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
  const btnReset = document.getElementById('btnReset');

  const btnPlay = document.getElementById('btnPlay');
  const playBtnText = document.getElementById('playBtnText');
  const btnRewind = document.getElementById('btnRewind');
  const timeDisplay = document.getElementById('timeDisplay');
  const volumeSlider = document.getElementById('volumeSlider');
  const btnZoomIn = document.getElementById('btnZoomIn');
  const btnZoomOut = document.getElementById('btnZoomOut');

  const statNotesCount = document.getElementById('statNotesCount');
  const statPitchRange = document.getElementById('statPitchRange');
  const statDuration = document.getElementById('statDuration');

  // Engines
  const synth = new StudioSynth();
  const pianoRoll = new PianoRoll(canvas, { synth });

  // Initialize Theme and Internationalization
  initTheme(pianoRoll);
  initI18n();

  // State
  let currentFile = null;
  let currentModel = 'Piano';
  let currentNotes = [];
  let currentTrackDuration = 0;
  let timerInterval = null;
  let timerStartSeconds = 0;

  // 1. Model Selector Setup
  modelPillBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      modelPillBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentModel = btn.dataset.model || 'Piano';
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

  // 3. Transcription Job Orchestration
  btnTranscribe.addEventListener('click', async () => {
    if (!currentFile) return;

    // Switch views to progress
    uploadCard.style.display = 'none';
    resultsCard.classList.remove('active');
    progressCard.classList.add('active');

    // Reset progress UI
    resetStages();
    startTimer();

    try {
      // Stage 1: Uploading Audio directly to R2
      setStageActive(0);
      updateProgressBar(5);

      const turnstileToken = (typeof window !== 'undefined' && window.turnstile?.getResponse?.()) || 'dummy-dev-token';
      const jobResponse = await createJob({
        filename: currentFile.name,
        sizeBytes: currentFile.size,
        durationSec: Math.round(currentFile._duration || 60),
        model: currentModel,
        turnstileToken
      });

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
      const jobResult = await pollJobStatus(jobId, (update) => {
        if (update.status === 'running') {
          setStageCompleted(1);
          setStageActive(2);
          updateProgressBar(55);

          // If worker provides custom stage text or status
          if (update.stageMessage && update.stageMessage.toLowerCase().includes('inferring')) {
            setStageCompleted(2);
            setStageActive(3);
            updateProgressBar(75);
          }
        }
      });

      if (jobResult.status === 'failed') {
        throw new Error(jobResult.error || 'Cloud transcription failed.');
      }

      // Stage 5: Finalizing MIDI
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
  function resetStages() {
    stages.forEach((st) => {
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
  function displayResults(jobResult, parsedMidi, midiBuffer) {
    progressCard.classList.remove('active');
    resultsCard.classList.add('active');

    currentNotes = parsedMidi.notes;
    currentTrackDuration = parsedMidi.duration;

    // Populate track info
    resultTrackTitle.textContent = currentFile ? currentFile.name : t('resultTitle');
    resultTrackMeta.textContent = t('resultMeta', { model: currentModel, notes: parsedMidi.totalNotes });

    // Download button link with Blob URL to prevent cross-origin download issues
    if (midiBuffer) {
      const midiBlob = new Blob([midiBuffer], { type: 'audio/midi' });
      downloadMidiBtn.href = URL.createObjectURL(midiBlob);
    } else {
      downloadMidiBtn.href = jobResult.downloadMidiUrl || '#';
    }
    const baseName = currentFile ? currentFile.name.replace(/\.[^/.]+$/, '') : 'piano_transcription';
    downloadMidiBtn.download = `${baseName}_omnizart.mid`;

    // Statistics
    statNotesCount.textContent = parsedMidi.totalNotes;
    statPitchRange.textContent = `${getNoteName(parsedMidi.minPitch)} – ${getNoteName(parsedMidi.maxPitch)}`;
    statDuration.textContent = `${parsedMidi.duration.toFixed(1)}s`;

    // Load notes into canvas piano roll
    pianoRoll.setNotes(
      parsedMidi.notes,
      parsedMidi.duration,
      parsedMidi.minPitch,
      parsedMidi.maxPitch
    );

    updateTimeDisplay(0, currentTrackDuration);
    stopPlayback();
  }

  // 6. Audio Synthesis & Transport Controls
  btnPlay.addEventListener('click', () => {
    if (synth.isPlaying) {
      pausePlayback();
    } else {
      startPlayback();
    }
  });

  btnRewind.addEventListener('click', () => {
    stopPlayback();
    pianoRoll.setPlayhead(0);
    updateTimeDisplay(0, currentTrackDuration);
  });

  pianoRoll.onSeekCallback = (timeSec) => {
    updateTimeDisplay(timeSec, currentTrackDuration);
    if (synth.isPlaying) {
      synth.stop();
      synth.playNotes(currentNotes, timeSec, (pos) => {
        pianoRoll.setPlayhead(pos);
        updateTimeDisplay(pos, currentTrackDuration);
      }, () => stopPlayback());
    }
  };

  volumeSlider.addEventListener('input', (e) => {
    synth.setVolume(parseFloat(e.target.value));
  });

  btnZoomIn.addEventListener('click', () => pianoRoll.zoom(1));
  btnZoomOut.addEventListener('click', () => pianoRoll.zoom(-1));

  // Spacebar hotkey
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.code === 'Space' && resultsCard.classList.contains('active')) {
      e.preventDefault();
      if (synth.isPlaying) {
        pausePlayback();
      } else {
        startPlayback();
      }
    }
  });

  function startPlayback() {
    if (!currentNotes.length) return;
    let startPos = pianoRoll.playheadTime || 0;
    if (startPos >= currentTrackDuration - 0.1) {
      pianoRoll.setPlayhead(0);
      startPos = 0;
      updateTimeDisplay(0, currentTrackDuration);
    }

    synth.playNotes(currentNotes, startPos, (currentTime) => {
      pianoRoll.setPlayhead(currentTime);
      updateTimeDisplay(currentTime, currentTrackDuration);
    }, () => {
      stopPlayback();
    });

    btnPlay.classList.add('primary');
    btnPlay.querySelector('i').className = 'fa-solid fa-pause';
    playBtnText.textContent = t('pause');
  }

  function pausePlayback() {
    synth.pause();
    btnPlay.querySelector('i').className = 'fa-solid fa-play';
    playBtnText.textContent = t('play');
  }

  function stopPlayback() {
    synth.stop();
    btnPlay.querySelector('i').className = 'fa-solid fa-play';
    playBtnText.textContent = t('play');
  }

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
    pianoRoll.setNotes([], 10);
    resultsCard.classList.remove('active');
    uploadCard.style.display = 'block';
    resetSelectedFile();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}

