import { describe, expect, it } from 'vitest';
import { FairPlayProxy } from '../src/streaming/fairplay.js';
import { Logger } from '../src/util/logger.js';

function makeProxy(): FairPlayProxy {
  return new FairPlayProxy(new Logger(10, 'error'));
}

describe('FairPlayProxy', () => {
  it('registriert eine Master-Playlist-URL unter 127.0.0.1', async () => {
    const proxy = makeProxy();
    const url = await proxy.register('https://example.invalid/master.m3u8', {});
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/fairplay\/[a-f0-9]{32}\/master\.m3u8$/);
    proxy.close();
  });

  it('lehnt unbekannte Tokens mit 404 ab', async () => {
    const proxy = makeProxy();
    const url = await proxy.register('https://example.invalid/master.m3u8', {});
    const base = url.split('/fairplay/')[0]!;
    const response = await fetch(`${base}/fairplay/${'0'.repeat(32)}/master.m3u8`);
    expect(response.status).toBe(404);
    proxy.close();
  });

  it('lehnt nicht-https Upstream-URLs ab', async () => {
    const proxy = makeProxy();
    await expect(proxy.register('http://example.invalid/master.m3u8', {})).rejects.toThrow(/Unsichere/);
    proxy.close();
  });

  it('schließt beim close() den lokalen Server', async () => {
    const proxy = makeProxy();
    const url = await proxy.register('https://example.invalid/master.m3u8', {});
    proxy.close();
    await expect(fetch(url)).rejects.toThrow();
  });
});
