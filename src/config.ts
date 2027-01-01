import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { QualityPreference, SourceKind } from './domain/types.js';
import { normalizeBaseUrl, readJsonFile, writeFileAtomic } from './util/fs.js';

const timezoneSchema = z.string().min(1).max(80).refine((value) => {
  try {
    new Intl.DateTimeFormat('de-DE', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}, 'Unbekannte Zeitzone');

const httpUrlSchema = z.string().trim().url().refine((value) => /^https?:\/\//i.test(value), 'Nur http(s)-URLs sind erlaubt');

/** Aktuelle Version des `config.json`-Formats. Version 1 war unversioniert. */
export const CURRENT_CONFIG_VERSION = 3;

export const AppConfigSchema = z.object({
  version: z.number().int().min(1).max(CURRENT_CONFIG_VERSION),
  /** Aktive Quelle. Wird in der Oberfläche gewählt; `TVPROXY_SOURCE` gilt nur als Startwert beim allerersten Start. */
  source: z.enum(['zattoo', 'magenta', 'demo']),
  tunerCount: z.number().int().min(1).max(16),
  friendlyName: z.string().trim().min(1).max(60),
  deviceId: z.string().regex(/^[0-9A-F]{8}$/),
  deviceAuth: z.string().regex(/^[0-9A-F]{32}$/),
  qualityPreference: z.enum(['hd', 'sd', 'best']),
  epgDays: z.number().int().min(1).max(14),
  epgPastHours: z.number().int().min(0).max(48),
  channelRefreshMinutes: z.number().int().min(5).max(1440),
  epgRefreshMinutes: z.number().int().min(10).max(1440),
  timezone: timezoneSchema,
  disabledChannels: z.array(z.string().min(1).max(120)).max(2000),
  /** Optionale Qualitäts-Auswahl pro Sender (überschreibt qualityPreference). */
  channelQuality: z.record(z.string().min(1).max(120), z.enum(['hd', 'sd', 'best'])),
  publicUrl: z.union([z.literal(''), httpUrlSchema]),
  ffmpegPath: z.string().trim().min(1).max(500),
  providerUrl: httpUrlSchema,
  streamStartTimeoutSec: z.number().int().min(5).max(90),
  /** Wenn so lange keine neuen Stream-Daten mehr kommen, gilt der Stream als hängend und wird neu gestartet. */
  streamStallTimeoutSec: z.number().int().min(5).max(120),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;

/** Felder, die die Weboberfläche ändern darf. */
export const SettingsUpdateSchema = z
  .object({
    source: z.enum(['zattoo', 'magenta', 'demo']),
    friendlyName: z.string().trim().min(1).max(60),
    tunerCount: z.number().int().min(1).max(16),
    qualityPreference: z.enum(['hd', 'sd', 'best']),
    epgDays: z.number().int().min(1).max(14),
    epgPastHours: z.number().int().min(0).max(48),
    channelRefreshMinutes: z.number().int().min(5).max(1440),
    epgRefreshMinutes: z.number().int().min(10).max(1440),
    timezone: timezoneSchema,
    publicUrl: z.union([z.literal(''), httpUrlSchema]),
    ffmpegPath: z.string().trim().min(1).max(500),
    providerUrl: httpUrlSchema,
    streamStartTimeoutSec: z.number().int().min(5).max(90),
    streamStallTimeoutSec: z.number().int().min(5).max(120),
    // Frühere Upscaling-Felder werden von alten, noch gecachten Oberflächen gesendet und ignoriert.
    upscaleTarget: z.enum(['off', '1080p', '1440p', '2160p']).optional(),
    upscaleEncoder: z.enum(['qsv', 'vaapi', 'software']).optional(),
  })
  .partial()
  .strict();

export type SettingsUpdate = z.infer<typeof SettingsUpdateSchema>;

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}

function createDefaultConfig(initialSource: SourceKind = 'zattoo'): AppConfig {
  return {
    version: CURRENT_CONFIG_VERSION,
    source: initialSource,
    tunerCount: 2,
    friendlyName: 'HDHomeRun Bridge',
    deviceId: randomHex(4),
    deviceAuth: randomHex(16),
    qualityPreference: 'hd',
    epgDays: 7,
    epgPastHours: 6,
    channelRefreshMinutes: 30,
    epgRefreshMinutes: 60,
    timezone: 'Europe/Berlin',
    disabledChannels: [],
    channelQuality: {},
    publicUrl: '',
    ffmpegPath: process.env.FFMPEG_PATH?.trim() || 'ffmpeg',
    providerUrl: 'https://zattoo.com',
    streamStartTimeoutSec: 25,
    streamStallTimeoutSec: 20,
  };
}

function normalizeConfig(config: AppConfig): AppConfig {
  return {
    ...config,
    version: CURRENT_CONFIG_VERSION,
    friendlyName: config.friendlyName.trim(),
    publicUrl: normalizeBaseUrl(config.publicUrl),
    providerUrl: normalizeBaseUrl(config.providerUrl),
    ffmpegPath: config.ffmpegPath.trim(),
    disabledChannels: [...new Set(config.disabledChannels)].sort(),
    channelQuality: Object.fromEntries(Object.entries(config.channelQuality).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/**
 * Migriert ältere `config.json`-Dateien auf das aktuelle Format.
 * Version 1 (unversioniert) kannte weder `version` noch `channelQuality`.
 */
function migrateConfig(raw: Record<string, unknown>, defaults: AppConfig): Record<string, unknown> {
  const version = typeof raw.version === 'number' && Number.isInteger(raw.version) ? raw.version : 1;
  const merged: Record<string, unknown> = { ...defaults, ...raw };
  if (version < 2) {
    merged.version = 2;
    if (merged.channelQuality === undefined || merged.channelQuality === null) merged.channelQuality = {};
  }
  if (version < 3) {
    merged.version = 3;
    if (merged.streamStallTimeoutSec === undefined || merged.streamStallTimeoutSec === null) merged.streamStallTimeoutSec = defaults.streamStallTimeoutSec;
  }
  return merged;
}

export interface ConfigChangedEvent {
  config: AppConfig;
  previous: AppConfig;
  changedKeys: Array<keyof AppConfig>;
}

/**
 * Persistente, validierte Anwendungskonfiguration.
 * Änderungen werden als "changed"-Event verteilt; Listener müssen idempotent sein.
 */
export class ConfigStore extends EventEmitter {
  readonly filePath: string;
  private config: AppConfig;
  /** Serialisiert parallele `update()`-Aufrufe, damit z. B. zwei Channel-Toggles sich nicht gegenseitig überschreiben. */
  private updateChain: Promise<unknown> = Promise.resolve();

  private constructor(filePath: string, config: AppConfig) {
    super();
    this.filePath = filePath;
    this.config = config;
  }

  static async load(dataDir: string, initialSource: SourceKind = 'zattoo'): Promise<ConfigStore> {
    const filePath = path.join(dataDir, 'config.json');
    let raw: unknown = null;
    try {
      raw = await readJsonFile<unknown>(filePath);
    } catch (error) {
      throw new Error(`config.json konnte nicht gelesen werden: ${(error as Error).message}`);
    }

    // Eine bereits persistierte Quelle gewinnt gegenüber dem Startwert aus der Umgebung.
    const defaults = createDefaultConfig(initialSource);
    let candidate: Record<string, unknown>;
    let needsPersist = raw === null;
    if (raw === null) {
      candidate = defaults as unknown as Record<string, unknown>;
    } else if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      if (record.version !== CURRENT_CONFIG_VERSION || record.channelQuality === undefined || record.streamStallTimeoutSec === undefined) needsPersist = true;
      candidate = migrateConfig(record, defaults);
    } else {
      throw new Error('config.json hat ein ungültiges Format.');
    }

    const parsed = AppConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new Error(`config.json ist ungültig: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
    }
    const config = normalizeConfig(parsed.data);
    const store = new ConfigStore(filePath, config);
    if (needsPersist) await store.persist();
    return store;
  }

  get(): Readonly<AppConfig> {
    return this.config;
  }

  /** Validiert die komplette neue Konfiguration und speichert sie atomar. */
  async update(patch: Partial<AppConfig>): Promise<Readonly<AppConfig>> {
    const run = this.updateChain.then(() => this.doUpdate(patch));
    this.updateChain = run.catch(() => undefined);
    return run;
  }

  private async doUpdate(patch: Partial<AppConfig>): Promise<Readonly<AppConfig>> {
    const previous = this.config;
    const merged = { ...previous, ...patch };
    const parsed = AppConfigSchema.safeParse(merged);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
      const error = new Error(`Ungültige Konfiguration: ${details}`) as Error & { code?: string };
      error.code = 'INVALID_CONFIG';
      throw error;
    }
    const next = normalizeConfig(parsed.data);
    const changedKeys = (Object.keys(next) as Array<keyof AppConfig>).filter(
      (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]),
    );
    if (changedKeys.length === 0) return previous;
    this.config = next;
    await this.persist();
    this.emit('changed', { config: next, previous, changedKeys } satisfies ConfigChangedEvent);
    return next;
  }

  async updateSettings(patch: SettingsUpdate): Promise<Readonly<AppConfig>> {
    const parsed = SettingsUpdateSchema.safeParse(patch);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
      const error = new Error(`Ungültige Einstellungen: ${details}`) as Error & { code?: string };
      error.code = 'INVALID_CONFIG';
      throw error;
    }
    return this.update(parsed.data as Partial<AppConfig>);
  }

  async setDisabledChannels(ids: string[]): Promise<Readonly<AppConfig>> {
    return this.update({ disabledChannels: ids });
  }

  async setChannelQuality(channelId: string, preference: QualityPreference | null): Promise<Readonly<AppConfig>> {
    const next = { ...this.config.channelQuality };
    if (preference === null) delete next[channelId];
    else next[channelId] = preference;
    return this.update({ channelQuality: next });
  }

  private async persist(): Promise<void> {
    await writeFileAtomic(this.filePath, `${JSON.stringify(this.config, null, 2)}\n`);
  }
}

export function qualityPreferenceLabel(value: QualityPreference): string {
  switch (value) {
    case 'hd':
      return 'HD bevorzugen';
    case 'sd':
      return 'SD bevorzugen';
    default:
      return 'Beste verfügbare Qualität';
  }
}
