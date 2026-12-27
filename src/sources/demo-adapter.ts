import type {
  ProviderStatus,
  RawChannel,
  RawChannelCatalog,
  RawProgram,
  RawQuality,
  ResolvedStream,
} from '../domain/types.js';
import type { SourceAdapter, StreamRequest } from './types.js';

interface DemoProgramTemplate {
  title: string;
  subtitle?: string;
  description: string;
  category: string;
  minutes: number;
  episode?: number;
  season?: number;
}

function quality(
  level: string,
  title: string,
  options: { available?: boolean; drmRequired?: boolean } = {},
): RawQuality {
  return {
    level,
    title,
    availability: options.available === false ? 'login_subscribable' : 'available',
    drmRequired: options.drmRequired === true,
    streamTypes: ['hls7', 'hls', 'dash'],
  };
}

const DEMO_GROUPS = ['National', 'Regional'];

function demoChannel(
  cid: string,
  title: string,
  groupIndex: number,
  qualities: RawQuality[],
  order: number,
): RawChannel {
  return {
    id: cid,
    cid,
    title,
    officialNumber: null,
    isRadio: false,
    groupIndex,
    groupName: DEMO_GROUPS[groupIndex] ?? 'Weitere Sender',
    order,
    qualities,
  };
}

const DEMO_CHANNELS: RawChannel[] = [
  demoChannel('demo-ard', 'Das Erste', 0, [quality('hd', 'Das Erste HD')], 0),
  demoChannel('demo-zdf', 'ZDF', 0, [quality('hd', 'ZDF HD')], 1),
  demoChannel('demo-arte', 'arte', 0, [quality('hd', 'arte HD')], 2),
  demoChannel('demo-3sat', '3sat', 0, [quality('hd', '3sat HD')], 3),
  demoChannel('demo-kika', 'KiKA', 0, [quality('hd', 'KiKA HD')], 4),
  // HD ist DRM-geschützt und wird über den klaren Stream durchgereicht; SD dient als Fallback bei SD-Präferenz.
  demoChannel('demo-rtl', 'RTL', 0, [quality('hd', 'RTL HD', { drmRequired: true }), quality('sd', 'RTL')], 5),
  demoChannel('demo-vox', 'VOX', 0, [quality('hd', 'VOX HD', { drmRequired: true }), quality('sd', 'VOX')], 6),
  // Nur DRM-geschützt verfügbar: wird als klarer HLS-Stream durchgereicht.
  demoChannel('demo-pro7', 'ProSieben', 0, [quality('hd', 'ProSieben HD', { drmRequired: true })], 7),
  // Nicht im Demo-Abo enthalten.
  demoChannel('demo-sport', 'Demo Sport', 0, [quality('hd', 'Demo Sport HD', { available: false })], 8),
  demoChannel('demo-ndr', 'NDR Fernsehen', 1, [quality('hd', 'NDR Fernsehen HD')], 9),
];

