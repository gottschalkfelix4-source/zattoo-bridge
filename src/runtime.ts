import type { ConfigStore } from './config.js';
import type { CredentialStore } from './security/secret-box.js';
import { isRetryableConnectionError } from './sources/zattoo-adapter.js';
import type { SourceAdapter } from './sources/types.js';
import type { SourceKind } from './domain/types.js';
import type { ChannelsService } from './services/channels-service.js';
import type { EpgService } from './services/epg-service.js';
import type { StatsService } from './services/stats-service.js';
import type { FfmpegRunner } from './streaming/ffmpeg.js';
import type { TunerManager } from './streaming/tuners.js';
import type { Logger } from './util/logger.js';
import { AppError } from './errors.js';

const SCHEDULER_INTERVAL_MS = 30_000;
const ATTEMPT_GATE_MS = 60_000;

/** Dynamische Quelle: Die Werte ändern sich bei einem Quellenwechsel zur Laufzeit. */
export interface SourceContext {
  readonly kind: SourceKind;
  readonly adapter: SourceAdapter;
  readonly credentials: CredentialStore;
}

export interface RuntimeDependencies {
  configStore: ConfigStore;
  source: SourceContext;
  channels: ChannelsService;
  epg: EpgService;
  ffmpeg: FfmpegRunner;
  tuners: TunerManager;
  stats: StatsService;
  logger: Logger;
}

/** Orchestriert Start, regelmäßige Aktualisierungen und Verbindungs-Wiederholungen. */
export class Runtime {
  private timer: NodeJS.Timeout | null = null;
  private tickBusy = false;
  private channelRefreshPromise: Promise<void> | null = null;
  private lastChannelAttemptAt = 0;
  private lastEpgAttemptAt = 0;
  private lastObservedState: string | null = null;
  private nextConnectRetryAt = 0;
  private connectBackoffMs = 60_000;
  private lastFfmpegCheckAt = 0;

  constructor(private readonly deps: RuntimeDependencies) {}

  async start(): Promise<void> {
    const { channels, epg, ffmpeg, logger } = this.deps;
    const adapter = this.deps.source.adapter;
    const credentials = this.deps.source.credentials;
    await Promise.all([
      adapter.init().catch((error) => logger.warn('runtime', `Initialisierung der Quelle fehlgeschlagen: ${(error as Error).message}`)),
      channels.initialize(),
      epg.initialize(),
      ffmpeg.check(),
      this.deps.stats.start(),
    ]);
    this.lastFfmpegCheckAt = Date.now();
    if (adapter.getStatus().state === 'error') {
      this.nextConnectRetryAt = Date.now() + this.connectBackoffMs;
    }
    this.timer = setInterval(() => { void this.tick(); }, SCHEDULER_INTERVAL_MS);
    this.timer.unref?.();
    // Zugangsdaten-Store nur lesen, damit ein Fehler beim Start sichtbar wird.
    await credentials.info().catch(() => undefined);
    await this.tick();
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.deps.tuners.stopAll();
    await this.deps.stats.stop();
  }

  resetTimers(): void {
    this.lastChannelAttemptAt = 0;
    this.lastEpgAttemptAt = 0;
    this.nextConnectRetryAt = 0;
    this.connectBackoffMs = 60_000;
    this.lastObservedState = null;
  }

  /** Wird nach einer erfolgreichen Anmeldung über die API aufgerufen. */
  async refreshAfterConnect(): Promise<void> {
    this.resetTimers();
    this.lastObservedState = 'connected';
    this.lastChannelAttemptAt = Date.now();
    await this.deps.channels.refresh();
    if (!this.deps.epg.getMeta().refreshing) {
      this.lastEpgAttemptAt = Date.now();
      this.deps.epg.refresh().catch((error) => {
        if (!(error instanceof AppError && error.code === 'ABORTED')) {
          this.deps.logger.warn('runtime', `EPG-Erstaktualisierung fehlgeschlagen: ${(error as Error).message}`);
        }
      });
    }
    await this.tick();
  }

  /** Stößt die Synchronisation nach einer Verbindung im Hintergrund an. */
  kickSync(): void {
    this.resetTimers();
    void this.tick();
  }

