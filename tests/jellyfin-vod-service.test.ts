import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { VodCatalog, VodItem } from '../src/domain/vod-types.js';
import { JellyfinVodService } from '../src/services/jellyfin-vod-service.js';
import { AppError } from '../src/errors.js';
import type { MagentaAdapter } from '../src/sources/magenta-adapter.js';
import { Logger } from '../src/util/logger.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function movie(id: string, title: string): VodItem {
  return {
    id,
    title,
    mediaType: 'movie',
    category: 'Action',
    description: 'Plot',
    year: 2024,
    durationSec: 5400,
    thumbnailUrl: 'https://img.test/film.jpg',
  };
}

function series(id: string, title: string): VodItem {
  return {
    id,
    title,
    mediaType: 'series',
    category: 'Drama',
    seriesTitle: title,
    season: 1,
  };
}

function episode(id: string, title: string, seriesTitle: string): VodItem {
  return {
    id,
    title,
    mediaType: 'episode',
    category: 'Drama',
    seriesTitle,
    season: 1,
    episode: 1,
  };
}

function catalog(items: VodItem[]): VodCatalog {
  const categories = new Map<string, VodCatalog['categories'][number]>();
  for (const item of items) {
    const category = categories.get(item.category) ?? { id: item.category, title: item.category, items: [] };
    category.items.push(item);
    categories.set(item.category, category);
  }
  return {
    source: 'magenta',
    fetchedAt: new Date().toISOString(),
    categories: [...categories.values()],
    items,
  };
}

