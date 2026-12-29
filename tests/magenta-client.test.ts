import { describe, expect, it } from 'vitest';
import { AppError } from '../src/errors.js';
import { MagentaClient, type MagentaSessionSnapshot } from '../src/sources/magenta-client.js';
import { Logger } from '../src/util/logger.js';

interface Call {
  url: string;
  method: string;
  body: string;
  headers: Record<string, string>;
}

type Handler = (call: Call) => Response;

const IDM = 'https://accounts.login.idm.telekom.com';
const EPG = 'https://api.prod.sngtv.magentatv.de/EPG/JSON/';

function response(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

function jsonResponse(body: unknown, cookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status: 200, headers });
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

function setup(queue: Handler[]): { client: MagentaClient; calls: Call[]; saved: Array<MagentaSessionSnapshot | null> } {
  const calls: Call[] = [];
  const saved: Array<MagentaSessionSnapshot | null> = [];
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
  const logger = new Logger(20, 'error');
  const client = new MagentaClient({
    logger,
    fetchImpl,
    saveSession: async (session) => { saved.push(session); },
  });
  return { client, calls, saved };
}

function pushLoginFlow(queue: Handler[], expectedEmail = 'nutzer@example.com', step3Override?: Handler): void {
  queue.push(
    (call) => {
      expect(call.method).toBe('GET');
      expect(call.url.startsWith(`${IDM}/oauth2/auth?`)).toBe(true);
      const cookies = new Headers();
      cookies.append('set-cookie', 'CC=session-cookie; Path=/');
      return response(`<html><body>
        <form method="POST" action="/factorx">
          <input type="hidden" name="xsrf_step1" value="x1">
          <input type="hidden" name="tid" value="tid-1">
          <input type="hidden" name="webauthn_supported" value="false">
          <input name="pw_usr" type="text">
        </form>
        <script>var redirectToStartUrl = "${IDM}/oauth2/auth?scope=openid";</script>
      </body></html>`, 200, { 'set-cookie': 'CC=session-cookie; Path=/' });
    },
    (call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(`${IDM}/factorx`);
      const fields = new URLSearchParams(call.body);
      expect(fields.get('xsrf_step1')).toBe('x1');
      expect(fields.get('tid')).toBe('tid-1');
      expect(fields.get('pw_usr')).toBe(expectedEmail);
      expect(fields.get('remember_user')).toBe('on');
      expect(call.headers.cookie).toContain('CC=session-cookie');
      return response(`<html><body>
        <form method="POST" action="/factorx">
          <input type="hidden" name="xsrf_step2" value="x2">
          <input type="hidden" name="tid" value="tid-1">
          <input name="hidden_usr" type="text" value="${expectedEmail}">
          <input name="pw_pwd" type="password">
        </form>
        <script id="riskIdentSnippet">
          var di = { t: "transaction-1", v: "o0Lf4t", l: "web_password_page", ts: "risk-ts-1" };
        </script>
        <script>var redirectToStartUrl = "${IDM}/oauth2/auth?scope=openid+offline_access";</script>
      </body></html>`);
    },
    (call) => {
      expect(call.url.startsWith('https://modi.telekom.de/c.js?')).toBe(true);
      const params = new URL(call.url).searchParams;
      expect(params.get('t')).toBe('transaction-1');
      expect(params.get('v')).toBe('o0Lf4t');
      expect(params.get('l')).toBe('web_password_page');
      expect(params.get('ts')).toBe('risk-ts-1');
      const headers = new Headers({ 'content-type': 'application/x-javascript' });
      headers.append('set-cookie', 'di=device-id-1; Path=/; Domain=.telekom.de');
      headers.append('set-cookie', 'dis=device-session-1; Path=/; Domain=.telekom.de; Secure');
      return new Response('', { status: 200, headers });
    },
    (call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(`${IDM}/factorx`);
      const fields = new URLSearchParams(call.body);
      expect(fields.get('xsrf_step2')).toBe('x2');
      expect(fields.get('hidden_usr')).toBe(expectedEmail);
      expect(fields.get('pw_pwd')).toBe('geheim+1');
      expect(fields.get('persist_session_displayed')).toBe('1');
      expect(fields.get('persist_session')).toBe('on');
      expect(call.headers.cookie).toContain('dis=device-session-1');
      expect(call.headers.referer).toContain('scope=openid+offline_access');
      if (step3Override) return step3Override(call);
      return response(`<html><body>
        <form method="POST" action="/factorx">
          <input type="hidden" name="xsrf_otp" value="x3">
          <input type="hidden" name="tid" value="tid-1">
          <input name="mobilenumber_otp" type="tel">
          <input type="submit">
        </form>
        <h1>Bestätigungscode als SMS</h1>
      </body></html>`);
    },
  );
}

