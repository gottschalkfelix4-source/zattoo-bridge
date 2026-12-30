import type {
  Credentials,
  ProviderStatus,
  RawChannelCatalog,
  RawProgram,
  ResolvedStream,
  StreamType,
} from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import type { FairPlayProxy } from '../streaming/fairplay.js';
import type { WidevineService } from '../streaming/widevine.js';
import type { SourceAdapter, StreamRequest } from './types.js';
import { ZattooClient, type ZattooSessionData } from './zattoo-client.js';
import { cleanString } from './zattoo-mapper.js';

export interface ZattooAdapterOptions {
  getCredentials: () => Promise<Credentials | null>;
  getBaseUrl: () => string;
  appVersion?: string;
  logger: Logger;
  createClient?: (baseUrl: string) => ZattooClient;
  widevine?: WidevineService;
  fairplay?: FairPlayProxy;
}

const NON_RETRYABLE = new Set(['AUTH_FAILED', 'AUTH_EXPIRED', 'NO_CREDENTIALS', 'PROTOCOL', 'DRM_NOT_SUPPORTED', 'OTP_REQUIRED', 'LOGIN_BLOCKED', 'DEVICE_LIMIT']);

export function isRetryableConnectionError(code: string | null): boolean {
  return !code || !NON_RETRYABLE.has(code);
}

function baseStatus(): ProviderStatus {
  return {
    kind: 'zattoo',
    state: 'unconfigured',
    message: 'Noch keine Zattoo-Zugangsdaten hinterlegt.',
    accountLabel: null,
    country: null,
    serviceCountry: null,
    authenticated: false,
    lastError: null,
    lastErrorCode: null,
    lastConnectedAt: null,
    capabilities: { replay: false, recording: false },
  };
}

/** Verbindet den quellenunabhängigen Rest der Anwendung mit dem Zattoo-Client. */
export class ZattooAdapter implements SourceAdapter {
  readonly kind = 'zattoo' as const;
  private readonly logger: Logger;
  private readonly getCredentials: () => Promise<Credentials | null>;
  private readonly getBaseUrl: () => string;
  private readonly createClient: (baseUrl: string) => ZattooClient;
  private client: ZattooClient | null = null;
  private status: ProviderStatus = baseStatus();
  private connectPromise: Promise<void> | null = null;
  private readonly widevine?: WidevineService;
  private readonly fairplay?: FairPlayProxy;

  constructor(options: ZattooAdapterOptions) {
    this.logger = options.logger;
    this.getCredentials = options.getCredentials;
    this.getBaseUrl = options.getBaseUrl;
    this.widevine = options.widevine;
    this.fairplay = options.fairplay;
    this.createClient = options.createClient
      ?? ((baseUrl) => new ZattooClient({ baseUrl, appVersion: options.appVersion, logger: options.logger }));
  }

  getStatus(): ProviderStatus {
    return { ...this.status, capabilities: { ...this.status.capabilities } };
  }

  async init(): Promise<void> {
    let credentials: Credentials | null;
    try {
      credentials = await this.getCredentials();
    } catch (error) {
      this.setError(new AppError('CREDENTIAL_STORE', `Zugangsdaten konnten nicht gelesen werden: ${(error as Error).message}`, 500));
      return;
    }
    if (!credentials) {
      this.status = baseStatus();
      return;
    }
    try {
      await this.connect();
    } catch {
      // Der Fehlerstatus wurde bereits gesetzt; der Server bleibt erreichbar.
    }
  }

  async connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.doConnect().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async doConnect(): Promise<void> {
    const credentials = await this.getCredentials();
    if (!credentials) {
      this.status = baseStatus();
      throw new AppError('NO_CREDENTIALS', 'Es sind keine Zattoo-Zugangsdaten hinterlegt.', 400);
    }

    this.status = {
      ...this.status,
      state: 'connecting',
      message: 'Anmeldung bei Zattoo läuft …',
      lastError: null,
      lastErrorCode: null,
    };

    try {
      const baseUrl = this.getBaseUrl();
      const client = this.createClient(baseUrl);
      const session = await client.authenticate(credentials);
      this.client = client;
      this.applyConnected(credentials, session);
    } catch (error) {
      this.client = null;
      this.setError(error);
      throw error;
    }
  }

