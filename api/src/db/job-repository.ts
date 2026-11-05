import type {
  JobRecord,
  JobStatus,
  TranscriptionModel,
  MidiStats,
} from '@omnizart/contract/types';

export type { JobRecord, JobStatus, TranscriptionModel, MidiStats };

export interface IJobRepository {
  create(job: JobRecord): Promise<void>;
  findById(id: string): Promise<JobRecord | null>;
  updateStatus(
    id: string,
    status: JobStatus,
    updates?: {
      error?: string;
      midiStats?: MidiStats;
      durationSec?: number;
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
  error_message: string | null;
  midi_stats_json: string | null;
  created_at: number;
  updated_at: number;
}

export class D1JobRepository implements IJobRepository {
  private db: D1DatabaseLike;

  constructor(db: D1DatabaseLike) {
    this.db = db;
  }

  async create(job: JobRecord): Promise<void> {
    const sql = `
      INSERT INTO jobs (
        id,
        status,
        model,
        audio_filename,
        duration_sec,
        size_bytes,
        error_message,
        midi_stats_json,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        job.error ?? null,
        job.midiStats ? JSON.stringify(job.midiStats) : null,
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
        error_message,
        midi_stats_json,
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

    return {
      id: row.id,
      status: row.status as JobStatus,
      model: row.model as TranscriptionModel,
      audioFilename: row.audio_filename,
      durationSec: row.duration_sec,
      sizeBytes: row.size_bytes,
      error: row.error_message ?? undefined,
      midiStats: parsedMidiStats,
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
      durationSec?: number;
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
    this.jobs.set(job.id, {
      ...job,
      midiStats: job.midiStats ? { ...job.midiStats } : undefined,
    });
  }

  async findById(id: string): Promise<JobRecord | null> {
    const job = this.jobs.get(id);
    if (!job) return null;
    return {
      ...job,
      midiStats: job.midiStats ? { ...job.midiStats } : undefined,
    };
  }

  async updateStatus(
    id: string,
    status: JobStatus,
    updates?: {
      error?: string;
      midiStats?: MidiStats;
      durationSec?: number;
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

    if (updates?.durationSec !== undefined) {
      job.durationSec = updates.durationSec;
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
