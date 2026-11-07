import type {
  JobRecord,
  JobStatus,
  TranscriptionModel,
  MidiStats,
  MultiTrackStats,
} from '@omnizart/contract/types';

export type { JobRecord, JobStatus, TranscriptionModel, MidiStats, MultiTrackStats };

export interface IJobRepository {
  create(job: JobRecord): Promise<void>;
  findById(id: string): Promise<JobRecord | null>;
  updateStatus(
    id: string,
    status: JobStatus,
    updates?: {
      error?: string;
      midiStats?: MidiStats;
      multiTrackStats?: MultiTrackStats;
      trackMode?: 'single' | 'multitrack';
      hasAudioStems?: boolean;
      preferredInstrument?: string;
      durationSec?: number;
      downloadZipUrl?: string | null;
      stageMessage?: string;
      progressPercent?: number;
    }
  ): Promise<void>;
  countActiveJobs(): Promise<number>;
  countRunningJobs(): Promise<number>;
  countQueuedJobs(): Promise<number>;
  getQueuePosition(id: string): Promise<number>;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = unknown>(colName?: string): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[]; success: boolean; meta?: unknown }>;
  run<T = unknown>(): Promise<{ success: boolean; meta?: unknown }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

interface RawJobRow {
  id: string;
  status: string;
  model: string;
  audio_filename: string;
  duration_sec: number;
  size_bytes: number;
  track_mode?: string | null;
  has_audio_stems?: number | null;
  preferred_instrument?: string | null;
  error_message: string | null;
  midi_stats_json: string | null;
  multi_track_stats_json?: string | null;
  job_metadata?: string | null;
  created_at: number;
  updated_at: number;
}

export class D1JobRepository implements IJobRepository {
  private db: D1DatabaseLike;

  constructor(db: D1DatabaseLike) {
    this.db = db;
  }

