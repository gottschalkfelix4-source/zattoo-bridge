import type {
  Channel,
  ChannelStatus,
  QualityLevel,
  QualityPreference,
  RawChannel,
  RawQuality,
  StreamType,
} from './types.js';

const KNOWN_LEVELS = new Set<QualityLevel>(['uhd', 'hd', 'sd']);
const CLEAR_STREAM_PREFERENCE = ['hls7', 'hls', 'dash'] as const;

interface QualityChoice {
  chosen: RawQuality | null;
  streamType: StreamType | null;
  status: ChannelStatus;
  eligible: boolean;
  hd: boolean;
  quality: QualityLevel | null;
  sdFallback: boolean;
  drmProtected: boolean;
  note: string | null;
}

function asQualityLevel(level: string): QualityLevel | null {
  return KNOWN_LEVELS.has(level as QualityLevel) ? (level as QualityLevel) : null;
}

function rank(level: QualityLevel, preference: QualityPreference): number {
  if (preference === 'best') {
    if (level === 'uhd') return 0;
    if (level === 'hd') return 1;
    return 2;
  }
  if (preference === 'sd') {
    if (level === 'sd') return 0;
    if (level === 'hd') return 1;
    return 2;
  }
  // Standard: HD bevorzugen, SD als sinnvoller Fallback, UHD nur wenn sonst nichts geht.
  if (level === 'hd') return 0;
  if (level === 'sd') return 1;
  return 2;
}

/**
 * Bevorzugt bei DRM-geschützten Qualitäten den Widevine-DASH-Stream, weil Zattoo
 * darüber die echte HD-Qualität liefert (die klaren HLS7/DASH-Streams sind bei
 * DRM-Sendern oft nur 768x432). Ohne Widevine-Typ oder bei freien Qualitäten
 * wird der klare Stream-Typ verwendet.
 */
function supportedStreamType(quality: RawQuality): StreamType | null {
  const types = new Set(quality.streamTypes.map((type) => type.toLowerCase()));
  if (quality.drmRequired && types.has('dash_widevine')) return 'dash_widevine';
  return CLEAR_STREAM_PREFERENCE.find((type) => types.has(type)) ?? null;
}

function streamTypeLabel(type: StreamType): string {
  return type === 'hls7' ? 'HLS7' : type === 'hls' ? 'HLS' : type === 'dash_widevine' ? 'DASH/Widevine' : 'DASH';
}

/**
 * Wählt im Abo enthaltene Qualitäten mit einem abspielbaren Stream-Typ.
 * DRM-geschützte Qualitäten mit `dash_widevine` werden über Widevine entschlüsselt
 * und liefern die HD-Qualität. Steht kein Widevine-Stream zur Verfügung, wird –
 * falls angeboten – ein klarer HLS7-/HLS-/DASH-Stream durchgereicht.
 * FairPlay-/PlayReady-Stream-Typen werden nie angefordert.
 */
export function chooseChannelQuality(channel: RawChannel, preference: QualityPreference): QualityChoice {
  if (channel.isRadio) {
    return { chosen: null, streamType: null, status: 'radio', eligible: false, hd: false, quality: null, sdFallback: false, drmProtected: false, note: 'Radioangebote werden nicht als TV-Tuner bereitgestellt.' };
  }

  const available = channel.qualities.filter((quality) => quality.availability === 'available' && asQualityLevel(quality.level) !== null);
  const playable = available
    .map((quality) => ({ quality, level: asQualityLevel(quality.level)!, streamType: supportedStreamType(quality) }))
    .filter((entry): entry is { quality: RawQuality; level: QualityLevel; streamType: StreamType } => entry.streamType !== null)
    .sort((a, b) => rank(a.level, preference) - rank(b.level, preference));

  if (playable.length === 0) {
    if (available.length === 0) {
      const notSubscribed = channel.qualities.some((quality) => quality.availability === 'login_subscribable' || quality.availability === 'not_subscribed');
      return {
        chosen: null,
        streamType: null,
        status: notSubscribed ? 'not_subscribed' : 'not_available',
        eligible: false,
        hd: false,
        quality: null,
        sdFallback: false,
        drmProtected: false,
        note: notSubscribed ? 'Nicht im Abo enthalten.' : 'Für diesen Account derzeit nicht verfügbar.',
      };
    }
    const anyClear = available.some((quality) => !quality.drmRequired);
    return {
      chosen: null,
      streamType: null,
      status: anyClear ? 'unsupported' : 'drm',
      eligible: false,
      hd: false,
      quality: null,
      sdFallback: false,
      drmProtected: false,
      note: anyClear
        ? 'Kein unterstützter HLS7/HLS/DASH-Stream verfügbar.'
        : 'Nur DRM-Stream-Typen ohne Widevine- oder klaren Stream (z. B. FairPlay/PlayReady) verfügbar.',
    };
  }

  const selected = playable[0]!;
  const hd = selected.level === 'hd' || selected.level === 'uhd';
  let sdFallback = false;
  const notes: string[] = [];

  if (selected.level === 'sd') {
    const hdEntry = available.find((quality) => quality.level === 'hd' || quality.level === 'uhd');
    if (hdEntry) {
      sdFallback = true;
      notes.push(hdEntry.drmRequired
        ? 'SD-Fallback: HD ist DRM-geschützt.'
        : 'SD-Fallback: Bevorzugte HD-Qualität ist nicht im Abo enthalten.');
    }
  }
  if (selected.level === 'uhd' && preference !== 'best') {
    notes.push('UHD-Fallback, da kein passender HD-/SD-Stream verfügbar ist.');
  }
  const drmProtected = selected.quality.drmRequired;
  if (drmProtected) {
    notes.push(selected.streamType === 'dash_widevine'
      ? 'DRM-geschützter Sender – HD-Stream wird per Widevine/FairPlay entschlüsselt und durchgereicht.'
      : `DRM-geschützter Sender – klarer ${streamTypeLabel(selected.streamType)}-Stream wird durchgereicht.`);
  }

  return {
    chosen: selected.quality,
    streamType: selected.streamType,
    status: 'ready',
    eligible: true,
    hd,
    quality: selected.level,
    sdFallback,
    drmProtected,
    note: notes.length > 0 ? notes.join(' ') : null,
  };
}

export function buildChannel(
  raw: RawChannel,
  preference: QualityPreference,
  enabled: boolean,
  number: number | null,
): Channel {
  const choice = chooseChannelQuality(raw, preference);
  const logo = choice.chosen?.logoWhite84
    ?? raw.qualities.find((quality) => quality.logoWhite84)?.logoWhite84
    ?? null;
  const name = choice.chosen?.title?.trim() || raw.title;

  return {
    id: raw.cid,
    name,
    group: raw.groupName,
    order: raw.order,
    number: choice.eligible ? number : null,
    quality: choice.quality,
    hd: choice.hd,
    logoUrl: logo,
    status: choice.status,
    eligible: choice.eligible,
    enabled: choice.eligible && enabled,
    sdFallback: choice.sdFallback,
    drmProtected: choice.drmProtected,
    note: choice.note,
    streamType: choice.streamType,
    availableQualities: raw.qualities.map((quality) => ({
      level: quality.level,
      title: quality.title,
      availability: quality.availability,
      drmRequired: quality.drmRequired,
    })),
  };
}
