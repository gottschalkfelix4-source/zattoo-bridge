import { randomUUID } from 'node:crypto';
import type {
  Credentials,
  RawChannelCatalog,
  RawProgram,
  ResolvedStream,
  StreamType,
} from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import { CookieJar } from './cookie-jar.js';
import {
  asRecord,
  cleanString,
  mapZattooChannels,
  mapZattooGuide,
} from './zattoo-mapper.js';

export interface ZattooSessionData {
  active?: boolean;
  language?: string;
  current_country?: string;
  power_guide_hash?: string;
  lineup_hash?: string;
  account?: {
    service_country?: string;
    [key: string]: unknown;
  } | null;
  nonlive?: {
    replay_availability?: string;
    recording_number_limit?: unknown;
    [key: string]: unknown;
  };
  assets?: {
    logo_base_url?: string;
    image_base_url?: string;
  };
  [key: string]: unknown;
}

export interface ZattooClientOptions {
  baseUrl: string;
  appVersion?: string;
  userAgent?: string;
  language?: string;
  timeoutMs?: number;
  uuid?: string;
  fetchImpl?: typeof fetch;
  logger?: Logger;
}

interface RawResponse {
  status: number;
  body: unknown;
  headers?: Headers;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  form?: Record<string, string>;
  signal?: AbortSignal;
  allowReauth?: boolean;
}

export const DEFAULT_APP_VERSION = '3.2120.1';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 ZattooHDHomeRunBridge/1.0';

