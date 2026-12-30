import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { SettingsUpdateSchema, type ConfigStore } from '../config.js';
import { AppError } from '../errors.js';
import type { Runtime } from '../runtime.js';
import type { CredentialStore } from '../security/secret-box.js';
import type { ChannelsService } from '../services/channels-service.js';
import type { EpgService } from '../services/epg-service.js';
import type { SourceAdapter } from '../sources/types.js';
import type { MagentaAdapter } from '../sources/magenta-adapter.js';
import type { FfmpegRunner } from '../streaming/ffmpeg.js';
import type { TunerManager } from '../streaming/tuners.js';
import type { Logger } from '../util/logger.js';
import { APP_NAME, APP_VERSION } from '../version.js';
import { getBaseUrl, joinUrl } from './base-url.js';

export interface ApiRouteDeps {
  configStore: ConfigStore;
  credentials: CredentialStore;
  adapter: SourceAdapter;
  channels: ChannelsService;
  epg: EpgService;
  tuners: TunerManager;
  ffmpeg: FfmpegRunner;
  runtime: Runtime;
  logger: Logger;
  sourceKind: 'zattoo' | 'magenta' | 'demo';
}

const ChannelToggleSchema = z.object({ enabled: z.boolean() }).strict();
const BulkToggleSchema = z.object({ enabled: z.boolean() }).strict();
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

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

function providerLabel(kind: 'zattoo' | 'magenta' | 'demo'): string {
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
    friendlyName: config.friendlyName,
    tunerCount: config.tunerCount,
    qualityPreference: config.qualityPreference,
    epgDays: config.epgDays,
    epgPastHours: config.epgPastHours,
    channelRefreshMinutes: config.channelRefreshMinutes,
    epgRefreshMinutes: config.epgRefreshMinutes,
    timezone: config.timezone,
    publicUrl: config.publicUrl,
    ffmpegPath: config.ffmpegPath,
    providerUrl: config.providerUrl,
    streamStartTimeoutSec: config.streamStartTimeoutSec,
    deviceId: config.deviceId,
  };
}

