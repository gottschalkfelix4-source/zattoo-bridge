import path from 'node:path';
import { AppError } from '../errors.js';
import type { VodCatalog, VodItem, JellyfinExportResult } from '../domain/vod-types.js';
import type { MagentaAdapter } from '../sources/magenta-adapter.js';
import { ensureDir, normalizeBaseUrl, writeFileAtomic } from '../util/fs.js';
import type { Logger } from '../util/logger.js';

function xml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeSegment(value: string, fallback = 'Mediathek'): string {
  const cleaned = value
    .normalize('NFC')
    .replace(/[\\/\0\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  return cleaned;
}

function nfo(item: VodItem): string {
  const fields = [
    ['title', item.title],
    ['originaltitle', item.title],
    ['plot', item.description],
    ['genre', item.category],
    ['year', item.year],
    ['runtime', item.durationSec ? Math.round(item.durationSec / 60) : undefined],
    ['premiered', item.year ? `${item.year}-01-01` : undefined],
    ['thumb', item.thumbnailUrl],
    ['fanart', item.thumbnailUrl],
    ['season', item.season],
    ['episode', item.episode],
    ['showtitle', item.seriesTitle],
  ];
  const lines = fields
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `  <${key}>${xml(value)}</${key}>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<movie>\n${lines.join('\n')}\n</movie>\n`;
}

function seriesNfo(item: VodItem): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tvshow>\n  <title>${xml(item.seriesTitle || item.title)}</title>\n  <originaltitle>${xml(item.seriesTitle || item.title)}</originaltitle>\n  <plot>${xml(item.description)}</plot>\n  <genre>${xml(item.category)}</genre>\n  <year>${xml(item.year)}</year>\n  <thumb>${xml(item.thumbnailUrl)}</thumb>\n  <fanart>${xml(item.thumbnailUrl)}</fanart>\n</tvshow>\n`;
}

function episodeNfo(item: VodItem): string {
  return nfo(item).replace('<movie>', '<episodedetails>').replace('</movie>', '</episodedetails>');
}

function strmUrl(baseUrl: string, item: VodItem): string {
  const target = `${normalizeBaseUrl(baseUrl)}/stream/vod/${encodeURIComponent(item.id)}`;
  return item.playerUrl ? `${target}?player=${encodeURIComponent(item.playerUrl)}` : target;
}

/** Erzeugt eine separate Jellyfin-Bibliothek mit STRM-Dateien und NFO-Metadaten. */
export class JellyfinVodService {
  private readonly dataDir: string;
  private readonly getAdapter: () => MagentaAdapter | null;
  private readonly logger: Logger;

  constructor(options: { dataDir: string; getAdapter: () => MagentaAdapter | null; logger: Logger }) {
    this.dataDir = path.resolve(options.dataDir);
    this.getAdapter = options.getAdapter;
    this.logger = options.logger;
  }

  get libraryPath(): string {
    return path.join(this.dataDir, 'jellyfin', 'Magenta Mediathek');
  }

  async exportLibrary(baseUrl: string): Promise<JellyfinExportResult> {
    const adapter = this.getAdapter();
    if (!adapter) throw new AppError('SOURCE_NOT_MAGENTA', 'Die Mediathek ist nur mit der MagentaTV-Quelle verfügbar.', 400);
    const catalog = await adapter.fetchVodCatalog();
    const root = this.libraryPath;
    await Promise.all([
      ensureDir(path.join(root, 'Filme')),
      ensureDir(path.join(root, 'Serien')),
    ]);
    const base = normalizeBaseUrl(baseUrl);
    const usedNames = new Map<string, number>();
    let fileCount = 0;
    let itemCount = 0;
    const exportedCategories = new Set<string>();

    const writeStrm = async (filePath: string, item: VodItem): Promise<void> => {
      const key = filePath.toLowerCase();
      const occurrence = (usedNames.get(key) ?? 0) + 1;
      usedNames.set(key, occurrence);
      const target = occurrence === 1 ? filePath : filePath.replace(/(\.[^.]+)$/, `-${occurrence}$1`);
      await writeFileAtomic(target, `${strmUrl(base, item)}\n`);
      const nfoPath = target.replace(/\.strm$/i, '.nfo');
      await writeFileAtomic(nfoPath, item.mediaType === 'episode' ? episodeNfo(item) : nfo(item));
      fileCount += 1;
      itemCount += 1;
    };

    const writeItem = async (item: VodItem, categoryTitle: string): Promise<void> => {
      if (item.mediaType === 'series') return;
      const isSeries = item.mediaType === 'episode';
      const targetRoot = path.join(root, isSeries ? 'Serien' : 'Filme');
      if (isSeries) {
        const seriesDir = path.join(targetRoot, safeSegment(item.seriesTitle || item.category, 'Serie'));
        const seasonDir = path.join(seriesDir, `Staffel ${item.season ?? 1}`);
        await ensureDir(seasonDir);
        await writeStrm(path.join(seasonDir, `${safeSegment(item.title, 'Episode')}.strm`), item);
      } else {
        await ensureDir(targetRoot);
        await writeStrm(path.join(targetRoot, `${safeSegment(item.title, 'Film')}.strm`), item);
      }
      exportedCategories.add(categoryTitle);
    };

    for (const category of catalog.categories) {
      for (const item of category.items) {
        if (item.mediaType === 'series') {
          const seriesDir = path.join(root, 'Serien', safeSegment(item.seriesTitle || item.title, 'Serie'));
          await ensureDir(seriesDir);
          await writeFileAtomic(path.join(seriesDir, 'tvshow.nfo'), seriesNfo(item));
          const expanded = typeof adapter.fetchVodDetails === 'function'
            ? await adapter.fetchVodDetails(item)
            : [item];
          for (const episode of expanded) await writeItem(episode, category.title);
          exportedCategories.add(category.title);
          continue;
        }
        const expanded = typeof adapter.fetchVodDetails === 'function'
          ? await adapter.fetchVodDetails(item)
          : [item];
        for (const detailed of expanded) await writeItem(detailed, category.title);
      }
    }

    const manifest = {
      source: 'magenta',
      generatedAt: new Date().toISOString(),
      libraryPath: root,
      baseUrl: base,
      categories: catalog.categories.map((category) => ({ id: category.id, title: category.title })),
      items: catalog.items.map((item) => ({ id: item.id, title: item.title, mediaType: item.mediaType })),
    };
    await writeFileAtomic(path.join(root, 'export.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    this.logger.info('jellyfin-vod', `Jellyfin-Mediathek exportiert: ${fileCount} STRM-Dateien in ${exportedCategories.size} Kategorien.`);
    return {
      libraryPath: root,
      baseUrl: base,
      fileCount,
      categoryCount: exportedCategories.size,
      itemCount,
    };
  }
}
