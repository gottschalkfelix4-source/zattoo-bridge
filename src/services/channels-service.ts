import { EventEmitter } from 'node:events';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type {
  Channel,
  ChannelStats,
  RawChannelCatalog,
} from '../domain/types.js';
import { buildChannel } from '../domain/channel-selection.js';
import { AppError } from '../errors.js';
import type { AppConfig, ConfigStore } from '../config.js';
import type { SourceAdapter } from '../sources/types.js';
import type { Logger } from '../util/logger.js';
import { readJsonFile, writeFileAtomic } from '../util/fs.js';

interface ChannelCacheFile {
  version: 1;
  raw: RawChannelCatalog;
  numbers: Record<string, number>;
}

/** Verwaltet Senderliste, Qualitätsauswahl, GuideNumbers und Aktivierung. */
export class ChannelsService extends EventEmitter {
  private rawCatalog: RawChannelCatalog | null = null;
  private channels: Channel[] = [];
  private numbers = new Map<string, number>();
  private lastError: string | null = null;
  private refreshing: Promise<void> | null = null;
  private generation = 0;

  constructor(
    private adapter: SourceAdapter,
    private readonly configStore: ConfigStore,
    private readonly logger: Logger,
    private cacheFilePath: string,
  ) {
    super();
    this.configStore.on('changed', ({ changedKeys }) => {
      if (changedKeys.includes('disabledChannels') || changedKeys.includes('qualityPreference') || changedKeys.includes('channelQuality')) {
        this.rebuild();
        void this.persistCache();
        this.emit('changed');
      }
    });
  }

  /**
   * Wechselt die Quelle ohne Neustart: brechende Abrufe der alten Quelle
   * werden abgebrochen, der Cache der neuen Quelle geladen. Die Cache-Datei
   * der alten Quelle bleibt erhalten, damit ein Wechsel zurück sie wiederfindet.
   */
  async switchSource(adapter: SourceAdapter, cacheFilePath: string): Promise<void> {
    this.generation += 1;
    this.refreshing = null;
    this.adapter = adapter;
    this.cacheFilePath = cacheFilePath;
    this.rawCatalog = null;
    this.channels = [];
    this.numbers.clear();
    this.lastError = null;
    await this.initialize();
  }

  async initialize(): Promise<void> {
    try {
      const cached = await readJsonFile<ChannelCacheFile>(this.cacheFilePath);
      if (cached && cached.version === 1 && cached.raw && Array.isArray(cached.raw.channels)) {
        this.rawCatalog = cached.raw;
        this.numbers = new Map(
          Object.entries(cached.numbers ?? {}).filter((entry): entry is [string, number] => Number.isInteger(entry[1])),
        );
        this.rebuild();
        this.logger.info('sender', `${this.channels.length} Sender aus dem Cache geladen.`);
      }
    } catch (error) {
      this.logger.warn('sender', `Sender-Cache konnte nicht geladen werden: ${(error as Error).message}`);
    }
  }

  getChannels(): readonly Channel[] {
    return this.channels;
  }

  getEnabledChannels(): Channel[] {
    return this.channels.filter((channel) => channel.enabled && channel.number !== null);
  }

  getEligibleChannels(): Channel[] {
    return this.channels.filter((channel) => channel.eligible);
  }

  getChannelById(id: string): Channel | undefined {
    return this.channels.find((channel) => channel.id === id);
  }

  getChannelByNumber(number: number): Channel | undefined {
    return this.channels.find((channel) => channel.number === number);
  }

  getStats(): ChannelStats {
    const eligible = this.channels.filter((channel) => channel.eligible);
    const enabled = eligible.filter((channel) => channel.enabled);
    const countStatus = (status: Channel['status']): number => this.channels.filter((channel) => channel.status === status).length;
    return {
      total: this.channels.length,
      eligible: eligible.length,
      enabled: enabled.length,
      hdEnabled: enabled.filter((channel) => channel.hd).length,
      sdFallbackEnabled: enabled.filter((channel) => channel.sdFallback).length,
      drm: countStatus('drm'),
      drmPassthrough: enabled.filter((channel) => channel.drmProtected).length,
      notSubscribed: countStatus('not_subscribed'),
      notAvailable: countStatus('not_available'),
      radio: countStatus('radio'),
      unsupported: countStatus('unsupported'),
      lastFetchedAt: this.rawCatalog?.fetchedAt ?? null,
      lastError: this.lastError,
    };
  }