export function registerApiRoutes(app: Express, deps: ApiRouteDeps): void {
  const { configStore, credentials, adapter, channels, epg, tuners, ffmpeg, runtime, logger, sourceKind } = deps;
  const magentaAdapter = sourceKind === 'magenta' ? (adapter as MagentaAdapter) : null;
  const startedAt = new Date().toISOString();

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, connection: adapter.getStatus().state, source: sourceKind, version: APP_VERSION });
  });

  app.get('/api/status', wrap(async (req, res) => {
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const tunerSummary = tuners.getSummary();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      app: {
        name: APP_NAME,
        version: APP_VERSION,
        source: sourceKind,
        demo: sourceKind === 'demo',
        startedAt,
      },
      connection: adapter.getStatus(),
      credentials: await credentials.info(),
      ...(magentaAdapter ? { deviceLogin: magentaAdapter.getDeviceLoginInfo() } : {}),
      channels: channels.getStats(),
      epg: epg.getMeta(),
      tuners: { ...tunerSummary, items: tuners.list() },
      ffmpeg: ffmpeg.getStatus(),
      nowPlaying: epg.getNowPlaying(Math.floor(Date.now() / 1000), 16),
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

  app.get('/api/channels', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: channels.getChannels(), stats: channels.getStats() });
  });

  app.patch('/api/channels/:id', wrap(async (req, res) => {
    const body = validate(ChannelToggleSchema, req.body);
    const channel = await channels.setEnabled(String(req.params.id ?? ''), body.enabled);
    res.json({ channel, stats: channels.getStats() });
  }));

  app.post('/api/channels/bulk', wrap(async (req, res) => {
    const body = validate(BulkToggleSchema, req.body);
    await channels.setAllEnabled(body.enabled);
    res.json({ stats: channels.getStats() });
  }));

  app.post('/api/channels/refresh', wrap(async (_req, res) => {
    if (adapter.getStatus().state !== 'connected') {
      throw new AppError('NOT_CONNECTED', `${providerLabel(sourceKind)} ist nicht verbunden. Bitte zuerst Zugangsdaten speichern bzw. Verbindung testen.`, 409);
    }
    await channels.refresh();
    runtime.kickSync();
    res.json({ stats: channels.getStats() });
  }));

  app.post('/api/epg/refresh', wrap(async (_req, res) => {
    if (adapter.getStatus().state !== 'connected') {
      throw new AppError('NOT_CONNECTED', `${providerLabel(sourceKind)} ist nicht verbunden. Bitte zuerst Zugangsdaten speichern bzw. Verbindung testen.`, 409);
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

  app.patch('/api/settings', wrap(async (req, res) => {
    const patch = validate(SettingsUpdateSchema, req.body ?? {});
    const before = configStore.get();
    const updated = await configStore.updateSettings(patch);

    if (updated.ffmpegPath !== before.ffmpegPath) {
      await ffmpeg.check();
    }
    if (updated.providerUrl !== before.providerUrl && sourceKind === 'zattoo') {
      const info = await credentials.info();
      if (info.configured) {
        void adapter.connect()
          .then(() => runtime.refreshAfterConnect())
          .catch((error) => logger.warn('runtime', `Verbindung nach Provider-Änderung fehlgeschlagen: ${(error as Error).message}`));
      }
    }
    if (updated.epgDays !== before.epgDays || updated.epgPastHours !== before.epgPastHours) {
      if (adapter.getStatus().state === 'connected' && channels.getEnabledChannels().length > 0 && !epg.getMeta().refreshing) {
        void epg.startRefresh().catch(() => undefined);
      }
    }
    if (updated.epgRefreshMinutes !== before.epgRefreshMinutes || updated.channelRefreshMinutes !== before.channelRefreshMinutes) {
      runtime.kickSync();
    }

    res.json({
      settings: sanitizedSettings(updated),
      channels: channels.getStats(),
      tuners: tuners.getSummary(),
      ffmpeg: ffmpeg.getStatus(),
    });
  }));

  app.post('/api/credentials', wrap(async (req, res) => {
    if (sourceKind === 'demo') {
      throw new AppError('DEMO_MODE', 'Im Demo-Modus werden keine Zugangsdaten benötigt.', 400);
    }
    const body = validate(CredentialsSchema, req.body);
    try {
      await credentials.save(body);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENV_CREDENTIALS') throw new AppError('ENV_CREDENTIALS', (error as Error).message, 409);
      throw new AppError('CREDENTIAL_STORE', (error as Error).message, 500);
    }
    await adapter.connect({ otp: body.otp });
    await runtime.refreshAfterConnect();
    res.json({
      ok: true,
      connection: adapter.getStatus(),
      channels: channels.getStats(),
      epg: epg.getMeta(),
    });
  }));

  app.post('/api/credentials/otp', wrap(async (req, res) => {
    if (sourceKind === 'demo') {
      throw new AppError('DEMO_MODE', 'Im Demo-Modus wird kein Bestätigungscode benötigt.', 400);
    }
    const info = await credentials.info();
    if (!info.configured) {
      throw new AppError('NO_CREDENTIALS', 'Es sind keine Zugangsdaten gespeichert.', 400);
    }
    const body = validate(OtpCodeSchema, req.body);
    await adapter.connect({ otp: body.otp });
    await runtime.refreshAfterConnect();
    res.json({
      ok: true,
      connection: adapter.getStatus(),
      channels: channels.getStats(),
      epg: epg.getMeta(),
    });
  }));

  if (magentaAdapter) {
    app.post('/api/connection/device/start', wrap(async (_req, res) => {
      const info = await magentaAdapter.startDeviceLogin();
      res.json({ ok: true, deviceLogin: info, connection: adapter.getStatus() });
    }));

    app.get('/api/connection/device/status', wrap(async (_req, res) => {
      const info = await magentaAdapter.pollDeviceLogin();
      if (info.status === 'completed') runtime.kickSync();
      res.json({ deviceLogin: info, connection: adapter.getStatus() });
    }));

    app.post('/api/connection/device/cancel', wrap(async (_req, res) => {
      const info = magentaAdapter.cancelDeviceLogin();
      res.json({ ok: true, deviceLogin: info, connection: adapter.getStatus() });
    }));
  }

  app.post('/api/connection/test', wrap(async (req, res) => {
    if (sourceKind === 'demo') {
      res.json({ ok: true, connection: adapter.getStatus() });
      return;
    }
    const info = await credentials.info();
    if (!info.configured) {
      throw new AppError('NO_CREDENTIALS', `Es sind keine ${providerLabel(sourceKind)}-Zugangsdaten gespeichert.`, 400);
    }
    const body = validate(OtpRequestSchema, req.body ?? {});
    await adapter.connect({ otp: body.otp });
    runtime.kickSync();
    res.json({ ok: true, connection: adapter.getStatus() });
  }));

  app.delete('/api/credentials', wrap(async (_req, res) => {
    if (sourceKind === 'demo') {
      throw new AppError('DEMO_MODE', 'Im Demo-Modus gibt es keine Zugangsdaten.', 400);
    }
    try {
      await credentials.clear();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENV_CREDENTIALS') {
        throw new AppError('ENV_CREDENTIALS', 'Zugangsdaten werden über Umgebungsvariablen vorgegeben und können nicht in der App gelöscht werden.', 409);
      }
      throw error;
    }
    tuners.stopAll();
    await adapter.disconnect();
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

  // XMLTV / M3U für Medienserver
  const sendXml = (req: Request, res: Response): void => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    if (req.acceptsEncodings('gzip') === 'gzip' || /\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''))) {
      res.setHeader('Content-Encoding', 'gzip');
      res.send(epg.getXmltvGzip());
      return;
    }
    res.send(epg.getXmltv());
  };
  app.get(['/epg.xml', '/xmltv.xml', '/guide.xml'], sendXml);

  const sendXmlGz = (_req: Request, res: Response): void => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', 'inline; filename="epg.xml.gz"');
    res.send(epg.getXmltvGzip());
  };
  app.get(['/epg.xml.gz', '/xmltv.xml.gz', '/guide.xml.gz'], sendXmlGz);

  app.get('/playlist.m3u', (req, res) => {
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const lines = ['#EXTM3U'];
    for (const channel of channels.getEnabledChannels().sort((a, b) => (a.number ?? 0) - (b.number ?? 0))) {
      const attrs = [
        `tvg-id="${m3uAttr(channel.id)}"`,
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
