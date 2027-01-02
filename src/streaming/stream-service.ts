import type { Request, Response } from 'express';
import type { Channel, ResolvedStream } from '../domain/types.js';
import type { VodItem } from '../domain/vod-types.js';
import type { ConfigStore } from '../config.js';
import { AppError } from '../errors.js';
import type { SourceAdapter } from '../sources/types.js';
import type { Logger } from '../util/logger.js';
import type { DashManifestProxy } from './dash-manifest.js';
import type { FfmpegProcess, FfmpegRunner } from './ffmpeg.js';
import type { TunerLease, TunerManager } from './tuners.js';

/** Nach so vielen schnell aufeinanderfolgenden Fehlschlägen wird der Stream beendet, damit der Client sauber neu verbindet. */
const MAX_FAST_FAILURES = 5;
/** Lief ein Versuch mindestens so lange, gilt ein danach folgender Abbruch nicht mehr als schneller Fehlschlag. */
const STABLE_PLAY_MS = 30_000;
const MAX_RESTART_DELAY_MS = 30_000;

function clientAddress(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || 'unbekannt';
  return raw.replace(/^::ffff:/, '');
}

function sendPlainError(res: Response, status: number, message: string): void {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  res.status(status).type('text/plain; charset=utf-8').send(`${message}\n`);
}

interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  error: Error | null;
}

/**
 * Ein HTTP-Aufruf = ein Tuner = ein FFmpeg-Prozess = ein MPEG-TS-Stream.
 * Die Quell-URL wird erst hier, unmittelbar vor dem Start, aufgelöst.
 *
 * Bricht FFmpeg ab oder liefert es trotz laufendem Prozess keine Daten mehr
 * (Watchdog), wird der Stream neu aufgelöst und mit fortlaufendem Zeitstempel
 * neu gestartet, solange der Client verbunden ist.
 */
export class StreamService {
  constructor(
    private readonly tuners: TunerManager,
    private adapter: SourceAdapter,
    private readonly ffmpeg: FfmpegRunner,
    private readonly configStore: ConfigStore,
    private readonly logger: Logger,
    private readonly dashProxy?: DashManifestProxy,
  ) {}

  /** Quellenwechsel ohne Neustart: laufende Streams gehören zur alten Quelle und werden vorher gestoppt. */
  setAdapter(adapter: SourceAdapter): void {
    this.adapter = adapter;
  }

