import { EventEmitter } from 'node:events';

export type TunerStage = 'resolving' | 'starting' | 'streaming' | 'stopping';

export interface StreamStartEvent {
  channelId: string;
  channelName: string;
  channelNumber: number | null;
  quality: string | null;
  streamType: string | null;
  client: string;
  tuner: number;
}

export interface StreamRestartEvent {
  channelId: string;
  channelName: string;
  error: string | null;
  tuner: number;
}

export interface StreamEndEvent {
  channelId: string;
  channelName: string;
  channelNumber: number | null;
  quality: string | null;
  streamType: string | null;
  client: string;
  tuner: number;
  startedAt: number;
  durationMs: number;
  bytes: number;
  restarts: number;
  lastError: string | null;
}

export interface TunerInfo {
  id: number;
  tuner: number;
  channelId: string;
  channelName: string;
  channelNumber: number | null;
  quality: string | null;
  streamType: string | null;
  client: string;
  startedAt: number;
  stage: TunerStage;
  bytes: number;
  bitrateKbps: number;
  elapsedSeconds: number;
  /** Anzahl automatischer Neustarts dieses Streams. */
  restarts: number;
  lastError: string | null;
}

export interface TunerSummary {
  total: number;
  active: number;
  available: number;
  overcommitted: boolean;
  /** Gesamtzahl gestarteter Streams seit Prozessstart. */
  totalStreams: number;
  /** Gesamtzahl automatischer Stream-Neustarts seit Prozessstart. */
  totalRestarts: number;
  /** Gesamtzahl übertragener Bytes seit Prozessstart. */
  totalBytes: number;
}

export interface TunerRequest {
  channelId: string;
  channelName: string;
  channelNumber: number | null;
  quality: string | null;
  streamType: string | null;
  client: string;
}

export interface TunerLease {
  readonly id: number;
  readonly tuner: number;
  readonly released: boolean;
  setStage(stage: TunerStage): void;
  setStreamType(streamType: string | null): void;
  addBytes(count: number): void;
  addRestart(error?: string): void;
  setLastError(message: string | null): void;
  setStop(callback: () => void): void;
  release(): void;
}

interface MutableTunerRecord {
  info: TunerInfo;
  stop: (() => void) | null;
  lease: TunerLease;
  released: boolean;
}

/** Begrenzt gleichzeitige Streams auf die konfigurierte Tuner-Anzahl und meldet Stream-Lebenszyklus-Events. */
export class TunerManager extends EventEmitter {
  private tunerCount: number;
  private nextId = 1;
  private readonly active = new Map<number, MutableTunerRecord>();
  private totalBytes = 0;
  private totalStreams = 0;
  private totalRestarts = 0;

  constructor(tunerCount: number) {
    super();
    this.tunerCount = Math.max(1, Math.min(16, Math.trunc(tunerCount)));
  }

  private safeEmit(event: string, payload: unknown): void {
    try {
      this.emit(event, payload);
    } catch {
      // Statistik-Listener dürfen das Streaming nie beeinflussen.
    }
  }

  getTunerCount(): number {
    return this.tunerCount;
  }

  /** Eine Verringerung trennt laufende Streams nicht; neue Streams warten auf einen freien Tuner. */
  setTunerCount(count: number): void {
    this.tunerCount = Math.max(1, Math.min(16, Math.trunc(count)));
  }

