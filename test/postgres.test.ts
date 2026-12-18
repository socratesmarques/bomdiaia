import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import pg from 'pg';
import { Store } from '../src/store.js';
import { PostgresStore } from '../src/postgres-store.js';
import { encryptedBackup, restoreBackup } from '../src/backup.js';
import { migrateBackup } from '../src/migrate.js';
import { defaults } from '../src/settings.js';
import { Generator, fingerprint } from '../src/groq.js';
import { PersistenceUnavailable } from '../src/database-error.js';
import { webApp } from '../src/web.js';
import { authState } from '../src/whatsapp.js';
import { Scheduler } from '../src/scheduler.js';

const provided = process.env.BOMDIAIA_TEST_DATABASE_URL;
const password = 'isolated-panel-password';
const message = { greeting: 'Bom dia! Que a manhã seja tranquila.', question: 'Qual livro você recomendaria para um amigo?' };
const headers = { 'X-BomDiaIA': '1', 'Content-Type': 'application/json' };

async function login(root: string) {
  const response = await fetch(root + '/api/login', {
    method: 'POST', headers, body: JSON.stringify({ password }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  return { ...headers, Cookie: cookie };
}

async function localPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}

async function withNewProcess<T>(env: NodeJS.ProcessEnv, folder: string, operation: (root: string) => Promise<T>) {
  const port = await localPort();
  const child = spawn(process.execPath, ['dist/src/index.js'], {
    env: { ...process.env, ...env, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: folder,
      DATABASE_PROVIDER: 'postgres', ADMIN_PASSWORD: password, WHATSAPP_VALIDATION: 'true',
      GROQ_VERIFY_STARTUP: 'false', SECURE_COOKIE: 'false' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const closed = once(child, 'exit');
  try {
    const root = 'http://127.0.0.1:' + port;
    for (let attempts = 0; attempts < 80; attempts++) {
      if (child.exitCode !== null) assert.fail('A instância PostgreSQL saiu antes de iniciar.');
      try {
        const response = await fetch(root + '/healthz', { signal: AbortSignal.timeout(300) });
        if (response.ok) break;
      } catch { /* Wait for the health endpoint to open. */ }
      if (attempts === 79) assert.fail('A instância PostgreSQL não ficou pronta.');
      await wait(100);
    }
    return await operation(root);
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
}

test('URL inválida e modos TLS inseguros são rejeitados sem expor a senha', async () => {
  const key = randomBytes(32);
  await assert.rejects(PostgresStore.connect({
    DATABASE_URL: 'postgres://test:secret-placeholder@localhost/db?sslmode=no-verify',
  }, key), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /DATABASE_URL inválida/);
    assert.equal(error.message.includes('secret-placeholder'), false);
    return true;
  });
});

test('PostgreSQL real preserva configuração no reinício, migra sem duplicar e recupera conexão', {
  skip: !provided && 'BOMDIAIA_TEST_DATABASE_URL precisa apontar para uma instância de teste isolada.',
  timeout: 60_000,
}, async t => {
  const target = new URL(provided!);
  assert.equal(target.pathname, '/bomdiaia_test', 'A suíte exige um banco isolado chamado bomdiaia_test.');
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname), 'Use PostgreSQL local para os testes.');
  const directory = mkdtempSync(join(tmpdir(), 'bomdiaia-postgres-'));
  const key = randomBytes(32);
  let available = true;
  const sockets = new Set<Socket>();
  const upstreamPort = Number(target.port);
  const proxy = createServer(client => {
    if (!available) return void client.destroy();
    const upstream = createConnection({ host: '127.0.0.1', port: upstreamPort });
    for (const [from, to] of [[client, upstream], [upstream, client]] as const) {
      sockets.add(from);
      from.on('error', () => to.destroy());
      from.on('close', () => { sockets.delete(from); to.destroy(); });
      from.pipe(to);
    }
  }).listen(0, '127.0.0.1');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => proxy.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  await once(proxy, 'listening');
  const address = proxy.address();
  assert.ok(address && typeof address !== 'string');
  target.port = String(address.port);
  const env = { DATABASE_URL: target.toString(), DATABASE_SSL_CA: process.env.BOMDIAIA_TEST_DATABASE_CA,
    DATA_KEY: key.toString('base64') };

  const source = new Store(join(directory, 'original.sqlite'), key);
  const archived = join(directory, 'original.bomdiaia');
  const phone = '+5585000000000';
  const saved = { ...defaults, phone, consent: true, style: 'Pergunte sobre pequenos rituais.', tone: 'breve' as const,
    topics: ['cotidiano'] as const, time: '09:20', model: 'openai/gpt-oss-120b' };
  source.initializeMode('validation');
  source.write('config', JSON.stringify({ settings: saved, groqKey: 'chave-ficticia', revision: 4 }));
  source.write('wa/metadata/test', 'metadado fictício');
  source.record('warn', 'example');
  source.dismissAlerts(1);
  source.delayAttempt('2026-12-13', 'real', 4, 1000);
  source.missed('2026-12-13', 'real', 4);
  source.reserve('2026-12-14', 'real', message, fingerprint(message.question), 'scheduled-id');
  source.finalize('2026-12-14', 'submitted');
  source.reserveWhatsAppTest('manual-id', message, saved.model);
  source.receipt('manual-id', 'delivered');
  writeFileSync(archived, await encryptedBackup(source, key));
  source.close();
  const original = readFileSync(archived);

  const first = await migrateBackup(archived, env);
  assert.equal(first.result, 'imported');
  assert.equal(first.counts.deliveries, 1);
  assert.equal(first.counts.whatsapp_tests, 1);
  assert.equal((await migrateBackup(archived, env)).result, 'unchanged');
  assert.deepEqual(readFileSync(archived), original);
  await assert.rejects(PostgresStore.connect({ ...env, DATABASE_SSL_CA: undefined }, key), PersistenceUnavailable);
  const verifier = new pg.Client({
    host: target.hostname, port: address.port, database: target.pathname.slice(1),
    user: decodeURIComponent(target.username), password: decodeURIComponent(target.password),
    ssl: { rejectUnauthorized: true, ca: env.DATABASE_SSL_CA },
  });
  await verifier.connect();
  try {
    const { rows: [permissions] } = await verifier.query(`SELECT
      (SELECT bool_and(c.relrowsecurity) FROM pg_class c WHERE c.relnamespace = n.oid AND c.relkind = 'r') AS rls,
      NOT EXISTS (SELECT 1 FROM aclexplode(n.nspacl) entry WHERE entry.grantee = 0) AS private
      FROM pg_namespace n WHERE n.nspname = $1`, ['bomdiaia_private']);
    assert.deepEqual(permissions, { rls: true, private: true });
  } finally {
    await verifier.end();
  }

  const updatedStyle = 'Use duas frases com tom calmo, sem emojis.';
  await withNewProcess(env, join(directory, 'no-local-db'), async root => {
    assert.equal((await fetch(root + '/api/state')).status, 401);
    const session = await login(root);
    const before = await (await fetch(root + '/api/state', { headers: session })).json();
    assert.deepEqual(before.settings, saved);
    const body = JSON.stringify({ ...saved, revision: before.revision, style: updatedStyle, model: 'openai/gpt-oss-20b' });
    const save = () => fetch(root + '/api/settings', { method: 'PUT', headers: session, body });
    const competing = await Promise.all([save(), save()]);
    assert.deepEqual(competing.map(response => response.status).sort(), [200, 409]);
    assert.equal((await fetch(root + '/api/settings', {
      method: 'PUT', headers: session, body: JSON.stringify({ ...saved, active: true, revision: 5 }),
    })).status, 409);
  });
  await withNewProcess(env, join(directory, 'still-no-local-db'), async root => {
    const session = await login(root);
    const state = await (await fetch(root + '/api/state', { headers: session })).json();
    assert.equal(state.settings.style, updatedStyle);
    assert.equal(state.settings.model, 'openai/gpt-oss-20b');
    assert.equal(state.settings.consent, true);
    assert.equal(state.settings.active, false);
    const diagnostic = await (await fetch(root + '/api/diagnostics', { headers: session })).json();
    assert.equal(diagnostic.schedulingBlocked, true);
    assert.equal(diagnostic.lastScheduleCheck, null);
    assert.equal((await fetch(root + '/api/whatsapp/test', { method: 'POST', headers: session, body: '{}' })).status, 400);
  });
  assert.equal(existsSync(join(directory, 'no-local-db')), false);
  assert.equal(existsSync(join(directory, 'still-no-local-db')), false);

  const store = await PostgresStore.connect(env, key);
  t.after(() => store.close());
  assert.equal(await store.read('wa/metadata/test'), 'metadado fictício');
  await (await authState(store)).keys.set({ 'pre-key': {
    '1': { public: Buffer.from([1, 2]), private: Buffer.from([3, 4]) },
  } });
  const keys = await (await authState(store)).keys.get('pre-key', ['1']);
  assert.deepEqual(keys['1'].public, Buffer.from([1, 2]));
  assert.deepEqual(await store.missedHistory('real'), [{ day: '2026-12-13' }]);
  assert.equal((await store.history()).length, 2);
  assert.equal((await store.latestWhatsAppTest('manual-id'))?.status, 'delivered');
  assert.equal(await store.receipt('scheduled-id', 'delivered'), true);
  assert.equal(await store.reserve('2026-12-14', 'real', message, 'independente'), false);
  assert.equal(await store.reserveWhatsAppTest('manual-id', message, saved.model), false);
  assert.equal(await store.delayAttempt('2026-12-15', 'real', 5, 1000), true);
  assert.equal(await store.delayAttempt('2026-12-15', 'real', 5, 2000), false);
  assert.equal(await store.missed('2026-12-15', 'real', 5), true);
  assert.equal(await store.missed('2026-12-15', 'real', 5), false);
  assert.ok((await store.events()).some(row => Number(row.id) > 1));
  await assert.rejects(migrateBackup(archived, env), /contém dados diferentes/);

  const generator = new Generator(store, undefined, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'openai/gpt-oss-20b');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer chave-ficticia');
    const input = JSON.parse(body.messages[1].content);
    if (input.candidata) {
      return Response.json({ choices: [{ message: { content: '{"repetida":false}' } }] });
    }
    assert.equal(input.estilo, updatedStyle);
    assert.equal(input.tom, 'breve');
    assert.equal(input.assunto, 'cotidiano');
    assert.ok(input.evitar.includes(message.question));
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      ...message, question: 'Que talento você praticaria durante um mês?',
    }) } }] });
  });
  assert.equal((await generator.generate('validation', { source: 'groq' })).source, 'groq');

  const snapshot = join(directory, 'postgreSQL.bomdiaia');
  writeFileSync(snapshot, await encryptedBackup(store, key));
  const restored = join(directory, 'restored');
  restoreBackup(snapshot, restored, key);
  const sqlite = new Store(join(restored, 'bomdiaia.sqlite'), key);
  try {
    assert.equal(sqlite.config().settings.style, updatedStyle);
    assert.equal(sqlite.config().settings.consent, false);
    assert.equal(sqlite.latestWhatsAppTest('manual-id')?.status, 'delivered');
  } finally {
    sqlite.close();
  }

  const app = webApp({ store, generator, password, mode: 'validation', secureCookie: false,
    wa: { status: 'simulation', connect() {}, stop() {}, qrImage: async () => undefined,
      prepare: async () => assert.fail('nenhum envio real') } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const local = server.address();
  assert.ok(local && typeof local !== 'string');
  const root = 'http://127.0.0.1:' + local.port;
  const session = await login(root);
  available = false;
  for (const socket of sockets) socket.destroy();
  assert.equal((await fetch(root + '/healthz')).status, 503);
  const failed = await fetch(root + '/api/settings', { method: 'PUT', headers: session, body: JSON.stringify(saved) });
  assert.equal(failed.status, 503);
  const problem = await failed.text();
  assert.match(problem, /Banco de dados indisponível/);
  assert.equal(problem.includes(target.password), false);
  available = true;
  assert.equal((await fetch(root + '/healthz')).status, 200);
  assert.equal((await store.config()).settings.style, updatedStyle);

  await store.initializeMode('real');
  const paused = await store.config();
  assert.equal(paused.settings.consent, true);
  assert.equal(paused.settings.active, false);
  assert.equal(await store.saveConfig(paused.revision, {
    ...paused, revision: paused.revision + 1, settings: { ...paused.settings, active: true },
  }), true);
  const now = () => new Date('2026-12-16T12:20:00Z');
  const candidate = { ...message, question: 'Qual parte do dia você gosta de passar ao ar livre?' };
  let sends = 0;
  const transport = { status: 'online' as const, prepare: async (recipient: string) => {
    assert.equal(recipient, phone);
    return async () => { sends++; throw new Error('retorno do transporte indisponível'); };
  } };
  const other = await PostgresStore.connect(env, key);
  try {
    await Promise.all([store, other].map(connection =>
      new Scheduler(connection, transport, async () => candidate, 'real', now).tick()));
    assert.equal(sends, 1);
  } finally {
    await other.close();
  }

  const restarted = await PostgresStore.connect(env, key);
  try {
    await restarted.initializeMode('real');
    assert.equal((await restarted.config()).settings.active, true);
    await new Scheduler(restarted, transport, async () => candidate, 'real', now).tick();
    assert.equal(sends, 1);
    assert.equal((await restarted.history()).find(row => row.day === '2026-12-16')?.status, 'uncertain');
  } finally {
    await restarted.close();
  }
});