describe('JellyfinVodService', () => {
  it('schreibt Filme und Serien in getrennte Oberordner mit STRM- und NFO-Dateien', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-vod-'));
    directories.push(dataDir);
    const initialCatalog = catalog([
      movie('movie-1', 'Ein Film'),
      series('series-1', 'Eine Serie'),
      episode('episode-1', 'Pilot', 'Eine Serie'),
    ]);
    const adapter = {
      fetchVodCatalog: async () => initialCatalog,
    } as MagentaAdapter;
    const service = new JellyfinVodService({
      dataDir,
      getAdapter: () => adapter,
      logger: new Logger(20, 'error'),
    });
    const result = await service.exportLibrary('http://localhost:8300/');
    expect(result).toMatchObject({ fileCount: 2, categoryCount: 2, itemCount: 2, removedFiles: 0 });
    const moviePath = path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Filme', 'Ein Film.strm');
    const episodePath = path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Serien', 'Eine Serie', 'Staffel 1', 'Pilot.strm');
    expect(await readFile(moviePath, 'utf8')).toBe('http://localhost:8300/stream/vod/movie-1\n');
    expect(await readFile(episodePath, 'utf8')).toBe('http://localhost:8300/stream/vod/episode-1\n');
    expect(await readFile(moviePath.replace(/\.strm$/, '.nfo'), 'utf8')).toContain('<title>Ein Film</title>');
    expect(await readFile(episodePath.replace(/\.strm$/, '.nfo'), 'utf8')).toContain('<episodedetails>');
    expect(await readFile(path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Serien', 'Eine Serie', 'tvshow.nfo'), 'utf8')).toContain('<tvshow>');
  });

  it('bereinigt entfernte Filme, Episoden, tvshow.nfo und leere Staffelordner', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-vod-cleanup-'));
    directories.push(dataDir);
    let currentCatalog = catalog([
      movie('old-movie', 'Entfernter Film'),
      movie('keep-movie', 'Bleibender Film'),
      series('keep-series', 'Bleibende Serie'),
      episode('keep-episode', 'Alte Episode', 'Bleibende Serie'),
      series('old-series', 'Alte Serie'),
      episode('old-episode', 'Alte Episode', 'Alte Serie'),
    ]);
    const adapter = {
      fetchVodCatalog: async () => currentCatalog,
    } as MagentaAdapter;
    const service = new JellyfinVodService({
      dataDir,
      getAdapter: () => adapter,
      logger: new Logger(20, 'error'),
    });
    const root = path.join(dataDir, 'jellyfin', 'Magenta Mediathek');
    await service.exportLibrary('http://localhost:8300');

    // Dateien aus dem früheren Kategorie-Layout müssen ebenfalls bereinigt werden.
    const legacyDir = path.join(root, 'Legacy Kategorie');
    await mkdir(legacyDir, { recursive: true });
    await writeFile(path.join(legacyDir, 'Veralteter Film.strm'), 'http://localhost:8300/stream/vod/legacy\n');
    await writeFile(path.join(legacyDir, 'Veralteter Film.nfo'), '<movie />\n');

    // Die Serie bleibt, aber ihre Episode verschwindet. Die alte Serie wird ganz entfernt.
    currentCatalog = catalog([
      movie('keep-movie', 'Bleibender Film'),
      movie('new-movie', 'Neuer Film'),
      series('keep-series', 'Bleibende Serie'),
    ]);
    const result = await service.exportLibrary('http://localhost:8300');
    expect(result).toMatchObject({ fileCount: 2, itemCount: 2, removedFiles: 9 });
    expect(existsSync(path.join(root, 'Filme', 'Entfernter Film.strm'))).toBe(false);
    expect(existsSync(path.join(root, 'Filme', 'Entfernter Film.nfo'))).toBe(false);
    expect(existsSync(path.join(root, 'Filme', 'Neuer Film.strm'))).toBe(true);
    expect(existsSync(path.join(root, 'Serien', 'Bleibende Serie', 'Staffel 1', 'Alte Episode.strm'))).toBe(false);
    expect(existsSync(path.join(root, 'Serien', 'Bleibende Serie', 'Staffel 1'))).toBe(false);
    expect(existsSync(path.join(root, 'Serien', 'Bleibende Serie', 'tvshow.nfo'))).toBe(true);
    expect(existsSync(path.join(root, 'Serien', 'Alte Serie'))).toBe(false);
    expect(existsSync(legacyDir)).toBe(false);
  });

  it('löscht bei einem fehlgeschlagenen Katalogabruf keine vorhandenen Exportdateien', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-vod-failure-'));
    directories.push(dataDir);
    let shouldFail = false;
    const adapter = {
      fetchVodCatalog: async () => {
        if (shouldFail) throw new Error('Katalog nicht verfügbar');
        return catalog([movie('keep-movie', 'Bleibender Film')]);
      },
    } as MagentaAdapter;
    const service = new JellyfinVodService({
      dataDir,
      getAdapter: () => adapter,
      logger: new Logger(20, 'error'),
    });
    await service.exportLibrary('http://localhost:8300');
    shouldFail = true;
    await expect(service.exportLibrary('http://localhost:8300')).rejects.toThrow('Katalog nicht verfügbar');
    const moviePath = path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Filme', 'Bleibender Film.strm');
    expect(existsSync(moviePath)).toBe(true);
    expect(existsSync(moviePath.replace(/\.strm$/, '.nfo'))).toBe(true);
  });

  it('überspringt unavailable Detail-Endpunkte, ohne den gesamten Export abzubrechen', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-vod-skip-'));
    directories.push(dataDir);
    const adapter = {
      fetchVodCatalog: async () => catalog([
        movie('available-movie', 'Verfügbare Film'),
        movie('unavailable-movie', 'Nicht verfügbarer Film'),
      ]),
      fetchVodDetails: async (item: VodItem) => {
        if (item.id === 'unavailable-movie') {
          throw new AppError('MAGENTA_VOD_HTTP', 'MagentaTV antwortet mit HTTP 400.', 502, true);
        }
        return [item];
      },
    } as MagentaAdapter;
    const service = new JellyfinVodService({
      dataDir,
      getAdapter: () => adapter,
      logger: new Logger(20, 'error'),
    });
    const result = await service.exportLibrary('http://localhost:8300');
    expect(result).toMatchObject({ fileCount: 1, itemCount: 1, skippedItems: 1 });
    const root = path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Filme');
    expect(existsSync(path.join(root, 'Verfügbare Film.strm'))).toBe(true);
    expect(existsSync(path.join(root, 'Nicht verfügbarer Film.strm'))).toBe(false);
  });

  it('meldet eine fehlende Mediathek-Session weiterhin als Anmeldung erforderlich', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-vod-login-'));
    directories.push(dataDir);
    const adapter = {
      fetchVodCatalog: async () => catalog([movie('movie-1', 'Ein Film')]),
      fetchVodDetails: async () => {
        throw new AppError('MAGENTA_LOGIN_REQUIRED', 'Mediathek-Session fehlt.', 401);
      },
    } as MagentaAdapter;
    const service = new JellyfinVodService({
      dataDir,
      getAdapter: () => adapter,
      logger: new Logger(20, 'error'),
    });
    await expect(service.exportLibrary('http://localhost:8300')).rejects.toMatchObject({
      code: 'MAGENTA_LOGIN_REQUIRED',
      status: 401,
    });
  });
});
