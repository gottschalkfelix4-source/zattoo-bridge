import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';

export interface ManifestRewriteSummary {
  dynamic: boolean;
  hasAvailabilityStartTime: boolean;
  timeShiftBufferDepthSec: number | null;
  segmentTemplates: number;
  segmentTimelines: number;
  convertedTemplates: number;
  normalizedTimelines: number;
  segmentLists: number;
  baseUrls: number;
  firstMediaPattern: string | null;
  rewrittenAt: string;
}

interface ManifestEntry {
  masterUrl: string;
  headers: Record<string, string>;
  expiresAt: number;
  lastManifest: string | null;
  summary: ManifestRewriteSummary | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface DashProxyDiagnostics {
  active: boolean;
  entries: Array<{
    summary: ManifestRewriteSummary | null;
    lastSuccessAt: string | null;
    lastError: string | null;
  }>;
}

const ENTRY_TTL_MS = 30 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
/** Kleines, gleitendes Live-Fenster: verhindert Backlog-Bursts und hält FFmpeg nahe am Live-Rand. */
const TARGET_WINDOW_SECONDS = 10;
const MAX_WINDOW_SEGMENTS = 8;
const DEFAULT_BUFFER_SECONDS = 60;
const LIVE_UPDATE_PERIOD = 'PT1S';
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

function absolutizeTemplateUrls(attrs: XmlAttr[], baseUrl: string): void {
  for (const name of ['media', 'initialization', 'index', 'bitstreamSwitching', 'sourceURL']) {
    const attr = attrs.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (attr && attr.value) attr.value = resolveUrl(attr.value, baseUrl);
  }
}

function buildTimeline(
  duration: number,
  timescale: number,
  startNumber: number,
  nowMs: number,
  availabilityStartMs: number,
  bufferSeconds: number,
  prefix = '',
): { timeline: string; startNumber: number } | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(timescale) || timescale <= 0) return null;
  const segmentDurationSec = duration / timescale;
  const elapsedSec = Math.max(0, (nowMs - availabilityStartMs) / 1000);
  // Ein Segment Sicherheitsabstand zum Live-Rand, damit das letzte Segment
  // beim Upstream bereits vollständig verfügbar ist.
  const edge = startNumber + Math.max(0, Math.floor(elapsedSec / segmentDurationSec) - 1);
  const available = Math.max(1, Math.ceil(bufferSeconds / segmentDurationSec) || TARGET_WINDOW_SECONDS);
  const desired = Math.ceil(TARGET_WINDOW_SECONDS / segmentDurationSec) || 4;
  const windowCount = Math.max(2, Math.min(MAX_WINDOW_SEGMENTS, available, desired));
  const windowStart = Math.max(startNumber, edge - windowCount + 1);
  const count = Math.max(1, edge - windowStart + 1);
  const firstTime = Math.round((windowStart - startNumber) * duration);
  return {
    startNumber: windowStart,
    timeline: `<${prefix}SegmentTimeline><${prefix}S t="${firstTime}" d="${duration}" r="${count - 1}"/></${prefix}SegmentTimeline>`,
  };
}

