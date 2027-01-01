import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';

interface PlaylistEntry {
  masterUrl: string;
  headers: Record<string, string>;
  expiresAt: number;
}

const ENTRY_TTL_MS = 10 * 60_000;

function validateHttpsUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new AppError('FAIRPLAY_PROXY', 'Ungültige FairPlay-Playlist-URL.', 502);
  }
  if (parsed.protocol !== 'https:') {
    throw new AppError('FAIRPLAY_PROXY', 'Unsichere FairPlay-Playlist-URL.', 502);
  }
  return parsed.toString();
}

/**
 * Kleiner lokaler HTTP-Proxy für FairPlay-HLS-Playlists.
 *
 * FFmpeg kann die FairPlay-spezifischen `#EXT-X-KEY`-Zeilen (skd://...) nicht
 * verarbeiten. Der Proxy entfernt diese Zeilen aus den Playlists; die
 * eigentlichen Segmente sind cbcs-verschlüsselt und werden von FFmpeg mit den
 * per Widevine-Lizenz ermittelten Schlüsseln entschlüsselt.
 */
export class FairPlayProxy {
  private server: Server | null = null;
  private port: number | null = null;
  private starting: Promise<number> | null = null;
  private readonly entries = new Map<string, PlaylistEntry>();

  constructor(private readonly logger: Logger) {}

  async register(masterUrl: string, headers: Record<string, string>): Promise<string> {
    const port = await this.ensureServer();
    const token = randomUUID().replace(/-/g, '');
    this.cleanup();
    this.entries.set(token, {
      masterUrl: validateHttpsUrl(masterUrl),
      headers: { ...headers },
      expiresAt: Date.now() + ENTRY_TTL_MS,
    });
    return `http://127.0.0.1:${port}/fairplay/${token}/master.m3u8`;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token);
    }
  }

  /** Beendet den lokalen Proxy (z. B. beim Shutdown). */
  close(): void {
    this.entries.clear();
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.port = null;
    this.starting = null;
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
          reject(new Error('FairPlay-Proxy konnte nicht gestartet werden.'));
          return;
        }
        this.server = server;
        this.port = address.port;
        server.unref();
        this.logger.debug('fairplay', `Lokaler FairPlay-Playlist-Proxy läuft auf 127.0.0.1:${address.port}.`);
        resolve(address.port);
      });
    }).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private proxyUrl(token: string, upstreamUrl: string): string {
    return `http://127.0.0.1:${this.port}/fairplay/${token}/playlist?u=${encodeURIComponent(Buffer.from(upstreamUrl, 'utf8').toString('base64url'))}`;
  }

  private rewriteMaster(token: string, baseUrl: string, text: string): string {
    return text.split(/\r?\n/).map((line) => {
      if (line.startsWith('#')) {
        if (line.startsWith('#EXT-X-MEDIA:') || line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
          return line.replace(/URI="([^"]+)"/, (_match, uri: string) => `URI="${this.proxyUrl(token, new URL(uri, baseUrl).toString())}"`);
        }
        return line;
      }
      const trimmed = line.trim();
      if (!trimmed) return line;
      return this.proxyUrl(token, new URL(trimmed, baseUrl).toString());
    }).join('\n');
  }

  private rewritePlaylist(baseUrl: string, text: string): string {
    const lines: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        lines.push(line);
        continue;
      }
      if (trimmed.startsWith('#')) {
        if (/^#EXT-X-(?:SESSION-)?KEY:/i.test(trimmed)) continue;
        if (trimmed.startsWith('#EXT-X-MAP:')) {
          lines.push(trimmed.replace(/URI="([^"]+)"/, (_match, uri: string) => `URI="${new URL(uri, baseUrl).toString()}"`));
          continue;
        }
        lines.push(line);
        continue;
      }
      lines.push(new URL(trimmed, baseUrl).toString());
    }
    return lines.join('\n');
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sendError = (status: number, message: string): void => {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`${message}\n`);
    };

    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendError(405, 'Methode nicht erlaubt.');
        return;
      }
      const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const match = /^\/fairplay\/([a-f0-9]+)\/(master\.m3u8|playlist)$/.exec(requestUrl.pathname);
      if (!match?.[1] || !match[2]) {
        sendError(404, 'Nicht gefunden.');
        return;
      }
      this.cleanup();
      const entry = this.entries.get(match[1]);
      if (!entry || entry.expiresAt <= Date.now()) {
        sendError(404, 'FairPlay-Sitzung abgelaufen.');
        return;
      }

      let upstreamUrl: string;
      if (match[2] === 'master.m3u8') {
        upstreamUrl = entry.masterUrl;
      } else {
        const encoded = requestUrl.searchParams.get('u');
        if (!encoded) {
          sendError(400, 'Fehlende Playlist-URL.');
          return;
        }
        upstreamUrl = validateHttpsUrl(Buffer.from(encoded, 'base64url').toString('utf8'));
      }

      let upstream: Response;
      try {
        upstream = await fetch(upstreamUrl, {
          headers: entry.headers,
          redirect: 'follow',
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        this.logger.warn('fairplay', `Playlist-Abruf fehlgeschlagen: ${(error as Error).name}.`);
        sendError(502, 'Upstream-Playlist nicht erreichbar.');
        return;
      }
      if (!upstream.ok) {
        this.logger.warn('fairplay', `Upstream-Playlist meldet HTTP ${upstream.status}.`);
        sendError(502, `Upstream-Playlist meldet HTTP ${upstream.status}.`);
        return;
      }
      const text = await upstream.text();
      const rewritten = match[2] === 'master.m3u8'
        ? this.rewriteMaster(match[1], upstreamUrl, text)
        : this.rewritePlaylist(upstreamUrl, text);

      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Length': Buffer.byteLength(rewritten),
      });
      res.end(req.method === 'HEAD' ? undefined : rewritten);
    } catch (error) {
      const message = error instanceof AppError ? error.message : 'FairPlay-Proxy-Fehler.';
      this.logger.warn('fairplay', `Proxy-Anfrage fehlgeschlagen: ${message}`);
      sendError(error instanceof AppError ? error.status : 502, message);
    }
  }
}