function scheduleFor(cid: string): DemoProgramTemplate[] {
  if (cid === 'demo-kika') {
    return [
      { title: 'Die Sendung mit der Maus', subtitle: 'Lach- und Sachgeschichten', description: 'Wissen und Spaß für junge Zuschauerinnen und Zuschauer.', category: 'Kinder', minutes: 30 },
      { title: 'KiKA Live', subtitle: 'Das Magazin für Kinder', description: 'Themen aus dem Alltag von Kindern, prominent moderiert.', category: 'Kinder', minutes: 30 },
      { title: 'Schloss Einstein', subtitle: 'Folge 812', description: 'Schulalltag und Freundschaften im Internat.', category: 'Serie', minutes: 25, season: 27, episode: 12 },
      { title: 'Wissen macht Ah!', subtitle: 'Warum ist der Himmel blau?', description: 'Unterhaltsame Antworten auf Alltagsfragen.', category: 'Wissen', minutes: 25 },
      { title: 'KiKA Kompakt', subtitle: 'Nachrichten für Kinder', description: 'Die wichtigsten Meldungen des Tages, kindgerecht erklärt.', category: 'Nachrichten', minutes: 10 },
      { title: 'Trickfilmzeit', subtitle: 'Kurze Animationsfilme', description: 'Eine Auswahl liebevoll animierter Kurzfilme.', category: 'Kinder', minutes: 30 },
      { title: 'Erde an Zukunft', subtitle: 'Ideen für morgen', description: 'Junge Menschen zeigen Lösungen für eine nachhaltige Zukunft.', category: 'Dokumentation', minutes: 25 },
      { title: 'Nachrichten für Kinder', subtitle: 'KiKA Nachrichten', description: 'Aktuelle Nachrichten aus Deutschland und der Welt.', category: 'Nachrichten', minutes: 10 },
      { title: 'Ein Fall für die Erdmännchen', subtitle: 'Detektivgeschichten', description: 'Die Erdmännchen lösen kleine Rätsel.', category: 'Kinder', minutes: 25 },
      { title: 'Die Pfefferkörner', subtitle: 'Neue Folge', description: 'Fünf Freunde ermitteln in Hamburg.', category: 'Serie', minutes: 30, season: 21, episode: 4 },
      { title: 'Baumhaus', subtitle: 'Das KiKA-Magazin', description: 'Spaß, Wissen und Gäste im Baumhaus.', category: 'Kinder', minutes: 30 },
      { title: 'Bernd das Brot', subtitle: 'Brotige Aussichten', description: 'Bernd muss mal wieder wider Willen unterhalten.', category: 'Kinder', minutes: 30 },
      { title: 'KiKA Wetter', subtitle: 'Wetter und Aussichten', description: 'Das Wetter für die kommenden Tage.', category: 'Wetter', minutes: 10 },
      { title: 'Kurzfilme am Nachmittag', subtitle: 'Geschichten in Bildern', description: 'Kreative Kurzfilme für die ganze Familie.', category: 'Kinder', minutes: 30 },
      { title: 'Iss mir nicht die Ohren weg', subtitle: 'Kochshow für Kinder', description: 'Gesunde Rezepte, einfach erklärt.', category: 'Kochen', minutes: 25 },
      { title: 'KiKA Nachrichten', subtitle: 'Nachrichten für Kinder', description: 'Kindgerechte Nachrichten aus aller Welt.', category: 'Nachrichten', minutes: 10 },
    ];
  }

  const channelFlavor: Record<string, string> = {
    'demo-ard': 'Das Erste',
    'demo-zdf': 'ZDF',
    'demo-arte': 'arte',
    'demo-3sat': '3sat',
    'demo-rtl': 'RTL',
    'demo-vox': 'VOX',
    'demo-ndr': 'NDR Fernsehen',
  };
  const flavor = channelFlavor[cid] ?? 'Demokanal';

  return [
    { title: 'Nachrichten', subtitle: 'Der Überblick am Morgen', description: `Aktuelle Nachrichten und Hintergründe auf ${flavor}.`, category: 'Nachrichten', minutes: 30 },
    { title: 'Morgenmagazin', subtitle: 'Guten Morgen, Deutschland', description: 'Nachrichten, Wetter, Verkehr und Gespräche zum Start in den Tag.', category: 'Magazin', minutes: 60 },
    { title: 'Ratgeber', subtitle: 'Wissen für den Alltag', description: 'Praktische Tipps zu Gesundheit, Geld und Zusammenleben.', category: 'Ratgeber', minutes: 30 },
    { title: 'Die große Show', subtitle: 'Gäste, Musik und Geschichten', description: 'Unterhaltung mit Gästen aus Musik, Film und Gesellschaft.', category: 'Unterhaltung', minutes: 90 },
    { title: 'Mittagsmagazin', subtitle: 'Nachrichten und Hintergründe', description: 'Das Magazin zur Mittagszeit mit Reportagen und Interviews.', category: 'Magazin', minutes: 60 },
    { title: 'Serie am Nachmittag', subtitle: 'Folge 42', description: 'Neue Wendungen in der beliebten Serie.', category: 'Serie', minutes: 45, season: 3, episode: 42 },
    { title: 'Naturdokumentation', subtitle: 'Wilde Küsten', description: 'Atemberaubende Landschaften und ihre Bewohner.', category: 'Dokumentation', minutes: 45 },
    { title: 'Abendschau', subtitle: 'Nachrichten aus der Region', description: 'Was die Region bewegt – kompakt und nah dran.', category: 'Regional', minutes: 30 },
    { title: 'Krimi am Abend', subtitle: 'Der letzte Zeuge', description: 'Ein Ermittlerteam stößt auf ein altes Geheimnis.', category: 'Film', minutes: 90, season: 1, episode: 1 },
    { title: 'Talkshow', subtitle: 'Menschen und Meinungen', description: 'Ein Thema, mehrere Perspektiven und ein offenes Gespräch.', category: 'Talk', minutes: 60 },
    { title: 'Spätausgabe', subtitle: 'Nachrichten am Abend', description: 'Die Zusammenfassung des Tages mit Analyse und Ausblick.', category: 'Nachrichten', minutes: 30 },
  ];
}

