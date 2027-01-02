import type {
  ProviderStatus,
  RawChannelCatalog,
  RawProgram,
  ResolvedStream,
} from '../domain/types.js';
import { AppError } from '../errors.js';
import type { WidevineService } from '../streaming/widevine.js';
import type { Logger } from '../util/logger.js';
import {
  Magenta2Client,
  type Magenta2DeviceLoginInfo,
  type Magenta2LiveSession,
  type Magenta2SessionSnapshot,
} from './magenta2-client.js';
import {
  MagentaVodClient,
  type MagentaVodSessionSnapshot,
} from './magenta-vod-client.js';
import type { VodCatalog, VodItem } from '../domain/vod-types.js';
import type { ConnectOptions, SourceAdapter, StreamRequest } from './types.js';

export interface MagentaAdapterOptions {
  logger: Logger;
  widevine?: WidevineService;
  createClient?: () => Magenta2Client;
  loadSession?: () => Promise<Magenta2SessionSnapshot | null>;
  saveSession?: (session: Magenta2SessionSnapshot | null) => Promise<void>;
  deviceId?: string;
  getCredentials?: () => Promise<import('../domain/types.js').Credentials | null>;
  getLiveSession?: () => Promise<Magenta2LiveSession | null>;
  createVodClient?: () => MagentaVodClient;
  loadVodSession?: () => Promise<MagentaVodSessionSnapshot | null>;
  saveVodSession?: (session: MagentaVodSessionSnapshot | null) => Promise<void>;
}

function baseStatus(message = 'Noch keine MagentaTV-Anmeldung. Bitte per Telekom-Gerätecode anmelden.'): ProviderStatus {
  return {
    kind: 'magenta',
    state: 'unconfigured',
    message,
    accountLabel: null,
    country: 'DE',
    serviceCountry: 'DE',
    authenticated: false,
    lastError: null,
    lastErrorCode: null,
    lastConnectedAt: null,
    capabilities: { replay: false, recording: false },
  };
}

/** Verbindet die Bridge mit MagentaTV 2.0 (Geräte-Login + Persona-API). */
export class MagentaAdapter implements SourceAdapter {
  readonly kind = 'magenta' as const;
  private readonly logger: Logger;
  private readonly widevine?: WidevineService;
  private readonly client: Magenta2Client;
  private readonly vodClient: MagentaVodClient;
  private status: ProviderStatus = baseStatus();
  private connectPromise: Promise<void> | null = null;
  private keepAliveTimer: NodeJS.Timeout | null = null;

  constructor(options: MagentaAdapterOptions) {
    this.logger = options.logger;
    this.widevine = options.widevine;
    this.client = options.createClient
      ? options.createClient()
      : new Magenta2Client({
          logger: options.logger,
          loadSession: options.loadSession,
          saveSession: options.saveSession,
        });
    this.vodClient = options.createVodClient
      ? options.createVodClient()
      : new MagentaVodClient({
          logger: options.logger,
          deviceId: options.deviceId ?? '00000000',
          getCredentials: options.getCredentials,
          getLiveSession: options.getLiveSession ?? (() => this.client.getLiveSession()),
          loadSession: options.loadVodSession,
          saveSession: options.saveVodSession,
        });
  }

