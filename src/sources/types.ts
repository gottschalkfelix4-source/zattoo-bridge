import type {
  Credentials,
  ProviderStatus,
  RawChannelCatalog,
  RawProgram,
  ResolvedStream,
  SourceKind,
  StreamType,
} from '../domain/types.js';
import type { VodCatalog, VodItem } from '../domain/vod-types.js';

export interface StreamRequest {
  channelId: string;
  quality: string;
  streamType: StreamType;
}

export interface ConnectOptions {
  /** Einmaliger Bestätigungscode (z. B. Telekom-Login per SMS). */
  otp?: string;
}

export interface SourceAdapter {
  readonly kind: SourceKind;
  init(): Promise<void>;
  getStatus(): ProviderStatus;
  connect(options?: ConnectOptions): Promise<void>;
  disconnect(): Promise<void>;
  /**
   * Temporäre Deaktivierung beim Quellenwechsel: laufende Aktivitäten
   * stoppen, gespeicherte Anmeldedaten aber behalten (anders als
   * `disconnect()`, das auch die gespeicherte Sitzung löscht).
   */
  suspend?(): Promise<void>;
  fetchChannels(): Promise<RawChannelCatalog>;
  fetchGuide(start: number, end: number): Promise<Record<string, RawProgram[]>>;
  resolveLiveStream(request: StreamRequest, signal?: AbortSignal): Promise<ResolvedStream>;
  fetchVodCatalog?(): Promise<VodCatalog>;
  fetchVodDetails?(item: VodItem): Promise<VodItem[]>;
  loginVod?(email: string, password: string): Promise<void>;
  resolveVodStream?(itemId: string, signal?: AbortSignal, playerUrl?: string): Promise<ResolvedStream>;
}

export type CredentialsProvider = () => Promise<Credentials | null>;
