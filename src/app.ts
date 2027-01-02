import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore } from './config.js';
import { AppError, errorToPublic } from './errors.js';
import { registerApiRoutes } from './http/api-routes.js';
import { registerHdhrRoutes } from './http/hdhr-routes.js';
import { RateLimiter } from './http/rate-limit.js';
import { DiscoveryResponder } from './http/discovery.js';
import { firstLanIPv4 } from './http/base-url.js';
import { Runtime, type SourceContext } from './runtime.js';
import { CredentialStore, MagentaSessionStore, MagentaVodSessionStore, SecretBox } from './security/secret-box.js';
import { ChannelsService } from './services/channels-service.js';
import { EpgService } from './services/epg-service.js';
import { StatsService } from './services/stats-service.js';
import { JellyfinVodService } from './services/jellyfin-vod-service.js';
import { DemoAdapter } from './sources/demo-adapter.js';
import type { SourceKind } from './domain/types.js';
import type { SourceAdapter } from './sources/types.js';
import { MagentaAdapter } from './sources/magenta-adapter.js';
import { ZattooAdapter } from './sources/zattoo-adapter.js';
import { DEFAULT_APP_VERSION } from './sources/zattoo-client.js';
import { FfmpegRunner } from './streaming/ffmpeg.js';
import { StreamService } from './streaming/stream-service.js';
import { TunerManager } from './streaming/tuners.js';
import { FairPlayProxy } from './streaming/fairplay.js';
import { DashManifestProxy } from './streaming/dash-manifest.js';
import { WidevineService } from './streaming/widevine.js';
import { Logger, redactSensitive } from './util/logger.js';
import { APP_NAME, APP_VERSION } from './version.js';

export interface CreateApplicationOptions {
  dataDir: string;
  /** Startwert: `TVPROXY_SOURCE`. Eine in `config.json` gespeicherte Quelle gewinnt. */
  source?: SourceKind;
  env?: NodeJS.ProcessEnv;
  logger?: Logger;
  publicDir?: string;
}

export interface ApplicationInstance {
  app: Express;
  runtime: Runtime;
  configStore: ConfigStore;
  /** Aktueller Credential-Store der gewählten Quelle (ändert sich beim Quellenwechsel). */
  readonly credentials: CredentialStore;
  /** Aktueller Adapter der gewählten Quelle (ändert sich beim Quellenwechsel). */
  readonly adapter: SourceAdapter;
  channels: ChannelsService;
  epg: EpgService;
  stats: StatsService;
  tuners: TunerManager;
  ffmpeg: FfmpegRunner;
  widevine: WidevineService;
  fairplay: FairPlayProxy;
  dashProxy: DashManifestProxy;
  discovery: DiscoveryResponder;
  logger: Logger;
  dataDir: string;
  sourceKind: SourceKind;
  /** Wechselt die Quelle (zattoo/magenta/demo) zur Laufzeit, ohne Neustart. */
  switchSource: (kind: SourceKind) => Promise<void>;
}

interface AdapterBundle {
  kind: SourceKind;
  adapter: SourceAdapter;
  credentials: CredentialStore;
  magentaAdapter: MagentaAdapter | null;
}

function defaultPublicDir(): string {
  const local = fileURLToPath(new URL('../public/', import.meta.url));
  if (existsSync(path.join(local, 'index.html'))) return local;
  // Fallback für einen Start aus einem anderen Arbeitsverzeichnis.
  return path.resolve(process.cwd(), 'public');
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  next();
}