  private applyConnected(credentials: Credentials, session: ZattooSessionData): void {
    const account = session.account ?? {};
    const accountLabel = cleanString(account.email) ?? cleanString(account.login) ?? cleanString(account.name) ?? credentials.email;
    this.status = {
      kind: 'zattoo',
      state: 'connected',
      message: 'Mit Zattoo verbunden.',
      accountLabel,
      country: cleanString(session.current_country),
      serviceCountry: cleanString(account.service_country),
      authenticated: true,
      lastError: null,
      lastErrorCode: null,
      lastConnectedAt: new Date().toISOString(),
      capabilities: {
        replay: session.nonlive?.replay_availability === 'available',
        recording: Boolean(session.nonlive?.recording_number_limit),
      },
    };
  }

  private setError(error: unknown): void {
    const code = error instanceof AppError ? error.code : 'CONNECTION_FAILED';
    const message = error instanceof AppError ? error.message : 'Verbindung zu Zattoo fehlgeschlagen.';
    this.status = {
      ...this.status,
      state: 'error',
      message,
      authenticated: false,
      lastError: message,
      lastErrorCode: code,
      accountLabel: null,
      country: null,
      serviceCountry: null,
      capabilities: { replay: false, recording: false },
    };
    this.logger.warn('zattoo', `Verbindung fehlgeschlagen [${code}]: ${message}`);
  }

  private handleOperationError(operation: string, error: unknown): never {
    if (error instanceof AppError) {
      this.logger.warn('zattoo', `${operation}: [${error.code}] ${error.message}`);
      if (error.code === 'AUTH_FAILED' || error.code === 'PROTOCOL' || error.code === 'NOT_CONNECTED') {
        this.client = null;
        this.setError(error);
      }
    } else {
      this.logger.error('zattoo', `${operation}: unerwarteter Fehler (${(error as Error).name}).`);
    }
    throw error;
  }

  private requireClient(): ZattooClient {
    if (!this.client) {
      throw new AppError('NOT_CONNECTED', 'Zattoo ist nicht verbunden. Bitte Zugangsdaten prüfen und erneut anmelden.', 409);
    }
    return this.client;
  }

  async disconnect(): Promise<void> {
    this.client = null;
    this.status = {
      ...baseStatus(),
      message: 'Von Zattoo abgemeldet.',
    };
  }

  async fetchChannels(): Promise<RawChannelCatalog> {
    try {
      return await this.requireClient().fetchChannels();
    } catch (error) {
      return this.handleOperationError('Senderliste', error);
    }
  }

  async fetchGuide(start: number, end: number): Promise<Record<string, RawProgram[]>> {
    try {
      return await this.requireClient().fetchGuide(start, end);
    } catch (error) {
      return this.handleOperationError('EPG', error);
    }
  }

