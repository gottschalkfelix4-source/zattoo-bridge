import { randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import type { Credentials } from '../domain/types.js';
import type {
  ResolvedVodStream,
  VodCatalog,
  VodCategory,
  VodItem,
  VodMediaType,
  VodStreamType,
} from '../domain/vod-types.js';
import type { Logger } from '../util/logger.js';
import type { Magenta2LiveSession } from './magenta2-client.js';

const SSO2_BASE = 'https://ssom2.beta.magentatv.de';
const IDM_FACTORX = 'https://accounts.login.idm.telekom.com/factorx';
const VOD_MENU_URL = 'https://tvhubs.t-online.de/v2/iptv2015acc/DocumentGroupRedirect/TVHS_DG_TV_VoD_AppEntertainTVSerien?whiteLabelId=megathek';
const VOD_ASSET_BASE = 'https://tvhubs.t-online.de/v2/iptv2015acc/AssetRedirect/';
const VOD_PLAYER_BASE = 'https://tvhubs.t-online.de/v2/iptv2015acc/PlayerRedirect/';
const VOD_BOOTSTRAP_URL = 'https://wcps.t-online.de/bootstrap/iptv2015/v1/manifest';
const VOD_LICENSE_URL = 'https://licf-iptv.dmm.t-online.de/v1.0/WidevineLicenseAcquisition.ashx';
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface MagentaVodSessionSnapshot {
  deviceToken: string;
  tAuth: string;
  vodToken: string;
  personaToken?: string;
  userId?: string;
  deviceId: string;
  licenseUrl?: string;
}

export interface MagentaVodClientOptions {
  logger: Logger;
  deviceId: string;
  fetchImpl?: typeof fetch;
  getCredentials?: () => Promise<Credentials | null>;
  getLiveSession?: () => Promise<Magenta2LiveSession | null>;
  loadSession?: () => Promise<MagentaVodSessionSnapshot | null>;
  saveSession?: (session: MagentaVodSessionSnapshot | null) => Promise<void>;
}

type JsonObject = Record<string, unknown>;
type FetchResult = { response: Response; url: string; history: string[] };

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstString(record: JsonObject, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function firstNumber(record: JsonObject, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function hrefOf(value: unknown): string | undefined {
  if (!isObject(value)) return undefined;
  const href = firstString(value, ['href', 'url']);
  return href && /^https?:\/\//i.test(href) ? href : undefined;
}

function imageUrl(record: JsonObject): string | undefined {
  const direct = hrefOf(record.image) || hrefOf(record.iconImage) || hrefOf(record.poster);
  if (direct) return direct;
  const images = record.images;
  if (Array.isArray(images)) {
    for (const image of images) {
      const url = hrefOf(image);
      if (url) return url;
    }
  }
  return undefined;
}

function playerUrlFromPartner(partner: unknown): string | undefined {
  if (!isObject(partner) || !Array.isArray(partner.features)) return undefined;
  for (const feature of partner.features) {
    if (!isObject(feature)) continue;
    const url = hrefOf(feature.player);
    if (url) return url;
  }
  return undefined;
}

function playerUrlFromContent(content: JsonObject): string | undefined {
  const partners = content.partnerInformation;
  if (Array.isArray(partners)) {
    for (const partner of partners) {
      const url = playerUrlFromPartner(partner);
      if (url) return url;
    }
  }
  return undefined;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseFormInputs(source: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of source.matchAll(/<input\b([^>]*)>/gi)) {
    const attributes = match[1] ?? '';
    const name = /\bname\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1];
    const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1]?.toLowerCase();
    const value = /\bvalue\s*=\s*["']([^"']*)["']/i.exec(attributes)?.[1];
    if (name && (type === 'hidden' || value !== undefined)) fields[decodeHtml(name)] = decodeHtml(value ?? '');
  }
  return fields;
}

function resolveAction(action: string | undefined, pageUrl: string): string {
  if (!action) return pageUrl;
  try {
    return new URL(action, pageUrl).toString();
  } catch {
    // Bei einer ungültigen Action bleibt der bisherige Wert erhalten;
    // der folgende Request erzeugt dann eine klare Protocol-/Network-Meldung.
    return pageUrl;
  }
}

function hiddenForm(html: string, pageUrl: string): { action: string; fields: Record<string, string> } | null {
  let best: { action: string; fields: Record<string, string>; score: number } | null = null;
  for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const formTag = match[1] ?? '';
    const actionMatch = /\baction\s*=\s*["']([^"']+)["']/i.exec(formTag);
    const actionRaw = actionMatch ? decodeHtml(actionMatch[1]!) : undefined;
    const fields = parseFormInputs(match[2] ?? '');
    const text = `${actionRaw ?? ''} ${Object.keys(fields).join(' ')}`;
    const score = /pw_usr|pw_pwd|hidden_usr|passid02|factorx/i.test(text) ? 2 : 1;
    if (!best || score > best.score) best = { action: resolveAction(actionRaw, pageUrl), fields, score };
  }
  if (best) return { action: best.action, fields: best.fields };

  // Manche Telekom-Seiten verwenden keine klassische <form>, sondern versteckte Inputs.
  const globalFields = parseFormInputs(html);
  return Object.keys(globalFields).length > 0 ? { action: pageUrl, fields: globalFields } : null;
}

