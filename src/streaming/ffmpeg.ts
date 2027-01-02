import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { ResolvedStream } from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import { redactSensitive } from '../util/logger.js';

export interface FfmpegStatus {
  available: boolean;
  version: string | null;
  path: string;
  error: string | null;
}

export interface FfmpegStartOptions {
  /** Kennzeichnet den ersten Paketen eine Diskontinuität (nach Stream-Neustart). */
  discontinuity?: boolean;
  /** Setzt den MPEG-TS-Zeitstempel fort, damit Spieler nach einem Neustart nicht zurückspringen. */
  outputTsOffsetSec?: number;
}

export function buildFfmpegArgs(stream: ResolvedStream, options: FfmpegStartOptions = {}): string[] {
  if (stream.streamType === 'demo' || stream.url.startsWith('demo://')) {
    return [
      '-hide_banner', '-loglevel', 'warning', '-nostdin', '-re',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p',
      '-g', '50', '-b:v', '1800k', '-maxrate', '2200k', '-bufsize', '3600k',
      '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
      '-f', 'mpegts', '-mpegts_flags', '+resend_headers', 'pipe:1',
    ];
  }

  const args = ['-hide_banner', '-loglevel', 'warning', '-nostdin', '-fflags', '+genpts'];
  const userAgent = stream.headers['User-Agent'] ?? stream.headers['user-agent'];
  if (userAgent) args.push('-user_agent', userAgent);
  // Zusätzliche Provider-Header (z. B. MagentaTV `CID`) an FFmpeg weitergeben,
  // damit auch direkt geladene Segmente sie erhalten.
  const headerLines: string[] = [];
  for (const [name, value] of Object.entries(stream.headers)) {
    if (!value || /[\r\n]/.test(name) || /[\r\n]/.test(value)) continue;
    const lower = name.toLowerCase();
    if (lower === 'user-agent' || lower === 'referer') continue;
    headerLines.push(`${name}: ${value}`);
  }
  const referer = stream.headers.Referer ?? stream.headers.referer;
  if (referer && !/[\r\n]/.test(referer)) headerLines.unshift(`Referer: ${referer}`);
  if (headerLines.length > 0) args.push('-headers', `${headerLines.join('\r\n')}\r\n`);
  // Der Live-DASH-Proxy liefert ein statisches Manifest und paced die Segmente
  // selbst (blockierend im Publikationstakt) – dann ist `-re` weder nötig noch
  // hilfreich. Für alle anderen Live-Quellen (z. B. HLS) bleibt `-re` als
  // Echtzeit-Bremse aktiv.
  if (!stream.pacedExternally) args.push('-re');
  if (stream.decryptionKeys && stream.decryptionKeys.length > 0) {
    const keyDict = stream.decryptionKeys.map((entry) => `${entry.kid}=${entry.key}`).join(':');
    if (stream.streamType === 'hls7_fairplay') {
      // FairPlay-HLS (cbcs) wird vom Mov-Segmentdemuxer mit den Widevine-
      // Inhaltsschlüsseln entschlüsselt; die Playlists kommen vom lokalen Proxy.
      args.push('-protocol_whitelist', 'file,crypto,data,http,https,tcp,tls');
      args.push('-seg_format_options', `decryption_keys=${keyDict}`);
    } else {
      // FFmpeg-DASH-Demuxer erwartet eine KID=KEY-Dictionary (durch ':' getrennt).
      args.push('-cenc_decryption_keys', keyDict);
    }
  }
  // HLS-Demuxer: Standard ist seg_max_retry=0, d. h. ein einzelnes fehlendes
  // Segment lässt FFmpeg sofort abbrechen. Mehr Versuche glätten kurze Hänger.
  // DASH-Streams (MagentaTV/Zattoo) bleiben bewusst bei den bewährten
  // Standardoptionen – zusätzliche Reconnect-/Mux-Optionen führten dort zu
  // Mikro-Aussetzern.
  const isHls = /^hls/i.test(stream.streamType) || /\.m3u8(\?|$)/i.test(stream.url);
  if (isHls) {
    args.push('-seg_max_retry', '20');
  }
  args.push(
    '-analyzeduration', '3000000',
    '-probesize', '3000000',
    '-i', stream.url,
    '-map', stream.videoStreamIndex !== undefined ? `0:v:${stream.videoStreamIndex}?` : '0:v:0?',
    '-map', stream.audioStreamIndex !== undefined ? `0:a:${stream.audioStreamIndex}?` : '0:a:0?',
  );
  // Audio: AAC bleibt Copy; E-AC3/AC3 (MagentaTV) wird zu AAC stereo transkodiert,
  // damit Browser (Jellyfin Web/Chrome), die kein E-AC3 abspielen, Ton erhalten.
  const audioCodec = stream.audioCodec?.toLowerCase() ?? null;
  const transcodeAudio = (audioCodec !== null && !/^(aac|mp4a)/.test(audioCodec))
    || (stream.pacedExternally === true && audioCodec === null);
  if (transcodeAudio) {
    args.push('-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-ar', '48000');
  } else {
    args.push('-c', 'copy');
  }
  if (options.outputTsOffsetSec !== undefined && Number.isFinite(options.outputTsOffsetSec) && options.outputTsOffsetSec > 0) {
    args.push('-output_ts_offset', options.outputTsOffsetSec.toFixed(3));
  }
  args.push(
    '-mpegts_flags', options.discontinuity ? '+resend_headers+initial_discontinuity' : '+resend_headers',
    '-f', 'mpegts',
    'pipe:1',
  );
  return args;
}

