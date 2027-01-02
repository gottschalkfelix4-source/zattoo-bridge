import type { Express, NextFunction, Request, Response } from 'express';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { AppConfigSchema, CURRENT_CONFIG_VERSION, SettingsUpdateSchema, type AppConfig, type ConfigStore } from '../config.js';
import type { SourceKind } from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Runtime, SourceContext } from '../runtime.js';
import type { ChannelsService } from '../services/channels-service.js';
import type { EpgService } from '../services/epg-service.js';
import type { StatsService } from '../services/stats-service.js';
import type { JellyfinVodService } from '../services/jellyfin-vod-service.js';
import type { VodItem } from '../domain/vod-types.js';
import type { MagentaAdapter } from '../sources/magenta-adapter.js';
import type { FfmpegRunner } from '../streaming/ffmpeg.js';
import type { DashManifestProxy } from '../streaming/dash-manifest.js';
import type { WidevineService } from '../streaming/widevine.js';
import type { StreamService } from '../streaming/stream-service.js';
import type { TunerManager } from '../streaming/tuners.js';
import type { Logger } from '../util/logger.js';
import { APP_NAME, APP_VERSION } from '../version.js';
import { getBaseUrl, joinUrl } from './base-url.js';
import { RateLimiter } from './rate-limit.js';

/** Quellen-Kontext mit Laufzeit-Wechsel: Alle Getter liefern die aktuelle Quelle. */
export interface ApiSourceContext extends SourceContext {
  readonly magentaAdapter: MagentaAdapter | null;
  switchSource(kind: SourceKind): Promise<void>;
}

export interface SourceInfo {
  kind: SourceKind;
  selected: boolean;
  configured: boolean;
  channelsCachedAt: string | null;
  epgCachedAt: string | null;
}

export interface ApiRouteDeps {
  configStore: ConfigStore;
  source: ApiSourceContext;
  channels: ChannelsService;
  epg: EpgService;
  tuners: TunerManager;
  ffmpeg: FfmpegRunner;
  widevine: WidevineService;
  dashProxy: DashManifestProxy;
  streams: StreamService;
  stats: StatsService;
  jellyfinVod: JellyfinVodService;
  runtime: Runtime;
  logger: Logger;
  sourceInfo: () => Promise<SourceInfo[]>;
}

const ChannelUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  qualityPreference: z.enum(['hd', 'sd', 'best']).nullable().optional(),
}).strict().refine((value) => value.enabled !== undefined || value.qualityPreference !== undefined, 'Keine Änderung angegeben');
const BulkToggleSchema = z.object({ enabled: z.boolean() }).strict();
const BackupRestoreSchema = z.object({ config: z.unknown() }).strict();
const CredentialsSchema = z.object({
  email: z.string().trim().min(2).max(250),
  password: z.string().min(1).max(500),
  otp: z.string().trim().min(1).max(20).optional(),
}).strict();
const OtpRequestSchema = z.object({
  otp: z.string().trim().min(1).max(20).optional(),
}).strict();
const OtpCodeSchema = z.object({
  otp: z.string().trim().min(1).max(20),
}).strict();
const SourceSchema = z.object({
  source: z.enum(['zattoo', 'magenta', 'demo']),
}).strict();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

function providerLabel(kind: SourceKind): string {
  return kind === 'magenta' ? 'MagentaTV' : kind === 'demo' ? 'Demo' : 'Zattoo';
}

function wrap(handler: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ');
    throw new AppError('VALIDATION_ERROR', `Ungültige Eingabe: ${details}`, 400);
  }
  return parsed.data;
}

function m3uAttr(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/"/g, "'").trim();
}

function sanitizedSettings(config: Readonly<ReturnType<ConfigStore['get']>>): Record<string, unknown> {
  return {
    source: config.source,
    friendlyName: config.friendlyName,
    tunerCount: config.tunerCount,
    qualityPreference: config.qualityPreference,
    epgDays: config.epgDays,
    epgPastHours: config.epgPastHours,
    channelQuality: config.channelQuality,
    channelRefreshMinutes: config.channelRefreshMinutes,
    epgRefreshMinutes: config.epgRefreshMinutes,
    timezone: config.timezone,
    publicUrl: config.publicUrl,
    ffmpegPath: config.ffmpegPath,
    providerUrl: config.providerUrl,
    streamStartTimeoutSec: config.streamStartTimeoutSec,
    streamStallTimeoutSec: config.streamStallTimeoutSec,
    deviceId: config.deviceId,
  };
}