function extractLoginRedirect(html: string): string | null {
  const patterns = [
    /["']?loginRedirectUrl["']?\s*[:=]\s*["']([^"']+)["']/i,
    /["']?login_redirect_url["']?\s*[:=]\s*["']([^"']+)["']/i,
    /name\s*=\s*["']loginRedirectUrl["'][^>]*value\s*=\s*["']([^"']+)["']/i,
    /value\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']loginRedirectUrl["']/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1]) return decodeHtml(match[1]);
  }
  const urlMatch = /https:\/\/accounts\.login\.idm\.telekom\.com\/[^"'\s<>]+/i.exec(html);
  return urlMatch ? decodeHtml(urlMatch[0]) : null;
}

function codeStateFromUrl(pageUrl: string): { code: string; state: string } | null {
  try {
    const url = new URL(pageUrl);
    const code = url.searchParams.get('code') || url.searchParams.get('returnCode');
    const state = url.searchParams.get('state');
    return code && state ? { code, state } : null;
  } catch {
    return null;
  }
}

function extractCodeAndState(html: string, pageUrl: string, history: string[] = []): { code: string; state: string } | null {
  const fromUrl = codeStateFromUrl(pageUrl);
  if (fromUrl) return fromUrl;
  for (const visited of [...history].reverse()) {
    const fromHistory = codeStateFromUrl(visited);
    if (fromHistory) return fromHistory;
  }
  const read = (name: string): string | undefined => {
    const patterns = [
      new RegExp(`name\\s*=\\s*["']${name}["'][^>]*value\\s*=\\s*["']([^"']+)["']`, 'i'),
      new RegExp(`value\\s*=\\s*["']([^"']+)["'][^>]*name\\s*=\\s*["']${name}["']`, 'i'),
      new RegExp(`${name}\\s*[:=]\\s*["']([^"']+)["']`, 'i'),
    ];
    for (const pattern of patterns) {
      const match = pattern.exec(html);
      if (match?.[1]) return decodeHtml(match[1]);
    }
    return undefined;
  };
  const resolvedCode = read('returnCode') || read('code');
  const resolvedState = read('state');
  return resolvedCode && resolvedState ? { code: resolvedCode, state: resolvedState } : null;
}

function smilMediaUrl(body: string, baseUrl: string): string | undefined {
  const match = /<(?:[a-z0-9]+:)?media\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(body);
  if (!match?.[1]) return undefined;
  const raw = decodeHtml(match[1]).trim();
  if (!raw) return undefined;
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return /^https?:\/\//i.test(raw) ? raw : undefined;
  }
}

function mediaType(value: string | undefined): VodMediaType {
  const normalized = value?.toLowerCase() ?? '';
  if (normalized.includes('episode')) return 'episode';
  if (normalized.includes('series') || normalized.includes('season') || normalized.includes('show')) return 'series';
  if (normalized.includes('movie') || normalized.includes('film')) return 'movie';
  return 'other';
}

function normalizeThumbnail(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^https?:\/\//i.test(value)) return value;
  return undefined;
}

function assetMediaType(record: JsonObject, id: string): VodMediaType {
  const type = firstString(record, ['vodType', 'contentType', 'assetType', 'documentType', 'type'])?.toLowerCase() ?? '';
  if (type.includes('episode') || id.includes('EP')) return 'episode';
  if (type.includes('season') || type.includes('series') || id.includes('SEASON') || id.includes('SERIES') || record.seriesTitle) return 'series';
  if (type.includes('movie') || id.includes('MOVIE') || id.includes('MV')) return 'movie';
  return mediaType(type);
}

function assetFromRecord(record: JsonObject, category: string): VodItem | null {
  const id = firstString(record, ['id', 'assetId', 'contentId', 'guid']);
  const title = firstString(record, ['title', 'name', 'originalTitle']);
  if (!id || !title) return null;
  const detailsUrl = hrefOf(record.details) || hrefOf(record.detailPage);
  const playerUrl = playerUrlFromContent(record) || hrefOf(record.player);
  const runtimeSeconds = firstNumber(record, ['runtimeInSeconds', 'durationSec']);
  const runtimeMinutes = firstNumber(record, ['runtime', 'duration']);
  const season = firstNumber(record, ['seasonNumber', 'season']);
  const episode = firstNumber(record, ['assetOrdinal', 'episodeNumber', 'episode']);
  const year = firstNumber(record, ['year', 'releaseYear', 'productionYear', 'yearOfProduction']);
  const thumbnailUrl = imageUrl(record);
  const mediaType = assetMediaType(record, id);
  return {
    id,
    title,
    mediaType,
    category,
    ...(firstString(record, ['description', 'longDescription', 'teaser']) ? { description: firstString(record, ['description', 'longDescription', 'teaser'])! } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(firstString(record, ['seriesTitle', 'showTitle']) ? { seriesTitle: firstString(record, ['seriesTitle', 'showTitle'])! } : {}),
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined && mediaType === 'episode' ? { episode } : {}),
    ...(runtimeSeconds !== undefined ? { durationSec: runtimeSeconds } : runtimeMinutes !== undefined ? { durationSec: runtimeMinutes * 60 } : {}),
    ...(detailsUrl ? { detailsUrl } : {}),
    ...(playerUrl ? { playerUrl } : {}),
  };
}

function hasChildrenFor(record: JsonObject): boolean {
  return ['children', 'documents', 'entries', 'assets'].some(
    (key) => Array.isArray(record[key]) && (record[key] as unknown[]).length > 0,
  );
}

function itemFromObject(record: JsonObject, category: string): VodItem | null {
  const id = firstString(record, [
    'assetId', 'documentId', 'contentId', 'id', 'guid', 'assetUri', 'contentUri', 'documentUri', 'uri',
  ]);
  const title = firstString(record, ['title', 'name', 'headline', 'documentTitle', 'assetTitle', 'label']);
  if (!id || !title) return null;
  const type = firstString(record, ['mediaType', 'contentType', 'assetType', 'documentType', 'type']);
  const normalizedType = type?.toLowerCase() ?? '';
  const hasChildren = hasChildrenFor(record);
  // Gruppen-, Menü- und Ordnerobjekte sind keine VOD-Medien.
  if (hasChildren && !firstString(record, ['assetId', 'documentId', 'contentId'])) return null;
  if (normalizedType && /(category|group|menu|folder)/.test(normalizedType)) return null;
  const description = firstString(record, ['description', 'teaser', 'synopsis', 'shortDescription', 'longDescription']);
  const thumbnail = firstString(record, ['thumbnailUrl', 'thumbnail', 'imageUrl', 'image', 'poster', 'artwork', 'still', 'preview']);
  const year = firstNumber(record, ['year', 'releaseYear', 'productionYear']);
  const season = firstNumber(record, ['season', 'seasonNumber']);
  const episode = firstNumber(record, ['episode', 'episodeNumber']);
  const durationSec = firstNumber(record, ['durationSec', 'duration', 'runtimeSec']);
  const seriesTitle = firstString(record, ['seriesTitle', 'showTitle', 'series']);
  return {
    id,
    title,
    mediaType: mediaType(type),
    category: firstString(record, ['category', 'categoryTitle', 'groupTitle', 'documentGroupTitle', 'menuTitle']) || category,
    ...(description ? { description } : {}),
    ...(normalizeThumbnail(thumbnail) ? { thumbnailUrl: normalizeThumbnail(thumbnail) } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(seriesTitle ? { seriesTitle } : {}),
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
  };
}

function collectItems(payload: unknown, category = 'Mediathek', result = new Map<string, VodItem>()): Map<string, VodItem> {
  if (Array.isArray(payload)) {
    for (const entry of payload) collectItems(entry, category, result);
    return result;
  }
  if (!isObject(payload)) return result;
  const item = itemFromObject(payload, category);
  if (item && !result.has(item.id)) result.set(item.id, item);
  const normalizedType = firstString(payload, ['mediaType', 'contentType', 'assetType', 'documentType', 'type'])?.toLowerCase() ?? '';
  const isGroup = hasChildrenFor(payload) || /(category|group|menu|folder)/.test(normalizedType);
  const ownCategory = firstString(payload, ['category', 'categoryTitle', 'groupTitle', 'documentGroupTitle', 'menuTitle'])
    || (isGroup ? firstString(payload, ['title', 'name', 'headline']) : undefined)
    || category;
  for (const [key, value] of Object.entries(payload)) {
    // Stream-/Metadatenobjekte ohne eigene ID müssen nicht als Katalogeinträge duplicates werden.
    if (key === 'streams' || key === 'player' || key === 'license' || key === 'drm') continue;
    collectItems(value, ownCategory, result);
  }
  return result;
}

function makeCatalog(items: VodItem[]): VodCatalog {
  const uniqueItems = new Map<string, VodItem>();
  for (const item of items) {
    if (!uniqueItems.has(item.id)) uniqueItems.set(item.id, item);
  }
  const unique = [...uniqueItems.values()];
  if (unique.length === 0) {
    throw new AppError('MAGENTA_VOD_PARSE', 'Der MagentaTV-VOD-Katalog enthält keine lesbaren Medien.', 502);
  }
  const categories = new Map<string, VodCategory>();
  for (const item of unique) {
    const categoryTitle = item.category || 'Mediathek';
    const categoryId = categoryTitle.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, '-').replace(/^-|-$/g, '') || 'mediathek';
    const existing = categories.get(categoryId);
    if (existing) existing.items.push(item);
    else categories.set(categoryId, { id: categoryId, title: categoryTitle, items: [item] });
  }
  return {
    source: 'magenta',
    fetchedAt: new Date().toISOString(),
    categories: [...categories.values()],
    items: unique,
  };
}

function parseCatalog(payload: unknown): VodCatalog {
  return makeCatalog([...collectItems(payload).values()]);
}

interface StructuredLane {
  title: string;
  url: string;
}

function structuredLanes(payload: unknown): StructuredLane[] {
  if (!isObject(payload) || !isObject(payload.content) || !Array.isArray(payload.content.lanes)) return [];
  const lanes: StructuredLane[] = [];
  for (const lane of payload.content.lanes) {
    if (!isObject(lane)) continue;
    const title = firstString(lane, ['title', 'name', 'stageTitle']) || 'Mediathek';
    let url = hrefOf(lane.laneContentLink);
    if (!url && Array.isArray(lane.technicalTiles)) {
      for (const tile of lane.technicalTiles) {
        if (!isObject(tile) || !isObject(tile.teaser)) continue;
        url = hrefOf(tile.teaser.details);
        if (url) break;
      }
    }
    if (url) lanes.push({ title, url });
  }
  return lanes;
}

function laneItems(payload: unknown, category: string): VodItem[] {
  if (!isObject(payload) || !isObject(payload.content) || !Array.isArray(payload.content.items)) return [];
  const result = new Map<string, VodItem>();
  for (const entry of payload.content.items) {
    if (!isObject(entry)) continue;
    const entryType = firstString(entry, ['type'])?.toLowerCase() ?? '';
    if (entryType && !/(asset|movie|episode|season|series)/.test(entryType)) continue;
    const item = assetFromRecord(entry, category);
    if (item && !result.has(item.id)) result.set(item.id, item);
  }
  return [...result.values()];
}

function detailsItem(record: JsonObject, parent: VodItem, mediaType: VodMediaType): VodItem | null {
  const asset = assetFromRecord(record, parent.category);
  if (!asset) return null;
  const detailsUrl = hrefOf(record.detailPage) || parent.detailsUrl;
  const playerUrl = playerUrlFromContent(record) || asset.playerUrl;
  return {
    ...parent,
    ...asset,
    category: parent.category,
    mediaType,
    seriesTitle: parent.seriesTitle || asset.seriesTitle,
    season: parent.season ?? asset.season,
    episode: asset.episode ?? parent.episode,
    ...(detailsUrl ? { detailsUrl } : {}),
    ...(playerUrl ? { playerUrl } : {}),
  };
}

function detailsItems(payload: unknown, parent: VodItem): VodItem[] {
  if (!isObject(payload) || !isObject(payload.content)) return [];
  const content = payload.content;
  const info = isObject(content.contentInformation) ? content.contentInformation : {};
  const type = firstString(content, ['type'])?.toLowerCase() ?? '';
  const subAssets = isObject(content.multiAssetInformation) && Array.isArray(content.multiAssetInformation.subAssetDetails)
    ? content.multiAssetInformation.subAssetDetails
    : [];
  if (type === 'season' || type === 'series') {
    if (type === 'series' && subAssets.some((entry) => isObject(entry) && firstString(entry, ['type'])?.toLowerCase() === 'season')) {
      return subAssets.flatMap((entry) => {
        if (!isObject(entry) || !isObject(entry.contentInformation)) return [];
        const season = detailsItem(entry.contentInformation, parent, 'series');
        if (!season) return [];
        const detailsUrl = hrefOf(entry.contentInformation.detailPage);
        return detailsUrl ? [{ ...season, detailsUrl }] : [];
      });
    }
    return subAssets.flatMap((entry) => {
      if (!isObject(entry) || !isObject(entry.contentInformation)) return [];
      const episode = detailsItem(entry.contentInformation, parent, 'episode');
      if (!episode) return [];
      const playerUrl = playerUrlFromContent(entry);
      return playerUrl ? [{ ...episode, playerUrl }] : [episode];
    });
  }
  const item = detailsItem(info, parent, type === 'episode' ? 'episode' : 'movie');
  if (!item) return [];
  const playerUrl = playerUrlFromContent(content);
  return playerUrl ? [{ ...item, playerUrl }] : [item];
}

interface PlayerRepresentation {
  url: string;
  contentNumber: string;
  quality: string;
}

function playerRepresentations(payload: unknown): PlayerRepresentation[] {
  if (!isObject(payload) || !isObject(payload.content) || !isObject(payload.content.feature)) return [];
  const feature = payload.content.feature;
  if (!Array.isArray(feature.representations)) return [];
  const result: PlayerRepresentation[] = [];
  for (const representation of feature.representations) {
    if (!isObject(representation)) continue;
    const type = firstString(representation, ['type'])?.toLowerCase() ?? '';
    if (!type.includes('mpegdash') && !type.includes('mpeg-dash')) continue;
    if (!Array.isArray(representation.contentPackages)) continue;
    for (const packageEntry of representation.contentPackages) {
      if (!isObject(packageEntry)) continue;
      const url = hrefOf(packageEntry.media);
      if (!url) continue;
      result.push({
        url,
        contentNumber: firstString(packageEntry, ['contentNumber']) || '1',
        quality: firstString(representation, ['quality']) || 'SD',
      });
    }
  }
  const rank = (quality: string): number => quality === 'UHD' ? 3 : quality === 'HD' ? 2 : 1;
  return result.sort((a, b) => rank(b.quality) - rank(a.quality));
}

function extractStream(payload: unknown): { url: string; streamType: VodStreamType; licenseUrl?: string } | null {
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      const found = extractStream(entry);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(payload)) return null;
  const url = firstString(payload, ['streamingUrl', 'streamUrl', 'playbackUrl', 'manifestUrl', 'dashUrl', 'hlsUrl', 'm3u8Url', 'url']);
  if (url && /^https?:\/\//i.test(url)) {
    const format = firstString(payload, ['format', 'streamType', 'mimeType', 'contentType'])?.toLowerCase() ?? '';
    const drm = firstString(payload, ['drm', 'drmType', 'protection'])?.toLowerCase() ?? '';
    const streamType: VodStreamType = format.includes('hls') || url.includes('.m3u8')
      ? 'hls'
      : format.includes('dash') || format.includes('widevine') || drm.includes('widevine') || url.includes('.mpd')
        ? 'dash_widevine'
        : 'dash_widevine';
    const licenseUrl = firstString(payload, ['licenseUrl', 'license', 'licenseAcquisitionUrl', 'widevineLicenseUrl']);
    return { url, streamType, ...(licenseUrl ? { licenseUrl } : {}) };
  }
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'category' || key === 'metadata') continue;
    const found = extractStream(value);
    if (found) return found;
  }
  return null;
}

