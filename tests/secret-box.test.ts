import { afterEach, describe, expect, it } from 'vitest';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CredentialStore, MagentaVodSessionStore, SecretBox } from '../src/security/secret-box.js';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tvproxy-secret-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('SecretBox', () => {
  it('verschlüsselt und entschlüsselt mit AES-256-GCM', async () => {
    const dir = await tempDir();
    const box = await SecretBox.open(dir, 'a'.repeat(64));
    const token = box.encrypt({ email: 'test@example.com', password: 'super-geheim' });
    expect(token).toMatch(/^v1\./);
    expect(token).not.toContain('test@example.com');
    expect(token).not.toContain('super-geheim');
    expect(box.decrypt(token)).toEqual({ email: 'test@example.com', password: 'super-geheim' });
  });

  it('entschlüsselt bestehende Daten, die mit der alten SHA-256-Passphrase abgeleitet wurden', async () => {
    const dir = await tempDir();
    const passphrase = 'meine-lange-passphrase';
    // Altes Format simulieren: AES-256-GCM mit ungesalzenem SHA-256-Schlüssel.
    const legacyKey = createHash('sha256').update(passphrase, 'utf8').digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', legacyKey, iv);
    cipher.setAAD(Buffer.from('zattoo-hdhomerun-bridge/credentials/v1', 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify({ email: 'alt@example.com', password: 'alt' }), 'utf8'), cipher.final()]);
    const token = `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;

    const box = await SecretBox.open(dir, passphrase);
    expect(box.decrypt(token)).toEqual({ email: 'alt@example.com', password: 'alt' });
    // Neu verschlüsselte Daten nutzen den scrypt-Schlüssel.
    const fresh = box.encrypt({ secret: 'neu' });
    const reopened = await SecretBox.open(dir, passphrase);
    expect(reopened.decrypt(fresh)).toEqual({ secret: 'neu' });
  });

  it('kann mit einer anderen master.key nicht entschlüsseln', async () => {
    const dir = await tempDir();
    const first = await SecretBox.open(dir);
    const token = first.encrypt({ secret: 'wert' });
    const second = await SecretBox.open(dir, 'f'.repeat(64));
    expect(() => second.decrypt(token)).toThrow(/Entschlüsselung/);
    const reopened = await SecretBox.open(dir);
    expect(reopened.decrypt(token)).toEqual({ secret: 'wert' });
  });
});

describe('CredentialStore', () => {
  it('speichert Zugangsdaten verschlüsselt, liefert nur Metadaten und kann sie löschen', async () => {
    const dir = await tempDir();
    const box = await SecretBox.open(dir);
    const store = new CredentialStore(dir, box, {});
    expect(await store.get()).toBeNull();
    expect(await store.info()).toEqual({ configured: false, email: null, source: null });

    await store.save({ email: '  test@example.com ', password: 'super-geheim' });
    expect(await store.get()).toEqual({ email: 'test@example.com', password: 'super-geheim' });
    expect(await store.info()).toEqual({ configured: true, email: 'test@example.com', source: 'stored' });
    const onDisk = await readFile(path.join(dir, 'credentials.enc'), 'utf8');
    expect(onDisk).not.toContain('test@example.com');
    expect(onDisk).not.toContain('super-geheim');

    await store.clear();
    expect(await store.get()).toBeNull();
  });

  it('bevorzugt Zugangsdaten aus Umgebungsvariablen und erlaubt kein Überschreiben', async () => {
    const dir = await tempDir();
    const box = await SecretBox.open(dir);
    const store = new CredentialStore(dir, box, {
      TVPROXY_ZATTOO_EMAIL: 'env@example.com',
      TVPROXY_ZATTOO_PASSWORD: 'env-passwort',
    });
    expect(await store.get()).toEqual({ email: 'env@example.com', password: 'env-passwort' });
    expect(await store.info()).toEqual({ configured: true, email: 'env@example.com', source: 'environment' });
    await expect(store.save({ email: 'x@example.com', password: 'y' })).rejects.toMatchObject({ code: 'ENV_CREDENTIALS' });
    await expect(store.clear()).rejects.toMatchObject({ code: 'ENV_CREDENTIALS' });
  });
});

describe('MagentaVodSessionStore', () => {
  it('speichert die Mediathek-Session verschlüsselt und lädt sie nach einem Neustart', async () => {
    const dir = await tempDir();
    const box = await SecretBox.open(dir);
    const store = new MagentaVodSessionStore(dir, box);
    const session = {
      deviceToken: 'device-token',
      tAuth: 'vod-token',
      vodToken: 'vod-token',
      personaToken: 'persona-token',
      deviceId: 'a1b2c3d4-1234-4123-8123-a1b2c3d4e5f6',
    };
    await store.save(session);
    const reopened = new MagentaVodSessionStore(dir, await SecretBox.open(dir));
    expect(await reopened.load()).toEqual(session);
    expect(await readFile(path.join(dir, 'magenta-vod-session.enc'), 'utf8')).not.toContain('device-token');
    await reopened.clear();
    expect(await reopened.load()).toBeNull();
  });
});
