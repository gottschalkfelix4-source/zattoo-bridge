import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { LogEntry, LogLevel } from '../domain/types.js';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_LOG_FILE_BYTES = 2 * 1024 * 1024;

/** Entfernt URLs, Cookies und typische Token aus beliebigem Text, bevor er gespeichert/geloggt wird. */
export function redactSensitive(input: string): string {
  return input
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[URL]')
    .replace(/((?:cookie|authorization|password|passwd|token|session_token|client_app_token|signature|sig|license_url)\s*[:=]\s*)[^\s;&,]+/gi, '$1[REDACTED]')
    .replace(/[A-Za-z0-9-_]{16,}\.[A-Za-z0-9-_]{8,}\.[A-Za-z0-9-_]{8,}/g, '[TOKEN]');
}

export class Logger {
  private readonly entries: LogEntry[] = [];
  private readonly threshold: number;
  private filePath: string | null = null;
  private fileSize = 0;
  private readonly counts: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };

  constructor(
    private readonly capacity = 250,
    level: LogLevel = (process.env.TVPROXY_LOG_LEVEL as LogLevel | undefined) ?? 'info',
  ) {
    this.threshold = LEVEL_ORDER[level] ?? LEVEL_ORDER.info;
  }

  debug(scope: string, message: string): void { this.write('debug', scope, message); }
  info(scope: string, message: string): void { this.write('info', scope, message); }
  warn(scope: string, message: string): void { this.write('warn', scope, message); }
  error(scope: string, message: string): void { this.write('error', scope, message); }

  /** Aktiviert eine rotierende Logdatei (max. 2 MB, eine `.1`-Sicherung). */
  attachFile(filePath: string): void {
    if (this.filePath) return;
    try {
      mkdirSync(path.dirname(filePath), { recursive: true });
      this.fileSize = existsSync(filePath) ? statSync(filePath).size : 0;
    } catch {
      this.fileSize = 0;
    }
    this.filePath = filePath;
  }

  get logFilePath(): string | null {
    return this.filePath;
  }

  private write(level: LogLevel, scope: string, message: string): void {
    // Der Level-Filter gilt auch für den Ringpuffer: `debug` landet bei
    // `TVPROXY_LOG_LEVEL=info` weder in der Konsole noch in `/api/logs`.
    if (LEVEL_ORDER[level] < this.threshold) return;
    this.counts[level] += 1;
    const clean = redactSensitive(message);
    const time = new Date().toISOString();
    const line = `${time} ${level.toUpperCase().padEnd(5)} [${scope}] ${clean}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
    this.entries.push({ time, level, scope, message: clean });
    if (this.entries.length > this.capacity) this.entries.splice(0, this.entries.length - this.capacity);
    this.appendToFile(`${line}\n`);
  }

  private appendToFile(line: string): void {
    if (!this.filePath) return;
    try {
      if (this.fileSize + Buffer.byteLength(line, 'utf8') > MAX_LOG_FILE_BYTES) {
        const backup = `${this.filePath}.1`;
        rmSync(backup, { force: true });
        renameSync(this.filePath, backup);
        this.fileSize = 0;
      }
      appendFileSync(this.filePath, line, 'utf8');
      this.fileSize += Buffer.byteLength(line, 'utf8');
    } catch {
      // Datei-Logging darf die Anwendung nie zum Absturz bringen.
    }
  }

  recent(limit = 100): LogEntry[] {
    return this.entries.slice(-Math.max(1, Math.min(limit, this.capacity))).reverse();
  }

  /** Anzahl geloggter Meldungen je Level seit Prozessstart (abzüglich gefilterter Level). */
  getCounts(): Record<LogLevel, number> {
    return { ...this.counts };
  }

  /** Gesamter sichtbarer Puffer als Text (Fallback, wenn keine Logdatei aktiv ist). */
  text(): string {
    return this.entries.map((entry) => `${entry.time} ${entry.level.toUpperCase().padEnd(5)} [${entry.scope}] ${entry.message}`).join('\n') + (this.entries.length > 0 ? '\n' : '');
  }
}

export const logger = new Logger();
