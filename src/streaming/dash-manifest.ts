import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';

export interface ManifestRewriteSummary {
  mode: string;
  dynamic: boolean;
  hasAvailabilityStartTime: boolean;
  timeShiftBufferDepthSec: number | null;
  segmentTemplates: number;
  segmentTimelines: number;
  convertedTemplates: number;
  anchoredSegments: number;
  futureSegments: number;
  segmentLists: number;
  baseUrls: number;
  audioCodecs: Array<string | null>;
  firstMediaPattern: string | null;
  rewrittenAt: string;
}

/** Ein einzelnes SegmentTemplate nach der Umwandlung in ein statisches Fenster. */
export interface TemplateRuntime {
  /** Aufgelöste Upstream-URL-Vorlage (mit $RepresentationID$/$Number$/$Time$). */
  mediaTemplate: string;
  initTemplate: string | null;
  timescale: number;
  durationSec: number;
  /** Anzahl der ersten Segmentabrufe, die sofort (Prebuffer) ausgeliefert werden. */
  prebufferRemaining: number;
  /** Zwischengespeicherte Init-Segmente je Repräsentation/Bandbreite. */
  initCache: Map<string, Buffer>;
}

export interface StaticManifestResult {
  manifest: string;
  templates: Map<string, TemplateRuntime>;
  audioCodecs: Array<string | null>;
  summary: ManifestRewriteSummary;
}

export interface BuildStaticManifestOptions {
  /** Anzahl zukünftiger Segmente im statischen Manifest. */
  futureSegments?: number;
  /** Wie viele Segmente hinter dem Live-Rand verankert wird. */
  anchorBehind?: number;
  /** Basis-URL für die lokalen Segment-/Init-Endpunkte (ohne trailing slash). */
  localBase: string;
}

interface ManifestEntry {
  masterUrl: string;
  headers: Record<string, string>;
  expiresAt: number;
  manifest: string;
  templates: Map<string, TemplateRuntime>;
  audioCodecs: Array<string | null>;
  summary: ManifestRewriteSummary;
  lastSuccessAt: string | null;
  lastError: string | null;
  /** Session ist endgültig fehlgeschlagen (Token abgelaufen/CDN weg) → schneller Stream-Neustart. */
  fatal: boolean;
}

export interface DashProxyDiagnostics {
  active: boolean;
  entries: Array<{
    summary: ManifestRewriteSummary | null;
    lastSuccessAt: string | null;
    lastError: string | null;
  }>;
}

export interface DashProxyRegistration {
  url: string;
  proxied: boolean;
  audioCodec: string | null;
}

const ENTRY_TTL_MS = 30 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
const SEGMENT_FETCH_TIMEOUT_MS = 10_000;
/** Wie lange auf ein zukünftiges Segment gewartet wird, bevor die Session aufgibt. */
const SEGMENT_WAIT_MS = 12_000;
const DEFAULT_FUTURE_SEGMENTS = 3600;
const DEFAULT_ANCHOR_BEHIND = 2;
const MAX_TIMELINE_TAIL = 64;
/** Optionales XML-Namespace-Präfix wie `mpd:`. */
const NS = '(?:[\\w.-]+:)?';

interface XmlAttr {
  name: string;
  value: string;
}

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function encodeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseAttrs(raw: string): XmlAttr[] {
  const attrs: XmlAttr[] = [];
  const pattern = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    attrs.push({ name: match[1]!, value: match[2] ?? match[3] ?? '' });
  }
  return attrs;
}

function attrValue(attrs: XmlAttr[], name: string): string | null {
  return attrs.find((attr) => attr.name.toLowerCase() === name.toLowerCase())?.value ?? null;
}

function setAttr(attrs: XmlAttr[], name: string, value: string): void {
  const existing = attrs.find((attr) => attr.name.toLowerCase() === name.toLowerCase());
  if (existing) existing.value = value;
  else attrs.push({ name, value });
}

