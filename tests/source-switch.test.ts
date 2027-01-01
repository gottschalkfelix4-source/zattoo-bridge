import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { createApplication, type ApplicationInstance } from '../src/app.js';
import { Logger } from '../src/util/logger.js';

// Bewusst nur Quellen ohne echte Anmeldung: Zattoo/MagentaTV ohne gespeicherte
// Zugangsdaten (keine Netzwerkverbindung) und der lokale Demo-Modus.
interface StatusResponse {
  app: { source: string; demo: boolean };
  connection: { state: string };
  channels: { enabled: number; lastFetchedAt: string | null };
  epg: { programCount: number };
  settings: { source: string };
}

let dataDir: string;
let instance: ApplicationInstance;
let server: Server;
let base: string;

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(100);
  }
  throw new Error(`waitFor timeout${lastError ? `: ${(lastError as Error).message}` : ''}`);
}

async function getStatus(): Promise<StatusResponse> {
  const response = await fetch(`${base}/api/status`);
  expect(response.status).toBe(200);
  return (await response.json()) as StatusResponse;
}

async function postJson(pathname: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

async function patchJson(pathname: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch(`${base}${pathname}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-switch-'));
  instance = await createApplication({
    dataDir,
    source: 'zattoo',
    env: {},
    logger: new Logger(40, 'error'),
    publicDir: path.resolve('public'),
  });
  server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await instance.runtime.start();
  await waitFor(async () => {
    const status = await getStatus();
    return status.app.source === 'zattoo' && status.connection.state === 'unconfigured' ? status : null;
  });
});

afterAll(async () => {
  if (instance) await instance.runtime.stop();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe('Quellenwechsel ohne Neustart', () => {
  it('wechselt von Zattoo (unangemeldet) in den Demo-Modus und lädt Demo-Sender', async () => {
    const result = await postJson('/api/source', { source: 'demo' });
    expect(result.status).toBe(200);
    expect(result.data.source).toBe('demo');
    const status = await waitFor(async () => {
      const current = await getStatus();
      return current.app.source === 'demo' && current.connection.state === 'connected' && current.channels.lastFetchedAt && current.epg.programCount > 0 ? current : null;
    });
    expect(status.app.demo).toBe(true);
    expect(status.channels.enabled).toBeGreaterThan(0);
    expect(status.settings.source).toBe('demo');
    const raw = JSON.parse(await readFile(path.join(dataDir, 'config.json'), 'utf8')) as { source: string };
    expect(raw.source).toBe('demo');
  });

  it('wechselt zurück zu Zattoo und bleibt unangemeldet, ohne Netzwerkanmeldung', async () => {
    const result = await postJson('/api/source', { source: 'zattoo' });
    expect(result.status).toBe(200);
    const status = await getStatus();
    expect(status.app.source).toBe('zattoo');
    expect(status.connection.state).toBe('unconfigured');
    expect(status.channels.enabled).toBe(0);
    expect(status.settings.source).toBe('zattoo');
  });

  it('wechselt zu MagentaTV (ohne gespeicherte Sitzung) und zurück', async () => {
    const result = await postJson('/api/source', { source: 'magenta' });
    expect(result.status).toBe(200);
    const status = await getStatus();
    expect(status.app.source).toBe('magenta');
    expect(status.connection.state).toBe('unconfigured');
    // Geräte-Login-Endpunkte sind bei MagentaTV registriert (ohne Netzwerkaufruf).
    const deviceStatus = await fetch(`${base}/api/connection/device/status`);
    expect(deviceStatus.status).toBe(200);
    const back = await postJson('/api/source', { source: 'demo' });
    expect(back.status).toBe(200);
    await waitFor(async () => {
      const current = await getStatus();
      return current.app.source === 'demo' && current.connection.state === 'connected' ? current : null;
    });
  });

  it('lehnt ungültige Quellen ab und ignoriert einen Wechsel auf die aktive Quelle', async () => {
    const invalid = await postJson('/api/source', { source: 'sky' });
    expect(invalid.status).toBe(400);
    const same = await postJson('/api/source', { source: 'demo' });
    expect(same.status).toBe(200);
    expect(same.data.source).toBe('demo');
  });

  it('wechselt die Quelle auch über PATCH /api/settings', async () => {
    const result = await patchJson('/api/settings', { source: 'zattoo' });
    expect(result.status).toBe(200);
    expect((result.data.settings as { source: string }).source).toBe('zattoo');
    const status = await getStatus();
    expect(status.app.source).toBe('zattoo');
  });

  it('meldet /readyz 503, solange die Quelle nicht verbunden ist', async () => {
    const response = await fetch(`${base}/readyz`);
    expect(response.status).toBe(503);
    const body = (await response.json()) as { ok: boolean; connection: string };
    expect(body.ok).toBe(false);
    expect(body.connection).toBe('unconfigured');
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
  });
});