  /**
   * Leitet Live-DASH-Streams über den lokalen Proxy: Der liefert ein statisches,
   * verankertes Manifest und wartet auf noch nicht verfügbare Segmente.
   * FFmpeg liest sequenziell ohne `-re` oder zusätzliche Byte-Bremse.
   * Schlägt die Registrierung fehl, wird auf die Original-URL (+ `-re`) zurückgefallen.
   */
  private async prepareStream(stream: ResolvedStream): Promise<ResolvedStream> {
    if (!this.dashProxy?.active) return stream;
    if (stream.streamType !== 'dash' && stream.streamType !== 'dash_widevine') return stream;
    if (!/^https?:\/\//i.test(stream.url)) return stream;
    try {
      const registration = await this.dashProxy.register(stream.url, stream.headers, stream.audioStreamIndex ?? 0);
      if (!registration.proxied) return stream;
      return {
        ...stream,
        url: registration.url,
        // FFmpeg spricht nur mit dem lokalen Proxy; Provider-Header setzt der Proxy selbst.
        headers: {},
        pacedExternally: true,
        audioCodec: registration.audioCodec,
      };
    } catch (error) {
      this.logger.warn('stream', `Live-DASH-Proxy nicht verfügbar, nutze Original-URL: ${(error as Error).message}`);
      return stream;
    }
  }

  /**
   * Kurzer Stream-Selbsttest für die Oberfläche: löst den Stream auf, startet
   * FFmpeg, wartet auf den ersten MPEG-TS-Block und beendet den Prozess wieder.
   * Belegt dabei für die Dauer des Tests einen Tuner.
   */
  async probe(channel: Channel): Promise<{ ok: boolean; streamType?: string; bytes?: number; elapsedMs: number; error?: string }> {
    const startedAt = Date.now();
    if (!channel.eligible || !channel.enabled) {
      return { ok: false, error: 'Dieser Sender ist nicht aktiviert.', elapsedMs: 0 };
    }
    if (!channel.streamType || !channel.quality) {
      return { ok: false, error: 'Für diesen Sender ist kein Stream-Typ verfügbar.', elapsedMs: 0 };
    }
    if (!this.ffmpeg.getStatus().available) {
      return { ok: false, error: 'FFmpeg ist nicht verfügbar.', elapsedMs: 0 };
    }
    const lease = this.tuners.acquire({
      channelId: channel.id,
      channelName: channel.name,
      channelNumber: channel.number,
      quality: channel.quality,
      streamType: channel.streamType,
      client: 'Selbsttest',
    });
    if (!lease) return { ok: false, error: 'Alle Tuner sind belegt.', elapsedMs: 0 };

    const controller = new AbortController();
    let process: FfmpegProcess | null = null;
    let finalized = false;
    let proxiedUrl: string | undefined;
    const finalize = (): void => {
      if (finalized) return;
      finalized = true;
      lease.release();
    };
    const terminate = (): void => {
      if (!process) return;
      process.kill();
      process.child.stdout?.destroy();
      process.child.stderr?.destroy();
    };
    lease.setStop(() => {
      if (!controller.signal.aborted) controller.abort();
      terminate();
      finalize();
    });

    try {
      lease.setStage('resolving');
      const resolvedRaw = await this.adapter.resolveLiveStream(
        { channelId: channel.id, quality: channel.quality, streamType: channel.streamType },
        controller.signal,
      );
      const resolved = await this.prepareStream(resolvedRaw);
      if (resolved.pacedExternally) proxiedUrl = resolved.url;
      lease.setStreamType(resolved.streamType);
      lease.setStage('starting');
      process = this.ffmpeg.start(resolved);
      const timeoutMs = Math.min(this.configStore.get().streamStartTimeoutSec * 1000, 12_000);
      const chunk = await process.waitForFirstOutput(timeoutMs, controller.signal);
      lease.addBytes(chunk.length);
      return { ok: true, streamType: resolved.streamType, bytes: chunk.length, elapsedMs: Date.now() - startedAt };
    } catch (error) {
      const message = error instanceof AppError ? error.message : 'Streamtest fehlgeschlagen.';
      return { ok: false, error: `${message}${process ? ` (${process.failureSummary()})` : ''}`, elapsedMs: Date.now() - startedAt };
    } finally {
      terminate();
      this.dashProxy?.unregister(proxiedUrl);
      finalize();
    }
  }

  async handle(req: Request, res: Response, channel: Channel): Promise<void> {
    const client = clientAddress(req);

    // Zuerst validieren, erst danach einen Tuner belegen – ungültige
    // Anfragen dürfen keine Tuner blockieren.
    if (!channel.eligible || !channel.enabled) {
      sendPlainError(res, 404, 'Dieser Sender ist nicht aktiviert.');
      return;
    }
    if (!channel.streamType || !channel.quality) {
      sendPlainError(res, 409, 'Für diesen Sender ist kein klarer Stream verfügbar.');
      return;
    }
    const ffmpegStatus = this.ffmpeg.getStatus();
    if (!ffmpegStatus.available) {
      sendPlainError(res, 503, 'FFmpeg ist nicht verfügbar. Bitte in den Einstellungen den FFmpeg-Pfad prüfen.');
      return;
    }

    const lease = this.tuners.acquire({
      channelId: channel.id,
      channelName: channel.name,
      channelNumber: channel.number,
      quality: channel.quality,
      streamType: channel.streamType,
      client,
    });
    if (!lease) {
      this.logger.warn('stream', `Kein freier Tuner für ${channel.name} (Anfrage von ${client}).`);
      sendPlainError(res, 503, 'Alle Tuner sind belegt.');
      return;
    }

    this.logger.info('stream', `Tuner ${lease.tuner + 1}: ${channel.name} wird für ${client} gestartet.`);
    const controller = new AbortController();
    let process: FfmpegProcess | null = null;
    let headersSent = false;
    let finalized = false;
    let bytes = 0;
    const startedAt = Date.now();

    const finalize = (): void => {
      if (finalized) return;
      finalized = true;
      lease.release();
    };

    const killProcess = (target: FfmpegProcess | null): void => {
      if (!target) return;
      target.kill();
      // Hängt der Client oder liest er nicht weiter, kann der FFmpeg-Prozess am
      // vollen stdout-Pipe blockieren. Das Schließen der Pipe sorgt dafür, dass
      // der Prozess wirklich beendet wird und der Tuner sofort frei bleibt.
      target.child.stdout?.destroy();
      target.child.stderr?.destroy();
    };
    const terminateProcess = (): void => killProcess(process);

    lease.setStop(() => {
      lease.setStage('stopping');
      if (!controller.signal.aborted) controller.abort();
      terminateProcess();
      finalize();
      if (!res.writableEnded && !res.destroyed) res.destroy();
    });

    res.on('close', () => {
      if (!res.writableEnded) {
        if (!controller.signal.aborted) controller.abort();
        terminateProcess();
        finalize();
      }
    });

    const waitDelay = (ms: number): Promise<void> => new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      controller.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });

