import { randomUUID } from 'node:crypto';
import type { RawProgram } from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import { asRecord, cleanString } from './zattoo-mapper.js';

const IDM_BASE = 'https://accounts.login.idm.telekom.com';
const OIDC_TOKEN_URL = `${IDM_BASE}/oauth2/tokens`;
const BC_AUTH_START_URL = `${IDM_BASE}/oauth2/bc-auth/start`;
const DEVICE_CLIENT_ID = '10LIVESAM30000004901FTVANDROIDTV00000000';
const REMOTE_LOGIN_GRANT = 'urn:telekom:com:grant-type:remote-login';
const DCM_BASE = 'https://prod.dcm.telekom-dienste.de/v1/settings';
const CONFIG_GROUP = 'atv-androidtv';
const ANDROID_APP_VERSION = '3.180.7748';
const ANDROID_API_LEVEL = '30';
const ANDROID_DEVICE_NAME = 'SHIELD Android TV';
const ANDROID_BUILD_ID = 'RQ1A.210105.003';
const ANDROID_BUILD_FLAVOR = 'mdarcy';
const SUBSCRIBER_TYPE = 'FTV_OTT_DT';
const APPLICATION_MODEL = 'DT:ATV-AndroidTV';
const UA_PLAIN = `Dalvik/2.1.0 (Linux; U; Android 11; ${ANDROID_DEVICE_NAME} Build/${ANDROID_BUILD_ID}) ((2.00T_ATV::${ANDROID_APP_VERSION}::${ANDROID_BUILD_FLAVOR}::))`;
const UA_SUBSCRIBER = `Dalvik/2.1.0 (Linux; U; Android 11; ${ANDROID_DEVICE_NAME} Build/${ANDROID_BUILD_ID}) ((2.00T_ATV::${ANDROID_APP_VERSION}::${ANDROID_BUILD_FLAVOR}::${SUBSCRIBER_TYPE}))`;
const UA_SCHEDULE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const UA_SSO = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const AUTH_EXPIRY_MARGIN_SECONDS = 300;
const AUTH_PROACTIVE_REFRESH_MS = 6 * 60 * 60_000;

const DEFAULT_QUERY_URL = 'https://prod.dcm.telekom-dienste.de/v1/settings/{configGroupId}/manifest';
const DEFAULT_TAA_URL = 'https://gateway-de-proxy.tv.yo-digital.com/de-idm/P/onboarding/login';
const DEFAULT_QR_URL = 'https://wcps.tvhubs.ng.telekom.net/caas/default/v1/remoteLogin/{code}';
const DEFAULT_LICENSE_RIGHTS_URL = 'https://license.entitlement.theplatform.eu/license/web/ContentAccessRules/getApplicableDistributionRights';
const DEFAULT_SELECTOR_URL = 'https://link.api.eu.theplatform.com/s/';
const DEFAULT_WIDEVINE_URL = 'https://widevine.entitlement.theplatform.eu/wv/web/ModularDrm/getRawWidevineLicense';
const DEFAULT_ACCOUNT_URI = 'http://access.auth.theplatform.com/data/Account/2709353023';

export interface Magenta2SessionSnapshot {
  email: string;
  refreshToken: string;
  kind?: string;
  deviceId?: string;
  sessionId?: string;
  yoRefreshToken?: string;
}

/** Persona- und Gerätekontext der bereits angemeldeten Live-TV-Session. */
export interface Magenta2LiveSession {
  personaToken: string;
  deviceId: string;
  sessionId: string;
}

export interface Magenta2DeviceLoginInfo {
  status: 'idle' | 'pending' | 'completed' | 'error' | 'expired';
  loginCode?: string;
  loginUrl?: string;
  expiresAt?: number;
  intervalMs?: number;
  message?: string;
}

export interface Magenta2Channel {
  cid: string;
  title: string;
  logoUrl: string | null;
  mpdUrl: string;
  releasePid: string;
  order: number;
  level: 'uhd' | 'hd' | 'sd';
}

interface HttpResult {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
}

interface Magenta2Config {
  sam3ClientId: string;
  taaUrl: string;
  qrCodeUrlTemplate: string;
  clientModel: string;
  deviceModel: string;
  entitlementRightsUrl: string;
  selectorUrl: string;
  entitledChannelsFeed: string;
  channelStationsFeed: string;
  schedulesFeed: string;
  accountPid: string;
  accountUri: string;
  locationId: string;
  widevineLicenseUrl: string;
  imageScaleBaseUrl: string;
  imageScaleCallParameter: string;
  specialRights: Record<string, { liveTv: boolean }>;
}

interface Magenta2Tokens {
  idmRefresh: string;
  yoAccess: string;
  yoRefresh: string;
  personaToken: string;
  personaJwt: string;
  personaExpiresAt: number;
  accountUri: string;
}

interface DeviceLoginState {
  status: 'pending' | 'completed' | 'error' | 'expired';
  loginCode: string;
  loginUrl: string;
  authReqId: string;
  authReqSec: string;
  intervalMs: number;
  expiresAt: number;
  nextPollAt: number;
  error?: string;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  form?: Record<string, string>;
  json?: unknown;
  signal?: AbortSignal;
}

function formHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'User-Agent': UA_SSO,
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
    ...extra,
  };
}

function dcmHeaders(sessionId: string): Record<string, string> {
  return {
    'User-Agent': UA_PLAIN,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'x-dt-session-id': sessionId,
    'x-dt-call-id': randomUUID(),
  };
}

function guestHeaders(deviceId: string, sessionId: string): Record<string, string> {
  return {
    'User-Agent': UA_SCHEDULE,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'x-dt-session-id': sessionId,
    'x-dt-call-id': randomUUID(),
    'x-dt-device-id': deviceId,
  };
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const decoded = Buffer.from(parts[1], 'base64url').toString('utf8');
    return asRecord(JSON.parse(decoded));
  } catch {
    return null;
  }
}

