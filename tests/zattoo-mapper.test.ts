import { describe, expect, it } from 'vitest';
import { mapZattooChannels, mapZattooGuide } from '../src/sources/zattoo-mapper.js';

describe('mapZattooChannels', () => {
  it('normalisiert Gruppen, Qualitäten, Logos und DRM-Kennzeichnung', () => {
    const catalog = mapZattooChannels(
      {
        groups: [{ name: 'National' }, { name: 'Regional' }],
        channels: [
          {
            id: 'ard',
            cid: 'ard',
            number: 1,
            title: 'Das Erste',
            group_index: 0,
            qualities: [
              {
                level: 'hd',
                title: 'Das Erste HD',
                availability: 'available',
                stream_types: ['dash', 'hls7', 'hls7_fairplay'],
                logo_white_84: '/logos/ard/white/84x48.png',
                logo_black_84: '/logos/ard/black/84x48.png',
              },
            ],
          },
          {
            id: 'rtl',
            cid: 'rtl',
            title: 'RTL',
            group_index: 1,
            qualities: [
              { level: 'HD', title: 'RTL HD', availability: 'available', drm_required: true, stream_types: ['dash_widevine'] },
              { level: 'sd', title: 'RTL', availability: 'available', stream_types: ['hls7'] },
            ],
          },
          { title: 'Ohne cid und id' },
        ],
      },
      { logoBaseUrl: 'https://images.zattic.com/logos' },
      '2026-12-27T00:00:00.000Z',
    );

    expect(catalog.fetchedAt).toBe('2026-12-27T00:00:00.000Z');
    expect(catalog.groups).toEqual(['National', 'Regional']);
    expect(catalog.channels).toHaveLength(2);
    const ard = catalog.channels[0]!;
    expect(ard).toMatchObject({ id: 'ard', cid: 'ard', title: 'Das Erste', officialNumber: '1', groupName: 'National' });
    expect(ard.qualities[0]).toMatchObject({
      level: 'hd',
      title: 'Das Erste HD',
      availability: 'available',
      drmRequired: false,
      streamTypes: ['dash', 'hls7', 'hls7_fairplay'],
      logoWhite84: 'https://images.zattic.com/logos/ard/white/84x48.png',
    });
    const rtl = catalog.channels[1]!;
    expect(rtl.groupName).toBe('Regional');
    expect(rtl.qualities[0]).toMatchObject({ level: 'hd', drmRequired: true, streamTypes: ['dash_widevine'] });
    expect(rtl.qualities[1]).toMatchObject({ level: 'sd', drmRequired: false });
  });

  it('unterstützt die ältere channel_groups-Struktur mit verschachtelten Kanälen', () => {
    const catalog = mapZattooChannels({
      channel_groups: [
        {
          name: 'Basis',
          channels: [{ cid: 'zdf', title: 'ZDF', qualities: [] }],
        },
      ],
    });
    expect(catalog.groups).toEqual(['Basis']);
    expect(catalog.channels[0]).toMatchObject({ id: 'zdf', cid: 'zdf', groupName: 'Basis', title: 'ZDF' });
  });
});

describe('mapZattooGuide', () => {
  it('normalisiert die objektförmige Guide-Antwort und ignoriert ungültige Einträge', () => {
    const guide = mapZattooGuide({
      channels: {
        ard: [
          {
            id: 445584994,
            s: 1798329900,
            e: 1798335480,
            t: 'Maria Wern, Kripo Gotland',
            et: 'Der letzte Vorhang',
            c: ['Serien'],
            g: ['Krimi'],
            s_no: 10,
            e_no: 1,
            i_t: 'abc123',
            i_url: 'http://images.zattic.com/cms/abc123/format_480x360.jpg',
            yp_r: '12',
          },
          { id: 2, s: 100, e: 100, t: 'Ohne Dauer' },
          { id: 3, s: 100, e: 200 },
          null,
        ],
      },
    });
    expect(Object.keys(guide)).toEqual(['ard']);
    expect(guide.ard).toHaveLength(1);
    expect(guide.ard![0]).toMatchObject({
      id: '445584994',
      channelId: 'ard',
      start: 1798329900,
      stop: 1798335480,
      title: 'Maria Wern, Kripo Gotland',
      subtitle: 'Der letzte Vorhang',
      description: null,
      categories: ['Serien'],
      genres: ['Krimi'],
      imageUrl: 'https://images.zattic.com/cms/abc123/format_480x360.jpg',
      season: 10,
      episode: 1,
      ageRating: '12',
    });
  });

  it('unterstützt die arrayförmige Guide-Antwort', () => {
    const guide = mapZattooGuide({
      channels: [
        {
          cid: 'zdf',
          programs: [{ id: 1, s: 100, e: 200, t: 'heute', et: 'Nachrichten', d: 'Beschreibung', i_url: 'https://images.zattic.com/x.jpg' }],
        },
      ],
    });
    expect(guide.zdf![0]).toMatchObject({ title: 'heute', subtitle: 'Nachrichten', description: 'Beschreibung' });
  });

  it('liefert bei leerer oder unbekannter Antwort eine leere Zuordnung', () => {
    expect(mapZattooGuide(null)).toEqual({});
    expect(mapZattooGuide({ channels: null })).toEqual({});
    expect(mapZattooGuide({ channels: [] })).toEqual({});
  });
});
