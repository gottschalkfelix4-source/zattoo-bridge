import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigStore } from '../src/config.js';
import type { Channel } from '../src/domain/types.js';
import { StreamService } from '../src/streaming/stream-service.js';
import { TunerManager } from '../src/streaming/tuners.js';
import { FfmpegRunner } from '../src/streaming/ffmpeg.js';
import type { SourceAdapter } from '../src/sources/types.js';
import { Logger } from '../src/util/logger.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class FakeResponse extends EventEmitter {
  statusCode = 0;
  headersSent = false;
  writableEnded = false;
  destroyed = false;
  body = '';

  status(code: number) { this.statusCode = code; return this; }
  type() { return this; }
  send(chunk: string) { this.body = chunk; this.headersSent = true; this.writableEnded = true; return this; }
  setHeader() { return this; }
  flushHeaders() { this.headersSent = true; }
  write() { return true; }
  end() { this.writableEnded = true; }
  destroy() { this.destroyed = true; }
}

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 'test',
    name: 'Test HD',
    group: 'Test',
    order: 0,
    number: 1,
    quality: 'hd',
    hd: true,
    logoUrl: null,
    status: 'ready',
    eligible: true,
    enabled: true,
    sdFallback: false,
    drmProtected: false,
    note: null,
    streamType: 'hls7',
    availableQualities: [],
    ...overrides,
  };
}

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-stream-'));
  tempDirs.push(dir);
  const configStore = await ConfigStore.load(dir);
  const tuners = new TunerManager(2);
  const ffmpeg = new FfmpegRunner(() => 'ffmpeg', new Logger(10, 'error'));
  // Status bleibt "nicht verfügbar", bis check() läuft – genau der zu testende Pfad.
  const resolveLiveStream = vi.fn();
  const adapter = { resolveLiveStream } as unknown as SourceAdapter;
  const service = new StreamService(tuners, adapter, ffmpeg, configStore, new Logger(10, 'error'));
  const req = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as never;
  return { service, tuners, resolveLiveStream, req };
}

describe('StreamService: Validierung vor Tuner-Belegung', () => {
  it('lehnt deaktivierte Sender mit 404 ab, ohne einen Tuner zu belegen', async () => {
    const { service, tuners, resolveLiveStream, req } = await setup();
    const res = new FakeResponse();
    await service.handle(req, res as never, makeChannel({ enabled: false }));
    expect(res.statusCode).toBe(404);
    expect(tuners.getSummary().active).toBe(0);
    expect(resolveLiveStream).not.toHaveBeenCalled();
  });

  it('lehnt nicht nutzbare Sender mit 404 ab, ohne einen Tuner zu belegen', async () => {
    const { service, tuners, resolveLiveStream, req } = await setup();
    const res = new FakeResponse();
    await service.handle(req, res as never, makeChannel({ eligible: false }));
    expect(res.statusCode).toBe(404);
    expect(tuners.getSummary().active).toBe(0);
    expect(resolveLiveStream).not.toHaveBeenCalled();
  });

  it('meldet fehlendes FFmpeg mit 503, ohne einen Tuner zu belegen', async () => {
    const { service, tuners, resolveLiveStream, req } = await setup();
    const res = new FakeResponse();
    await service.handle(req, res as never, makeChannel());
    expect(res.statusCode).toBe(503);
    expect(tuners.getSummary().active).toBe(0);
    expect(resolveLiveStream).not.toHaveBeenCalled();
  });
});
