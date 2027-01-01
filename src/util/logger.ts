import type { LogEntry, LogLevel } from '../domain/types.js';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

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

  private write(level: LogLevel, scope: string, message: string): void {
    // Der Level-Filter gilt auch für den Ringpuffer: `debug` landet bei
    // `TVPROXY_LOG_LEVEL=info` weder in der Konsole noch in `/api/logs`.
    if (LEVEL_ORDER[level] < this.threshold) return;
    const clean = redactSensitive(message);
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${clean}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
    this.entries.push({ time: new Date().toISOString(), level, scope, message: clean });
    if (this.entries.length > this.capacity) this.entries.splice(0, this.entries.length - this.capacity);
  }

  recent(limit = 100): LogEntry[] {
    return this.entries.slice(-Math.max(1, Math.min(limit, this.capacity))).reverse();
  }
}

export const logger = new Logger();