function firstString(record: Record<string, unknown> | null, keys: string[]): string | null {
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

function composePersonaToken(yoAccessToken: string, fallbackAccountUri: string): {
  personaToken: string;
  personaJwt: string;
  expiresAt: number;
  accountUri: string;
} {
  const claims = decodeJwtPayload(yoAccessToken);
  const personaJwt = firstString(claims, [
    'dc_cts_persona_token',
    'dc_cts_personaToken',
    'personaToken',
    'urn:telekom:ott:dc_cts_persona_token',
  ]);
  const accountUri = firstString(claims, [
    'dc_cts_account_uri',
    'accountUri',
    'urn:telekom:ott:dc_cts_account_uri',
    'mpxAccountUri',
  ]) ?? fallbackAccountUri;
  if (!personaJwt || !accountUri) {
    throw new AppError('PROTOCOL', 'Telekom hat kein MagentaTV-Profil-Token geliefert.', 502);
  }
  const personaClaims = decodeJwtPayload(personaJwt);
  const exp = Number(personaClaims?.exp ?? claims?.exp);
  const expiresAt = Number.isFinite(exp) && exp > 0 ? exp : Math.floor(Date.now() / 1000) + 3600;
  return {
    personaToken: Buffer.from(`${accountUri}:${personaJwt}`, 'utf8').toString('base64'),
    personaJwt,
    expiresAt,
    accountUri,
  };
}

function extractStationId(stationUri: unknown): string | null {
  const text = cleanString(stationUri);
  if (!text) return null;
  const match = /\/Station\/(\d+)/.exec(text) ?? /(\d+)$/.exec(text);
  return match?.[1] ?? null;
}

function parseStationSpecialRights(stationInfo: Record<string, unknown> | null): string | null {
  if (!stationInfo) return null;
  let clientData = stationInfo['dt$clientData'];
  if (typeof clientData === 'string') {
    try {
      clientData = JSON.parse(clientData);
    } catch {
      return null;
    }
  }
  return cleanString(asRecord(clientData)?.specialRightsProfile);
}

function resolveFeed(template: string | null | undefined, accountPid: string): string | null {
  const value = cleanString(template);
  if (!value) return null;
  return value.replaceAll('{MpxAccountPid}', accountPid);
}

function parseTimeSeconds(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.floor(value > 1_000_000_000_000 ? value / 1000 : value);
  }
  const text = cleanString(value);
  if (!text) return null;
  const numeric = Number(text);
  if (Number.isFinite(numeric)) return Math.floor(numeric > 1_000_000_000_000 ? numeric / 1000 : numeric);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

/**
 * MagentaTV-2.0-Client: Geräte-Login per Telekom-Backchannel/Login-Code,
 * Token-Kette (IDM → TAA → yo_digital → Persona) und thePlatform-APIs
 * für Sender, Streams (DASH/Widevine) und EPG.
 */
export class Magenta2Client {
  private readonly logger: Logger;
  private readonly loadSession?: () => Promise<Magenta2SessionSnapshot | null>;
  private readonly saveSession?: (session: Magenta2SessionSnapshot | null) => Promise<void>;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private deviceId: string;
  private sessionId: string;
  private config: Magenta2Config | null = null;
  private tokens: Magenta2Tokens | null = null;
  private channels = new Map<string, Magenta2Channel>();
  private deviceLogin: DeviceLoginState | null = null;
  private polling = false;
  private authPromise: Promise<Magenta2Tokens> | null = null;
  private lastAuthAt = 0;

  constructor(options: {
    logger: Logger;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    loadSession?: () => Promise<Magenta2SessionSnapshot | null>;
    saveSession?: (session: Magenta2SessionSnapshot | null) => Promise<void>;
    deviceId?: string;
    sessionId?: string;
  }) {
    this.logger = options.logger;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.loadSession = options.loadSession;
    this.saveSession = options.saveSession;
    this.deviceId = options.deviceId ?? randomUUID();
    this.sessionId = options.sessionId ?? randomUUID();
  }

  isAuthenticated(): boolean {
    return Boolean(this.tokens?.personaToken);
  }

  /** Stellt die Persona-Session bereit, die der VOD-Client für die Mediathek übernehmen kann. */
  async getLiveSession(): Promise<Magenta2LiveSession | null> {
    try {
      const tokens = await this.ensureAuthenticated();
      if (!tokens.personaToken) return null;
      return {
        personaToken: tokens.personaToken,
        deviceId: this.deviceId,
        sessionId: this.sessionId,
      };
    } catch (error) {
      if (error instanceof AppError && error.code === 'NOT_CONNECTED') return null;
      this.logger.warn('magenta2', `Live-TV-Session für die Mediathek nicht verfügbar: ${(error as Error).message}`);
      return null;
    }
  }

  async reset(): Promise<void> {
    this.resetInMemory();
    if (this.saveSession) await this.saveSession(null).catch(() => undefined);
  }

  /** Wie `reset()`, aber die gespeicherte Sitzung bleibt erhalten (Quellenwechsel). */
  resetInMemory(): void {
    this.tokens = null;
    this.channels.clear();
    this.deviceLogin = null;
    this.polling = false;
    this.authPromise = null;
    this.lastAuthAt = 0;
  }

  getDeviceLoginInfo(): Magenta2DeviceLoginInfo {
    const state = this.deviceLogin;
    if (!state) return { status: 'idle' };
    if (state.status === 'pending' && Date.now() >= state.expiresAt) {
      state.status = 'expired';
      state.error = 'Der Login-Code ist abgelaufen. Bitte einen neuen Code erzeugen.';
    }
    if (state.status === 'pending') {
      return {
        status: 'pending',
        loginCode: state.loginCode,
        loginUrl: state.loginUrl,
        expiresAt: state.expiresAt,
        intervalMs: state.intervalMs,
      };
    }
    if (state.status === 'completed') {
      return { status: 'completed' };
    }
    return {
      status: state.status,
      loginCode: state.loginCode,
      loginUrl: state.loginUrl,
      expiresAt: state.expiresAt,
      intervalMs: state.intervalMs,
      message: state.error,
    };
  }

  cancelDeviceLogin(): Magenta2DeviceLoginInfo {
    this.deviceLogin = null;
    return { status: 'idle' };
  }

  private async request(url: string, options: RequestOptions = {}): Promise<HttpResult> {
    const method = options.method ?? 'GET';
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let body: string | undefined;
    if (options.form) {
      body = new URLSearchParams(options.form).toString();
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (options.json !== undefined) {
      body = JSON.stringify(options.json);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: method === 'GET' ? undefined : body,
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new AppError('ABORTED', 'Der Vorgang wurde abgebrochen.', 499);
      this.logger.warn('magenta2', `Netzwerkfehler (${(error as Error).name}).`);
      throw new AppError('NETWORK', 'MagentaTV ist derzeit nicht erreichbar. Bitte Netzwerk prüfen.', 502, true);
    }
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { status: response.status, headers: response.headers, text, json };
  }

  private async ensureConfig(signal?: AbortSignal): Promise<Magenta2Config> {
    if (this.config) return this.config;
    const bootstrapParams = new URLSearchParams({
      deviceId: this.deviceId,
      portal: 'release',
      subscriberType: SUBSCRIBER_TYPE,
      $redirect: 'false',
      sid: this.sessionId,
      applicationModel: APPLICATION_MODEL,
      version: ANDROID_APP_VERSION,
    });
    const bootstrapResponse = await this.request(
      `${DCM_BASE}/${CONFIG_GROUP}/bootstrap?${bootstrapParams.toString()}`,
      { headers: dcmHeaders(this.sessionId), signal },
    );
    if (bootstrapResponse.status < 200 || bootstrapResponse.status >= 300) {
      throw new AppError('UPSTREAM', 'MagentaTV-Konfiguration ist derzeit nicht erreichbar.', 502, true);
    }
    const bootstrapDoc = asRecord(bootstrapResponse.json) ?? {};
    const baseSettings = asRecord(bootstrapDoc.baseSettings) ?? {};
    const dcm = asRecord(bootstrapDoc.dcm) ?? {};
    const clientModel = cleanString(baseSettings.clientModel);
    const deviceModel = cleanString(baseSettings.deviceModel);
    const sam3ClientId = cleanString(baseSettings.sam3ClientId) ?? DEVICE_CLIENT_ID;
    if (!clientModel || !deviceModel) {
      throw new AppError('PROTOCOL', 'MagentaTV-Konfiguration ist unvollständig.', 502);
    }

    const manifestBase = cleanString(dcm.manifestBaseUrl) ?? DEFAULT_QUERY_URL;
    const manifestUrl = manifestBase.replace('{configGroupId}', CONFIG_GROUP);
    const manifestParams = new URLSearchParams({
      deviceId: this.deviceId,
      portal: 'release',
      subscriberType: SUBSCRIBER_TYPE,
      $redirect: 'false',
      sid: this.sessionId,
      deviceModel,
      applicationModel: APPLICATION_MODEL,
      version: ANDROID_APP_VERSION,
      apiLevel: ANDROID_API_LEVEL,
      userType: 'normal',
    });
    const manifestResponse = await this.request(`${manifestUrl}?${manifestParams.toString()}`, {
      headers: dcmHeaders(this.sessionId),
      signal,
    });
    if (manifestResponse.status < 200 || manifestResponse.status >= 300) {
      throw new AppError('UPSTREAM', 'MagentaTV-Konfiguration ist derzeit nicht erreichbar.', 502, true);
    }
    const manifestDoc = asRecord(manifestResponse.json) ?? {};
    const mpx = asRecord(manifestDoc.mpx) ?? {};
    const feeds = asRecord(mpx.feeds) ?? {};
    const accountPid = cleanString(mpx.accountPid) ?? 'mdeprod';

    let accountUri = cleanString(mpx.accountUri);
    if (!accountUri) {
      const pvrBase = cleanString(mpx.pvrBaseUrl);
      const accountId = pvrBase ? pvrBase.replace(/\/+$/, '').split('/').pop() : undefined;
      if (accountId && /^\d+$/.test(accountId)) {
        accountUri = `http://access.auth.theplatform.com/data/Account/${accountId}`;
      }
    }
    if (!accountUri) {
      const programUri = cleanString(mpx.programGuidBaseUri);
      const match = programUri ? /\/guid\/(\d+)\//.exec(programUri) : null;
      if (match?.[1]) accountUri = `http://access.auth.theplatform.com/data/Account/${match[1]}`;
    }

    const livetvDrm = asRecord(asRecord(manifestDoc.livetv)?.drm) ?? {};
    const vodDrm = asRecord(asRecord(manifestDoc.vod)?.drm) ?? {};
    const ngiss = asRecord(manifestDoc.ngiss) ?? {};
    const specialRights: Record<string, { liveTv: boolean }> = {};
    const rightsEntries = Array.isArray(asRecord(mpx.specialRightsProfiles)?.clientData)
      ? (asRecord(mpx.specialRightsProfiles)!.clientData as unknown[])
      : [];
    for (const entry of rightsEntries) {
      const rule = asRecord(entry);
      const name = cleanString(rule?.name);
      if (!name) continue;
      const liveOption = asRecord(rule?.liveTv)?.liveTvOption;
      specialRights[name] = { liveTv: liveOption === true };
    }

    const entitledFeed = resolveFeed(cleanString(feeds.entitledChannelsFeed), accountPid)
      ?? `https://feed.entertainment.tv.theplatform.eu/f/${accountPid}/${accountPid}-entitled-channels`;
    const stationsFeed = resolveFeed(cleanString(feeds.allChannelStationsFeed), accountPid)
      ?? `https://feed.entertainment.tv.theplatform.eu/f/${accountPid}/${accountPid}-channel-stations-main`;
    const schedulesFeed = resolveFeed(cleanString(feeds.allChannelSchedulesFeed), accountPid)
      ?? `https://feed.entertainment.tv.theplatform.eu/f/${accountPid}/${accountPid}-all-channel-schedules`;

    this.config = {
      sam3ClientId,
      taaUrl: cleanString(baseSettings.taaUrl) ?? DEFAULT_TAA_URL,
      qrCodeUrlTemplate: cleanString(baseSettings.loginQrCodeUrl) ?? DEFAULT_QR_URL,
      clientModel,
      deviceModel,
      entitlementRightsUrl: cleanString(mpx.basicUrlGetApplicableDistributionRights) ?? DEFAULT_LICENSE_RIGHTS_URL,
      selectorUrl: cleanString(mpx.basicUrlSelectorService) ?? DEFAULT_SELECTOR_URL,
      entitledChannelsFeed: entitledFeed,
      channelStationsFeed: stationsFeed,
      schedulesFeed,
      accountPid,
      accountUri: accountUri ?? DEFAULT_ACCOUNT_URI,
      locationId: cleanString(mpx.locationIdUri) ?? 'http://data.entertainment.tv.theplatform.eu/entertainment/data/Location/245991976396',
      widevineLicenseUrl: cleanString(livetvDrm.widevineLicenseAcquisitionUrl)
        ?? cleanString(vodDrm.widevineLicenseAcquisitionUrl)
        ?? DEFAULT_WIDEVINE_URL,
      imageScaleBaseUrl: cleanString(ngiss.basicUrl) ?? 'https://ngiss.t-online.de/',
      imageScaleCallParameter: cleanString(ngiss.callParameter) ?? 'client=ftp22',
      specialRights,
    };
    this.logger.info('magenta2', 'MagentaTV-2.0-Konfiguration geladen.');
    return this.config;
  }

  private async saveStoredSession(): Promise<void> {
    if (!this.saveSession || !this.tokens) return;
    try {
      await this.saveSession({
        email: 'MagentaTV',
        refreshToken: this.tokens.idmRefresh,
        kind: 'magenta2',
        deviceId: this.deviceId,
        sessionId: this.sessionId,
        yoRefreshToken: this.tokens.yoRefresh,
      });
    } catch {
      this.logger.warn('magenta2', 'MagentaTV-Sitzung konnte nicht gespeichert werden.');
    }
  }

  private async exchangeRefreshToken(refreshToken: string, scope: string, signal?: AbortSignal): Promise<{ accessToken: string; refreshToken: string }> {
    const config = await this.ensureConfig(signal);
    const response = await this.request(OIDC_TOKEN_URL, {
      method: 'POST',
      signal,
      headers: formHeaders(),
      form: {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        scope: `${scope} offline_access`,
        client_id: config.sam3ClientId,
      },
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

  private async requestYoDigital(taaToken: string, signal?: AbortSignal): Promise<{ accessToken: string; refreshToken: string }> {
    const config = await this.ensureConfig(signal);
    const keyValue = [
      'TDGIDM',
      ANDROID_APP_VERSION,
      'TokenChannelParams(id=Tv)',
      `TokenDeviceParams(id=${this.deviceId}, model=${ANDROID_DEVICE_NAME}, os=API level ${ANDROID_API_LEVEL})`,
      'DE',
      'telekom',
    ].join('/');
    const response = await this.request(config.taaUrl, {
      method: 'POST',
      signal,
      headers: {
        requestId: randomUUID(),
        'User-Agent': UA_PLAIN,
        'Content-Type': 'application/json; charset=UTF-8',
        cid: `${this.sessionId}::${randomUUID()}`,
      },
      json: {
        keyValue,
        accessToken: taaToken,
        accessTokenSource: 'TDGIDM',
        appVersion: ANDROID_APP_VERSION,
        channel: { id: 'Tv' },
        device: { id: this.deviceId, model: ANDROID_DEVICE_NAME, os: `API level ${ANDROID_API_LEVEL}` },
        natco: 'DE',
        type: 'telekom',
      },
    });
    const doc = asRecord(response.json);
    const accessToken = cleanString(doc?.accessToken) ?? cleanString(doc?.access_token);
    const refreshToken = cleanString(doc?.refreshToken) ?? cleanString(doc?.refresh_token);
    if (response.status < 200 || response.status >= 300 || !accessToken || !refreshToken) {
      if (doc?.deviceLimitExceed === true || doc?.deviceLimitExceeded === true) {
        throw new AppError('DEVICE_LIMIT', 'Telekom meldet das Gerätelimit für MagentaTV. Bitte ein Gerät im Konto entfernen.', 409);
      }
      throw new AppError('UPSTREAM', 'MagentaTV-Anmeldung konnte nicht abgeschlossen werden.', 502, true);
    }
    return { accessToken, refreshToken };
  }

  private async completeFromIdmRefresh(idmRefreshToken: string, signal?: AbortSignal): Promise<void> {
    const config = await this.ensureConfig(signal);
    const taa = await this.exchangeRefreshToken(idmRefreshToken, 'taa', signal);
    if (this.tokens) this.tokens.idmRefresh = taa.refreshToken;
    if (taa.refreshToken !== idmRefreshToken && this.saveSession) {
      // Rotiertes Refresh-Token sofort sichern, falls der weitere Token-Schritt temporär fehlschlägt.
      await this.saveSession({
        email: 'MagentaTV',
        refreshToken: taa.refreshToken,
        kind: 'magenta2',
        deviceId: this.deviceId,
        sessionId: this.sessionId,
        yoRefreshToken: this.tokens?.yoRefresh,
      }).catch(() => this.logger.warn('magenta2', 'MagentaTV-Sitzung konnte nicht gespeichert werden.'));
    }
    const yo = await this.requestYoDigital(taa.accessToken, signal);
    const persona = composePersonaToken(yo.accessToken, config.accountUri);
    this.tokens = {
      idmRefresh: taa.refreshToken,
      yoAccess: yo.accessToken,
      yoRefresh: yo.refreshToken,
      personaToken: persona.personaToken,
      personaJwt: persona.personaJwt,
      personaExpiresAt: persona.expiresAt,
      accountUri: persona.accountUri,
    };
    this.lastAuthAt = Date.now();
    await this.saveStoredSession();
  }

  async loginWithStoredSession(signal?: AbortSignal): Promise<boolean> {
    if (!this.loadSession) return false;
    const stored = await this.loadSession().catch(() => null);
    if (!stored || stored.kind !== 'magenta2' || !stored.refreshToken) return false;
    if (stored.deviceId) this.deviceId = stored.deviceId;
    if (stored.sessionId) this.sessionId = stored.sessionId;
    this.config = null;
    this.tokens = null;
    try {
      await this.completeFromIdmRefresh(stored.refreshToken, signal);
      this.logger.info('magenta2', 'Anmeldung über gespeicherte MagentaTV-Sitzung erfolgreich.');
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === 'REFRESH_REJECTED') {
        this.logger.info('magenta2', 'Gespeicherte Sitzung abgelaufen; neuer Geräte-Login erforderlich.');
        if (this.saveSession) await this.saveSession(null).catch(() => undefined);
        throw new AppError('AUTH_EXPIRED', 'Die MagentaTV-Sitzung ist abgelaufen. Bitte in den Einstellungen neu per Telekom-Gerätecode anmelden.', 401);
      }
      throw error;
    }
  }

  private async refreshAuthenticated(signal?: AbortSignal): Promise<Magenta2Tokens> {
    const refreshToken = this.tokens?.idmRefresh;
    try {
      if (refreshToken) {
        await this.completeFromIdmRefresh(refreshToken, signal);
        this.logger.info('magenta2', 'MagentaTV-Sitzung erneuert.');
        return this.tokens!;
      }
      if (await this.loginWithStoredSession(signal)) return this.tokens!;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'REFRESH_REJECTED' || code === 'AUTH_EXPIRED') {
        this.tokens = null;
        if (this.saveSession) await this.saveSession(null).catch(() => undefined);
        throw new AppError('AUTH_EXPIRED', 'Die MagentaTV-Sitzung ist abgelaufen. Bitte in den Einstellungen neu per Telekom-Gerätecode anmelden.', 401);
      }
      throw error;
    }
    throw new AppError('NOT_CONNECTED', 'MagentaTV ist nicht angemeldet. Bitte per Telekom-Gerätecode anmelden.', 409);
  }

  private async ensureAuthenticated(signal?: AbortSignal, forceRefresh = false): Promise<Magenta2Tokens> {
    if (!forceRefresh && this.tokens && Date.now() / 1000 < this.tokens.personaExpiresAt - AUTH_EXPIRY_MARGIN_SECONDS) {
      return this.tokens;
    }
    if (!this.authPromise) {
      this.authPromise = this.refreshAuthenticated(signal).finally(() => {
        this.authPromise = null;
      });
    }
    return this.authPromise;
  }

  /** Hält die Sitzung im Hintergrund frisch und erneuert sie rechtzeitig vor Ablauf. */
  async ensureSessionFresh(signal?: AbortSignal): Promise<void> {
    const now = Date.now();
    const expiresSoon = !this.tokens || now / 1000 >= this.tokens.personaExpiresAt - AUTH_EXPIRY_MARGIN_SECONDS;
    const stale = now - this.lastAuthAt >= AUTH_PROACTIVE_REFRESH_MS;
    if (expiresSoon || stale) {
      await this.ensureAuthenticated(signal, true);
    }
  }

  async startDeviceLogin(signal?: AbortSignal): Promise<Magenta2DeviceLoginInfo> {
    this.deviceLogin = null;
    let clientId = DEVICE_CLIENT_ID;
    try {
      const config = await this.ensureConfig(signal);
      clientId = config.sam3ClientId;
    } catch {
      this.logger.warn('magenta2', 'Konfiguration für Geräte-Login nicht verfügbar; nutze Standard-Client.');
    }

    const response = await this.request(BC_AUTH_START_URL, {
      method: 'POST',
      signal,
      headers: formHeaders({ 'User-Agent': UA_PLAIN }),
      form: { client_id: clientId, scope: 'tvhubs offline_access' },
    });
    const doc = asRecord(response.json);
    const loginCode = cleanString(doc?.initial_login_code);
    const authReqId = cleanString(doc?.auth_req_id);
    const authReqSec = cleanString(doc?.auth_req_sec);
    if (response.status < 200 || response.status >= 300 || !loginCode || !authReqId || !authReqSec) {
      throw new AppError('UPSTREAM', 'Telekom-Login-Code konnte nicht erzeugt werden.', 502, true);
    }
    const intervalSeconds = Math.max(5, Number(doc?.interval) || 10);
    const expiresSeconds = Math.max(30, Number(doc?.expires_in) || 300);
    const now = Date.now();
    this.deviceLogin = {
      status: 'pending',
      loginCode,
      loginUrl: `https://telekom.de/tv-login?login_code=${encodeURIComponent(loginCode)}`,
      authReqId,
      authReqSec,
      intervalMs: intervalSeconds * 1000,
      expiresAt: now + expiresSeconds * 1000,
      nextPollAt: now,
    };
    this.logger.info('magenta2', `Geräte-Login gestartet (Code ${loginCode}, gültig ${expiresSeconds}s).`);
    return this.getDeviceLoginInfo();
  }

  async pollDeviceLogin(signal?: AbortSignal): Promise<Magenta2DeviceLoginInfo> {
    const state = this.deviceLogin;
    if (!state) return { status: 'idle' };
    const current = this.getDeviceLoginInfo();
    if (current.status !== 'pending') return current;
    if (this.polling) return current;
    const now = Date.now();
    if (now < state.nextPollAt) return current;
    state.nextPollAt = now + state.intervalMs;
    this.polling = true;
    try {
      let clientId = DEVICE_CLIENT_ID;
      try {
        clientId = (await this.ensureConfig(signal)).sam3ClientId;
      } catch {
        // Standard-Client-ID verwenden.
      }
      const response = await this.request(OIDC_TOKEN_URL, {
        method: 'POST',
        signal,
        headers: formHeaders({ 'User-Agent': UA_PLAIN }),
        form: {
          client_id: clientId,
          grant_type: REMOTE_LOGIN_GRANT,
          auth_req_id: state.authReqId,
          auth_req_sec: state.authReqSec,
        },
      });
      if (response.status === 202) {
        return this.getDeviceLoginInfo();
      }
      if (response.status === 200) {
        const doc = asRecord(response.json);
        const refreshToken = cleanString(doc?.refresh_token);
        if (!refreshToken) {
          state.status = 'error';
          state.error = 'Telekom hat kein gültiges Token geliefert.';
          return this.getDeviceLoginInfo();
        }
        try {
          await this.completeFromIdmRefresh(refreshToken, signal);
          state.status = 'completed';
          this.logger.info('magenta2', 'Geräte-Login erfolgreich bestätigt.');
        } catch (error) {
          state.status = 'error';
          state.error = error instanceof AppError ? error.message : 'MagentaTV-Anmeldung konnte nicht abgeschlossen werden.';
          this.logger.warn('magenta2', `Geräte-Login fehlgeschlagen: ${state.error}`);
        }
        return this.getDeviceLoginInfo();
      }
      const doc = asRecord(response.json);
      const description = cleanString(doc?.error_description) ?? cleanString(doc?.error);
      if (response.status === 400 && /authorization_pending|slow_down/i.test(description ?? cleanString(doc?.error) ?? '')) {
        return this.getDeviceLoginInfo();
      }
      state.status = 'error';
      state.error = description ?? `Telekom-Login-Code wurde nicht akzeptiert (HTTP ${response.status}).`;
      return this.getDeviceLoginInfo();
    } catch (error) {
      if (error instanceof AppError && error.code === 'NETWORK') {
        // Bei temporären Netzwerkfehlern weiter versuchen.
        return this.getDeviceLoginInfo();
      }
      state.status = 'error';
      state.error = error instanceof AppError ? error.message : 'Telekom-Login-Code konnte nicht geprüft werden.';
      return this.getDeviceLoginInfo();
    } finally {
      this.polling = false;
    }
  }

  private async fetchDistributionRights(tokens: Magenta2Tokens, signal?: AbortSignal): Promise<string[]> {
    const config = await this.ensureConfig(signal);
    const params = new URLSearchParams({
      form: 'json',
      schema: '1.2',
      cid: `${this.sessionId}::${randomUUID()}`,
    });
    const response = await this.request(`${config.entitlementRightsUrl}?${params.toString()}`, {
      signal,
      headers: {
        'User-Agent': UA_SUBSCRIBER,
        Accept: 'application/json',
        Authorization: `Basic ${tokens.personaToken}`,
        Origin: 'https://www.magenta.tv',
        Referer: 'https://www.magenta.tv/',
      },
    });
    if (response.status < 200 || response.status >= 300) return [];
    const doc = asRecord(response.json);
    const rights = doc?.getApplicableDistributionRightsResponse;
    return Array.isArray(rights) ? rights.map((entry) => cleanString(entry)).filter((entry): entry is string => Boolean(entry)) : [];
  }

  private async fetchEntitledChannels(
    config: Magenta2Config,
    rights: string[],
    signal?: AbortSignal,
  ): Promise<Magenta2Channel[]> {
    const feedBase = config.entitledChannelsFeed.replace(/([?&])byDistributionRightId=[^&]*/gi, '$1').replace(/[?&]$/, '');
    const rightsParam = rights.length > 0 ? rights.join('|') : null;
    const entries: unknown[] = [];
    const pageSize = 100;
    for (let page = 0; page < 20; page += 1) {
      const start = 1 + page * pageSize;
      const params = new URLSearchParams({
        range: `${start}-${start + pageSize - 1}`,
        cid: `${this.sessionId}::${randomUUID()}`,
      });
      if (rightsParam) params.set('byDistributionRightId', rightsParam);
      const sep = feedBase.includes('?') ? '&' : '?';
      const response = await this.request(`${feedBase}${sep}${params.toString()}`, {
        signal,
        headers: { 'User-Agent': UA_SUBSCRIBER, Accept: 'application/json' },
      });
      if (response.status < 200 || response.status >= 300) {
        if (entries.length > 0) break;
        throw new AppError('UPSTREAM', 'MagentaTV-Senderliste konnte nicht geladen werden.', 502, true);
      }
      const pageEntries = Array.isArray(asRecord(response.json)?.entries)
        ? (asRecord(response.json)!.entries as unknown[])
        : [];
      entries.push(...pageEntries);
      if (pageEntries.length < pageSize) break;
    }

    const channels: Magenta2Channel[] = [];
    for (const entry of entries) {
      const record = asRecord(entry);
      if (!record) continue;
      const listings = Array.isArray(record.listings) ? record.listings : [];
      const stationId = extractStationId(asRecord(listings[0])?.stationId);
      if (!stationId) continue;
      const media = Array.isArray(record.media) ? record.media : [];
      const contentItems = Array.isArray(asRecord(media[0])?.content) ? (asRecord(media[0])!.content as unknown[]) : [];
      let mpdUrl = '';
      let releasePid = '';
      for (const item of contentItems) {
        const content = asRecord(item);
        if (!content) continue;
        const format = cleanString(content.format);
        const streamingUrl = cleanString(content.streamingUrl);
        const releases = Array.isArray(content.releases) ? content.releases : [];
        const pid = cleanString(asRecord(releases[0])?.pid);
        if (format === 'MPEG-DASH' && streamingUrl) {
          mpdUrl = streamingUrl;
          releasePid = pid ?? '';
        }
      }
      if (!mpdUrl || !releasePid) continue;
      const channelNumberRaw = record['dt$channelNumber'];
      const order = typeof channelNumberRaw === 'number' && Number.isFinite(channelNumberRaw)
        ? channelNumberRaw
        : Number(channelNumberRaw) || Number.MAX_SAFE_INTEGER;
      channels.push({
        cid: stationId,
        title: stationId,
        logoUrl: null,
        mpdUrl,
        releasePid,
        order,
        level: 'hd',
      });
    }
    return channels;
  }

  private buildScaledImageUrl(originalUrl: string | null, config: Magenta2Config, width = 120, height = 42): string | null {
    if (!originalUrl) return null;
    try {
      const base = `${config.imageScaleBaseUrl.replace(/\/+$/, '')}/iss`;
      if (originalUrl.startsWith(`${base}?`)) return originalUrl;
      const params = new URLSearchParams(config.imageScaleCallParameter);
      params.set('x', String(width));
      params.set('y', String(height));
      params.set('ar', 'keep');
      params.set('src', originalUrl);
      return `${base}?${params.toString()}`;
    } catch {
      return originalUrl;
    }
  }

  private async fetchStationMetadata(
    config: Magenta2Config,
    signal?: AbortSignal,
  ): Promise<Record<string, { title: string; logoUrl: string | null; channelNumber: number | null; quality: string | null; specialRightsProfile: string | null }>> {
    const metadata: Record<string, { title: string; logoUrl: string | null; channelNumber: number | null; quality: string | null; specialRightsProfile: string | null }> = {};
    const pageSize = 1000;
    for (let page = 0; page < 5; page += 1) {
      const start = 1 + page * pageSize;
      const sep = config.channelStationsFeed.includes('?') ? '&' : '?';
      const url = `${config.channelStationsFeed}${sep}lang=short-de&sort=dt%24displayChannelNumber&range=${start}-${start + pageSize - 1}`;
      let response: HttpResult;
      try {
        response = await this.request(url, {
          signal,
          headers: { 'User-Agent': UA_PLAIN, Accept: 'application/json', 'Content-Type': 'application/json' },
        });
      } catch {
        break;
      }
      if (response.status < 200 || response.status >= 300) break;
      const entries = Array.isArray(asRecord(response.json)?.entries)
        ? (asRecord(response.json)!.entries as unknown[])
        : [];
      for (const entry of entries) {
        const record = asRecord(entry);
        const stations = asRecord(record?.stations);
        if (!record || !stations) continue;
        const stationUri = Object.keys(stations)[0];
        if (!stationUri) continue;
        const stationInfo = asRecord(stations[stationUri]);
        const stationId = extractStationId(stationUri);
        if (!stationInfo || !stationId) continue;
        const title = (cleanString(stationInfo.title) ?? cleanString(record.title) ?? stationId).replace(/ - Main$/, '');
        const thumbnails = asRecord(stationInfo.thumbnails);
        const originalLogoUrl = cleanString(asRecord(thumbnails?.stationLogo)?.url)
          ?? cleanString(asRecord(thumbnails?.stationLogoColored)?.url)
          ?? null;
        const logoUrl = this.buildScaledImageUrl(originalLogoUrl, config);
        const channelNumberRaw = stationInfo['dt$displayChannelNumber'] ?? record['dt$displayChannelNumber'];
        const channelNumber = Number(channelNumberRaw);
        metadata[stationId] = {
          title,
          logoUrl,
          channelNumber: Number.isFinite(channelNumber) ? channelNumber : null,
          quality: cleanString(stationInfo['dt$quality']),
          specialRightsProfile: parseStationSpecialRights(stationInfo),
        };
      }
      if (entries.length < pageSize) break;
    }
    return metadata;
  }

  async fetchChannels(signal?: AbortSignal): Promise<Magenta2Channel[]> {
    const tokens = await this.ensureAuthenticated(signal);
    const config = await this.ensureConfig(signal);
    const rights = await this.fetchDistributionRights(tokens, signal);
    let feedChannels: Magenta2Channel[];
    try {
      feedChannels = await this.fetchEntitledChannels(config, rights, signal);
    } catch (error) {
      if (rights.length === 0) throw error;
      feedChannels = await this.fetchEntitledChannels(config, [], signal);
    }
    if (feedChannels.length === 0 && rights.length > 0) {
      feedChannels = await this.fetchEntitledChannels(config, [], signal);
    }
    const metadata = await this.fetchStationMetadata(config, signal);
    const qualityRank = (quality: string | null | undefined): number => {
      const value = (quality ?? '').toUpperCase();
      return value === 'UHD' ? 3 : value === 'HD' ? 2 : value === 'SD' ? 1 : 0;
    };
    const byKey = new Map<string, Magenta2Channel>();
    for (const channel of feedChannels) {
      const meta = metadata[channel.cid];
      if (meta?.specialRightsProfile) {
        const rule = config.specialRights[meta.specialRightsProfile];
        if (rule && !rule.liveTv) continue;
      }
      const title = meta?.title ?? channel.title;
      const quality = meta?.quality ?? null;
      const level: Magenta2Channel['level'] = quality?.toUpperCase() === 'UHD'
        ? 'uhd'
        : quality?.toUpperCase() === 'SD'
          ? 'sd'
          : 'hd';
      const candidate: Magenta2Channel = {
        ...channel,
        title,
        logoUrl: meta?.logoUrl ?? null,
        order: meta?.channelNumber ?? channel.order,
        level,
      };
      const key = meta?.channelNumber != null ? `n:${meta.channelNumber}` : `t:${title.toLowerCase()}`;
      const existing = byKey.get(key);
      if (existing) {
        if (qualityRank(quality) > qualityRank(existing.level)) byKey.set(key, candidate);
        continue;
      }
      byKey.set(key, candidate);
    }
    const merged = [...byKey.values()];
    merged.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'de'));
    this.channels = new Map(merged.map((channel) => [channel.cid, channel]));
    this.logger.info('magenta2', `${merged.length} Sender geladen.`);
    return merged;
  }

  getChannel(cid: string): Magenta2Channel | undefined {
    return this.channels.get(cid);
  }

  async ensureChannels(signal?: AbortSignal): Promise<void> {
    if (this.channels.size === 0) await this.fetchChannels(signal);
  }

  async resolveStream(cid: string, signal?: AbortSignal): Promise<{ url: string; licenseUrl: string; headers: Record<string, string> }> {
    const tokens = await this.ensureAuthenticated(signal);
    let channel = this.channels.get(cid);
    if (!channel) {
      await this.ensureChannels(signal);
      channel = this.channels.get(cid);
    }
    if (!channel) throw new AppError('STREAM_UNAVAILABLE', 'Sender ist nicht in der MagentaTV-Liste.', 503);
    const config = await this.ensureConfig(signal);
    const licenceUrl = `${config.widevineLicenseUrl}?schema=1.0&releasePid=${encodeURIComponent(channel.releasePid)}&token=${encodeURIComponent(tokens.personaJwt)}&account=${encodeURIComponent(tokens.accountUri)}`;
    return {
      url: channel.mpdUrl,
      licenseUrl: licenceUrl,
      headers: {
        'User-Agent': UA_SUBSCRIBER,
        CID: `${this.sessionId}::${randomUUID()}`,
      },
    };
  }

  async fetchGuide(start: number, end: number, signal?: AbortSignal): Promise<Record<string, RawProgram[]>> {
    if (this.channels.size === 0) return {};
    const config = await this.ensureConfig(signal);
    const fromIso = new Date(start * 1000).toISOString();
    const toIso = new Date(end * 1000).toISOString();
    const fields = [
      'listings.guid',
      'listings.stationId',
      'listings.program.guid',
      'listings.program.title',
      'listings.program.description',
      'listings.program.secondaryTitle',
      'listings.startTime',
      'listings.endTime',
    ].join(',');
    const entries: unknown[] = [];
    const pageSize = 200;
    for (let page = 0; page < 15; page += 1) {
      const startIndex = 1 + page * pageSize;
      const params = new URLSearchParams({
        byListingTime: `${fromIso}~${toIso}`,
        byLocationId: config.locationId,
        fields,
        range: `${startIndex}-${startIndex + pageSize - 1}`,
        cid: randomUUID(),
      });
      const sep = config.schedulesFeed.includes('?') ? '&' : '?';
      let response: HttpResult;
      try {
        response = await this.request(`${config.schedulesFeed}${sep}${params.toString()}`, {
          signal,
          headers: guestHeaders(this.deviceId, this.sessionId),
        });
      } catch {
        break;
      }
      if (response.status < 200 || response.status >= 300) break;
      const pageEntries = Array.isArray(asRecord(response.json)?.entries)
        ? (asRecord(response.json)!.entries as unknown[])
        : [];
      entries.push(...pageEntries);
      if (pageEntries.length < pageSize) break;
    }

    const result: Record<string, RawProgram[]> = {};
    const known = new Set(this.channels.keys());
    for (const entry of entries) {
      const listings = Array.isArray(asRecord(entry)?.listings) ? (asRecord(entry)!.listings as unknown[]) : [];
      for (const item of listings) {
        const listing = asRecord(item);
        if (!listing) continue;
        const channelId = extractStationId(listing.stationId);
        if (!channelId || !known.has(channelId)) continue;
        const startSeconds = parseTimeSeconds(listing.startTime);
        const stopSeconds = parseTimeSeconds(listing.endTime);
        if (startSeconds === null || stopSeconds === null || stopSeconds <= startSeconds) continue;
        if (stopSeconds <= start || startSeconds >= end) continue;
        const program = asRecord(listing.program) ?? {};
        const title = cleanString(program.title);
        if (!title) continue;
        const id = cleanString(program.guid) ?? cleanString(listing.guid) ?? `${channelId}:${startSeconds}`;
        const subtitle = cleanString(program.secondaryTitle);
        const description = cleanString(program.description);
        const list = result[channelId] ?? [];
        list.push({
          id,
          channelId,
          start: startSeconds,
          stop: stopSeconds,
          title,
          subtitle: subtitle || null,
          description: description || null,
          categories: [],
          genres: [],
          imageUrl: null,
          season: null,
          episode: null,
          ageRating: null,
        });
        result[channelId] = list;
      }
    }
    for (const list of Object.values(result)) {
      list.sort((a, b) => a.start - b.start);
    }
    return result;
  }
}
