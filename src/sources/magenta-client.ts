import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Credentials, RawProgram } from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import { CookieJar } from './cookie-jar.js';
import { asRecord, cleanString } from './zattoo-mapper.js';

const MAGENTA_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IDM_CLIENT_ID = '10LIVESAM30000004901NGTVMAGENTA000000000';
const IDM_REDIRECT = 'https://web.magentatv.de/authn/idm';
const IDM_BASE = 'https://accounts.login.idm.telekom.com';
const MODI_BASE = 'https://modi.telekom.de';
const EPG_BASE = 'https://api.prod.sngtv.magentatv.de/EPG/JSON/';
const FALLBACK_CHANNELS_URL = 'https://raw.githubusercontent.com/sunsettrack4/script.service.magentatv/master/channels.json';
const DEFAULT_LICENSE_URL = 'https://vmxdrmfklb1.sfm.t-online.de:8063/';
const IDM_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
const OTP_TTL_MS = 10 * 60_000;

export interface MagentaChannel {
  cid: string;
  title: string;
  logoUrl: string | null;
  playUrl: string;
  level: 'uhd' | 'hd' | 'sd';
}

interface HttpResponse {
  status: number;
  url: string;
  text: string;
  json: unknown;
  headers: Headers;
  redirectChain: string[];
}

interface MagentaSession {
  epgJar: CookieJar;
  deviceId: string;
  csrfToken: string | null;
  licenseUrl: string;
  userContentFilter: string;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  form?: Record<string, string>;
  body?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  stopOnOAuthRedirect?: boolean;
}

interface PendingOtp {
  email: string;
  password: string;
  jar: CookieJar;
  hidden: Record<string, string>;
  otpField: string;
  referer: string;
  createdAt: number;
}

export interface MagentaSessionSnapshot {
  email: string;
  refreshToken: string;
}

export interface MagentaLoginOptions {
  otp?: string;
  signal?: AbortSignal;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseHiddenInputs(html: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const name = /\bname=["']([^"']+)["']/i.exec(tag)?.[1];
    const type = /\btype=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? 'text';
    const value = /\bvalue=["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
    if (name && type === 'hidden') result[name] = decodeHtml(value);
  }
  return result;
}

function parseRedirectToStartUrl(html: string): string | null {
  const match = /\bvar\s+redirectToStartUrl\s*=\s*"((?:\\.|[^"\\])*)"/.exec(html);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return null;
  }
}

function extractAuthCode(urls: string[]): string | null {
  for (const url of urls) {
    try {
      const code = new URL(url).searchParams.get('code');
      if (code) return code;
    } catch {
      // Ungültige Zwischen-URL ignorieren.
    }
  }
  return null;
}

function detectOtpField(html: string): string | null {
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const name = /\bname=["']([^"']+)["']/i.exec(tag)?.[1];
    const type = /\btype=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? 'text';
    if (!name || ['hidden', 'submit', 'button', 'checkbox', 'radio', 'password', 'email'].includes(type)) continue;
    if (type === 'tel' || /otp|tan|^code$/i.test(name)) return name;
  }
  return null;
}

function isLoginNotPossible(html: string): boolean {
  return /VIEW_LOGIN_NOT_POSSIBLE/i.test(html) || /Gesperrte Merkmale/i.test(html);
}

function detectStep2Failure(html: string): string | null {
  if (/Benutzername ist nicht korrekt|E-Mail-Adresse oder Benutzername ist nicht korrekt/i.test(html)) {
    return 'Telekom hat die E-Mail-Adresse nicht erkannt. Bitte Zugangsdaten prüfen.';
  }
  if (/VIEW_USERNAME/i.test(html) && !/pw_pwd/i.test(html)) {
    return 'Telekom hat die E-Mail-Adresse nicht akzeptiert. Bitte Zugangsdaten prüfen.';
  }
  return null;
}

function loginBlockedError(): AppError {
  return new AppError(
    'LOGIN_BLOCKED',
    'Telekom hat die Anmeldung vorübergehend eingeschränkt (zu viele Versuche oder Risikoprüfung). Gesperrte Merkmale werden spätestens nach 24 Stunden wieder freigegeben.',
    429,
  );
}

function timeString(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function parseEpgTime(value: unknown): number | null {
  const text = cleanString(value);
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text);
  if (!match) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  // Magenta liefert die Zeit in UTC (timezone=UTC, utcEnable=1).
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])) / 1000);
}

/**
 * Client für MagentaTV (klassische OTT-/SNGTV-API).
 * Login über Telekom-IDM-OAuth, Sender/Streams über die EPG-/Dynamic-API.
 */
