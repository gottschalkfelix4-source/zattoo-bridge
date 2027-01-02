import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { gunzipSync } from 'node:zlib';
import { XMLValidator } from 'fast-xml-parser';
import { createApplication, type ApplicationInstance } from '../src/app.js';
import { Logger } from '../src/util/logger.js';

interface StatusResponse {
  connection: { state: string };
  channels: { enabled: number; eligible: number; lastFetchedAt: string | null; hdEnabled: number; sdFallbackEnabled: number; drm: number; drmPassthrough: number; notSubscribed: number };
  epg: { programCount: number; channelCount: number; refreshing: boolean; lastError: string | null };
  tuners: { total: number; active: number; available: number; overcommitted: boolean; items: Array<{ tuner: number; stage: string; channelName: string; id: number }> };
  settings: { tunerCount: number; friendlyName: string; deviceId: string; qualityPreference: string };
  app: { demo: boolean; version: string };
}

let dataDir: string;
let instance: ApplicationInstance;
let server: Server;
let base: string;
let port: number;

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs = 20_000, intervalMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`waitFor timeout${lastError instanceof Error ? `: ${lastError.message}` : ''}`);
}

async function getStatus(): Promise<StatusResponse> {
  const response = await fetch(`${base}/api/status`);
  expect(response.status).toBe(200);
  return (await response.json()) as StatusResponse;
}

async function getJson<T = unknown>(pathname: string): Promise<T> {
  const response = await fetch(`${base}${pathname}`);
  expect(response.status, `GET ${pathname}`).toBe(200);
  return (await response.json()) as T;
}

