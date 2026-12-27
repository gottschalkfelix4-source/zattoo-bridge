import type {
  Credentials,
  ProviderStatus,
  RawChannelCatalog,
  RawProgram,
  ResolvedStream,
  SourceKind,
  StreamType,
} from '../domain/types.js';

export interface StreamRequest {
  channelId: string;
  quality: string;
  streamType: StreamType;
}

export interface SourceAdapter {
  readonly kind: SourceKind;
  init(): Promise<void>;
  getStatus(): ProviderStatus;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  fetchChannels(): Promise<RawChannelCatalog>;
  fetchGuide(start: number, end: number): Promise<Record<string, RawProgram[]>>;
  resolveLiveStream(request: StreamRequest, signal?: AbortSignal): Promise<ResolvedStream>;
}

export type CredentialsProvider = () => Promise<Credentials | null>;