export function registerApiRoutes(app: Express, deps: ApiRouteDeps): void {
  const { configStore, source, channels, epg, tuners, ffmpeg, widevine, dashProxy, streams, stats, jellyfinVod, runtime, logger, sourceInfo } = deps;
  const startedAt = new Date().toISOString();
  // Bremst Login-/OTP-Versuche pro Client-IP (Schutz vor Rate-Limits und Durchprobieren).
  const sensitiveLimiter = new RateLimiter(5 * 60_000, 12);
  const guardSensitive = (req: Request): void => {
    const client = (req.ip || req.socket.remoteAddress || 'unbekannt').replace(/^::ffff:/, '');
    const limit = sensitiveLimiter.consume(client);
    if (!limit.allowed) {
      throw new AppError('RATE_LIMITED', 'Zu viele Anmeldeversuche. Bitte in einigen Minuten erneut versuchen.', 429, true, limit.retryAfterMs);
    }
  };

  app.get('/healthz', (_req, res) => {
    // Liveness: Prozess läuft. Für Readiness siehe /readyz.
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, connection: source.adapter.getStatus().state, source: source.kind, version: APP_VERSION });
  });

  app.get('/readyz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const connection = source.adapter.getStatus();
    const ffmpegStatus = ffmpeg.getStatus();
    const ready = connection.state === 'connected' && ffmpegStatus.available;
    res.status(ready ? 200 : 503).json({
      ok: ready,
      connection: connection.state,
      source: source.kind,
      ffmpeg: ffmpegStatus.available,
      version: APP_VERSION,
    });
  });

  app.get('/metrics', (_req, res) => {
    const tunerSummary = tuners.getSummary();
    const channelStats = channels.getStats();
    const epgMeta = epg.getMeta();
    const connection = source.adapter.getStatus();
    const connected = connection.state === 'connected' ? 1 : 0;
    const lines = [
      '# HELP tvproxy_tuners_total Configured tuners',
      '# TYPE tvproxy_tuners_total gauge',
      `tvproxy_tuners_total ${tunerSummary.total}`,
      '# HELP tvproxy_tuners_active Active tuners',
      '# TYPE tvproxy_tuners_active gauge',
      `tvproxy_tuners_active ${tunerSummary.active}`,
      '# HELP tvproxy_streams_started_total Streams started since process start',
      '# TYPE tvproxy_streams_started_total counter',
      `tvproxy_streams_started_total ${tunerSummary.totalStreams}`,
      '# HELP tvproxy_stream_restarts_total Automatic stream restarts',
      '# TYPE tvproxy_stream_restarts_total counter',
      `tvproxy_stream_restarts_total ${tunerSummary.totalRestarts}`,
      '# HELP tvproxy_stream_bytes_total Bytes delivered to clients',
      '# TYPE tvproxy_stream_bytes_total counter',
      `tvproxy_stream_bytes_total ${tunerSummary.totalBytes}`,
      '# HELP tvproxy_channels_enabled Enabled channels',
      '# TYPE tvproxy_channels_enabled gauge',
      `tvproxy_channels_enabled ${channelStats.enabled}`,
      '# HELP tvproxy_epg_programs Cached EPG programmes',
      '# TYPE tvproxy_epg_programs gauge',
      `tvproxy_epg_programs ${epgMeta.programCount}`,
      '# HELP tvproxy_connected Source connection state (1=connected)',
      '# TYPE tvproxy_connected gauge',
      `tvproxy_connected ${connected}`,
      '# HELP tvproxy_ffmpeg_available FFmpeg available (1=yes)',
      '# TYPE tvproxy_ffmpeg_available gauge',
      `tvproxy_ffmpeg_available ${ffmpeg.getStatus().available ? 1 : 0}`,
      '',
    ];
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain; version=0.0.4; charset=utf-8').send(lines.join('\n'));
  });

  async function applyConfigUpdate(before: Readonly<AppConfig>, updated: Readonly<AppConfig>): Promise<void> {
    if (updated.source !== before.source) {
      await source.switchSource(updated.source);
    }
    if (updated.ffmpegPath !== before.ffmpegPath) {
      await ffmpeg.check();
    }
    if (updated.providerUrl !== before.providerUrl && source.kind === 'zattoo') {
      const info = await source.credentials.info();
      if (info.configured) {
        void source.adapter.connect()
          .then(() => runtime.refreshAfterConnect())
          .catch((error) => logger.warn('runtime', `Verbindung nach Provider-Änderung fehlgeschlagen: ${(error as Error).message}`));
      }
    }
    if (updated.epgDays !== before.epgDays || updated.epgPastHours !== before.epgPastHours) {
      if (source.adapter.getStatus().state === 'connected' && channels.getEnabledChannels().length > 0 && !epg.getMeta().refreshing) {
        void epg.startRefresh().catch(() => undefined);
      }
    }
    if (updated.epgRefreshMinutes !== before.epgRefreshMinutes || updated.channelRefreshMinutes !== before.channelRefreshMinutes) {
      runtime.kickSync();
    }
  }

  app.get('/api/status', wrap(async (req, res) => {
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const tunerSummary = tuners.getSummary();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      app: {
        name: APP_NAME,
        version: APP_VERSION,
        source: source.kind,
        demo: source.kind === 'demo',
        startedAt,
      },
      connection: source.adapter.getStatus(),
      credentials: await source.credentials.info(),
      ...(source.magentaAdapter ? { deviceLogin: source.magentaAdapter.getDeviceLoginInfo() } : {}),
      channels: channels.getStats(),
      epg: epg.getMeta(),
      tuners: { ...tunerSummary, items: tuners.list() },
      ffmpeg: ffmpeg.getStatus(),
      nowPlaying: epg.getNowPlaying(Math.floor(Date.now() / 1000), 16),
      sources: await sourceInfo(),
      settings: sanitizedSettings(config),
      urls: {
        base,
        discover: joinUrl(base, 'discover.json'),
        lineup: joinUrl(base, 'lineup.json'),
        lineupStatus: joinUrl(base, 'lineup_status.json'),
        lineupXml: joinUrl(base, 'lineup.xml'),
        deviceXml: joinUrl(base, 'device.xml'),
        epg: joinUrl(base, 'epg.xml'),
        epgGz: joinUrl(base, 'epg.xml.gz'),
        m3u: joinUrl(base, 'playlist.m3u'),
      },
    });
  }));

  app.get('/api/stats', wrap(async (_req, res) => {
    const snapshot = stats.snapshot();
    const appInfo = (snapshot.app ?? {}) as Record<string, unknown>;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...snapshot,
      app: {
        ...appInfo,
        name: APP_NAME,
        version: APP_VERSION,
        source: source.kind,
        demo: source.kind === 'demo',
      },
      connection: source.adapter.getStatus(),
      channels: channels.getStats(),
      epg: epg.getMeta(),
      tuners: { ...tuners.getSummary(), items: tuners.list() },
      ffmpeg: ffmpeg.getStatus(),
      widevine: { configured: widevine.isConfigured() },
      dashProxy: dashProxy.diagnostics(),
      sources: await sourceInfo(),
      settings: {
        tunerCount: configStore.get().tunerCount,
        timezone: configStore.get().timezone,
        streamStallTimeoutSec: configStore.get().streamStallTimeoutSec,
        streamStartTimeoutSec: configStore.get().streamStartTimeoutSec,
      },
    });
  }));

  app.get('/api/channels', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: channels.getChannels(), stats: channels.getStats() });
  });

  app.patch('/api/channels/:id', wrap(async (req, res) => {
    const body = validate(ChannelUpdateSchema, req.body);
    const id = String(req.params.id ?? '');
    if (body.enabled !== undefined) await channels.setEnabled(id, body.enabled);
    if (body.qualityPreference !== undefined) await channels.setChannelQuality(id, body.qualityPreference);
    res.json({ channel: channels.getChannelById(id), stats: channels.getStats() });
  }));

  app.post('/api/channels/:id/test', wrap(async (req, res) => {
    const channel = channels.getChannelById(String(req.params.id ?? ''));
    if (!channel) throw new AppError('CHANNEL_NOT_FOUND', 'Sender nicht gefunden.', 404);
    const result = await streams.probe(channel);
    res.json(result);
  }));

  app.post('/api/channels/bulk', wrap(async (req, res) => {
    const body = validate(BulkToggleSchema, req.body);
    await channels.setAllEnabled(body.enabled);
    res.json({ stats: channels.getStats() });
  }));

  app.post('/api/channels/refresh', wrap(async (_req, res) => {
    if (source.adapter.getStatus().state !== 'connected') {
      throw new AppError('NOT_CONNECTED', `${providerLabel(source.kind)} ist nicht verbunden. Bitte zuerst Zugangsdaten speichern bzw. Verbindung testen.`, 409);
    }
    await channels.refresh();
    runtime.kickSync();
    res.json({ stats: channels.getStats() });
  }));

  app.post('/api/epg/refresh', wrap(async (_req, res) => {
    if (source.adapter.getStatus().state !== 'connected') {
      throw new AppError('NOT_CONNECTED', `${providerLabel(source.kind)} ist nicht verbunden. Bitte zuerst Zugangsdaten speichern bzw. Verbindung testen.`, 409);
    }
    if (channels.getEnabledChannels().length === 0) {
      throw new AppError('NO_CHANNELS', 'Es sind keine Sender aktiviert. Bitte zuerst Sender auswählen.', 409);
    }
    const meta = epg.getMeta();
    if (meta.refreshing) {
      res.status(202).json({ started: true, alreadyRunning: true });
      return;
    }
    void epg.startRefresh().catch(() => undefined);
    res.status(202).json({ started: true });
  }));

  app.get('/api/logs', (req, res) => {
    const requested = Number(req.query.limit ?? 80);
    const limit = Number.isFinite(requested) ? Math.max(1, Math.min(250, Math.floor(requested))) : 80;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: logger.recent(limit) });
  });

  app.get('/api/logs/download', wrap(async (_req, res) => {
    let content = '';
    if (logger.logFilePath) {
      content = await readFile(logger.logFilePath, 'utf8').catch(() => '');
    }
    if (!content) content = logger.text();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="tvproxy.log"');
    res.send(content);
  }));

  app.get('/api/backup', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'attachment; filename="tvproxy-backup.json"');
    res.type('application/json; charset=utf-8').send(JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      config: configStore.get(),
    }, null, 2));
  });

  app.post('/api/source', wrap(async (req, res) => {
    const body = validate(SourceSchema, req.body);
    if (body.source === source.kind) {
      res.json({ ok: true, source: body.source, connection: source.adapter.getStatus(), channels: channels.getStats(), epg: epg.getMeta() });
      return;
    }
    // Erst wechseln, dann persistieren – schlägt der Wechsel fehl, bleibt die alte Quelle aktiv.
    await source.switchSource(body.source);
    await configStore.updateSettings({ source: body.source });
    res.json({
      ok: true,
      source: body.source,
      connection: source.adapter.getStatus(),
      channels: channels.getStats(),
      epg: epg.getMeta(),
    });
  }));

  app.patch('/api/settings', wrap(async (req, res) => {
    const patch = validate(SettingsUpdateSchema, req.body ?? {});
    const before = configStore.get();
    const updated = await configStore.updateSettings(patch);
    await applyConfigUpdate(before, updated);

    res.json({
      settings: sanitizedSettings(updated),
      channels: channels.getStats(),
      tuners: tuners.getSummary(),
      ffmpeg: ffmpeg.getStatus(),
    });
  }));

  app.post('/api/backup/restore', wrap(async (req, res) => {
    const body = validate(BackupRestoreSchema, req.body ?? {});
    const parsed = AppConfigSchema.safeParse({ ...(body.config as Record<string, unknown>), version: CURRENT_CONFIG_VERSION });
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`).join('; ');
      throw new AppError('VALIDATION_ERROR', `Ungültige Sicherung: ${details}`, 400);
    }
    const before = configStore.get();
    const updated = await configStore.update(parsed.data);
    await applyConfigUpdate(before, updated);
    res.json({
      ok: true,
      settings: sanitizedSettings(updated),
      channels: channels.getStats(),
      tuners: tuners.getSummary(),
      ffmpeg: ffmpeg.getStatus(),
    });
  }));

  app.post('/api/credentials', wrap(async (req, res) => {
    if (source.kind === 'demo') {
      throw new AppError('DEMO_MODE', 'Im Demo-Modus werden keine Zugangsdaten benötigt.', 400);
    }
    guardSensitive(req);
    const body = validate(CredentialsSchema, req.body);
    try {
      await source.credentials.save(body);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENV_CREDENTIALS') throw new AppError('ENV_CREDENTIALS', (error as Error).message, 409);
      throw new AppError('CREDENTIAL_STORE', (error as Error).message, 500);
    }
    await source.adapter.connect({ otp: body.otp });
    await runtime.refreshAfterConnect();
    res.json({
      ok: true,
      connection: source.adapter.getStatus(),
      channels: channels.getStats(),
      epg: epg.getMeta(),
    });
  }));

  app.post('/api/credentials/otp', wrap(async (req, res) => {
    if (source.kind === 'demo') {
      throw new AppError('DEMO_MODE', 'Im Demo-Modus wird kein Bestätigungscode benötigt.', 400);
    }
    guardSensitive(req);
    const info = await source.credentials.info();
    if (!info.configured) {
      throw new AppError('NO_CREDENTIALS', 'Es sind keine Zugangsdaten gespeichert.', 400);
    }
    const body = validate(OtpCodeSchema, req.body);
    await source.adapter.connect({ otp: body.otp });
    await runtime.refreshAfterConnect();
    res.json({
      ok: true,
      connection: source.adapter.getStatus(),
      channels: channels.getStats(),
      epg: epg.getMeta(),
    });
  }));

  function requireMagentaAdapter(): MagentaAdapter {
    if (!source.magentaAdapter) {
      throw new AppError('WRONG_SOURCE', 'Der Geräte-Login ist nur bei der Quelle MagentaTV verfügbar.', 409);
    }
    return source.magentaAdapter;
  }

  app.post('/api/connection/device/start', wrap(async (req, res) => {
    guardSensitive(req);
    const info = await requireMagentaAdapter().startDeviceLogin();
    res.json({ ok: true, deviceLogin: info, connection: source.adapter.getStatus() });
  }));

  app.get('/api/connection/device/status', wrap(async (_req, res) => {
    const info = await requireMagentaAdapter().pollDeviceLogin();
    if (info.status === 'completed') runtime.kickSync();
    res.json({ deviceLogin: info, connection: source.adapter.getStatus() });
  }));

  app.post('/api/connection/device/cancel', wrap(async (_req, res) => {
    const info = requireMagentaAdapter().cancelDeviceLogin();
    res.json({ ok: true, deviceLogin: info, connection: source.adapter.getStatus() });
  }));

  app.post('/api/connection/test', wrap(async (req, res) => {
    if (source.kind === 'demo') {
      res.json({ ok: true, connection: source.adapter.getStatus() });
      return;
    }
    guardSensitive(req);
    const info = await source.credentials.info();
    if (!info.configured) {
      throw new AppError('NO_CREDENTIALS', `Es sind keine ${providerLabel(source.kind)}-Zugangsdaten gespeichert.`, 400);
    }
    const body = validate(OtpRequestSchema, req.body ?? {});
    await source.adapter.connect({ otp: body.otp });
    runtime.kickSync();
    res.json({ ok: true, connection: source.adapter.getStatus() });
  }));

  app.delete('/api/credentials', wrap(async (_req, res) => {
    if (source.kind === 'demo') {
      throw new AppError('DEMO_MODE', 'Im Demo-Modus gibt es keine Zugangsdaten.', 400);
    }
    try {
      await source.credentials.clear();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENV_CREDENTIALS') {
        throw new AppError('ENV_CREDENTIALS', 'Zugangsdaten werden über Umgebungsvariablen vorgegeben und können nicht in der App gelöscht werden.', 409);
      }
      throw error;
    }
    tuners.stopAll();
    await source.adapter.disconnect();
    await Promise.all([channels.clearCache(), epg.clearCache()]);
    runtime.resetTimers();
    logger.info('runtime', 'Zugangsdaten gelöscht und lokale Caches geleert.');
    res.json({ ok: true });
  }));

  app.delete('/api/tuners/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new AppError('VALIDATION_ERROR', 'Ungültige Tuner-ID.', 400);
    }
    const stopped = tuners.stopTuner(id);
    res.json({ ok: true, stopped });
  });

  app.get('/api/vod', wrap(async (_req, res) => {
    const catalog = await requireMagentaAdapter().fetchVodCatalog();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, catalog });
  }));

  // Temporärer Diagnose-Endpunkt für den VOD-Login mit gespeicherten Zugangsdaten.
  app.get('/api/vod/credentials', wrap(async (req, res) => {
    guardSensitive(req);
    requireMagentaAdapter();
    const credentials = await source.credentials.get();
    if (!credentials) throw new AppError('NO_CREDENTIALS', 'Keine MagentaTV-Zugangsdaten gespeichert.', 401);
    res.json({ ok: true, credentials });
  }));

  app.post('/api/vod/login', wrap(async (req, res) => {
    guardSensitive(req);
    const adapter = requireMagentaAdapter();
    const body = validate(CredentialsSchema, req.body ?? {});
    try {
      await source.credentials.save({ email: body.email, password: body.password });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENV_CREDENTIALS') throw error;
    }
    await adapter.loginVod(body.email, body.password);
    res.json({ ok: true, configured: true, email: body.email });
  }));

  app.post('/api/vod/jellyfin/export', wrap(async (req, res) => {
    const result = await jellyfinVod.exportLibrary(getBaseUrl(req, configStore.get()));
    res.json({ ok: true, ...result });
  }));

  // Jellyfin liest diese URL direkt aus einer STRM-Datei und kann kein API-Token senden.
  app.get('/stream/vod/:itemId', wrap(async (req, res) => {
    const itemId = validate(z.string().min(1).max(300), req.params.itemId);
    const player = req.query.player;
    const playerUrl = validate(z.string().url().max(4000).optional(), typeof player === 'string' ? player : undefined);
    const item: VodItem = { id: itemId, title: itemId, mediaType: 'movie', category: 'Magenta Mediathek', ...(playerUrl ? { playerUrl } : {}) };
    await streams.handleVod(req, res, item);
  }));

  // XMLTV / M3U für Medienserver (asynchron erzeugt, damit Streams nicht blockieren)
  app.get(['/epg.xml', '/xmltv.xml', '/guide.xml'], wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    if (req.acceptsEncodings('gzip') === 'gzip' || /\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''))) {
      res.setHeader('Content-Encoding', 'gzip');
      res.send(await epg.getXmltvGzipAsync());
      return;
    }
    res.send(await epg.getXmltvAsync());
  }));

  app.get(['/epg.xml.gz', '/xmltv.xml.gz', '/guide.xml.gz'], wrap(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', 'inline; filename="epg.xml.gz"');
    res.send(await epg.getXmltvGzipAsync());
  }));

  app.get('/playlist.m3u', (req, res) => {
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const lines = ['#EXTM3U'];
    for (const channel of channels.getEnabledChannels().sort((a, b) => (a.number ?? 0) - (b.number ?? 0))) {
      const attrs = [
        `tvg-id="${m3uAttr(channel.id)}"`,
        `tvg-name="${m3uAttr(channel.name)}"`,
        channel.number !== null ? `tvg-chno="${channel.number}"` : null,
        channel.logoUrl ? `tvg-logo="${m3uAttr(channel.logoUrl)}"` : null,
        `group-title="${m3uAttr(channel.group)}"`,
      ].filter((entry): entry is string => entry !== null).join(' ');
      lines.push(`#EXTINF:-1 ${attrs},${channel.name.replace(/[\r\n]+/g, ' ')}`);
      lines.push(joinUrl(base, `auto/v${channel.number}`));
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    res.send(`${lines.join('\n')}\n`);
  });
}
