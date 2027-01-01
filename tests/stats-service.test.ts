import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StatsService } from '../src/services/stats-service.js';
import { TunerManager } from '../src/streaming/tuners.js';
import { Logger } from '../src/util/logger.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-stats-'));
  tempDirs.push(dir);
  const tuners = new TunerManager(2);
  const logger = new Logger(20, 'error');
  const stats = new StatsService(tuners, logger, path.join(dir, 'stats.json'), { sampleIntervalMs: 60_000, maxSamples: 5 });
  await stats.start();
  return { dir, tuners, logger, stats };
}

describe('StatsService', () => {
  it('erfasst Streams, Neustarts, Bytes und Senderwerte aus Tuner-Events', async () => {
    const { tuners, logger, stats } = await setup();
    const lease = tuners.acquire({
      channelId: 'ard',
      channelName: 'Das Erste HD',
      channelNumber: 1,
      quality: 'hd',
      streamType: 'hls7',
      client: '127.0.0.1',
    })!;
    lease.addBytes(1024);
    lease.addRestart('Netzwerkfehler');
    lease.addBytes(2048);
    lease.release();

    logger.error('test', 'Etwas ist schiefgelaufen');
    const snapshot = stats.snapshot() as {
      app: { uptimeSeconds: number };
      streams: { total: number; restarts: number; totalBytes: number; byChannel: Array<{ id: string; streams: number; bytes: number; restarts: number; lastError: string | null }>; daily: Array<{ date: string; streams: number; bytes: number; restarts: number }> };
      throughput: Array<{ kbps: number; active: number }>;
      logs: { counts: Record<string, number> };
      system: { memoryRssMb: number; cpuCount: number };
    };
    expect(snapshot.streams.total).toBe(1);
    expect(snapshot.streams.restarts).toBe(1);
    expect(snapshot.streams.totalBytes).toBe(3072);
    expect(snapshot.streams.byChannel[0]).toMatchObject({ id: 'ard', streams: 1, bytes: 3072, restarts: 1, lastError: 'Netzwerkfehler' });
    expect(snapshot.streams.daily[0]).toMatchObject({ streams: 1, bytes: 3072, restarts: 1 });
    expect(snapshot.throughput.length).toBeGreaterThanOrEqual(1);
    expect(snapshot.logs.counts.error).toBe(1);
    expect(snapshot.system.memoryRssMb).toBeGreaterThan(0);
    await stats.stop();
  });

  it('persistiert Lifetime-Werte und lädt sie nach Neustart wieder', async () => {
    const { dir, tuners, logger, stats } = await setup();
    const lease = tuners.acquire({
      channelId: 'zdf',
      channelName: 'ZDF HD',
      channelNumber: 2,
      quality: 'hd',
      streamType: 'hls7',
      client: 'test',
    })!;
    lease.addBytes(5000);
    lease.release();
    await stats.stop();

    const tuners2 = new TunerManager(2);
    const stats2 = new StatsService(tuners2, logger, path.join(dir, 'stats.json'), { sampleIntervalMs: 60_000 });
    await stats2.start();
    const snapshot = stats2.snapshot() as { streams: { total: number; totalBytes: number; byChannel: Array<{ id: string; bytes: number }> } };
    expect(snapshot.streams.total).toBe(1);
    expect(snapshot.streams.totalBytes).toBe(5000);
    expect(snapshot.streams.byChannel[0]).toMatchObject({ id: 'zdf', bytes: 5000 });
    await stats2.stop();
  });
});