  async tick(): Promise<void> {
    if (this.tickBusy) return;
    this.tickBusy = true;
    try {
      const { channels, epg, configStore, logger } = this.deps;
      const adapter = this.deps.source.adapter;
      const credentials = this.deps.source.credentials;
      const status = adapter.getStatus();
      const now = Date.now();
      const config = configStore.get();

      // FFmpeg regelmäßig prüfen: verfügbar alle 5 Minuten, sonst jede Minute,
      // damit ein nachinstalliertes FFmpeg ohne Neustart erkannt wird.
      const ffmpegDueMs = this.deps.ffmpeg.getStatus().available ? 5 * 60_000 : 60_000;
      if (now - this.lastFfmpegCheckAt >= ffmpegDueMs) {
        this.lastFfmpegCheckAt = now;
        void this.deps.ffmpeg.check().catch(() => undefined);
      }

      const providerName = adapter.kind === 'magenta' ? 'MagentaTV' : adapter.kind === 'demo' ? 'Demo' : 'Zattoo';
      if (status.state !== 'connected') {
        if (this.lastObservedState === 'connected') {
          logger.warn('runtime', `Verbindung zu ${providerName} wurde unterbrochen.`);
        }
        this.lastObservedState = status.state;
        if (status.state === 'error' && isRetryableConnectionError(status.lastErrorCode) && now >= this.nextConnectRetryAt) {
          const info = await credentials.info().catch(() => ({ configured: false }));
          // MagentaTV nutzt eine gespeicherte Sitzung statt eines Credential-Stores.
          if (info.configured || adapter.kind === 'magenta') {
            this.nextConnectRetryAt = now + this.connectBackoffMs;
            this.connectBackoffMs = Math.min(this.connectBackoffMs * 2, 10 * 60_000);
            logger.info('runtime', `Erneuter Verbindungsversuch zu ${providerName}.`);
            adapter.connect().then(() => {
              this.resetTimers();
              void this.tick();
            }).catch(() => undefined);
          }
        }
        return;
      }

      if (this.lastObservedState !== 'connected') {
        this.lastObservedState = 'connected';
        this.nextConnectRetryAt = 0;
        this.connectBackoffMs = 60_000;
        this.lastChannelAttemptAt = 0;
        this.lastEpgAttemptAt = 0;
      }

      if (!this.channelRefreshPromise && now - this.lastChannelAttemptAt >= ATTEMPT_GATE_MS && this.channelsDue(now, config)) {
        void this.scheduleChannelRefresh();
      }

      const meta = epg.getMeta();
      const enabled = channels.getEnabledChannels().length;
      const epgDue = !meta.refreshing && enabled > 0 && this.epgDue(meta, now, config);
      if (epgDue && now - this.lastEpgAttemptAt >= ATTEMPT_GATE_MS) {
        this.lastEpgAttemptAt = now;
        void this.startEpgRefresh('scheduler');
      }
    } finally {
      this.tickBusy = false;
    }
  }

  private channelsDue(now: number, config: Readonly<{ channelRefreshMinutes: number }>): boolean {
    const stats = this.deps.channels.getStats();
    if (this.deps.channels.getChannels().length === 0) return true;
    if (!stats.lastFetchedAt) return true;
    const fetched = Date.parse(stats.lastFetchedAt);
    return !Number.isFinite(fetched) || now - fetched >= config.channelRefreshMinutes * 60_000;
  }

  private epgDue(meta: ReturnType<EpgService['getMeta']>, now: number, config: Readonly<{ epgRefreshMinutes: number }>): boolean {
    if (meta.programCount === 0 || !meta.fetchedAt) return true;
    const fetched = Date.parse(meta.fetchedAt);
    return !Number.isFinite(fetched) || now - fetched >= config.epgRefreshMinutes * 60_000;
  }

  private scheduleChannelRefresh(): Promise<void> {
    if (this.channelRefreshPromise) return this.channelRefreshPromise;
    this.lastChannelAttemptAt = Date.now();
    this.channelRefreshPromise = this.deps.channels.refresh()
      .then(() => {
        const epg = this.deps.epg.getMeta();
        if (!epg.refreshing && epg.programCount === 0 && this.deps.channels.getEnabledChannels().length > 0) {
          this.lastEpgAttemptAt = Date.now();
          void this.startEpgRefresh('nach Senderaktualisierung');
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.channelRefreshPromise = null;
      });
    return this.channelRefreshPromise;
  }

  private async startEpgRefresh(trigger: string): Promise<void> {
    try {
      await this.deps.epg.refresh();
    } catch (error) {
      if (!(error instanceof AppError && error.code === 'ABORTED')) {
        this.deps.logger.warn('runtime', `EPG-Aktualisierung (${trigger}) fehlgeschlagen: ${(error as Error).message}`);
      }
    }
  }
}
