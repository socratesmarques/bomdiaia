import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dataKey, readBackup, verifyBackupSqlite } from './backup.js';
import { PostgresStore } from './postgres-store.js';
import { Store } from './store.js';

export async function migrateBackup(file: string, env: NodeJS.ProcessEnv) {
  const key = dataKey(env.DATA_KEY);
  const temporary = mkdtempSync(join(tmpdir(), 'bomdiaia-migration-'));
  try {
    const path = join(temporary, 'source.sqlite');
    writeFileSync(path, readBackup(file, key), { flag: 'wx', mode: 0o600 });
    verifyBackupSqlite(path);
    const source = new Store(path, key);
    let rows;
    try {
      if (source.read('key-check') !== 'BomDiaIA') throw new Error('Chave do cofre inválida.');
      if (source.config().settings.active) throw new Error('Pause os envios e exporte outro backup antes de migrar.');
      rows = source.exportRows();
      for (const [name] of rows.vault) source.read(String(name));
    } finally {
      source.close();
    }

    const target = await PostgresStore.connect(env, key);
    try {
      const result = await target.importSnapshot(rows);
      return { result, counts: Object.fromEntries(Object.entries(rows).map(([table, values]) => [table, values.length])) };
    } finally {
      await target.close();
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
