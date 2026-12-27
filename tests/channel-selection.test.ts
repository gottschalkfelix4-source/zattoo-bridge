import { describe, expect, it } from 'vitest';
import { buildChannel, chooseChannelQuality } from '../src/domain/channel-selection.js';
import type { RawChannel, RawQuality } from '../src/domain/types.js';

function quality(level: string, title: string, options: Partial<RawQuality> = {}): RawQuality {
  return {
    level,
    title,
    availability: 'available',
    drmRequired: false,
    streamTypes: ['hls7', 'hls', 'dash'],
    ...options,
  };
}

function channel(cid: string, qualities: RawQuality[], extra: Partial<RawChannel> = {}): RawChannel {
  return {
    id: cid,
    cid,
    title: cid,
    officialNumber: null,
    isRadio: false,
    groupIndex: 0,
    groupName: 'National',
    order: 0,
    qualities,
    ...extra,
  };
}

describe('chooseChannelQuality', () => {
  it('bevorzugt einen freien HD-Stream gegenüber SD, unabhängig von der Reihenfolge', () => {
    const result = chooseChannelQuality(
      channel('ard', [quality('sd', 'Das Erste'), quality('hd', 'Das Erste HD')]),
      'hd',
    );
    expect(result).toMatchObject({
      eligible: true,
      status: 'ready',
      quality: 'hd',
      hd: true,
      streamType: 'hls7',
      sdFallback: false,
    });
    expect(result.chosen?.title).toBe('Das Erste HD');
  });

  it('reicht DRM-geschütztes HD über den klaren Stream-Typ durch, auch wenn SD frei wäre', () => {
    const result = chooseChannelQuality(
      channel('rtl', [
        quality('hd', 'RTL HD', { drmRequired: true }),
        quality('sd', 'RTL'),
      ]),
      'hd',
    );
    expect(result).toMatchObject({
      eligible: true,
      status: 'ready',
      quality: 'hd',
      hd: true,
      streamType: 'hls7',
      sdFallback: false,
      drmProtected: true,
    });
    expect(result.chosen?.title).toBe('RTL HD');
    expect(result.note).toContain('DRM');
    expect(result.note).toContain('durchgereicht');
  });

  it('wählt bei SD-Präferenz den freien SD-Stream, wenn HD DRM-geschützt ist', () => {
    const result = chooseChannelQuality(
      channel('rtl', [
        quality('hd', 'RTL HD', { drmRequired: true }),
        quality('sd', 'RTL'),
      ]),
      'sd',
    );
    expect(result).toMatchObject({ eligible: true, quality: 'sd', sdFallback: true, drmProtected: false });
    expect(result.note).toContain('DRM');
  });

  it('wählt bei DRM-geschützten Qualitäten den Widevine-DASH-Stream für echte HD-Qualität', () => {
    const result = chooseChannelQuality(
      channel('rtl', [quality('hd', 'RTL HD', {
        drmRequired: true,
        streamTypes: ['dash', 'dash_playready', 'dash_widevine', 'hls7', 'hls7_fairplay'],
      })]),
      'hd',
    );
    expect(result).toMatchObject({ eligible: true, status: 'ready', quality: 'hd', hd: true, streamType: 'dash_widevine', drmProtected: true });
    expect(result.note).toContain('Widevine');
  });

  it('schließt Sender aus, die nur FairPlay/PlayReady ohne Widevine- oder klaren Stream anbieten', () => {
    const result = chooseChannelQuality(
      channel('pro7', [quality('hd', 'ProSieben HD', { drmRequired: true, streamTypes: ['hls7_fairplay', 'dash_playready'] })]),
      'hd',
    );
    expect(result).toMatchObject({ eligible: false, status: 'drm', chosen: null, streamType: null, drmProtected: false });
    expect(result.note).toContain('DRM-Stream-Typen');
  });

  it('fordert für DRM-geschützte Qualitäten ausschließlich Widevine oder klare Stream-Typen an', () => {
    const result = chooseChannelQuality(
      channel('drm', [quality('hd', 'DRM HD', { drmRequired: true, streamTypes: ['dash_widevine', 'hls7_fairplay'] })]),
      'best',
    );
    expect(result).toMatchObject({ eligible: true, status: 'ready', streamType: 'dash_widevine', drmProtected: true });
    expect(result.streamType).not.toContain('fairplay');
    expect(result.streamType).not.toContain('playready');
  });

  it('markiert freie Qualitäten ohne unterstützten klaren Stream als unsupported', () => {
    const result = chooseChannelQuality(
      channel('exotic', [quality('hd', 'Exotic HD', { streamTypes: ['dash_widevine'] })]),
      'hd',
    );
    expect(result).toMatchObject({ eligible: false, status: 'unsupported', streamType: null });
  });

  it('erkennt nicht im Abo enthaltene Sender', () => {
    const result = chooseChannelQuality(
      channel('sport', [quality('hd', 'Sport HD', { availability: 'login_subscribable' })]),
      'hd',
    );
    expect(result).toMatchObject({ eligible: false, status: 'not_subscribed' });
  });

  it('schließt Radio aus dem TV-Lineup aus', () => {
    const result = chooseChannelQuality(channel('radio', [quality('hd', 'Radio HD')], { isRadio: true }), 'hd');
    expect(result).toMatchObject({ eligible: false, status: 'radio' });
  });

  it('unterstützt HLS als Fallback und DASH als letzten freien Typ', () => {
    const hls = chooseChannelQuality(channel('hls', [quality('hd', 'HLS HD', { streamTypes: ['hls'] })]), 'hd');
    expect(hls.streamType).toBe('hls');
    const dash = chooseChannelQuality(channel('dash', [quality('hd', 'DASH HD', { streamTypes: ['dash'] })]), 'hd');
    expect(dash.streamType).toBe('dash');
  });

  it('respektiert die Qualitätspräferenzen sd und best', () => {
    const raw = channel('multi', [
      quality('uhd', 'Multi UHD'),
      quality('hd', 'Multi HD'),
      quality('sd', 'Multi SD'),
    ]);
    expect(chooseChannelQuality(raw, 'hd').quality).toBe('hd');
    expect(chooseChannelQuality(raw, 'sd').quality).toBe('sd');
    expect(chooseChannelQuality(raw, 'best').quality).toBe('uhd');
  });
});