/** Normalisiert eine bestehende SegmentTimeline auf ein kompaktes Fenster der letzten Segmente. */
function normalizeTimeline(
  inner: string,
  startNumber: number,
  timescale: number,
  bufferSeconds: number,
  prefix = '',
): { timeline: string; startNumber: number } | null {
  const entries: Array<{ t: number; d: number; count: number }> = [];
  const pattern = new RegExp(`<${NS}S\\b([^>]*?)\\/?>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(inner)) !== null) {
    const attrs = parseAttrs(match[1] ?? '');
    const t = Number(attrValue(attrs, 't') ?? '0');
    const d = Number(attrValue(attrs, 'd') ?? '0');
    const r = Number(attrValue(attrs, 'r') ?? '0');
    if (!Number.isFinite(t) || !Number.isFinite(d) || d <= 0) continue;
    const count = Number.isFinite(r) && r >= 0 ? Math.min(r + 1, 10_000_000) : 1;
    entries.push({ t, d, count });
  }
  if (entries.length === 0) return null;
  const last = entries[entries.length - 1]!;
  const safeTimescale = Number.isFinite(timescale) && timescale > 0 ? timescale : 1;
  const lastDurationSec = last.d / safeTimescale;
  const desired = Math.ceil(TARGET_WINDOW_SECONDS / lastDurationSec) || 4;
  const limit = Math.max(2, Math.min(MAX_WINDOW_SEGMENTS, Math.ceil(bufferSeconds / lastDurationSec) || desired, desired));
  const totalCount = entries.reduce((sum, entry) => sum + entry.count, 0);
  const windowCount = Math.max(1, Math.min(limit, totalCount));
  let skip = totalCount - windowCount;
  const selected: Array<{ t: number; d: number }> = [];
  for (const entry of entries) {
    if (skip >= entry.count) {
      skip -= entry.count;
      continue;
    }
    const offset = skip;
    skip = 0;
    const available = entry.count - offset;
    const take = Math.min(available, windowCount - selected.length);
    for (let index = 0; index < take; index += 1) {
      selected.push({ t: entry.t + (offset + index) * entry.d, d: entry.d });
    }
    if (selected.length >= windowCount) break;
  }
  if (selected.length === 0) return null;
  const parts: string[] = [];
  let index = 0;
  while (index < selected.length) {
    const current = selected[index]!;
    let run = 1;
    while (
      index + run < selected.length
      && selected[index + run]!.d === current.d
      && selected[index + run]!.t === current.t + run * current.d
    ) run += 1;
    parts.push(`<${prefix}S t="${current.t}" d="${current.d}"${run > 1 ? ` r="${run - 1}"` : ''}/>`);
    index += run;
  }
  return {
    startNumber: startNumber + (totalCount - selected.length),
    timeline: `<${prefix}SegmentTimeline>${parts.join('')}</${prefix}SegmentTimeline>`,
  };
}

/**
 * Schreibt ein DASH-Manifest für die Wiedergabe durch FFmpeg um:
 * - macht relative URLs absolut (Manifest wird über lokalen Proxy geladen),
 * - wandelt Live-`SegmentTemplate` mit `duration`/`startNumber` in eine
 *   `SegmentTimeline` um und normalisiert bestehende Timelines.
 */
export function rewriteDashManifestWithInfo(
  xml: string,
  mpdUrl: string,
  nowMs: number = Date.now(),
): { manifest: string; summary: ManifestRewriteSummary } {
  const summary: ManifestRewriteSummary = {
    dynamic: false,
    hasAvailabilityStartTime: false,
    timeShiftBufferDepthSec: null,
    segmentTemplates: 0,
    segmentTimelines: 0,
    convertedTemplates: 0,
    normalizedTimelines: 0,
    segmentLists: 0,
    baseUrls: 0,
    firstMediaPattern: null,
    rewrittenAt: new Date(nowMs).toISOString(),
  };
  const mpdTag = new RegExp(`<${NS}MPD\\b[^>]*>`, 'i').exec(xml)?.[0];
  if (!mpdTag) return { manifest: xml, summary };
  const mpdTagName = new RegExp(`^<(${NS}MPD)\\b`, 'i').exec(mpdTag)?.[1] ?? 'MPD';
  const mpdAttrs = parseAttrs(mpdTag.replace(new RegExp(`^<${NS}MPD\\b`, 'i'), '').replace(/>$/, ''));
  const isDynamic = (attrValue(mpdAttrs, 'type') ?? '').toLowerCase() === 'dynamic';
  const availabilityStartText = attrValue(mpdAttrs, 'availabilityStartTime');
  const availabilityStartMs = availabilityStartText ? Date.parse(availabilityStartText) : NaN;
  const bufferSeconds = parseIsoDurationSeconds(attrValue(mpdAttrs, 'timeShiftBufferDepth')) ?? DEFAULT_BUFFER_SECONDS;
  summary.dynamic = isDynamic;
  summary.hasAvailabilityStartTime = Number.isFinite(availabilityStartMs);
  summary.timeShiftBufferDepthSec = parseIsoDurationSeconds(attrValue(mpdAttrs, 'timeShiftBufferDepth'));
  // Schnellere Manifest-Aktualisierung, damit das kleine Live-Fenster flüssig gleitet.
  if (isDynamic) setAttr(mpdAttrs, 'minimumUpdatePeriod', LIVE_UPDATE_PERIOD);

  let baseUrl = mpdUrl;
  let output = xml.replace(mpdTag, `<${mpdTagName}${serializeAttrs(mpdAttrs)}>`).replace(
    new RegExp(`<(${NS}BaseURL)\\b[^>]*>([^<]*)<\\/\\1>`, 'i'),
    (full, _tag: string, inner: string) => {
      summary.baseUrls += 1;
      if (!inner.trim()) return full;
      baseUrl = resolveUrl(inner.trim(), mpdUrl);
      return full.replace(inner, encodeXml(baseUrl));
    },
  );

  const templatePattern = new RegExp(
    `<(${NS}SegmentTemplate)\\b([^>]*?)(\\/>|>([\\s\\S]*?)<\\/\\1>)`,
    'gi',
  );
  output = output.replace(templatePattern, (_full, tagName: string, rawAttrs: string, close: string, inner?: string) => {
    summary.segmentTemplates += 1;
    const attrs = parseAttrs(rawAttrs);
    absolutizeTemplateUrls(attrs, baseUrl);
    const media = attrValue(attrs, 'media');
    if (media && !summary.firstMediaPattern) {
      try {
        const patternUrl = new URL(decodeXml(media));
        summary.firstMediaPattern = `${patternUrl.pathname}${patternUrl.search ? '?...' : ''}`.slice(0, 180);
      } catch {
        summary.firstMediaPattern = '(unlesbar)';
      }
    }
    const durationText = attrValue(attrs, 'duration');
    const timescaleText = attrValue(attrs, 'timescale');
    const startNumberText = attrValue(attrs, 'startNumber');
    const parsedStart = Number(startNumberText ?? '1');
    const startNumber = Number.isFinite(parsedStart) ? parsedStart : 1;
    const timescale = Number(timescaleText ?? '1');
    const hasTimeline = Boolean(inner && new RegExp(`<${NS}SegmentTimeline\\b`, 'i').test(inner));
    const selfClosing = close === '/>';
    const prefix = tagName.includes(':') ? tagName.slice(0, tagName.indexOf(':') + 1) : '';

    if (hasTimeline) {
      summary.segmentTimelines += 1;
      const normalized = normalizeTimeline(inner ?? '', startNumber, timescale, bufferSeconds, prefix);
      if (normalized) {
        summary.normalizedTimelines += 1;
        setAttr(attrs, 'startNumber', String(normalized.startNumber));
        return `<${tagName}${serializeAttrs(attrs)}>${normalized.timeline}</${tagName}>`;
      }
      return `<${tagName}${serializeAttrs(attrs)}>${inner ?? ''}</${tagName}>`;
    }
    if (!media || durationText === null || (!selfClosing && inner !== undefined && inner.trim() !== '')) {
      return selfClosing ? `<${tagName}${serializeAttrs(attrs)}/>` : `<${tagName}${serializeAttrs(attrs)}>${inner ?? ''}</${tagName}>`;
    }
    if (!isDynamic || !Number.isFinite(availabilityStartMs)) {
      return selfClosing ? `<${tagName}${serializeAttrs(attrs)}/>` : `<${tagName}${serializeAttrs(attrs)}>${inner ?? ''}</${tagName}>`;
    }
    const built = buildTimeline(Number(durationText), timescale, startNumber, nowMs, availabilityStartMs, bufferSeconds, prefix);
    if (!built) return `<${tagName}${serializeAttrs(attrs)}/>`;
    summary.convertedTemplates += 1;
    removeAttr(attrs, 'duration');
    setAttr(attrs, 'startNumber', String(built.startNumber));
    return `<${tagName}${serializeAttrs(attrs)}>${built.timeline}</${tagName}>`;
  });

  // SegmentList-/SegmentURL-/Initialization-Tags absolut machen.
  const segmentListPattern = new RegExp(`<${NS}SegmentList\\b`, 'gi');
  summary.segmentLists = (output.match(segmentListPattern) ?? []).length;
  output = output.replace(
    new RegExp(`<(${NS}(?:SegmentURL|Initialization))\\b([^>]*?)\\/?>`, 'gi'),
    (_full, tagName: string, rawAttrs: string) => {
      const attrs = parseAttrs(rawAttrs);
      absolutizeTemplateUrls(attrs, baseUrl);
      return `<${tagName}${serializeAttrs(attrs)}/>`;
    },
  );

  return { manifest: output, summary };
}

/** Einfache Fassade für Aufrufer, die nur das umgeschriebene Manifest brauchen. */
export function rewriteDashManifest(xml: string, mpdUrl: string, nowMs: number = Date.now()): string {
  return rewriteDashManifestWithInfo(xml, mpdUrl, nowMs).manifest;
}

/**
 * Lokaler Mini-Proxy für DASH-Manifeste (analog zum FairPlay-Playlist-Proxy).
 * FFmpeg lädt das Manifest über 127.0.0.1; Segmente werden weiterhin direkt
 * vom CDN geladen (absolute URLs im umgeschriebenen Manifest).
 */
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

  async register(masterUrl: string, headers: Record<string, string>): Promise<string> {
    if (!this.enabled) return masterUrl;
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
    this.cleanup();
    this.entries.set(token, {
      masterUrl: parsed.toString(),
      headers: { ...headers },
      expiresAt: Date.now() + ENTRY_TTL_MS,
      lastManifest: null,
      summary: null,
      lastSuccessAt: null,
      lastError: null,
    });
    return `http://127.0.0.1:${port}/dash/${token}/manifest.mpd`;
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
          reject(new Error('DASH-Manifest-Proxy konnte nicht gestartet werden.'));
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

  private logSummary(summary: ManifestRewriteSummary): void {
    this.logger.info(
      'dash',
      `Manifest umgeschrieben: type=${summary.dynamic ? 'dynamic' : 'static'} ast=${summary.hasAvailabilityStartTime ? 'ja' : 'nein'} puffer=${summary.timeShiftBufferDepthSec ?? '?'}s templates=${summary.segmentTemplates} timelines=${summary.segmentTimelines} konvertiert=${summary.convertedTemplates} normalisiert=${summary.normalizedTimelines} segmentLists=${summary.segmentLists} baseUrls=${summary.baseUrls} media=${summary.firstMediaPattern ?? '?'}`,
    );
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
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
      const match = /^\/dash\/([a-f0-9]+)\/manifest\.mpd$/.exec((req.url ?? '').split('?')[0] ?? '');
      if (!match?.[1]) {
        send(404, 'Nicht gefunden.\n', 'text/plain; charset=utf-8');
        return;
      }
      this.cleanup();
      const entry = this.entries.get(match[1]);
      if (!entry) {
        send(404, 'DASH-Sitzung abgelaufen.\n', 'text/plain; charset=utf-8');
        return;
      }
      try {
        const response = await fetch(entry.masterUrl, {
          headers: { Accept: 'application/dash+xml, application/xml, */*', ...entry.headers },
          redirect: 'follow',
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`Upstream HTTP ${response.status}`);
        const xml = await response.text();
        const { manifest, summary } = rewriteDashManifestWithInfo(xml, response.url || entry.masterUrl, Date.now());
        const firstSuccess = entry.summary === null;
        entry.lastManifest = manifest;
        entry.summary = summary;
        entry.lastSuccessAt = new Date().toISOString();
        entry.lastError = null;
        entry.expiresAt = Date.now() + ENTRY_TTL_MS;
        if (firstSuccess) this.logSummary(summary);
        send(200, manifest, 'application/dash+xml; charset=utf-8');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unbekannter Fehler';
        entry.lastError = message;
        this.logger.warn('dash', `Manifest-Abruf fehlgeschlagen: ${message}`);
        if (entry.lastManifest) {
          // Letztes gültiges Manifest weiterliefern, damit laufende Streams
          // einen kurzen Manifest-Ausfall überbrücken.
          entry.expiresAt = Date.now() + ENTRY_TTL_MS;
          send(200, entry.lastManifest, 'application/dash+xml; charset=utf-8');
        } else {
          send(502, 'Manifest nicht erreichbar.\n', 'text/plain; charset=utf-8');
        }
      }
    } catch (error) {
      this.logger.warn('dash', `Manifest-Proxy-Fehler: ${(error as Error).message}`);
      send(502, 'Proxy-Fehler.\n', 'text/plain; charset=utf-8');
    }
  }
}
