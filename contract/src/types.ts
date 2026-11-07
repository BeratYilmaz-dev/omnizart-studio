/**
 * Shared Contract Layer: Omnizart Transcription Service
 * Defines shared TypeScript interfaces and constants for jobs, upload responses,
 * worker callbacks, and validation limits across API, worker, and frontend.
 */

export const MAX_AUDIO_DURATION_SEC = 360; // 6 minutes maximum
export const MAX_FILE_SIZE_BYTES = 36700160; // 35 MB (35 * 1024 * 1024 bytes)

export const ALLOWED_MODELS = [
  'Piano',
  'PianoV2',
  'Drum',
  'Vocal',
  'MultiTrack'
] as const;
export type TranscriptionModel = typeof ALLOWED_MODELS[number];

export const ALLOWED_JOB_STATUSES = [
  'created',
  'uploaded',
  'queued',
  'running',
  'done',
  'failed',
  'expired'
] as const;
export type JobStatus = typeof ALLOWED_JOB_STATUSES[number];

export const ALLOWED_INSTRUMENTS = [
  'piano',
  'guitar',
  'violin',
  'electric_piano',
  'sax'
] as const;
export type PreferredInstrument = typeof ALLOWED_INSTRUMENTS[number];

export interface StemAudioUrls {
  drums?: string;
  vocals?: string;
  keys?: string;
  [stem: string]: string | undefined;
}

export const ALLOWED_CALLBACK_STATUSES = ['running', 'done', 'failed'] as const;
export type CallbackStatus = typeof ALLOWED_CALLBACK_STATUSES[number];

export interface MidiStats {
  totalNotes: number;
  minPitch?: number;
  maxPitch?: number;
  durationSec?: number;
}

export interface MultiTrackStats {
  drums?: MidiStats;
  vocals?: MidiStats;
  keys?: MidiStats;
  [track: string]: MidiStats | undefined;
}

export interface JobRecord {
  id: string;
  status: JobStatus;
  model: TranscriptionModel;
  audioFilename: string;
  durationSec: number;
  sizeBytes: number;
  trackMode?: 'single' | 'multitrack';
  hasAudioStems?: boolean;
  preferredInstrument?: string;
  downloadZipUrl?: string | null;
  downloadPdfUrl?: string | null;
  downloadMusicxmlUrl?: string | null;
  multiTrackStats?: MultiTrackStats | null;
  stageMessage?: string;
  progressPercent?: number;
  error?: string;
  midiStats?: MidiStats;
  createdAt: number;
  updatedAt: number;
}

export interface CreateJobRequest {
  filename: string;
  sizeBytes: number;
  durationSec: number;
  model: TranscriptionModel;
  turnstileToken: string;
  preferredInstrument?: string;
}

export interface CreateJobResponse {
  jobId: string;
  uploadUrl: string;
  maxSizeBytes: number;
  maxDurationSec: number;
}

export interface JobStatusResponse {
  jobId: string;
  status: JobStatus;
  stageMessage: string;
  progressPercent?: number;
  trackMode?: 'single' | 'multitrack';
  hasAudioStems?: boolean;
  preferredInstrument?: string;
  downloadMidiUrl?: string;
  downloadZipUrl?: string | null;
  downloadPdfUrl?: string | null;
  downloadMusicxmlUrl?: string | null;
  stemAudioUrls?: StemAudioUrls;
  midiStats?: MidiStats;
  multiTrackStats?: MultiTrackStats | null;
  error?: string;
  queuePosition?: number;
  estimatedWaitSec?: number;
}

export interface CallbackPayload {
  status: 'running' | 'done' | 'failed';
  error?: string;
  midiStats?: MidiStats;
  downloadZipUrl?: string;
  downloadPdfUrl?: string;
  downloadMusicxmlUrl?: string;
  hasAudioStems?: boolean;
  multiTrackStats?: MultiTrackStats;
  trackMode?: 'single' | 'multitrack';
  stageMessage?: string;
  progressPercent?: number;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface AnalysisNoteItem {
  pitch: number;
  start: number;
  end: number;
  duration: number;
  velocity?: number;
  track?: 'keys' | 'drums' | 'vocals' | string;
}

export interface AnalysisChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AnalysisRequest {
  notes: AnalysisNoteItem[];
  duration?: number;
  question?: string;
  history?: AnalysisChatMessage[];
  language?: 'en' | 'tr';
  title?: string;
}

export interface AnalysisResponse {
  success: boolean;
  text?: string;
  error?: string;
  provider?: 'groq' | 'workers-ai' | 'mock';
  model?: string;
}

