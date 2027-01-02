import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigStore } from '../src/config.js';
import type { Channel } from '../src/domain/types.js';
import { StreamService } from '../src/streaming/stream-service.js';
import { TunerManager } from '../src/streaming/tuners.js';
import { FfmpegRunner, type FfmpegProcess, type FfmpegStartOptions } from '../src/streaming/ffmpeg.js';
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
  writableNeedDrain = false;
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

class FakeFfmpegProcess extends EventEmitter {
  child: { stdout: PassThrough; stderr: PassThrough };
  exited = false;

  constructor() {
    super();
    this.child = { stdout: new PassThrough(), stderr: new PassThrough() };
  }

  async waitForFirstOutput(): Promise<Buffer> {
    return Buffer.from([0x47, 0x40, 0x00, 0x10]);
  }

  kill(): void {
    if (this.exited) return;
    this.exited = true;
    this.emit('exit', { code: null, signal: 'SIGKILL' as NodeJS.Signals, error: null });
  }

  failureSummary(): string {
    return 'Testprozess beendet';
  }
}

describe('StreamService: Watchdog und Neustarts', () => {
  it('startet einen hängenden Stream per Watchdog neu und setzt Diskontinuität/Zeitstempel', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-stall-'));
    tempDirs.push(dir);
    const configStore = await ConfigStore.load(dir);
    const realGet = configStore.get.bind(configStore);
    // Kürzere Timeouts nur für den Test (Konfigurationsschema erlaubt min. 5 s).
    configStore.get = () => ({ ...realGet(), streamStartTimeoutSec: 5, streamStallTimeoutSec: 0.6 });

    const tuners = new TunerManager(2);
    const processes: FakeFfmpegProcess[] = [];
    const startOptions: FfmpegStartOptions[] = [];
    const ffmpeg = {
      getStatus: () => ({ available: true, version: 'test', path: 'ffmpeg', error: null }),
      start: (_stream: unknown, options: FfmpegStartOptions = {}) => {
        const process = new FakeFfmpegProcess();
        processes.push(process);
        startOptions.push(options);
        return process as unknown as FfmpegProcess;
      },
    } as unknown as FfmpegRunner;
    const resolveLiveStream = vi.fn(async () => ({ url: 'https://example.test/live.ts', streamType: 'hls7', headers: {} }));
    const adapter = { resolveLiveStream } as unknown as SourceAdapter;
    const service = new StreamService(tuners, adapter, ffmpeg, configStore, new Logger(10, 'error'));
    const res = new FakeResponse();
    const req = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as never;

    const handlePromise = service.handle(req, res as never, makeChannel());
    const deadline = Date.now() + 8000;
    while (processes.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(processes.length).toBeGreaterThanOrEqual(2);
    expect(resolveLiveStream.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(startOptions[0]).toEqual({});
    expect(startOptions[1]).toMatchObject({ discontinuity: true });
    expect(startOptions[1]!.outputTsOffsetSec).toBeGreaterThanOrEqual(0);
    expect(tuners.getSummary().totalRestarts).toBeGreaterThanOrEqual(1);

    tuners.stopAll();
    await handlePromise;
    expect(tuners.getSummary().active).toBe(0);
  });
});

class CleanExitFfmpegProcess extends FakeFfmpegProcess {
  constructor() {
    super();
    setTimeout(() => {
      if (!this.exited) {
        this.exited = true;
        this.emit('exit', { code: 0, signal: null, error: null });
      }
    }, 40);
  }
}

describe('StreamService: Neustart bei regulärem Stream-Ende', () => {
  it('startet neu, wenn FFmpeg mit Exit 0 endet (z. B. Manifestfenster zu Ende)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-cleanend-'));
    tempDirs.push(dir);
    const configStore = await ConfigStore.load(dir);
    const tuners = new TunerManager(2);
    let starts = 0;
    const ffmpeg = {
      getStatus: () => ({ available: true, version: 'test', path: 'ffmpeg', error: null }),
      start: () => {
        starts += 1;
        return new CleanExitFfmpegProcess() as unknown as FfmpegProcess;
      },
    } as unknown as FfmpegRunner;
    const adapter = {
      resolveLiveStream: vi.fn(async () => ({ url: 'https://example.test/live.ts', streamType: 'hls7', headers: {} })),
    } as unknown as SourceAdapter;
    const service = new StreamService(tuners, adapter, ffmpeg, configStore, new Logger(10, 'error'));
    const res = new FakeResponse();
    const req = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as never;
    const handlePromise = service.handle(req, res as never, makeChannel());
    const deadline = Date.now() + 6000;
    while (starts < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(starts).toBeGreaterThanOrEqual(2);
    expect(adapter.resolveLiveStream.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(tuners.getSummary().totalRestarts).toBeGreaterThanOrEqual(1);
    tuners.stopAll();
    await handlePromise;
    expect(tuners.getSummary().active).toBe(0);
  });
});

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
