import { afterEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { gunzipSync } from 'node:zlib';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/config.js';
import type { Channel, RawProgram } from '../src/domain/types.js';
import { AppError } from '../src/errors.js';
import type { ChannelsService } from '../src/services/channels-service.js';
import { EPG_CHUNK_SECONDS, EpgService } from '../src/services/epg-service.js';
import type { SourceAdapter } from '../src/sources/types.js';
import { Logger } from '../src/util/logger.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function testChannel(enabled = true): Channel {
  return {
    id: 'c1',
    name: 'Test HD',
    group: 'Test',
    order: 0,
    number: 1,
    quality: 'hd',
    hd: true,
    logoUrl: null,
    status: 'ready',
    eligible: true,
    enabled,
    sdFallback: false,
    drmProtected: false,
    note: null,
    streamType: 'hls7',
    availableQualities: [],
  };
}

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-epg-'));
  tempDirs.push(dir);
  const configStore = await ConfigStore.load(dir);
  await configStore.update({ epgDays: 1, epgPastHours: 0, timezone: 'Europe/Berlin' });
  let enabled = true;
  const channels = Object.assign(new EventEmitter(), {
    getEligibleChannels: () => [testChannel(enabled)],
    getEnabledChannels: () => (enabled ? [testChannel(enabled)] : []),
  });
  let failChunkStart: number | null = null;
  const calls: Array<{ start: number; end: number }> = [];
  const fetchGuide = async (start: number, end: number): Promise<Record<string, RawProgram[]>> => {
    calls.push({ start, end });
    if (failChunkStart !== null && start === failChunkStart) {
      throw new AppError('UNSUPPORTED_STREAM_TYPE', 'Simulierter Fensterfehler', 422);
    }
    return {
      c1: [
        {
          id: `p-${start}`,
          channelId: 'c1',
          start: start + 60,
          stop: start + 3600,
          title: `Programm ${start}`,
          subtitle: null,
          description: null,
          categories: ['Test'],
          genres: [],
          imageUrl: null,
          season: null,
          episode: null,
          ageRating: null,
        },
      ],
      ignored: [
        {
          id: `ignored-${start}`,
          channelId: 'ignored',
          start: start + 60,
          stop: start + 3600,
          title: 'Nicht im Lineup',
          subtitle: null,
          description: null,
          categories: [],
          genres: [],
          imageUrl: null,
          season: null,
          episode: null,
          ageRating: null,
        },
      ],
    };
  };
  const adapter = {
    kind: 'demo',
    fetchGuide,
    async fetchChannels() { throw new Error('nicht verwendet'); },
    async resolveLiveStream() { throw new Error('nicht verwendet'); },
  } as unknown as SourceAdapter;
  const cachePath = path.join(dir, 'epg-test.json');
  const logger = new Logger(20, 'error');
  const service = new EpgService(adapter, configStore, channels as unknown as ChannelsService, logger, cachePath);
  return {
    dir,
    configStore,
    channels,
    adapter,
    cachePath,
    service,
    calls,
    logger,
    setEnabled: (value: boolean) => { enabled = value; channels.emit('changed'); },
    failChunk: (start: number | null) => { failChunkStart = start; },
  };
}

