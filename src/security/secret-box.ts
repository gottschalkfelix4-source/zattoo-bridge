import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Credentials } from '../domain/types.js';
import type { MagentaVodSessionSnapshot } from '../sources/magenta-vod-client.js';
import { writeFileAtomic } from '../util/fs.js';

const AAD = Buffer.from('zattoo-hdhomerun-bridge/credentials/v1', 'utf8');

/**
 * Verschlüsselt lokale Geheimnisse mit AES-256-GCM.
 * Der Schlüssel liegt standardmäßig in data/master.key (Dateirechte 0600)
 * oder wird über TVPROXY_MASTER_KEY bereitgestellt.
 */
export class SecretBox {
  /** Primärschlüssel zuerst; weitere Schlüssel dienen nur der Entschlüsselung alter Daten. */
  private readonly keys: Buffer[];

  private constructor(keys: Buffer[]) {
    this.keys = keys;
  }

  static async open(dataDir: string, envKey = process.env.TVPROXY_MASTER_KEY): Promise<SecretBox> {
    await mkdir(dataDir, { recursive: true });
    if (envKey && envKey.trim().length > 0) {
      const value = envKey.trim();
      if (/^[0-9a-fA-F]{64}$/.test(value)) {
        const key = Buffer.from(value, 'hex');
        if (key.length !== 32) throw new Error('TVPROXY_MASTER_KEY muss 32 Byte ergeben.');
        return new SecretBox([key]);
      }
      if (/^[A-Za-z0-9+/]{43}=$/.test(value)) {
        const key = Buffer.from(value, 'base64');
        if (key.length !== 32) throw new Error('TVPROXY_MASTER_KEY muss 32 Byte ergeben.');
        return new SecretBox([key]);
      }
      // Passphrase: scrypt mit festem App-Salt. Der frühere ungesalzene
      // SHA-256-Schlüssel bleibt als Fallback erhalten, damit bestehende
      // credentials.enc-Dateien weiter entschlüsselbar sind.
      const derived = scryptSync(value, 'zattoo-hdhomerun-bridge/master-key/v2', 32);
      const legacy = createHash('sha256').update(value, 'utf8').digest();
      return new SecretBox([derived, legacy]);
    }

    const keyPath = path.join(dataDir, 'master.key');
    try {
      const existing = await readFile(keyPath);
      const decoded = Buffer.from(existing.toString('utf8').trim(), 'base64');
      if (decoded.length !== 32) throw new Error('master.key ist beschädigt.');
      // Bei Umgebungs-Schlüssel keine Datei anfassen; ansonsten Dateirechte absichern.
      await chmod(keyPath, 0o600).catch(() => undefined);
      return new SecretBox([decoded]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    const key = randomBytes(32);
    await writeFile(keyPath, `${key.toString('base64')}\n`, { mode: 0o600 });
    await chmod(keyPath, 0o600).catch(() => undefined);
    return new SecretBox([key]);
  }

  encrypt(value: unknown): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys[0]!, iv);
    cipher.setAAD(AAD);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
  }

  decrypt<T>(token: string): T {
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unbekanntes Verschlüsselungsformat.');
    const [, ivText, tagText, cipherText] = parts;
    if (!ivText || !tagText || !cipherText) throw new Error('Unvollständige verschlüsselte Daten.');
    for (const key of this.keys) {
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
        decipher.setAAD(AAD);
        decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
        const plain = Buffer.concat([decipher.update(Buffer.from(cipherText, 'base64url')), decipher.final()]);
        return JSON.parse(plain.toString('utf8')) as T;
      } catch {
        // Nächsten Schlüssel (z. B. Legacy-SHA-256 bei Passphrase) versuchen.
      }
    }
    throw new Error('Entschlüsselung fehlgeschlagen. master.key oder TVPROXY_MASTER_KEY prüfen.');
  }
}

export interface CredentialInfo {
  configured: boolean;
  email: string | null;
  source: 'stored' | 'environment' | null;
}

export interface CredentialStoreOptions {
  fileName?: string;
  envEmailVar?: string;
  envPasswordVar?: string;
}

/** Speichert die Zugangsdaten der aktiven Quelle verschlüsselt im Datenordner. */
export class CredentialStore {
  private readonly filePath: string;
  private readonly envEmail: string | undefined;
  private readonly envPassword: string | undefined;

  constructor(
    dataDir: string,
    private readonly box: SecretBox,
    env: NodeJS.ProcessEnv = process.env,
    options: CredentialStoreOptions = {},
  ) {
    this.filePath = path.join(dataDir, options.fileName ?? 'credentials.enc');
    const emailVar = options.envEmailVar ?? 'TVPROXY_ZATTOO_EMAIL';
    const passwordVar = options.envPasswordVar ?? 'TVPROXY_ZATTOO_PASSWORD';
    this.envEmail = env[emailVar]?.trim() || undefined;
    this.envPassword = env[passwordVar] || undefined;
  }