    let consecutiveFailures = 0;
    let attempts = 0;
    let proxiedUrl: string | undefined;
    const releaseProxySession = (): void => {
      if (proxiedUrl) {
        this.dashProxy?.unregister(proxiedUrl);
        proxiedUrl = undefined;
      }
    };

    try {
      while (!controller.signal.aborted && !res.destroyed) {
        attempts += 1;
        releaseProxySession();
        const attemptStartedAt = Date.now();
        const isRestart = headersSent;
        let spawned: FfmpegProcess | null = null;
        let watchdog: NodeJS.Timeout | null = null;
        let attemptFailure: string | null = null;
        let watchdogTriggered = false;

        try {
          lease.setStage(isRestart ? 'starting' : 'resolving');
          const resolvedRaw = await this.adapter.resolveLiveStream(
            { channelId: channel.id, quality: channel.quality, streamType: channel.streamType },
            controller.signal,
          );
          if (controller.signal.aborted) throw new AppError('ABORTED', 'Der Stream wurde beendet.', 499);
          const resolved = await this.prepareStream(resolvedRaw);
          if (resolved.pacedExternally) proxiedUrl = resolved.url;
          lease.setStreamType(resolved.streamType);
          lease.setStage('starting');

          // Nach einem Neustart Zeitstempel fortsetzen und Diskontinuität
          // signalisieren, damit Spieler nicht zurückspringen und kurze
          // Abschnitte wiederholen.
          spawned = this.ffmpeg.start(resolved, isRestart
            ? { discontinuity: true, outputTsOffsetSec: (attemptStartedAt - startedAt) / 1000 }
            : {});
          process = spawned;

          const timeoutMs = this.configStore.get().streamStartTimeoutSec * 1000;
          const exitPromise = new Promise<ExitInfo>((resolve) => spawned!.once('exit', resolve));
          const firstChunk = await spawned.waitForFirstOutput(timeoutMs, controller.signal);
          if (controller.signal.aborted || res.destroyed) throw new AppError('ABORTED', 'Der Stream wurde beendet.', 499);

          if (!headersSent) {
            lease.setStage('streaming');
            headersSent = true;
            res.status(200);
            res.setHeader('Content-Type', 'video/mp2t');
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.flushHeaders();
            this.logger.info('stream', `Tuner ${lease.tuner + 1}: ${channel.name} sendet MPEG-TS (${resolved.streamType}).`);
          } else {
            this.logger.info('stream', `Tuner ${lease.tuner + 1}: ${channel.name} wurde neu gestartet (Versuch ${attempts}).`);
          }

          let lastDataAt = Date.now();
          bytes += firstChunk.length;
          lease.addBytes(firstChunk.length);
          res.write(firstChunk);
          spawned.child.stdout?.on('data', (chunk: Buffer) => {
            lastDataAt = Date.now();
            bytes += chunk.length;
            lease.addBytes(chunk.length);
          });
          // end: false – die Antwort darf erst nach der letzten Restart-Runde geschlossen werden.
          spawned.child.stdout?.pipe(res, { end: false });

          // Stall-Watchdog: FFmpeg kann trotz toter Quelle weiterlaufen und
          // keine Daten mehr liefern. Dann neu starten statt ewig zu hängen.
          const stallTimeoutMs = this.configStore.get().streamStallTimeoutSec * 1000;
          const current = spawned;
          const checkInterval = Math.min(2000, Math.max(500, Math.floor(stallTimeoutMs / 4)));
          watchdog = setInterval(() => {
            if (controller.signal.aborted || current.exited || watchdogTriggered) return;
            const stdout = current.child.stdout;
            // Client-Backpressure ist kein Upstream-Stall.
            if (res.writableNeedDrain || (stdout && typeof stdout.isPaused === 'function' && stdout.isPaused())) return;
            if (Date.now() - lastDataAt < stallTimeoutMs) return;
            watchdogTriggered = true;
            const seconds = Math.round((Date.now() - lastDataAt) / 1000);
            attemptFailure = `keine neuen Stream-Daten seit ${seconds}s (Watchdog)`;
            lease.setLastError(attemptFailure);
            this.logger.warn('stream', `Tuner ${lease.tuner + 1}: ${channel.name} hängt – ${attemptFailure}, starte FFmpeg neu.`);
            current.kill();
            current.child.stdout?.destroy();
            current.child.stderr?.destroy();
          }, checkInterval);
          watchdog.unref?.();

          const info = await exitPromise;
          if (watchdog) {
            clearInterval(watchdog);
            watchdog = null;
          }

          if (controller.signal.aborted || res.destroyed) {
            const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
            const megabytes = (bytes / 1024 / 1024).toFixed(1);
            this.logger.info('stream', `Tuner ${lease.tuner + 1}: ${channel.name} beendet (${elapsed}s, ${megabytes} MB).`);
            break;
          }

          const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
          const megabytes = (bytes / 1024 / 1024).toFixed(1);
          if (attemptFailure) {
            // Watchdog hat ausgelöst; Meldung wurde bereits geloggt.
            void info;
          } else if (info.code === 0) {
            // Bei Live-Streams bedeutet ein reguläres Ende (z. B. Ende des
            // statischen Manifestfensters), dass mit frischer Quelle neu
            // gestartet werden muss, solange der Client verbunden bleibt.
            attemptFailure = 'Quelle beendet (Ende des Manifestfensters)';
            this.logger.info('stream', `Tuner ${lease.tuner + 1}: ${channel.name} regulär beendet (${elapsed}s, ${megabytes} MB) – starte neu.`);
          } else {
            attemptFailure = spawned.failureSummary();
            this.logger.warn('stream', `Tuner ${lease.tuner + 1}: ${channel.name} unerwartet beendet (${elapsed}s, ${megabytes} MB, Exit ${info.code ?? 'unbekannt'}): ${attemptFailure}`);
          }
        } catch (error) {
          if (watchdog) {
            clearInterval(watchdog);
            watchdog = null;
          }
          killProcess(spawned);
          const aborted = controller.signal.aborted || (error instanceof AppError && error.code === 'ABORTED');
          if (aborted) {
            if (!headersSent) throw new AppError('ABORTED', 'Der Stream wurde beendet.', 499);
            break;
          }
          if (!headersSent) {
            // Fehler beim allerersten Start: klassischer Fehler-Response.
            throw error;
          }
          attemptFailure = error instanceof AppError ? error.message : (error instanceof Error ? error.message : 'Unbekannter Fehler');
          this.logger.warn('stream', `Tuner ${lease.tuner + 1}: Neustart von ${channel.name} fehlgeschlagen: ${attemptFailure}`);
        } finally {
          if (watchdog) clearInterval(watchdog);
        }

        if (controller.signal.aborted || res.destroyed) break;

        const playedMs = Date.now() - attemptStartedAt;
        if (playedMs >= STABLE_PLAY_MS) consecutiveFailures = 0;
        else consecutiveFailures += 1;

        const failureText = attemptFailure ?? 'Stream beendet';
        lease.setLastError(failureText);
        if (consecutiveFailures >= MAX_FAST_FAILURES) {
          this.logger.warn('stream', `Tuner ${lease.tuner + 1}: ${channel.name} wird nach ${consecutiveFailures} schnellen Fehlschlägen beendet (${failureText}).`);
          break;
        }
        lease.addRestart(failureText);
        // Der erste Neustart passiert sofort (minimiert die Lücke), danach Backoff.
        const delay = consecutiveFailures <= 1
          ? 250
          : Math.min(MAX_RESTART_DELAY_MS, 1000 * 2 ** Math.max(0, consecutiveFailures - 2));
        const delayLabel = delay < 1000 ? `${delay} ms` : `${Math.round(delay / 1000)}s`;
        this.logger.warn('stream', `Tuner ${lease.tuner + 1}: ${channel.name} startet in ${delayLabel} neu (${failureText}).`);
        await waitDelay(delay);
      }
      releaseProxySession();
      finalize();
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch (error) {
      const aborted = controller.signal.aborted || res.destroyed;
      terminateProcess();
      releaseProxySession();
      finalize();
      if (aborted) {
        if (!res.headersSent && !res.destroyed) {
          res.status(499).type('text/plain; charset=utf-8').send('Stream beendet.\n');
        } else if (res.headersSent && !res.writableEnded) {
          res.end();
        }
        return;
      }
      const appError = error instanceof AppError
        ? error
        : new AppError('STREAM_FAILED', 'Der Stream konnte nicht gestartet werden.', 502);
      this.logger.warn('stream', `Tuner ${lease.tuner + 1}: ${channel.name} konnte nicht gestartet werden [${appError.code}]: ${appError.message}${process ? ` – ${process.failureSummary()}` : ''}`);
      if (!headersSent && !res.headersSent) sendPlainError(res, appError.status || 502, appError.message);
      else if (!res.writableEnded) res.end();
    }
  }