export function sanitizeFfmpegText(input: string): string {
  return redactSensitive(input)
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  error: Error | null;
}

/**
 * Kapselt einen FFmpeg-Prozess: sammelt eine begrenzte, redigierte Fehlerausgabe
 * und liefert den ersten MPEG-TS-Block, bevor die HTTP-Antwort beginnt.
 */
export class FfmpegProcess extends EventEmitter {
  readonly child: ChildProcess;
  private readonly stderrChunks: string[] = [];
  private stderrLength = 0;
  private readonly executable: string;
  private exitInfo: ExitInfo | null = null;
  private exitEmitted = false;
  private killTimer: NodeJS.Timeout | null = null;

  constructor(child: ChildProcess, executable: string) {
    super();
    this.child = child;
    this.executable = executable;

    child.stdout?.on('error', () => undefined);
    child.stderr?.on('error', () => undefined);
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      this.stderrLength += chunk.length;
      this.stderrChunks.push(chunk);
      while (this.stderrLength > 6000 && this.stderrChunks.length > 1) {
        const removed = this.stderrChunks.shift()!;
        this.stderrLength -= removed.length;
      }
    });
    child.on('error', (error) => {
      this.finish({ code: null, signal: null, error });
    });
    child.on('close', (code, signal) => {
      this.finish({ code, signal, error: null });
    });
  }

  get exited(): boolean {
    return this.exitInfo !== null;
  }

  get exit(): ExitInfo | null {
    return this.exitInfo;
  }

  private finish(info: ExitInfo): void {
    if (this.exitInfo) return;
    this.exitInfo = info;
    if (this.killTimer) {
      clearTimeout(this.killTimer);
      this.killTimer = null;
    }
    if (!this.exitEmitted) {
      this.exitEmitted = true;
      this.emit('exit', info);
    }
  }

  private requireStdout(): NodeJS.ReadableStream {
    if (!this.child.stdout) throw new AppError('FFMPEG_FAILED', 'FFmpeg konnte nicht gestartet werden.', 502);
    return this.child.stdout;
  }

  /** Wartet auf den ersten Ausgabeblock oder einen Fehler/Timeout. */
  waitForFirstOutput(timeoutMs: number, signal?: AbortSignal): Promise<Buffer> {
    const stdout = this.requireStdout() as NodeJS.ReadableStream & { read(size?: number): Buffer | string | null };
    return new Promise<Buffer>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | null = null;

      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        stdout.off('readable', onReadable);
        stdout.off('end', onEnd);
        stdout.off('error', onError);
        this.off('exit', onExit);
        signal?.removeEventListener('abort', onAbort);
      };
      const succeed = (chunk: Buffer): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(chunk);
      };
      const fail = (error: AppError): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const failure = (): AppError => new AppError(
        'FFMPEG_FAILED',
        'FFmpeg konnte den Stream nicht starten. Bitte FFmpeg-Pfad und Server-Log prüfen.',
        502,
        true,
      );
      const readAvailable = (): void => {
        if (settled) return;
        let chunk: Buffer | string | null = null;
        try {
          chunk = stdout.read();
        } catch {
          chunk = null;
        }
        if (chunk && chunk.length > 0) {
          succeed(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        } else if (this.exitInfo) {
          fail(failure());
        }
      };
      const onReadable = (): void => readAvailable();
      const onEnd = (): void => readAvailable();
      const onError = (): void => fail(failure());
      const onExit = (): void => readAvailable();
      const onAbort = (): void => fail(new AppError('ABORTED', 'Der Stream wurde beendet.', 499));

      if (signal?.aborted) {
        fail(new AppError('ABORTED', 'Der Stream wurde beendet.', 499));
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      stdout.on('readable', onReadable);
      stdout.on('end', onEnd);
      stdout.on('error', onError);
      this.on('exit', onExit);
      timer = setTimeout(() => {
        fail(new AppError('STREAM_TIMEOUT', 'Der Stream lieferte nicht rechtzeitig Daten.', 504, true));
      }, timeoutMs);
      timer.unref?.();
      readAvailable();
    });
  }

  kill(): void {
    if (this.exitInfo) return;
    try {
      this.child.kill();
    } catch {
      // Prozess war bereits beendet.
    }
    if (!this.killTimer) {
      this.killTimer = setTimeout(() => {
        if (!this.exitInfo) {
          try {
            this.child.kill('SIGKILL');
          } catch {
            // ignorieren
          }
        }
      }, 2500);
      this.killTimer.unref?.();
    }
  }

  stderrSummary(): string {
    return sanitizeFfmpegText(this.stderrChunks.join(''));
  }

  failureSummary(): string {
    if (this.exitInfo?.error) {
      const code = (this.exitInfo.error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return `FFmpeg nicht gefunden (${this.executable}).`;
      if (code === 'EACCES') return `FFmpeg ist nicht ausführbar (${this.executable}).`;
      return `FFmpeg-Prozessfehler: ${this.exitInfo.error.message}`;
    }
    const stderr = this.stderrSummary();
    if (stderr) return stderr;
    if (this.exitInfo) return `FFmpeg wurde beendet (Code ${this.exitInfo.code ?? 'unbekannt'}, Signal ${this.exitInfo.signal ?? 'keins'}).`;
    return 'FFmpeg lieferte keine Ausgabe.';
  }
}

