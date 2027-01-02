import { availableParallelism, loadavg, uptime } from 'node:os';
import { writeFileAtomic, readJsonFile } from '../util/fs.js';
import type { Logger } from '../util/logger.js';
import type {
  StreamEndEvent,
  StreamRestartEvent,
  StreamStartEvent,
  TunerManager,
} from '../streaming/tuners.js';

interface ChannelStatsEntry {
  name: string;
  streams: number;
  bytes: number;
  restarts: number;
  lastStartedAt: string | null;
  lastError: string | null;
}

interface DailyStatsEntry {
  streams: number;
  restarts: number;
  bytes: number;
}

interface PersistedStats {
  version: 1;
  streamsStarted: number;
  restarts: number;
  bytesStreamed: number;
  channels: Record<string, ChannelStatsEntry>;
  daily: Record<string, DailyStatsEntry>;
  peakKbps: number;
  updatedAt: string | null;
}

export interface ThroughputSample {
  /** Unix-Zeitstempel in Millisekunden. */
  t: number;
  active: number;
  kbps: number;
}

const MAX_DAILY_DAYS = 60;
const MAX_CHANNEL_ENTRIES = 500;

function emptyData(): PersistedStats {
  return {
    version: 1,
    streamsStarted: 0,
    restarts: 0,
    bytesStreamed: 0,
    channels: {},
    daily: {},
    peakKbps: 0,
    updatedAt: null,
  };
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Sammelt Stream- und Nutzungsstatistiken aus den Tuner-Lebenszyklus-Events,
 * hält einen Durchsatz-Verlauf im Speicher und persistiert die Lifetime-Werte
 * in `stats.json`.
 */
export class StatsService {
  private data: PersistedStats = emptyData();
  private loaded = false;
  private started = false;
  private dirty = false;
  private sampleTimer: NodeJS.Timeout | null = null;
  private lastSampleAt = 0;
  private lastSampleBytes = 0;
  private lastPersistAt = 0;
  private readonly samples: ThroughputSample[] = [];
  private readonly startedAt = Date.now();
  private readonly now: () => number;
  private lastCpuUsage = process.cpuUsage();
  private lastCpuAt = Date.now();
  private cpuPercent = 0;
  private cpuPeakPercent = 0;

  constructor(
    private readonly tuners: TunerManager,
    private readonly logger: Logger,
    private readonly filePath: string,
    options: { now?: () => number; sampleIntervalMs?: number; maxSamples?: number } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.sampleIntervalMs = options.sampleIntervalMs ?? 5000;
    this.maxSamples = options.maxSamples ?? 720;
  }

  private readonly sampleIntervalMs: number;
  private readonly maxSamples: number;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    if (!this.loaded) {
      this.loaded = true;
      try {
        const cached = await readJsonFile<PersistedStats>(this.filePath);
        if (cached && cached.version === 1) {
          this.data = {
            ...emptyData(),
            ...cached,
            channels: cached.channels ?? {},
            daily: cached.daily ?? {},
          };
        }
      } catch (error) {
        this.logger.warn('stats', `Statistik-Cache konnte nicht geladen werden: ${(error as Error).message}`);
      }
    }
    this.tuners.on('stream-start', this.onStreamStart);
    this.tuners.on('stream-restart', this.onStreamRestart);
    this.tuners.on('stream-end', this.onStreamEnd);
    this.lastSampleAt = this.now();
    this.lastSampleBytes = this.tuners.getSummary().totalBytes;
    this.lastCpuAt = this.now();
    this.lastCpuUsage = process.cpuUsage();
    this.takeSample();
    this.sampleTimer = setInterval(() => this.tick(), this.sampleIntervalMs);
    this.sampleTimer.unref?.();
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    this.tuners.off('stream-start', this.onStreamStart);
    this.tuners.off('stream-restart', this.onStreamRestart);
    this.tuners.off('stream-end', this.onStreamEnd);
    if (this.sampleTimer) {
      clearInterval(this.sampleTimer);
      this.sampleTimer = null;
    }
    await this.persist();
  }

  private onStreamStart = (event: StreamStartEvent): void => {
    const now = this.now();
    const today = dayKey(now);
    this.data.streamsStarted += 1;
    const channel = this.channelEntry(event.channelId, event.channelName);
    channel.streams += 1;
    channel.lastStartedAt = new Date(now).toISOString();
    const daily = this.dailyEntry(today);
    daily.streams += 1;
    this.markDirty();
  };

  private onStreamRestart = (event: StreamRestartEvent): void => {
    const now = this.now();
    this.data.restarts += 1;
    const channel = this.channelEntry(event.channelId, event.channelName);
    channel.restarts += 1;
    if (event.error) channel.lastError = event.error;
    const daily = this.dailyEntry(dayKey(now));
    daily.restarts += 1;
    this.markDirty();
  };

  private onStreamEnd = (event: StreamEndEvent): void => {
    const now = this.now();
    const channel = this.channelEntry(event.channelId, event.channelName);
    channel.bytes += Math.max(0, event.bytes);
    if (event.lastError) channel.lastError = event.lastError;
    this.data.bytesStreamed += Math.max(0, event.bytes);
    const daily = this.dailyEntry(dayKey(now));
    daily.bytes += Math.max(0, event.bytes);
    this.markDirty();
  };

  private channelEntry(id: string, name: string): ChannelStatsEntry {
    let entry = this.data.channels[id];
    if (!entry) {
      entry = { name, streams: 0, bytes: 0, restarts: 0, lastStartedAt: null, lastError: null };
      this.data.channels[id] = entry;
    } else if (name) {
      entry.name = name;
    }
    return entry;
  }

  private dailyEntry(day: string): DailyStatsEntry {
    let entry = this.data.daily[day];
    if (!entry) {
      entry = { streams: 0, restarts: 0, bytes: 0 };
      this.data.daily[day] = entry;
      const days = Object.keys(this.data.daily).sort();
      while (days.length > MAX_DAILY_DAYS) {
        const oldest = days.shift();
        if (oldest) delete this.data.daily[oldest];
      }
    }
    return entry;
  }

  private markDirty(): void {
    this.dirty = true;
  }

  private takeSample(): void {
    const now = this.now();
    const summary = this.tuners.getSummary();
    const elapsedMs = Math.max(1, now - this.lastSampleAt);
    const deltaBytes = Math.max(0, summary.totalBytes - this.lastSampleBytes);
    const kbps = Math.round((deltaBytes * 8) / elapsedMs);
    this.lastSampleAt = now;
    this.lastSampleBytes = summary.totalBytes;
    if (kbps > this.data.peakKbps) this.data.peakKbps = kbps;
    this.samples.push({ t: now, active: summary.active, kbps });
    if (this.samples.length > this.maxSamples) this.samples.splice(0, this.samples.length - this.maxSamples);
    // CPU-Auslastung des Node-Prozesses (100 % = ein voller Kern).
    const cpuDelta = process.cpuUsage(this.lastCpuUsage);
    const cpuElapsedUs = Math.max(1, (now - this.lastCpuAt) * 1000);
    const cpuPercent = Math.round(((cpuDelta.user + cpuDelta.system) / cpuElapsedUs) * 1000) / 10;
    this.lastCpuUsage = process.cpuUsage();
    this.lastCpuAt = now;
    this.cpuPercent = cpuPercent;
    if (cpuPercent > this.cpuPeakPercent) this.cpuPeakPercent = cpuPercent;
  }

  private async tick(): Promise<void> {
    this.takeSample();
    const now = this.now();
    if (this.dirty && now - this.lastPersistAt >= 10_000) await this.persist();
  }

  async persist(): Promise<void> {
    this.lastPersistAt = this.now();
    this.dirty = false;
    this.data.updatedAt = new Date(this.now()).toISOString();
    try {
      await writeFileAtomic(this.filePath, `${JSON.stringify(this.data, null, 2)}\n`);
    } catch (error) {
      this.logger.warn('stats', `Statistik konnte nicht gespeichert werden: ${(error as Error).message}`);
    }
  }

  snapshot(): Record<string, unknown> {
    const summary = this.tuners.getSummary();
    const activeItems = this.tuners.list();
    const activeBytes = activeItems.reduce((sum, item) => sum + item.bytes, 0);
    const lastSample = this.samples[this.samples.length - 1];
    const channels = Object.entries(this.data.channels)
      .map(([id, entry]) => ({ id, ...entry }))
      .sort((a, b) => b.bytes - a.bytes || b.streams - a.streams)
      .slice(0, MAX_CHANNEL_ENTRIES);
    const daily = Object.entries(this.data.daily)
      .map(([date, entry]) => ({ date, ...entry }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30);
    const memory = process.memoryUsage();
    return {
      generatedAt: new Date(this.now()).toISOString(),
      app: {
        startedAt: new Date(this.startedAt).toISOString(),
        uptimeSeconds: Math.round((this.now() - this.startedAt) / 1000),
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
      },
      system: {
        platform: process.platform,
        arch: process.arch,
        memoryRssMb: Math.round((memory.rss / 1024 / 1024) * 10) / 10,
        memoryHeapUsedMb: Math.round((memory.heapUsed / 1024 / 1024) * 10) / 10,
        memoryHeapTotalMb: Math.round((memory.heapTotal / 1024 / 1024) * 10) / 10,
        cpuCount: availableParallelism(),
        cpuPercent: this.cpuPercent,
        cpuPeakPercent: this.cpuPeakPercent,
        loadAverage: loadavg().map((value: number) => Math.round(value * 100) / 100),
        hostUptimeSeconds: Math.round(uptime()),
      },
      streams: {
        active: summary.active,
        total: this.data.streamsStarted,
        restarts: this.data.restarts,
        totalBytes: this.data.bytesStreamed + activeBytes,
        finishedBytes: this.data.bytesStreamed,
        activeBytes,
        currentKbps: lastSample?.kbps ?? 0,
        peakKbps: this.data.peakKbps,
        byChannel: channels,
        daily,
      },
      throughput: [...this.samples],
      logs: {
        counts: this.logger.getCounts(),
        recentProblems: this.logger.recent(250).filter((entry) => entry.level === 'warn' || entry.level === 'error').slice(0, 20),
      },
      updatedAt: this.data.updatedAt,
    };
  }

  static cachePath(dataDir: string): string {
    return `${dataDir.replace(/[\\/]+$/, '')}${process.platform === 'win32' ? '\\' : '/'}stats.json`;
  }
}