function toDemoEpg(cid: string, windowStart: number, windowEnd: number, rotation = 0): RawProgram[] {
  const templates = scheduleFor(cid);
  const cycle = templates.reduce((sum, item) => sum + item.minutes, 0) * 60;
  const programs: RawProgram[] = [];
  const firstCycle = Math.floor(windowStart / cycle) - 1;
  const lastCycle = Math.floor(windowEnd / cycle) + 1;

  for (let cycleIndex = firstCycle; cycleIndex <= lastCycle; cycleIndex += 1) {
    let offsetMinutes = 0;
    for (let step = 0; step < templates.length; step += 1) {
      // Jeder Demokanal startet an einer anderen Stelle seines Programmschemas.
      const item = templates[(step + rotation) % templates.length]!;
      const start = cycleIndex * cycle + offsetMinutes * 60;
      const stop = start + item.minutes * 60;
      offsetMinutes += item.minutes;
      if (stop <= windowStart || start >= windowEnd) continue;
      programs.push({
        id: `${cid}:${start}`,
        channelId: cid,
        start,
        stop,
        title: item.title,
        subtitle: item.subtitle ?? null,
        description: item.description,
        categories: [item.category],
        genres: [],
        imageUrl: null,
        season: item.season ?? null,
        episode: item.episode ?? null,
        ageRating: null,
      });
    }
  }
  return programs.sort((a, b) => a.start - b.start);
}

/** Deterministische Demo-Quelle: echte HDHomeRun- und XMLTV-Ausgabe ohne Zattoo-Zugang. */
export class DemoAdapter implements SourceAdapter {
  readonly kind = 'demo' as const;
  private connected = true;
  private lastConnectedAt: string | null = new Date().toISOString();

  getStatus(): ProviderStatus {
    return {
      kind: 'demo',
      state: this.connected ? 'connected' : 'unconfigured',
      message: this.connected ? 'Demo-Modus aktiv – es werden keine Zattoo-Daten verwendet.' : 'Demo-Modus pausiert.',
      accountLabel: 'Demo-Konto',
      country: 'DE',
      serviceCountry: 'DE',
      authenticated: this.connected,
      lastError: null,
      lastErrorCode: null,
      lastConnectedAt: this.lastConnectedAt,
      capabilities: { replay: false, recording: false },
    };
  }

  async init(): Promise<void> {
    this.connected = true;
    this.lastConnectedAt = new Date().toISOString();
  }

  async connect(): Promise<void> {
    this.connected = true;
    this.lastConnectedAt = new Date().toISOString();
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  async fetchChannels(): Promise<RawChannelCatalog> {
    return {
      channels: DEMO_CHANNELS.map((channel) => ({
        ...channel,
        qualities: channel.qualities.map((entry) => ({ ...entry, streamTypes: [...entry.streamTypes] })),
      })),
      groups: [...DEMO_GROUPS],
      fetchedAt: new Date().toISOString(),
    };
  }

  async fetchGuide(start: number, end: number): Promise<Record<string, RawProgram[]>> {
    const result: Record<string, RawProgram[]> = {};
    DEMO_CHANNELS.forEach((channel, index) => {
      result[channel.cid] = toDemoEpg(channel.cid, start, end, index);
    });
    return result;
  }

  async resolveLiveStream(request: StreamRequest): Promise<ResolvedStream> {
    return {
      url: `demo://channel/${encodeURIComponent(request.channelId)}`,
      streamType: 'demo',
      headers: {},
      note: 'Demo-Testsignal',
    };
  }
}
