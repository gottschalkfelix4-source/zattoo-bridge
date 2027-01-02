import type { Express, Request, Response } from 'express';
import type { ConfigStore } from '../config.js';
import { escapeXml } from '../epg/xmltv.js';
import type { ChannelsService } from '../services/channels-service.js';
import type { StreamService } from '../streaming/stream-service.js';
import type { TunerManager } from '../streaming/tuners.js';
import { getBaseUrl, joinUrl } from './base-url.js';

export interface HdhrRouteDeps {
  configStore: ConfigStore;
  channels: ChannelsService;
  tuners: TunerManager;
  streams: StreamService;
}

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
}

function parseChannelNumber(token: string): number | null {
  const normalized = token.trim().replace(/\.0+$/, '');
  if (!/^\d+$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * HDHomeRun-kompatible HTTP-Endpunkte. Clients wie Plex, Jellyfin und Emby
 * fragen discover.json, lineup_status.json und lineup.json ab und öffnen
 * anschließend die URL aus dem Lineup (/auto/v<GuideNumber>).
 */
export function registerHdhrRoutes(app: Express, deps: HdhrRouteDeps): void {
  const { configStore, channels, tuners, streams } = deps;

  app.get('/discover.json', (req, res) => {
    noStore(res);
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    res.json({
      FriendlyName: config.friendlyName,
      Manufacturer: 'Silicondust',
      // Bewusst KEIN "HDTC" (HDHomeRun EXTEND): Jellyfin erkennt daran
      // Hardware-Transcoding und würde sonst ?transcode=heavy anfragen sowie
      // Audio als AAC annehmen (führt bei E-AC3 zu Stille im Browser).
      ModelNumber: 'HDHR5-2US',
      FirmwareName: 'hdhomerun5_atsc',
      FirmwareVersion: '20240101',
      DeviceID: config.deviceId,
      DeviceAuth: config.deviceAuth,
      BaseURL: `${base}/`,
      LineupURL: joinUrl(base, 'lineup.json'),
      TunerCount: config.tunerCount,
    });
  });

  app.get('/lineup_status.json', (_req, res) => {
    noStore(res);
    res.json({
      ScanInProgress: 0,
      ScanPossible: 1,
      Source: 'Cable',
      SourceList: ['Cable'],
      ForceScan: 0,
    });
  });

  app.get('/lineup.json', (req, res) => {
    noStore(res);
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const lineup = channels.getEnabledChannels()
      .filter((channel) => channel.number !== null)
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0))
      .map((channel) => ({
        GuideNumber: String(channel.number),
        GuideName: channel.name,
        URL: joinUrl(base, `auto/v${channel.number}`),
        HD: channel.hd ? 1 : 0,
      }));
    res.json(lineup);
  });

  app.get('/lineup.xml', (req, res) => {
    noStore(res);
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const items = channels.getEnabledChannels()
      .filter((channel) => channel.number !== null)
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0))
      .map((channel) => [
        '  <Program>',
        `    <GuideNumber>${escapeXml(channel.number)}</GuideNumber>`,
        `    <GuideName>${escapeXml(channel.name)}</GuideName>`,
        channel.logoUrl ? `    <Icon>${escapeXml(channel.logoUrl)}</Icon>` : null,
        `    <URL>${escapeXml(joinUrl(base, `auto/v${channel.number}`))}</URL>`,
        '  </Program>',
      ].filter((line): line is string => line !== null).join('\n'));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Lineup>\n${items.join('\n')}\n</Lineup>\n`;
    res.type('application/xml; charset=utf-8').send(xml);
  });

  app.get('/device.xml', (req, res) => {
    noStore(res);
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<root xmlns="urn:schemas-upnp-org:device-1-0">',
      '  <specVersion><major>1</major><minor>0</minor></specVersion>',
      `  <URLBase>${escapeXml(base)}/</URLBase>`,
      '  <device>',
      '    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>',
      `    <friendlyName>${escapeXml(config.friendlyName)}</friendlyName>`,
      '    <manufacturer>Silicondust</manufacturer>',
      '    <manufacturerURL>https://www.silicondust.com/</manufacturerURL>',
      '    <modelName>HDHomeRun</modelName>',
      '    <modelNumber>HDHR5-2US</modelNumber>',
      `    <serialNumber>${escapeXml(config.deviceId)}</serialNumber>`,
      `    <UDN>uuid:${escapeXml(config.deviceId)}</UDN>`,
      '  </device>',
      '</root>',
      '',
    ].join('\n');
    res.type('application/xml; charset=utf-8').send(xml);
  });

  app.get(/^\/tuner(\d+)\/status$/, (req, res) => {
    noStore(res);
    const index = Number(req.params[0]);
    const active = tuners.list().find((entry) => entry.tuner === index);
    if (!Number.isInteger(index) || index < 0) {
      res.status(404).json({ error: 'Tuner nicht gefunden.' });
      return;
    }
    if (!active) {
      res.json({
        Resource: `tuner${index}`,
        VctNumber: '',
        VctName: '',
        Frequency: 0,
        Modulation: 'auto',
        Lock: 'none',
        Signal: 0,
        SymbolErrorQuality: 0,
        Streaming: 'inactive',
        Target: '',
        Channel: '',
        Name: '',
        Client: '',
        Program: '',
      });
      return;
    }
    const config = configStore.get();
    const base = getBaseUrl(req, config);
    res.json({
      Resource: `tuner${index}`,
      VctNumber: active.channelNumber !== null ? String(active.channelNumber) : '',
      VctName: active.channelName,
      Frequency: 0,
      Modulation: 'auto',
      Lock: 'none',
      Signal: 100,
      SymbolErrorQuality: 100,
      Streaming: 'active',
      Target: active.channelNumber !== null ? joinUrl(base, `auto/v${active.channelNumber}`) : '',
      Channel: active.channelNumber !== null ? String(active.channelNumber) : '',
      Name: active.channelName,
      Client: active.client,
      Program: active.channelName,
    });
  });

  app.get(/^\/tuner(\d+)\/vchannel$/, (req, res) => {
    noStore(res);
    const index = Number(req.params[0]);
    const active = tuners.list().find((entry) => entry.tuner === index);
    if (!active || active.channelNumber === null) {
      res.status(404).type('text/plain').send('not tuned\n');
      return;
    }
    res.type('text/plain').send(`${active.channelNumber}\n`);
  });

  async function handleTune(req: Request, res: Response, channelId: string | null, number: number | null): Promise<void> {
    const channel = channelId !== null ? channels.getChannelById(channelId) : number !== null ? channels.getChannelByNumber(number) : undefined;
    if (!channel || !channel.enabled || channel.number === null) {
      res.status(404).type('text/plain; charset=utf-8').send('Sender nicht gefunden oder nicht aktiviert.\n');
      return;
    }
    try {
      await streams.handle(req, res, channel);
    } catch {
      if (!res.headersSent) {
        res.status(500).type('text/plain; charset=utf-8').send('Interner Streaming-Fehler.\n');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  }

  app.get('/auto/:token', async (req, res) => {
    const token = String(req.params.token ?? '');
    if (!token.startsWith('v')) {
      res.status(404).type('text/plain; charset=utf-8').send('Ungültige Senderadresse.\n');
      return;
    }
    const number = parseChannelNumber(token.slice(1));
    if (number === null) {
      res.status(404).type('text/plain; charset=utf-8').send('Ungültige Senderadresse.\n');
      return;
    }
    await handleTune(req, res, null, number);
  });

  app.get('/stream/:id', async (req, res) => {
    const raw = String(req.params.id ?? '');
    const byId = channels.getChannelById(raw);
    if (byId) {
      await handleTune(req, res, raw, null);
      return;
    }
    const number = parseChannelNumber(raw);
    await handleTune(req, res, null, number);
  });

  function headResponse(req: Request, res: Response, channelId: string | null, number: number | null): void {
    const channel = channelId !== null ? channels.getChannelById(channelId) : number !== null ? channels.getChannelByNumber(number) : undefined;
    if (!channel || !channel.enabled || channel.number === null) {
      res.status(404).end();
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'no-store');
    res.end();
  }

  app.head('/auto/:token', (req, res) => {
    const token = String(req.params.token ?? '');
    const number = token.startsWith('v') ? parseChannelNumber(token.slice(1)) : null;
    headResponse(req, res, null, number);
  });

  app.head('/stream/:id', (req, res) => {
    const raw = String(req.params.id ?? '');
    headResponse(req, res, channels.getChannelById(raw) ? raw : null, parseChannelNumber(raw));
  });
}