  get usesEnvironment(): boolean {
    return Boolean(this.envEmail && this.envPassword);
  }

  async get(): Promise<Credentials | null> {
    if (this.usesEnvironment) return { email: this.envEmail!, password: this.envPassword! };
    try {
      const token = (await readFile(this.filePath, 'utf8')).trim();
      if (!token) return null;
      const creds = this.box.decrypt<Credentials>(token);
      if (typeof creds.email !== 'string' || typeof creds.password !== 'string') return null;
      return creds;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async info(): Promise<CredentialInfo> {
    try {
      const creds = await this.get();
      if (!creds) return { configured: false, email: null, source: null };
      return { configured: true, email: creds.email, source: this.usesEnvironment ? 'environment' : 'stored' };
    } catch {
      return { configured: false, email: null, source: null };
    }
  }

  async save(credentials: Credentials): Promise<void> {
    if (this.usesEnvironment) {
      throw Object.assign(new Error('Zugangsdaten werden über Umgebungsvariablen vorgegeben.'), { code: 'ENV_CREDENTIALS' });
    }
    const email = credentials.email.trim();
    if (!email || !credentials.password) {
      throw Object.assign(new Error('E-Mail und Passwort dürfen nicht leer sein.'), { code: 'INVALID_CREDENTIALS' });
    }
    await mkdir(path.dirname(this.filePath), { recursive: true });
    // Atomar schreiben (wie MagentaSessionStore): ein Absturz mitten im
    // Schreiben darf keine halbgeschriebene, unlesbare Datei hinterlassen.
    await writeFileAtomic(this.filePath, `${this.box.encrypt({ email, password: credentials.password })}\n`);
    await chmod(this.filePath, 0o600).catch(() => undefined);
  }

  async clear(): Promise<void> {
    if (this.usesEnvironment) {
      throw Object.assign(new Error('Zugangsdaten werden über Umgebungsvariablen vorgegeben.'), { code: 'ENV_CREDENTIALS' });
    }
    await rm(this.filePath, { force: true });
  }
}

export interface StoredMagentaSession {
  email: string;
  refreshToken: string;
  kind?: string;
  deviceId?: string;
  sessionId?: string;
  yoRefreshToken?: string;
}

/** Speichert das MagentaTV-Refresh-Token verschlüsselt, damit Neustarts keinen SMS-Code benötigen. */
export class MagentaSessionStore {
  private readonly filePath: string;

  constructor(dataDir: string, private readonly box: SecretBox, fileName = 'magenta-session.enc') {
    this.filePath = path.join(dataDir, fileName);
  }

  async load(): Promise<StoredMagentaSession | null> {
    try {
      const token = (await readFile(this.filePath, 'utf8')).trim();
      if (!token) return null;
      const session = this.box.decrypt<StoredMagentaSession>(token);
      if (typeof session.email !== 'string' || typeof session.refreshToken !== 'string') return null;
      if (!session.email || !session.refreshToken) return null;
      return session;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      return null;
    }
  }

  async save(session: StoredMagentaSession): Promise<void> {
    if (!session.email || !session.refreshToken) {
      await this.clear();
      return;
    }
    await writeFileAtomic(this.filePath, `${this.box.encrypt(session)}\n`);
    await chmod(this.filePath, 0o600).catch(() => undefined);
  }

  async clear(): Promise<void> {
    await rm(this.filePath, { force: true });
  }
}

/** Speichert die Tokens der Mediathek separat von der Live-TV-Gerätesession. */
export class MagentaVodSessionStore {
  private readonly filePath: string;

  constructor(dataDir: string, private readonly box: SecretBox, fileName = 'magenta-vod-session.enc') {
    this.filePath = path.join(dataDir, fileName);
  }

  async load(): Promise<MagentaVodSessionSnapshot | null> {
    try {
      const token = (await readFile(this.filePath, 'utf8')).trim();
      if (!token) return null;
      const session = this.box.decrypt<MagentaVodSessionSnapshot>(token);
      if (
        typeof session.deviceToken !== 'string'
        || typeof session.deviceId !== 'string'
        || typeof session.tAuth !== 'string'
        || !session.deviceToken
        || !session.deviceId
        || !session.tAuth
      ) return null;
      return { ...session, vodToken: session.vodToken || session.tAuth };
    } catch {
      return null;
    }
  }

  async save(session: MagentaVodSessionSnapshot | null): Promise<void> {
    if (
      !session
      || !session.deviceToken
      || !session.deviceId
      || (!session.tAuth && !session.vodToken)
    ) {
      await this.clear();
      return;
    }
    await writeFileAtomic(this.filePath, `${this.box.encrypt(session)}\n`);
    await chmod(this.filePath, 0o600).catch(() => undefined);
  }

  async clear(): Promise<void> {
    await rm(this.filePath, { force: true });
  }
}
