import { describe, expect, it } from 'vitest';
import { MagentaVodClient, type MagentaVodSessionSnapshot } from '../src/sources/magenta-vod-client.js';
import type { Magenta2LiveSession } from '../src/sources/magenta2-client.js';
import { Logger } from '../src/util/logger.js';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

type Handler = (call: Call) => Response;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function createClient(
  queue: Handler[],
  session: MagentaVodSessionSnapshot | null = null,
  liveSession: Magenta2LiveSession | null = null,
  credentials: { email: string; password: string } | null = null,
) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const call: Call = {
      url: String(input),
      method: String(init?.method ?? 'GET').toUpperCase(),
      headers: Object.fromEntries(new Headers(init?.headers as HeadersInit | undefined).entries()),
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    };
    calls.push(call);
    const handler = queue.shift();
    if (!handler) throw new Error(`Unerwarteter Request: ${call.method} ${call.url}`);
    return handler(call);
  }) as typeof fetch;
  const client = new MagentaVodClient({
    logger: new Logger(20, 'error'),
    deviceId: 'A1B2C3D4',
    fetchImpl,
    loadSession: async () => session,
    getLiveSession: async () => liveSession,
    getCredentials: async () => credentials,
    saveSession: async () => undefined,
  });
  return { client, calls };
}

