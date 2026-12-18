import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, type Persistence } from './store.js';

const header = Buffer.from('BOMDIAIA-BACKUP-1\n');
export const backupLimit = 24 * 1024 * 1024;
const envelopeSize = header.length + 12 + 16;

export function dataKey(encoded: string | undefined) {
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) throw new Error('DATA_KEY deve conter 32 bytes em base64.');
  return Buffer.from(encoded, 'base64');
}

export async function encryptedBackup(store: Persistence, key: Buffer) {
  if (await store.databaseBytes() > backupLimit) throw new Error('Banco excede o limite de exportação.');
  const temp = mkdtempSync(join(tmpdir(), 'bomdiaia-backup-'));
  try {
    const snapshot = join(temp, 'snapshot.sqlite');
    await store.snapshot(snapshot);
    if (statSync(snapshot).size > backupLimit) throw new Error('Banco excede o limite de exportação.');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(header);
    const data = cipher.update(readFileSync(snapshot));
    const end = cipher.final();
    return Buffer.concat([header, iv, cipher.getAuthTag(), data, end]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function readBackup(file: string, key: Buffer) {
  const size = statSync(file).size;
  if (size <= envelopeSize || size > backupLimit + envelopeSize) throw new Error('Tamanho do backup inválido.');
  const payload = readFileSync(file);
  if (!payload.subarray(0, header.length).equals(header)) throw new Error('Formato de backup inválido.');
  const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(header.length, header.length + 12));
  decipher.setAAD(header);
  decipher.setAuthTag(payload.subarray(header.length + 12, envelopeSize));
  try {
    return Buffer.concat([decipher.update(payload.subarray(envelopeSize)), decipher.final()]);
  } catch {
    throw new Error('Chave incorreta ou backup adulterado.');
  }

}

export function verifyBackupSqlite(snapshot: string) {
  const verifier = new DatabaseSync(snapshot, { readOnly: true });
  try {
    if (verifier.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
        !verifier.prepare("SELECT 1 FROM vault WHERE name = 'key-check'").get()) throw new Error('SQLite do backup inválido.');
  } finally {
    verifier.close();
  }
}

export function restoreBackup(file: string, directory: string, key: Buffer) {
  const plain = readBackup(file, key);
  const target = resolve(directory);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(join(target, '.restore-'));
  try {
    const snapshot = join(temporary, 'snapshot.sqlite');
    writeFileSync(snapshot, plain, { flag: 'wx', mode: 0o600 });
    verifyBackupSqlite(snapshot);
    const store = new Store(snapshot, key);
    try {
      const config = store.config();
      store.write('config', JSON.stringify({ ...config, revision: config.revision + 1, settings: {
        ...config.settings, active: false, consent: false,
      } }));
    } finally {
      store.close();
    }
    copyFileSync(snapshot, join(target, 'bomdiaia.sqlite'), constants.COPYFILE_EXCL);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
