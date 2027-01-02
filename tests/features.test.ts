import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { createApplication, type ApplicationInstance } from '../src/app.js';
import { Logger } from '../src/util/logger.js';

const TOKEN = 'test-api-token';
const tempDirs: string[] = [];
let dataDir: string;
let instance: ApplicationInstance;
let server: Server;
let base: string;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch {
      // erneut versuchen
    }
    await sleep(100);
  }
  throw new Error('waitFor timeout');
}

async function request(pathname: string, init: RequestInit = {}, token: string | null = TOKEN): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set('X-API-Token', token);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${base}${pathname}`, { ...init, headers });
}

async function json<T = Record<string, unknown>>(pathname: string, init: RequestInit = {}): Promise<T> {
  const response = await request(pathname, init);
  expect(response.status, `${init.method ?? 'GET'} ${pathname}`).toBe(200);
  return (await response.json()) as T;
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-features-'));
  tempDirs.push(dataDir);
  const logger = new Logger(50, 'error');
  instance = await createApplication({
    dataDir,
    source: 'demo',
    env: { TVPROXY_API_TOKEN: TOKEN },
    logger,
    publicDir: path.resolve('public'),
  });
  server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await instance.runtime.start();
  await waitFor(async () => {
    const status = await json<{ connection: { state: string }; channels: { lastFetchedAt: string | null }; epg: { programCount: number } }>('/api/status');
    return status.connection.state === 'connected' && status.channels.lastFetchedAt && status.epg.programCount > 0 ? status : null;
  });
});

afterAll(async () => {
  if (instance) await instance.runtime.stop();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('API-Token und offene Endpunkte', () => {
  it('verlangt das Token für /api/*, lässt HDHomeRun/EPG/Metriken aber offen', async () => {
    const unauthorized = await request('/api/status', {}, null);
    expect(unauthorized.status).toBe(401);
    expect((await unauthorized.json() as { error: { code: string } }).error.code).toBe('UNAUTHORIZED');

    const wrong = await request('/api/status', {}, 'falsch');
    expect(wrong.status).toBe(401);

    const authorized = await request('/api/status', {}, TOKEN);
    expect(authorized.status).toBe(200);
    for (const openPath of ['/discover.json', '/lineup.json', '/epg.xml', '/playlist.m3u', '/healthz', '/readyz', '/metrics']) {
      const response = await request(openPath, {}, null);
      expect(response.status, openPath).toBe(200);
    }
  });

  it('sperrt nach zu vielen falschen Tokens mit 429', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-auth-'));
    tempDirs.push(dir);
    const isolated = await createApplication({
      dataDir: dir,
      source: 'demo',
      env: { TVPROXY_API_TOKEN: 'anderes-token' },
      logger: new Logger(10, 'error'),
    });
    const testServer = isolated.app.listen(0, '127.0.0.1');
    await once(testServer, 'listening');
    const testBase = `http://127.0.0.1:${(testServer.address() as AddressInfo).port}`;
    try {
      const statuses: number[] = [];
      for (let index = 0; index < 12; index += 1) {
        const response = await fetch(`${testBase}/api/status`, { headers: { 'X-API-Token': 'falsch' } });
        statuses.push(response.status);
      }
      expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
      expect(statuses.slice(10)).toContain(429);
    } finally {
      testServer.closeAllConnections();
      await new Promise<void>((resolve) => testServer.close(() => resolve()));
      await isolated.runtime.stop();
    }
  });
});