describe('MagentaVodClient', () => {
  it('liest Kategorien und Medien aus dem Megathek-Menü', async () => {
    const queue: Handler[] = [
      (call) => {
        expect(call.url).toContain('DocumentGroupRedirect/TVHS_DG_TV_VoD_AppEntertainTVSerien');
        return jsonResponse({
          documents: [
            {
              id: 'group-movies',
              title: 'Filme',
              type: 'category',
              children: [
                {
                  assetId: 'movie-1',
                  title: 'Ein Film',
                  contentType: 'movie',
                  description: 'Beschreibung',
                  thumbnailUrl: 'https://img.test/film.jpg',
                  year: 2024,
                  durationSec: 5400,
                },
              ],
            },
            {
              id: 'group-series',
              title: 'Serien',
              type: 'category',
              children: [
                {
                  assetId: 'episode-1',
                  title: 'Pilot',
                  contentType: 'episode',
                  seriesTitle: 'Eine Serie',
                  seasonNumber: 1,
                  episodeNumber: 1,
                },
              ],
            },
          ],
        });
      },
    ];
    const { client } = createClient(queue);
    const catalog = await client.fetchCatalog();
    expect(catalog.items).toHaveLength(2);
    expect(catalog.categories.map((category) => category.title)).toEqual(['Filme', 'Serien']);
    expect(catalog.items[0]).toMatchObject({
      id: 'movie-1',
      title: 'Ein Film',
      mediaType: 'movie',
      category: 'Filme',
      year: 2024,
    });
    expect(catalog.items[1]).toMatchObject({ id: 'episode-1', mediaType: 'episode', season: 1, episode: 1 });
  });

  it('liest Structured-Grid-Lanes und Filtert Teaser', async () => {
    const queue: Handler[] = [
      () => jsonResponse({
        content: {
          lanes: [
            {
              title: 'Filme',
              laneContentLink: { href: 'https://tvhubs.test/lane/filme' },
              technicalTiles: [{ teaser: { id: 1, title: 'Alle anzeigen', type: 'Teaser' } }],
            },
          ],
        },
      }),
      (call) => {
        expect(call.url).toBe('https://tvhubs.test/lane/filme');
        return jsonResponse({
          content: {
            items: [
              { id: 2, title: 'Teaser', type: 'Teaser' },
              {
                id: 'GN_MV018264910000',
                title: 'Ein Film',
                type: 'Asset',
                details: { href: 'https://wcps.test/details/film' },
                image: { href: 'https://img.test/film.jpg' },
              },
            ],
          },
        });
      },
    ];
    const { client } = createClient(queue);
    const catalog = await client.fetchCatalog();
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0]).toMatchObject({ id: 'GN_MV018264910000', mediaType: 'movie', category: 'Filme' });
    expect(catalog.items[0].detailsUrl).toBe('https://wcps.test/details/film');
  });

  it('expandiert eine Season zu Episoden mit Player-URL', async () => {
    const parent = {
      id: 'GN_SEASON_30403860_DE_2',
      title: 'The Rainmaker Staffel 2',
      mediaType: 'series' as const,
      category: 'Serien',
      seriesTitle: 'The Rainmaker',
      season: 2,
      detailsUrl: 'https://wcps.test/details/season',
    };
    const queue: Handler[] = [
      () => jsonResponse({
        content: {
          type: 'Season',
          contentInformation: { id: parent.id, title: parent.title, category: 'series' },
          multiAssetInformation: {
            seriesTitle: 'The Rainmaker',
            subAssetDetails: [
              {
                type: 'Episode',
                contentInformation: {
                  id: 'GN_EP061664690019',
                  title: 'Lieber Onkel Rudy',
                  description: 'Plot',
                  year: 2026,
                  runtime: 45,
                  assetOrdinal: 1,
                  detailPage: { href: 'https://wcps.test/details/episode' },
                  images: [{ href: 'https://img.test/episode.jpg' }],
                },
                partnerInformation: [{ features: [{ player: { href: 'https://wcps.test/player/episode' } }] }],
              },
            ],
          },
        },
      }),
    ];
    const { client } = createClient(queue);
    const items = await client.fetchVodDetails(parent);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'GN_EP061664690019',
      mediaType: 'episode',
      seriesTitle: 'The Rainmaker',
      season: 2,
      episode: 1,
      durationSec: 2700,
      playerUrl: 'https://wcps.test/player/episode',
    });
  });

  it('löst einen VOD-Player-Stream mit TAuth auf', async () => {
    const session: MagentaVodSessionSnapshot = {
      deviceToken: 'device-token',
      tAuth: 'persona-token',
      vodToken: 'vod-token',
      deviceId: 'A1B2C3D4',
      licenseUrl: 'https://license.test/vod',
    };
    const queue: Handler[] = [
      (call) => {
        expect(call.url).toContain('/PlayerRedirect/movie-1?');
        expect(call.headers.authorization).toBe('TAuth realm="ngtvvod",tauth_token="vod-token"');
        expect(call.headers['x-device-authorization']).toBe('TAuth realm="device",device_token="device-token"');
        return jsonResponse({
          streams: [
            {
              streamingUrl: 'https://cdn.test/movie.mpd',
              format: 'MPEG-DASH',
              drm: 'widevine',
              licenseUrl: 'https://license.test/movie',
            },
          ],
        });
      },
    ];
    const { client } = createClient(queue, session);
    const stream = await client.resolveStream('movie-1');
    expect(stream).toMatchObject({
      url: 'https://cdn.test/movie.mpd',
      streamType: 'dash_widevine',
      licenseUrl: 'https://license.test/movie',
    });
    expect(stream.headers.authorization).toBe('TAuth realm="ngtvvod",tauth_token="vod-token"');
  });

  it('verwendet die bereits angemeldete Live-TV-Session für die Mediathek', async () => {
    const deviceId = 'a1b2c3d4-1234-4123-8123-a1b2c3d4e5f6';
    const queue: Handler[] = [
      (call) => {
        expect(call.url).toContain('/get-tokens');
        expect(call.headers['application-id']).toBe('ngtv');
        expect(call.headers['device-id']).toBe(deviceId);
        expect(call.headers['session-id']).toBe('live-session');
        expect(call.headers.authorization).toBe('Basic live-persona');
        return jsonResponse({ tokens: { VOD: { token: 'live-vod-token' } } });
      },
      (call) => {
        expect(call.url).toContain('/bootstrap/iptv2015/v1/manifest');
        expect(call.url).toContain(`deviceId=${deviceId}`);
        return jsonResponse({ sts: { deviceToken: 'live-device-token' } });
      },
    ];
    const { client } = createClient(queue, null, {
      personaToken: 'live-persona',
      deviceId,
      sessionId: 'live-session',
    });
    const session = await client.ensureSession();
    expect(session).toMatchObject({
      deviceToken: 'live-device-token',
      tAuth: 'live-vod-token',
      vodToken: 'live-vod-token',
      personaToken: 'live-persona',
      deviceId,
    });
  });

  it('sendet das Persona-Token nach dem Web-Login an Token- und Bootstrap-Endpunkte', async () => {
    const html = (body: string): Response => new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
    const queue: Handler[] = [
      (call) => {
        expect(call.url).toContain('/login');
        expect(call.headers['application-id']).toBe('ngtv');
        expect(call.headers['device-id']).toBeTruthy();
        expect(call.headers['session-id']).toBeTruthy();
        return jsonResponse({ loginRedirectUrl: 'https://accounts.login.idm.telekom.com/oauth2/auth?client_id=test' });
      },
      (call) => {
        expect(call.url).toContain('accounts.login.idm.telekom.com/oauth2/auth');
        return html('<form action="/factorx"><input type="hidden" name="tid" value="tid-1"><input type="hidden" name="xsrf_abc" value="xsrf-1"></form>');
      },
      (call) => {
        expect(call.method).toBe('POST');
        expect(call.url).toBe('https://accounts.login.idm.telekom.com/factorx');
        expect(new URLSearchParams(String(call.body)).get('pw_usr')).toBe('user@example.de');
        expect(new URLSearchParams(String(call.body)).get('pw_submit')).toBe('');
        expect(new URLSearchParams(String(call.body)).get('pw_pwd')).toBeNull();
        return html('<form action="/factorx"><input type="hidden" name="tid" value="tid-2"><input type="hidden" name="pw_pwd" value=""></form>');
      },
      (call) => {
        expect(call.method).toBe('POST');
        expect(new URLSearchParams(String(call.body)).get('pw_pwd')).toBe('secret');
        expect(new URLSearchParams(String(call.body)).get('hidden_usr')).toBe('user@example.de');
        expect(new URLSearchParams(String(call.body)).get('tid')).toBe('tid-2');
        return new Response('', { status: 302, headers: { location: 'https://web.magentatv.de/authn/idm?code=web-code&state=web-state' } });
      },
      (call) => {
        expect(call.url).toBe('https://web.magentatv.de/authn/idm?code=web-code&state=web-state');
        return html('ok');
      },
      (call) => {
        expect(call.url).toContain('/authenticate');
        return jsonResponse({ userInfo: { personaToken: 'web-persona', userId: 'user-1' } });
      },
      (call) => {
        expect(call.url).toContain('/get-tokens');
        expect(call.headers.authorization).toBeUndefined();
        return jsonResponse({ tokens: { VOD: { token: 'web-vod-token' } } });
      },
      (call) => {
        expect(call.url).toContain('/bootstrap/iptv2015/v1/manifest');
        return jsonResponse({ sts: { deviceToken: 'web-device-token' } });
      },
    ];
    const { client, calls } = createClient(queue, null, null, {
      email: 'user@example.de',
      password: 'secret',
    });
    const session = await client.ensureSession();
    expect(session).toMatchObject({
      deviceToken: 'web-device-token',
      tAuth: 'web-vod-token',
      vodToken: 'web-vod-token',
      personaToken: 'web-persona',
      userId: 'user-1',
    });
    expect(calls).toHaveLength(8);
    expect(calls[7]?.headers.authorization).toBeUndefined();
  });

  it('löst die SMIL-Player-URL zur eigentlichen DASH-URL auf', async () => {
    const session: MagentaVodSessionSnapshot = {
      deviceToken: 'device-token',
      tAuth: 'vod-token',
      vodToken: 'vod-token',
      deviceId: 'A1B2C3D4',
    };
    const queue: Handler[] = [
      (call) => {
        expect(call.url).toContain('/PlayerRedirect/movie-1?');
        return jsonResponse({
          content: {
            feature: {
              representations: [
                {
                  type: 'MpegDash',
                  quality: 'HD',
                  contentPackages: [{ contentNumber: '2', media: { href: 'https://wcps.test/player/media' } }],
                },
              ],
            },
          },
        });
      },
      (call) => {
        expect(call.url).toBe('https://wcps.test/player/media');
        expect(call.headers.authorization).toBe('TAuth realm="ngtvvod",tauth_token="vod-token"');
        return new Response(
          '<smil><body><seq><media src="https://cdn.test/movie.mpd?token=1&amp;x=2" /></seq></body></smil>',
          { status: 200, headers: { 'content-type': 'application/xml' } },
        );
      },
    ];
    const { client } = createClient(queue, session);
    const stream = await client.resolveStream('movie-1');
    expect(stream.url).toBe('https://cdn.test/movie.mpd?token=1&x=2');
    expect(stream.streamType).toBe('dash_widevine');
    const license = new URL(stream.licenseUrl!);
    expect(license.searchParams.get('Customclientid')).toBe(Buffer.from('A1B2C3D4').toString('base64'));
    const lapb = Buffer.from(license.searchParams.get('Lapb')!, 'base64').toString('utf8');
    expect(lapb).toContain('<contentNo>2</contentNo>');
    expect(lapb).toContain('<auth type="sts">vod-token</auth>');
  });

  it('meldet sich bei einem fehlenden Titel nicht neu an', async () => {
    const session: MagentaVodSessionSnapshot = {
      deviceToken: 'device-token',
      tAuth: 'vod-token',
      vodToken: 'vod-token',
      deviceId: 'A1B2C3D4',
    };
    const queue: Handler[] = [
      () => jsonResponse({ error: 'not found' }, 400),
    ];
    const { client, calls } = createClient(queue, session, {
      personaToken: 'live-persona',
      deviceId: 'A1B2C3D4',
      sessionId: 'live-session',
    }, { email: 'user@example.de', password: 'secret' });
    await expect(client.fetchVodDetails({
      id: 'missing',
      title: 'Fehlt',
      mediaType: 'movie',
      category: 'Filme',
      detailsUrl: 'https://wcps.test/details/missing',
    })).rejects.toThrow('HTTP 400');
    expect(calls).toHaveLength(1);
  });

  it('übernimmt eine kurze Live-TV-Geräte-ID unverändert', async () => {
    const deviceId = '070E5ED8';
    const queue: Handler[] = [
      (call) => {
        expect(call.url).toContain('/get-tokens');
        expect(call.headers['device-id']).toBe(deviceId);
        return jsonResponse({ tokens: { VOD: { token: 'live-vod-token' } } });
      },
      (call) => {
        expect(call.url).toContain('/bootstrap/iptv2015/v1/manifest');
        expect(call.url).toContain(`deviceId=${deviceId}`);
        return jsonResponse({ sts: { deviceToken: 'live-device-token' } });
      },
    ];
    const { client } = createClient(queue, null, {
      personaToken: 'live-persona',
      deviceId,
      sessionId: 'live-session',
    });
    const session = await client.ensureSession();
    expect(session.deviceId).toBe(deviceId);
  });

  it('behält TAuth- und Geräte-Header beim Follow von Redirects', async () => {
    const session: MagentaVodSessionSnapshot = {
      deviceToken: 'device-token',
      tAuth: 'vod-token',
      vodToken: 'vod-token',
      deviceId: 'A1B2C3D4',
    };
    const queue: Handler[] = [
      () => new Response('', { status: 302, headers: { location: 'https://tvhubs.test/player-next' } }),
      (call) => {
        expect(call.url).toBe('https://tvhubs.test/player-next');
        expect(call.headers.authorization).toBe('TAuth realm="ngtvvod",tauth_token="vod-token"');
        expect(call.headers['x-device-authorization']).toBe('TAuth realm="device",device_token="device-token"');
        return jsonResponse({
          streams: [{ streamingUrl: 'https://cdn.test/movie.mpd', format: 'MPEG-DASH', drm: 'widevine' }],
        });
      },
    ];
    const { client } = createClient(queue, session);
    await client.resolveStream('movie-1');
  });
});