export async function createApplication(options: CreateApplicationOptions): Promise<ApplicationInstance> {
  const env = options.env ?? process.env;
  const logger = options.logger ?? new Logger();
  const dataDir = path.resolve(options.dataDir);
  await mkdir(dataDir, { recursive: true });
  if (env.TVPROXY_LOG_FILE !== '0' && !logger.logFilePath) {
    logger.attachFile(path.join(dataDir, 'tvproxy.log'));
  }
  const requestedSource: SourceKind = options.source ?? 'zattoo';

  // Persistierte Quelle (aus der Oberfläche gewählt) schlägt den Startwert.
  const configStore = await ConfigStore.load(dataDir, requestedSource);
  const box = await SecretBox.open(dataDir, env.TVPROXY_MASTER_KEY);

  const widevine = new WidevineService({ dataDir, env, logger });
  const fairplay = new FairPlayProxy(logger);
  // Live-DASH-Proxy (statisches Manifest + Warten auf Segmentverfügbarkeit) ist der
  // Standardweg für DASH-Streams; per TVPROXY_DASH_PROXY=0 abschaltbar (dann
  // Original-URL + `-re`).
  const dashProxy = new DashManifestProxy(logger, env.TVPROXY_DASH_PROXY !== '0');
  if (dashProxy.active) {
    logger.info('dash', 'Live-DASH-Proxy aktiv (statisches Manifest, verfügbare Segmente ohne Byte-Bremse).');
  }
  if (widevine.isConfigured()) {
    logger.info('widevine', `Widevine-Entschlüsselung aktiv (CDM: ${path.basename(widevine.deviceFile)}).`);
  } else {
    logger.info('widevine', 'Kein Widevine-CDM gefunden (data/widevine.wvd); DRM-Sender sind nicht abspielbar.');
  }

  const magentaSession = new MagentaSessionStore(dataDir, box);
  const magentaVodSession = new MagentaVodSessionStore(dataDir, box);

  function buildCredentialStore(kind: SourceKind): CredentialStore {
    if (kind === 'zattoo') return new CredentialStore(dataDir, box, env);
    if (kind === 'magenta') {
      // MagentaTV 2.0 meldet sich per Gerätecode an und speichert ein
      // Refresh-Token (magenta-session.enc) – kein E-Mail/Passwort-Store.
      return new CredentialStore(dataDir, box, {}, {
        fileName: 'credentials-magenta.enc',
        envEmailVar: 'TVPROXY_MAGENTA_EMAIL',
        envPasswordVar: 'TVPROXY_MAGENTA_PASSWORD',
      });
    }
    return new CredentialStore(dataDir, box, {}, {
      fileName: 'credentials-demo.enc',
      envEmailVar: 'TVPROXY_DEMO_EMAIL',
      envPasswordVar: 'TVPROXY_DEMO_PASSWORD',
    });
  }

  function buildBundle(kind: SourceKind): AdapterBundle {
    const credentials = buildCredentialStore(kind);
    if (kind === 'demo') {
      return { kind, adapter: new DemoAdapter(), credentials, magentaAdapter: null };
    }
    if (kind === 'magenta') {
      const magentaAdapter = new MagentaAdapter({
        logger,
        widevine,
        loadSession: () => magentaSession.load(),
        saveSession: (session) => (session ? magentaSession.save(session) : magentaSession.clear()),
        deviceId: configStore.get().deviceId,
        getCredentials: () => credentials.get(),
        loadVodSession: () => magentaVodSession.load(),
        saveVodSession: (session) => magentaVodSession.save(session),
      });
      return { kind, adapter: magentaAdapter, credentials, magentaAdapter };
    }
    return {
      kind,
      adapter: new ZattooAdapter({
        getCredentials: () => credentials.get(),
        getBaseUrl: () => configStore.get().providerUrl,
        appVersion: env.ZATTOO_APP_VERSION?.trim() || DEFAULT_APP_VERSION,
        logger,
        widevine,
        fairplay,
      }),
      credentials,
      magentaAdapter: null,
    };
  }

  let currentKind: SourceKind = configStore.get().source;
  let currentBundle: AdapterBundle = buildBundle(currentKind);

  // Dynamische Quelle: Routen und Runtime lesen die Werte bei jedem Aufruf neu,
  // sodass ein Quellenwechsel ohne Neu-Registrierung wirkt.
  const sourceContext: SourceContext & {
    readonly magentaAdapter: MagentaAdapter | null;
    switchSource: (kind: SourceKind) => Promise<void>;
  } = {
    get kind() { return currentKind; },
    get adapter() { return currentBundle.adapter; },
    get credentials() { return currentBundle.credentials; },
    get magentaAdapter() { return currentBundle.magentaAdapter; },
    // Wird unten zugewiesen, sobald alle Services existieren.
    switchSource: () => Promise.reject(new Error('Quellenwechsel noch nicht bereit.')),
  };

  const jellyfinVod = new JellyfinVodService({
    dataDir,
    getAdapter: () => sourceContext.magentaAdapter,
    logger,
  });

  const tuners = new TunerManager(configStore.get().tunerCount);
  const channels = new ChannelsService(
    currentBundle.adapter,
    configStore,
    logger,
    ChannelsService.cachePath(dataDir, currentKind),
  );
  const epg = new EpgService(
    currentBundle.adapter,
    configStore,
    channels,
    logger,
    EpgService.cachePath(dataDir, currentKind),
  );
  const ffmpeg = new FfmpegRunner(() => configStore.get().ffmpegPath, logger);
  const streams = new StreamService(tuners, currentBundle.adapter, ffmpeg, configStore, logger, dashProxy);
  const stats = new StatsService(tuners, logger, StatsService.cachePath(dataDir));
  const runtime = new Runtime({ configStore, source: sourceContext, channels, epg, ffmpeg, tuners, stats, logger });
  const discovery = new DiscoveryResponder(() => {
    const config = configStore.get();
    const port = env.PORT?.trim() || '8300';
    return {
      deviceId: config.deviceId,
      tunerCount: tuners.getTunerCount(),
      baseUrl: config.publicUrl || `http://${firstLanIPv4() ?? 'localhost'}:${port}`,
    };
  }, logger);
  if (env.TVPROXY_DISCOVERY === '1') {
    const discoveryPort = Number(env.TVPROXY_DISCOVERY_PORT ?? 65001);
    discovery.start(Number.isInteger(discoveryPort) && discoveryPort > 0 && discoveryPort <= 65535 ? discoveryPort : 65001);
  }

  configStore.on('changed', ({ changedKeys, config }) => {
    if (changedKeys.includes('tunerCount')) tuners.setTunerCount(config.tunerCount);
  });

  let switching = false;
  async function switchSource(kind: SourceKind): Promise<void> {
    if (kind === currentKind) return;
    if (switching) throw new AppError('SOURCE_SWITCH_BUSY', 'Ein Quellenwechsel läuft bereits.', 409);
    switching = true;
    try {
      const previous = currentBundle;
      tuners.stopAll();
      // suspend() behält gespeicherte Anmeldedaten (MagentaTV-Sitzung),
      // disconnect() ist für Zattoo/Demo gleichwertig.
      await (previous.adapter.suspend?.() ?? previous.adapter.disconnect()).catch(() => undefined);
      const next = buildBundle(kind);
      currentKind = kind;
      currentBundle = next;
      restartVodSync();
      streams.setAdapter(next.adapter);
      await channels.switchSource(next.adapter, ChannelsService.cachePath(dataDir, kind));
      await epg.switchSource(next.adapter, EpgService.cachePath(dataDir, kind));
      runtime.resetTimers();
      logger.info('runtime', `Quelle gewechselt: ${kind}.`);
      try {
        await next.adapter.init();
      } catch (error) {
        logger.warn('runtime', `Initialisierung der Quelle ${kind} fehlgeschlagen: ${(error as Error).message}`);
      }
      if (next.adapter.getStatus().state === 'connected') {
        await runtime.refreshAfterConnect().catch((error) => {
          logger.warn('runtime', `Synchronisation nach Quellenwechsel fehlgeschlagen: ${(error as Error).message}`);
        });
      }
    } finally {
      switching = false;
    }
  }
  sourceContext.switchSource = switchSource;

  let vodSyncTimer: NodeJS.Timeout | null = null;
  let vodSyncRunning = false;

  function vodSyncIntervalMs(): number {
    const configured = Number(env.TVPROXY_VOD_SYNC_INTERVAL_MINUTES?.trim());
    const minutes = Number.isFinite(configured)
      ? Math.min(1440, Math.max(5, Math.trunc(configured)))
      : 60;
    return minutes * 60_000;
  }

  function vodSyncBaseUrl(): string {
    const config = configStore.get();
    if (config.publicUrl) return config.publicUrl;
    const port = env.PORT?.trim() || '8300';
    return `http://${firstLanIPv4() ?? 'localhost'}:${port}`;
  }

  async function runVodSync(): Promise<void> {
    if (currentKind !== 'magenta' || vodSyncRunning) return;
    vodSyncRunning = true;
    try {
      const result = await jellyfinVod.exportLibrary(vodSyncBaseUrl());
      logger.info('runtime', `Automatischer VOD-Sync: ${result.fileCount} STRM-Dateien, ${result.removedFiles} veraltete Dateien entfernt.`);
    } catch (error) {
      logger.warn('runtime', `Automatischer VOD-Sync nicht möglich: ${redactSensitive(error instanceof Error ? error.message : String(error))}`);
    } finally {
      vodSyncRunning = false;
    }
  }

  function scheduleVodSync(): void {
    if (vodSyncTimer) clearInterval(vodSyncTimer);
    vodSyncTimer = null;
    if (currentKind !== 'magenta') return;
    vodSyncTimer = setInterval(() => {
      void runVodSync();
    }, vodSyncIntervalMs());
    vodSyncTimer.unref?.();
  }

  function restartVodSync(): void {
    scheduleVodSync();
    if (currentKind === 'magenta') void runVodSync();
  }

  restartVodSync();

  const app = express();
  app.disable('x-powered-by');
  // Nur hinter einem Reverse-Proxy, der X-Forwarded-* setzt (TVPROXY_TRUST_PROXY=1).
  if (env.TVPROXY_TRUST_PROXY === '1') app.set('trust proxy', true);
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));

  // Optionale Token-Sperre nur für die Verwaltungs-API. HDHomeRun-, XMLTV-,
  // M3U- und Health-Endpunkte bleiben für Medienserver offen.
  const apiToken = env.TVPROXY_API_TOKEN?.trim();
  if (apiToken) {
    const authFailures = new RateLimiter(5 * 60_000, 10);
    const expectedHash = createHash('sha256').update(apiToken, 'utf8').digest();
    const tokenMatches = (value: string): boolean => {
      const actual = createHash('sha256').update(value, 'utf8').digest();
      return timingSafeEqual(actual, expectedHash);
    };
    app.use('/api', (req: Request, res: Response, next: NextFunction) => {
      const header = req.get('x-api-token');
      const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '');
      const provided = (header || bearer || '').trim();
      if (provided && tokenMatches(provided)) {
        next();
        return;
      }
      const client = (req.ip || req.socket.remoteAddress || 'unbekannt').replace(/^::ffff:/, '');
      const limit = authFailures.consume(client);
      res.setHeader('Cache-Control', 'no-store');
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)));
        res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Zu viele fehlgeschlagene Anmeldeversuche. Bitte kurz warten.' } });
        return;
      }
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'API-Token erforderlich oder ungültig.' } });
    });
  }

  registerHdhrRoutes(app, { configStore, channels, tuners, streams });

  const publicDir = options.publicDir ?? defaultPublicDir();
  if (existsSync(path.join(publicDir, 'index.html'))) {
    app.use(express.static(publicDir, {
      index: 'index.html',
      etag: true,
      maxAge: 0,
      setHeaders(res) {
        // Lokale Oberfläche: Browser sollen nach einem Container-Update immer die aktuelle app.js laden.
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      },
    }));
  } else {
    logger.warn('server', `Web-Oberfläche nicht gefunden: ${publicDir}`);
  }

  async function fileUpdatedAt(filePath: string): Promise<string | null> {
    try {
      return (await stat(filePath)).mtime.toISOString();
    } catch {
      return null;
    }
  }

  async function sourceInfo(): Promise<Array<{ kind: SourceKind; selected: boolean; configured: boolean; channelsCachedAt: string | null; epgCachedAt: string | null }>> {
    const kinds: SourceKind[] = ['zattoo', 'magenta', 'demo'];
    const result = [];
    for (const kind of kinds) {
      let configured = true;
      if (kind === 'zattoo') configured = (await buildCredentialStore('zattoo').info().catch(() => ({ configured: false }))).configured;
      else if (kind === 'magenta') configured = (await magentaSession.load().catch(() => null)) !== null;
      result.push({
        kind,
        selected: kind === currentKind,
        configured,
        channelsCachedAt: await fileUpdatedAt(ChannelsService.cachePath(dataDir, kind)),
        epgCachedAt: await fileUpdatedAt(EpgService.cachePath(dataDir, kind)),
      });
    }
    return result;
  }

  registerApiRoutes(app, {
    configStore,
    source: sourceContext,
    channels,
    epg,
    tuners,
    ffmpeg,
    widevine,
    dashProxy,
    streams,
    stats,
    jellyfinVod,
    runtime,
    logger,
    sourceInfo,
  });

  app.use((req: Request, res: Response) => {
    if (req.path.startsWith('/api/') || req.accepts(['html', 'json']) === 'json') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Nicht gefunden.' } });
    } else {
      res.status(404).type('text/plain; charset=utf-8').send('Nicht gefunden.\n');
    }
  });

  // Fehlerbehandlung immer zuletzt registrieren. Keine Stacks oder Geheimnisse an Clients.
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof SyntaxError && (error as SyntaxError & { status?: number }).status === 400) {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Ungültige JSON-Anfrage.' } });
      return;
    }
    if (error instanceof AppError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    const publicError = errorToPublic(error);
    const message = redactSensitive(error instanceof Error ? error.message : String(error));
    logger.error('http', `Unerwarteter Fehler: ${message}`);
    res.status(500).json({ error: publicError });
  });

  logger.info('server', `${APP_NAME} ${APP_VERSION} initialisiert (Quelle: ${currentKind === 'demo' ? 'Demo' : currentKind === 'magenta' ? 'MagentaTV' : 'Zattoo'}).`);
  const instance: ApplicationInstance = {
    app,
    runtime,
    configStore,
    get credentials() { return currentBundle.credentials; },
    get adapter() { return currentBundle.adapter; },
    channels,
    epg,
    stats,
    tuners,
    ffmpeg,
    widevine,
    fairplay,
    dashProxy,
    discovery,
    logger,
    dataDir,
    get sourceKind() { return currentKind; },
    switchSource,
  };
  return instance;
}