function pushOtpCompletion(queue: Handler[]): void {
  queue.push(
    (call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(`${IDM}/factorx`);
      const fields = new URLSearchParams(call.body);
      expect(fields.get('xsrf_otp')).toBe('x3');
      expect(fields.get('mobilenumber_otp')).toBe('123456');
      expect(call.headers.cookie).toContain('dis=device-session-1');
      return redirect('https://web.magentatv.de/authn/idm?code=auth-code-1');
    },
    (call) => {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(`${IDM}/oauth2/tokens`);
      const fields = new URLSearchParams(call.body);
      expect(fields.get('grant_type')).toBe('authorization_code');
      expect(fields.get('code')).toBe('auth-code-1');
      return jsonResponse({ refresh_token: 'refresh-1', access_token: 'id-token' });
    },
    (call) => {
      const fields = new URLSearchParams(call.body);
      expect(fields.get('grant_type')).toBe('refresh_token');
      expect(fields.get('refresh_token')).toBe('refresh-1');
      expect(fields.get('scope')).toBe('ngtvepg');
      return jsonResponse({ access_token: 'access-1', refresh_token: 'refresh-2' });
    },
  );
}

function pushEpgFlow(queue: Handler[]): void {
  queue.push(
    (call) => {
      expect(call.url).toBe(`${EPG}Login?&T=Windows_chrome_86`);
      return jsonResponse({ retmsg: 'success' });
    },
    (call) => {
      expect(call.url).toContain(`${EPG}Authenticate`);
      return jsonResponse({ retmsg: 'success' });
    },
    (call) => {
      expect(call.url).toContain(`${EPG}DTAuthenticate`);
      return jsonResponse({
        retmsg: 'success',
        ca: { verimatrix: { multiRightsWidevine: 'https://license.example/wv' } },
        caDeviceInfo: [{ VUID: 'device-1' }],
        csrfToken: 'csrf-1',
        userContentFilter: '',
      });
    },
  );
}

describe('MagentaClient', () => {
  it('fragt bei aktivem SMS-Code einen OTP ab und schließt die Anmeldung danach ab', async () => {
    const queue: Handler[] = [];
    pushLoginFlow(queue);
    const { client, calls, saved } = setup(queue);

    await expect(client.login({ email: 'nutzer@example.com', password: 'geheim+1' })).rejects.toMatchObject({
      code: 'OTP_REQUIRED',
      status: 401,
    });
    expect(calls.some((call) => call.url.includes('modi.telekom.de/c.js'))).toBe(true);

    pushOtpCompletion(queue);
    pushEpgFlow(queue);
    await client.login(
      { email: 'nutzer@example.com', password: 'geheim+1' },
      { otp: '123456' },
    );
    expect(client.isAuthenticated()).toBe(true);
    expect(saved.at(-1)).toEqual({ email: 'nutzer@example.com', refreshToken: 'refresh-2' });
  });

  it('meldet eine gesperrte Telekom-Anmeldung als LOGIN_BLOCKED', async () => {
    const queue: Handler[] = [];
    pushLoginFlow(queue, 'nutzer@example.com', () => response(
      '<html><body><meta name="bwpageid" content="VIEW_LOGIN_NOT_POSSIBLE"><div>Gesperrte Merkmale werden spätestens nach 24 Stunden wieder freigegeben.</div></body></html>',
    ));
    const { client } = setup(queue);
    await expect(client.login({ email: 'nutzer@example.com', password: 'geheim+1' })).rejects.toMatchObject({
      code: 'LOGIN_BLOCKED',
      status: 429,
    });
  });

  it('nutzt ein gespeichertes Refresh-Token ohne erneute Telekom-Anmeldung', async () => {
    const calls: Call[] = [];
    const saved: Array<MagentaSessionSnapshot | null> = [];
    const queue: Handler[] = [];
    queue.push(
      (call) => {
        const fields = new URLSearchParams(call.body);
        expect(call.url).toBe(`${IDM}/oauth2/tokens`);
        expect(fields.get('grant_type')).toBe('refresh_token');
        expect(fields.get('refresh_token')).toBe('refresh-2');
        return jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-3' });
      },
    );
    pushEpgFlow(queue);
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
    const client = new MagentaClient({
      logger: new Logger(20, 'error'),
      fetchImpl,
      loadSession: async () => ({ email: 'nutzer@example.com', refreshToken: 'refresh-2' }),
      saveSession: async (session) => { saved.push(session); },
    });
    await client.login({ email: 'nutzer@example.com', password: 'geheim+1' });
    expect(client.isAuthenticated()).toBe(true);
    expect(calls.some((call) => call.url.includes('/factorx'))).toBe(false);
    expect(saved.at(-1)).toEqual({ email: 'nutzer@example.com', refreshToken: 'refresh-3' });
  });

  it('meldet falsche Zugangsdaten im E-Mail-Schritt als AUTH_FAILED', async () => {
    const queue: Handler[] = [];
    queue.push(
      () => response('<html><body><form><input type="hidden" name="xsrf_a" value="x"><input type="hidden" name="tid" value="t"></form></body></html>'),
      (call) => {
        expect(new URLSearchParams(call.body).get('pw_usr')).toBe('nutzer@example.com');
        return response('<html><body><meta name="bwpageid" content="VIEW_USERNAME"><div>Benutzername ist nicht korrekt.</div></body></html>');
      },
    );
    const { client } = setup(queue);
    const error = await client.login({ email: 'nutzer@example.com', password: 'geheim+1' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'AUTH_FAILED' });
  });
});
