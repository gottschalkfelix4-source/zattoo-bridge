import { describe, expect, it } from 'vitest';
import { buildFfmpegArgs } from '../src/streaming/ffmpeg.js';

describe('buildFfmpegArgs', () => {
  it('übergibt CENC-Schlüssel als KID=KEY-Dictionary an den DASH-Demuxer', () => {
    const args = buildFfmpegArgs({
      url: 'https://cdn.example/m_drm_widevine.mpd',
      streamType: 'dash_widevine',
      headers: { 'User-Agent': 'Test', Referer: 'https://zattoo.com/client' },
      licenseUrl: 'https://cdn.example/l_drm_widevine',
      decryptionKeys: [
        { kid: 'cfd5c593d2eb75788d6888787719fb84', key: '94179d8108e0be4a972f9f01a908a5ee' },
        { kid: '45404852ec82149e727b7700a107be97', key: '2b1d9d3cd88c14ce1585e812e253167f' },
      ],
    });
    const index = args.indexOf('-cenc_decryption_keys');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(args[index + 1]).toBe(
      'cfd5c593d2eb75788d6888787719fb84=94179d8108e0be4a972f9f01a908a5ee:45404852ec82149e727b7700a107be97=2b1d9d3cd88c14ce1585e812e253167f',
    );
    expect(args.slice(0, index)).not.toContain('https://cdn.example/m_drm_widevine.mpd');
    expect(args.slice(index + 2)).toContain('https://cdn.example/m_drm_widevine.mpd');
    expect(args.join(' ')).not.toContain('l_drm_widevine');
  });

  it('übergibt bei FairPlay-HLS die cbcs-Schlüssel über seg_format_options und erlaubt HTTP', () => {
    const args = buildFfmpegArgs({
      url: 'http://127.0.0.1:1234/fairplay/abc/master.m3u8',
      streamType: 'hls7_fairplay',
      headers: {},
      decryptionKeys: [
        { kid: 'cfd5c593d2eb75788d6888787719fb84', key: '94179d8108e0be4a972f9f01a908a5ee' },
      ],
    });
    const segIndex = args.indexOf('-seg_format_options');
    expect(segIndex).toBeGreaterThanOrEqual(0);
    expect(args[segIndex + 1]).toBe('decryption_keys=cfd5c593d2eb75788d6888787719fb84=94179d8108e0be4a972f9f01a908a5ee');
    expect(args).toContain('-protocol_whitelist');
    expect(args).not.toContain('-cenc_decryption_keys');
  });

  it('setzt ohne Schlüssel keine Entschlüsselungsoption', () => {
    const args = buildFfmpegArgs({
      url: 'https://cdn.example/master.m3u8',
      streamType: 'hls7',
      headers: {},
    });
    expect(args).not.toContain('-cenc_decryption_keys');
    expect(args).not.toContain('-cenc_decryption_key');
  });

  it('aktiviert HTTP-Reconnect- und HLS-Retry-Optionen, aber nicht für Demo', () => {
    const httpArgs = buildFfmpegArgs({ url: 'https://cdn.example/live.m3u8', streamType: 'hls7', headers: {} });
    expect(httpArgs).toContain('-reconnect');
    expect(httpArgs).toContain('-reconnect_streamed');
    expect(httpArgs).toContain('-reconnect_on_network_error');
    expect(httpArgs).toContain('-reconnect_on_http_error');
    expect(httpArgs).toContain('-rw_timeout');
    expect(httpArgs).toContain('-seg_max_retry');
    expect(httpArgs[httpArgs.indexOf('-seg_max_retry') + 1]).toBe('20');
    const dashArgs = buildFfmpegArgs({ url: 'https://cdn.example/master.mpd', streamType: 'dash_widevine', headers: {} });
    expect(dashArgs).not.toContain('-seg_max_retry');
    const demoArgs = buildFfmpegArgs({ url: 'demo://test', streamType: 'demo', headers: {} });
    expect(demoArgs).not.toContain('-reconnect');
  });

  it('hält die MPEG-TS-Ausgabe latenzarm und gleichmäßig (flush/muxdelay)', () => {
    const args = buildFfmpegArgs({ url: 'https://cdn.example/master.mpd', streamType: 'dash_widevine', headers: {} });
    expect(args).toContain('-flush_packets');
    expect(args).toContain('-muxdelay');
    expect(args).toContain('-muxpreload');
    expect(args).toContain('-max_interleave_delta');
  });

  it('setzt bei Neustarts Diskontinuität und fortlaufenden Zeitstempel', () => {
    const args = buildFfmpegArgs(
      { url: 'https://cdn.example/master.mpd', streamType: 'dash_widevine', headers: {} },
      { discontinuity: true, outputTsOffsetSec: 123.456 },
    );
    expect(args).toContain('+resend_headers+initial_discontinuity');
    const offsetIndex = args.indexOf('-output_ts_offset');
    expect(offsetIndex).toBeGreaterThanOrEqual(0);
    expect(args[offsetIndex + 1]).toBe('123.456');
    const normal = buildFfmpegArgs({ url: 'https://cdn.example/live.m3u8', streamType: 'hls7', headers: {} });
    expect(normal).toContain('+resend_headers');
    expect(normal).not.toContain('+resend_headers+initial_discontinuity');
    expect(normal).not.toContain('-output_ts_offset');
  });

  it('wählt die beste DASH-Repräsentation für Video und Audio', () => {
    const args = buildFfmpegArgs({
      url: 'https://cdn.example/master.mpd',
      streamType: 'dash_widevine',
      headers: {},
      videoStreamIndex: 4,
      audioStreamIndex: 1,
    });
    expect(args).toContain('0:v:4?');
    expect(args).toContain('0:a:1?');
    expect(args).not.toContain('0:v:0?');
  });
});
