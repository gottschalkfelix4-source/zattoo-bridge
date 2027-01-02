import { afterEach, describe, expect, it, vi } from 'vitest';
import { Magenta2Client, type Magenta2SessionSnapshot } from '../src/sources/magenta2-client.js';
import { Logger } from '../src/util/logger.js';

interface Call {
  url: string;
  method: string;
  body: string;
  headers: Record<string, string>;
}

type Handler = (call: Call) => Response;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

function createClient(queue: Handler[], options: { loadSession?: () => Promise<Magenta2SessionSnapshot | null> } = {}) {
  const calls: Call[] = [];
  const saved: Array<Magenta2SessionSnapshot | null> = [];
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
  const client = new Magenta2Client({
    logger: new Logger(20, 'error'),
    fetchImpl,
    loadSession: options.loadSession,
    saveSession: async (session) => { saved.push(session); },
  });
  return { client, calls, saved };
}

function pushDiscovery(queue: Handler[]): void {
  queue.push(
    (call) => {
      expect(call.url).toContain('/settings/atv-androidtv/bootstrap?');
      expect(call.headers['x-dt-session-id']).toBeTruthy();
      return jsonResponse({
        dcm: { manifestBaseUrl: 'https://dcm.test/v1/settings/{configGroupId}/manifest' },
        baseSettings: {
          clientModel: 'ftv-androidtv',
          deviceModel: 'AndroidTV_FTV',
          sam3ClientId: '10LIVESAM30000004901FTVANDROIDTV00000000',
          taaUrl: 'https://taa.test/onboarding/login',
          loginQrCodeUrl: 'https://wcps.test/caas/default/v1/remoteLogin/{code}',
        },
      });
    },
    (call) => {
      expect(call.url).toContain('https://dcm.test/v1/settings/atv-androidtv/manifest?');
      return jsonResponse({
        mpx: {
          accountPid: 'mdeprod',
          pvrBaseUrl: 'https://audience.npvr.eu.theplatform.com/npvr-audience/2709353023',
          basicUrlGetApplicableDistributionRights: 'https://license.test/rights',
          basicUrlSelectorService: 'https://selector.test/s/',
          locationIdUri: 'http://location.test/Location/1',
          feeds: {
            entitledChannelsFeed: 'https://feed.test/f/{MpxAccountPid}/{MpxAccountPid}-entitled-channels',
            allChannelStationsFeed: 'https://feed.test/f/{MpxAccountPid}/{MpxAccountPid}-channel-stations-main',
            allChannelSchedulesFeed: 'https://feed.test/f/{MpxAccountPid}/{MpxAccountPid}-all-channel-schedules',
          },
          specialRightsProfiles: { clientData: [] },
        },
        livetv: { drm: { widevineLicenseAcquisitionUrl: 'https://widevine.test/wv' } },
        ngiss: { basicUrl: 'https://scale.test/', callParameter: 'client=test' },
      });
    },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Magenta2Client', () => {
  it('startet den Geräte-Login, pollt den Code und baut danach die Persona-Sitzung auf', async () => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const queue: Handler[] = [];
    pushDiscovery(queue);
    queue.push((call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe('https://accounts.login.idm.telekom.com/oauth2/bc-auth/start');
      const form = new URLSearchParams(call.body);
      expect(form.get('client_id')).toBe('10LIVESAM30000004901FTVANDROIDTV00000000');
      expect(form.get('scope')).toBe('tvhubs offline_access');
      return jsonResponse({
        initial_login_code: 'ABCD2345',
        auth_req_id: 'req-1',
        auth_req_sec: 'sec-1',
        interval: '5',
        expires_in: '300',
      });
    });
    const { client, saved } = createClient(queue);
    const started = await client.startDeviceLogin();
    expect(started).toMatchObject({
      status: 'pending',
      loginCode: 'ABCD2345',
      loginUrl: 'https://telekom.de/tv-login?login_code=ABCD2345',
    });

    queue.push((call) => {
      expect(call.url).toBe('https://accounts.login.idm.telekom.com/oauth2/tokens');
      const form = new URLSearchParams(call.body);
      expect(form.get('grant_type')).toBe('urn:telekom:com:grant-type:remote-login');
      expect(form.get('auth_req_id')).toBe('req-1');
      expect(form.get('auth_req_sec')).toBe('sec-1');
      return new Response(null, { status: 202 });
    });
    expect((await client.pollDeviceLogin()).status).toBe('pending');

    now += 6_000;
    const personaJwt = makeJwt({ exp: Math.floor(now / 1000) + 3600 });
    const yoAccess = makeJwt({
      dc_cts_persona_token: personaJwt,
      dc_cts_account_uri: 'http://access.auth.theplatform.com/data/Account/2709353023',
      exp: Math.floor(now / 1000) + 3600,
    });
    queue.push(
      (call) => {
        const form = new URLSearchParams(call.body);
        expect(form.get('grant_type')).toBe('urn:telekom:com:grant-type:remote-login');
        return jsonResponse({ access_token: 'idm-access', refresh_token: 'idm-refresh-1' });
      },
      (call) => {
        expect(call.url).toBe('https://accounts.login.idm.telekom.com/oauth2/tokens');
        const form = new URLSearchParams(call.body);
        expect(form.get('grant_type')).toBe('refresh_token');
        expect(form.get('refresh_token')).toBe('idm-refresh-1');
        expect(form.get('scope')).toBe('taa offline_access');
        return jsonResponse({ access_token: 'taa-access', refresh_token: 'idm-refresh-2' });
      },
      (call) => {
        expect(call.url).toBe('https://taa.test/onboarding/login');
        const payload = JSON.parse(call.body) as Record<string, unknown>;
        expect(payload.accessToken).toBe('taa-access');
        expect(String(payload.keyValue)).toContain('TokenDeviceParams');
        return jsonResponse({ accessToken: yoAccess, refreshToken: 'yo-refresh' });
      },
    );
    const completed = await client.pollDeviceLogin();
    expect(completed.status).toBe('completed');
    expect(client.isAuthenticated()).toBe(true);
    expect(saved.at(-1)).toMatchObject({
      kind: 'magenta2',
      refreshToken: 'idm-refresh-2',
      yoRefreshToken: 'yo-refresh',
    });
  });

  it('lädt Sender, löst Widevine-Stream aus und liest den EPG-Feed', async () => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const queue: Handler[] = [];
    const personaJwt = makeJwt({ exp: Math.floor(now / 1000) + 3600 });
    const yoAccess = makeJwt({
      dc_cts_persona_token: personaJwt,
      dc_cts_account_uri: 'http://access.auth.theplatform.com/data/Account/2709353023',
      exp: Math.floor(now / 1000) + 3600,
    });
    pushDiscovery(queue);
    queue.push(
      (call) => {
        expect(new URLSearchParams(call.body).get('refresh_token')).toBe('idm-refresh');
        return jsonResponse({ access_token: 'taa-access' });
      },
      () => jsonResponse({ accessToken: yoAccess, refreshToken: 'yo-refresh' }),
    );
    const { client } = createClient(queue, {
      loadSession: async () => ({ email: 'MagentaTV', refreshToken: 'idm-refresh', kind: 'magenta2' }),
    });
    expect(await client.loginWithStoredSession()).toBe(true);

    queue.push(
      (call) => {
        expect(call.url).toContain('https://license.test/rights?');
        expect(call.headers.authorization).toMatch(/^Basic /);
        return jsonResponse({ getApplicableDistributionRightsResponse: ['http://rights.test/DistributionRight/1'] });
      },
      (call) => {
        expect(call.url).toContain('mdeprod-entitled-channels?');
        expect(call.url).toContain('byDistributionRightId=');
        return jsonResponse({
          entries: [{
            listings: [{ stationId: 'http://data.entertainment.tv.theplatform.eu/entertainment/data/Station/12345' }],
            media: [{ content: [{ format: 'MPEG-DASH', streamingUrl: 'https://cdn.test/live.mpd', releases: [{ pid: 'release-pid-1' }] }] }],
            dt$channelNumber: 1,
          }],
        });
      },
      (call) => {
        expect(call.url).toContain('mdeprod-channel-stations-main?');
        return jsonResponse({
          entries: [{
            title: 'Das Erste HD - Main',
            channelNumber: 1,
            stations: {
              'http://data.entertainment.tv.theplatform.eu/entertainment/data/Station/12345': {
                title: 'Das Erste',
                thumbnails: { stationLogo: { url: 'https://logo.test/ard.png' } },
              },
            },
          }],
        });
      },
    );
    const channels = await client.fetchChannels();
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({
      cid: '12345',
      title: 'Das Erste',
      logoUrl: 'https://scale.test/iss?client=test&x=120&y=42&ar=keep&src=https%3A%2F%2Flogo.test%2Fard.png',
    });

    const stream = await client.resolveStream('12345');
    expect(stream.url).toBe('https://cdn.test/live.mpd');
    expect(stream.licenseUrl).toContain('releasePid=release-pid-1');
    expect(stream.licenseUrl).toContain('account=http%3A%2F%2Faccess.auth.theplatform.com%2Fdata%2FAccount%2F2709353023');
    expect(stream.headers['User-Agent']).toContain('FTV_OTT_DT');

    queue.push((call) => {
      expect(call.url).toContain('mdeprod-all-channel-schedules?');
      const params = new URL(call.url).searchParams;
      expect(params.get('byLocationId')).toBe('http://location.test/Location/1');
      return jsonResponse({
        entries: [{
          listings: [{
            guid: 'listing-1',
            stationId: 'http://data.entertainment.tv.theplatform.eu/entertainment/data/Station/12345',
            startTime: now + 60_000,
            endTime: now + 120_000,
            program: { guid: 'program-1', title: 'Tagesschau', description: 'Nachrichten', secondaryTitle: 'Ausgabe 20 Uhr' },
          }],
        }],
      });
    });
    const guide = await client.fetchGuide(Math.floor(now / 1000), Math.floor(now / 1000) + 600);
    expect(guide['12345']).toHaveLength(1);
    expect(guide['12345']![0]).toMatchObject({ title: 'Tagesschau', description: 'Nachrichten', subtitle: 'Ausgabe 20 Uhr' });
  });

  it('erneuert die Sitzung vor Ablauf genau einmal und rotiert das Refresh-Token', async () => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const queue: Handler[] = [];
    const personaJwt = makeJwt({ exp: Math.floor(now / 1000) + 3600 });
    const yoAccess = makeJwt({
      dc_cts_persona_token: personaJwt,
      dc_cts_account_uri: 'http://access.auth.theplatform.com/data/Account/2709353023',
      exp: Math.floor(now / 1000) + 3600,
    });
    pushDiscovery(queue);
    queue.push(
      () => jsonResponse({ access_token: 'taa-access-1', refresh_token: 'idm-refresh-1' }),
      () => jsonResponse({ accessToken: yoAccess, refreshToken: 'yo-refresh-1' }),
    );
    const { client, saved } = createClient(queue, {
      loadSession: async () => ({ email: 'MagentaTV', refreshToken: 'idm-refresh-0', kind: 'magenta2' }),
    });
    expect(await client.loginWithStoredSession()).toBe(true);
    expect(saved.at(-1)).toMatchObject({ refreshToken: 'idm-refresh-1' });

    now += 3_700_000;
    const personaJwt2 = makeJwt({ exp: Math.floor(now / 1000) + 7200 });
    const yoAccess2 = makeJwt({
      dc_cts_persona_token: personaJwt2,
      dc_cts_account_uri: 'http://access.auth.theplatform.com/data/Account/2709353023',
      exp: Math.floor(now / 1000) + 7200,
    });
    queue.push(
      (call) => {
        const form = new URLSearchParams(call.body);
        expect(form.get('refresh_token')).toBe('idm-refresh-1');
        return jsonResponse({ access_token: 'taa-access-2', refresh_token: 'idm-refresh-2' });
      },
      (call) => {
        expect(JSON.parse(call.body).accessToken).toBe('taa-access-2');
        return jsonResponse({ accessToken: yoAccess2, refreshToken: 'yo-refresh-2' });
      },
    );
    await Promise.all([client.ensureSessionFresh(), client.ensureSessionFresh()]);
    expect(client.isAuthenticated()).toBe(true);
    expect(saved.at(-1)).toMatchObject({ refreshToken: 'idm-refresh-2', yoRefreshToken: 'yo-refresh-2' });
  });

  it('meldet eine abgelaufene Sitzung als AUTH_EXPIRED und löscht die gespeicherte Sitzung', async () => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const queue: Handler[] = [];
    const personaJwt = makeJwt({ exp: Math.floor(now / 1000) + 3600 });
    const yoAccess = makeJwt({
      dc_cts_persona_token: personaJwt,
      dc_cts_account_uri: 'http://access.auth.theplatform.com/data/Account/2709353023',
      exp: Math.floor(now / 1000) + 3600,
    });
    pushDiscovery(queue);
    queue.push(
      () => jsonResponse({ access_token: 'taa-access-1', refresh_token: 'idm-refresh-1' }),
      () => jsonResponse({ accessToken: yoAccess, refreshToken: 'yo-refresh-1' }),
    );
    const { client, saved } = createClient(queue, {
      loadSession: async () => ({ email: 'MagentaTV', refreshToken: 'idm-refresh-0', kind: 'magenta2' }),
    });
    expect(await client.loginWithStoredSession()).toBe(true);

    now += 3_700_000;
    queue.push(() => jsonResponse({ error: 'invalid_grant', error_description: 'Invalid refresh_token' }, 400));
    await expect(client.ensureSessionFresh()).rejects.toMatchObject({ code: 'AUTH_EXPIRED', status: 401 });
    expect(client.isAuthenticated()).toBe(false);
    expect(saved.at(-1)).toBeNull();
  });

  it('stellt die Persona-Session für die Mediathek aus der gespeicherten Live-TV-Session bereit', async () => {
    const now = Date.now();
    const accountUri = 'http://access.auth.theplatform.com/data/Account/2709353023';
    const personaJwt = makeJwt({ exp: Math.floor(now / 1000) + 3600 });
    const yoAccess = makeJwt({
      dc_cts_persona_token: personaJwt,
      dc_cts_account_uri: accountUri,
      exp: Math.floor(now / 1000) + 3600,
    });
    const queue: Handler[] = [];
    pushDiscovery(queue);
    queue.push(
      () => jsonResponse({ access_token: 'taa-access', refresh_token: 'idm-refresh-1' }),
      () => jsonResponse({ accessToken: yoAccess, refreshToken: 'yo-refresh-1' }),
    );
    const { client } = createClient(queue, {
      loadSession: async () => ({ email: 'MagentaTV', refreshToken: 'idm-refresh-0', kind: 'magenta2' }),
    });
    const live = await client.getLiveSession();
    expect(live?.personaToken).toBe(Buffer.from(`${accountUri}:${personaJwt}`).toString('base64'));
    expect(live?.deviceId).toBeTruthy();
    expect(live?.sessionId).toBeTruthy();
  });
});