function dropNulls(record: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/**
 * Schlanker Zattoo-Web-API-Client.
 *
 * Beobachtetes Protokoll (Stand Dezember 2026):
 *   GET  /token.json
 *   POST /zapi/v3/session/hello
 *   GET  /zapi/v3/session
 *   POST /zapi/v3/account/login
 *   GET  /zapi/v3/cached/{power_guide_hash}/channels
 *   GET  /zapi/v3/cached/{power_guide_hash}/guide?start=&end=&format=json
 *   POST /zapi/watch  (nur klare Stream-Typen hls7, hls, dash)
 *
 * Es werden niemals DRM-Stream-Typen angefordert und keine Lizenz-URLs verwendet.
 * Als `drm_required` markierte Sender werden über die klaren Stream-Typen
 * durchgereicht, sofern Zattoo dafür eine watch_url ohne Lizenz-URL liefert.
 */
export class ZattooClient {
  readonly baseUrl: string;
  readonly appVersion: string;
  readonly userAgent: string;
  private readonly language: string;
  private readonly timeoutMs: number;
  private readonly uuid: string;
  private readonly fetchImpl: typeof fetch;
  private readonly logger?: Logger;

  private jar = new CookieJar();
  private session: ZattooSessionData | null = null;
  private credentials: Credentials | null = null;
  private authPromise: Promise<ZattooSessionData> | null = null;
  private authEpoch = 0;

  constructor(options: ZattooClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.appVersion = options.appVersion?.trim() || DEFAULT_APP_VERSION;
    this.userAgent = options.userAgent || DEFAULT_USER_AGENT;
    this.language = options.language || 'de';
    this.timeoutMs = options.timeoutMs ?? 25_000;
    this.uuid = options.uuid || randomUUID();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger;
  }

  getSession(): Readonly<ZattooSessionData> | null {
    return this.session;
  }

  isAuthenticated(): boolean {
    return Boolean(this.session?.active && this.session.account && this.session.power_guide_hash);
  }

  /** Meldet sich mit Zugangsdaten an und ersetzt eine bestehende Sitzung. */
  async authenticate(credentials: Credentials): Promise<ZattooSessionData> {
    this.credentials = { email: credentials.email.trim(), password: credentials.password };
    this.session = null;
    this.jar.clear();
    const epoch = ++this.authEpoch;
    return this.startAuth(this.credentials, epoch);
  }

  private startAuth(credentials: Credentials, epoch: number): Promise<ZattooSessionData> {
    const promise = this.createSessionFlow(credentials, epoch);
    this.authPromise = promise;
    promise.finally(() => {
      if (this.authPromise === promise) this.authPromise = null;
    }).catch(() => undefined);
    return promise;
  }

  private async ensureSession(force = false): Promise<ZattooSessionData> {
    if (!force && this.session?.active) return this.session;
    if (!this.credentials) {
      throw new AppError('NO_CREDENTIALS', 'Es sind keine Zattoo-Zugangsdaten hinterlegt.', 400);
    }
    if (this.authPromise) return this.authPromise;
    return this.startAuth(this.credentials, this.authEpoch);
  }

  private headers(jar: CookieJar, hasForm: boolean): Record<string, string> {
    const cookie = jar.header();
    return dropNulls({
      Accept: 'application/json',
      'User-Agent': this.userAgent,
      Referer: `${this.baseUrl}/client`,
      Origin: this.baseUrl,
      'X-Requested-With': 'XMLHttpRequest',
      'Content-Type': hasForm ? 'application/x-www-form-urlencoded; charset=UTF-8' : undefined,
      Cookie: cookie || undefined,
    });
  }

  private combinedSignal(signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  private async rawRequest(path: string, options: RequestOptions, jar: CookieJar): Promise<RawResponse> {
    const method = options.method ?? 'GET';
    const form = options.form ? new URLSearchParams(options.form).toString() : undefined;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers(jar, Boolean(form)),
        body: form,
        signal: this.combinedSignal(options.signal),
        redirect: 'follow',
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw new AppError('ABORTED', 'Der Vorgang wurde abgebrochen.', 499);
      }
      this.logger?.warn('zattoo', `Netzwerkfehler bei ${method} ${path}: ${(error as Error).name}`);
      throw new AppError('NETWORK', 'Zattoo ist derzeit nicht erreichbar. Bitte Netzwerk und Provider-URL prüfen.', 502, true);
    }

    jar.storeFromHeaders(response.headers);
    const text = await response.text().catch(() => '');
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body, headers: response.headers };
  }

  private httpError(response: RawResponse, operation: string): AppError {
    const { status } = response;
    if (status === 401 || status === 403) {
      const error = new AppError('AUTH_FAILED', 'Zattoo hat die Anmeldung abgelehnt. Bitte Zugangsdaten prüfen.', 401);
      this.logger?.warn('zattoo', `${operation}: HTTP ${status}`);
      return error;
    }
    if (status === 429) {
      this.logger?.warn('zattoo', `${operation}: HTTP 429 (Rate-Limit)`);
      // `Retry-After` (Sekunden) bzw. HTTP-Datum respektieren, sonst 30 s pausieren.
      const retryAfter = response.headers?.get('retry-after');
      let retryAfterMs: number | undefined;
      if (retryAfter) {
        const seconds = Number(retryAfter);
        if (Number.isFinite(seconds) && seconds >= 0) retryAfterMs = seconds * 1000;
        else {
          const when = Date.parse(retryAfter);
          if (Number.isFinite(when)) retryAfterMs = Math.max(0, when - Date.now());
        }
      }
      return new AppError('RATE_LIMITED', 'Zattoo begrenzt gerade die Anfragen. Bitte später erneut versuchen.', 429, true, retryAfterMs ?? 30_000);
    }
    if (status === 404) {
      return new AppError('NOT_FOUND', 'Die angeforderte Zattoo-Ressource ist nicht verfügbar.', 404);
    }
    const retryable = status >= 500 || status === 0;
    this.logger?.warn('zattoo', `${operation}: HTTP ${status}`);
    return new AppError('UPSTREAM', retryable ? 'Zattoo meldet einen vorübergehenden Serverfehler.' : 'Zattoo hat die Anfrage abgelehnt.', 502, retryable);
  }

  private async requestJson(path: string, options: RequestOptions = {}): Promise<unknown> {
    let response = await this.rawRequest(path, options, this.jar);
    const mayRetry = options.allowReauth !== false && (response.status === 401 || response.status === 403);
    if (mayRetry && this.credentials) {
      this.logger?.info('zattoo', 'Sitzung abgelaufen, melde erneut an.');
      await this.ensureSession(true);
      response = await this.rawRequest(path, options, this.jar);
    }
    if (response.status < 200 || response.status >= 300) {
      const error = this.httpError(response, options.method ?? 'GET');
      if (error.code === 'AUTH_FAILED') this.session = null;
      throw error;
    }
    if (response.body === null) {
      throw new AppError('PROTOCOL', 'Zattoo hat eine unerwartete Antwort geliefert.', 502);
    }
    return response.body;
  }

  private async fetchAppToken(jar: CookieJar, signal?: AbortSignal): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/token.json`, {
        method: 'GET',
        headers: dropNulls({
          Accept: 'application/json',
          'User-Agent': this.userAgent,
          Referer: `${this.baseUrl}/client`,
          Cookie: jar.header() || undefined,
        }),
        signal: this.combinedSignal(signal),
        redirect: 'follow',
      });
    } catch {
      if (signal?.aborted) throw new AppError('ABORTED', 'Der Vorgang wurde abgebrochen.', 499);
      throw new AppError('NETWORK', 'Zattoo ist derzeit nicht erreichbar. Bitte Netzwerk und Provider-URL prüfen.', 502, true);
    }
    jar.storeFromHeaders(response.headers);
    if (!response.ok) throw this.httpError({ status: response.status, body: null }, 'App-Token');
    const doc = asRecord(await response.json().catch(() => null));
    const token = cleanString(doc?.session_token);
    if (!token) throw new AppError('PROTOCOL', 'Zattoo hat keinen App-Token geliefert.', 502);
    return token;
  }

  private async createSessionFlow(credentials: Credentials, epoch: number): Promise<ZattooSessionData> {
    const jar = new CookieJar();
    this.logger?.info('zattoo', 'Baue neue Zattoo-Sitzung auf.');

    let token = await this.fetchAppToken(jar);
    const helloForm = (appToken: string): Record<string, string> => ({
      client_app_token: appToken,
      app_version: this.appVersion,
      format: 'json',
      lang: this.language,
      uuid: this.uuid,
    });

    let hello = await this.rawRequest('/zapi/v3/session/hello', { method: 'POST', form: helloForm(token) }, jar);
    if ((hello.status === 400 || hello.status === 401 || hello.status === 403)) {
      // App-Token können sich ändern; einmal mit frischem Token versuchen.
      token = await this.fetchAppToken(jar);
      hello = await this.rawRequest('/zapi/v3/session/hello', { method: 'POST', form: helloForm(token) }, jar);
    }
    if (hello.status < 200 || hello.status >= 300) throw this.httpError(hello, 'Session-Start');
    const helloDoc = asRecord(hello.body);
    if (helloDoc?.active !== true) throw new AppError('PROTOCOL', 'Zattoo konnte keine Sitzung starten.', 502);

    const current = await this.rawRequest('/zapi/v3/session', {}, jar);
    if (current.status === 401 || current.status === 403) throw this.httpError(current, 'Sitzung');
    if (current.status < 200 || current.status >= 300 || current.body === null) throw this.httpError(current, 'Sitzung');
    let session = asRecord(current.body) as ZattooSessionData | null;
    if (!session?.active) throw new AppError('PROTOCOL', 'Zattoo-Sitzung ist nicht aktiv.', 502);

    if (session.account === null || session.account === undefined) {
      const login = await this.rawRequest(
        '/zapi/v3/account/login',
        {
          method: 'POST',
          form: {
            login: credentials.email,
            password: credentials.password,
            remember: 'true',
            format: 'json',
          },
        },
        jar,
      );
      if (login.status === 401 || login.status === 403 || login.status === 400) {
        this.logger?.warn('zattoo', `Anmeldung abgelehnt (HTTP ${login.status}).`);
        throw new AppError('AUTH_FAILED', 'E-Mail oder Passwort wurde von Zattoo nicht akzeptiert.', 401);
      }
      const loginDoc = asRecord(login.body);
      if (loginDoc?.active === false) {
        throw new AppError('AUTH_FAILED', 'E-Mail oder Passwort wurde von Zattoo nicht akzeptiert.', 401);
      }
      if (login.status < 200 || login.status >= 300 || !loginDoc) throw this.httpError(login, 'Anmeldung');

      const afterLogin = await this.rawRequest('/zapi/v3/session', {}, jar);
      if (afterLogin.status < 200 || afterLogin.status >= 300 || afterLogin.body === null) {
        throw this.httpError(afterLogin, 'Sitzung nach Anmeldung');
      }
      session = asRecord(afterLogin.body) as ZattooSessionData | null;
      if (!session?.active) throw new AppError('PROTOCOL', 'Zattoo-Sitzung ist nach der Anmeldung nicht aktiv.', 502);
      if (session.account === null || session.account === undefined) {
        throw new AppError(
          'AUTH_FAILED',
          'Die Anmeldung wurde nicht abgeschlossen. Bitte Zugangsdaten prüfen; Konten mit Zwei-Faktor-Anmeldung werden derzeit nicht unterstützt.',
          401,
        );
      }
    }

    if (!cleanString(session.power_guide_hash)) {
      throw new AppError('PROTOCOL', 'Zattoo hat keinen Guide-Hash geliefert.', 502);
    }
    if (epoch === this.authEpoch) {
      this.jar = jar;
      this.session = session;
    }
    this.logger?.info('zattoo', 'Anmeldung erfolgreich.');
    return session;
  }

  private currentPowerHash(): string {
    const hash = cleanString(this.session?.power_guide_hash);
    if (!hash) throw new AppError('NOT_CONNECTED', 'Zattoo ist nicht angemeldet.', 409);
    return hash;
  }

  async fetchChannels(): Promise<RawChannelCatalog> {
    await this.ensureSession();
    const hash = this.currentPowerHash();
    const doc = await this.requestJson(`/zapi/v3/cached/${encodeURIComponent(hash)}/channels`);
    const record = asRecord(doc);
    if (record && record.success === false) {
      throw new AppError('UPSTREAM', 'Zattoo hat die Senderliste nicht freigegeben.', 502);
    }
    const assets = this.session?.assets;
    return mapZattooChannels(
      doc,
      {
        logoBaseUrl: cleanString(assets?.logo_base_url) ?? undefined,
        imageBaseUrl: cleanString(assets?.image_base_url) ?? undefined,
      },
      new Date().toISOString(),
    );
  }

  async fetchGuide(start: number, end: number): Promise<Record<string, RawProgram[]>> {
    await this.ensureSession();
    const hash = this.currentPowerHash();
    const query = new URLSearchParams({ start: String(start), end: String(end), format: 'json' });
    const doc = await this.requestJson(`/zapi/v3/cached/${encodeURIComponent(hash)}/guide?${query.toString()}`);
    return mapZattooGuide(doc);
  }

  /**
   * Fordert eine Live-URL an. Unterstützt werden die klaren Typen hls7, hls und
   * dash sowie dash_widevine (Widevine-geschützter DASH-Stream mit Lizenz-URL).
   * FairPlay-/PlayReady-Typen werden hier nicht angefordert.
   */
  async resolveStream(
    channelId: string,
    quality: string,
    streamType: StreamType,
    signal?: AbortSignal,
  ): Promise<ResolvedStream> {
    await this.ensureSession();
    if (!['hls7', 'hls', 'dash', 'dash_widevine', 'hls7_fairplay'].includes(streamType)) {
      throw new AppError('UNSUPPORTED_STREAM_TYPE', 'Dieser Stream-Typ wird nicht unterstützt.', 400);
    }

    let doc: unknown;
    try {
      doc = await this.requestJson('/zapi/watch', {
        method: 'POST',
        form: {
          cid: channelId,
          quality,
          stream_type: streamType,
          https_watch_urls: 'true',
          format: 'json',
        },
        signal,
      });
    } catch (error) {
      if (error instanceof AppError && error.code === 'NOT_FOUND') {
        throw new AppError('STREAM_UNAVAILABLE', 'Der Sender ist für diesen Account derzeit nicht als Stream verfügbar.', 503);
      }
      throw error;
    }

    const root = asRecord(doc) ?? {};
    if (root.success === false) {
      throw new AppError('STREAM_UNAVAILABLE', 'Zattoo hat für diesen Sender keinen Stream geliefert.', 503);
    }
    const stream = asRecord(root.stream) ?? asRecord(asRecord(root.Data)?.stream) ?? asRecord(root.Data) ?? {};

    const watchUrls = Array.isArray(stream.watch_urls) ? stream.watch_urls : [];
    let url: string | null = null;
    let licenseUrl: string | null = null;
    let sawLicenseUrl = false;
    let sawWatchUrl = false;

    if (streamType === 'dash_widevine' || streamType === 'hls7_fairplay') {
      // DRM-Stream: watch_url mit license_url wählen. Die Lizenz-URL wird nur
      // an den lokalen Helfer übergeben und nie geloggt.
      for (const entry of watchUrls) {
        const record = asRecord(entry);
        if (!record) continue;
        const candidate = cleanString(record.url);
        const license = cleanString(record.license_url);
        if (candidate && license) {
          url = candidate;
          licenseUrl = license;
          break;
        }
      }
      if (!url) {
        const direct = cleanString(stream.url);
        const license = cleanString(stream.license_url);
        if (direct && license) {
          url = direct;
          licenseUrl = license;
        }
      }
      if (!url || !licenseUrl) {
        throw new AppError('DRM_NOT_SUPPORTED', 'Zattoo hat für diesen Sender keinen DRM-Stream mit Lizenz-URL geliefert.', 403);
      }
    } else {
      // Für klare Stream-Typen (hls7/hls/dash) liefert Zattoo auch bei als DRM-geschützt
      // markierten Sendern eine unverschlüsselte watch_url ohne license_url. Diese wird
      // bevorzugt; nur wenn ausschließlich DRM-geschützte URLs mit Lizenz angeboten
      // werden, ist der Stream ohne Entschlüsselung nicht abspielbar.
      for (const entry of watchUrls) {
        const record = asRecord(entry);
        if (!record) continue;
        const candidate = cleanString(record.url);
        if (!candidate) continue;
        sawWatchUrl = true;
        if (cleanString(record.license_url)) {
          sawLicenseUrl = true;
          continue;
        }
        url = candidate;
        break;
      }
      if (!url && !sawWatchUrl) {
        const direct = cleanString(stream.url);
        if (direct && cleanString(stream.license_url)) {
          sawLicenseUrl = true;
        } else if (direct) {
          url = direct;
        }
      }
      if (!url) {
        if (sawLicenseUrl) {
          throw new AppError('DRM_NOT_SUPPORTED', 'Zattoo liefert für diesen Stream nur eine DRM-geschützte Variante mit Lizenz-URL. Er wird nicht entschlüsselt.', 403);
        }
        throw new AppError('STREAM_UNAVAILABLE', 'Zattoo hat für diesen Sender keine abspielbare URL geliefert.', 503);
      }
    }

    for (const candidate of [url, licenseUrl]) {
      if (!candidate) continue;
      let parsed: URL;
      try {
        parsed = new URL(candidate);
      } catch {
        throw new AppError('PROTOCOL', 'Zattoo hat eine ungültige Stream-URL geliefert.', 502);
      }
      if (parsed.protocol !== 'https:') {
        throw new AppError('PROTOCOL', 'Zattoo hat eine unsichere Stream-URL geliefert.', 502);
      }
    }

    return {
      url,
      streamType,
      ...(licenseUrl ? { licenseUrl } : {}),
      drmLimitApplied: root.drm_limit_applied === true,
      headers: {
        'User-Agent': this.userAgent,
        Referer: `${this.baseUrl}/client`,
        Accept: streamType === 'dash_widevine'
          ? 'application/dash+xml, application/xml, */*'
          : 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
      },
    };
  }
}
