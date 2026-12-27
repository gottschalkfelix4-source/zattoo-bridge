import { describe, expect, it } from 'vitest';
import { ZattooClient } from '../src/sources/zattoo-client.js';

const BASE = 'https://zattoo.test';

interface Call {
  url: string;
  method: string;
  body: string;
  headers: Record<string, string>;
}

type Handler = (call: Call) => Response;

function jsonResponse(body: unknown, status = 200, setCookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function form(call: Call): URLSearchParams {
  return new URLSearchParams(call.body);
}

function authSession(): Record<string, unknown> {
  return {
    active: true,
    current_country: 'DE',
    power_guide_hash: 'hash123',
    account: { email: 'nutzer@example.com', service_country: 'DE' },
    nonlive: { replay_availability: 'available', recording_number_limit: 10 },
    assets: { logo_base_url: 'https://images.zattic.com/logos', image_base_url: 'https://images.zattic.com/cms' },
  };
}

function pushAuthFlow(queue: Handler[]): void {
  queue.push(
    (call) => {
      expect(call.method).toBe('GET');
      expect(call.url).toBe(`${BASE}/token.json`);
      return jsonResponse({ success: true, session_token: 'app-token-123' }, 200, ['token_cookie=abc; Path=/']);
    },
    (call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(`${BASE}/zapi/v3/session/hello`);
      expect(call.headers.cookie).toContain('token_cookie=abc');
      const fields = form(call);
      expect(fields.get('client_app_token')).toBe('app-token-123');
      expect(fields.get('app_version')).toBe('3.9999.0');
      expect(fields.get('format')).toBe('json');
      expect(fields.get('lang')).toBe('de');
      expect(fields.get('uuid')).toBe('test-uuid');
      return jsonResponse({ active: true }, 200, ['beaker.session.id=anon; Path=/; HttpOnly']);
    },
    (call) => {
      expect(call.method).toBe('GET');
      expect(call.url).toBe(`${BASE}/zapi/v3/session`);
      expect(call.headers.cookie).toContain('beaker.session.id=anon');
      return jsonResponse({ active: true, account: null });
    },
    (call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(`${BASE}/zapi/v3/account/login`);
      expect(call.headers.cookie).toContain('beaker.session.id=anon');
      const fields = form(call);
      expect(fields.get('login')).toBe('nutzer@example.com');
      expect(fields.get('password')).toBe('geheim+1');
      expect(fields.get('remember')).toBe('true');
      expect(fields.get('format')).toBe('json');
      return jsonResponse({ active: true }, 200, ['beaker.session.id=auth; Path=/; HttpOnly']);
    },
    (call) => {
      expect(call.method).toBe('GET');
      expect(call.url).toBe(`${BASE}/zapi/v3/session`);
      expect(call.headers.cookie).toContain('beaker.session.id=auth');
      return jsonResponse(authSession());
    },
  );
}

function channelDoc(): Record<string, unknown> {
  return {
    groups: [{ name: 'National' }],
    channels: [
      {
        id: 'ard',
        cid: 'ard',
        number: 1,
        title: 'Das Erste',
        group_index: 0,
        qualities: [
          { level: 'hd', title: 'Das Erste HD', availability: 'available', stream_types: ['hls7', 'hls'], logo_white_84: '/logos/ard/white/84x48.png' },
        ],
      },
    ],
  };
}

function guideDoc(): Record<string, unknown> {
  return {
    channels: {
      ard: [{ id: 4711, s: 1000, e: 2000, t: 'Tagesschau', et: 'Nachrichten', g: ['Nachrichten'], i_t: 'img-token' }],
    },
  };
}

function setup(queue: Handler[]): { client: ZattooClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const call: Call = {
      url: String(input),
      method: String(init?.method ?? 'GET').toUpperCase(),
      body: typeof init?.body === 'string' ? init.body : '',
      headers: Object.fromEntries(new Headers(init?.headers as HeadersInit | undefined).entries()),
    };
    calls.push(call);
    const handler = queue.shift();
    if (!handler) throw new Error(`Unerwarteter Request: ${call.method} ${call.url}`);
    return handler(call);
  }) as typeof fetch;
  const client = new ZattooClient({ baseUrl: BASE, appVersion: '3.9999.0', uuid: 'test-uuid', fetchImpl });
  return { client, calls };
}