  getStatus(): ProviderStatus {
    return { ...this.status, capabilities: { ...this.status.capabilities } };
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      void this.client.ensureSessionFresh().then(() => {
        if (this.status.state === 'connected') {
          this.status = { ...this.status, lastError: null, lastErrorCode: null };
        }
      }).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'AUTH_EXPIRED') {
          this.applyError(error);
          return;
        }
        if (error instanceof AppError && error.code === 'ABORTED') return;
        const message = error instanceof AppError ? error.message : 'MagentaTV-Sitzung konnte nicht erneuert werden.';
        this.logger.warn('magenta2', `Sitzungserneuerung vorübergehend fehlgeschlagen: ${message}`);
      });
    }, 15 * 60_000);
    this.keepAliveTimer.unref?.();
  }

  private applyConnected(): void {
    this.status = {
      kind: 'magenta',
      state: 'connected',
      message: 'Mit MagentaTV verbunden.',
      accountLabel: 'MagentaTV',
      country: 'DE',
      serviceCountry: 'DE',
      authenticated: true,
      lastError: null,
      lastErrorCode: null,
      lastConnectedAt: new Date().toISOString(),
      capabilities: { replay: false, recording: false },
    };
    this.startKeepAlive();
  }

  private applyError(error: unknown): void {
    this.stopKeepAlive();
    const code = error instanceof AppError ? error.code : 'CONNECTION_FAILED';
    const message = error instanceof AppError ? error.message : 'Verbindung zu MagentaTV fehlgeschlagen.';
    this.status = {
      ...this.status,
      state: 'error',
      message,
      authenticated: false,
      lastError: message,
      lastErrorCode: code,
      accountLabel: null,
      capabilities: { replay: false, recording: false },
    };
    this.logger.warn('magenta2', `Verbindung fehlgeschlagen [${code}]: ${message}`);
  }

  async init(): Promise<void> {
    try {
      await this.vodClient.init();
      if (await this.client.loginWithStoredSession()) {
        this.applyConnected();
      } else {
        this.status = baseStatus();
      }
    } catch (error) {
      this.applyError(error);
    }
  }

  async connect(_options?: ConnectOptions): Promise<void> {
    if (this.status.state === 'connected' && this.client.isAuthenticated()) return;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.doConnect().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async doConnect(): Promise<void> {
    this.status = {
      ...this.status,
      state: 'connecting',
      message: 'MagentaTV-Sitzung wird wiederhergestellt …',
      lastError: null,
      lastErrorCode: null,
    };
    try {
      const restored = await this.client.loginWithStoredSession();
      if (!restored) {
        throw new AppError('NO_CREDENTIALS', 'Es ist keine MagentaTV-Sitzung gespeichert. Bitte per Telekom-Gerätecode anmelden.', 400);
      }
      this.applyConnected();
    } catch (error) {
      this.applyError(error);
      throw error;
    }
  }

  getDeviceLoginInfo(): Magenta2DeviceLoginInfo {
    return this.client.getDeviceLoginInfo();
  }

  async startDeviceLogin(): Promise<Magenta2DeviceLoginInfo> {
    const info = await this.client.startDeviceLogin();
    this.stopKeepAlive();
    if (info.status === 'pending') {
      this.status = {
        ...this.status,
        state: 'connecting',
        message: 'Warte auf Bestätigung im Telekom-Login …',
        authenticated: false,
        lastError: null,
        lastErrorCode: null,
        accountLabel: null,
      };
    }
    return info;
  }

  cancelDeviceLogin(): Magenta2DeviceLoginInfo {
    const info = this.client.cancelDeviceLogin();
    if (this.status.state !== 'connected') {
      this.status = baseStatus('Anmeldung abgebrochen.');
    }
    return info;
  }

  async pollDeviceLogin(): Promise<Magenta2DeviceLoginInfo> {
    let info = this.client.getDeviceLoginInfo();
    if (info.status === 'pending') {
      info = await this.client.pollDeviceLogin();
    }
    if (info.status === 'completed') {
      this.applyConnected();
      return info;
    }
    if (info.status === 'pending') {
      this.status = {
        ...this.status,
        state: 'connecting',
        message: 'Warte auf Bestätigung im Telekom-Login …',
        authenticated: false,
        lastError: null,
        lastErrorCode: null,
      };
      return info;
    }
    if (info.status === 'expired') {
      this.applyError(new AppError('AUTH_TIMEOUT', info.message ?? 'Der Login-Code ist abgelaufen.', 401));
    } else if (info.status === 'error') {
      this.applyError(new AppError('AUTH_FAILED', info.message ?? 'MagentaTV-Anmeldung fehlgeschlagen.', 401));
    }
    return info;
  }

  async disconnect(): Promise<void> {
    this.stopKeepAlive();
    await this.client.reset();
    this.status = baseStatus('Von MagentaTV abgemeldet.');
  }

  /** Quellenwechsel: Sitzung im Speicher beenden, gespeichertes Refresh-Token behalten. */
  async suspend(): Promise<void> {
    this.stopKeepAlive();
    this.client.resetInMemory();
    this.status = baseStatus('Von MagentaTV abgemeldet.');
  }

  async loginVod(email: string, password: string): Promise<void> {
    await this.vodClient.loginWithCredentials(email, password, true);
  }

  async fetchVodCatalog(): Promise<VodCatalog> {
    return this.vodClient.fetchCatalog();
  }

  async fetchVodDetails(item: VodItem): Promise<VodItem[]> {
    return this.vodClient.fetchVodDetails(item);
  }

  async resolveVodStream(itemId: string, signal?: AbortSignal, playerUrl?: string): Promise<ResolvedStream> {
    const stream = await this.vodClient.resolveStream(itemId, playerUrl);
    const resolved: ResolvedStream = {
      url: stream.url,
      streamType: stream.streamType,
      headers: { ...stream.headers, ...(stream.licenseHeaders ?? {}) },
      ...(stream.licenseUrl ? { licenseUrl: stream.licenseUrl } : {}),
      drmLimitApplied: false,
    };
    if (stream.streamType === 'dash_widevine') {
      if (!this.widevine) {
        throw new AppError('WIDEVINE_NOT_CONFIGURED', 'Widevine ist für MagentaTV-VOD nicht eingerichtet.', 503);
      }
      return this.widevine.decrypt(resolved, signal);
    }
    return resolved;
  }

  async fetchChannels(): Promise<RawChannelCatalog> {
    try {
      const channels = await this.client.fetchChannels();
      return {
        groups: ['MagentaTV'],
        fetchedAt: new Date().toISOString(),
        channels: channels.map((channel, index) => ({
          id: channel.cid,
          cid: channel.cid,
          title: channel.title,
          officialNumber: null,
          isRadio: false,
          groupIndex: 0,
          groupName: 'MagentaTV',
          order: index,
          qualities: [{
            level: channel.level,
            title: channel.title,
            availability: 'available',
            drmRequired: true,
            streamTypes: ['dash_widevine'],
            logoWhite84: channel.logoUrl ?? undefined,
          }],
        })),
      };
    } catch (error) {
      if (error instanceof AppError) {
        this.logger.warn('magenta2', `Senderliste: [${error.code}] ${error.message}`);
        if (error.code === 'AUTH_FAILED' || error.code === 'AUTH_EXPIRED' || error.code === 'PROTOCOL' || error.code === 'NOT_CONNECTED') {
          this.stopKeepAlive();
          this.status = {
            ...this.status,
            state: 'error',
            message: error.message,
            authenticated: false,
            lastError: error.message,
            lastErrorCode: error.code,
          };
        }
      }
      throw error;
    }
  }

  async fetchGuide(start: number, end: number): Promise<Record<string, RawProgram[]>> {
    try {
      return await this.client.fetchGuide(start, end);
    } catch (error) {
      if (error instanceof AppError) {
        this.logger.warn('magenta2', `EPG: [${error.code}] ${error.message}`);
      }
      throw error;
    }
  }

  async resolveLiveStream(request: StreamRequest, signal?: AbortSignal): Promise<ResolvedStream> {
    if (!this.widevine) {
      throw new AppError('WIDEVINE_NOT_CONFIGURED', 'Widevine ist nicht eingerichtet.', 503);
    }
    try {
      const stream = await this.client.resolveStream(request.channelId, signal);
      const resolved: ResolvedStream = {
        url: stream.url,
        streamType: 'dash_widevine',
        licenseUrl: stream.licenseUrl,
        headers: stream.headers,
        drmLimitApplied: false,
      };
      return await this.widevine.decrypt(resolved, signal);
    } catch (error) {
      if (error instanceof AppError) {
        this.logger.warn('magenta2', `Stream-Auflösung: [${error.code}] ${error.message}`);
        if (error.code === 'AUTH_EXPIRED') this.applyError(error);
      }
      throw error;
    }
  }
}
