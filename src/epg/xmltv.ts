import type { Channel, EpgProgram } from '../domain/types.js';

export function escapeXml(value: unknown): string {
  return String(value)
    // XML 1.0 erlaubt nur Tab, LF, CR sowie die Zeichen ab U+0020.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Formatiert einen Unix-Zeitstempel als XMLTV-Zeit in der angegebenen Zeitzone,
 * inklusive korrektem Sommer-/Winterzeit-Offset, z. B. "20260701120000 +0200".
 */
export function formatXmltvTime(unixSeconds: number, timeZone: string): string {
  const date = new Date(unixSeconds * 1000);
  const formatter = getFormatter(timeZone);
  const parts = formatter.formatToParts(date);
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const year = values.year ?? 1970;
  const month = values.month ?? 1;
  const day = values.day ?? 1;
  const hour = values.hour ?? 0;
  const minute = values.minute ?? 0;
  const second = values.second ?? 0;
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetMinutes = Math.round((localAsUtc - unixSeconds * 1000) / 60_000);
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absolute = Math.abs(offsetMinutes);
  const offsetHours = Math.floor(absolute / 60);
  const offsetRemaining = absolute % 60;
  const pad = (number: number, length = 2): string => String(number).padStart(length, '0');
  return `${pad(year, 4)}${pad(month)}${pad(day)}${pad(hour)}${pad(minute)}${pad(second)} ${sign}${pad(offsetHours)}${pad(offsetRemaining)}`;
}

export interface XmltvOptions {
  channels: readonly Channel[];
  programsByChannel: ReadonlyMap<string, readonly EpgProgram[]>;
  timeZone: string;
  generatedAt?: Date;
  providerName?: string;
}

function* xmltvLines(options: XmltvOptions): Generator<string, void, void> {
  const { channels, programsByChannel, timeZone } = options;
  const providerName = options.providerName ?? 'Zattoo';
  const generatedAt = options.generatedAt ?? new Date();
  const sortedChannels = [...channels].sort((a, b) => (a.number ?? 999999) - (b.number ?? 999999));
  yield '<?xml version="1.0" encoding="UTF-8"?>';
  yield '<!DOCTYPE tv SYSTEM "xmltv.dtd">';
  yield `<tv generator-info-name="${escapeXml(providerName)} HDHomeRun Bridge" source-info-name="${escapeXml(providerName)}" date="${generatedAt.toISOString().slice(0, 10).replace(/-/g, '')}">`;

  for (const channel of sortedChannels) {
    yield `  <channel id="${escapeXml(channel.id)}">`;
    yield `    <display-name lang="de">${escapeXml(channel.name)}</display-name>`;
    if (channel.logoUrl) yield `    <icon src="${escapeXml(channel.logoUrl)}"/>`;
    yield '  </channel>';
  }

  for (const channel of sortedChannels) {
    const programs = [...(programsByChannel.get(channel.id) ?? [])].sort((a, b) => a.start - b.start);
    for (const program of programs) {
      if (!program.title || program.stop <= program.start) continue;
      yield `  <programme start="${formatXmltvTime(program.start, timeZone)}" stop="${formatXmltvTime(program.stop, timeZone)}" channel="${escapeXml(channel.id)}">`;
      yield `    <title lang="de">${escapeXml(program.title)}</title>`;
      if (program.subtitle) yield `    <sub-title lang="de">${escapeXml(program.subtitle)}</sub-title>`;
      if (program.description) yield `    <desc lang="de">${escapeXml(program.description)}</desc>`;
      if (program.categories.length > 0) {
        const categories = [...new Set(program.categories)].slice(0, 8);
        for (const category of categories) yield `    <category lang="de">${escapeXml(category)}</category>`;
      }
      const hasEpisode = program.episode !== null || program.season !== null;
      if (hasEpisode) {
        const seasonIndex = program.season !== null && program.season > 0 ? String(program.season - 1) : '';
        const episodeIndex = program.episode !== null && program.episode > 0 ? String(program.episode - 1) : '';
        yield `    <episode-num system="xmltv_ns">${seasonIndex}.${episodeIndex}.</episode-num>`;
        if (program.episode !== null && program.episode > 0) {
          const onscreen = program.season !== null && program.season > 0
            ? `S${String(program.season).padStart(2, '0')}E${String(program.episode).padStart(2, '0')}`
            : `E${String(program.episode).padStart(2, '0')}`;
          yield `    <episode-num system="onscreen">${escapeXml(onscreen)}</episode-num>`;
        }
      }
      if (program.ageRating) {
        const system = /^\d+$/.test(program.ageRating.trim()) ? 'FSK' : 'Zattoo';
        yield `    <rating system="${system}"><value>${escapeXml(program.ageRating)}</value></rating>`;
      }
      if (program.imageUrl) yield `    <icon src="${escapeXml(program.imageUrl)}"/>`;
      yield '  </programme>';
    }
  }

  yield '</tv>';
  yield '';
}

export function buildXmltv(options: XmltvOptions): string {
  return [...xmltvLines(options)].join('\n');
}

/**
 * Wie `buildXmltv`, gibt aber regelmäßig an den Event-Loop zurück, damit
 * laufende Streams bei großen EPG-Dateien nicht ins Stocken geraten.
 */
export async function buildXmltvAsync(options: XmltvOptions, yieldEveryLines = 1500): Promise<string> {
  const lines: string[] = [];
  let count = 0;
  for (const line of xmltvLines(options)) {
    lines.push(line);
    count += 1;
    if (count >= yieldEveryLines) {
      count = 0;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  return lines.join('\n');
}
