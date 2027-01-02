import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { VodCatalog } from '../src/domain/vod-types.js';
import { JellyfinVodService } from '../src/services/jellyfin-vod-service.js';
import type { MagentaAdapter } from '../src/sources/magenta-adapter.js';
import { Logger } from '../src/util/logger.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('JellyfinVodService', () => {
  it('schreibt eine eigene Bibliothek mit STRM-Dateien und NFO-Metadaten', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'tvproxy-vod-'));
    directories.push(dataDir);
    const catalog: VodCatalog = {
      source: 'magenta',
      fetchedAt: new Date().toISOString(),
      categories: [
        {
          id: 'filme',
          title: 'Filme',
          items: [
            {
              id: 'movie-1',
              title: 'Ein Film',
              mediaType: 'movie',
              category: 'Filme',
              description: 'Plot',
              year: 2024,
              durationSec: 5400,
              thumbnailUrl: 'https://img.test/film.jpg',
            },
          ],
        },
        {
          id: 'serien',
          title: 'Serien',
          items: [
            {
              id: 'episode-1',
              title: 'Pilot',
              mediaType: 'episode',
              category: 'Serien',
              seriesTitle: 'Eine Serie',
              season: 1,
              episode: 1,
            },
          ],
        },
      ],
      items: [],
    };
    const adapter = {
      fetchVodCatalog: async () => catalog,
    } as MagentaAdapter;
    const service = new JellyfinVodService({
      dataDir,
      getAdapter: () => adapter,
      logger: new Logger(20, 'error'),
    });
    const result = await service.exportLibrary('http://localhost:8300/');
    expect(result).toMatchObject({ fileCount: 2, categoryCount: 2, itemCount: 2 });
    const moviePath = path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Filme', 'Ein Film.strm');
    const episodePath = path.join(dataDir, 'jellyfin', 'Magenta Mediathek', 'Serien', 'Eine Serie', 'Staffel 1', 'Pilot.strm');
    expect(await readFile(moviePath, 'utf8')).toBe('http://localhost:8300/stream/vod/movie-1\n');
    expect(await readFile(episodePath, 'utf8')).toBe('http://localhost:8300/stream/vod/episode-1\n');
    expect(await readFile(moviePath.replace(/\.strm$/, '.nfo'), 'utf8')).toContain('<title>Ein Film</title>');
    expect(await readFile(episodePath.replace(/\.strm$/, '.nfo'), 'utf8')).toContain('<episodedetails>');
  });
});