describe('EpgService', () => {
  it('lädt den Guide in 5-Stunden-Fenstern, filtert auf nutzbare Sender und erzeugt gecachtes XMLTV', async () => {
    const ctx = await setup();
    await ctx.service.initialize();
    await ctx.service.refresh();

    const meta = ctx.service.getMeta();
    const expectedChunks = ctx.calls.length;
    expect(expectedChunks).toBeGreaterThanOrEqual(4);
    expect(meta.rangeStart! % 1800).toBe(0);
    expect(meta.rangeEnd! % 1800).toBe(0);
    expect(meta.rangeEnd! - meta.rangeStart!).toBeGreaterThanOrEqual(86400);
    expect(ctx.calls[0]).toMatchObject({ start: meta.rangeStart });
    for (let index = 1; index < ctx.calls.length; index += 1) {
      expect(ctx.calls[index]!.end).toBe(Math.min(ctx.calls[index]!.start + EPG_CHUNK_SECONDS, meta.rangeEnd!));
    }
    expect(meta).toMatchObject({ programCount: expectedChunks, channelCount: 1, refreshing: false, lastError: null });
    expect(meta.fetchedAt).toBeTruthy();
    expect(ctx.service.getProgramsForChannel('ignored')).toEqual([]);
    expect(ctx.service.getProgramsForChannel('c1')).toHaveLength(expectedChunks);

    const xml = ctx.service.getXmltv().toString('utf8');
    expect(xml).toContain('<channel id="c1">');
    expect(xml).not.toContain('id="ignored"');
    expect((xml.match(/<programme /g) ?? []).length).toBe(expectedChunks);
    expect((xml.match(/<episode-num/g) ?? []).length).toBe(0);

    // Unveränderte Ausgabe kommt aus dem Cache, wird aber bei Senderänderungen invalidiert.
    const cached = ctx.service.getXmltv();
    expect(ctx.service.getXmltv()).toBe(cached);
    ctx.setEnabled(false);
    const withoutChannels = ctx.service.getXmltv().toString('utf8');
    expect(withoutChannels).not.toContain('<channel id="c1">');
    expect(withoutChannels).not.toContain('<programme ');
    ctx.setEnabled(true);
    expect(ctx.service.getXmltv().toString('utf8')).toBe(xml);
  });

  it('erzeugt XMLTV und gzip asynchron mit identischem Inhalt', async () => {
    const ctx = await setup();
    await ctx.service.initialize();
    await ctx.service.refresh();
    const syncXml = ctx.service.getXmltv().toString('utf8');
    const asyncXml = (await ctx.service.getXmltvAsync()).toString('utf8');
    expect(asyncXml).toBe(syncXml);
    const gz = await ctx.service.getXmltvGzipAsync();
    expect(gunzipSync(gz).toString('utf8')).toBe(syncXml);
    // Zweiter Aufruf kommt aus dem Cache.
    expect(await ctx.service.getXmltvGzipAsync()).toBe(gz);
  });

  it('behält bei einem fehlgeschlagenen Zeitfenster die alten Einträge und meldet die Unvollständigkeit', async () => {
    const ctx = await setup();
    await ctx.service.initialize();
    await ctx.service.refresh();
    const firstCount = ctx.service.getMeta().programCount;
    const firstFetchedAt = ctx.service.getMeta().fetchedAt;

    const failedChunk = ctx.calls[1]!.start;
    ctx.failChunk(failedChunk);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await ctx.service.refresh();

    const meta = ctx.service.getMeta();
    expect(meta.lastError).toContain('EPG unvollständig');
    expect(meta.lastError).toContain('Simulierter Fensterfehler');
    expect(meta.programCount).toBeGreaterThanOrEqual(firstCount);
    expect(meta.programCount).toBeGreaterThan(0);
    expect(meta.fetchedAt).not.toBe(firstFetchedAt);
    const programs = ctx.service.getProgramsForChannel('c1');
    expect(programs.some((program) => program.id === `p-${failedChunk}`)).toBe(true);
    const xml = ctx.service.getXmltv().toString('utf8');
    expect(xml).toContain(`Programm ${failedChunk}`);
    expect(ctx.calls.filter((call) => call.start === failedChunk).length).toBe(2);

    // Ein späterer vollständiger Lauf beseitigt die Warnung.
    ctx.failChunk(null);
    await ctx.service.refresh();
    expect(ctx.service.getMeta().lastError).toBeNull();
    expect(ctx.service.getMeta().programCount).toBe(firstCount);
  });

  it('lädt den EPG-Cache nach einem Neustart und kann ihn leeren', async () => {
    const ctx = await setup();
    await ctx.service.initialize();
    await ctx.service.refresh();
    const count = ctx.service.getMeta().programCount;

    const restarted = new EpgService(
      ctx.adapter,
      ctx.configStore,
      ctx.channels as unknown as ChannelsService,
      ctx.logger,
      ctx.cachePath,
    );
    await restarted.initialize();
    expect(restarted.getMeta()).toMatchObject({ programCount: count, channelCount: 1 });
    expect(restarted.getMeta().fetchedAt).toBeTruthy();
    expect(restarted.getXmltv().toString('utf8')).toContain('<programme ');

    await restarted.clearCache();
    expect(restarted.getMeta().programCount).toBe(0);
    expect(restarted.getXmltv().toString('utf8')).not.toContain('<programme ');
  });
});