async function patchJson<T = unknown>(pathname: string, body: unknown): Promise<{ status: number; data: T }> {
  const response = await fetch(`${base}${pathname}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json()) as T };
}

async function waitForIdleTuners(): Promise<void> {
  await waitFor(async () => {
    const status = await getStatus();
    return status.tuners.active === 0 ? true : null;
  }, 10_000, 100);
}

async function openStream(pathname: string): Promise<{ controller: AbortController; response: Response; first: Uint8Array }> {
  const controller = new AbortController();
  const response = await fetch(`${base}${pathname}`, { signal: controller.signal });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('video/mp2t');
  const reader = response.body!.getReader();
  const chunk = await reader.read();
  expect(chunk.done).toBe(false);
  return { controller, response, first: chunk.value! };
}

async function stopStream(stream: { controller: AbortController }): Promise<void> {
  stream.controller.abort();
  await sleep(150);
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-e2e-'));
  instance = await createApplication({
    dataDir,
    source: 'demo',
    env: {},
    logger: new Logger(40, 'error'),
    publicDir: path.resolve('public'),
  });
  server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  await instance.runtime.start();
  await waitFor(async () => {
    const status = await getStatus();
    return status.connection.state === 'connected' && status.channels.lastFetchedAt && status.epg.programCount > 0 && !status.epg.refreshing ? status : null;
  }, 25_000);
});

afterAll(async () => {
  if (instance) await instance.runtime.stop();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe('Demo-Betrieb: HDHomeRun, XMLTV und Tuner', () => {
  it('liefert eine vollständige Demo-Senderliste mit HD und durchgereichten DRM-Sendern', async () => {
    const status = await getStatus();
    expect(status.app.demo).toBe(true);
    expect(status.connection.state).toBe('connected');
    expect(status.channels).toMatchObject({ enabled: 9, eligible: 9, hdEnabled: 9, sdFallbackEnabled: 0, drm: 0, drmPassthrough: 3, notSubscribed: 1 });
    expect(status.epg.programCount).toBeGreaterThan(1000);
    expect(status.epg.channelCount).toBe(9);

    const channels = await getJson<{ items: Array<{ id: string; name: string; enabled: boolean; eligible: boolean; status: string; quality: string | null; sdFallback: boolean; drmProtected: boolean; streamType?: string | null; number: number | null }>; stats: { enabled: number } }>('/api/channels');
    expect(channels.items).toHaveLength(10);
    expect(channels.items.find((channel) => channel.id === 'demo-rtl')).toMatchObject({ name: 'RTL HD', enabled: true, eligible: true, quality: 'hd', sdFallback: false, drmProtected: true });
    expect(channels.items.find((channel) => channel.id === 'demo-pro7')).toMatchObject({ enabled: true, eligible: true, status: 'ready', quality: 'hd', drmProtected: true, streamType: 'hls7', number: 8 });
    expect(channels.items.find((channel) => channel.id === 'demo-sport')).toMatchObject({ enabled: false, eligible: false, status: 'not_subscribed' });
  });

  it('emuliert discover.json, lineup.json, lineup.xml, lineup_status.json und device.xml', async () => {
    const discover = await getJson<Record<string, unknown>>('/discover.json');
    expect(discover).toMatchObject({ FriendlyName: 'HDHomeRun Bridge', Manufacturer: 'Silicondust', ModelNumber: 'HDHR5-2US', TunerCount: 2 });
    expect(String(discover.DeviceID)).toMatch(/^[0-9A-F]{8}$/);
    expect(String(discover.DeviceAuth)).toMatch(/^[0-9A-F]{32}$/);
    expect(String(discover.BaseURL)).toMatch(new RegExp(`^https?://.+:${port}/$`));
    expect(String(discover.LineupURL)).toMatch(new RegExp(`:${port}/lineup\\.json$`));

    const lineup = await getJson<Array<{ GuideNumber: string; GuideName: string; URL: string; HD: number }>>('/lineup.json');
    expect(lineup).toHaveLength(9);
    expect(lineup[0]).toMatchObject({ GuideNumber: '1', GuideName: 'Das Erste HD', HD: 1 });
    expect(lineup.find((entry) => entry.GuideName === 'RTL HD')).toMatchObject({ HD: 1 });
    expect(lineup.map((entry) => entry.GuideName)).toContain('ProSieben HD');
    expect(lineup.map((entry) => entry.GuideName)).not.toContain('Demo Sport HD');
    expect(lineup[0]!.URL).toMatch(new RegExp(`:${port}/auto/v1$`));
    expect(new Set(lineup.map((entry) => entry.GuideNumber)).size).toBe(9);

    const lineupStatus = await getJson<Record<string, unknown>>('/lineup_status.json');
    expect(lineupStatus).toMatchObject({ ScanInProgress: 0, ScanPossible: 1, Source: 'Cable' });

    const lineupXml = await (await fetch(`${base}/lineup.xml`)).text();
    expect(XMLValidator.validate(lineupXml)).toBe(true);
    expect(lineupXml).toContain('<GuideNumber>1</GuideNumber>');
    expect(lineupXml).toContain('<GuideName>Das Erste HD</GuideName>');
    expect(lineupXml).toContain('/auto/v1');

    const deviceXml = await (await fetch(`${base}/device.xml`)).text();
    expect(XMLValidator.validate(deviceXml)).toBe(true);
    expect(deviceXml).toContain('<friendlyName>HDHomeRun Bridge</friendlyName>');
    expect(deviceXml.toLowerCase()).toContain(`uuid:${String(discover.DeviceID).toLowerCase()}`);

    const tunerStatus = await getJson<Record<string, unknown>>('/tuner0/status');
    expect(tunerStatus).toMatchObject({ Resource: 'tuner0', Streaming: 'inactive', VctName: '' });
  });

  it('liefert XMLTV (plain und gzip), M3U und die Weboberfläche', async () => {
    const epgResponse = await fetch(`${base}/epg.xml`);
    expect(epgResponse.status).toBe(200);
    expect(epgResponse.headers.get('content-type')).toContain('application/xml');
    const xml = await epgResponse.text();
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('<channel id="demo-ard">');
    expect(xml).toContain('<display-name lang="de">Das Erste HD</display-name>');
    expect(xml).toContain('channel="demo-ard"');
    expect(xml).toContain('channel="demo-rtl"');
    expect(xml).toContain('channel="demo-pro7"');
    expect(xml).not.toContain('demo-sport');
    expect((xml.match(/<programme /g) ?? []).length).toBeGreaterThan(1000);

    const gzipResponse = await fetch(`${base}/epg.xml.gz`);
    expect(gzipResponse.status).toBe(200);
    expect(gzipResponse.headers.get('content-type')).toBe('application/gzip');
    expect(gzipResponse.headers.get('content-encoding')).toBeNull();
    const unpacked = gunzipSync(Buffer.from(await gzipResponse.arrayBuffer())).toString('utf8');
    expect(unpacked).toBe(xml);

    for (const alias of ['/xmltv.xml', '/guide.xml']) {
      const aliasResponse = await fetch(`${base}${alias}`);
      expect(aliasResponse.status).toBe(200);
      expect(await aliasResponse.text()).toContain('<tv generator-info-name="Zattoo HDHomeRun Bridge"');
    }

    const m3u = await (await fetch(`${base}/playlist.m3u`)).text();
    expect(m3u.startsWith('#EXTM3U\n')).toBe(true);
    expect((m3u.match(/#EXTINF/g) ?? []).length).toBe(9);
    expect(m3u).toContain('tvg-id="demo-ard" tvg-name="Das Erste HD" tvg-chno="1"');
    expect(m3u).toMatch(/\/auto\/v1\n/);
    expect(m3u).toContain('tvg-id="demo-pro7"');
    expect(m3u).not.toContain('demo-sport');

    const html = await fetch(`${base}/`);
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(await html.text()).toContain('Zattoo Bridge');
    for (const asset of ['/app.js', '/styles.css', '/favicon.svg']) {
      const response = await fetch(`${base}${asset}`);
      expect(response.status, asset).toBe(200);
    }
  });

  it('aktualisiert Lineup und XMLTV sofort beim Aktivieren und Deaktivieren von Sendern', async () => {
    const disable = await patchJson<{ channel: { enabled: boolean }; stats: { enabled: number } }>('/api/channels/demo-zdf', { enabled: false });
    expect(disable.status).toBe(200);
    expect(disable.data.channel.enabled).toBe(false);
    expect(disable.data.stats.enabled).toBe(8);
    let lineup = await getJson<Array<{ GuideName: string }>>('/lineup.json');
    expect(lineup.map((entry) => entry.GuideName)).not.toContain('ZDF HD');
    let xml = await (await fetch(`${base}/epg.xml`)).text();
    expect(xml).not.toContain('<channel id="demo-zdf">');
    expect(xml).not.toContain('channel="demo-zdf"');

    const forbidden = await patchJson<{ error: { code: string } }>('/api/channels/demo-sport', { enabled: true });
    expect(forbidden.status).toBe(409);
    expect(forbidden.data.error.code).toBe('CHANNEL_NOT_AVAILABLE');

    const bulkOff = await fetch(`${base}/api/channels/bulk`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    expect(bulkOff.status).toBe(200);
    expect((await getJson<StatusResponse>('/api/status')).channels.enabled).toBe(0);
    expect(await getJson<unknown[]>('/lineup.json')).toEqual([]);
    xml = await (await fetch(`${base}/epg.xml`)).text();
    expect(xml).not.toContain('<programme ');

    const bulkOn = await fetch(`${base}/api/channels/bulk`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    expect(bulkOn.status).toBe(200);
    lineup = await getJson<Array<{ GuideName: string }>>('/lineup.json');
    expect(lineup).toHaveLength(9);
    expect(lineup.map((entry) => entry.GuideName)).toContain('ZDF HD');
    expect(lineup.map((entry) => entry.GuideName)).toContain('ProSieben HD');
    xml = await (await fetch(`${base}/epg.xml`)).text();
    expect(xml).toContain('<programme ');
  });

  it('setzt die Tuner-Anzahl durch: ein Tuner erlaubt genau einen Stream, zwei Tuner genau zwei', async () => {
    const invalid = await patchJson<{ error: { code: string } }>('/api/settings', { tunerCount: 99 });
    expect(invalid.status).toBe(400);
    expect(invalid.data.error.code).toBe('VALIDATION_ERROR');
    const unknownField = await patchJson<{ error: { code: string } }>('/api/settings', { deviceId: '00000000' });
    expect(unknownField.status).toBe(400);

    const oneTuner = await patchJson<{ settings: { tunerCount: number }; tuners: { total: number } }>('/api/settings', { tunerCount: 1 });
    expect(oneTuner.status).toBe(200);
    expect(oneTuner.data.settings.tunerCount).toBe(1);
    expect(oneTuner.data.tuners.total).toBe(1);
    expect((await getJson<Record<string, unknown>>('/discover.json')).TunerCount).toBe(1);

    const first = await openStream('/auto/v1');
    expect(first.first[0]).toBe(0x47);
    const activeStatus = await waitFor(async () => {
      const status = await getStatus();
      return status.tuners.active === 1 && status.tuners.items[0]?.stage === 'streaming' ? status : null;
    }, 10_000, 100);
    expect(activeStatus.tuners.items[0]).toMatchObject({ tuner: 0, channelName: 'Das Erste HD' });
    expect(activeStatus.tuners.available).toBe(0);

    const rejected = await fetch(`${base}/auto/v2`);
    expect(rejected.status).toBe(503);
    expect(await rejected.text()).toContain('Alle Tuner sind belegt');
    const tunerStatus = await getJson<Record<string, unknown>>('/tuner0/status');
    expect(tunerStatus).toMatchObject({ Resource: 'tuner0', Streaming: 'active', VctName: 'Das Erste HD' });

    await stopStream(first);
    await waitForIdleTuners();
    const second = await openStream('/auto/v2');
    expect(second.first[0]).toBe(0x47);
    expect(second.response.headers.get('content-type')).toBe('video/mp2t');
    await stopStream(second);
    await waitForIdleTuners();

    const twoTuners = await patchJson<{ settings: { tunerCount: number }; tuners: { total: number } }>('/api/settings', { tunerCount: 2 });
    expect(twoTuners.status).toBe(200);
    expect(twoTuners.data.settings.tunerCount).toBe(2);
    expect((await getJson<Record<string, unknown>>('/discover.json')).TunerCount).toBe(2);

    const [a, b] = await Promise.all([openStream('/auto/v1'), openStream('/auto/v2')]);
    expect(a.first[0]).toBe(0x47);
    expect(b.first[0]).toBe(0x47);
    expect(a.first.length).toBeGreaterThan(0);
    expect(b.first.length).toBeGreaterThan(0);
    const full = await fetch(`${base}/auto/v3`);
    expect(full.status).toBe(503);
    await full.text();
    await Promise.all([stopStream(a), stopStream(b)]);
    await waitForIdleTuners();
  });

  it('beendet Streams über die Verwaltungs-API und aktualisiert den Tuner-Status', async () => {
    const stream = await openStream('/auto/v1');
    expect(stream.first[0]).toBe(0x47);
    const active = await waitFor(async () => {
      const status = await getStatus();
      return status.tuners.active === 1 ? status : null;
    }, 10_000, 100);
    const tunerId = active.tuners.items[0]!.id;
    const stop = await fetch(`${base}/api/tuners/${tunerId}`, { method: 'DELETE' });
    expect(stop.status).toBe(200);
    expect(await stop.json()).toEqual({ ok: true, stopped: true });
    // Der Client liest absichtlich nicht weiter. Der Tuner muss trotzdem sofort frei werden.
    await waitForIdleTuners();
    stream.controller.abort();
    const again = await fetch(`${base}/api/tuners/${tunerId}`, { method: 'DELETE' });
    expect(await again.json()).toEqual({ ok: true, stopped: false });
  });
});
