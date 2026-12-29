import { createHash, randomUUID } from 'node:crypto';
import type { Credentials, RawProgram } from '../domain/types.js';
import { AppError } from '../errors.js';
import type { Logger } from '../util/logger.js';
import { CookieJar } from './cookie-jar.js';
import { asRecord, cleanString } from './zattoo-mapper.js';

const MAGENTA_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36';
const IDM_CLIENT_ID = '10LIVESAM30000004901NGTVMAGENTA000000000';
const IDM_REDIRECT = 'https://web.magentatv.de/authn/idm';
const IDM_BASE = 'https://accounts.login.idm.telekom.com';
const EPG_BASE = 'https://api.prod.sngtv.magentatv.de/EPG/JSON/';
const FALLBACK_CHANNELS_URL = 'https://raw.githubusercontent.com/sunsettrack4/script.service.magentatv/master/channels.json';
const DEFAULT_LICENSE_URL = 'https://vmxdrmfklb1.sfm.t-online.de:8063/';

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
}

function decodeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseLoginInputs(html: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const name = /\bname=["']([^"']+)["']/i.exec(tag)?.[1];
    const value = /\bvalue=["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
    if (name && (name.toLowerCase().includes('xsrf') || name === 'tid')) {
      result[name] = decodeHtml(value);
    }
  }
  return result;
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
  private session: MagentaSession | null = null;
  private channels = new Map<string, MagentaChannel>();
  private fallbackMappings: Record<string, Record<string, string>> | null = null;

  constructor(private readonly options: { logger: Logger; timeoutMs?: number }) {
    this.logger = options.logger;
  }

  isAuthenticated(): boolean {
    return Boolean(this.session?.deviceId);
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
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    const cookie = jar.header();
    if (cookie) headers.Cookie = cookie;

    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;
    let currentHeaders = headers;

    for (let redirects = 0; redirects < 10; redirects += 1) {
      let response: Response;
      try {
        response = await fetch(currentUrl, {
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
      return { status: response.status, url: currentUrl, text, json, headers: response.headers };
    }
    throw new AppError('PROTOCOL', 'Zu viele Weiterleitungen bei der MagentaTV-Anmeldung.', 502);
  }

  async login(credentials: Credentials, signal?: AbortSignal): Promise<void> {
    const email = credentials.email.trim();
    const password = credentials.password;
    this.logger.info('magenta', 'Baue MagentaTV-Sitzung auf.');

    const idmJar = new CookieJar();
    const authUrl = `${IDM_BASE}/oauth2/auth?client_id=${IDM_CLIENT_ID}&redirect_uri=${encodeURIComponent(IDM_REDIRECT)}&response_type=code&scope=openid+offline_access`;
    const step1 = await this.request(idmJar, authUrl, { signal });
    if (step1.status < 200 || step1.status >= 300) {
      throw new AppError('UPSTREAM', 'Telekom-Login ist derzeit nicht erreichbar.', 502, true);
    }

    const values1 = parseLoginInputs(step1.text);
    const step2 = await this.request(idmJar, `${IDM_BASE}/factorx`, {
      method: 'POST',
      signal,
      form: { 'x-show-cancel': 'false', bdata: '', pw_usr: email, pw_submit: '', hidden_pwd: '', ...values1 },
    });
    if (step2.status < 200 || step2.status >= 300) {
      throw new AppError('AUTH_FAILED', 'Telekom-Login hat die E-Mail-Adresse nicht akzeptiert.', 401);
    }
    const values2 = parseLoginInputs(step2.text);
    const step3 = await this.request(idmJar, `${IDM_BASE}/factorx`, {
      method: 'POST',
      signal,
      form: { hidden_usr: email, bdata: '', pw_pwd: password, pw_submit: '', ...values2 },
    });
    let code: string | null = null;
    try {
      code = new URL(step3.url).searchParams.get('code');
    } catch {
      code = null;
    }
    if (step3.status < 200 || step3.status >= 300 || !code) {
      throw new AppError('AUTH_FAILED', 'E-Mail oder Passwort wurde von Telekom nicht akzeptiert (ggf. 2FA/Captcha aktiv).', 401);
    }

    const token1 = await this.request(idmJar, `${IDM_BASE}/oauth2/tokens`, {
      method: 'POST',
      signal,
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
    const token2 = await this.request(idmJar, `${IDM_BASE}/oauth2/tokens`, {
      method: 'POST',
      signal,
      form: { scope: 'ngtvepg', grant_type: 'refresh_token', refresh_token: refreshToken, client_id: IDM_CLIENT_ID },
    });
    const accessToken = cleanString(asRecord(token2.json)?.access_token);
    if (token2.status < 200 || token2.status >= 300 || !accessToken) {
      throw new AppError('PROTOCOL', 'Telekom hat kein Zugriffstoken geliefert.', 502);
    }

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
          csrfToken: cleanString(doc.csrfToken) ?? epgJar.get('CSRFSESSION') ?? null,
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
      const response = await fetch(FALLBACK_CHANNELS_URL, { signal: AbortSignal.timeout(15_000) });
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
