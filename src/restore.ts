import { restoreBackup, dataKey } from './backup.js';

try {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Uso: npm run restore -- <arquivo.bomdiaia> <diretório-de-dados-novo>');
  process.umask(0o077);
  restoreBackup(input, output, dataKey(process.env.DATA_KEY));
  process.stdout.write('Backup restaurado. Os envios permanecerão pausados.\n');
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : 'Falha na restauração.') + '\n');
  process.exitCode = 1;
}
