import type { RawChannel, RawChannelCatalog, RawProgram, RawQuality } from '../domain/types.js';

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function cleanString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function toNumber(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(num) ? num : null;
}

function toIntOrNull(value: unknown): number | null {
  const num = toNumber(value);
  return num === null ? null : Math.trunc(num);
}

function resolveAssetUrl(value: string | undefined, base: string): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value, base.endsWith('/') ? base : `${base}/`).toString();
  } catch {
    return undefined;
  }
}

function httpsUrl(value: unknown): string | null {
  const text = cleanString(value);
  if (!text) return null;
  if (text.startsWith('//')) return `https:${text}`;
  if (text.startsWith('http://')) return `https://${text.slice('http://'.length)}`;
  if (text.startsWith('https://')) return text;
  return null;
}

export function mapQuality(raw: unknown): RawQuality | null {
  const q = asRecord(raw);
  if (!q) return null;
  const level = cleanString(q.level)?.toLowerCase();
  if (!level) return null;
  const streamTypes = asArray(q.stream_types)
    .map((entry) => cleanString(entry)?.toLowerCase())
    .filter((entry): entry is string => Boolean(entry));
  return {
    level,
    title: cleanString(q.title) ?? '',
    availability: cleanString(q.availability)?.toLowerCase() ?? 'unavailable',
    drmRequired: q.drm_required === true,
    streamTypes,
    logoWhite84: cleanString(q.logo_white_84) ?? undefined,
    logoBlack84: cleanString(q.logo_black_84) ?? undefined,
  };
}

function readGroups(doc: UnknownRecord): string[] {
  const groups = asArray(doc.groups);
  if (groups.length > 0) {
    return groups.map((group) => {
      const record = asRecord(group);
      return cleanString(record?.name ?? group) ?? 'Weitere Sender';
    });
  }

  // Ältere Antwortvariante mit channel_groups[].channels[].
  const channelGroups = asArray(doc.channel_groups);
  return channelGroups.map((group) => cleanString(asRecord(group)?.name) ?? 'Weitere Sender');
}

function readChannelArray(doc: UnknownRecord): unknown[] {
  const direct = asArray(doc.channels);
  if (direct.length > 0) return direct;
  const grouped = asArray(doc.channel_groups);
  return grouped.flatMap((group) => asArray(asRecord(group)?.channels));
}

/**
 * Wandelt die Zattoo-Kanalantwort (v3 oder ältere channel_groups-Variante) in ein
 * internes, quellenunabhängiges Format um. Unbekannte Felder werden ignoriert.
 */
export function mapZattooChannels(
  rawDoc: unknown,
  assets: { logoBaseUrl?: string; imageBaseUrl?: string } = {},
  fetchedAt = new Date().toISOString(),
): RawChannelCatalog {
  const doc = asRecord(rawDoc) ?? {};
  const groups = readGroups(doc);
  const channels: RawChannel[] = [];
  const logoBase = assets.logoBaseUrl || 'https://images.zattic.com/logos';

  readChannelArray(doc).forEach((entry, index) => {
    const channel = asRecord(entry);
    if (!channel) return;
    const cid = cleanString(channel.cid) ?? cleanString(channel.id);
    if (!cid) return;
    const id = cleanString(channel.id) ?? cid;
    const groupIndexRaw = toIntOrNull(channel.group_index);
    const groupIndex = groupIndexRaw !== null && groupIndexRaw >= 0 ? groupIndexRaw : 0;
    const groupName = groups[groupIndex] ?? cleanString(channel.group) ?? 'Weitere Sender';
    const qualities = asArray(channel.qualities)
      .map(mapQuality)
      .filter((quality): quality is RawQuality => quality !== null)
      .map((quality) => ({
        ...quality,
        logoWhite84: resolveAssetUrl(quality.logoWhite84, logoBase),
        logoBlack84: resolveAssetUrl(quality.logoBlack84, logoBase),
      }));

    channels.push({
      id,
      cid,
      title: cleanString(channel.title) ?? cleanString(channel.name) ?? qualityTitle(qualities, cid),
      officialNumber: cleanString(channel.number),
      isRadio: channel.is_radio === true,
      groupIndex,
      groupName,
      order: index,
      qualities,
    });
  });

  return { channels, groups, fetchedAt };
}

function qualityTitle(qualities: RawQuality[], fallback: string): string {
  return qualities.find((quality) => quality.title)?.title ?? fallback;
}

/**
 * Normalisiert die Guide-Antwort. Unterstützt {channels: {cid: [...]}} und
 * {channels: [{cid, programs: [...]}]}. Programme ohne Titel/Zeit werden verworfen.
 */
export function mapZattooGuide(rawDoc: unknown): Record<string, RawProgram[]> {
  const root = asRecord(rawDoc);
  const channelsField = root?.channels;
  const byChannel: Record<string, RawProgram[]> = {};

  const process = (cid: string, rawPrograms: unknown): void => {
    if (!Array.isArray(rawPrograms)) return;
    const list = byChannel[cid] ?? (byChannel[cid] = []);
    for (const raw of rawPrograms) {
      const program = mapProgram(cid, raw);
      if (program) list.push(program);
    }
  };

  if (Array.isArray(channelsField)) {
    for (const entry of channelsField) {
      const record = asRecord(entry);
      if (!record) continue;
      const cid = cleanString(record.cid) ?? cleanString(record.id);
      if (!cid) continue;
      process(cid, record.programs ?? record.programmes);
    }
  } else {
    const record = asRecord(channelsField);
    if (record) {
      for (const [cid, programs] of Object.entries(record)) process(cid, programs);
    }
  }

  return byChannel;
}

function mapProgram(channelId: string, raw: unknown): RawProgram | null {
  const p = asRecord(raw);
  if (!p) return null;
  const start = toNumber(p.s);
  const stop = toNumber(p.e);
  const title = cleanString(p.t);
  if (start === null || stop === null || stop <= start || !title) return null;

  const imageUrl = httpsUrl(p.i_url)
    ?? (cleanString(p.i_t) ? `https://images.zattic.com/cms/${encodeURIComponent(cleanString(p.i_t)!)}/format_480x360.jpg` : null);

  const genres = asArray(p.g).map((entry) => cleanString(entry)).filter((entry): entry is string => Boolean(entry));
  const categories = asArray(p.c).map((entry) => cleanString(entry)).filter((entry): entry is string => Boolean(entry));

  return {
    id: cleanString(p.id) ?? `${channelId}:${Math.trunc(start)}:${title}`,
    channelId,
    start: Math.trunc(start),
    stop: Math.trunc(stop),
    title,
    subtitle: cleanString(p.et),
    description: cleanString(p.d),
    categories,
    genres,
    imageUrl,
    season: toIntOrNull(p.s_no),
    episode: toIntOrNull(p.e_no),
    ageRating: cleanString(p.yp_r) ?? cleanString(p.age_rating),
  };
}

export { asRecord, cleanString, toNumber };
