import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CURRENT_CONFIG_VERSION, ConfigStore } from '../src/config.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-config-'));
  tempDirs.push(dir);
  return dir;
}

describe('ConfigStore: Quelle', () => {
  it('übernimmt den Startwert nur beim ersten Laden', async () => {
    const dir = await tempDir();
    const first = await ConfigStore.load(dir, 'magenta');
    expect(first.get().source).toBe('magenta');
    // Ein erneutes Laden mit anderem Startwert darf die gespeicherte Quelle nicht ändern.
    const second = await ConfigStore.load(dir, 'zattoo');
    expect(second.get().source).toBe('magenta');
  });

  it('standardmäßig Zattoo, wenn kein Startwert und keine Datei vorhanden sind', async () => {
    const dir = await tempDir();
    const store = await ConfigStore.load(dir);
    expect(store.get().source).toBe('zattoo');
  });

  it('persistiert einen Quellenwechsel über updateSettings', async () => {
    const dir = await tempDir();
    const store = await ConfigStore.load(dir);
    await store.updateSettings({ source: 'demo' });
    const raw = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8')) as { source: string };
    expect(raw.source).toBe('demo');
    await expect(store.updateSettings({ source: 'unbekannt' as never })).rejects.toThrow(/Ungültige Einstellungen/);
  });

  it('führt parallele Updates nicht durcheinander (Mutex)', async () => {
    const dir = await tempDir();
    const store = await ConfigStore.load(dir);
    await Promise.all([
      store.update({ tunerCount: 5 }),
      store.update({ friendlyName: 'Parallel-Test' }),
      store.update({ epgDays: 3 }),
      store.update({ timezone: 'Europe/Vienna' }),
    ]);
    expect(store.get()).toMatchObject({ tunerCount: 5, friendlyName: 'Parallel-Test', epgDays: 3, timezone: 'Europe/Vienna' });
    const reloaded = await ConfigStore.load(dir);
    expect(reloaded.get()).toMatchObject({ tunerCount: 5, friendlyName: 'Parallel-Test', epgDays: 3 });
  });

  it('migriert eine alte config.json ohne version und channelQuality', async () => {
    const dir = await tempDir();
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path.join(dir, 'config.json'), JSON.stringify({ source: 'zattoo', tunerCount: 3, friendlyName: 'Alt' }));
    const store = await ConfigStore.load(dir);
    expect(store.get()).toMatchObject({ version: CURRENT_CONFIG_VERSION, tunerCount: 3, friendlyName: 'Alt', channelQuality: {}, streamStallTimeoutSec: 20 });
    const raw = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8')) as { version: number; channelQuality: Record<string, string>; streamStallTimeoutSec: number };
    expect(raw.version).toBe(CURRENT_CONFIG_VERSION);
    expect(raw.channelQuality).toEqual({});
    expect(raw.streamStallTimeoutSec).toBe(20);
  });

  it('speichert und entfernt Qualitäts-Overrides pro Sender', async () => {
    const dir = await tempDir();
    const store = await ConfigStore.load(dir);
    await store.setChannelQuality('ard', 'sd');
    expect(store.get().channelQuality).toEqual({ ard: 'sd' });
    await store.setChannelQuality('ard', null);
    expect(store.get().channelQuality).toEqual({});
  });

  it('nutzt einen neutralen Standard-Gerätenamen', async () => {
    const dir = await tempDir();
    const store = await ConfigStore.load(dir);
    expect(store.get().friendlyName).toBe('HDHomeRun Bridge');
  });
});
