import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { DashManifestProxy, rewriteDashManifest, type DashRewriteState } from '../src/streaming/dash-manifest.js';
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

function liveMpd(options: { availabilityStartTime: string; timeShiftBufferDepth?: string; withoutTimeline?: boolean } ): string {
  const template = options.withoutTimeline === false
    ? '<SegmentTemplate timescale="1000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"><SegmentTimeline><S t="0" d="2000000" r="9"/></SegmentTimeline></SegmentTemplate>'
    : '<SegmentTemplate timescale="1000000" duration="2000000" initialization="init-$RepresentationID$.mp4" media="chunk-$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>';
  return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${options.availabilityStartTime}" minimumUpdatePeriod="PT2S" minBufferTime="PT2S" timeShiftBufferDepth="${options.timeShiftBufferDepth ?? 'PT30S'}" maxSegmentDuration="PT2.0S">
  <BaseURL>media/</BaseURL>
  <Period id="0" start="PT0S">
    <AdaptationSet id="0" contentType="video" mimeType="video/mp4">
      <Representation id="0" bandwidth="600000">${template}</Representation>
    </AdaptationSet>
    <AdaptationSet id="1" contentType="audio" mimeType="audio/mp4">
      <Representation id="1" bandwidth="96000">${template}</Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
}

describe('rewriteDashManifest', () => {
  it('wandelt Live-SegmentTemplate mit duration/startNumber in eine SegmentTimeline um', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now - 10_000).toISOString();
    const xml = liveMpd({ availabilityStartTime: ast });
    const rewritten = rewriteDashManifest(xml, 'https://cdn.example/live/manifest.mpd', now);
    // 8 s Ziel-Fenster bei 2-s-Segmenten = 4 Segmente, ein Segment Sicherheitsabstand zum Live-Rand.
    // Live-Rand Segment 5 → verankertes Fenster 2..5.
    expect(rewritten).toContain('startNumber="2"');
    expect(rewritten).toContain('<SegmentTimeline><S t="2000000" d="2000000" r="3"/></SegmentTimeline>');
    expect(rewritten).not.toMatch(/<SegmentTemplate[^>]*\sduration=/);
    expect(rewritten).toContain('minimumUpdatePeriod="PT1S"');
    expect(rewritten).toContain('media="https://cdn.example/live/media/chunk-$RepresentationID$-$Number%05d$.m4s"');
    expect(rewritten).toContain('initialization="https://cdn.example/live/media/init-$RepresentationID$.mp4"');
    expect(rewritten).toContain('<BaseURL>https://cdn.example/live/media/</BaseURL>');
  });

  it('verankert das Timeline-Fenster pro Stream und lässt es nur wachsen', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now - 10_000).toISOString();
    const xml = liveMpd({ availabilityStartTime: ast });
    const state: DashRewriteState = { templates: {} };
    const first = rewriteDashManifest(xml, 'https://cdn.example/live/manifest.mpd', now, state);
    expect(first).toContain('startNumber="2"');
    expect(first).toContain('<SegmentTimeline><S t="2000000" d="2000000" r="3"/></SegmentTimeline>');
    // 10 s später: gleiche Verankerung (Segment 2, t=2 s), aber Fenster bis Segment 10 gewachsen.
    const second = rewriteDashManifest(xml, 'https://cdn.example/live/manifest.mpd', now + 10_000, state);
    expect(second).toContain('startNumber="2"');
    expect(second).toContain('<SegmentTimeline><S t="2000000" d="2000000" r="8"/></SegmentTimeline>');
  });

  it('normalisiert bestehende SegmentTimelines auf das kleine Live-Fenster', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now - 10_000).toISOString();
    const xml = liveMpd({ availabilityStartTime: ast, withoutTimeline: false });
    const rewritten = rewriteDashManifest(xml, 'https://cdn.example/live/manifest.mpd', now);
    // 10 Segmente vorhanden → letzte 4 Segmente (7..10), S t = 6 * 2 s
    expect(rewritten).toContain('startNumber="7"');
    expect(rewritten).toContain('<SegmentTimeline><S t="12000000" d="2000000" r="3"/></SegmentTimeline>');
    expect(rewritten).toContain('media="https://cdn.example/live/media/chunk-$RepresentationID$-$Number%05d$.m4s"');
  });

  it('unterstützt XML-Namespace-Präfixe wie mpd:', () => {
    const now = 1_800_000_000_000;
    const ast = new Date(now - 10_000).toISOString();
    const xml = `<?xml version="1.0"?>
<mpd:MPD xmlns:mpd="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="${ast}" timeShiftBufferDepth="PT30S" minimumUpdatePeriod="PT2S">
  <mpd:Period start="PT0S"><mpd:AdaptationSet mimeType="video/mp4"><mpd:Representation id="0" bandwidth="1000">
    <mpd:SegmentTemplate timescale="1000000" duration="2000000" initialization="init.mp4" media="chunk-$Number%05d$.m4s" startNumber="1"/>
  </mpd:Representation></mpd:AdaptationSet></mpd:Period>
</mpd:MPD>`;
    const rewritten = rewriteDashManifest(xml, 'https://cdn.example/live/manifest.mpd', now);
    expect(rewritten).toContain('<mpd:SegmentTimeline>');
    expect(rewritten).toContain('<mpd:S ');
    expect(rewritten).toContain('media="https://cdn.example/live/chunk-$Number%05d$.m4s"');
  });

  it('lässt duration-Templates unverändert (nur URLs absolut), wenn availabilityStartTime fehlt', () => {
    const xml = liveMpd({ availabilityStartTime: 'ungueltig' });
    const rewritten = rewriteDashManifest(xml, 'https://cdn.example/live/manifest.mpd', Date.now());
    expect(rewritten).toContain('duration="2000000"');
    expect(rewritten).not.toContain('<SegmentTimeline>');
    expect(rewritten).toContain('media="https://cdn.example/live/media/chunk-$RepresentationID$-$Number%05d$.m4s"');
  });
});

describe('DashManifestProxy', () => {
  it('liefert ein umgeschriebenes Manifest und nutzt bei Upstream-Ausfall das letzte gültige', async () => {
    let failUpstream = false;
    const upstream = http.createServer((_req, res) => {
      if (failUpstream) {
        res.writeHead(503);
        res.end('down');
        return;
      }
      const body = liveMpd({ availabilityStartTime: new Date(Date.now() - 4_000).toISOString() });
      res.writeHead(200, { 'Content-Type': 'application/dash+xml' });
      res.end(body);
    });
    servers.push(upstream);
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const proxy = new DashManifestProxy(new Logger(10, 'error'));
    proxies.push(proxy);
    const localUrl = await proxy.register(`http://127.0.0.1:${upstreamPort}/manifest.mpd`, { 'User-Agent': 'Test' });
    expect(localUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/dash\/[a-f0-9]{32}\/manifest\.mpd$/);

    const first = await fetch(localUrl);
    expect(first.status).toBe(200);
    const text = await first.text();
    expect(text).toContain('<SegmentTimeline>');
    expect(text).toContain(`media="http://127.0.0.1:${upstreamPort}/media/chunk-`);

    failUpstream = true;
    const fallback = await fetch(localUrl);
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toContain('<SegmentTimeline>');
  });

  it('gibt bei deaktiviertem Proxy die Original-URL zurück', async () => {
    const proxy = new DashManifestProxy(new Logger(10, 'error'), false);
    proxies.push(proxy);
    expect(await proxy.register('https://cdn.example/live.mpd', {})).toBe('https://cdn.example/live.mpd');
  });
});