function removeAttr(attrs: XmlAttr[], name: string): void {
  const index = attrs.findIndex((attr) => attr.name.toLowerCase() === name.toLowerCase());
  if (index >= 0) attrs.splice(index, 1);
}

function serializeAttrs(attrs: XmlAttr[]): string {
  return attrs.map((attr) => ` ${attr.name}="${encodeXml(attr.value)}"`).join('');
}

function parseIsoDurationSeconds(value: string | null): number | null {
  if (!value) return null;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(value.trim());
  if (!match) return null;
  const seconds = Number(match[1] ?? 0) * 86400 + Number(match[2] ?? 0) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0);
  return Number.isFinite(seconds) ? seconds : null;
}

function resolveUrl(value: string, baseUrl: string): string {
  const decoded = decodeXml(value).trim();
  try {
    return new URL(decoded, baseUrl).toString();
  } catch {
    return decoded;
  }
}

interface TimelineEntry {
  t: number;
  d: number;
  count: number;
}

interface ParsedTimeline {
  entries: TimelineEntry[];
  total: number;
}

/**
 * Parst eine SegmentTimeline. Fehlende `t`-Attribute werden fortlaufend aus dem
 * vorherigen Segment ergänzt; `r="-1"` (bis Periodenende) wird wie ein einzelnes
 * Segment behandelt und führt nicht zum Absturz.
 */