describe('ZattooClient', () => {
  it('durchläuft Token, Hello, Login und Sitzung und nutzt danach denselben Cookie-Speicher', async () => {
    const queue: Handler[] = [];
    pushAuthFlow(queue);
    queue.push(
      (call) => {
        expect(call.method).toBe('GET');
        expect(call.url).toBe(`${BASE}/zapi/v3/cached/hash123/channels`);
        expect(call.headers.cookie).toContain('beaker.session.id=auth');
        return jsonResponse(channelDoc());
      },
      (call) => {
        expect(call.method).toBe('GET');
        expect(call.url).toBe(`${BASE}/zapi/v3/cached/hash123/guide?start=1000&end=2000&format=json`);
        expect(call.headers.cookie).toContain('beaker.session.id=auth');
        return jsonResponse(guideDoc());
      },
      (call) => {
        expect(call.method).toBe('POST');
        expect(call.url).toBe(`${BASE}/zapi/watch`);
        expect(call.headers.cookie).toContain('beaker.session.id=auth');
        const fields = form(call);
        expect(fields.get('cid')).toBe('ard');
        expect(fields.get('quality')).toBe('hd');
        expect(fields.get('stream_type')).toBe('hls7');
        expect(fields.get('https_watch_urls')).toBe('true');
        expect(fields.get('format')).toBe('json');
        return jsonResponse({
          success: true,
          stream: { url: 'https://cdn.zattoo.test/live/master.m3u8', watch_urls: [{ url: 'https://cdn.zattoo.test/live/master.m3u8', maxrate: 8000 }] },
        });
      },
    );
    const { client, calls } = setup(queue);
    const session = await client.authenticate({ email: 'nutzer@example.com', password: 'geheim+1' });
    expect(session.active).toBe(true);
    expect(client.isAuthenticated()).toBe(true);

    const channels = await client.fetchChannels();
    expect(channels.channels).toHaveLength(1);
    expect(channels.channels[0]).toMatchObject({ cid: 'ard', title: 'Das Erste' });
    expect(channels.channels[0]!.qualities[0]).toMatchObject({
      level: 'hd',
      title: 'Das Erste HD',
      drmRequired: false,
      streamTypes: ['hls7', 'hls'],
    });

    const guide = await client.fetchGuide(1000, 2000);
    expect(guide.ard![0]).toMatchObject({ id: '4711', title: 'Tagesschau', subtitle: 'Nachrichten', start: 1000, stop: 2000 });

    const stream = await client.resolveStream('ard', 'hd', 'hls7');
    expect(stream.url).toBe('https://cdn.zattoo.test/live/master.m3u8');
    expect(stream.streamType).toBe('hls7');
    expect(stream.headers.Referer).toBe(`${BASE}/client`);
    expect(calls).toHaveLength(8);
    expect(calls.every((call) => !`${call.url} ${call.body}`.toLowerCase().includes('widevine'))).toBe(true);
    expect(calls.every((call) => !`${call.url} ${call.body}`.toLowerCase().includes('fairplay'))).toBe(true);
    expect(calls.every((call) => !`${call.url} ${call.body}`.toLowerCase().includes('playready'))).toBe(true);
    await expect(client.resolveStream('ard', 'hd', 'dash_playready' as never)).rejects.toMatchObject({ code: 'UNSUPPORTED_STREAM_TYPE' });
  });

  it('weist Stream-Antworten mit DRM-Lizenz zurück und gibt die Lizenz-URL nicht preis', async () => {
    const queue: Handler[] = [];
    pushAuthFlow(queue);
    queue.push((call) => {
      expect(call.url).toBe(`${BASE}/zapi/watch`);
      expect(call.body).not.toContain('widevine');
      return jsonResponse({
        success: true,
        stream: {
          url: 'https://cdn.zattoo.test/live/master.m3u8',
          watch_urls: [{ url: 'https://cdn.zattoo.test/live/master.m3u8', license_url: 'https://license.zattoo.test/secret-license' }],
        },
      });
    });
    const { client } = setup(queue);
    await client.authenticate({ email: 'nutzer@example.com', password: 'geheim+1' });
    await expect(client.resolveStream('ard', 'hd', 'hls7')).rejects.toMatchObject({
      code: 'DRM_NOT_SUPPORTED',
      status: 403,
    });
  });

  it('löst FairPlay-HLS mit Manifest-, Lizenz-URL und DRM-Limit-Kennzeichnung auf', async () => {
    const queue: Handler[] = [];
    pushAuthFlow(queue);
    queue.push((call) => {
      expect(call.url).toBe(`${BASE}/zapi/watch`);
      const fields = form(call);
      expect(fields.get('stream_type')).toBe('hls7_fairplay');
      return jsonResponse({
        success: true,
        drm_limit_applied: false,
        stream: {
          watch_urls: [{ url: 'https://cdn.zattoo.test/live/m_drm_fairplay.m3u8', license_url: 'https://cdn.zattoo.test/live/l_drm_fairplay' }],
        },
      });
    });
    queue.push((call) => {
      expect(call.url).toBe(`${BASE}/zapi/watch`);
      expect(form(call).get('stream_type')).toBe('dash_widevine');
      return jsonResponse({
        success: true,
        drm_limit_applied: true,
        stream: {
          watch_urls: [{ url: 'https://cdn.zattoo.test/live/m_drm_widevine.mpd', license_url: 'https://cdn.zattoo.test/live/l_drm_widevine' }],
        },
      });
    });
    const { client } = setup(queue);
    await client.authenticate({ email: 'nutzer@example.com', password: 'geheim+1' });
    const fairplay = await client.resolveStream('rtl', 'hd', 'hls7_fairplay');
    expect(fairplay).toMatchObject({
      url: 'https://cdn.zattoo.test/live/m_drm_fairplay.m3u8',
      streamType: 'hls7_fairplay',
      drmLimitApplied: false,
    });
    const widevine = await client.resolveStream('rtl', 'hd', 'dash_widevine');
    expect(widevine).toMatchObject({ streamType: 'dash_widevine', drmLimitApplied: true });
  });

  it('löst Widevine-DASH mit Manifest- und Lizenz-URL auf', async () => {
    const queue: Handler[] = [];
    pushAuthFlow(queue);
    queue.push((call) => {
      expect(call.url).toBe(`${BASE}/zapi/watch`);
      const fields = form(call);
      expect(fields.get('stream_type')).toBe('dash_widevine');
      expect(fields.get('cid')).toBe('rtl');
      expect(fields.get('quality')).toBe('hd');
      return jsonResponse({
        success: true,
        stream: {
          watch_urls: [
            { url: 'https://cdn.zattoo.test/live/m_drm_widevine.mpd', license_url: 'https://cdn.zattoo.test/live/l_drm_widevine', maxrate: 5001 },
          ],
        },
      });
    });
    const { client } = setup(queue);
    await client.authenticate({ email: 'nutzer@example.com', password: 'geheim+1' });
    const stream = await client.resolveStream('rtl', 'hd', 'dash_widevine');
    expect(stream).toMatchObject({
      url: 'https://cdn.zattoo.test/live/m_drm_widevine.mpd',
      licenseUrl: 'https://cdn.zattoo.test/live/l_drm_widevine',
      streamType: 'dash_widevine',
    });
  });

  it('reicht als DRM-geschützt markierte Sender über eine klare watch_url ohne Lizenz durch', async () => {
    const queue: Handler[] = [];
    pushAuthFlow(queue);
    queue.push((call) => {
      expect(call.url).toBe(`${BASE}/zapi/watch`);
      expect(call.body).toContain('stream_type=hls7');
      expect(call.body).not.toContain('widevine');
      expect(call.body).not.toContain('fairplay');
      return jsonResponse({
        success: true,
        drm_required: true,
        stream: {
          drm_required: true,
          watch_urls: [
            { url: 'https://cdn.zattoo.test/live/drm.mpd', license_url: 'https://license.zattoo.test/secret-license', maxrate: 8000 },
            { url: 'https://cdn.zattoo.test/live/clear.m3u8', maxrate: 5000 },
          ],
        },
      });
    });
    const { client } = setup(queue);
    await client.authenticate({ email: 'nutzer@example.com', password: 'geheim+1' });
    const stream = await client.resolveStream('bbc', 'hd', 'hls7');
    expect(stream.url).toBe('https://cdn.zattoo.test/live/clear.m3u8');
    expect(stream.streamType).toBe('hls7');
    expect(JSON.stringify(stream)).not.toContain('secret-license');
  });

  it('meldet sich nach einer abgelaufenen Sitzung genau einmal neu an und wiederholt die Anfrage', async () => {
    const queue: Handler[] = [];
    pushAuthFlow(queue);
    queue.push(
      (call) => {
        expect(call.url).toBe(`${BASE}/zapi/v3/cached/hash123/channels`);
        return jsonResponse({ success: false, http_status: 401, internal_code: 101 }, 401);
      },
    );
    pushAuthFlow(queue);
    queue.push((call) => {
      expect(call.url).toBe(`${BASE}/zapi/v3/cached/hash123/channels`);
      return jsonResponse(channelDoc());
    });
    const { client, calls } = setup(queue);
    await client.authenticate({ email: 'nutzer@example.com', password: 'geheim+1' });
    const channels = await client.fetchChannels();
    expect(channels.channels).toHaveLength(1);
    expect(calls).toHaveLength(12);
    expect(calls[5]!.url).toBe(`${BASE}/zapi/v3/cached/hash123/channels`);
    expect(calls[6]!.url).toBe(`${BASE}/token.json`);
    expect(calls[11]!.url).toBe(`${BASE}/zapi/v3/cached/hash123/channels`);
    expect(client.isAuthenticated()).toBe(true);
  });

  it('übersetzt abgelehnte Zugangsdaten in einen klaren AUTH_FAILED-Fehler', async () => {
    const badQueue: Handler[] = [
      (call) => {
        expect(call.url).toBe(`${BASE}/token.json`);
        return jsonResponse({ success: true, session_token: 'app-token-123' });
      },
      (call) => {
        expect(call.url).toBe(`${BASE}/zapi/v3/session/hello`);
        return jsonResponse({ active: true }, 200, ['beaker.session.id=anon; Path=/']);
      },
      (call) => {
        expect(call.url).toBe(`${BASE}/zapi/v3/session`);
        return jsonResponse({ active: true, account: null });
      },
      (call) => {
        expect(call.url).toBe(`${BASE}/zapi/v3/account/login`);
        return jsonResponse({ success: false, http_status: 403 }, 403);
      },
    ];
    const { client } = setup(badQueue);
    await expect(client.authenticate({ email: 'nutzer@example.com', password: 'falsch' })).rejects.toMatchObject({
      code: 'AUTH_FAILED',
      status: 401,
    });
    expect(client.isAuthenticated()).toBe(false);
  });
});
