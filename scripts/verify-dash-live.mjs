// Lokaler Live-DASH-Test mit synthetischem Bild und stummem E-AC3-5.1-Ton.
// Voraussetzung: npm run build; ffmpeg und ffprobe im PATH.
// Aufruf: node scripts/verify-dash-live.mjs [Mediensekunden] [Ausgabeordner]
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DashManifestProxy } from '../dist/streaming/dash-manifest.js';
import { buildFfmpegArgs } from '../dist/streaming/ffmpeg.js';
import { Logger } from '../dist/util/logger.js';

const duration = Number(process.argv[2] ?? 180);
assert(Number.isFinite(duration) && duration >= 20 && duration <= 600);
const root = path.resolve(process.argv[3] ?? await mkdtemp(path.join(tmpdir(), 'dash-live-')));
await mkdir(root, { recursive: true });
const ffmpeg = process.env.FFMPEG_BIN ?? 'ffmpeg';
const ffprobe = process.env.FFPROBE_BIN ?? 'ffprobe';
const segmentSeconds = 1.92;

async function run(binary, args, timeoutMs, onData) {
  const child = spawn(binary, args, { windowsHide: true, cwd: root });
  let stdout = '';
  let stderr = '';
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
  child.stdout.on('data', (data) => { stdout += data; onData?.(String(data)); });
  child.stderr.on('data', (data) => { stderr = (stderr + data).slice(-20000); });
  try {
    const [code] = await once(child, 'close');
    assert(!timedOut, `${binary}: Zeitlimit überschritten`);
    assert.equal(code, 0, stderr);
    return { stdout, stderr };
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
}

async function runPlayback(args, onProgress) {
  const hls = spawn(ffmpeg, [
    '-hide_banner', '-loglevel', 'warning', '-nostdin',
    '-analyzeduration', '3000000', '-probesize', '1G',
    '-fflags', '+igndts+genpts', '-f', 'mpegts', '-i', 'pipe:0',
    '-map_metadata', '-1', '-map_chapters', '-1', '-threads', '0', '-sn',
    '-codec:v:0', 'copy', '-start_at_zero', '-flags', '-global_header',
    '-codec:a:0', 'copy', '-copyts', '-avoid_negative_ts', 'disabled',
    '-max_muxing_queue_size', '2048', '-f', 'hls', '-max_delay', '5000000',
    '-hls_time', '3', '-hls_segment_type', 'mpegts', '-start_number', '0',
    '-hls_segment_filename', 'hls-%05d.ts', '-hls_playlist_type', 'event',
    '-hls_list_size', '0', '-y', 'playback.m3u8',
  ], { cwd: root, windowsHide: true });
  const bridge = spawn(ffmpeg, args, {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
  });
  const file = createWriteStream(path.join(root, 'output.ts'));
  const fileDone = finished(file);
  let stderr = '';
  let hlsStderr = '';
  bridge.stderr.on('data', (data) => { stderr = (stderr + data).slice(-20000); });
  hls.stderr.on('data', (data) => { hlsStderr = (hlsStderr + data).slice(-20000); });
  bridge.stdio[3].on('data', (data) => onProgress(String(data)));
  hls.stdout.resume();
  // Pipe-Fehler werden über den Prozess-Exit gemeldet.
  hls.stdin.on('error', () => bridge.kill('SIGKILL'));
  bridge.stdout.pipe(file);
  bridge.stdout.pipe(hls.stdin);
  const timer = setTimeout(() => {
    bridge.kill('SIGKILL');
    hls.kill('SIGKILL');
  }, (duration * 2 + 30) * 1000);
  try {
    const [[bridgeCode], [hlsCode]] = await Promise.all([once(bridge, 'close'), once(hls, 'close')]);
    await fileDone;
    assert.equal(bridgeCode, 0, stderr);
    assert.equal(hlsCode, 0, hlsStderr);
    return { stderr, hlsStderr };
  } finally {
    clearTimeout(timer);
    if (bridge.exitCode === null) bridge.kill('SIGKILL');
    if (hls.exitCode === null) hls.kill('SIGKILL');
    if (!file.closed) file.destroy();
  }
}

console.log(`Fixture: ${root}`);
await run(ffmpeg, [
  '-hide_banner', '-loglevel', 'error', '-nostdin',
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=50',
  '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1',
  '-t', String(duration + 40), '-c:v', 'libx264', '-preset', 'veryfast',
  '-b:v', '2000k', '-g', '96', '-keyint_min', '96', '-sc_threshold', '0',
  '-c:a', 'eac3', '-b:a', '192k', '-ar', '48000',
  '-f', 'dash', '-seg_duration', String(segmentSeconds),
  '-use_template', '1', '-use_timeline', '0',
  '-init_seg_name', 'init-$RepresentationID$.mp4',
  '-media_seg_name', 'chunk-$RepresentationID$-$Number%05d$.m4s',
  '-y', path.join(root, 'source.mpd'),
], 180000);
const source = await readFile(path.join(root, 'source.mpd'), 'utf8');
const started = performance.now();
const availabilityStart = Date.now() - 20_000;
const requests = [];
const upstream = http.createServer((req, res) => {
  void (async () => {
    const name = (req.url ?? '/').slice(1);
    if (name === 'live.mpd') {
      const manifest = source
        .replace('type="static"', `type="dynamic" availabilityStartTime="${new Date(availabilityStart).toISOString()}" minimumUpdatePeriod="PT1.92S" timeShiftBufferDepth="PT60S"`)
        .replace(/\smediaPresentationDuration="[^"]*"/, '');
      res.setHeader('Content-Type', 'application/dash+xml');
      res.end(manifest);
      return;
    }
    if (!/^(init-\d+\.mp4|chunk-\d+-\d+\.m4s)$/.test(name)) {
      res.writeHead(404).end();
      return;
    }
    const segment = /^chunk-(\d+)-(\d+)\.m4s$/.exec(name);
    if (segment) {
      const number = Number(segment[2]);
      // Vollständige Segmente sind erst nach ihrem Ende verfügbar.
      // Ein einzelnes Segment erscheint 700 ms verspätet.
      const delay = number === 28 ? 700 : 0;
      const published = Date.now() >= availabilityStart + number * segmentSeconds * 1000 + delay;
      requests.push({ name, wall: performance.now() - started, status: published ? 200 : 404 });
      if (!published) { res.writeHead(404).end('not yet'); return; }
    }
    try { res.end(await readFile(path.join(root, name))); }
    catch { res.writeHead(404).end(); }
  })().catch(() => res.destroy());
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
const proxy = new DashManifestProxy(new Logger(10, 'error'));
let result;
try {
  const registration = await proxy.register(`http://127.0.0.1:${upstream.address().port}/live.mpd`, {});
  assert.equal(registration.audioCodec, 'ec-3');
  const args = buildFfmpegArgs({
    url: registration.url, streamType: 'dash', headers: {},
    pacedExternally: registration.proxied, audioCodec: registration.audioCodec,
  });
  args.splice(-1, 1, '-t', String(duration), '-progress', 'pipe:3', 'pipe:1');
  const progress = [];
  let pending = '';
  const playStarted = performance.now();
  const output = await runPlayback(args, (chunk) => {
    pending += chunk;
    let end;
    while ((end = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (line.startsWith('out_time_us=')) {
        const media = Number(line.slice(12)) / 1e6;
        if (Number.isFinite(media)) progress.push({ wall: (performance.now() - playStarted) / 1000, media });
      }
    }
  });
  const wall = (performance.now() - playStarted) / 1000;
  const probe = await run(ffprobe, [
    '-v', 'error', '-show_packets', '-show_streams',
    '-show_entries', 'packet=stream_index,pts_time,dts_time:stream=index,codec_name,codec_type,channels',
    '-of', 'json', path.join(root, 'output.ts'),
  ], 30000);
  const parsed = JSON.parse(probe.stdout);
  const tracks = parsed.streams.map((stream) => {
    const pts = parsed.packets.filter((packet) => packet.stream_index === stream.index)
      .map((packet) => Number(packet.pts_time)).sort((a, b) => a - b);
    // Beim harten -t-Schnitt kann Video-Copy ein vorausreferenziertes P-Frame
    // behalten, dessen letzte B-Frames fehlen. Den 120-ms-Schnittrand separat
    // ausweisen; Lücken innerhalb der Wiedergabe bleiben ein Fehler.
    const gaps = pts.slice(1).map((value, index) => ({ end: value, gap: value - pts[index] }));
    const interior = gaps.filter((gap) => gap.end < pts.at(-1) - 0.12);
    return { index: stream.index, codec: stream.codec_name, channels: stream.channels,
      packets: pts.length, unique: new Set(pts).size,
      span: pts.at(-1) - pts[0], maxGap: Math.max(...interior.map((gap) => gap.gap)),
      maxGapIncludingCut: Math.max(...gaps.map((gap) => gap.gap)) };
  });
  const steady = progress.filter((point) => point.wall >= 15);
  // Segmentweise Ausgabe hat Plateaus. Zwei einzelne Randpunkte können die
  // Rate um fast eine Segmentdauer verzerren; alle Fortschrittspunkte fitten.
  const meanWall = steady.reduce((sum, point) => sum + point.wall, 0) / steady.length;
  const meanMedia = steady.reduce((sum, point) => sum + point.media, 0) / steady.length;
  const variance = steady.reduce((sum, point) => sum + (point.wall - meanWall) ** 2, 0);
  const covariance = steady.reduce((sum, point) => sum + (point.wall - meanWall) * (point.media - meanMedia), 0);
  const steadySpeed = variance > 0 ? covariance / variance : null;
  const successful = requests.filter((request) => request.status === 200);
  const playlist = await readFile(path.join(root, 'playback.m3u8'), 'utf8');
  const hlsDuration = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, match) => sum + Number(match[1]), 0);
  result = { duration, wall, steadySpeed, tracks, hlsDuration, ...output,
    successfulRequests: successful.length, uniqueSegments: new Set(successful.map((request) => request.name)).size };
  await writeFile(path.join(root, 'result.json'), JSON.stringify({ ...result, progress, requests }, null, 2));
  console.log(JSON.stringify(result, null, 2));
  assert(steadySpeed !== null && steadySpeed >= 0.97, `Dauerhafte Unterversorgung: ${steadySpeed}x`);
  assert(wall <= duration + 5, `${duration}s Medien benötigen ${wall.toFixed(1)}s`);
  for (const track of tracks) {
    assert.equal(track.packets, track.unique, 'Doppelte Zeitstempel');
    assert(track.maxGap < 0.05, `Zeitstempellücke: ${track.maxGap}`);
    assert(track.span >= duration - 0.15, 'Ausgabe zu kurz');
  }
  assert.equal(successful.length, result.uniqueSegments, 'Segment mehrfach geladen');
  assert(parsed.streams.some((stream) => stream.codec_name === 'aac' && stream.channels === 2));
  assert(!/non.monoton|invalid|corrupt|error/i.test(output.stderr), output.stderr);
  assert(!/non.monoton|invalid|corrupt|error/i.test(output.hlsStderr), output.hlsStderr);
  assert(hlsDuration >= duration - 0.1, 'HLS-Ausgabe zu kurz');
} finally {
  proxy.close();
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
}
