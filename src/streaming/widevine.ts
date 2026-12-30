import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DecryptionKey, ResolvedStream } from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import { redactSensitive } from '../util/logger.js';

export interface WidevineOptions {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  logger: Logger;
  scriptPath?: string;
}

function defaultScriptPath(): string {
  return fileURLToPath(new URL('../../scripts/widevine-keys.py', import.meta.url));
}

function isRelevantKey(key: DecryptionKey): boolean {
  return /^[0-9a-f]{32}$/i.test(key.kid) && /^[0-9a-f]{32}$/i.test(key.key) && key.kid !== '0'.repeat(32);
}

/**
 * Ermittelt Widevine-Inhaltsschlüssel über eine lokale pywidevine-Installation
 * und einer CDM-Gerätedatei (.wvd). Die Lizenz-URL wird nur an den Helfer
 * übergeben und nie geloggt.
 */
export class WidevineService {
  private readonly dataDir: string;
  private readonly python: string;
  private readonly devicePath: string;
  private readonly scriptPath: string;
  private readonly logger: Logger;

  constructor(options: WidevineOptions) {
    const env = options.env ?? process.env;
    this.dataDir = path.resolve(options.dataDir);
    this.logger = options.logger;
    this.python = env.TVPROXY_PYTHON?.trim() || (process.platform === 'win32' ? 'python' : 'python3');
    const configuredDevice = env.TVPROXY_WIDEVINE_DEVICE?.trim();
    this.devicePath = configuredDevice
      ? (path.isAbsolute(configuredDevice) ? configuredDevice : path.resolve(this.dataDir, configuredDevice))
      : path.join(this.dataDir, 'widevine.wvd');
    this.scriptPath = options.scriptPath ?? defaultScriptPath();
  }

  get deviceFile(): string {
    return this.devicePath;
  }

  isConfigured(): boolean {
    return existsSync(this.devicePath) && existsSync(this.scriptPath);
  }

  /** Holt die Schlüssel für einen `dash_widevine`-Stream und gibt ihn mit decryptionKeys zurück. */
  async decrypt(stream: ResolvedStream, signal?: AbortSignal): Promise<ResolvedStream> {
    if (stream.streamType !== 'dash_widevine') return stream;
    if (!stream.licenseUrl) {
      throw new AppError('WIDEVINE_LICENSE_FAILED', 'Für den Widevine-Stream fehlt die Lizenz-URL.', 502);
    }
    if (!this.isConfigured()) {
      throw new AppError('WIDEVINE_NOT_CONFIGURED', 'Widevine ist nicht eingerichtet: Es fehlt data/widevine.wvd oder der Helfer scripts/widevine-keys.py.', 503);
    }

    const pssh = await this.fetchPssh(stream, signal);
    const keys = await this.fetchKeys(stream.licenseUrl, stream, pssh, signal);
    return {
      ...stream,
      decryptionKeys: keys,
      videoStreamIndex: pssh.videoStreamIndex,
      audioStreamIndex: pssh.audioStreamIndex,
    };
  }

  private selectDashStreamIndices(mpd: string): { videoStreamIndex: number; audioStreamIndex: number } {
    let videoStreamIndex = 0;
    let audioStreamIndex = 0;
    let videoCount = 0;
    let audioCount = 0;
    let bestVideoScore = -1;
    let bestAudioScore = -1;
    const attr = (tag: string, name: string): string => {
      const match = new RegExp(`\\b${name}=["']([^"']+)["']`, 'i').exec(tag);
      return match?.[1] ?? '';
    };
    for (const match of mpd.matchAll(/<AdaptationSet\b[^>]*>[\s\S]*?<\/AdaptationSet>/gi)) {
      const block = match[0];
      const headEnd = block.indexOf('>');
      const head = headEnd >= 0 ? block.slice(0, headEnd + 1) : block;
      const contentType = attr(head, 'contentType');
      const mimeType = attr(head, 'mimeType');
      const isVideo = contentType === 'video' || /^video\//i.test(mimeType);
      const isAudio = contentType === 'audio' || /^audio\//i.test(mimeType);
      if (!isVideo && !isAudio) continue;
      const lang = attr(head, 'lang').toLowerCase();
      const german = /^(de|deu|ger)(-|$)/.test(lang);
      for (const repMatch of block.matchAll(/<Representation\b[^>]*>/gi)) {
        const tag = repMatch[0];
        const bandwidth = Number(attr(tag, 'bandwidth')) || 0;
        if (isVideo) {
          const score = bandwidth;
          if (score > bestVideoScore) {
            bestVideoScore = score;
            videoStreamIndex = videoCount;
          }
          videoCount += 1;
        } else {
          const audioGerman = german || /_(deu|ger)(_|=)/i.test(attr(tag, 'id'));
          const score = (audioGerman ? 1_000_000_000 : 0) + bandwidth;
          if (score > bestAudioScore) {
            bestAudioScore = score;
            audioStreamIndex = audioCount;
          }
          audioCount += 1;
        }
      }
    }
    return { videoStreamIndex, audioStreamIndex };
  }

