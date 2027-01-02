import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import {
  buildStaticDashManifest,
  DashManifestProxy,
  formatDashTemplate,
} from '../src/streaming/dash-manifest.js';
import { Logger } from '../src/util/logger.js';

const servers: http.Server[] = [];
const proxies: DashManifestProxy[] = [];

afterEach(async () => {
  for (const proxy of proxies.splice(0)) proxy.close();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function liveDurationMpd(astIso: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${astIso}" minimumUpdatePeriod="PT2S" minBufferTime="PT2S" timeShiftBufferDepth="PT59.52S" maxSegmentDuration="PT2.0S">
  <BaseURL>media/</BaseURL>
  <Period id="0" start="PT0S">
    <AdaptationSet id="0" contentType="video" mimeType="video/mp4">
      <Representation id="v0" bandwidth="600000" codecs="avc1.640028">
        <SegmentTemplate timescale="1000000" duration="2000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
      </Representation>
    </AdaptationSet>
    <AdaptationSet id="1" contentType="audio" mimeType="audio/mp4">
      <Representation id="a0" bandwidth="192000" codecs="ec-3">
        <SegmentTemplate timescale="1000000" duration="2000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
}

function liveTimelineMpd(astIso: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${astIso}" minimumUpdatePeriod="PT2S" timeShiftBufferDepth="PT30S">
  <Period id="0" start="PT0S">
    <AdaptationSet id="0" contentType="video" mimeType="video/mp4">
      <Representation id="v0" bandwidth="600000" codecs="avc1.640028">
        <SegmentTemplate timescale="1000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Time$.m4s" startNumber="1">
          <SegmentTimeline>
            <S t="0" d="2000000" r="4"/>
            <S d="2000000" r="2"/>
          </SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>
    <AdaptationSet id="1" contentType="audio" mimeType="audio/mp4">
      <Representation id="a0" bandwidth="128000" codecs="mp4a.40.2">
        <SegmentTemplate timescale="1000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Time$.m4s" startNumber="1">
          <SegmentTimeline>
            <S t="0" d="2000000" r="7"/>
          </SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
}

describe('buildStaticDashManifest', () => {
  it('wandelt ein Live-duration-Manifest in ein statisches, verankertes Fenster um', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now - 20_000).toISOString(); // 10 Segmente à 2 s verfügbar
    const result = buildStaticDashManifest(liveDurationMpd(ast), 'https://cdn.example/live/manifest.mpd', now, {
      localBase: 'http://127.0.0.1:9999/dash/token',
      futureSegments: 100,
      anchorBehind: 2,
    });
    expect(result).not.toBeNull();
    const { manifest, templates, audioCodecs, summary } = result!;
    // Live-Rand bei Segment 11, Anker 2 dahinter → Segment 9, verfügbar 9..11 (3), danach 100 Zukunft
    expect(manifest).toContain('<MPD');
    expect(manifest).toContain('type="static"');
    expect(manifest).not.toContain('minimumUpdatePeriod');
    expect(manifest).not.toContain('availabilityStartTime');
    expect(manifest).toContain('startNumber="9"');
    expect(manifest).toContain('<SegmentTimeline><S t="16000000" d="2000000" r="102"/></SegmentTimeline>');
    expect(manifest).toContain('media="http://127.0.0.1:9999/dash/token/seg/t0/$RepresentationID$/$Bandwidth$/$Number$/$Time$"');
    expect(manifest).toContain('initialization="http://127.0.0.1:9999/dash/token/init/t0/$RepresentationID$/$Bandwidth$"');
    expect(manifest).toContain('media="http://127.0.0.1:9999/dash/token/seg/t1/$RepresentationID$/$Bandwidth$/$Number$/$Time$"');
    expect(templates.size).toBe(2);
    const t0 = templates.get('t0')!;
    expect(t0.mediaTemplate).toBe('https://cdn.example/live/media/chunk-$RepresentationID$-$Number%05d$.m4s');
    expect(t0.durationSec).toBe(2);
    expect(audioCodecs).toEqual(['ec-3']);
    expect(summary).toMatchObject({ mode: 'static-live-proxy', segmentTemplates: 2, convertedTemplates: 2, futureSegments: 100 });
  });

  it('verankert bestehende SegmentTimelines (inkl. fortlaufendem t) hinter dem Live-Rand', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now).toISOString();
    const result = buildStaticDashManifest(liveTimelineMpd(ast), 'https://cdn.example/live/manifest.mpd', now, {
      localBase: 'http://127.0.0.1:9999/dash/token',
      futureSegments: 100,
      anchorBehind: 2,
    });
    expect(result).not.toBeNull();
    const { manifest, templates, summary } = result!;
    // 8 Segmente (t = 0,2,...,14 s); Anker Index 5 → t=10 s, startNumber 6; verfügbar 3 (10,12,14); Zukunft ab 16 s
    expect(manifest).toContain('startNumber="6"');
    expect(manifest).toContain('<SegmentTimeline><S t="10000000" d="2000000" r="2"/><S t="16000000" d="2000000" r="99"/></SegmentTimeline>');
    const t0 = templates.get('t0')!;
    expect(t0.mediaTemplate).toBe('https://cdn.example/live/chunk-$RepresentationID$-$Time$.m4s');
    expect(summary).toMatchObject({ segmentTimelines: 2, convertedTemplates: 0, anchoredSegments: 3 });
  });

  it('unterstützt XML-Namespace-Präfixe (mpd:) und Audio-Codec-Erkennung', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now - 6_000).toISOString();
    const xml = `<?xml version="1.0"?>
<mpd:MPD xmlns:mpd="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${ast}" timeShiftBufferDepth="PT30S">
  <mpd:Period start="PT0S">
    <mpd:AdaptationSet contentType="video" mimeType="video/mp4"><mpd:Representation id="v" bandwidth="1000" codecs="avc1.4d401f">
      <mpd:SegmentTemplate timescale="1000000" duration="2000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
    </mpd:Representation></mpd:AdaptationSet>
    <mpd:AdaptationSet contentType="audio" mimeType="audio/mp4"><mpd:Representation id="a" bandwidth="128000" codecs="ec-3">
      <mpd:SegmentTemplate timescale="1000000" duration="2000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
    </mpd:Representation></mpd:AdaptationSet>
  </mpd:Period>
</mpd:MPD>`;
    const result = buildStaticDashManifest(xml, 'https://cdn.example/live/manifest.mpd', now, {
      localBase: 'http://127.0.0.1:9999/dash/token',
      futureSegments: 50,
      anchorBehind: 2,
    });
    expect(result).not.toBeNull();
    expect(result!.manifest).toContain('<mpd:SegmentTimeline>');
    expect(result!.manifest).toContain('<mpd:S t=');
    expect(result!.manifest).toMatch(/type="static"/);
    expect(result!.audioCodecs).toEqual(['ec-3']);
  });

  it('gibt null zurück, wenn keine Live-Templates umwandelbar sind', () => {
    const xml = `<MPD type="static"><Period><AdaptationSet contentType="video"><Representation id="v"><SegmentTemplate media="x" duration="2"/></Representation></AdaptationSet></Period></MPD>`;
    expect(buildStaticDashManifest(xml, 'https://cdn.example/vod.mpd', Date.now(), { localBase: 'http://127.0.0.1:1/x' })).toBeNull();
    expect(buildStaticDashManifest('<html></html>', 'https://cdn.example/x', Date.now(), { localBase: 'http://127.0.0.1:1/x' })).toBeNull();
  });
});