function parseJsonResponse(response: Response): Promise<unknown> {
  return response.json().catch(() => {
    throw new AppError('MAGENTA_VOD_PROTOCOL', 'MagentaTV hat eine unerwartete Antwort zurückgegeben.', 502);
  });
}

class CookieJar {
  private readonly cookies = new Map<string, string>();

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  store(response: Response): void {
    const values = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean) as string[];
    for (const value of values) {
      const pair = value.split(';', 1)[0];
      const separator = pair?.indexOf('=') ?? -1;
      if (separator <= 0) continue;
      this.cookies.set(pair!.slice(0, separator), pair!.slice(separator + 1));
    }
  }
}

/** Katalog und Player-Endpunkte der Megathek; der Web-Login liefert TAuth/VOD-Token. */
export class MagentaVodClient {
  private readonly logger: Logger;
  private readonly deviceId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly getCredentials?: () => Promise<Credentials | null>;
  private readonly getLiveSession?: () => Promise<Magenta2LiveSession | null>;
  private readonly loadSession?: () => Promise<MagentaVodSessionSnapshot | null>;
  private readonly saveSession?: (session: MagentaVodSessionSnapshot | null) => Promise<void>;
  private readonly cookies = new CookieJar();
  private session: MagentaVodSessionSnapshot | null = null;
  private loginPromise: Promise<MagentaVodSessionSnapshot> | null = null;
  private loginFailure: { at: number; error: AppError } | null = null;

