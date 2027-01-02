export type QualityLevel = 'uhd' | 'hd' | 'sd';
export type QualityPreference = 'hd' | 'sd' | 'best';
export type SourceKind = 'zattoo' | 'magenta' | 'demo';
export type StreamType = 'hls7' | 'hls' | 'dash' | 'dash_widevine' | 'hls7_fairplay';
export type WatchStreamType = StreamType;
export type PlaybackStreamType = StreamType | 'demo';

export interface LogoSet {
  white?: string;
  black?: string;
}

export interface RawQuality {
  level: string;
  title: string;
  availability: string;
  drmRequired: boolean;
  streamTypes: string[];
  logoWhite84?: string;
  logoBlack84?: string;
}

export interface RawChannel {
  id: string;
  cid: string;
  title: string;
  officialNumber: string | null;
  isRadio: boolean;
  groupIndex: number;
  groupName: string;
  order: number;
  qualities: RawQuality[];
}

export interface RawChannelCatalog {
  channels: RawChannel[];
  groups: string[];
  fetchedAt: string;
}

export type ChannelStatus =
  | 'ready'
  | 'drm'
  | 'not_subscribed'
  | 'not_available'
  | 'radio'
  | 'unsupported';

export interface Channel {
  /** Stabile Zattoo-Kennung (cid), zugleich XMLTV-Channel-ID. */
  id: string;
  /** Anzeigename inklusive Qualitätszusatz, z. B. "Das Erste HD". */
  name: string;
  group: string;
  order: number;
  /** GuideNumber für HDHomeRun; null, wenn nicht nutzbar. */
  number: number | null;
  quality: QualityLevel | null;
  hd: boolean;
  logoUrl: string | null;
  status: ChannelStatus;
  eligible: boolean;
  enabled: boolean;
  /** True, wenn HD verfügbar wäre, aber nur der klare SD-Stream genutzt werden kann. */
  sdFallback: boolean;
  /** True, wenn die gewählte Qualität von Zattoo als DRM-geschützt markiert ist und als klarer Stream durchgereicht wird. */
  drmProtected: boolean;
  note: string | null;
  /** Für den Stream verwendeter Typ: klarer HLS/DASH-Stream oder Widevine-DASH zur Entschlüsselung. */
  streamType: StreamType | null;
  availableQualities: Array<{
    level: string;
    title: string;
    availability: string;
    drmRequired: boolean;
  }>;
}

export interface RawProgram {
  id: string;
  channelId: string;
  start: number;
  stop: number;
  title: string;
  subtitle: string | null;
  description: string | null;
  categories: string[];
  genres: string[];
  imageUrl: string | null;
  season: number | null;
  episode: number | null;
  ageRating: string | null;
}

export interface EpgProgram {
  id: string;
  channelId: string;
  start: number;
  stop: number;
  title: string;
  subtitle: string | null;
  description: string | null;
  categories: string[];
  imageUrl: string | null;
  season: number | null;
  episode: number | null;
  ageRating: string | null;
}

export interface DecryptionKey {
  kid: string;
  key: string;
}

export interface ResolvedStream {
  url: string;
  streamType: PlaybackStreamType;
  headers: Record<string, string>;
  note?: string;
  /** Zattoo hat die Qualität wegen der DRM-/HDCP-Vorgaben reduziert (`drm_limit_applied`). */
  drmLimitApplied?: boolean;
  /** Bei `dash_widevine`/`hls7_fairplay`: Lizenz-URL von Zattoo. */
  licenseUrl?: string;
  /** Bei verschlüsselten Streams: KID/Key-Paare für die CENC-Entschlüsselung durch FFmpeg. */
  decryptionKeys?: DecryptionKey[];
  /** Beste Video-/Audio-Repräsentation im DASH-Manifest (FFmpeg-Streamindex). */
  videoStreamIndex?: number;
  audioStreamIndex?: number;
  /** Audio-Codec der gewählten Repräsentation (z. B. `ec-3`, `mp4a.40.2`). */
  audioCodec?: string | null;
  /** True, wenn die Quelle über den lokalen DASH-Proxy bereits echtzeit-gepaced ist (kein `-re` nötig). */
  pacedExternally?: boolean;
}

export type ConnectionState = 'unconfigured' | 'connecting' | 'connected' | 'error';

export interface ProviderStatus {
  kind: SourceKind;
  state: ConnectionState;
  message: string;
  accountLabel: string | null;
  country: string | null;
  serviceCountry: string | null;
  authenticated: boolean;
  lastError: string | null;
  lastErrorCode: string | null;
  lastConnectedAt: string | null;
  capabilities: {
    replay: boolean;
    recording: boolean;
  };
}

export interface Credentials {
  email: string;
  password: string;
}

export interface ChannelStats {
  total: number;
  eligible: number;
  enabled: number;
  hdEnabled: number;
  sdFallbackEnabled: number;
  drm: number;
  drmPassthrough: number;
  notSubscribed: number;
  notAvailable: number;
  radio: number;
  unsupported: number;
  lastFetchedAt: string | null;
  lastError: string | null;
}

export interface EpgMeta {
  fetchedAt: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  programCount: number;
  channelCount: number;
  refreshing: boolean;
  progressDone: number;
  progressTotal: number;
  lastError: string | null;
}

export interface EpgSummaryProgram {
  channelId: string;
  channelName: string;
  channelNumber: number | null;
  title: string;
  subtitle: string | null;
  description: string | null;
  imageUrl: string | null;
  start: number;
  stop: number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  time: string;
  level: LogLevel;
  scope: string;
  message: string;
}
