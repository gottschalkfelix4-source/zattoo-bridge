import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/** Writes a file atomically (temp file in the same directory, then rename). */
export async function writeFileAtomic(filePath: string, data: string | Buffer): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, data);
  try {
    await rename(tmp, filePath);
  } catch {
    // Windows kann beim Ersetzen einer vorhandenen Datei kurzzeitig blockieren.
    await rm(filePath, { force: true });
    await rename(tmp, filePath);
  }
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(filePath, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}
