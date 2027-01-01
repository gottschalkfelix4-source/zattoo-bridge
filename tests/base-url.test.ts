import { afterEach, describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { getBaseUrl } from '../src/http/base-url.js';

const originalAllowed = process.env.TVPROXY_ALLOWED_HOSTS;

afterEach(() => {
  if (originalAllowed === undefined) delete process.env.TVPROXY_ALLOWED_HOSTS;
  else process.env.TVPROXY_ALLOWED_HOSTS = originalAllowed;
});

function fakeRequest(host: string): Request {
  return {
    protocol: 'http',
    get: (name: string) => (name.toLowerCase() === 'host' ? host : undefined),
    socket: { localPort: 8300 },
  } as unknown as Request;
}

describe('getBaseUrl: Host-Allowlist', () => {
  it('übernimmt den Host-Header ohne Allowlist', () => {
    delete process.env.TVPROXY_ALLOWED_HOSTS;
    expect(getBaseUrl(fakeRequest('media.example:8300'), { publicUrl: '' } as never)).toBe('http://media.example:8300');
  });

  it('übernimmt Hosts aus TVPROXY_ALLOWED_HOSTS', () => {
    process.env.TVPROXY_ALLOWED_HOSTS = '192.168.188.129, media.example:8300';
    expect(getBaseUrl(fakeRequest('192.168.188.129:8300'), { publicUrl: '' } as never)).toBe('http://192.168.188.129:8300');
    expect(getBaseUrl(fakeRequest('media.example:8300'), { publicUrl: '' } as never)).toBe('http://media.example:8300');
  });

  it('ignoriert fremde Host-Header bei gesetzter Allowlist', () => {
    process.env.TVPROXY_ALLOWED_HOSTS = '192.168.188.129';
    const previousAuto = process.env.TVPROXY_DISABLE_LAN_AUTODETECT;
    process.env.TVPROXY_DISABLE_LAN_AUTODETECT = '1';
    try {
      expect(getBaseUrl(fakeRequest('evil.example:8300'), { publicUrl: '' } as never)).toBe('http://localhost:8300');
    } finally {
      if (previousAuto === undefined) delete process.env.TVPROXY_DISABLE_LAN_AUTODETECT;
      else process.env.TVPROXY_DISABLE_LAN_AUTODETECT = previousAuto;
    }
  });

  it('bevorzugt immer die öffentliche Basis-URL', () => {
    process.env.TVPROXY_ALLOWED_HOSTS = '192.168.188.129';
    expect(getBaseUrl(fakeRequest('evil.example'), { publicUrl: 'https://tv.example.org/' } as never)).toBe('https://tv.example.org');
  });
});