export class FfmpegRunner {
  private status: FfmpegStatus;

  constructor(
    private readonly getExecutable: () => string,
    private readonly logger?: Logger,
  ) {
    const executable = this.getExecutable();
    this.status = { available: false, version: null, path: executable, error: 'Noch nicht geprüft.' };
  }

  getStatus(): FfmpegStatus {
    return { ...this.status };
  }

  async check(): Promise<FfmpegStatus> {
    const executable = this.getExecutable();
    this.status = { available: false, version: null, path: executable, error: null };
    const result = await new Promise<{ code: number | null; output: string; error: Error | null }>((resolve) => {
      let output = '';
      let settled = false;
      const child = spawn(executable, ['-hide_banner', '-version'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const finish = (code: number | null, error: Error | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, output, error });
      };
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignorieren */ }
        finish(null, new Error('Zeitüberschreitung bei der FFmpeg-Prüfung.'));
      }, 6000);
      timer.unref?.();
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      // Die Versionszeile steht am Anfang; die lange Konfigurationsausgabe darf sie nicht verdrängen.
      child.stdout?.on('data', (chunk: string) => { output = (output + chunk).slice(0, 16_000); });
      child.stderr?.on('data', (chunk: string) => { output = (output + chunk).slice(0, 16_000); });
      child.on('error', (error) => finish(null, error));
      child.on('close', (code) => finish(code, null));
    });

    if (result.error) {
      const code = (result.error as NodeJS.ErrnoException).code;
      const error = code === 'ENOENT'
        ? 'FFmpeg wurde nicht gefunden. Bitte installieren oder FFmpeg-Pfad in den Einstellungen setzen.'
        : `FFmpeg konnte nicht gestartet werden: ${result.error.message}`;
      this.status = { available: false, version: null, path: executable, error };
      this.logger?.warn('ffmpeg', error);
      return this.getStatus();
    }
    if (result.code !== 0) {
      const error = `FFmpeg-Prüfung fehlgeschlagen (Exit-Code ${result.code}).`;
      this.status = { available: false, version: null, path: executable, error };
      this.logger?.warn('ffmpeg', `${error} ${sanitizeFfmpegText(result.output)}`);
      return this.getStatus();
    }
    const firstLine = result.output.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? '';
    const versionMatch = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    this.status = {
      available: true,
      version: versionMatch?.[1] ?? (firstLine || 'unbekannt'),
      path: executable,
      error: null,
    };
    return this.getStatus();
  }

  start(stream: ResolvedStream, options: FfmpegStartOptions = {}): FfmpegProcess {
    const executable = this.getExecutable();
    const args = buildFfmpegArgs(stream, options);
    const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    return new FfmpegProcess(child, executable);
  }
}