describe('Backup, Qualität pro Sender, Quelleninfo', () => {
  it('liefert Quelleninfos in /api/status', async () => {
    const status = await json<{ sources: Array<{ kind: string; selected: boolean; configured: boolean }> }>('/api/status');
    expect(status.sources).toHaveLength(3);
    const demo = status.sources.find((entry) => entry.kind === 'demo');
    expect(demo).toMatchObject({ selected: true, configured: true });
  });

  it('exportiert und importiert Einstellungen ohne Zugangsdaten', async () => {
    const exportResponse = await request('/api/backup');
    expect(exportResponse.status).toBe(200);
    const backup = (await exportResponse.json()) as { version: number; config: Record<string, unknown> };
    expect(backup.version).toBe(1);
    expect(backup.config.tunerCount).toBe(2);
    expect(JSON.stringify(backup)).not.toContain('password');
    expect(backup.config).not.toHaveProperty('credentials');

    const restored = await json<{ settings: { tunerCount: number; friendlyName: string } }>('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify({ config: { ...backup.config, tunerCount: 5, friendlyName: 'Restored Bridge' } }),
    });
    expect(restored.settings).toMatchObject({ tunerCount: 5, friendlyName: 'Restored Bridge' });
    // Zurücksetzen für nachfolgende Tests.
    await json('/api/backup/restore', { method: 'POST', body: JSON.stringify({ config: backup.config }) });

    const invalid = await request('/api/backup/restore', { method: 'POST', body: JSON.stringify({ config: { tunerCount: 999 } }) });
    expect(invalid.status).toBe(400);
  });

  it('setzt eine Qualitätspräferenz pro Sender und nimmt sie zurück', async () => {
    const updated = await json<{ channel: { id: string; quality: string; hd: boolean }; stats: { sdFallbackEnabled: number } }>('/api/channels/demo-rtl', {
      method: 'PATCH',
      body: JSON.stringify({ qualityPreference: 'sd' }),
    });
    expect(updated.channel).toMatchObject({ id: 'demo-rtl', quality: 'sd', hd: false });
    expect(updated.stats.sdFallbackEnabled).toBe(1);
    const status = await json<{ settings: { channelQuality: Record<string, string> } }>('/api/status');
    expect(status.settings.channelQuality).toEqual({ 'demo-rtl': 'sd' });

    const reset = await json<{ channel: { quality: string; hd: boolean } }>('/api/channels/demo-rtl', {
      method: 'PATCH',
      body: JSON.stringify({ qualityPreference: null }),
    });
    expect(reset.channel).toMatchObject({ quality: 'hd', hd: true });
  });
});

describe('Streamtest, Metriken, Protokoll-Download', () => {
  it('führt einen Streamtest aus und gibt den Tuner danach wieder frei', async () => {
    const result = await json<{ ok: boolean; streamType: string; bytes: number }>('/api/channels/demo-ard/test', { method: 'POST', body: '{}' });
    expect(result.ok).toBe(true);
    expect(result.streamType).toBe('demo');
    expect(result.bytes).toBeGreaterThan(0);
    const status = await json<{ tuners: { active: number; totalStreams: number } }>('/api/status');
    expect(status.tuners.active).toBe(0);
    expect(status.tuners.totalStreams).toBeGreaterThanOrEqual(1);
  });

  it('liefert aggregierte Statistikdaten unter /api/stats', async () => {
    const stats = await json<{
      app: { name: string; version: string; source: string; uptimeSeconds: number };
      streams: { total: number; totalBytes: number; byChannel: Array<{ id: string; streams: number }>; daily: Array<{ date: string }> };
      throughput: Array<{ t: number; kbps: number; active: number }>;
      channels: { enabled: number };
      epg: { programCount: number };
      tuners: { total: number };
      ffmpeg: { available: boolean };
      widevine: { configured: boolean };
      sources: unknown[];
      logs: { counts: Record<string, number> };
      system: { platform: string; arch: string; memoryRssMb: number; hostUptimeSeconds: number; cpuPercent: number };
      dashProxy: { active: boolean; entries: unknown[] };
    }>('/api/stats');
    expect(stats.app).toMatchObject({ source: 'demo', name: 'Zattoo HDHomeRun Bridge' });
    expect(stats.streams.total).toBeGreaterThanOrEqual(1);
    expect(stats.streams.byChannel.some((entry) => entry.id === 'demo-ard')).toBe(true);
    expect(stats.streams.daily.length).toBeGreaterThanOrEqual(1);
    expect(stats.throughput.length).toBeGreaterThanOrEqual(1);
    expect(stats.channels.enabled).toBe(9);
    expect(stats.epg.programCount).toBeGreaterThan(0);
    expect(stats.ffmpeg.available).toBe(true);
    expect(stats.widevine.configured).toBe(false);
    expect(stats.sources).toHaveLength(3);
    expect(stats.system.memoryRssMb).toBeGreaterThan(0);
    expect(stats.system.platform).toBeTypeOf('string');
    expect(stats.system.hostUptimeSeconds).toBeGreaterThan(0);
    expect(stats.system.cpuPercent).toBeTypeOf('number');
    expect(stats.dashProxy).toMatchObject({ active: false, entries: [] });
  });

  it('liefert Prometheus-Metriken', async () => {
    const response = await request('/metrics', {}, null);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('tvproxy_tuners_total 2');
    expect(text).toContain('tvproxy_streams_started_total');
    expect(text).toContain('tvproxy_stream_bytes_total');
    expect(text).toContain('tvproxy_epg_programs');
    expect(text).toContain('tvproxy_ffmpeg_available 1');
  });

  it('liefert das Protokoll als Download', async () => {
    instance.logger.error('test', 'Protokoll-Download-Test');
    const response = await request('/api/logs/download');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('tvproxy.log');
    expect(await response.text()).toContain('Protokoll-Download-Test');
  });
});