  acquire(request: TunerRequest): TunerLease | null {
    let tunerIndex = -1;
    for (let index = 0; index < this.tunerCount; index += 1) {
      if (!this.active.has(index)) {
        tunerIndex = index;
        break;
      }
    }
    if (tunerIndex < 0) return null;

    const id = this.nextId++;
    this.totalStreams += 1;
    const record: MutableTunerRecord = {
      info: {
        id,
        tuner: tunerIndex,
        channelId: request.channelId,
        channelName: request.channelName,
        channelNumber: request.channelNumber,
        quality: request.quality,
        streamType: request.streamType,
        client: request.client,
        startedAt: Date.now(),
        stage: 'resolving',
        bytes: 0,
        bitrateKbps: 0,
        elapsedSeconds: 0,
        restarts: 0,
        lastError: null,
      },
      stop: null,
      lease: null as unknown as TunerLease,
      released: false,
    };

    const lease: TunerLease = {
      get id() { return id; },
      get tuner() { return tunerIndex; },
      get released() { return record.released; },
      setStage: (stage) => {
        if (!record.released) record.info.stage = stage;
      },
      setStreamType: (streamType) => {
        if (!record.released) record.info.streamType = streamType;
      },
      addBytes: (count) => {
        if (record.released || !Number.isFinite(count) || count <= 0) return;
        record.info.bytes += count;
        this.totalBytes += count;
      },
      addRestart: (error) => {
        if (record.released) return;
        record.info.restarts += 1;
        this.totalRestarts += 1;
        if (error !== undefined) record.info.lastError = error;
        this.safeEmit('stream-restart', {
          channelId: record.info.channelId,
          channelName: record.info.channelName,
          error: error ?? null,
          tuner: tunerIndex,
        } satisfies StreamRestartEvent);
      },
      setLastError: (message) => {
        if (!record.released) record.info.lastError = message;
      },
      setStop: (callback) => {
        if (!record.released) record.stop = callback;
      },
      release: () => {
        if (record.released) return;
        record.released = true;
        record.stop = null;
        if (this.active.get(tunerIndex) === record) this.active.delete(tunerIndex);
        this.safeEmit('stream-end', {
          channelId: record.info.channelId,
          channelName: record.info.channelName,
          channelNumber: record.info.channelNumber,
          quality: record.info.quality,
          streamType: record.info.streamType,
          client: record.info.client,
          tuner: tunerIndex,
          startedAt: record.info.startedAt,
          durationMs: Math.max(0, Date.now() - record.info.startedAt),
          bytes: record.info.bytes,
          restarts: record.info.restarts,
          lastError: record.info.lastError,
        } satisfies StreamEndEvent);
      },
    };
    record.lease = lease;
    this.active.set(tunerIndex, record);
    this.safeEmit('stream-start', {
      channelId: record.info.channelId,
      channelName: record.info.channelName,
      channelNumber: record.info.channelNumber,
      quality: record.info.quality,
      streamType: record.info.streamType,
      client: record.info.client,
      tuner: tunerIndex,
    } satisfies StreamStartEvent);
    return lease;
  }

  stopTuner(id: number): boolean {
    const record = [...this.active.values()].find((entry) => entry.info.id === id);
    if (!record) return false;
    if (record.stop) {
      record.info.stage = 'stopping';
      record.stop();
    } else {
      record.lease.release();
    }
    return true;
  }

  stopAll(): void {
    for (const record of [...this.active.values()]) this.stopTuner(record.info.id);
  }

  list(): TunerInfo[] {
    const now = Date.now();
    return [...this.active.values()]
      .map((record) => {
        const elapsedSeconds = Math.max(0, (now - record.info.startedAt) / 1000);
        const bitrateKbps = elapsedSeconds > 0.25 ? Math.round((record.info.bytes * 8) / elapsedSeconds / 1000) : 0;
        return { ...record.info, elapsedSeconds: Math.round(elapsedSeconds), bitrateKbps };
      })
      .sort((a, b) => a.tuner - b.tuner);
  }

  getSummary(): TunerSummary {
    let available = 0;
    for (let index = 0; index < this.tunerCount; index += 1) {
      if (!this.active.has(index)) available += 1;
    }
    const active = this.active.size;
    return {
      total: this.tunerCount,
      active,
      available,
      overcommitted: active > this.tunerCount,
      totalStreams: this.totalStreams,
      totalRestarts: this.totalRestarts,
      totalBytes: this.totalBytes,
    };
  }
}
