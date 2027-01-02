import path from 'node:path';
import { readdir, rm, rmdir } from 'node:fs/promises';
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
  private exportChain: Promise<unknown> = Promise.resolve();

  constructor(options: { dataDir: string; getAdapter: () => MagentaAdapter | null; logger: Logger }) {
    this.dataDir = path.resolve(options.dataDir);
    this.getAdapter = options.getAdapter;
    this.logger = options.logger;
  }

  get libraryPath(): string {
    return path.join(this.dataDir, 'jellyfin', 'Magenta Mediathek');
  }

  private async cleanupLibrary(expectedFiles: Set<string>): Promise<number> {
    const root = this.libraryPath;
    const preservedDirectories = new Set([
      path.resolve(path.join(root, 'Filme')),
      path.resolve(path.join(root, 'Serien')),
    ]);
    let removed = 0;
    const clean = async (directory: string, isRoot = false): Promise<void> => {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await clean(entryPath);
          continue;
        }
        if (!/\.(strm|nfo)$/i.test(entry.name)) continue;
        if (expectedFiles.has(path.resolve(entryPath))) continue;
        await rm(entryPath, { force: true });
        removed += 1;
      }
      if (!isRoot && !preservedDirectories.has(path.resolve(directory))) {
        // Leere Staffel-, Serien- und alte Kategorieordner werden aufgeräumt.
        await rmdir(directory).catch(() => undefined);
      }
    };
    // Auch Ordner aus dem früheren Layout (Kategorien direkt unter dem Exportroot)
    // werden bereinigt, nicht nur die neuen Oberordner Filme und Serien.
    await clean(root, true);
    return removed;
  }

  async exportLibrary(baseUrl: string): Promise<JellyfinExportResult> {
    const run = this.exportChain.then(() => this.doExport(baseUrl));
    this.exportChain = run.catch(() => undefined);
    return run;
  }

  private async doExport(baseUrl: string): Promise<JellyfinExportResult> {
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
    let skippedItems = 0;
    const exportedCategories = new Set<string>();
    const writtenFiles = new Set<string>();

    const expandDetails = async (item: VodItem): Promise<VodItem[] | null> => {
      if (typeof adapter.fetchVodDetails !== 'function') return [item];
      try {
        const expanded = await adapter.fetchVodDetails(item);
        if (expanded.length === 0) {
          skippedItems += 1;
          this.logger.warn('jellyfin-vod', `VOD-Eintrag ${item.id} wurde nicht verfügbar und übersprungen.`);
          return null;
        }
        return expanded;
      } catch (error) {
        if (error instanceof AppError && (error.code === 'MAGENTA_VOD_HTTP' || error.code === 'MAGENTA_VOD_PARSE')) {
          skippedItems += 1;
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn('jellyfin-vod', `VOD-Eintrag ${item.id} konnte nicht exportiert werden und wird übersprungen: ${message}`);
          return null;
        }
        throw error;
      }
    };

    const writeStrm = async (filePath: string, item: VodItem): Promise<void> => {
      const key = filePath.toLowerCase();
      const occurrence = (usedNames.get(key) ?? 0) + 1;
      usedNames.set(key, occurrence);
      const target = occurrence === 1 ? filePath : filePath.replace(/(\.[^.]+)$/, `-${occurrence}$1`);
      await writeFileAtomic(target, `${strmUrl(base, item)}\n`);
      const nfoPath = target.replace(/\.strm$/i, '.nfo');
      await writeFileAtomic(nfoPath, item.mediaType === 'episode' ? episodeNfo(item) : nfo(item));
      writtenFiles.add(path.resolve(target));
      writtenFiles.add(path.resolve(nfoPath));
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
        const expanded = await expandDetails(item);
        if (!expanded) continue;
        if (item.mediaType === 'series') {
          const seriesDir = path.join(root, 'Serien', safeSegment(item.seriesTitle || item.title, 'Serie'));
          await ensureDir(seriesDir);
          const tvshowPath = path.join(seriesDir, 'tvshow.nfo');
          await writeFileAtomic(tvshowPath, seriesNfo(item));
          writtenFiles.add(path.resolve(tvshowPath));
          for (const episode of expanded) await writeItem(episode, category.title);
          exportedCategories.add(category.title);
          continue;
        }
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
    const removedFiles = await this.cleanupLibrary(writtenFiles);
    this.logger.info('jellyfin-vod', `Jellyfin-Mediathek exportiert: ${fileCount} STRM-Dateien, ${skippedItems} nicht verfügbare Einträge übersprungen, ${removedFiles} veraltete Dateien entfernt.`);
    return {
      libraryPath: root,
      baseUrl: base,
      fileCount,
      categoryCount: exportedCategories.size,
      itemCount,
      removedFiles,
      skippedItems,
    };
  }
}
