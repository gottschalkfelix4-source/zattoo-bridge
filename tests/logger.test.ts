import { describe, expect, it } from 'vitest';
import { Logger, redactSensitive } from '../src/util/logger.js';

describe('redactSensitive', () => {
  it('entfernt URLs, Tokens und Passwörter aus Texten', () => {
    const cleaned = redactSensitive('GET https://example.de/stream?token=abc123 password=hunter2 auth=Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature1234567890');
    expect(cleaned).not.toContain('example.de');
    expect(cleaned).not.toContain('hunter2');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(cleaned).toContain('[URL]');
    expect(cleaned).toContain('[REDACTED]');
  });
});

describe('Logger-Level', () => {
  it('speichert Debug-Einträge bei Level info weder im Puffer noch in der Konsole', () => {
    const logger = new Logger(10, 'info');
    logger.debug('test', 'Debug darf nicht auftauchen');
    logger.info('test', 'Info bleibt');
    expect(logger.recent(10).map((entry) => entry.message)).toEqual(['Info bleibt']);
  });

  it('beachtet den Level auch für warn/error', () => {
    const logger = new Logger(10, 'error');
    logger.warn('test', 'Warn wird gefiltert');
    logger.error('test', 'Error bleibt');
    expect(logger.recent(10).map((entry) => entry.message)).toEqual(['Error bleibt']);
  });
});