describe('formatDashTemplate', () => {
  it('setzt DASH-Platzhalter inklusive Formatbreiten ein', () => {
    expect(formatDashTemplate('chunk-$RepresentationID$-$Number%05d$.m4s?t=$Time%010d$&bw=$Bandwidth$', {
      representationId: 'v0',
      bandwidth: '600000',
      number: 7,
      time: 12000000,
    })).toBe('chunk-v0-00007.m4s?t=0012000000&bw=600000');
  });
});

describe('DashManifestProxy', () => {
  it('liefert auch nach dem Startpuffer große Audio-/Videosegmente ohne additive Bremsen', async () => {
    const body = Buffer.alloc(96 * 1024, 42);
    let segments = 0;
    const upstream = http.createServer((req, res) => {
      if (req.url === '/manifest.mpd') {
        res.end(liveDurationMpd(new Date(Date.now() - 20_000).toISOString()));
      } else {
        segments += 1;
        res.end(body);
      }
    });
    servers.push(upstream);
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const proxy = new DashManifestProxy(new Logger(10, 'error'));
    proxies.push(proxy);
    const registration = await proxy.register(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}/manifest.mpd`, {});
    const base = registration.url.replace('/manifest.mpd', '');
    const started = performance.now();
    // FFmpegs DASH-Demuxer kann Ton/Bild nacheinander lesen. Auch das vierte
    // Segmentpaar darf nicht für jede Spur eine volle Segmentdauer warten.
    for (let number = 9; number < 14; number += 1) {
      for (const [template, rep] of [['t0', 'v0'], ['t1', 'a0']]) {
        const response = await fetch(`${base}/seg/${template}/${rep}/192000/${number}/${(number - 1) * 2_000_000}`);
        expect(response.status).toBe(200);
        expect(Buffer.from(await response.arrayBuffer()).equals(body)).toBe(true);
      }
    }
    expect(segments).toBe(10);
    expect(performance.now() - started).toBeLessThan(1500);
    const head = await fetch(`${base}/seg/t0/v0/192000/14/26000000`, { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe(String(body.length));
    expect((await head.arrayBuffer()).byteLength).toBe(0);
  }, 15_000);

  it('bricht laufende Upstream-Abrufe beim Entfernen einer Sitzung ab', async () => {
    let requested!: () => void;
    const requestStarted = new Promise<void>((resolve) => { requested = resolve; });
    let disconnected!: () => void;
    const requestClosed = new Promise<void>((resolve) => { disconnected = resolve; });
    const upstream = http.createServer((req, res) => {
      if (req.url === '/manifest.mpd') {
        res.end(liveDurationMpd(new Date(Date.now() - 20_000).toISOString()));
      } else {
        res.on('close', disconnected);
        requested();
        // Simuliert einen CDN-Abruf, der noch keine Antwort liefert.
      }
    });
    servers.push(upstream);
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const proxy = new DashManifestProxy(new Logger(10, 'error'));
    proxies.push(proxy);
    const registration = await proxy.register(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}/manifest.mpd`, {});
    const base = registration.url.replace('/manifest.mpd', '');
    const response = fetch(`${base}/seg/t0/v0/600000/9/16000000`).catch((error: unknown) => error);
    await requestStarted;
    proxy.unregister(registration.url);
    expect(await response).toBeInstanceOf(Error);
    await requestClosed;
    expect(proxy.diagnostics().entries).toHaveLength(0);
  });

  it('liefert ein statisches Manifest, cached Init und wartet auf zukünftige Segmente', async () => {
    let segmentAvailable = false;
    let upstreamHeadersSeen: Record<string, string | string[] | undefined> = {};
    const upstream = http.createServer((req, res) => {
      upstreamHeadersSeen = req.headers;
      const url = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
      if (url.endsWith('manifest.mpd')) {
        const ast = new Date(Date.now() - 20_000).toISOString();
        res.writeHead(200, { 'Content-Type': 'application/dash+xml' });
        res.end(liveDurationMpd(ast));
        return;
      }
      if (url.endsWith('init-v0.mp4')) {
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        res.end(Buffer.from('INIT-DATA'));
        return;
      }
      if (url.includes('chunk-v0-')) {
        if (!segmentAvailable) {
          res.writeHead(404);
          res.end('not yet');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'video/iso.segment' });
        res.end(Buffer.from('SEGMENT-DATA'));
        return;
      }
      res.writeHead(404);
      res.end('nf');
    });
    servers.push(upstream);
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const proxy = new DashManifestProxy(new Logger(10, 'error'));
    proxies.push(proxy);
    const registration = await proxy.register(`http://127.0.0.1:${upstreamPort}/manifest.mpd`, { CID: 'test-cid', 'User-Agent': 'TestUA' }, 0);
    expect(registration.proxied).toBe(true);
    expect(registration.audioCodec).toBe('ec-3');
    expect(registration.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/dash\/[a-f0-9]{32}\/manifest\.mpd$/);
    expect(upstreamHeadersSeen['user-agent']).toBe('TestUA');
    expect(upstreamHeadersSeen.cid).toBe('test-cid');

    const manifestResponse = await fetch(registration.url);
    expect(manifestResponse.status).toBe(200);
    const manifestText = await manifestResponse.text();
    expect(manifestText).toContain('type="static"');
    expect(manifestText).toContain('<SegmentTimeline>');

    const base = registration.url.replace(/\/manifest\.mpd$/, '');
    const initResponse = await fetch(`${base}/init/t0/v0/600000`);
    expect(initResponse.status).toBe(200);
    expect(await initResponse.text()).toBe('INIT-DATA');

    // Segment ist anfangs 404 und wird kurz später verfügbar – der Proxy wartet blockierend.
    const segmentPromise = fetch(`${base}/seg/t0/v0/600000/999/1998000000`);
    await new Promise((resolve) => setTimeout(resolve, 250));
    segmentAvailable = true;
    const segmentResponse = await segmentPromise;
    expect(segmentResponse.status).toBe(200);
    expect(await segmentResponse.text()).toBe('SEGMENT-DATA');

    expect(proxy.diagnostics().entries.length).toBe(1);
    proxy.unregister(registration.url);
    expect(proxy.diagnostics().entries.length).toBe(0);
  });

  it('gibt bei deaktiviertem Proxy die Original-URL zurück', async () => {
    const proxy = new DashManifestProxy(new Logger(10, 'error'), false);
    proxies.push(proxy);
    const registration = await proxy.register('https://cdn.example/live.mpd', {});
    expect(registration).toEqual({ url: 'https://cdn.example/live.mpd', proxied: false, audioCodec: null });
  });
});