  async create(job: JobRecord): Promise<void> {
    const trackMode = job.trackMode ?? (job.model === 'MultiTrack' ? 'multitrack' : 'single');
    const hasAudioStems = job.hasAudioStems ? 1 : 0;
    const preferredInstrument = job.preferredInstrument || 'piano';
    const sql = `
      INSERT INTO jobs (
        id,
        status,
        model,
        audio_filename,
        duration_sec,
        size_bytes,
        track_mode,
        has_audio_stems,
        preferred_instrument,
        error_message,
        midi_stats_json,
        multi_track_stats_json,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    await this.db
      .prepare(sql)
      .bind(
        job.id,
        job.status,
        job.model,
        job.audioFilename,
        job.durationSec,
        job.sizeBytes,
        trackMode,
        hasAudioStems,
        preferredInstrument,
        job.error ?? null,
        job.midiStats ? JSON.stringify(job.midiStats) : null,
        job.multiTrackStats ? JSON.stringify(job.multiTrackStats) : null,
        job.createdAt,
        job.updatedAt
      )
      .run();
  }

  async findById(id: string): Promise<JobRecord | null> {
    const sql = `
      SELECT
        id,
        status,
        model,
        audio_filename,
        duration_sec,
        size_bytes,
        track_mode,
        has_audio_stems,
        preferred_instrument,
        error_message,
        midi_stats_json,
        multi_track_stats_json,
        created_at,
        updated_at
      FROM jobs
      WHERE id = ?
    `;

    const row = await this.db.prepare(sql).bind(id).first<RawJobRow>();
    if (!row) {
      return null;
    }

    let parsedMidiStats: MidiStats | undefined;
    if (row.midi_stats_json) {
      try {
        parsedMidiStats = JSON.parse(row.midi_stats_json) as MidiStats;
      } catch {
        parsedMidiStats = undefined;
      }
    }

    let parsedMultiTrackStats: MultiTrackStats | undefined;
    let liveStageMessage: string | undefined;
    let liveProgressPercent: number | undefined;

    if (row.multi_track_stats_json) {
      try {
        const parsed = JSON.parse(row.multi_track_stats_json);
        if (typeof parsed.stageMessage === 'string') {
          liveStageMessage = parsed.stageMessage;
        }
        if (typeof parsed.progressPercent === 'number') {
          liveProgressPercent = parsed.progressPercent;
        }
        if (parsed.drums || parsed.vocals || parsed.keys) {
          parsedMultiTrackStats = parsed as MultiTrackStats;
        }
      } catch {
        parsedMultiTrackStats = undefined;
      }
    }

    const trackMode = (row.track_mode as 'single' | 'multitrack') ?? (row.model === 'MultiTrack' ? 'multitrack' : undefined);

    return {
      id: row.id,
      status: row.status as JobStatus,
      model: row.model as TranscriptionModel,
      audioFilename: row.audio_filename,
      durationSec: row.duration_sec,
      sizeBytes: row.size_bytes,
      trackMode,
      hasAudioStems: Boolean(row.has_audio_stems),
      preferredInstrument: row.preferred_instrument || undefined,
      error: row.error_message ?? undefined,
      midiStats: parsedMidiStats,
      multiTrackStats: parsedMultiTrackStats,
      stageMessage: liveStageMessage,
      progressPercent: liveProgressPercent,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  async updateStatus(
    id: string,
    status: JobStatus,
    updates?: {
      error?: string;
      midiStats?: MidiStats;
      multiTrackStats?: MultiTrackStats;
      trackMode?: 'single' | 'multitrack';
      hasAudioStems?: boolean;
      preferredInstrument?: string;
      durationSec?: number;
      downloadZipUrl?: string | null;
      stageMessage?: string;
      progressPercent?: number;
    }
  ): Promise<void> {
    const setClauses: string[] = ['status = ?', 'updated_at = ?'];
    const bindings: unknown[] = [status, Date.now()];

    if (updates?.error !== undefined) {
      setClauses.push('error_message = ?');
      bindings.push(updates.error);
    }

    if (updates?.midiStats !== undefined) {
      setClauses.push('midi_stats_json = ?');
      bindings.push(JSON.stringify(updates.midiStats));
    }

    if (updates?.multiTrackStats !== undefined) {
      setClauses.push('multi_track_stats_json = ?');
      const payload: Record<string, unknown> = {
        ...(typeof updates.multiTrackStats === 'object' ? updates.multiTrackStats : {}),
      };
      if (updates.stageMessage !== undefined) payload.stageMessage = updates.stageMessage;
      if (updates.progressPercent !== undefined) payload.progressPercent = updates.progressPercent;
      bindings.push(JSON.stringify(payload));
    } else if (updates?.stageMessage !== undefined || updates?.progressPercent !== undefined) {
      setClauses.push('multi_track_stats_json = ?');
      const payload: Record<string, unknown> = {};
      if (updates.stageMessage !== undefined) payload.stageMessage = updates.stageMessage;
      if (updates.progressPercent !== undefined) payload.progressPercent = updates.progressPercent;
      bindings.push(JSON.stringify(payload));
    }

    if (updates?.trackMode !== undefined) {
      setClauses.push('track_mode = ?');
      bindings.push(updates.trackMode);
    }

    if (updates?.hasAudioStems !== undefined) {
      setClauses.push('has_audio_stems = ?');
      bindings.push(updates.hasAudioStems ? 1 : 0);
    }

    if (updates?.preferredInstrument !== undefined) {
      setClauses.push('preferred_instrument = ?');
      bindings.push(updates.preferredInstrument);
    }

    if (updates?.durationSec !== undefined) {
      setClauses.push('duration_sec = ?');
      bindings.push(updates.durationSec);
    }

    bindings.push(id);
    const sql = `UPDATE jobs SET ${setClauses.join(', ')} WHERE id = ?`;
    await this.db.prepare(sql).bind(...bindings).run();
  }

  async countActiveJobs(): Promise<number> {
    const sql = `SELECT COUNT(*) as count FROM jobs WHERE status IN ('queued', 'running')`;
    const row = await this.db.prepare(sql).first<{ count: number }>();
    return row ? Number(row.count) : 0;
  }

  async countRunningJobs(): Promise<number> {
    const sql = `SELECT COUNT(*) as count FROM jobs WHERE status = 'running'`;
    const row = await this.db.prepare(sql).first<{ count: number }>();
    return row ? Number(row.count) : 0;
  }

  async countQueuedJobs(): Promise<number> {
    const sql = `SELECT COUNT(*) as count FROM jobs WHERE status = 'queued'`;
    const row = await this.db.prepare(sql).first<{ count: number }>();
    return row ? Number(row.count) : 0;
  }

  async getQueuePosition(id: string): Promise<number> {
    const sql = `
      SELECT COUNT(*) as count
      FROM jobs
      WHERE status = 'queued'
        AND (
          created_at < (SELECT created_at FROM jobs WHERE id = ?)
          OR (created_at = (SELECT created_at FROM jobs WHERE id = ?) AND id < ?)
        )
    `;
    const row = await this.db.prepare(sql).bind(id, id, id).first<{ count: number }>();
    return row ? Number(row.count) : 0;
  }
}

export class InMemoryJobRepository implements IJobRepository {
  private jobs = new Map<string, JobRecord>();

  async create(job: JobRecord): Promise<void> {
    const trackMode = job.trackMode ?? (job.model === 'MultiTrack' ? 'multitrack' : 'single');
    this.jobs.set(job.id, {
      ...job,
      trackMode,
      hasAudioStems: Boolean(job.hasAudioStems),
      preferredInstrument: job.preferredInstrument || 'piano',
      midiStats: job.midiStats ? { ...job.midiStats } : undefined,
      multiTrackStats: job.multiTrackStats ? JSON.parse(JSON.stringify(job.multiTrackStats)) : undefined,
    });
  }

  async findById(id: string): Promise<JobRecord | null> {
    const job = this.jobs.get(id);
    if (!job) return null;
    return {
      ...job,
      trackMode: job.trackMode ?? (job.model === 'MultiTrack' ? 'multitrack' : 'single'),
      hasAudioStems: Boolean(job.hasAudioStems),
      preferredInstrument: job.preferredInstrument || 'piano',
      midiStats: job.midiStats ? { ...job.midiStats } : undefined,
      multiTrackStats: job.multiTrackStats ? JSON.parse(JSON.stringify(job.multiTrackStats)) : undefined,
    };
  }

  async updateStatus(
    id: string,
    status: JobStatus,
    updates?: {
      error?: string;
      midiStats?: MidiStats;
      multiTrackStats?: MultiTrackStats;
      trackMode?: 'single' | 'multitrack';
      hasAudioStems?: boolean;
      preferredInstrument?: string;
      durationSec?: number;
      downloadZipUrl?: string | null;
      stageMessage?: string;
      progressPercent?: number;
    }
  ): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return;

    job.status = status;
    job.updatedAt = Date.now();

    if (updates?.error !== undefined) {
      job.error = updates.error;
    }

    if (updates?.midiStats !== undefined) {
      job.midiStats = { ...updates.midiStats };
    }

    if (updates?.multiTrackStats !== undefined) {
      job.multiTrackStats = JSON.parse(JSON.stringify(updates.multiTrackStats));
    }

    if (updates?.trackMode !== undefined) {
      job.trackMode = updates.trackMode;
    }

    if (updates?.hasAudioStems !== undefined) {
      job.hasAudioStems = Boolean(updates.hasAudioStems);
    }

    if (updates?.preferredInstrument !== undefined) {
      job.preferredInstrument = updates.preferredInstrument;
    }

    if (updates?.durationSec !== undefined) {
      job.durationSec = updates.durationSec;
    }

    if (updates?.downloadZipUrl !== undefined) {
      job.downloadZipUrl = updates.downloadZipUrl;
    }

    if (updates?.stageMessage !== undefined) {
      job.stageMessage = updates.stageMessage;
    }

    if (updates?.progressPercent !== undefined) {
      job.progressPercent = updates.progressPercent;
    }
  }

  async countActiveJobs(): Promise<number> {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued' || job.status === 'running') {
        count++;
      }
    }
    return count;
  }

  async countRunningJobs(): Promise<number> {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'running') {
        count++;
      }
    }
    return count;
  }

  async countQueuedJobs(): Promise<number> {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued') {
        count++;
      }
    }
    return count;
  }

  async getQueuePosition(id: string): Promise<number> {
    const target = this.jobs.get(id);
    if (!target) return 0;

    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued') {
        if (
          job.createdAt < target.createdAt ||
          (job.createdAt === target.createdAt && job.id < target.id)
        ) {
          count++;
        }
      }
    }
    return count;
  }
}
