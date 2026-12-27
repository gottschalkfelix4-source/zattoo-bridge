import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CredentialStore, SecretBox } from '../src/security/secret-box.js';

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
