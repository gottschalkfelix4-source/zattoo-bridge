import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { gzip, gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import type {
  EpgMeta,
  EpgProgram,
  EpgSummaryProgram,
  RawProgram,
} from '../domain/types.js';
import type { ConfigStore } from '../config.js';
import { AppError } from '../errors.js';
import type { SourceAdapter } from '../sources/types.js';
import type { Logger } from '../util/logger.js';
import { readJsonFile } from '../util/fs.js';
import { buildXmltv, buildXmltvAsync } from '../epg/xmltv.js';
import type { ChannelsService } from './channels-service.js';

const gzipAsync = promisify(gzip);

export const EPG_CHUNK_SECONDS = 5 * 3600;
const EDGE_ALIGN_SECONDS = 1800;
const RETENTION_SECONDS = 24 * 3600;

interface EpgCacheFile {
  version: 1;
  fetchedAt: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  programs: EpgProgram[];
}

interface Chunk {
  start: number;
  end: number;
}

function emptyMeta(): EpgMeta {
  return {
    fetchedAt: null,
    rangeStart: null,
    rangeEnd: null,
    programCount: 0,
    channelCount: 0,
    refreshing: false,
    progressDone: 0,
    progressTotal: 0,
    lastError: null,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeProgram(raw: RawProgram): EpgProgram | null {
  if (!raw.title || !(raw.stop > raw.start)) return null;
  const categories = [...new Set([...raw.categories, ...raw.genres].map((entry) => entry.trim()).filter(Boolean))].slice(0, 8);
  return {
    id: raw.id,
    channelId: raw.channelId,
    start: raw.start,
    stop: raw.stop,
    title: raw.title,
    subtitle: raw.subtitle,
    description: raw.description,
    categories,
    imageUrl: raw.imageUrl,
    season: raw.season,
    episode: raw.episode,
    ageRating: raw.ageRating,
  };
}

function overlaps(program: { start: number; stop: number }, range: Chunk): boolean {
  return program.stop > range.start && program.start < range.end;
}

function mergePrograms(map: Map<string, EpgProgram[]>, channelId: string, programs: Iterable<EpgProgram>): void {
  const existing = map.get(channelId) ?? [];
  const byId = new Map(existing.map((program) => [program.id, program]));
  for (const program of programs) byId.set(program.id, program);
  map.set(channelId, [...byId.values()].sort((a, b) => a.start - b.start || a.stop - b.stop));
}

/**
 * Lädt den Zattoo-Guide in 5-Stunden-Fenstern, speichert ihn als JSON-Cache und
 * erzeugt daraus XMLTV (inklusive gzip). Fehlgeschlagene Fenster behalten alte Daten.
 */
export class EpgService extends EventEmitter {
  private programsByChannel = new Map<string, EpgProgram[]>();
  private meta: EpgMeta = emptyMeta();
  private refreshing: Promise<void> | null = null;
  private generation = 0;
  private outputVersion = 0;
  private xmlCache: { version: number; xml: Buffer; gzip: Buffer | null } | null = null;
  private outputPromise: { version: number; promise: Promise<Buffer> } | null = null;
  private gzipPromise: { version: number; promise: Promise<Buffer> } | null = null;
  private warmTimer: NodeJS.Timeout | null = null;

  constructor(
    private adapter: SourceAdapter,
    private readonly configStore: ConfigStore,
    private readonly channelsService: ChannelsService,
    private readonly logger: Logger,
    private cacheFilePath: string,
  ) {
    super();
    this.configStore.on('changed', ({ changedKeys }) => {
      if (changedKeys.includes('timezone')) this.invalidateOutput();
    });
    this.channelsService.on('changed', () => this.invalidateOutput());
  }

  /**
   * Wechselt die Quelle ohne Neustart: laufende Aktualisierungen der alten
   * Quelle werden abgebrochen, der Cache der neuen Quelle geladen. Die
   * Cache-Datei der alten Quelle bleibt erhalten.
   */
  async switchSource(adapter: SourceAdapter, cacheFilePath: string): Promise<void> {
    this.generation += 1;
    this.refreshing = null;
    this.adapter = adapter;
    this.cacheFilePath = cacheFilePath;
    this.programsByChannel = new Map();
    this.meta = emptyMeta();
    this.invalidateOutput();
    await this.initialize();
  }

  async initialize(): Promise<void> {
    try {
      const cached = await readJsonFile<EpgCacheFile>(this.cacheFilePath);
      if (cached && cached.version === 1 && Array.isArray(cached.programs)) {
        const byChannel = new Map<string, EpgProgram[]>();
        for (const program of cached.programs) {
          if (!program || typeof program.channelId !== 'string' || !(program.stop > program.start)) continue;
          mergePrograms(byChannel, program.channelId, [program]);
        }
        this.programsByChannel = byChannel;
        this.meta = {
          ...emptyMeta(),
          fetchedAt: cached.fetchedAt ?? null,
          rangeStart: cached.rangeStart ?? null,
          rangeEnd: cached.rangeEnd ?? null,
          ...this.computeCounts(),
        };
        this.invalidateOutput();
        this.logger.info('epg', `${this.meta.programCount} EPG-Einträge aus dem Cache geladen.`);
      }
    } catch (error) {
      this.programsByChannel = new Map();
      this.meta = emptyMeta();
      this.logger.warn('epg', `EPG-Cache konnte nicht geladen werden: ${(error as Error).message}`);
    }
  }

  getMeta(): EpgMeta {
    return { ...this.meta };
  }

  getProgramsForChannel(channelId: string): readonly EpgProgram[] {
    return this.programsByChannel.get(channelId) ?? [];
  }

  getNowPlaying(nowSeconds = Math.floor(Date.now() / 1000), limit = 16): EpgSummaryProgram[] {
    const result: EpgSummaryProgram[] = [];
    const channels = this.channelsService.getEnabledChannels().sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    for (const channel of channels) {
      const current = this.programsByChannel.get(channel.id)?.find((program) => program.start <= nowSeconds && program.stop > nowSeconds);
      if (!current) continue;
      result.push({
        channelId: channel.id,
        channelName: channel.name,
        channelNumber: channel.number,
        title: current.title,
        subtitle: current.subtitle,
        description: current.description,
        imageUrl: current.imageUrl,
        start: current.start,
        stop: current.stop,
      });
      if (result.length >= limit) break;
    }
    return result;
  }

  /** Startet die Aktualisierung im Hintergrund; ein laufender Refresh wird geteilt. */
  startRefresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    this.refreshing = this.doRefresh(generation).finally(() => {
      // Nach clearCache() kann bereits eine neue Aktualisierung laufen.
      if (this.generation === generation) {
        this.meta.refreshing = false;
        this.refreshing = null;
      }
    });
    return this.refreshing;
  }

  /** Für Aufrufer, die auf Abschluss warten und Fehler selbst behandeln möchten. */
  async refresh(): Promise<void> {
    return this.startRefresh();
  }

  private getDateParts(nowSeconds: number): { start: number; end: number } {
    const config = this.configStore.get();
    const rawStart = nowSeconds - config.epgPastHours * 3600;
    const rawEnd = nowSeconds + config.epgDays * 86400;
    const start = Math.floor(rawStart / EDGE_ALIGN_SECONDS) * EDGE_ALIGN_SECONDS;
    const end = Math.ceil(rawEnd / EDGE_ALIGN_SECONDS) * EDGE_ALIGN_SECONDS;
    return { start, end };
  }

  private async doRefresh(generation: number): Promise<void> {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { start, end } = this.getDateParts(nowSeconds);
    const chunks: Chunk[] = [];
    for (let cursor = start; cursor < end; cursor += EPG_CHUNK_SECONDS) {
      chunks.push({ start: cursor, end: Math.min(cursor + EPG_CHUNK_SECONDS, end) });
    }

    const eligibleIds = new Set(this.channelsService.getEligibleChannels().map((channel) => channel.id));
    if (eligibleIds.size === 0) {
      this.meta = { ...this.meta, lastError: 'Keine nutzbaren Sender für den EPG vorhanden.' };
      throw new AppError('NO_CHANNELS', 'Es sind noch keine nutzbaren Sender geladen. Bitte zuerst die Senderliste aktualisieren.', 409);
    }

    this.meta.refreshing = true;
    this.meta.progressDone = 0;
    this.meta.progressTotal = chunks.length;
    this.meta.lastError = null;
    this.logger.info('epg', `EPG-Aktualisierung gestartet: ${chunks.length} Zeitfenster für ${eligibleIds.size} Sender.`);
    const startedAt = Date.now();
    const oldPrograms = this.programsByChannel;
    const collected = new Map<string, Map<string, EpgProgram>>();
    const successfulChunks: Chunk[] = [];
    const failedChunks: Chunk[] = [];
    let lastFailure: string | null = null;

    try {
      // Fenster parallel (max. 3 gleichzeitig) laden: Bei 7 Tagen sind das
      // sonst ~34 sequenzielle Abrufe. Ohne gültige Sitzung oder bei vielen
      // Fehlern werden keine neuen Fenster mehr gestartet.
      type ChunkResult = { ok: true; raw: Record<string, RawProgram[]> } | { ok: false; error: unknown };
      const results: Array<ChunkResult | null> = new Array<ChunkResult | null>(chunks.length).fill(null);
      let nextIndex = 0;
      let stopStarting = false;
      let failureCount = 0;
      const worker = async (): Promise<void> => {
        while (nextIndex < chunks.length) {
          if (generation !== this.generation) throw new AppError('ABORTED', 'EPG-Aktualisierung wurde durch Abmelden abgebrochen.', 409);
          if (stopStarting) return;
          const index = nextIndex;
          nextIndex += 1;
          const chunk = chunks[index]!;
          try {
            results[index] = { ok: true, raw: await this.fetchChunkWithRetry(chunk) };
          } catch (error) {
            if (error instanceof AppError && error.code === 'ABORTED') throw error;
            results[index] = { ok: false, error };
            failureCount += 1;
            if (error instanceof AppError && (error.code === 'AUTH_FAILED' || error.code === 'NO_CHANNELS')) {
              // Ohne gültige Sitzung sind weitere Fenster zwecklos.
              stopStarting = true;
            } else if (failureCount >= 8) {
              stopStarting = true;
            }
            this.logger.warn('epg', `Zeitfenster ${chunk.start}–${chunk.end} fehlgeschlagen: ${error instanceof AppError ? error.message : 'Unbekannter Fehler'}`);
          }
          this.meta.progressDone += 1;
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, () => worker()));
      if (stopStarting) this.meta.progressDone = chunks.length;

      for (let index = 0; index < chunks.length; index += 1) {
        const chunk = chunks[index]!;
        const result = results[index];
        if (result?.ok) {
          successfulChunks.push(chunk);
          for (const [cid, programs] of Object.entries(result.raw)) {
            if (!eligibleIds.has(cid)) continue;
            let channelMap = collected.get(cid);
            if (!channelMap) {
              channelMap = new Map();
              collected.set(cid, channelMap);
            }
            for (const rawProgram of programs) {
              if (rawProgram.stop <= start || rawProgram.start >= end) continue;
              const normalized = normalizeProgram(rawProgram);
              if (normalized) channelMap.set(normalized.id, normalized);
            }
          }
        } else {
          failedChunks.push(chunk);
          if (result && !result.ok) {
            lastFailure = result.error instanceof AppError ? result.error.message : 'Unbekannter Fehler beim EPG-Abruf.';
          }
        }
        // Bei 50k+ Sendungen regelmäßig yielding, damit Streams nicht stocken.
        if (index % 3 === 2) await new Promise<void>((resolve) => setImmediate(resolve));
      }

      if (generation !== this.generation) throw new AppError('ABORTED', 'EPG-Aktualisierung wurde durch Abmelden abgebrochen.', 409);

      const complete = failedChunks.length === 0;
      if (successfulChunks.length === 0) {
        throw new AppError(
          'EPG_UNAVAILABLE',
          `EPG konnte nicht geladen werden${lastFailure ? `: ${lastFailure}` : '.'}`,
          502,
          true,
        );
      }

      const next = new Map<string, EpgProgram[]>();
      if (!complete) {
        // Alte Einträge nur in den nicht erfolgreich aktualisierten Zeiträumen behalten.
        for (const [cid, programs] of oldPrograms) {
          if (!eligibleIds.has(cid)) continue;
          const retained = programs.filter(
            (program) =>
              program.stop > nowSeconds - RETENTION_SECONDS &&
              program.start < end &&
              program.stop > start &&
              !successfulChunks.some((chunk) => overlaps(program, chunk)),
          );
          if (retained.length > 0) next.set(cid, retained);
        }
      }
      for (const [cid, programMap] of collected) mergePrograms(next, cid, programMap.values());

      this.programsByChannel = next;
      const counts = this.computeCounts();
      this.meta = {
        ...this.meta,
        fetchedAt: new Date().toISOString(),
        rangeStart: start,
        rangeEnd: end,
        ...counts,
        lastError: complete ? null : `EPG unvollständig: ${failedChunks.length} von ${chunks.length} Zeitfenstern fehlgeschlagen${lastFailure ? ` (${lastFailure})` : ''}.`,
      };
      this.invalidateOutput();
      await this.persistCache(generation);

      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      if (complete) {
        this.logger.info('epg', `EPG aktualisiert: ${counts.programCount} Sendungen in ${counts.channelCount} Sendern (${seconds}s).`);
      } else {
        this.logger.warn('epg', `EPG teilweise aktualisiert: ${counts.programCount} Sendungen, ${failedChunks.length}/${chunks.length} Zeitfenster fehlgeschlagen (${seconds}s).`);
      }
      this.emit('updated');
    } catch (error) {
      if (generation !== this.generation) {
        // Die Sitzung wurde inzwischen abgemeldet; der neue Zustand bleibt unberührt.
        throw error;
      }
      this.meta.lastError = error instanceof AppError ? error.message : 'EPG-Aktualisierung fehlgeschlagen.';
      if (error instanceof AppError && error.code === 'ABORTED') {
        this.logger.info('epg', error.message);
      } else {
        this.logger.warn('epg', this.meta.lastError);
      }
      throw error;
    }
  }

  private async fetchChunkWithRetry(chunk: Chunk): Promise<Record<string, RawProgram[]>> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.adapter.fetchGuide(chunk.start, chunk.end);
      } catch (error) {
        lastError = error;
        if (error instanceof AppError) {
          if (error.code === 'AUTH_FAILED' || error.code === 'ABORTED' || error.code === 'NOT_CONNECTED' || error.code === 'NO_CREDENTIALS') throw error;
          if (error.code === 'DRM_NOT_SUPPORTED' || error.code === 'UNSUPPORTED_STREAM_TYPE') throw error;
        }
        if (attempt < 2) {
          const waitMs = error instanceof AppError && error.retryAfterMs !== undefined
            ? error.retryAfterMs
            : (error instanceof AppError && error.code === 'RATE_LIMITED' ? 4000 : 600) * (attempt + 1);
          await sleep(waitMs);
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('EPG-Abruf fehlgeschlagen.');
  }

  private computeCounts(): { programCount: number; channelCount: number } {
    let programCount = 0;
    let channelCount = 0;
    for (const programs of this.programsByChannel.values()) {
      if (programs.length > 0) {
        channelCount += 1;
        programCount += programs.length;
      }
    }
    return { programCount, channelCount };
  }

  private invalidateOutput(): void {
    this.outputVersion += 1;
    this.xmlCache = null;
    this.outputPromise = null;
    this.gzipPromise = null;
    this.scheduleWarm();
  }

  /** Berechnet XMLTV + gzip im Hintergrund vor, damit Anfragen den Event-Loop nicht blockieren. */
  private scheduleWarm(): void {
    if (this.warmTimer) return;
    this.warmTimer = setTimeout(() => {
      this.warmTimer = null;
      if (this.programsByChannel.size === 0) return;
      if (this.channelsService.getEnabledChannels().length === 0) return;
      void this.getXmltvGzipAsync().catch(() => undefined);
    }, 1200);
    this.warmTimer.unref?.();
  }

  private async persistCache(generation: number): Promise<void> {
    if (generation !== this.generation) return;
    const entries = [...this.programsByChannel.entries()].sort(([a], [b]) => a.localeCompare(b));
    const tmpPath = `${this.cacheFilePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    let handle: Awaited<ReturnType<typeof open>> | null = null;
    try {
      handle = await open(tmpPath, 'w');
      await handle.write(
        `{"version":1,"fetchedAt":${JSON.stringify(this.meta.fetchedAt)},"rangeStart":${JSON.stringify(this.meta.rangeStart)},"rangeEnd":${JSON.stringify(this.meta.rangeEnd)},"programs":[`,
      );
      let first = true;
      for (const [, list] of entries) {
        if (list.length === 0) continue;
        const pieces: string[] = [];
        for (const program of list) {
          pieces.push(`${first ? '' : ','}${JSON.stringify(program)}`);
          first = false;
        }
        await handle.write(pieces.join(''));
        // Speichern in kleinen Schritten, damit Streams weiterlaufen können.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      await handle.write(']}');
      await handle.close();
      handle = null;
      try {
        await rename(tmpPath, this.cacheFilePath);
      } catch {
        await rm(this.cacheFilePath, { force: true });
        await rename(tmpPath, this.cacheFilePath);
      }
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      await rm(tmpPath, { force: true }).catch(() => undefined);
      this.logger.warn('epg', `EPG-Cache konnte nicht gespeichert werden: ${(error as Error).message}`);
    }
  }

  /** Erzeugt XMLTV nur für aktuell aktivierte Sender; das Ergebnis wird gecacht. */
  getXmltv(): Buffer {
    if (this.xmlCache && this.xmlCache.version === this.outputVersion) return this.xmlCache.xml;
    const buffer = this.buildXmltvSyncBuffer();
    this.xmlCache = { version: this.outputVersion, xml: buffer, gzip: null };
    return buffer;
  }

  private buildXmltvSyncBuffer(): Buffer {
    const config = this.configStore.get();
    const channels = this.channelsService.getEnabledChannels();
    const providerName = this.adapter.kind === 'magenta' ? 'MagentaTV' : 'Zattoo';
    const xml = buildXmltv({
      channels,
      programsByChannel: this.programsByChannel,
      timeZone: config.timezone,
      generatedAt: new Date(),
      providerName,
    });
    return Buffer.from(xml, 'utf8');
  }

  getXmltvGzip(): Buffer {
    const xml = this.getXmltv();
    if (this.xmlCache && this.xmlCache.version === this.outputVersion) {
      if (!this.xmlCache.gzip) this.xmlCache.gzip = gzipSync(xml, { level: 6 });
      return this.xmlCache.gzip;
    }
    return gzipSync(xml, { level: 6 });
  }

  /** Asynchrone XMLTV-Erzeugung mit Event-Loop-Yields (für HTTP-Auslieferung). */
  async getXmltvAsync(): Promise<Buffer> {
    return this.buildXmltvBufferAsync();
  }

  private buildXmltvBufferAsync(): Promise<Buffer> {
    const version = this.outputVersion;
    if (this.xmlCache && this.xmlCache.version === version) return Promise.resolve(this.xmlCache.xml);
    if (this.outputPromise && this.outputPromise.version === version) return this.outputPromise.promise;
    const promise = (async () => {
      const config = this.configStore.get();
      const channels = this.channelsService.getEnabledChannels();
      const providerName = this.adapter.kind === 'magenta' ? 'MagentaTV' : 'Zattoo';
      const xml = await buildXmltvAsync({
        channels,
        programsByChannel: this.programsByChannel,
        timeZone: config.timezone,
        generatedAt: new Date(),
        providerName,
      });
      const buffer = Buffer.from(xml, 'utf8');
      if (this.outputVersion === version) this.xmlCache = { version, xml: buffer, gzip: null };
      return buffer;
    })().finally(() => {
      if (this.outputPromise?.version === version) this.outputPromise = null;
    });
    this.outputPromise = { version, promise };
    return promise;
  }

  /** Asynchrone gzip-Erzeugung (CPU-Arbeit im libuv-Threadpool statt auf dem Event-Loop). */
  async getXmltvGzipAsync(): Promise<Buffer> {
    const version = this.outputVersion;
    if (this.xmlCache && this.xmlCache.version === version && this.xmlCache.gzip) return this.xmlCache.gzip;
    if (this.gzipPromise && this.gzipPromise.version === version) return this.gzipPromise.promise;
    const promise = (async () => {
      const xml = await this.buildXmltvBufferAsync();
      if (this.outputVersion === version && this.xmlCache?.version === version && this.xmlCache.gzip) return this.xmlCache.gzip;
      const gz = await gzipAsync(xml, { level: 6 });
      if (this.outputVersion === version) this.xmlCache = { version, xml, gzip: gz };
      return gz;
    })().finally(() => {
      if (this.gzipPromise?.version === version) this.gzipPromise = null;
    });
    this.gzipPromise = { version, promise };
    return promise;
  }

  async clearCache(): Promise<void> {
    this.generation += 1;
    this.programsByChannel = new Map();
    this.meta = emptyMeta();
    this.invalidateOutput();
    this.refreshing = null;
    await rm(this.cacheFilePath, { force: true }).catch(() => undefined);
    this.emit('updated');
  }

  static cachePath(dataDir: string, kind: string): string {
    return `${dataDir.replace(/[\\/]+$/, '')}${process.platform === 'win32' ? '\\' : '/'}epg-${kind}.json`;
  }
}
