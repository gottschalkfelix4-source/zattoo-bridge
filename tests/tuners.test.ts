import { describe, expect, it, vi } from 'vitest';
import { TunerManager, type TunerRequest } from '../src/streaming/tuners.js';

function request(channelId: string, channelName = channelId): TunerRequest {
  return { channelId, channelName, channelNumber: 1, quality: 'hd', streamType: 'hls7', client: '127.0.0.1' };
}

describe('TunerManager', () => {
  it('vergibt freie Tuner und lehnt weitere Streams bei erreichter Grenze ab', () => {
    const manager = new TunerManager(2);
    const first = manager.acquire(request('ard'))!;
    const second = manager.acquire(request('zdf'))!;
    expect(first.tuner).toBe(0);
    expect(second.tuner).toBe(1);
    expect(first.id).not.toBe(second.id);
    expect(manager.acquire(request('arte'))).toBeNull();
    expect(manager.getSummary()).toMatchObject({ total: 2, active: 2, available: 0, overcommitted: false });
    expect(manager.list()).toHaveLength(2);
  });

  it('gibt den Tuner nach release wieder frei und ist idempotent', () => {
    const manager = new TunerManager(1);
    const first = manager.acquire(request('ard'))!;
    expect(manager.acquire(request('zdf'))).toBeNull();
    first.release();
    first.release();
    const second = manager.acquire(request('zdf'))!;
    expect(second.tuner).toBe(0);
    expect(second.id).toBeGreaterThan(first.id);
    expect(manager.getSummary()).toMatchObject({ active: 1, available: 0 });
  });

  it('beendet Streams über stopTuner und setzt den Status auf stopping', () => {
    const manager = new TunerManager(2);
    const lease = manager.acquire(request('ard'))!;
    const stop = vi.fn(() => lease.release());
    lease.setStop(stop);
    expect(manager.stopTuner(lease.id)).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(manager.stopTuner(lease.id)).toBe(false);
    expect(manager.getSummary().active).toBe(0);
  });

  it('erlaubt das Ändern der Tuner-Anzahl, ohne laufende Streams zu trennen', () => {
    const manager = new TunerManager(3);
    const a = manager.acquire(request('a'))!;
    const b = manager.acquire(request('b'))!;
    expect(a.tuner).toBe(0);
    expect(b.tuner).toBe(1);
    manager.setTunerCount(1);
    expect(manager.getSummary()).toMatchObject({ total: 1, active: 2, available: 0, overcommitted: true });
    expect(manager.acquire(request('c'))).toBeNull();
    // Sobald ein Tuner innerhalb der neuen Grenze frei wird, darf er wieder belegt werden;
    // der bereits laufende Stream auf Tuner 2 bleibt davon unberührt.
    a.release();
    const c = manager.acquire(request('c'))!;
    expect(c.tuner).toBe(0);
    expect(manager.acquire(request('d'))).toBeNull();
    c.release();
    b.release();
    manager.setTunerCount(4);
    expect(manager.getSummary()).toMatchObject({ total: 4, active: 0, available: 4 });
  });

  it('zählt Bytes und berechnet Bitrate/Elapsed für die Statusanzeige', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-07-01T12:00:00Z'));
      const manager = new TunerManager(1);
      const lease = manager.acquire(request('ard'))!;
      lease.setStage('streaming');
      vi.advanceTimersByTime(2000);
      lease.addBytes(500_000);
      const info = manager.list()[0]!;
      expect(info.bytes).toBe(500_000);
      expect(info.stage).toBe('streaming');
      expect(info.elapsedSeconds).toBe(2);
      expect(info.bitrateKbps).toBe(2000);
      lease.release();
      lease.addBytes(100_000);
      expect(manager.list()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