describe('buildChannel', () => {
  it('übernimmt den Qualitätstitel, Logo und GuideNumber für nutzbare Sender', () => {
    const built = buildChannel(
      channel('zdf', [quality('hd', 'ZDF HD', { logoWhite84: 'https://images.zattic.com/logos/zdf/white/84x48.png' })], {
        groupName: 'National',
      }),
      'hd',
      true,
      4,
    );
    expect(built).toMatchObject({
      id: 'zdf',
      name: 'ZDF HD',
      number: 4,
      eligible: true,
      enabled: true,
      hd: true,
      quality: 'hd',
      logoUrl: 'https://images.zattic.com/logos/zdf/white/84x48.png',
    });
    expect(built.availableQualities).toHaveLength(1);
  });

  it('kennzeichnet durchgereichte DRM-Sender und gibt ihnen eine GuideNumber', () => {
    const built = buildChannel(channel('pro7', [quality('hd', 'ProSieben HD', { drmRequired: true })]), 'hd', true, 7);
    expect(built).toMatchObject({
      eligible: true,
      enabled: true,
      number: 7,
      quality: 'hd',
      hd: true,
      streamType: 'hls7',
      drmProtected: true,
    });
    expect(built.note).toContain('durchgereicht');
  });

  it('nutzt bei DRM-Sendern mit Widevine-Option den DASH/Widevine-Stream', () => {
    const built = buildChannel(
      channel('rtl', [quality('hd', 'RTL HD', {
        drmRequired: true,
        streamTypes: ['dash', 'dash_playready', 'dash_widevine', 'hls7', 'hls7_fairplay'],
      })]),
      'hd',
      true,
      3,
    );
    expect(built).toMatchObject({ eligible: true, enabled: true, quality: 'hd', streamType: 'dash_widevine', drmProtected: true });
    expect(built.note).toContain('Widevine');
  });

  it('gibt nicht nutzbaren Sendern keine GuideNumber und keinen aktiven Schalter', () => {
    const built = buildChannel(
      channel('pro7', [quality('hd', 'ProSieben HD', { drmRequired: true, streamTypes: ['hls7_fairplay'] })]),
      'hd',
      true,
      null,
    );
    expect(built.eligible).toBe(false);
    expect(built.enabled).toBe(false);
    expect(built.number).toBeNull();
    expect(built.quality).toBeNull();
    expect(built.status).toBe('drm');
  });
});
