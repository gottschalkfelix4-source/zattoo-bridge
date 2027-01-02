/** MagentaTV/Megathek VOD-Katalog und Jellyfin-Export. */
export type VodMediaType = 'movie' | 'series' | 'episode' | 'other';
export type VodStreamType = 'dash_widevine' | 'hls';

export interface VodItem {
  id: string;
  title: string;
  mediaType: VodMediaType;
  category: string;
  description?: string;
  thumbnailUrl?: string;
  year?: number;
  seriesTitle?: string;
  season?: number;
  episode?: number;
  durationSec?: number;
  /** Details- und Player-Endpunkte aus dem Megathek-Structured-Grid. */
  detailsUrl?: string;
  playerUrl?: string;
}

export interface VodCategory {
  id: string;
  title: string;
  items: VodItem[];
}

export interface VodCatalog {
  source: 'magenta';
  fetchedAt: string;
  categories: VodCategory[];
  items: VodItem[];
}

export interface ResolvedVodStream {
  url: string;
  streamType: VodStreamType;
  headers?: Record<string, string>;
  licenseUrl?: string;
  licenseHeaders?: Record<string, string>;
}

export interface JellyfinExportResult {
  libraryPath: string;
  baseUrl: string;
  fileCount: number;
  categoryCount: number;
  itemCount: number;
  /** Anzahl der beim Bereinigen entfernten veralteter STRM-/NFO-Dateien. */
  removedFiles: number;
  /** Anzahl der Katalogeinträge, deren Details nicht verfügbar waren. */
  skippedItems: number;
}