  /** Lädt die Senderliste neu. Bei Fehlern bleibt die bisherige Liste erhalten. */
  async refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    this.refreshing = (async () => {
      try {
        const catalog = await this.adapter.fetchChannels();
        if (generation !== this.generation) {
          throw new AppError('ABORTED', 'Senderaktualisierung wurde durch Abmelden abgebrochen.', 409);
        }
        this.rawCatalog = catalog;
        this.rebuild();
        this.lastError = null;
        await this.persistCache();
        this.emit('changed');
        const stats = this.getStats();
        this.logger.info('sender', `Senderliste aktualisiert: ${stats.enabled} aktiv (${stats.hdEnabled} HD, ${stats.sdFallbackEnabled} SD-Fallback, ${stats.drmPassthrough} DRM durchgereicht), ${stats.drm} nur DRM-Stream-Typen, ${stats.notSubscribed} nicht im Abo.`);
      } catch (error) {
        if (generation !== this.generation) {
          // Nach clearCache() darf ein alter Abruf den geleerten Zustand nicht wiederherstellen.
          throw error;
        }
        this.lastError = error instanceof AppError ? error.message : 'Senderliste konnte nicht geladen werden.';
        this.logger.warn('sender', `Aktualisierung fehlgeschlagen: ${this.lastError}`);
        this.emit('changed');
        throw error;
      } finally {
        if (this.generation === generation) this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  rebuild(): void {
    if (!this.rawCatalog) {
      this.channels = [];
      return;
    }
    const config = this.configStore.get();
    const disabled = new Set(config.disabledChannels);
    const used = new Set<number>();
    const nextNumbers = new Map<string, number>();
    let nextFree = 1;

    // Erst Qualitätsauswahl treffen, damit nur nutzbare Sender Nummern erhalten.
    // Pro-Sender-Override schlägt die globale Qualitätseinstellung.
    const preferenceFor = (cid: string) => config.channelQuality[cid] ?? config.qualityPreference;
    const provisional = this.rawCatalog.channels.map((raw) => {
      const choice = buildChannel(raw, preferenceFor(raw.cid), false, null);
      return { raw, choice };
    });

    for (const { raw, choice } of provisional) {
      if (!choice.eligible) continue;
      let number = this.numbers.get(raw.cid);
      if (number === undefined || !Number.isInteger(number) || number < 1 || used.has(number)) {
        while (used.has(nextFree)) nextFree += 1;
        number = nextFree;
      }
      used.add(number);
      nextNumbers.set(raw.cid, number);
    }

    this.numbers = nextNumbers;
    this.channels = provisional.map(({ raw }) => {
      const number = nextNumbers.get(raw.cid) ?? null;
      const built = buildChannel(raw, preferenceFor(raw.cid), !disabled.has(raw.cid), number);
      // buildChannel berechnet die Auswahl erneut; die Nummer bleibt auch bei deaktivierten Sendern stabil.
      return built;
    });
  }

  async setEnabled(id: string, enabled: boolean): Promise<Channel> {
    const channel = this.getChannelById(id);
    if (!channel) throw new AppError('CHANNEL_NOT_FOUND', 'Sender nicht gefunden.', 404);
    if (!channel.eligible) {
      throw new AppError('CHANNEL_NOT_AVAILABLE', 'Dieser Sender kann nicht aktiviert werden: Er ist nicht im Abo enthalten oder bietet keinen klaren Stream-Typ.', 409);
    }
    const config = this.configStore.get();
    const disabled = new Set(config.disabledChannels);
    if (enabled) disabled.delete(id);
    else disabled.add(id);
    await this.configStore.setDisabledChannels([...disabled]);
    return this.getChannelById(id) ?? channel;
  }

  async setChannelQuality(id: string, preference: 'hd' | 'sd' | 'best' | null): Promise<Channel> {
    const channel = this.getChannelById(id);
    if (!channel) throw new AppError('CHANNEL_NOT_FOUND', 'Sender nicht gefunden.', 404);
    await this.configStore.setChannelQuality(id, preference);
    return this.getChannelById(id) ?? channel;
  }

  async setAllEnabled(enabled: boolean): Promise<void> {
    const config = this.configStore.get();
    const disabled = new Set(config.disabledChannels);
    if (enabled) {
      for (const channel of this.getEligibleChannels()) disabled.delete(channel.id);
    } else {
      for (const channel of this.getEligibleChannels()) disabled.add(channel.id);
    }
    await this.configStore.setDisabledChannels([...disabled]);
  }

  async clearCache(): Promise<void> {
    this.generation += 1;
    this.refreshing = null;
    this.rawCatalog = null;
    this.channels = [];
    this.numbers.clear();
    this.lastError = null;
    await rm(this.cacheFilePath, { force: true }).catch(() => undefined);
    this.emit('changed');
  }

  private async persistCache(): Promise<void> {
    if (!this.rawCatalog) return;
    const cache: ChannelCacheFile = {
      version: 1,
      raw: this.rawCatalog,
      numbers: Object.fromEntries(this.numbers.entries()),
    };
    await writeFileAtomic(this.cacheFilePath, `${JSON.stringify(cache)}\n`);
  }

  static cachePath(dataDir: string, kind: string): string {
    return path.join(dataDir, `channels-${kind}.json`);
  }

  getConfig(): Readonly<AppConfig> {
    return this.configStore.get();
  }
}