export class MagentaClient {
  private readonly logger: Logger;
  private readonly loadSession?: () => Promise<MagentaSessionSnapshot | null>;
  private readonly saveSession?: (session: MagentaSessionSnapshot | null) => Promise<void>;
  private readonly fetchImpl: typeof fetch;
  private session: MagentaSession | null = null;
  private pendingOtp: PendingOtp | null = null;
  private channels = new Map<string, MagentaChannel>();
  private fallbackMappings: Record<string, Record<string, string>> | null = null;

  constructor(private readonly options: {
    logger: Logger;
    timeoutMs?: number;
    loadSession?: () => Promise<MagentaSessionSnapshot | null>;
    saveSession?: (session: MagentaSessionSnapshot | null) => Promise<void>;
    fetchImpl?: typeof fetch;
  }) {
    this.logger = options.logger;
    this.loadSession = options.loadSession;
    this.saveSession = options.saveSession;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isAuthenticated(): boolean {
    return Boolean(this.session?.deviceId);
  }

  async reset(): Promise<void> {
    this.pendingOtp = null;
    this.session = null;
    this.channels.clear();
    if (this.saveSession) await this.saveSession(null).catch(() => undefined);
  }

  private idmHeaders(referer?: string): Record<string, string> {
    return {
      'User-Agent': MAGENTA_UA,
      Accept: IDM_ACCEPT,
      'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
      'Cache-Control': 'max-age=0',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': referer ? 'same-origin' : 'none',
      'Sec-Fetch-User': '?1',
      'Upgrade-Insecure-Requests': '1',
      ...(referer ? { Referer: referer } : {}),
    };
  }

  private tokenHeaders(): Record<string, string> {
    return {
      Accept: 'application/json, text/plain, */*',
      Origin: IDM_BASE,
      Referer: `${IDM_BASE}/oauth2/auth`,
    };
  }

  private async request(jar: CookieJar, url: string, options: RequestOptions = {}): Promise<HttpResponse> {
    const method = options.method ?? 'GET';
    const form = options.form ? new URLSearchParams(options.form).toString() : undefined;
    const body = options.body ?? form;
    const headers: Record<string, string> = {
      'User-Agent': MAGENTA_UA,
      Accept: 'application/json, text/plain, */*',
      ...(options.headers ?? {}),
    };
    if (form && !headers['Content-Type']) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const cookie = jar.header();
    if (cookie) headers.Cookie = cookie;

    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;
    let currentHeaders = headers;
    const redirectChain: string[] = [];

    for (let redirects = 0; redirects < 10; redirects += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          method: currentMethod,
          headers: currentHeaders,
          body: currentMethod === 'GET' ? undefined : currentBody,
          redirect: 'manual',
          signal: options.signal
            ? AbortSignal.any([options.signal, AbortSignal.timeout(this.options.timeoutMs ?? 30_000)])
            : AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
        });
      } catch (error) {
        if (options.signal?.aborted) throw new AppError('ABORTED', 'Der Vorgang wurde abgebrochen.', 499);
        this.logger.warn('magenta', `Netzwerkfehler (${(error as Error).name}).`);
        throw new AppError('NETWORK', 'MagentaTV ist derzeit nicht erreichbar. Bitte Netzwerk prüfen.', 502, true);
      }
      jar.storeFromHeaders(response.headers);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        currentUrl = new URL(location, currentUrl).toString();
        redirectChain.push(currentUrl);
        if (options.stopOnOAuthRedirect && currentUrl.includes('/authn/idm') && /[?&](code|error)=/.test(currentUrl)) {
          return { status: response.status, url: currentUrl, text: '', json: null, headers: response.headers, redirectChain };
        }
        if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        const nextCookie = jar.header();
        currentHeaders = { ...currentHeaders };
        if (nextCookie) currentHeaders.Cookie = nextCookie;
        continue;
      }
      const text = await response.text().catch(() => '');
      let json: unknown = null;
      if (text.length > 0) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      return { status: response.status, url: currentUrl, text, json, headers: response.headers, redirectChain };
    }
    throw new AppError('PROTOCOL', 'Zu viele Weiterleitungen bei der MagentaTV-Anmeldung.', 502);
  }

  /** Holt das Risiko-Cookie der Telekom (MODI), das der Passwort-Schritt erwartet. */
  private async collectRiskCookies(html: string, jar: CookieJar, signal?: AbortSignal): Promise<void> {
    const snippet = /var\s+di\s*=\s*\{([\s\S]*?)\};/.exec(html)?.[1];
    if (!snippet) return;
    const field = (name: string): string => new RegExp(`\\b${name}\\s*:\\s*"([^"]+)"`).exec(snippet)?.[1] ?? '';
    const t = field('t');
    const v = field('v');
    const l = field('l');
    const ts = field('ts');
    if (!t || !v || !l || !ts) return;
    try {
      const now = Date.now();
      const hash = (value: string): string => createHash('md5').update(value).digest('hex');
      const gdh = hash(`${now}:gdh`);
      const webgl = `wg=${hash(`${now}:wg`)}&gd=ven%3DGoogle%2520Inc.%2520(NVIDIA)%26ren%3DANGLE%2520(NVIDIA%252C%2520NVIDIA%2520GeForce%2520RTX%25204070%2520SUPER%2520(0x00002783)%2520Direct3D11%2520vs_5_0%2520ps_5_0%252C%2520D3D11)%26gdh%3D${gdh}`;
      const fingerprint = [
        '1=720', 'b=113', `u=${encodeURIComponent(MAGENTA_UA)}`, `l=${encodeURIComponent('de-DE|||')}`, 'd=Win32',
        `h=${hash(MAGENTA_UA)}`, 'c=2', 'x=1280', 'y=720', 'z=1280', `i=${now}`, 'k=-60',
        `cv=${hash(`${now}:${t}`)}`, `wa=${encodeURIComponent(webgl)}`, 'vn=1',
        `n=${randomBytes(20).toString('hex')}`, 'q=', 'w=', 's=', 'r=', 'f=', 'j=', 'a=',
      ].join('&');
      const params = new URLSearchParams({
        t,
        v,
        l,
        mo: 'undefined',
        e: randomBytes(21).toString('base64url'),
        d: Buffer.from(fingerprint, 'utf8').toString('base64'),
        cs: String(now),
        ce: String(now + 5),
        ts,
      });
      const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 30_000);
      const response = await this.fetchImpl(`${MODI_BASE}/c.js?${params.toString()}`, {
        headers: {
          'User-Agent': MAGENTA_UA,
          Accept: '*/*',
          Referer: `${IDM_BASE}/oauth2/auth`,
          'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const modiJar = new CookieJar();
      modiJar.storeFromHeaders(response.headers);
      await response.arrayBuffer().catch(() => undefined);
      for (const name of ['di', 'dis']) {
        const value = modiJar.get(name);
        if (value) jar.set(name, value);
      }
      if (!jar.get('dis')) this.logger.warn('magenta', 'Risiko-Cookie des Telekom-Logins wurde nicht gesetzt.');
    } catch {
      this.logger.warn('magenta', 'Risiko-Cookie des Telekom-Logins konnte nicht geladen werden.');
    }
  }

  private async saveStoredSession(email: string, refreshToken: string | null): Promise<void> {
    if (!this.saveSession) return;
    try {
      await this.saveSession(refreshToken ? { email, refreshToken } : null);
    } catch {
      this.logger.warn('magenta', 'MagentaTV-Sitzung konnte nicht gespeichert werden.');
    }
  }

  private async exchangeRefreshToken(refreshToken: string, signal?: AbortSignal): Promise<{ accessToken: string; refreshToken: string }> {
    const jar = new CookieJar();
    const response = await this.request(jar, `${IDM_BASE}/oauth2/tokens`, {
      method: 'POST',
      signal,
      headers: this.tokenHeaders(),
      form: { scope: 'ngtvepg', grant_type: 'refresh_token', refresh_token: refreshToken, client_id: IDM_CLIENT_ID },
    });
    const doc = asRecord(response.json);
    const accessToken = cleanString(doc?.access_token);
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw Object.assign(new Error('Refresh-Token abgelehnt'), { code: 'REFRESH_REJECTED' });
    }
    if (response.status < 200 || response.status >= 300 || !accessToken) {
      throw new AppError('UPSTREAM', 'Telekom-Token konnte nicht erneuert werden.', 502, true);
    }
    return { accessToken, refreshToken: cleanString(doc?.refresh_token) ?? refreshToken };
  }

  private async tryStoredSession(email: string, signal?: AbortSignal): Promise<boolean> {
    if (!this.loadSession) return false;
    const stored = await this.loadSession().catch(() => null);
    if (!stored || stored.email.trim().toLowerCase() !== email.toLowerCase() || !stored.refreshToken) return false;
    let accessToken: string;
    let refreshToken = stored.refreshToken;
    try {
      const exchanged = await this.exchangeRefreshToken(stored.refreshToken, signal);
      accessToken = exchanged.accessToken;
      refreshToken = exchanged.refreshToken;
    } catch (error) {
      if ((error as { code?: string }).code !== 'REFRESH_REJECTED') throw error;
      this.logger.info('magenta', 'Gespeichertes Token abgelaufen; vollständige Anmeldung erforderlich.');
      await this.saveStoredSession(email, null);
      return false;
    }
    if (refreshToken !== stored.refreshToken) await this.saveStoredSession(email, refreshToken);
    await this.establishEpgSession(accessToken, signal);
    this.logger.info('magenta', 'Anmeldung über gespeichertes Token erfolgreich.');
    return true;
  }

  private async completeLoginWithCode(code: string, idmJar: CookieJar, email: string, signal?: AbortSignal): Promise<void> {
    const token1 = await this.request(idmJar, `${IDM_BASE}/oauth2/tokens`, {
      method: 'POST',
      signal,
      headers: this.tokenHeaders(),
      form: {
        scope: 'openid',
        code,
        grant_type: 'authorization_code',
        redirect_uri: IDM_REDIRECT,
        client_id: IDM_CLIENT_ID,
        claims: '{"id_token":{"urn:telekom.com:all":{"essential":false}}}',
      },
    });
    const token1Doc = asRecord(token1.json);
    const refreshToken = cleanString(token1Doc?.refresh_token);
    if (token1.status < 200 || token1.status >= 300 || !refreshToken) {
      throw new AppError('PROTOCOL', 'Telekom hat kein OAuth-Token geliefert.', 502);
    }
    await this.saveStoredSession(email, refreshToken);
    const token2 = await this.request(idmJar, `${IDM_BASE}/oauth2/tokens`, {
      method: 'POST',
      signal,
      headers: this.tokenHeaders(),
      form: { scope: 'ngtvepg', grant_type: 'refresh_token', refresh_token: refreshToken, client_id: IDM_CLIENT_ID },
    });
    const token2Doc = asRecord(token2.json);
    const accessToken = cleanString(token2Doc?.access_token);
    if (token2.status < 200 || token2.status >= 300 || !accessToken) {
      throw new AppError('PROTOCOL', 'Telekom hat kein Zugriffstoken geliefert.', 502);
    }
    await this.saveStoredSession(email, cleanString(token2Doc?.refresh_token) ?? refreshToken);
    await this.establishEpgSession(accessToken, signal);
  }

  private async submitOtp(pending: PendingOtp, otp: string, email: string, signal?: AbortSignal): Promise<void> {
    const response = await this.request(pending.jar, `${IDM_BASE}/factorx`, {
      method: 'POST',
      signal,
      headers: this.idmHeaders(pending.referer),
      form: { ...pending.hidden, [pending.otpField]: otp },
      stopOnOAuthRedirect: true,
    });
    const code = extractAuthCode([response.url, ...response.redirectChain]);
    if (code) {
      this.pendingOtp = null;
      await this.completeLoginWithCode(code, pending.jar, email, signal);
      return;
    }
    if (isLoginNotPossible(response.text)) {
      this.pendingOtp = null;
      throw loginBlockedError();
    }
    const otpField = detectOtpField(response.text);
    if (otpField || /Bestätigungscode/i.test(response.text)) {
      this.pendingOtp = {
        ...pending,
        hidden: parseHiddenInputs(response.text),
        otpField: otpField ?? pending.otpField,
        referer: parseRedirectToStartUrl(response.text) ?? pending.referer,
        createdAt: Date.now(),
      };
      throw new AppError('OTP_REQUIRED', 'Der Bestätigungscode wurde nicht akzeptiert. Bitte den aktuellen Code aus der SMS eingeben.', 401);
    }
    this.pendingOtp = null;
    throw new AppError('AUTH_FAILED', 'Der Bestätigungscode wurde von Telekom nicht akzeptiert.', 401);
  }

  async login(credentials: Credentials, options: MagentaLoginOptions = {}): Promise<void> {
    const email = credentials.email.trim();
    const password = credentials.password;
    const signal = options.signal;
    const otp = options.otp?.trim();

    if (otp) {
      const pending = this.pendingOtp;
      if (
        pending
        && pending.email.toLowerCase() === email.toLowerCase()
        && pending.password === password
        && Date.now() - pending.createdAt <= OTP_TTL_MS
      ) {
        await this.submitOtp(pending, otp, email, signal);
        return;
      }
      this.pendingOtp = null;
    } else {
      // Ohne Code beginnt eine neue Anmeldung; ein eventuell offener Code wird dabei neu versendet.
      this.pendingOtp = null;
      if (await this.tryStoredSession(email, signal)) return;
    }
    this.pendingOtp = null;

    this.logger.info('magenta', 'Baue MagentaTV-Sitzung auf.');
    const idmJar = new CookieJar();
    const authUrl = `${IDM_BASE}/oauth2/auth?client_id=${IDM_CLIENT_ID}&redirect_uri=${encodeURIComponent(IDM_REDIRECT)}&response_type=code&scope=openid+offline_access`;
    const step1 = await this.request(idmJar, authUrl, { signal, headers: this.idmHeaders() });
    if (step1.status < 200 || step1.status >= 300) {
      throw new AppError('UPSTREAM', 'Telekom-Login ist derzeit nicht erreichbar.', 502, true);
    }

    const referer1 = parseRedirectToStartUrl(step1.text) ?? step1.url;
    const hidden1 = parseHiddenInputs(step1.text);
    const step2 = await this.request(idmJar, `${IDM_BASE}/factorx`, {
      method: 'POST',
      signal,
      headers: this.idmHeaders(referer1),
      form: { ...hidden1, pkc: '', webauthn_supported: 'true', pw_usr: email, remember_user: 'on', pw_submit: '' },
    });
    if (step2.status < 200 || step2.status >= 300) {
      throw new AppError('AUTH_FAILED', 'Telekom-Login hat die E-Mail-Adresse nicht akzeptiert.', 401);
    }
    if (isLoginNotPossible(step2.text)) throw loginBlockedError();
    if (!/\bname=["']pw_pwd["']/i.test(step2.text)) {
      const failure = detectStep2Failure(step2.text);
      throw new AppError('AUTH_FAILED', failure ?? 'Telekom hat die E-Mail-Adresse nicht akzeptiert. Bitte Zugangsdaten prüfen.', 401);
    }

    const referer2 = parseRedirectToStartUrl(step2.text) ?? referer1;
    await this.collectRiskCookies(step2.text, idmJar, signal);
    const hidden2 = parseHiddenInputs(step2.text);
    const step3 = await this.request(idmJar, `${IDM_BASE}/factorx`, {
      method: 'POST',
      signal,
      headers: this.idmHeaders(referer2),
      form: {
        ...hidden2,
        hidden_usr: email,
        pw_pwd: password,
        persist_session_displayed: '1',
        persist_session: 'on',
        pw_submit: '',
      },
      stopOnOAuthRedirect: true,
    });
    const code = extractAuthCode([step3.url, ...step3.redirectChain]);
    if (code) {
      await this.completeLoginWithCode(code, idmJar, email, signal);
      return;
    }
    if (isLoginNotPossible(step3.text)) throw loginBlockedError();
    const otpField = detectOtpField(step3.text);
    if (otpField) {
      this.pendingOtp = {
        email,
        password,
        jar: idmJar,
        hidden: parseHiddenInputs(step3.text),
        otpField,
        referer: parseRedirectToStartUrl(step3.text) ?? referer2,
        createdAt: Date.now(),
      };
      throw new AppError('OTP_REQUIRED', 'Telekom hat einen Bestätigungscode per SMS gesendet. Bitte den Code eingeben.', 401);
    }
    if (step3.status < 200 || step3.status >= 300) {
      throw new AppError('AUTH_FAILED', 'Telekom-Login ist fehlgeschlagen. Bitte Zugangsdaten prüfen.', 401);
    }
    throw new AppError('AUTH_FAILED', 'E-Mail oder Passwort wurde von Telekom nicht akzeptiert (ggf. 2FA/Captcha aktiv).', 401);
  }

  private async establishEpgSession(accessToken: string, signal?: AbortSignal): Promise<void> {
    const epgJar = new CookieJar();
    const guest = await this.request(epgJar, `${EPG_BASE}Login?&T=Windows_chrome_86`, {
      method: 'POST',
      signal,
      form: { userId: 'Guest', mac: '00:00:00:00:00:00' },
    });
    if (guest.status < 200 || guest.status >= 300) {
      throw new AppError('PROTOCOL', 'MagentaTV-EPG-Anmeldung fehlgeschlagen.', 502);
    }

    let uuid: string = randomUUID();
    const cnonce = createHash('md5').update(`${Math.floor(Date.now() / 1000)}:00`).digest('hex');
    const authenticateBody = {
      terminalid: uuid,
      mac: uuid,
      terminaltype: 'WEBTV',
      utcEnable: 1,
      timezone: 'UTC',
      userType: 3,
      terminalvendor: 'Unknown',
      preSharedKeyID: 'PC01P00002',
      cnonce,
    };
    const auth = await this.request(epgJar, `${EPG_BASE}Authenticate?SID=firstup&T=Windows_chrome_86`, {
      method: 'POST',
      signal,
      body: JSON.stringify(authenticateBody),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (auth.status < 200 || auth.status >= 300) {
      throw new AppError('PROTOCOL', 'MagentaTV-Benutzeranmeldung fehlgeschlagen.', 502);
    }

    let session: MagentaSession | null = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const csrf = epgJar.get('CSRFSESSION');
      const dtBody = {
        areaid: '1',
        cnonce,
        mac: uuid,
        preSharedKeyID: 'NGTV000001',
        subnetId: '4901',
        templatename: 'NGTV',
        terminalid: uuid,
        terminaltype: 'WEB-MTV',
        terminalvendor: 'WebTV',
        timezone: 'Europe/Berlin',
        usergroup: 'OTT_NONDTISP_DT',
        userType: '1',
        utcEnable: 1,
        accessToken,
        caDeviceInfo: [{ caDeviceId: uuid, caDeviceType: 8 }],
        connectType: 1,
        osversion: 'Windows 10',
        softwareVersion: '1.63.2',
        terminalDetail: [
          { key: 'GUID', value: uuid },
          { key: 'HardwareSupplier', value: 'WEB-MTV' },
          { key: 'DeviceClass', value: 'TV' },
          { key: 'DeviceStorage', value: 0 },
          { key: 'DeviceStorageSize', value: 0 },
        ],
      };
      const dt = await this.request(epgJar, `${EPG_BASE}DTAuthenticate`, {
        method: 'POST',
        signal,
        body: JSON.stringify(dtBody),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(csrf ? { X_CSRFToken: csrf } : {}) },
      });
      const doc = asRecord(dt.json) ?? {};
      const retmsg = JSON.stringify(doc.retmsg ?? '');
      if (/success/i.test(retmsg)) {
        const ca = asRecord(doc.ca);
        const verimatrix = asRecord(ca?.verimatrix);
        session = {
          epgJar,
          deviceId: cleanString(asRecord((doc.caDeviceInfo as unknown[] | undefined)?.[0])?.VUID) ?? uuid,
          csrfToken: epgJar.get('CSRFSESSION') ?? cleanString(doc.csrfToken) ?? null,
          licenseUrl: cleanString(verimatrix?.multiRightsWidevine) ?? DEFAULT_LICENSE_URL,
          userContentFilter: cleanString(doc.userContentFilter) ?? '',
        };
        break;
      }
      const userId = cleanString(doc.userID);
      if (!userId) break;
      const devices = await this.request(epgJar, `${EPG_BASE}GetDeviceList`, {
        method: 'POST',
        signal,
        body: JSON.stringify({ deviceType: '2;0;5;17', userid: userId }),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(csrf ? { X_CSRFToken: csrf } : {}) },
      });
      const list = Array.isArray(asRecord(devices.json)?.deviceList) ? (asRecord(devices.json)!.deviceList as unknown[]) : [];
      let replaced = false;
      for (const entry of list) {
        const device = asRecord(entry);
        if (cleanString(device?.deviceName) === 'WebTV' && cleanString(device?.physicalDeviceId)) {
          uuid = cleanString(device?.physicalDeviceId)!;
          replaced = true;
          break;
        }
      }
      if (!replaced) break;
    }
    if (!session) {
      throw new AppError('PROTOCOL', 'MagentaTV-Geräteauthentifizierung fehlgeschlagen.', 502);
    }
    this.session = session;
    this.logger.info('magenta', 'Anmeldung erfolgreich.');
  }

  private async loadFallbackMappings(): Promise<Record<string, Record<string, string>>> {
    if (this.fallbackMappings) return this.fallbackMappings;
    try {
      const response = await this.fetchImpl(FALLBACK_CHANNELS_URL, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return {};
      const doc = asRecord(await response.json());
      this.fallbackMappings = {};
      for (const key of ['e', 's', 'd']) {
        const record = asRecord(doc?.[key]);
        if (record) {
          this.fallbackMappings[key] = Object.fromEntries(
            Object.entries(record).map(([k, v]) => [k, String(v)]),
          );
        }
      }
    } catch {
      this.fallbackMappings = {};
    }
    return this.fallbackMappings;
  }

  async fetchChannels(signal?: AbortSignal): Promise<MagentaChannel[]> {
    const session = this.session;
    if (!session) throw new AppError('NOT_CONNECTED', 'MagentaTV ist nicht angemeldet.', 409);
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(session.csrfToken ? { X_CSRFToken: session.csrfToken } : {}),
    };
    const channelBody = JSON.stringify({
      channelNamespace: '12',
      filterlist: [{ key: 'IsHide', value: '-1' }],
      metaDataVer: 'Channel/1.1',
      properties: [{
        name: 'logicalChannel',
        include: '/channellist/logicalChannel/contentId,/channellist/logicalChannel/name,/channellist/logicalChannel/chanNo,/channellist/logicalChannel/externalCode,/channellist/logicalChannel/categoryIds,/channellist/logicalChannel/introduce,/channellist/logicalChannel/pictures/picture/href,/channellist/logicalChannel/pictures/picture/imageType,/channellist/logicalChannel/physicalChannels/physicalChannel/mediaId,/channellist/logicalChannel/physicalChannels/physicalChannel/definition,/channellist/logicalChannel/physicalChannels/physicalChannel/externalCode,/channellist/logicalChannel/physicalChannels/physicalChannel/fileFormat',
      }],
      returnSatChannel: 0,
    });
    const all = await this.request(session.epgJar, `${EPG_BASE}AllChannel`, { method: 'POST', body: channelBody, headers, signal });
    const allDoc = asRecord(all.json);
    if (all.status < 200 || all.status >= 300 || !Array.isArray(allDoc?.channellist)) {
      throw new AppError('UPSTREAM', 'MagentaTV hat die Senderliste nicht geliefert.', 502);
    }
    const rawList = allDoc.channellist as unknown[];
    const base = new Map<string, { title: string; logoUrl: string | null; media: Map<string, string> }>();
    for (const entry of rawList) {
      const record = asRecord(entry);
      const contentId = cleanString(record?.contentId);
      if (!record || !contentId) continue;
      const pictures = Array.isArray(record.pictures) ? record.pictures : [];
      const logoUrl = cleanString(asRecord(pictures[0])?.href);
      const media = new Map<string, string>();
      for (const physical of Array.isArray(record.physicalChannels) ? record.physicalChannels : []) {
        const phy = asRecord(physical);
        const mediaId = cleanString(phy?.mediaId);
        if (mediaId) media.set(mediaId, cleanString(phy?.externalCode) ?? '');
      }
      base.set(contentId, { title: cleanString(record.name) ?? contentId, logoUrl, media });
    }

    const channelIdList = [...base.keys()].map((id) => ({ channelId: id, type: 'VIDEO_CHANNEL' }));
    const dynamicBody = JSON.stringify({
      channelIdList,
      channelNamespace: '12',
      filterlist: [{ key: 'IsHide', value: '-1' }],
      properties: [{
        name: 'logicalChannelDynamic',
        include: '/channelDynamicList/logicalChannelDynamic/contentId,/channelDynamicList/logicalChannelDynamic/physicalChannels/physicalChannelDynamic/mediaId,/channelDynamicList/logicalChannelDynamic/physicalChannels/physicalChannelDynamic/playurl',
      }],
    });
    const dynamic = await this.request(session.epgJar, `${EPG_BASE}AllChannelDynamic`, { method: 'POST', body: dynamicBody, headers, signal });
    const dynamicDoc = asRecord(dynamic.json);
    const dynamicList = Array.isArray(dynamicDoc?.channelDynamicList) ? dynamicDoc.channelDynamicList as unknown[] : [];
    const channels: MagentaChannel[] = [];
    const fallback = await this.loadFallbackMappings();

    for (const entry of dynamicList) {
      const record = asRecord(entry);
      const contentId = cleanString(record?.contentId);
      const meta = contentId ? base.get(contentId) : undefined;
      if (!record || !contentId || !meta) continue;
      let playUrl: string | null = null;
      let level: 'uhd' | 'hd' | 'sd' = 'sd';
      for (const physical of Array.isArray(record.physicalChannels) ? record.physicalChannels : []) {
        const phy = asRecord(physical);
        const mediaId = cleanString(phy?.mediaId);
        const candidate = cleanString(phy?.playurl);
        const manifestName = mediaId ? (meta.media.get(mediaId) ?? '') : '';
        if (candidate && /DASH_OTT-HD/i.test(manifestName)) {
          playUrl = candidate;
          level = 'hd';
          break;
        }
        if (candidate && /DASH_OTT-FOUR_K/i.test(manifestName)) {
          if (!playUrl || level === 'sd') {
            playUrl = candidate;
            level = 'uhd';
          }
          continue;
        }
        if (candidate && /DASH_OTT-SD/i.test(manifestName) && !playUrl) {
          playUrl = candidate;
          level = 'sd';
        }
      }
      if (!playUrl) {
        for (const physical of Array.isArray(record.physicalChannels) ? record.physicalChannels : []) {
          const mediaId = cleanString(asRecord(physical)?.mediaId);
          if (!mediaId) continue;
          for (const [prefix, map] of Object.entries(fallback)) {
            const id = map[mediaId];
            if (!id) continue;
            playUrl = `https://svc40.main.sl.t-online.de/LCID3221228${id}.originalserver.prod.sngtv.t-online.de/PLTV/88888888/224/3221228${id}/3221228${id}.mpd`;
            level = prefix === 'e' ? 'hd' : 'sd';
            break;
          }
          if (playUrl) break;
        }
      }
      if (!playUrl) continue;
      channels.push({ cid: contentId, title: meta.title, logoUrl: meta.logoUrl, playUrl, level });
    }
    channels.sort((a, b) => a.title.localeCompare(b.title, 'de'));
    this.channels = new Map(channels.map((channel) => [channel.cid, channel]));
    this.logger.info('magenta', `${channels.length} Sender geladen.`);
    return channels;
  }

  getChannel(cid: string): MagentaChannel | undefined {
    return this.channels.get(cid);
  }

  resolveStream(cid: string, _quality: string): { url: string; licenseUrl: string; headers: Record<string, string> } {
    const session = this.session;
    if (!session) throw new AppError('NOT_CONNECTED', 'MagentaTV ist nicht angemeldet.', 409);
    const channel = this.channels.get(cid);
    if (!channel) throw new AppError('STREAM_UNAVAILABLE', 'Sender ist nicht in der MagentaTV-Liste.', 503);
    return {
      url: channel.playUrl,
      licenseUrl: session.licenseUrl,
      headers: {
        'User-Agent': MAGENTA_UA,
        deviceId: session.deviceId,
      },
    };
  }

  async fetchGuide(start: number, end: number, signal?: AbortSignal): Promise<Record<string, RawProgram[]>> {
    const session = this.session;
    if (!session) return {};
    const result: Record<string, RawProgram[]> = {};
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(session.csrfToken ? { X_CSRFToken: session.csrfToken } : {}),
    };
    const begin = timeString(start);
    const finish = timeString(end);
    const channels = [...this.channels.values()];
    const concurrency = 8;
    let index = 0;
    const worker = async (): Promise<void> => {
      while (index < channels.length) {
        const channel = channels[index++]!;
        if (!/^\d+$/.test(channel.cid)) continue;
        const body = JSON.stringify({
          channelid: channel.cid,
          type: 2,
          offset: 0,
          isFillProgram: 1,
          properties: [{
            name: 'playbill',
            include: 'channelid,endtime,genres,id,introduce,name,pictures,ratingid,seasonNum,seriesID,starttime,subName,subNum',
          }],
          count: 1000,
          begintime: begin,
          endtime: finish,
        });
        try {
          const response = await this.request(
            session.epgJar,
            `${EPG_BASE}PlayBillList?userContentFilter=${encodeURIComponent(session.userContentFilter)}`,
            { method: 'POST', body, headers, signal },
          );
          const doc = asRecord(response.json);
          const list = Array.isArray(doc?.playbilllist) ? doc.playbilllist as unknown[] : [];
          const programs: RawProgram[] = [];
          for (const item of list) {
            const p = asRecord(item);
            const pStart = parseEpgTime(p?.starttime);
            const pStop = parseEpgTime(p?.endtime);
            const title = cleanString(p?.name);
            if (!p || !title || pStart === null || pStop === null || pStop <= pStart) continue;
            const genres = Array.isArray(p.genres) ? p.genres.map((g) => cleanString(g)).filter((g): g is string => Boolean(g)) : [];
            const pictures = Array.isArray(p.pictures) ? p.pictures : [];
            programs.push({
              id: cleanString(p.id) ?? `${channel.cid}:${pStart}`,
              channelId: channel.cid,
              start: pStart,
              stop: pStop,
              title,
              subtitle: cleanString(p.subName),
              description: cleanString(p.introduce),
              categories: genres,
              genres: [],
              imageUrl: cleanString(asRecord(pictures[0])?.href) ?? null,
              season: (() => { const n = Number(p.seasonNum); return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null; })(),
              episode: (() => { const n = Number(p.subNum); return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null; })(),
              ageRating: cleanString(p.ratingid),
            });
          }
          if (programs.length > 0) result[channel.cid] = programs;
        } catch {
          // Einzelne Sender-Fehler nicht den ganzen EPG-Lauf abbrechen lassen.
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return result;
  }
}
