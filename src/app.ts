import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore } from './config.js';
import { AppError, errorToPublic } from './errors.js';
import { registerApiRoutes } from './http/api-routes.js';
import { registerHdhrRoutes } from './http/hdhr-routes.js';
import { Runtime } from './runtime.js';
import { CredentialStore, MagentaSessionStore, SecretBox } from './security/secret-box.js';
import { ChannelsService } from './services/channels-service.js';
import { EpgService } from './services/epg-service.js';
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
import { WidevineService } from './streaming/widevine.js';
import { Logger, redactSensitive } from './util/logger.js';
import { APP_NAME, APP_VERSION } from './version.js';

export interface CreateApplicationOptions {
  dataDir: string;
  /** Standard: 'zattoo'. Für Tests und Demo kann 'demo' gewählt werden. */
  source?: SourceKind;
  env?: NodeJS.ProcessEnv;
  logger?: Logger;
  publicDir?: string;
}

export interface ApplicationInstance {
  app: Express;
  runtime: Runtime;
  configStore: ConfigStore;
  credentials: CredentialStore;
  adapter: SourceAdapter;
  channels: ChannelsService;
  epg: EpgService;
  tuners: TunerManager;
  ffmpeg: FfmpegRunner;
  widevine: WidevineService;
  logger: Logger;
  dataDir: string;
  sourceKind: SourceKind;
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
  const sourceKind: SourceKind = options.source ?? 'zattoo';

  const configStore = await ConfigStore.load(dataDir);
  const box = await SecretBox.open(dataDir, env.TVPROXY_MASTER_KEY);
  const credentials = new CredentialStore(
    dataDir,
    box,
    env,
    sourceKind === 'magenta'
      ? { fileName: 'credentials-magenta.enc', envEmailVar: 'TVPROXY_MAGENTA_EMAIL', envPasswordVar: 'TVPROXY_MAGENTA_PASSWORD' }
      : undefined,
  );

  const widevine = new WidevineService({ dataDir, env, logger });
  const fairplay = new FairPlayProxy(logger);
  if (sourceKind !== 'demo' && widevine.isConfigured()) {
    logger.info('widevine', `Widevine-Entschlüsselung aktiv (CDM: ${path.basename(widevine.deviceFile)}).`);
  } else if (sourceKind !== 'demo') {
    logger.info('widevine', 'Kein Widevine-CDM gefunden (data/widevine.wvd); DRM-Sender sind nicht abspielbar.');
  }

  let adapter: SourceAdapter;
  if (sourceKind === 'demo') {
    adapter = new DemoAdapter();
  } else if (sourceKind === 'magenta') {
    const magentaSession = new MagentaSessionStore(dataDir, box);
    adapter = new MagentaAdapter({
      getCredentials: () => credentials.get(),
      logger,
      widevine,
      loadSession: () => magentaSession.load(),
      saveSession: (session) => (session ? magentaSession.save(session) : magentaSession.clear()),
    });
  } else {
    adapter = new ZattooAdapter({
      getCredentials: () => credentials.get(),
      getBaseUrl: () => configStore.get().providerUrl,
      appVersion: env.ZATTOO_APP_VERSION?.trim() || DEFAULT_APP_VERSION,
      logger,
      widevine,
      fairplay,
    });
  }

  const tuners = new TunerManager(configStore.get().tunerCount);
  const channels = new ChannelsService(
    adapter,
    configStore,
    logger,
    ChannelsService.cachePath(dataDir, sourceKind),
  );
  const epg = new EpgService(
    adapter,
    configStore,
    channels,
    logger,
    EpgService.cachePath(dataDir, sourceKind),
  );
  const ffmpeg = new FfmpegRunner(() => configStore.get().ffmpegPath, logger);
  const streams = new StreamService(tuners, adapter, ffmpeg, configStore, logger);
  const runtime = new Runtime({ configStore, credentials, adapter, channels, epg, ffmpeg, tuners, logger });

  configStore.on('changed', ({ changedKeys, config }) => {
    if (changedKeys.includes('tunerCount')) tuners.setTunerCount(config.tunerCount);
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));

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

  registerApiRoutes(app, {
    configStore,
    credentials,
    adapter,
    channels,
    epg,
    tuners,
    ffmpeg,
    runtime,
    logger,
    sourceKind,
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

  logger.info('server', `${APP_NAME} ${APP_VERSION} initialisiert (Quelle: ${sourceKind === 'demo' ? 'Demo' : sourceKind === 'magenta' ? 'MagentaTV' : 'Zattoo'}).`);
  return {
    app,
    runtime,
    configStore,
    credentials,
    adapter,
    channels,
    epg,
    tuners,
    ffmpeg,
    widevine,
    logger,
    dataDir,
    sourceKind,
  };
}