  constructor(options: MagentaVodClientOptions) {
    this.logger = options.logger;
    this.deviceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(options.deviceId)
      ? options.deviceId
      : randomUUID();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.getCredentials = options.getCredentials;
    this.getLiveSession = options.getLiveSession;
    this.loadSession = options.loadSession;
    this.saveSession = options.saveSession;
  }

  async init(): Promise<void> {
    if (!this.loadSession) return;
    this.session = await this.loadSession();
  }

  private async request(url: string, init: RequestInit = {}, depth = 0): Promise<FetchResult> {
    if (depth > 12) throw new AppError('MAGENTA_VOD_PROTOCOL', 'Zu viele Weiterleitungen beim MagentaTV-Login.', 502);
    const headers = new Headers(init.headers);
    if (!headers.has('User-Agent')) headers.set('User-Agent', USER_AGENT);
    if (!headers.has('Accept')) headers.set('Accept', 'application/json, text/html, */*');
    const cookie = this.cookies.header();
    if (cookie) headers.set('Cookie', cookie);
    let response: Response;
    try {
      const timeout = AbortSignal.timeout(30_000);
      const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      response = await this.fetchImpl(url, { ...init, headers, redirect: 'manual', signal });
    } catch (error) {
      if ((error as Error).name === 'AbortError' || init.signal?.aborted) {
        throw new AppError('ABORTED', 'Der MagentaTV-Zugriff wurde abgebrochen.', 499);
      }
      throw new AppError('MAGENTA_VOD_NETWORK', `MagentaTV ist nicht erreichbar: ${(error as Error).message}`, 502, true);
    }
    this.cookies.store(response);
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      const nextUrl = new URL(location, url).toString();
      // Auch redirected Telekom-Endpunkte erwarten Device-, Session- und
      // Authorization-Header. Sie dürfen beim Follow nicht verloren gehen.
      const redirectHeaders = new Headers(headers);
      redirectHeaders.delete('content-type');
      redirectHeaders.delete('content-length');
      const followed = await this.request(nextUrl, { method: 'GET', headers: redirectHeaders }, depth + 1);
      return { ...followed, history: [url, ...followed.history] };
    }
    if (!response.ok) {
      const target = new URL(url);
      const endpoint = `${target.origin}${target.pathname}`;
      const challenge = response.headers.get('www-authenticate');
      const detail = (await response.text().catch(() => '')).trim().slice(0, 300);
      const suffix = [challenge, detail].filter(Boolean).join(' ');
      throw new AppError(
        'MAGENTA_VOD_HTTP',
        `MagentaTV antwortet mit HTTP ${response.status} (${endpoint}).${suffix ? ` ${suffix}` : ''}`,
        response.status === 401 || response.status === 403 ? 401 : 502,
        true,
      );
    }
    return { response, url, history: [url] };
  }

  private async requestJson(url: string, init: RequestInit = {}): Promise<unknown> {
    const result = await this.request(url, init);
    return parseJsonResponse(result.response);
  }

  private authHeaders(): Record<string, string> {
    if (!this.session) return {};
    const token = this.session.vodToken || this.session.tAuth;
    return { authorization: `TAuth realm="ngtvvod",tauth_token="${token}"` };
  }

  private playerAuthHeaders(): Record<string, string> {
    return {
      ...this.authHeaders(),
      'x-device-authorization': `TAuth realm="device",device_token="${this.session?.deviceToken ?? ''}"`,
    };
  }

  private async fetchStructuredCatalog(menuPayload: unknown): Promise<VodCatalog> {
    const lanes = structuredLanes(menuPayload);
    const results: VodItem[][] = [];
    // Nicht alle Lanes gleichzeitig anfragen: der TVHubs-Endpunkt bricht bei
    // zu vielen parallelen Verbindungen mit "fetch failed" ab.
    const concurrency = 3;
    for (let index = 0; index < lanes.length; index += concurrency) {
      const batch = lanes.slice(index, index + concurrency);
      const batchResults = await Promise.all(batch.map(async (lane) => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const payload = await this.requestJson(lane.url, { headers: this.authHeaders() });
            return laneItems(payload, lane.title);
          } catch (error) {
            if (attempt === 0 && error instanceof AppError && error.code === 'MAGENTA_VOD_NETWORK') {
              await new Promise((resolve) => setTimeout(resolve, 300));
              continue;
            }
            this.logger.warn('magenta-vod', `Lane ${lane.title} konnte nicht geladen werden: ${(error as Error).message}`);
            return [];
          }
        }
        return [];
      }));
      results.push(...batchResults);
    }
    return makeCatalog(results.flat());
  }

  private async loadCatalog(): Promise<VodCatalog> {
    const payload = await this.requestJson(VOD_MENU_URL, { headers: this.authHeaders() });
    if (structuredLanes(payload).length > 0) return this.fetchStructuredCatalog(payload);
    return parseCatalog(payload);
  }

  async fetchCatalog(): Promise<VodCatalog> {
    try {
      return await this.loadCatalog();
    } catch (error) {
      if (error instanceof AppError && (
        error.code === 'MAGENTA_VOD_HTTP'
        || error.code === 'MAGENTA_VOD_PROTOCOL'
        || (error.code === 'MAGENTA_VOD_PARSE' && !this.session)
      )) {
        if (this.session && error.code === 'MAGENTA_VOD_HTTP' && error.status === 401) {
          await this.clearSession();
        }
        // Der Menü-Endpunkt kann eine Sitzungsanmeldung verlangen oder nur einen Gastkatalog liefern.
        await this.ensureSession();
        return this.loadCatalog();
      }
      throw error;
    }
  }

  async loginWithCredentials(email: string, password: string, force = false): Promise<MagentaVodSessionSnapshot> {
    if (this.loginPromise) return this.loginPromise;
    if (!force && this.loginFailure && Date.now() - this.loginFailure.at < 60_000) {
      throw this.loginFailure.error;
    }
    this.loginPromise = this.doLogin(email, password).then((session) => {
      this.loginFailure = null;
      return session;
    }).catch((error: unknown) => {
      const appError = error instanceof AppError
        ? error
        : new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Web-Login ist fehlgeschlagen.', 401);
      this.loginFailure = { at: Date.now(), error: appError };
      throw appError;
    }).finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  private async postLoginForm(action: string, fields: Record<string, string>, referer: string): Promise<FetchResult> {
    return this.request(action || IDM_FACTORX, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Origin: 'https://accounts.login.idm.telekom.com',
        Referer: referer,
      },
      body: new URLSearchParams(fields).toString(),
    });
  }

  private async doLogin(email: string, password: string): Promise<MagentaVodSessionSnapshot> {
    const returnUrl = 'https://web.magentatv.de/authn';
    const loginUrl = `${SSO2_BASE}/login?clientId=FTV_OTT_DT&returnUrl=${encodeURIComponent(returnUrl)}`;
    const sessionId = randomUUID();
    const sessionHeaders = {
      'Content-Type': 'application/json',
      'Device-Id': this.deviceId,
      'Session-Id': sessionId,
      'Application-Id': 'ngtv',
      Referer: 'https://web.magentatv.de/',
    };
    const login = await this.request(loginUrl, { headers: sessionHeaders });
    const loginBody = await login.response.text();
    const redirectUrl = extractLoginRedirect(loginBody);
    let oidc = login;
    if (redirectUrl) {
      oidc = await this.request(new URL(redirectUrl, login.url).toString(), {
        headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      });
    } else if (!login.url.includes('accounts.login.idm.telekom.com')) {
      throw new AppError('MAGENTA_VOD_PROTOCOL', 'Der Telekom-Web-Login konnte nicht gestartet werden.', 502);
    }

    const oidcHtml = await oidc.response.text();
    const form = hiddenForm(oidcHtml, oidc.url);
    if (!form) throw new AppError('MAGENTA_VOD_PROTOCOL', 'Das Telekom-Anmeldeformular wurde nicht gefunden.', 502);

    // Der Telekom-Login ist zweistufig: zuerst Benutzername, dann Passwort.
    // Beide Seiten enthalten jeweils neue versteckte Felder (XSRF, tid, ...).
    let result = await this.postLoginForm(form.action, {
      ...form.fields,
      'x-show-cancel': 'false',
      bdata: '',
      pw_usr: email,
      pw_submit: '',
      hidden_pwd: '',
    }, oidc.url);
    let html = await result.response.text();
    let history = [...result.history];
    let codeState = extractCodeAndState(html, result.url, history);

    if (!codeState) {
      if (/Kundennummer/i.test(html)) {
        throw new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Login verlangt eine Kundennummer. Bitte im Telekom-Login mit E-Mail-Adresse und Passwort ohne Kundennummer anmelden.', 401);
      }
      const passwordPage = hiddenForm(html, result.url) ?? { action: IDM_FACTORX, fields: {} };
      result = await this.postLoginForm(passwordPage.action, {
        ...passwordPage.fields,
        hidden_usr: email,
        bdata: '',
        pw_pwd: password,
        pw_submit: '',
      }, result.url);
      html = await result.response.text();
      history = [...history, ...result.history];
      codeState = extractCodeAndState(html, result.url, history);
    }

    if (!codeState && /Passkey:/i.test(html)) {
      const passkeyPage = hiddenForm(html, result.url) ?? { action: IDM_FACTORX, fields: {} };
      result = await this.postLoginForm(passkeyPage.action, {
        ...passkeyPage.fields,
        pkc: '',
        webauthnError: '',
        dont_ask_again: '',
      }, result.url);
      html = await result.response.text();
      history = [...history, ...result.history];
      codeState = extractCodeAndState(html, result.url, history);
    }

    if (!codeState) {
      throw new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Web-Login konnte nicht abgeschlossen werden. Bitte E-Mail und Passwort prüfen und erneut versuchen.', 401);
    }

    const authenticate = await this.requestJson(`${SSO2_BASE}/authenticate`, {
      method: 'POST',
      headers: sessionHeaders,
      body: JSON.stringify({
        checkRefreshToken: true,
        returnCode: { code: codeState.code, state: codeState.state },
      }),
    });
    if (!isObject(authenticate)) throw new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Login lieferte keine gültige Sitzung.', 401);
    const userInfo = isObject(authenticate.userInfo) ? authenticate.userInfo : {};
    const personaToken = firstString(userInfo, ['personaToken']) || firstString(authenticate, ['personaToken']);
    const userId = firstString(userInfo, ['userId']) || firstString(authenticate, ['userId']);
    if (!personaToken) throw new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Login lieferte kein Persona-Token.', 401);

    const tokenBody = JSON.stringify({ scopes: ['EPG', 'VOD'] });
    let tokensPayload: unknown;
    try {
      // SSO2 autorisiert über die Login-Cookies aus /authenticate.
      tokensPayload = await this.requestJson(`${SSO2_BASE}/get-tokens`, {
        method: 'POST',
        headers: sessionHeaders,
        body: tokenBody,
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'MAGENTA_VOD_HTTP') throw error;
      // Ältere/alternative SSO2-Varianten erwarten das Persona-Token zusätzlich als Basic-Auth.
      tokensPayload = await this.requestJson(`${SSO2_BASE}/get-tokens`, {
        method: 'POST',
        headers: { ...sessionHeaders, Authorization: `Basic ${personaToken}` },
        body: tokenBody,
      });
    }
    const tokens = isObject(tokensPayload) && isObject(tokensPayload.tokens) ? tokensPayload.tokens : {};
    const vodToken = firstString(isObject(tokens.VOD) ? tokens.VOD : {}, ['token']) || firstString(tokens, ['VOD']);
    if (!vodToken) throw new AppError('MAGENTA_VOD_LOGIN', 'Für die Mediathek wurde kein VOD-Token ausgestellt.', 401);

    const bootstrapUrl = `${VOD_BOOTSTRAP_URL}?model=WEB-MTV&deviceId=${encodeURIComponent(this.deviceId)}&appname=vod&appVersion=1792&firmware=Windows+10&runtimeVersion=Mozilla%2F5.0&duid=${encodeURIComponent(this.deviceId)}%7Cresolution%3Dhdr&$redirect=false`;
    const bootstrapPayload = await this.requestJson(bootstrapUrl);
    const bootstrap = isObject(bootstrapPayload) ? bootstrapPayload : {};
    const sts = isObject(bootstrap.sts) ? bootstrap.sts : {};
    const deviceToken = firstString(sts, ['deviceToken']) || firstString(bootstrap, ['deviceToken']);
    if (!deviceToken) throw new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Geräte-Token konnte nicht erstellt werden.', 401);
    const session: MagentaVodSessionSnapshot = {
      deviceToken,
      tAuth: vodToken,
      vodToken,
      personaToken,
      deviceId: this.deviceId,
      licenseUrl: VOD_LICENSE_URL,
      ...(userId ? { userId } : {}),
    };
    this.session = session;
    await this.saveSession?.(session);
    this.logger.info('magenta-vod', 'MagentaTV-Mediathek-Web-Login abgeschlossen.');
    return session;
  }

  /** Verwendet die Persona-Session des bereits angemeldeten Live-TV-Kontos für die Mediathek. */
  async loginWithLiveSession(live: Magenta2LiveSession): Promise<MagentaVodSessionSnapshot> {
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = this.doLiveLogin(live).finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  private async doLiveLogin(live: Magenta2LiveSession): Promise<MagentaVodSessionSnapshot> {
    // Die Live-TV-Session kann eine kurze Geräte-ID (z. B. 070E5ED8)
    // enthalten. Sie muss unverändert übernommen werden; eine neue UUID
    // würde Session und Geräte-Token der Live-TV-Anmeldung invalidieren.
    const deviceId = live.deviceId.trim() || this.deviceId;
    const sessionId = live.sessionId || randomUUID();
    const tokensPayload = await this.requestJson(`${SSO2_BASE}/get-tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Application-Id': 'ngtv',
        'Device-Id': deviceId,
        'Session-Id': sessionId,
        Authorization: `Basic ${live.personaToken}`,
      },
      body: JSON.stringify({ scopes: ['EPG', 'VOD'] }),
    });
    const tokens = isObject(tokensPayload) && isObject(tokensPayload.tokens) ? tokensPayload.tokens : {};
    const vodToken = firstString(isObject(tokens.VOD) ? tokens.VOD : {}, ['token']) || firstString(tokens, ['VOD']);
    if (!vodToken) throw new AppError('MAGENTA_VOD_LOGIN', 'Für die Mediathek wurde kein VOD-Token aus der Live-TV-Session ausgestellt.', 401);

    const bootstrapUrl = `${VOD_BOOTSTRAP_URL}?model=WEB-MTV&deviceId=${encodeURIComponent(deviceId)}&appname=vod&appVersion=1792&firmware=Windows+10&runtimeVersion=Mozilla%2F5.0&duid=${encodeURIComponent(deviceId)}%7Cresolution%3Dhdr&$redirect=false`;
    const bootstrapPayload = await this.requestJson(bootstrapUrl, {
      headers: { Authorization: `Basic ${live.personaToken}` },
    });
    const bootstrap = isObject(bootstrapPayload) ? bootstrapPayload : {};
    const sts = isObject(bootstrap.sts) ? bootstrap.sts : {};
    const deviceToken = firstString(sts, ['deviceToken']) || firstString(bootstrap, ['deviceToken']);
    if (!deviceToken) throw new AppError('MAGENTA_VOD_LOGIN', 'Der Telekom-Geräte-Token konnte nicht aus der Live-TV-Session erstellt werden.', 401);

    const session: MagentaVodSessionSnapshot = {
      deviceToken,
      tAuth: vodToken,
      vodToken,
      personaToken: live.personaToken,
      deviceId,
      licenseUrl: VOD_LICENSE_URL,
    };
    this.session = session;
    await this.saveSession?.(session);
    this.logger.info('magenta-vod', 'Mediathek-Session aus der bereits angemeldeten MagentaTV-Live-TV-Session übernommen.');
    return session;
  }

  private async clearSession(): Promise<void> {
    this.session = null;
    await this.saveSession?.(null).catch(() => undefined);
  }

  async ensureSession(): Promise<MagentaVodSessionSnapshot> {
    if (this.session) return this.session;
    if (this.loadSession) {
      const stored = await this.loadSession();
      if (stored) {
        this.session = stored;
        return stored;
      }
    }

    let live: Magenta2LiveSession | null = null;
    try {
      live = await this.getLiveSession?.() ?? null;
    } catch (error) {
      this.logger.warn('magenta-vod', `Live-TV-Session konnte nicht gelesen werden: ${(error as Error).message}`);
    }
    if (live?.personaToken) {
      try {
        return await this.loginWithLiveSession(live);
      } catch (error) {
        this.logger.warn('magenta-vod', `Live-TV-Session für die Mediathek nicht nutzbar: ${(error as Error).message}`);
      }
    }

    const credentials = await this.getCredentials?.();
    if (!credentials) {
      throw new AppError('MAGENTA_LOGIN_REQUIRED', 'Die Mediathek-Session konnte nicht übernommen werden. Bitte den Telekom-Web-Login mit E-Mail und Passwort durchführen.', 401);
    }
    return this.loginWithCredentials(credentials.email, credentials.password);
  }

  async fetchVodDetails(item: VodItem): Promise<VodItem[]> {
    if (!item.detailsUrl) return [item];
    try {
      const payload = await this.requestJson(item.detailsUrl, { headers: this.authHeaders() });
      if (!isObject(payload) || !isObject(payload.content)) throw new AppError('MAGENTA_VOD_PARSE', 'Die VOD-Details haben ein unerwartetes Format.', 502);
      const content = payload.content;
      const type = firstString(content, ['type'])?.toLowerCase() ?? '';
      const subAssets = isObject(content.multiAssetInformation) && Array.isArray(content.multiAssetInformation.subAssetDetails)
        ? content.multiAssetInformation.subAssetDetails
        : [];
      if (type === 'series' && subAssets.some((entry) => isObject(entry) && firstString(entry, ['type'])?.toLowerCase() === 'season')) {
        const seasons = detailsItems(payload, item);
        const expanded = await Promise.all(seasons.map((season) => this.fetchVodDetails(season)));
        return expanded.flat();
      }
      const items = detailsItems(payload, item);
      if (items.length === 0) throw new AppError('MAGENTA_VOD_PARSE', 'Für das VOD-Angebot wurden keine Episoden oder Filme gefunden.', 502);
      return items;
    } catch (error) {
      // Nur bei abgelaufener Sitzung (401/403) neu anmelden; ein fehlender Titel (HTTP 400/404)
      // darf keinen erneuten Login-Versuch auslösen.
      if (error instanceof AppError && error.code === 'MAGENTA_VOD_HTTP' && error.status === 401) {
        await this.clearSession();
        await this.ensureSession();
        const payload = await this.requestJson(item.detailsUrl, { headers: this.authHeaders() });
        const items = detailsItems(payload, item);
        if (items.length === 0) throw new AppError('MAGENTA_VOD_PARSE', 'Für das VOD-Angebot wurden keine Episoden oder Filme gefunden.', 502);
        return items;
      }
      throw error;
    }
  }

  private async resolveMediaUrl(selectedUrl: string, headers: Record<string, string>): Promise<{ url: string; streamType?: VodStreamType; licenseUrl?: string }> {
    try {
      const media = await this.request(selectedUrl, { headers });
      const body = await media.response.text();
      const smilUrl = smilMediaUrl(body, media.url);
      if (smilUrl) {
        return {
          url: smilUrl,
          streamType: /\.m3u8(\?|$)/i.test(smilUrl) ? 'hls' : 'dash_widevine',
        };
      }
      if (/<MPD\b/i.test(body)) return { url: media.url };
      try {
        const parsed: unknown = JSON.parse(body);
        const found = extractStream(parsed);
        if (found) return found;
      } catch {
        // Kein JSON; die ausgewählte URL bleibt der Stream.
      }
    } catch (error) {
      this.logger.warn('magenta-vod', `Player-Medien-URL konnte nicht aufgelöst werden: ${(error as Error).message}`);
    }
    return { url: selectedUrl };
  }

  async resolveStream(itemId: string, playerUrl?: string): Promise<ResolvedVodStream> {
    let session = await this.ensureSession();
    const targetUrlFor = (current: MagentaVodSessionSnapshot): string => playerUrl
      || `${VOD_PLAYER_BASE}${encodeURIComponent(itemId)}?deviceId=${encodeURIComponent(current.deviceId)}&assetId=${encodeURIComponent(itemId)}`;
    const loadPlayer = (): Promise<unknown> => this.requestJson(targetUrlFor(session), { headers: this.playerAuthHeaders() });
    let payload: unknown;
    try {
      payload = await loadPlayer();
    } catch (error) {
      if (error instanceof AppError && error.code === 'MAGENTA_VOD_HTTP' && error.status === 401) {
        await this.clearSession();
        session = await this.ensureSession();
        payload = await loadPlayer();
      } else {
        throw error;
      }
    }
    const representations = playerRepresentations(payload);
    let stream: { url: string; streamType: VodStreamType; licenseUrl?: string };
    if (representations.length > 0) {
      const selected = representations[0]!;
      const mediaHeaders = this.playerAuthHeaders();
      const resolvedMedia = await this.resolveMediaUrl(selected.url, mediaHeaders);
      const lapb = `<lapb version="2"><contentNo>${selected.contentNumber}</contentNo><profile>sl-windows</profile><auth type="sts">${session.vodToken}</auth><agent>WEB-MTV</agent><recovery allow="false"/><requestId>${randomUUID()}</requestId><serviceId>MAGENTATVAPP</serviceId></lapb>`;
      const deviceId = Buffer.from(session.deviceId, 'utf8').toString('base64');
      const lapbEncoded = Buffer.from(lapb, 'utf8').toString('base64');
      stream = {
        url: resolvedMedia.url,
        streamType: resolvedMedia.streamType ?? 'dash_widevine',
        licenseUrl: resolvedMedia.licenseUrl ?? `${VOD_LICENSE_URL}?Customclientid=${encodeURIComponent(deviceId)}&Lapb=${encodeURIComponent(lapbEncoded)}`,
      };
    } else {
      const fallback = extractStream(payload);
      if (!fallback) throw new AppError('MAGENTA_VOD_STREAM', 'Für dieses VOD-Angebot wurde kein Player-Stream gefunden.', 502);
      stream = fallback;
    }
    const licenseUrl = stream.licenseUrl || session.licenseUrl || VOD_LICENSE_URL;
    return {
      url: stream.url,
      streamType: stream.streamType,
      headers: { ...this.playerAuthHeaders(), 'User-Agent': USER_AGENT },
      licenseUrl,
    };
  }
}