function parseTimelineEntries(inner: string): ParsedTimeline {
  const entries: TimelineEntry[] = [];
  let total = 0;
  let cursor = 0;
  const pattern = new RegExp(`<${NS}S\\b([^>]*?)\\/?>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(inner)) !== null) {
    const attrs = parseAttrs(match[1] ?? '');
    const d = Number(attrValue(attrs, 'd') ?? '0');
    if (!Number.isFinite(d) || d <= 0) continue;
    const tText = attrValue(attrs, 't');
    const tParsed = tText !== null ? Number(tText) : cursor;
    const t = Number.isFinite(tParsed) ? tParsed : cursor;
    const rText = attrValue(attrs, 'r');
    const r = rText !== null ? Number(rText) : 0;
    const count = Number.isFinite(r) && r >= 0 ? Math.min(r + 1, 10_000_000) : 1;
    entries.push({ t, d, count });
    cursor = t + d * count;
    total += count;
  }
  return { entries, total };
}

/** Liefert Startzeit/Dauer des Segments am angegebenen Index (0-basiert ab erstem Timeline-Segment). */
function timelineSegmentAt(parsed: ParsedTimeline, index: number): { t: number; d: number } | null {
  let offset = 0;
  for (const entry of parsed.entries) {
    if (index < offset + entry.count) {
      return { t: entry.t + (index - offset) * entry.d, d: entry.d };
    }
    offset += entry.count;
  }
  return null;
}

function compressTimelineRuns(segments: Array<{ t: number; d: number }>, prefix: string): string {
  const parts: string[] = [];
  let index = 0;
  while (index < segments.length) {
    const current = segments[index]!;
    let run = 1;
    while (
      index + run < segments.length
      && segments[index + run]!.d === current.d
      && segments[index + run]!.t === current.t + run * current.d
    ) run += 1;
    parts.push(`<${prefix}S t="${current.t}" d="${current.d}"${run > 1 ? ` r="${run - 1}"` : ''}/>`);
    index += run;
  }
  return parts.join('');
}

/** Ersetzt DASH-Platzhalter ($RepresentationID$, $Number%05d$, $Time$, $Bandwidth$) in URL-Vorlagen. */
export function formatDashTemplate(
  template: string,
  values: { representationId: string; bandwidth: string; number: number; time: number },
): string {
  return template.replace(/\$(RepresentationID|Bandwidth|Number|Time)(?:%0?(\d+)d)?\$/g, (match, name: string, width?: string) => {
    if (name === 'RepresentationID') return values.representationId;
    if (name === 'Bandwidth') return width ? values.bandwidth.padStart(Number(width), '0') : values.bandwidth;
    const raw = name === 'Number' ? values.number : values.time;
    return width ? String(raw).padStart(Number(width), '0') : String(raw);
  });
}

function mediaPatternOf(templateUrl: string): string {
  try {
    const pattern = new URL(templateUrl);
    return `${pattern.pathname}${pattern.search ? '?...' : ''}`.slice(0, 180);
  } catch {
    return templateUrl.slice(0, 180);
  }
}

/**
 * Wandelt ein Live-DASH-Manifest in ein statisches Manifest mit verankertem
 * Segmentfenster um (nur Rahmen; die Segment-URLs zeigen auf den lokalen Proxy).
 *
 * FFmpeg liest dadurch ein gewöhnliches VOD-Manifest von Segment zu Segment.
 * Der Proxy liefert zukünftige Segmente erst aus, wenn sie beim Anbieter
 * verfügbar sind – so wird FFmpeg exakt im Publikationsrhythmus gepaced, ohne
 * Live-Rand-Wiederholungen, ohne `-re` und ohne übersprungene Segmente.
 */
export function buildStaticDashManifest(
  xml: string,
  manifestUrl: string,
  nowMs: number,
  options: BuildStaticManifestOptions,
): StaticManifestResult | null {
  const futureSegments = Math.max(10, Math.trunc(options.futureSegments ?? DEFAULT_FUTURE_SEGMENTS));
  const anchorBehind = Math.max(0, Math.trunc(options.anchorBehind ?? DEFAULT_ANCHOR_BEHIND));
  const summary: ManifestRewriteSummary = {
    mode: 'static-live-proxy',
    dynamic: false,
    hasAvailabilityStartTime: false,
    timeShiftBufferDepthSec: null,
    segmentTemplates: 0,
    segmentTimelines: 0,
    convertedTemplates: 0,
    anchoredSegments: 0,
    futureSegments,
    segmentLists: 0,
    baseUrls: 0,
    audioCodecs: [],
    firstMediaPattern: null,
    rewrittenAt: new Date(nowMs).toISOString(),
  };
  const mpdTag = new RegExp(`<(${NS}MPD)\\b[^>]*>`, 'i').exec(xml);
  if (!mpdTag) return null;
  const mpdTagName = mpdTag[1]!;
  const mpdAttrs = parseAttrs(mpdTag[0].replace(new RegExp(`^<${NS}MPD\\b`, 'i'), '').replace(/>$/, ''));
  const isDynamic = (attrValue(mpdAttrs, 'type') ?? '').toLowerCase() === 'dynamic';
  const availabilityStartText = attrValue(mpdAttrs, 'availabilityStartTime');
  const availabilityStartSec = availabilityStartText ? Date.parse(availabilityStartText) / 1000 : NaN;
  const suggestedDelay = parseIsoDurationSeconds(attrValue(mpdAttrs, 'suggestedPresentationDelay')) ?? 0;
  summary.dynamic = isDynamic;
  summary.hasAvailabilityStartTime = Number.isFinite(availabilityStartSec);
  summary.timeShiftBufferDepthSec = parseIsoDurationSeconds(attrValue(mpdAttrs, 'timeShiftBufferDepth'));

  // Basis-URL wie in der bisherigen Rewrite-Logik auflösen.
  let baseUrl = manifestUrl;
  const baseMatch = new RegExp(`<${NS}BaseURL\\b[^>]*>([^<]*)<\\/${NS}BaseURL>`, 'i').exec(xml);
  if (baseMatch && baseMatch[1]!.trim()) {
    summary.baseUrls += 1;
    baseUrl = resolveUrl(baseMatch[1]!, manifestUrl);
  }

  // Audio-Codecs in Manifest-Reihenfolge (entspricht FFmpegs Stream-Indizes).
  const audioCodecs: Array<string | null> = [];
  const adaptationPattern = new RegExp(`<${NS}AdaptationSet\\b([^>]*)>([\\s\\S]*?)<\\/${NS}AdaptationSet>`, 'gi');
  let adaptation: RegExpExecArray | null;
  while ((adaptation = adaptationPattern.exec(xml)) !== null) {
    const adaptationAttrs = parseAttrs(adaptation[1] ?? '');
    const contentType = (attrValue(adaptationAttrs, 'contentType') ?? '').toLowerCase();
    const mimeType = (attrValue(adaptationAttrs, 'mimeType') ?? '').toLowerCase();
    const isAudio = contentType === 'audio' || mimeType.startsWith('audio/');
    if (!isAudio) continue;
    const setCodec = attrValue(adaptationAttrs, 'codecs');
    const repPattern = new RegExp(`<${NS}Representation\\b([^>]*?)\\/?>`, 'gi');
    let rep: RegExpExecArray | null;
    let found = false;
    while ((rep = repPattern.exec(adaptation[2] ?? '')) !== null) {
      const repAttrs = parseAttrs(rep[1] ?? '');
      audioCodecs.push((attrValue(repAttrs, 'codecs') ?? setCodec)?.trim().toLowerCase() ?? null);
      found = true;
    }
    if (!found && setCodec) audioCodecs.push(setCodec.trim().toLowerCase());
  }

  const templates = new Map<string, TemplateRuntime>();
  let templateIndex = 0;
  let convertedAny = false;
  let failed = false;
  const nowSeconds = nowMs / 1000;

  const rewritten = xml.replace(
    new RegExp(`<(${NS}SegmentTemplate)\\b([^>]*?)(\\/>|>([\\s\\S]*?)<\\/\\1>)`, 'gi'),
    (full, tagName: string, rawAttrs: string, close: string, inner?: string) => {
      if (failed) return full;
      summary.segmentTemplates += 1;
      const selfClosing = close === '/>';
      const attrs = parseAttrs(rawAttrs);
      const media = attrValue(attrs, 'media');
      const init = attrValue(attrs, 'initialization');
      if (!media) {
        failed = true;
        return full;
      }
      const mediaResolved = resolveUrl(media, baseUrl);
      const initResolved = init ? resolveUrl(init, baseUrl) : null;
      if (!summary.firstMediaPattern) summary.firstMediaPattern = mediaPatternOf(mediaResolved);
      const timescaleRaw = Number(attrValue(attrs, 'timescale') ?? '1');
      const timescale = Number.isFinite(timescaleRaw) && timescaleRaw > 0 ? timescaleRaw : 1;
      const startNumberRaw = Number(attrValue(attrs, 'startNumber') ?? '1');
      const originalStartNumber = Number.isFinite(startNumberRaw) ? startNumberRaw : 1;
      const presentationTimeOffsetRaw = Number(attrValue(attrs, 'presentationTimeOffset') ?? '0');
      const presentationTimeOffset = Number.isFinite(presentationTimeOffsetRaw) ? presentationTimeOffsetRaw : 0;
      const hasTimeline = Boolean(inner && new RegExp(`<${NS}SegmentTimeline\\b`, 'i').test(inner));
      const prefix = tagName.includes(':') ? tagName.slice(0, tagName.indexOf(':') + 1) : '';
      let anchorNumber: number;
      let timelineMarkup: string;
      let durationSec: number;
      let availableCount: number;

      if (hasTimeline) {
        summary.segmentTimelines += 1;
        const timelineMatch = new RegExp(`<${NS}SegmentTimeline\\b[^>]*>([\\s\\S]*?)<\\/${NS}SegmentTimeline>`, 'i').exec(inner ?? '');
        const parsed = parseTimelineEntries(timelineMatch?.[1] ?? '');
        if (parsed.total === 0) {
          failed = true;
          return full;
        }
        const anchorIndex = Math.max(0, parsed.total - 1 - anchorBehind);
        anchorNumber = originalStartNumber + anchorIndex;
        availableCount = parsed.total - anchorIndex;
        const segments: Array<{ t: number; d: number }> = [];
        const take = Math.min(availableCount, MAX_TIMELINE_TAIL);
        for (let offset = 0; offset < take; offset += 1) {
          const segment = timelineSegmentAt(parsed, anchorIndex + offset);
          if (segment) segments.push(segment);
        }
        if (segments.length === 0) {
          failed = true;
          return full;
        }
        const last = segments[segments.length - 1]!;
        durationSec = last.d / timescale;
        const futureStart = last.t + last.d;
        timelineMarkup = `<${prefix}SegmentTimeline>${compressTimelineRuns(segments, prefix)}<${prefix}S t="${futureStart}" d="${last.d}" r="${futureSegments - 1}"/></${prefix}SegmentTimeline>`;
      } else {
        const durationText = attrValue(attrs, 'duration');
        const duration = Number(durationText);
        if (durationText === null || !Number.isFinite(duration) || duration <= 0 || !isDynamic || !Number.isFinite(availabilityStartSec)) {
          failed = true;
          return full;
        }
        durationSec = duration / timescale;
        const elapsed = Math.max(0, nowSeconds - availabilityStartSec - suggestedDelay);
        const edgeIndex = Math.floor(elapsed / durationSec);
        const edgeNumber = originalStartNumber + Math.max(0, edgeIndex);
        anchorNumber = Math.max(originalStartNumber, edgeNumber - anchorBehind);
        availableCount = Math.max(1, edgeNumber - anchorNumber + 1);
        const firstTime = presentationTimeOffset + (anchorNumber - originalStartNumber) * duration;
        const count = availableCount + futureSegments;
        timelineMarkup = `<${prefix}SegmentTimeline><${prefix}S t="${firstTime}" d="${duration}" r="${count - 1}"/></${prefix}SegmentTimeline>`;
        summary.convertedTemplates += 1;
      }

      if (failed) return full;
      const id = `t${templateIndex++}`;
      setAttr(attrs, 'media', `${options.localBase}/seg/${id}/$RepresentationID$/$Bandwidth$/$Number$/$Time$`);
      if (initResolved) {
        setAttr(attrs, 'initialization', `${options.localBase}/init/${id}/$RepresentationID$/$Bandwidth$`);
      }
      removeAttr(attrs, 'duration');
      setAttr(attrs, 'startNumber', String(anchorNumber));
      templates.set(id, {
        mediaTemplate: mediaResolved,
        initTemplate: initResolved,
        timescale,
        durationSec,
        prebufferRemaining: Math.max(1, availableCount),
        initCache: new Map(),
      });
      summary.anchoredSegments = Math.max(summary.anchoredSegments, availableCount);
      convertedAny = true;
      return `<${tagName}${serializeAttrs(attrs)}>${timelineMarkup}</${tagName}>`;
    },
  );
  if (failed || !convertedAny) return null;
  summary.audioCodecs = audioCodecs;

  const segmentListPattern = new RegExp(`<${NS}SegmentList\\b`, 'gi');
  summary.segmentLists = (rewritten.match(segmentListPattern) ?? []).length;

  // MPD auf statisch umschreiben: Live-Attribute entfernen, type="static".
  const staticAttrs = parseAttrs(mpdTag[0].replace(new RegExp(`^<${NS}MPD\\b`, 'i'), '').replace(/>$/, ''));
  setAttr(staticAttrs, 'type', 'static');
  removeAttr(staticAttrs, 'minimumUpdatePeriod');
  removeAttr(staticAttrs, 'publishTime');
  removeAttr(staticAttrs, 'timeShiftBufferDepth');
  removeAttr(staticAttrs, 'suggestedPresentationDelay');
  removeAttr(staticAttrs, 'availabilityStartTime');
  removeAttr(staticAttrs, 'availabilityEndTime');
  const manifest = rewritten.replace(mpdTag[0], `<${mpdTagName}${serializeAttrs(staticAttrs)}>`);

  return { manifest, templates, audioCodecs, summary };
}

/** Lokaler Proxy für Live-DASH: statisches Manifest + blockierende/paced Segmentauslieferung. */
export class DashManifestProxy {
  private server: Server | null = null;
  private port: number | null = null;
  private starting: Promise<number> | null = null;
  private readonly entries = new Map<string, ManifestEntry>();

  constructor(
    private readonly logger: Logger,
    private readonly enabled = true,
  ) {}

  get active(): boolean {
    return this.enabled;
  }

  /**
   * Registriert einen Live-DASH-Stream. Lädt das Original-Manifest, erzeugt das
   * statische Fenster und liefert eine lokale Manifest-URL. Wirft bei Fehlern,
   * damit der Aufrufer auf die Original-URL zurückfallen kann.
   */
  async register(masterUrl: string, headers: Record<string, string>, audioStreamIndex = 0): Promise<DashProxyRegistration> {
    if (!this.enabled) return { url: masterUrl, proxied: false, audioCodec: null };
    let parsed: URL;
    try {
      parsed = new URL(masterUrl);
    } catch {
      throw new AppError('DASH_PROXY', 'Ungültige DASH-Manifest-URL.', 502);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new AppError('DASH_PROXY', 'Nicht unterstütztes DASH-Manifest-Protokoll.', 502);
    }
    const port = await this.ensureServer();
    const token = randomUUID().replace(/-/g, '');
    const response = await fetch(parsed.toString(), {
      headers: { Accept: 'application/dash+xml, application/xml, */*', ...headers },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new AppError('DASH_PROXY', `DASH-Manifest meldet HTTP ${response.status}.`, 502);
    }
    const xml = await response.text();
    const localBase = `http://127.0.0.1:${port}/dash/${token}`;
    const built = buildStaticDashManifest(xml, response.url || parsed.toString(), Date.now(), { localBase });
    if (!built) {
      throw new AppError('DASH_PROXY', 'DASH-Manifest konnte nicht in ein statisches Fenster umgewandelt werden.', 502);
    }
    this.cleanup();
    const audioCodec = built.audioCodecs[audioStreamIndex] ?? built.audioCodecs[0] ?? null;
    const entry: ManifestEntry = {
      masterUrl: parsed.toString(),
      headers: { ...headers },
      expiresAt: Date.now() + ENTRY_TTL_MS,
      manifest: built.manifest,
      templates: built.templates,
      audioCodecs: built.audioCodecs,
      summary: built.summary,
      lastSuccessAt: new Date().toISOString(),
      lastError: null,
      fatal: false,
    };
    this.entries.set(token, entry);
    this.logger.info(
      'dash',
      `Live-DASH-Proxy aktiv: templates=${built.summary.segmentTemplates} timelines=${built.summary.segmentTimelines} konvertiert=${built.summary.convertedTemplates} verankert=${built.summary.anchoredSegments} zukunft=${built.summary.futureSegments} audio=${audioCodec ?? '?'} media=${built.summary.firstMediaPattern ?? '?'}`,
    );
    return { url: `${localBase}/manifest.mpd`, proxied: true, audioCodec };
  }

  /** Entfernt die Session zu einer lokalen Manifest-URL (Streamende). */
  unregister(localUrl: string | undefined): void {
    if (!localUrl) return;
    const match = /\/dash\/([a-f0-9]+)\/manifest\.mpd/.exec(localUrl);
    if (match?.[1]) this.entries.delete(match[1]);
  }

  diagnostics(): DashProxyDiagnostics {
    return {
      active: this.enabled,
      entries: [...this.entries.values()].slice(-6).map((entry) => ({
        summary: entry.summary,
        lastSuccessAt: entry.lastSuccessAt,
        lastError: entry.lastError,
      })),
    };
  }

  close(): void {
    this.entries.clear();
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.port = null;
    this.starting = null;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token);
    }
  }

  private async ensureServer(): Promise<number> {
    if (this.port !== null) return this.port;
    if (this.starting) return this.starting;
    this.starting = new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('DASH-Proxy konnte nicht gestartet werden.'));
          return;
        }
        this.server = server;
        this.port = address.port;
        server.unref();
        resolve(address.port);
      });
    }).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async fetchSegmentBuffer(
    url: string,
    headers: Record<string, string>,
    entry: ManifestEntry,
    abort: AbortController,
    mode: 'init' | 'segment',
  ): Promise<{ buffer: Buffer } | { failStatus: number }> {
    const deadline = Date.now() + (mode === 'init' ? 4000 : SEGMENT_WAIT_MS);
    let first = true;
    let lastStatus = 0;
    while (!abort.signal.aborted) {
      if (entry.fatal && !first) return { failStatus: 502 };
      first = false;
      try {
        const response = await fetch(url, {
          headers: { Accept: '*/*', ...headers },
          redirect: 'follow',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(SEGMENT_FETCH_TIMEOUT_MS)]),
        });
        if (response.ok) {
          return { buffer: Buffer.from(await response.arrayBuffer()) };
        }
        lastStatus = response.status;
        if (response.status === 401 || response.status === 403 || (response.status >= 400 && response.status < 500 && response.status !== 404 && response.status !== 408 && response.status !== 429)) {
          // Token abgelaufen oder ungültige Anfrage: schnell scheitern, damit der Stream neu aufgelöst wird.
          entry.fatal = true;
          entry.lastError = `Upstream HTTP ${response.status}`;
          return { failStatus: response.status === 403 || response.status === 401 ? response.status : 502 };
        }
      } catch {
        lastStatus = 0;
      }
      if (Date.now() >= deadline) break;
      const wait = mode === 'init' ? 200 : (lastStatus === 404 ? 150 : 400);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        abort.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
    if (lastStatus === 404 && mode === 'segment') {
      entry.fatal = true;
      entry.lastError = 'Segment nicht rechtzeitig verfügbar';
    }
    return { failStatus: lastStatus && lastStatus >= 400 && lastStatus < 500 ? lastStatus : 504 };
  }

  private async writePaced(res: ServerResponse, buffer: Buffer, paceMs: number, abort: AbortController): Promise<void> {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'video/iso.segment', 'Content-Length': buffer.length, 'Cache-Control': 'no-store' });
    if (paceMs <= 0) {
      res.end(buffer);
      return;
    }
    const started = Date.now();
    const step = Math.max(4096, Math.ceil(buffer.length / 40));
    let sent = 0;
    while (sent < buffer.length && !res.destroyed && !abort.signal.aborted) {
      const elapsed = Date.now() - started;
      const target = Math.min(buffer.length, Math.floor((buffer.length * elapsed) / paceMs) + step);
      if (target > sent) {
        const ok = res.write(buffer.subarray(sent, target));
        sent = target;
        if (!ok) {
          await new Promise<void>((resolve) => {
            const onDrain = (): void => { cleanup(); resolve(); };
            const onClose = (): void => { abort.abort(); cleanup(); resolve(); };
            const timer = setTimeout(() => { cleanup(); resolve(); }, 2000);
            const cleanup = (): void => {
              clearTimeout(timer);
              res.off('drain', onDrain);
              res.off('close', onClose);
            };
            res.on('drain', onDrain);
            res.on('close', onClose);
          });
        }
      }
      if (sent >= buffer.length) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 40);
        abort.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
    if (!res.destroyed) res.end();
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const send = (status: number, body: string, contentType: string): void => {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(405, 'Methode nicht erlaubt.\n', 'text/plain; charset=utf-8');
        return;
      }
      const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = requestUrl.pathname;
      const baseMatch = /^\/dash\/([a-f0-9]+)\/(.+)$/.exec(path);
      if (!baseMatch?.[1] || !baseMatch[2]) {
        send(404, 'Nicht gefunden.\n', 'text/plain; charset=utf-8');
        return;
      }
      this.cleanup();
      const entry = this.entries.get(baseMatch[1]);
      if (!entry) {
        send(404, 'DASH-Sitzung abgelaufen.\n', 'text/plain; charset=utf-8');
        return;
      }
      const rest = baseMatch[2];
      if (rest === 'manifest.mpd') {
        entry.expiresAt = Date.now() + ENTRY_TTL_MS;
        send(200, entry.manifest, 'application/dash+xml; charset=utf-8');
        return;
      }
      let match = /^init\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(rest);
      if (match) {
        const [, tid, rawRep, rawBandwidth] = match;
        const template = tid ? entry.templates.get(tid) : undefined;
        if (!template || !template.initTemplate) {
          send(404, 'Init nicht gefunden.\n', 'text/plain; charset=utf-8');
          return;
        }
        const repId = decodeURIComponent(rawRep!);
        const bandwidth = decodeURIComponent(rawBandwidth!);
        const cacheKey = `${repId}|${bandwidth}`;
        let cached = template.initCache.get(cacheKey);
        if (!cached) {
          const url = formatDashTemplate(template.initTemplate, { representationId: repId, bandwidth, number: 0, time: 0 });
          const result = await this.fetchSegmentBuffer(url, entry.headers, entry, abort, 'init');
          if ('failStatus' in result) {
            send(result.failStatus, 'Init nicht verfügbar.\n', 'text/plain; charset=utf-8');
            return;
          }
          cached = result.buffer;
          template.initCache.set(cacheKey, cached);
        }
        if (res.headersSent) return;
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': cached.length, 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : cached);
        return;
      }
      match = /^seg\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(rest);
      if (match) {
        const [, tid, rawRep, rawBandwidth, rawNumber, rawTime] = match;
        const template = tid ? entry.templates.get(tid) : undefined;
        if (!template) {
          send(404, 'Segment nicht gefunden.\n', 'text/plain; charset=utf-8');
          return;
        }
        const repId = decodeURIComponent(rawRep!);
        const bandwidth = decodeURIComponent(rawBandwidth!);
        const number = Number(rawNumber);
        const time = Number(rawTime);
        if (!Number.isFinite(number) || !Number.isFinite(time)) {
          send(400, 'Ungültige Segmentparameter.\n', 'text/plain; charset=utf-8');
          return;
        }
        const url = formatDashTemplate(template.mediaTemplate, { representationId: repId, bandwidth, number, time });
        const result = await this.fetchSegmentBuffer(url, entry.headers, entry, abort, 'segment');
        if ('failStatus' in result) {
          send(result.failStatus, 'Segment nicht verfügbar.\n', 'text/plain; charset=utf-8');
          return;
        }
        entry.expiresAt = Date.now() + ENTRY_TTL_MS;
        let paceMs = 0;
        if (template.prebufferRemaining > 0) {
          template.prebufferRemaining -= 1;
        } else {
          paceMs = Math.max(0, Math.min(1800, Math.round(template.durationSec * 1000 * 0.9)));
        }
        await this.writePaced(res, result.buffer, paceMs, abort);
        return;
      }
      send(404, 'Nicht gefunden.\n', 'text/plain; charset=utf-8');
    } catch (error) {
      if (abort.signal.aborted) return;
      this.logger.warn('dash', `Proxy-Fehler: ${(error as Error).message}`);
      send(502, 'Proxy-Fehler.\n', 'text/plain; charset=utf-8');
    }
  }
}
