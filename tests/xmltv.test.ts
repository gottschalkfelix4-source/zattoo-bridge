import { describe, expect, it } from 'vitest';
import { XMLValidator, XMLParser } from 'fast-xml-parser';
import type { Channel, EpgProgram } from '../src/domain/types.js';
import { buildXmltv, escapeXml, formatXmltvTime } from '../src/epg/xmltv.js';

function channel(id: string, name: string, number: number): Channel {
  return {
    id,
    name,
    group: 'National',
    order: 0,
    number,
    quality: 'hd',
    hd: true,
    logoUrl: `https://images.zattic.com/logos/${id}/white/84x48.png`,
    status: 'ready',
    eligible: true,
    enabled: true,
    sdFallback: false,
    drmProtected: false,
    note: null,
    streamType: 'hls7',
    availableQualities: [],
  };
}

function program(overrides: Partial<EpgProgram> = {}): EpgProgram {
  return {
    id: 'p1',
    channelId: 'ard',
    start: Date.UTC(2026, 6, 1, 18, 0, 0) / 1000,
    stop: Date.UTC(2026, 6, 1, 19, 30, 0) / 1000,
    title: 'Tatort: Der letzte Fall & mehr',
    subtitle: 'Folge <100>',
    description: 'Ein "Krimi" mit \u0001 ungültigem Zeichen.',
    categories: ['Film', 'Krimi', 'Film'],
    imageUrl: 'https://images.zattic.com/cms/abc/format_480x360.jpg',
    season: 3,
    episode: 12,
    ageRating: '12',
    ...overrides,
  };
}

describe('formatXmltvTime', () => {
  it('formatiert Winterzeit mit +0100', () => {
    expect(formatXmltvTime(Date.UTC(2026, 0, 15, 12, 0, 0) / 1000, 'Europe/Berlin')).toBe('20260115130000 +0100');
  });

  it('formatiert Sommerzeit mit +0200', () => {
    expect(formatXmltvTime(Date.UTC(2026, 6, 1, 12, 0, 0) / 1000, 'Europe/Berlin')).toBe('20260701140000 +0200');
  });

  it('formatiert UTC mit +0000', () => {
    expect(formatXmltvTime(Date.UTC(2026, 6, 1, 12, 0, 0) / 1000, 'UTC')).toBe('20260701120000 +0000');
  });
});

describe('buildXmltv', () => {
  it('erzeugt valides XMLTV mit Kanälen, Sendungen, Genres, Episoden, Bewertung und Icons', () => {
    const channels = [channel('zdf', 'ZDF HD', 2), channel('ard', 'Das Erste HD', 1)];
    const firstStart = Date.UTC(2026, 6, 1, 18, 0, 0) / 1000;
    const programs = new Map<string, EpgProgram[]>([
      ['ard', [program(), program({ id: 'p2', start: firstStart + 7200, stop: firstStart + 9000, title: 'Spätausgabe', season: null, episode: null, ageRating: null, description: null })]],
    ]);
    const xml = buildXmltv({
      channels,
      programsByChannel: programs,
      timeZone: 'Europe/Berlin',
      generatedAt: new Date('2026-07-01T12:00:00Z'),
    });

    expect(XMLValidator.validate(xml)).toBe(true);
    const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false }).parse(xml);
    expect(parsed.tv['@_generator-info-name']).toBe('Zattoo HDHomeRun Bridge');
    expect(parsed.tv.channel).toHaveLength(2);
    expect(parsed.tv.channel[0]['@_id']).toBe('ard');
    expect(parsed.tv.channel[0]['display-name']).toEqual({ '@_lang': 'de', '#text': 'Das Erste HD' });
    expect(parsed.tv.channel[0].icon['@_src']).toContain('/logos/ard/');
    expect(parsed.tv.channel[1]['@_id']).toBe('zdf');
    expect(parsed.tv.programme).toHaveLength(2);
    const first = parsed.tv.programme[0];
    expect(first['@_channel']).toBe('ard');
    expect(first['@_start']).toBe('20260701200000 +0200');
    expect(first['@_stop']).toBe('20260701213000 +0200');
    expect(first.title).toEqual({ '@_lang': 'de', '#text': 'Tatort: Der letzte Fall & mehr' });
    expect(first['sub-title']).toEqual({ '@_lang': 'de', '#text': 'Folge <100>' });
    expect(first.desc).toEqual({ '@_lang': 'de', '#text': 'Ein "Krimi" mit  ungültigem Zeichen.' });
    expect(first.category).toEqual([
      { '@_lang': 'de', '#text': 'Film' },
      { '@_lang': 'de', '#text': 'Krimi' },
    ]);
    expect(first['episode-num']).toEqual([
      { '@_system': 'xmltv_ns', '#text': '2.11.' },
      { '@_system': 'onscreen', '#text': 'S03E12' },
    ]);
    expect(first.rating).toEqual({ '@_system': 'FSK', value: '12' });
    expect(first.icon['@_src']).toContain('/cms/abc/');
    const second = parsed.tv.programme[1];
    expect(second['episode-num']).toBeUndefined();
    expect(second.rating).toBeUndefined();
    expect(second.desc).toBeUndefined();
  });

  it('lässt deaktivierte oder nicht übergebene Sender und Sender ohne Programme sauber aus', () => {
    const xml = buildXmltv({
      channels: [channel('ard', 'Das Erste HD', 1), channel('zdf', 'ZDF HD', 2)],
      programsByChannel: new Map(),
      timeZone: 'UTC',
    });
    expect(XMLValidator.validate(xml)).toBe(true);
    const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' }).parse(xml);
    expect(parsed.tv.channel).toHaveLength(2);
    expect(parsed.tv.programme).toBeUndefined();
  });

  it('escaped Sonderzeichen und entfernt für XML 1.0 unzulässige Steuerzeichen', () => {
    expect(escapeXml(`A & B < C > "D" 'E' \u0000\u000B`)).toBe('A &amp; B &lt; C &gt; &quot;D&quot; &apos;E&apos; ');
  });
});
