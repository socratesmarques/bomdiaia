import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GenerationError, Generator } from './groq.js';
import { Scheduler } from './scheduler.js';
import { logger, Store, type Persistence } from './store.js';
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
  process.umask(0o077);

  const notify = mode === 'real' ? failureNotifier(process.env.FAILURE_WEBHOOK_URL, process.env.FAILURE_WEBHOOK_TOKEN) : undefined;
  const provider = process.env.DATABASE_PROVIDER || (process.env.DATABASE_URL ? 'postgres' : 'sqlite');
  let store: Persistence;
  if (provider === 'postgres') {
    const { PostgresStore } = await import('./postgres-store.js');
    store = await PostgresStore.connect(process.env, key, notify);
  } else if (provider === 'sqlite') {
    const dir = resolve(process.env.DATA_DIR ?? './data');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    store = new Store(join(dir, 'bomdiaia.sqlite'), key, notify);
  } else {
    throw new Error('DATABASE_PROVIDER deve ser sqlite ou postgres.');
  }
  try {
    await store.initializeMode(mode);
  } catch (error) {
    await store.close();
    throw error;
  }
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
    logger.info({ event: 'app_ready', mode, port, provider, automaticWhatsApp: mode === 'real' });
    void realLink?.restore();
    scheduler.start();
    if (verifyGroq) {
      void generator.testConnection().then(async ({ models }) => {
        const model = (await store.config()).settings.model;
        const preview = await generator.generate('simulation', { source: 'groq', model });
        logger.info({ event: 'groq_startup_verified', model, models: models.length, source: preview.source, mode });
      }).catch(error => {
        logger.warn({ event: 'groq_startup_verification_failed',
          code: error instanceof GenerationError ? error.code : 'unknown',
          status: error instanceof GenerationError ? error.status : undefined });
      });
    }
  });
  server.on('error', () => {
    logger.fatal({ event: 'http_listen_failed', port });
    process.exitCode = 1;
    void store.close();
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const deadline = setTimeout(() => process.exit(1), 25_000);
    deadline.unref();
    const drained = new Promise<void>(resolve => server.close(() => resolve()));
    await scheduler.stop();
    await drained;
    await wa.stop();
    await store.close();
    clearTimeout(deadline);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main().catch(error => {
  logger.fatal({ event: 'startup_failed', reason: error instanceof Error ? error.message : 'Erro de inicialização.' });
  process.exitCode = 1;
});