  /** Ein VOD-Angebot wird wie ein Live-Stream über FFmpeg als MPEG-TS ausgegeben. */
  async handleVod(req: Request, res: Response, item: VodItem): Promise<void> {
    if (!this.adapter.resolveVodStream) {
      sendPlainError(res, 400, 'Die Mediathek ist nur mit der MagentaTV-Quelle verfügbar.');
      return;
    }
    if (!this.ffmpeg.getStatus().available) {
      sendPlainError(res, 503, 'FFmpeg ist nicht verfügbar. Bitte in den Einstellungen den FFmpeg-Pfad prüfen.');
      return;
    }
    const client = clientAddress(req);
    const lease = this.tuners.acquire({
      channelId: `vod:${item.id}`,
      channelName: item.title,
      channelNumber: null,
      quality: 'best',
      streamType: item.mediaType === 'episode' ? 'vod' : 'vod',
      client,
    });
    if (!lease) {
      sendPlainError(res, 503, 'Alle Tuner sind belegt.');
      return;
    }
    const controller = new AbortController();
    let process: FfmpegProcess | null = null;
    let finalized = false;
    const finalize = (): void => {
      if (finalized) return;
      finalized = true;
      lease.release();
    };
    const terminate = (): void => {
      if (!process) return;
      process.kill();
      process.child.stdout?.destroy();
      process.child.stderr?.destroy();
    };
    lease.setStop(() => {
      if (!controller.signal.aborted) controller.abort();
      terminate();
      finalize();
      if (!res.writableEnded && !res.destroyed) res.destroy();
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        if (!controller.signal.aborted) controller.abort();
        terminate();
        finalize();
      }
    });
    try {
      lease.setStage('resolving');
      const resolved = await this.adapter.resolveVodStream(item.id, controller.signal, item.playerUrl);
      if (controller.signal.aborted) throw new AppError('ABORTED', 'Der VOD-Stream wurde beendet.', 499);
      lease.setStreamType(resolved.streamType);
      lease.setStage('starting');
      process = this.ffmpeg.start(resolved);
      const exitPromise = new Promise<void>((resolve) => process!.once('exit', () => resolve()));
      const firstChunk = await process.waitForFirstOutput(
        this.configStore.get().streamStartTimeoutSec * 1000,
        controller.signal,
      );
      if (controller.signal.aborted || res.destroyed) throw new AppError('ABORTED', 'Der VOD-Stream wurde beendet.', 499);
      lease.setStage('streaming');
      res.status(200);
      res.setHeader('Content-Type', 'video/mp2t');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.flushHeaders();
      lease.addBytes(firstChunk.length);
      res.write(firstChunk);
      process.child.stdout?.on('data', (chunk: Buffer) => lease.addBytes(chunk.length));
      process.child.stdout?.pipe(res);
      await exitPromise;
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch (error) {
      const aborted = controller.signal.aborted || res.destroyed;
      terminate();
      finalize();
      if (aborted) {
        if (!res.headersSent && !res.destroyed) res.status(499).type('text/plain').send('Stream beendet.\n');
        else if (!res.writableEnded) res.end();
        return;
      }
      const appError = error instanceof AppError
        ? error
        : new AppError('VOD_STREAM_FAILED', 'Der VOD-Stream konnte nicht gestartet werden.', 502);
      this.logger.warn('stream', `VOD ${item.title} konnte nicht gestartet werden [${appError.code}]: ${appError.message}`);
      if (!res.headersSent) sendPlainError(res, appError.status || 502, appError.message);
      else if (!res.writableEnded) res.end();
    } finally {
      finalize();
    }
  }
}
