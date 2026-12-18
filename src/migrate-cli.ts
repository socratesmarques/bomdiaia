import { migrateBackup } from './migrate.js';

try {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length) throw new Error('Uso: npm run migrate:postgres -- <arquivo.bomdiaia>');
  process.umask(0o077);
  const result = await migrateBackup(file, process.env);
  process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : 'Falha de migração.') + '\n');
  process.exitCode = 1;
}
