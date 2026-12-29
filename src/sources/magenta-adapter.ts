import type {
  Credentials,
  ProviderStatus,
  RawChannelCatalog,
  RawProgram,
  ResolvedStream,
} from '../domain/types.js';
import { AppError } from '../errors.js';
import type { WidevineService } from '../streaming/widevine.js';
import type { Logger } from '../util/logger.js';
import { MagentaClient, type MagentaSessionSnapshot } from './magenta-client.js';
import type { ConnectOptions, SourceAdapter, StreamRequest } from './types.js';

export interface MagentaAdapterOptions {
  getCredentials: () => Promise<Credentials | null>;
  logger: Logger;
  widevine?: WidevineService;
  createClient?: () => MagentaClient;
  loadSession?: () => Promise<MagentaSessionSnapshot | null>;
  saveSession?: (session: MagentaSessionSnapshot | null) => Promise<void>;
}

function baseStatus(): ProviderStatus {
  return {
    kind: 'magenta',
    state: 'unconfigured',
    message: 'Noch keine MagentaTV-Zugangsdaten hinterlegt.',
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

/** Verbindet die Bridge mit MagentaTV (klassische OTT-API). */
export class MagentaAdapter implements SourceAdapter {
  readonly kind = 'magenta' as const;
  private readonly logger: Logger;
  private readonly getCredentials: () => Promise<Credentials | null>;
  private readonly widevine?: WidevineService;
  private readonly client: MagentaClient;
  private status: ProviderStatus = baseStatus();
  private connectPromise: Promise<void> | null = null;

  constructor(options: MagentaAdapterOptions) {
    this.logger = options.logger;
    this.getCredentials = options.getCredentials;
    this.widevine = options.widevine;
    this.client = options.createClient
      ? options.createClient()
      : new MagentaClient({
          logger: options.logger,
          loadSession: options.loadSession,
          saveSession: options.saveSession,
        });
  }

  getStatus(): ProviderStatus {
    return { ...this.status, capabilities: { ...this.status.capabilities } };
  }

  async init(): Promise<void> {
    try {
      const credentials = await this.getCredentials();
      if (!credentials) {
        this.status = baseStatus();
        return;
      }
      await this.connect();
    } catch {
      // Fehlerstatus wurde bereits gesetzt.
    }
  }

  async connect(options?: ConnectOptions): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.doConnect(options).finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async doConnect(options?: ConnectOptions): Promise<void> {
    const credentials = await this.getCredentials();
    if (!credentials) {
      this.status = baseStatus();
      throw new AppError('NO_CREDENTIALS', 'Es sind keine MagentaTV-Zugangsdaten hinterlegt.', 400);
    }
    this.status = {
      ...this.status,
      state: 'connecting',
      message: 'Anmeldung bei MagentaTV läuft …',
      lastError: null,
      lastErrorCode: null,
    };
    try {
      await this.client.login(credentials, { otp: options?.otp });
      this.status = {
        kind: 'magenta',
        state: 'connected',
        message: 'Mit MagentaTV verbunden.',
        accountLabel: credentials.email,
        country: 'DE',
        serviceCountry: 'DE',
        authenticated: true,
        lastError: null,
        lastErrorCode: null,
        lastConnectedAt: new Date().toISOString(),
        capabilities: { replay: false, recording: false },
      };
    } catch (error) {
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
      this.logger.warn('magenta', `Verbindung fehlgeschlagen [${code}]: ${message}`);
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    await this.client.reset();
    this.status = { ...baseStatus(), message: 'Von MagentaTV abgemeldet.' };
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
        this.logger.warn('magenta', `Senderliste: [${error.code}] ${error.message}`);
        if (error.code === 'AUTH_FAILED' || error.code === 'PROTOCOL' || error.code === 'NOT_CONNECTED') {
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
        this.logger.warn('magenta', `EPG: [${error.code}] ${error.message}`);
      }
      throw error;
    }
  }

  async resolveLiveStream(request: StreamRequest, signal?: AbortSignal): Promise<ResolvedStream> {
    if (!this.widevine) {
      throw new AppError('WIDEVINE_NOT_CONFIGURED', 'Widevine ist nicht eingerichtet.', 503);
    }
    try {
      const stream = this.client.resolveStream(request.channelId, request.quality);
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
        this.logger.warn('magenta', `Stream-Auflösung: [${error.code}] ${error.message}`);
      }
      throw error;
    }
  }
}
