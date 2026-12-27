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

  it('skaliert mit QSV auf 2160p und kodiert als HEVC, Audio bleibt Copy', () => {
    const args = buildFfmpegArgs(
      { url: 'https://cdn.example/master.m3u8', streamType: 'hls7', headers: {} },
      { target: '2160p', encoder: 'qsv' },
    );
    expect(args).toContain('-init_hw_device');
    expect(args[args.indexOf('-init_hw_device') + 1]).toBe('qsv=hw');
    expect(args[args.indexOf('-vf') + 1]).toBe('scale=-2:2160:flags=lanczos,format=nv12');
    expect(args[args.indexOf('-c:v') + 1]).toBe('hevc_qsv');
    expect(args[args.indexOf('-c:a') + 1]).toBe('copy');
    expect(args.join(' ')).not.toContain('-c copy');
  });

  it('nutzt VAAPI bzw. libx265 für Upscaling und lässt sich abschalten', () => {
    const vaapi = buildFfmpegArgs(
      { url: 'https://cdn.example/master.m3u8', streamType: 'hls7', headers: {} },
      { target: '1440p', encoder: 'vaapi' },
    );
    expect(vaapi).toContain('-vaapi_device');
    expect(vaapi[vaapi.indexOf('-vf') + 1]).toBe('scale=-2:1440:flags=lanczos,format=nv12,hwupload');
    expect(vaapi[vaapi.indexOf('-c:v') + 1]).toBe('hevc_vaapi');

    const software = buildFfmpegArgs(
      { url: 'https://cdn.example/master.m3u8', streamType: 'hls7', headers: {} },
      { target: '1080p', encoder: 'software' },
    );
    expect(software[software.indexOf('-c:v') + 1]).toBe('libx265');
    expect(software[software.indexOf('-vf') + 1]).toBe('scale=-2:1080:flags=lanczos,format=yuv420p');

    const off = buildFfmpegArgs(
      { url: 'https://cdn.example/master.m3u8', streamType: 'hls7', headers: {} },
      { target: 'off', encoder: 'qsv' },
    );
    expect(off).toContain('-c');
    expect(off[off.indexOf('-c') + 1]).toBe('copy');
    expect(off).not.toContain('-vf');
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
});