  private async fetchPssh(
    stream: ResolvedStream,
    signal?: AbortSignal,
  ): Promise<{ pssh: string | null; keyIds: string[]; videoStreamIndex: number; audioStreamIndex: number }> {
    let response: Response;
    try {
      response = await fetch(stream.url, {
        headers: { ...stream.headers, Accept: 'application/dash+xml, application/xml, */*' },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
      });
    } catch {
      if (signal?.aborted) throw new AppError('ABORTED', 'Der Vorgang wurde abgebrochen.', 499);
      throw new AppError('WIDEVINE_MANIFEST_FAILED', 'Das Widevine-DASH-Manifest konnte nicht geladen werden.', 502, true);
    }
    if (!response.ok) {
      throw new AppError('WIDEVINE_MANIFEST_FAILED', `Das Widevine-DASH-Manifest meldet HTTP ${response.status}.`, 502, true);
    }
    const mpd = await response.text();
    const indices = this.selectDashStreamIndices(mpd);
    const match = /<cenc:pssh[^>]*>\s*([^<\s]+)\s*<\/cenc:pssh>/i.exec(mpd)
      ?? /<(?:[a-z0-9]+:)?pssh[^>]*>\s*([^<\s]+)\s*<\/(?:[a-z0-9]+:)?pssh>/i.exec(mpd);
    if (match?.[1]) {
      return { pssh: match[1], keyIds: [], ...indices };
    }
    const keyIds = new Set<string>();
    for (const kidMatch of mpd.matchAll(/\bdefault_KID\s*=\s*["']([0-9a-fA-F-]{32,36})["']/g)) {
      const kid = kidMatch[1]!.replace(/-/g, '').toLowerCase();
      if (/^[0-9a-f]{32}$/.test(kid)) keyIds.add(kid);
    }
    for (const kidMatch of mpd.matchAll(/<(?:[a-z0-9]+:)?default_KID[^>]*>\s*([0-9a-fA-F-]{32,36})\s*<\/(?:[a-z0-9]+:)?default_KID>/g)) {
      const kid = kidMatch[1]!.replace(/-/g, '').toLowerCase();
      if (/^[0-9a-f]{32}$/.test(kid)) keyIds.add(kid);
    }
    if (keyIds.size === 0) {
      const pssh = await this.fetchPsshFromInitSegment(mpd, response.url || stream.url, stream.headers, signal);
      if (pssh) return { pssh, keyIds: [], ...indices };
      throw new AppError('WIDEVINE_MANIFEST_FAILED', 'Im DASH-Manifest wurde kein Widevine-PSSH und keine KID gefunden.', 502);
    }
    return { pssh: null, keyIds: [...keyIds], ...indices };
  }

  private async fetchPsshFromInitSegment(
    mpd: string,
    mpdUrl: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<string | null> {
    // Manche Packager (z. B. Broadpeak) legen die PSSH-Box nur im MP4-Init-Segment ab.
    const adaptation = /<AdaptationSet\b[\s\S]*?<\/AdaptationSet>/i.exec(mpd)?.[0];
    if (!adaptation) return null;
    const initTemplate = /<SegmentTemplate\b[^>]*\binitialization=["']([^"']+)["']/i.exec(adaptation)?.[1];
    const representationId = /<Representation\b[^>]*\bid=["']([^"']+)["']/i.exec(adaptation)?.[1];
    if (!initTemplate || !representationId) return null;
    const baseUrl = /<BaseURL>([^<]+)<\/BaseURL>/i.exec(adaptation)?.[1]
      ?? /<BaseURL>([^<]+)<\/BaseURL>/i.exec(mpd)?.[1]
      ?? '';
    const initTemplateUrl = initTemplate.replace(/\$RepresentationID\$/g, representationId);
    let initUrl: string;
    try {
      initUrl = new URL(`${baseUrl}${initTemplateUrl}`, mpdUrl).toString();
    } catch {
      return null;
    }
    let initResponse: Response;
    try {
      initResponse = await fetch(initUrl, {
        headers: { ...headers, Accept: '*/*' },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
      });
    } catch {
      return null;
    }
    if (!initResponse.ok) return null;
    const buffer = Buffer.from(await initResponse.arrayBuffer());
    const text = buffer.toString('latin1');
    let searchFrom = 0;
    while (searchFrom < text.length) {
      const index = text.indexOf('pssh', searchFrom);
      if (index < 0) break;
      searchFrom = index + 4;
      const boxStart = index - 4;
      if (boxStart < 0 || boxStart + 32 > buffer.length) continue;
      const boxSize = buffer.readUInt32BE(boxStart);
      if (boxSize < 32 || boxStart + boxSize > buffer.length) continue;
      const systemId = buffer.subarray(index + 8, index + 24).toString('hex');
      if (systemId !== 'edef8ba979d64acea3c827dcd51d21ed') continue;
      return buffer.subarray(boxStart, boxStart + boxSize).toString('base64');
    }
    return null;
  }

  private async fetchKeys(
    licenseUrl: string,
    stream: ResolvedStream,
    psshInfo: { pssh: string | null; keyIds: string[] },
    signal?: AbortSignal,
  ): Promise<DecryptionKey[]> {
    const referer = stream.headers.Referer ?? stream.headers.referer;
    const userAgent = stream.headers['User-Agent'] ?? stream.headers['user-agent'];
    const payload = JSON.stringify({
      device: this.devicePath,
      licenseUrl,
      pssh: psshInfo.pssh ?? undefined,
      keyIds: psshInfo.keyIds,
      headers: stream.headers,
      userAgent,
      referer,
      origin: referer ? new URL(referer).origin : undefined,
    });

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(this.python, [this.scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timer: NodeJS.Timeout | null = null;
      const finish = (code: number | null): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve({ code, stdout: stdout.slice(0, 20_000), stderr: stderr.slice(0, 20_000) });
      };
      const onAbort = (): void => {
        try { child.kill(); } catch { /* ignorieren */ }
        finish(null);
      };
      child.on('error', (error) => {
        stderr += `spawn: ${error.message}`;
        finish(null);
      });
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-20_000); });
      child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-20_000); });
      child.on('close', (code) => finish(code));
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignorieren */ }
        finish(null);
      }, 30_000);
      timer.unref?.();
      child.stdin.end(payload);
    });

    if (signal?.aborted) throw new AppError('ABORTED', 'Der Vorgang wurde abgebrochen.', 499);
    const line = result.stdout.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean).pop() ?? '';
    let parsed: { keys?: Array<{ kid?: unknown; key?: unknown }>; error?: unknown };
    try {
      parsed = JSON.parse(line) as typeof parsed;
    } catch {
      parsed = {};
    }
    if (parsed.error) {
      const reason = typeof parsed.error === 'string' ? parsed.error : 'unbekannt';
      this.logger.warn('widevine', `Schlüsselabfrage fehlgeschlagen: ${redactSensitive(reason)}`);
      throw new AppError('WIDEVINE_LICENSE_FAILED', `Widevine-Lizenz konnte nicht geladen werden (${redactSensitive(reason)}).`, 502);
    }
    if (!Array.isArray(parsed.keys)) {
      const detail = result.stderr.trim() ? redactSensitive(result.stderr.trim().split(/\r?\n/).pop() ?? '') : '';
      this.logger.warn('widevine', `Widevine-Helfer lieferte keine Schlüssel (Exit ${result.code ?? 'unbekannt'})${detail ? `: ${detail}` : ''}.`);
      throw new AppError('WIDEVINE_LICENSE_FAILED', 'Der Widevine-Helfer hat keine Schlüssel geliefert. Bitte pywidevine und data/widevine.wvd prüfen.', 502);
    }
    const keys = parsed.keys
      .map((entry) => ({ kid: String(entry.kid ?? '').toLowerCase(), key: String(entry.key ?? '').toLowerCase() }))
      .filter(isRelevantKey);
    if (keys.length === 0) {
      throw new AppError('WIDEVINE_LICENSE_FAILED', 'Die Widevine-Lizenz enthielt keine nutzbaren Inhaltsschlüssel.', 502);
    }
    return keys;
  }

  /** Nur für Diagnose: Pfad der Gerätedatei ohne Schlüsselinhalt. */
  describe(): { configured: boolean; device: string; python: string } {
    return { configured: this.isConfigured(), device: this.devicePath, python: this.python };
  }
}