  async resolveLiveStream(request: StreamRequest, signal?: AbortSignal): Promise<ResolvedStream> {
    const client = this.requireClient();
    const candidates: StreamType[] = [];
    if (request.streamType === 'dash_widevine' || request.streamType === 'hls7_fairplay') {
      // Zuerst die echte HD-Qualität über Widevine; bei DRM-Limit wird auf den
      // 1080p-FairPlay-HLS-Stream mit denselben Inhaltsschlüsseln umgeschaltet.
      // Scheitert alles, bleibt der klare HLS7/DASH-Stream als Fallback.
      candidates.push('dash_widevine', 'hls7', 'hls', 'dash');
    } else if (request.streamType === 'hls7') {
      candidates.push('hls7', 'hls');
    } else {
      candidates.push(request.streamType);
    }
    let lastError: unknown = null;

    for (let index = 0; index < candidates.length; index += 1) {
      const streamType = candidates[index]!;
      try {
        const resolved = await client.resolveStream(request.channelId, request.quality, streamType, signal);
        if (streamType === 'dash_widevine') {
          if (!this.widevine) {
            throw new AppError('WIDEVINE_NOT_CONFIGURED', 'Widevine ist nicht eingerichtet.', 503);
          }
          if (resolved.drmLimitApplied) {
            const upgraded = await this.tryFairPlayUpgrade(client, request, resolved, signal);
            if (upgraded) return upgraded;
          }
          return await this.widevine.decrypt(resolved, signal);
        }
        return resolved;
      } catch (error) {
        lastError = error;
        if (error instanceof AppError && error.code === 'ABORTED') throw error;
        if (!(error instanceof AppError)) throw error;
        const fallbackCodes = new Set([
          'STREAM_UNAVAILABLE',
          'NOT_FOUND',
          'UPSTREAM',
          'DRM_NOT_SUPPORTED',
          'WIDEVINE_NOT_CONFIGURED',
          'WIDEVINE_LICENSE_FAILED',
          'WIDEVINE_MANIFEST_FAILED',
          'FAIRPLAY_PROXY',
        ]);
        const canFallback = index < candidates.length - 1 && fallbackCodes.has(error.code);
        if (!canFallback) break;
        this.logger.warn('zattoo', `Stream-Typ ${streamType} nicht verfügbar (${error.code}), versuche ${candidates[index + 1]}.`);
      }
    }
    return this.handleOperationError('Stream-Auflösung', lastError);
  }

  /**
   * Zattoo begrenzt Widevine bei Sendern der RTL-Gruppe auf 720p
   * (`drm_limit_applied`). Der FairPlay-HLS-Stream desselben Senders enthält
   * 1920x1080, ist cbcs/SAMPLE-AES-verschlüsselt und nutzt dieselben KIDs/
   * Inhaltsschlüssel wie der Widevine-DASH-Stream. Die Schlüssel holen wir
   * daher weiterhin über die Widevine-Lizenz; der lokale Proxy entfernt nur
   * die FairPlay-`skd://`-Key-Zeilen für FFmpeg.
   */
  private async tryFairPlayUpgrade(
    client: ZattooClient,
    request: StreamRequest,
    widevineResolved: ResolvedStream,
    signal?: AbortSignal,
  ): Promise<ResolvedStream | null> {
    if (!this.fairplay || !this.widevine || !this.widevine.isConfigured()) return null;
    try {
      const fairplay = await client.resolveStream(request.channelId, request.quality, 'hls7_fairplay', signal);
      const keyStream = await this.widevine.decrypt(widevineResolved, signal);
      const keys = keyStream.decryptionKeys ?? [];
      if (keys.length === 0) {
        throw new AppError('WIDEVINE_LICENSE_FAILED', 'Keine Inhaltsschlüssel für FairPlay-HLS erhalten.', 502);
      }
      const localUrl = await this.fairplay.register(fairplay.url, fairplay.headers);
      this.logger.info('fairplay', `FairPlay-HLS (1080p) für ${request.channelId} (${request.quality}) aktiviert.`);
      return {
        url: localUrl,
        streamType: 'hls7_fairplay',
        headers: {},
        drmLimitApplied: false,
        decryptionKeys: keys,
        note: 'FairPlay-HLS mit Widevine-Inhaltsschlüsseln',
      };
    } catch (error) {
      if (error instanceof AppError && error.code === 'ABORTED') throw error;
      const message = error instanceof AppError ? `[${error.code}] ${error.message}` : 'unerwarteter Fehler';
      this.logger.warn('fairplay', `FairPlay-Upgrade für ${request.channelId} fehlgeschlagen, nutze Widevine-DASH: ${message}`);
      return null;
    }
  }
}
