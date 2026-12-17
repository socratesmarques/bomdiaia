import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GenerationError, Generator } from './groq.js';
import { Scheduler } from './scheduler.js';
import { logger, Store } from './store.js';
import { webApp } from './web.js';
import type { WhatsApp } from './whatsapp.js';
import { dataKey, encryptedBackup } from './backup.js';
import { failureNotifier } from './notifications.js';

function flag(name: string, fallback: boolean) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  if (value === 'true' || value === 'false') return value === 'true';
  throw new Error(name + ' deve ser true ou false.');
}

async function main() {
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 16 || password.length > 256)
    throw new Error('ADMIN_PASSWORD deve ter entre 16 e 256 caracteres.');
  const key = dataKey(process.env.DATA_KEY);
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
  const validation = flag('WHATSAPP_VALIDATION', false);
  const simulation = !validation && flag('SIMULATION', true);
  const secureCookie = flag('SECURE_COOKIE', false);
  const mode = validation ? 'validation' : simulation ? 'simulation' : 'real';
  const verifyGroq = mode !== 'real' && flag('GROQ_VERIFY_STARTUP', false);
  const dir = resolve(process.env.DATA_DIR ?? './data');
  process.umask(0o077);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const notify = mode === 'real' ? failureNotifier(process.env.FAILURE_WEBHOOK_URL, process.env.FAILURE_WEBHOOK_TOKEN) : undefined;
  const store = new Store(join(dir, 'bomdiaia.sqlite'), key, notify);
  store.initializeMode(mode);
  const realLink = simulation ? undefined : new (await import('./whatsapp.js')).WhatsAppLink(store, false);
  const wa: WhatsApp = realLink ?? {
    status: 'simulation', connect() {}, stop() {},
    qrImage: async () => undefined,
    prepare: async () => { throw new Error('simulation'); },
  };
  const generator = new Generator(store, process.env.GROQ_API_KEY);
  const scheduler = new Scheduler(store, wa, currentMode => generator.generate(currentMode), mode);
  const app = webApp({
    store, wa, generator, mode, password, secureCookie,
    downloadBackup: () => encryptedBackup(store, key),
    schedulerCheck: () => scheduler.lastCheck,
    settingsChanged: () => void scheduler.tick(),
  });
  const server = app.listen(port, process.env.HOST ?? '127.0.0.1', () => {
    logger.info({ event: 'app_ready', mode, port, automaticWhatsApp: mode === 'real' });
    realLink?.restore();
    scheduler.start();
    if (verifyGroq) {
      const model = store.config().settings.model;
      void generator.testConnection().then(async ({ models }) => {
        const preview = await generator.generate('simulation', { source: 'groq', model });
        logger.info({ event: 'groq_startup_verified', model, models: models.length, source: preview.source, mode });
      }).catch(error => {
        logger.warn({ event: 'groq_startup_verification_failed', model,
          code: error instanceof GenerationError ? error.code : 'unknown',
          status: error instanceof GenerationError ? error.status : undefined });
      });
    }
  });
  server.on('error', () => {
    logger.fatal({ event: 'http_listen_failed', port });
    process.exitCode = 1;
    store.close();
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const deadline = setTimeout(() => process.exit(1), 25_000);
    deadline.unref();
    const drained = new Promise<void>(resolve => server.close(() => resolve()));
    await scheduler.stop();
    wa.stop();
    await drained;
    store.close();
    clearTimeout(deadline);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main().catch(error => {
  logger.fatal({ event: 'startup_failed', reason: error instanceof Error ? error.message : 'Erro de inicialização.' });
  process.exitCode = 1;
});
