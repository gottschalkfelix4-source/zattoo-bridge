import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';

interface ManifestEntry {
  masterUrl: string;
  headers: Record<string, string>;
  expiresAt: number;
  lastManifest: string | null;
}

const ENTRY_TTL_MS = 30 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_WINDOW_SEGMENTS = 100;
const DEFAULT_BUFFER_SECONDS = 60;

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

function buildTimeline(duration: number, timescale: number, startNumber: number, nowMs: number, availabilityStartMs: number, bufferSeconds: number): { timeline: string; startNumber: number } | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(timescale) || timescale <= 0) return null;
  const segmentDurationSec = duration / timescale;
  const elapsedSec = Math.max(0, (nowMs - availabilityStartMs) / 1000);
  const edge = startNumber + Math.floor(elapsedSec / segmentDurationSec);
  const windowCount = Math.max(2, Math.min(MAX_WINDOW_SEGMENTS, Math.ceil(bufferSeconds / segmentDurationSec) || 30));
  const windowStart = Math.max(startNumber, edge - windowCount + 1);
  const count = Math.max(1, edge - windowStart + 1);
  const firstTime = Math.round((windowStart - startNumber) * duration);
  return {
    startNumber: windowStart,
    timeline: `<SegmentTimeline><S t="${firstTime}" d="${duration}" r="${count - 1}"/></SegmentTimeline>`,
  };
}

/**
 * Schreibt ein DASH-Manifest für die Wiedergabe durch FFmpeg um:
 * - macht relative URLs absolut (Manifest wird über lokalen Proxy geladen),
 * - wandelt Live-`SegmentTemplate` mit `duration`/`startNumber` in eine
 *   `SegmentTimeline` um.
 *
 * Hintergrund: Der FFmpeg-DASH-Demuxer fordert bei Live-Manifesten ohne
 * SegmentTimeline das aktuelle Segment am Live-Rand immer wieder neu an und
 * erzeugt dadurch duplizierte Pakete mit kaputten Zeitstempeln (ruckeln/Loops).
 * Mit SegmentTimeline lädt FFmpeg jedes Segment genau einmal.
 */
export function rewriteDashManifest(xml: string, mpdUrl: string, nowMs: number = Date.now()): string {
  const mpdTag = /<MPD\b[^>]*>/i.exec(xml)?.[0];
  if (!mpdTag) return xml;
  const mpdAttrs = parseAttrs(mpdTag.replace(/^<MPD\b/i, '').replace(/>$/, ''));
  const isDynamic = (attrValue(mpdAttrs, 'type') ?? '').toLowerCase() === 'dynamic';
  const availabilityStartMs = Date.parse(attrValue(mpdAttrs, 'availabilityStartTime') ?? '');
  const bufferSeconds = parseIsoDurationSeconds(attrValue(mpdAttrs, 'timeShiftBufferDepth')) ?? DEFAULT_BUFFER_SECONDS;

  // Basis-URL: erste BaseURL relativ zum Manifest auf absolute URL auflösen.
  let baseUrl = mpdUrl;
  let output = xml.replace(/<BaseURL\b[^>]*>([^<]*)<\/BaseURL>/i, (full, inner: string) => {
    if (!inner.trim()) return full;
    baseUrl = resolveUrl(inner.trim(), mpdUrl);
    return full.replace(inner, encodeXml(baseUrl));
  });
  // Falls vor dem ersten SegmentTemplate noch BaseURLs in Period/AdaptationSet stehen,
  // werden relative Templates über `baseUrl` aufgelöst (oben bereits gesetzt).

  output = output.replace(/<SegmentTemplate\b([^>]*?)(\/>|>([\s\S]*?)<\/SegmentTemplate>)/gi, (full, rawAttrs: string, _close: string, inner?: string) => {
    const attrs = parseAttrs(rawAttrs);
    absolutizeTemplateUrls(attrs, baseUrl);
    const media = attrValue(attrs, 'media');
    const durationText = attrValue(attrs, 'duration');
    const timescaleText = attrValue(attrs, 'timescale');
    const startNumberText = attrValue(attrs, 'startNumber');
    const hasTimeline = Boolean(inner && /<SegmentTimeline\b/i.test(inner));
    if (hasTimeline || !media || durationText === null) {
      // Nichts umzuwandeln: Tag mit absolutisierten URLs zurückgeben.
      if (inner !== undefined) return `<SegmentTemplate${serializeAttrs(attrs)}>${inner}</SegmentTemplate>`;
      return `<SegmentTemplate${serializeAttrs(attrs)}/>`;
    }
    if (!isDynamic || !Number.isFinite(availabilityStartMs)) {
      if (inner !== undefined) return `<SegmentTemplate${serializeAttrs(attrs)}>${inner}</SegmentTemplate>`;
      return `<SegmentTemplate${serializeAttrs(attrs)}/>`;
    }
    const duration = Number(durationText);
    const timescale = Number(timescaleText ?? '1');
    const startNumber = Number(startNumberText ?? '1');
    const built = buildTimeline(duration, timescale, Number.isFinite(startNumber) ? startNumber : 1, nowMs, availabilityStartMs, bufferSeconds);
    if (!built) return `<SegmentTemplate${serializeAttrs(attrs)}/>`;
    removeAttr(attrs, 'duration');
    setAttr(attrs, 'startNumber', String(built.startNumber));
    return `<SegmentTemplate${serializeAttrs(attrs)}>${built.timeline}</SegmentTemplate>`;
  });

  // SegmentList-/Initialization-Tags ebenfalls absolut machen.
  output = output.replace(/<(SegmentURL|Initialization)\b([^>]*?)\/?>/gi, (full, tag: string, rawAttrs: string) => {
    const attrs = parseAttrs(rawAttrs);
    absolutizeTemplateUrls(attrs, baseUrl);
    return `<${tag}${serializeAttrs(attrs)}/>`;
  });

  return output;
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
    });
    return `http://127.0.0.1:${port}/dash/${token}/manifest.mpd`;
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
        const rewritten = rewriteDashManifest(xml, response.url || entry.masterUrl, Date.now());
        entry.lastManifest = rewritten;
        entry.expiresAt = Date.now() + ENTRY_TTL_MS;
        send(200, rewritten, 'application/dash+xml; charset=utf-8');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unbekannter Fehler';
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
