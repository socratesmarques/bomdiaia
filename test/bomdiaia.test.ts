import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type WASocket, DisconnectReason } from 'baileys';
import { fingerprint, Generator } from '../src/groq.js';
import { Scheduler } from '../src/scheduler.js';
import { defaults, dueDay, parseSettings, type Settings } from '../src/settings.js';
import { Store } from '../src/store.js';
import { webApp } from '../src/web.js';
import { authState, retryDelay, WhatsAppLink } from '../src/whatsapp.js';

const settings: Settings = { ...defaults, active: true, consent: true, phone: '+5585999999999', days: [1] };
const at = new Date('2026-12-14T11:00:00Z');
const message = { greeting: 'Bom dia! ☀️', question: 'Que ideia te deixa curioso hoje?' };

function memory(t: TestContext) {
  const store = new Store(':memory:', randomBytes(32));
  store.write('config', JSON.stringify({ settings, revision: 1 }));
  t.after(() => store.close());
  return store;
}

test('a janela e o dia da semana são avaliados no fuso de Fortaleza', () => {
  assert.equal(dueDay(settings, new Date('2026-12-14T10:59:59Z')), undefined);
  assert.equal(dueDay(settings, at), '2026-12-14');
  assert.equal(dueDay(settings, new Date('2026-12-14T13:00:30Z')), '2026-12-14');
  assert.equal(dueDay(settings, new Date('2026-12-14T13:01:00Z')), undefined);
  assert.equal(dueDay(settings, new Date('2026-12-15T11:00:00Z')), undefined);
  assert.equal(dueDay({ ...settings, consent: false }, at), undefined);
  assert.equal(dueDay({ ...settings, active: false }, at), undefined);
});

test('as configurações rejeitam grupos, horário inválido e consentimento sem contato', () => {
  assert.throws(() => parseSettings({ ...settings, phone: '12345@g.us' }));
  assert.throws(() => parseSettings({ ...settings, phone: '' }));
  assert.throws(() => parseSettings({ ...settings, time: '10:01' }));
  assert.throws(() => parseSettings({ ...settings, days: [] }));
  assert.equal(parseSettings({ ...settings, consent: false }).active, false);
});

test('cofre e reserva sobrevivem a reabertura, com autenticação da chave', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bomdiaia-'));
  const file = join(dir, 'test.sqlite');
  const key = randomBytes(32);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let store = new Store(file, key);
  await authState(store).keys.set({ 'pre-key': { '1': { public: Buffer.from([1, 2]), private: Buffer.from([3, 4]) } } });
  assert.equal(store.reserve('2026-12-14', 'real', message, fingerprint(message.question)), true);
  store.write('example', 'credencial-de-teste');
  store.close();
  assert.equal(readFileSync(file).includes(Buffer.from('credencial-de-teste')), false);
  assert.throws(() => new Store(file, randomBytes(32)), /DATA_KEY/);
  store = new Store(file, key);
  try {
    assert.equal(store.read('example'), 'credencial-de-teste');
    const keys = await authState(store).keys.get('pre-key', ['1', '2']);
    assert.deepEqual(keys['1'].public, Buffer.from([1, 2]));
    assert.equal(keys['2'], undefined);
    assert.equal(store.reserve('2026-12-14', 'real', message, 'outra'), false);
    assert.equal(store.reserve('2026-12-15', 'real', message, fingerprint(message.question)), false);
    assert.equal(store.history()[0].status, 'uncertain');
    assert.equal(store.reserve('2026-12-14', 'simulation', message, fingerprint(message.question)), true);
  } finally {
    store.close();
  }
});

test('reconexão diferencia reinício de pareamento, falhas temporárias e conflitos', () => {
  assert.equal(retryDelay(DisconnectReason.restartRequired, 8), 500);
  assert.equal(retryDelay(DisconnectReason.timedOut, 0), 1000);
  assert.equal(retryDelay(DisconnectReason.badSession, 15), 60_000);
  assert.equal(retryDelay(DisconnectReason.connectionReplaced, 0), undefined);
  assert.equal(retryDelay(DisconnectReason.loggedOut, 0), undefined);
});

test('o adaptador retira QR ao conectar e descarta sessão revogada', async t => {
  const store = memory(t);
  const ev = new EventEmitter();
  const fake = { ev, end() {}, onWhatsApp: async () => [{ exists: true, jid: '5585999999999@s.whatsapp.net' }],
    sendMessage: async (jid: string) => { assert.equal(jid, '5585999999999@s.whatsapp.net'); return { key: { id: 'test' } }; },
  } as unknown as WASocket;
  const link = new WhatsAppLink(store, false, () => fake);
  t.after(() => link.stop());
  link.connect();
  ev.emit('connection.update', { qr: 'synthetic-qr' });
  assert.match((await link.qrImage()) ?? '', /^data:image\/png;base64,/);
  ev.emit('creds.update', {});
  assert.ok(store.read('wa/credentials'));
  ev.emit('connection.update', { connection: 'open' });
  assert.equal(await link.qrImage(), undefined);
  assert.equal(link.status, 'online');
  const send = await link.prepare(settings.phone);
  await send('mensagem de teste');
  await assert.rejects(link.prepare('+5585888888888'));
  ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
  assert.equal(link.status, 'idle');
  assert.equal(store.read('wa/credentials'), undefined);
  await assert.rejects(send('mensagem após a desconexão'));
});

test('reinício após o QR usa as credenciais persistidas em um novo socket', async t => {
  const store = memory(t);
  const paired = new EventEmitter();
  const reopened = new EventEmitter();
  const connected = new EventEmitter();
  let count = 0;
  const link = new WhatsAppLink(store, false, options => {
    count += 1;
    const ev = count === 1 ? paired : reopened;
    if (count === 1) options.auth!.creds.registered = true;
    else assert.equal(options.auth!.creds.registered, true);
    if (count > 1) connected.emit('ready');
    return { ev, end() {} } as unknown as WASocket;
  });
  t.after(() => link.stop());
  link.connect();
  paired.emit('creds.update', {});
  const ready = once(connected, 'ready', { signal: AbortSignal.timeout(2_000) });
  paired.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 515 } } } });
  assert.equal(link.status, 'retrying');
  // O temporizador de reconexão da aplicação não mantém o processo vivo sozinho.
  const keepAlive = setTimeout(() => {}, 2100);
  try {
    await ready;
    reopened.emit('connection.update', { connection: 'open' });
    assert.equal(link.status, 'online');
  } finally {
    clearTimeout(keepAlive);
  }
});

test('o agendador reserva uma vez, inclusive com chamadas concorrentes', async t => {
  const store = memory(t);
  let sends = 0;
  const link = { status: 'online' as const, prepare: async (phone: string) => {
    assert.equal(phone, settings.phone);
    return async () => { sends += 1; throw new Error('rede caiu após iniciar o envio'); };
  } };
  const scheduler = new Scheduler(store, link, async () => message, 'real', () => at);
  await Promise.all([scheduler.tick(), scheduler.tick()]);
  const restarted = new Scheduler(store, link, async () => message, 'real', () => at);
  await restarted.tick();
  assert.equal(sends, 1);
  assert.equal(store.history()[0].status, 'uncertain');
});

test('pausa ou retirada de consentimento durante a geração cancela o envio', async t => {
  const store = memory(t);
  const link = { status: 'online' as const, prepare: async () => async () => assert.fail('envio inesperado') };
  const scheduler = new Scheduler(store, link, async () => {
    store.write('config', JSON.stringify({ settings: { ...settings, consent: false }, revision: 2 }));
    return message;
  }, 'real', () => at);
  await scheduler.tick();
  assert.deepEqual(store.history(), []);
});

test('simulação registra o envio sem buscar o contato nem chamar a Groq', async t => {
  const store = memory(t);
  const link = { status: 'simulation' as const, prepare: async () => assert.fail('acesso ao WhatsApp') };
  const generator = new Generator(store, 'fake', async () => assert.fail('acesso à Groq'));
  const scheduler = new Scheduler(store, link, mode => generator.generate(mode), 'simulation', () => at);
  await scheduler.tick();
  assert.equal(store.history()[0].status, 'simulated');
  assert.notEqual((await generator.generate('simulation')).question, store.history()[0].question);
});

test('mudar de simulação para real exige consentimento e ativação novamente', t => {
  const store = memory(t);
  store.initializeMode('simulation');
  store.write('config', JSON.stringify({ settings, revision: 3 }));
  store.initializeMode('simulation');
  assert.equal(store.config().settings.active, true);
  store.initializeMode('real');
  assert.equal(store.config().settings.active, false);
  assert.equal(store.config().settings.consent, false);
  assert.equal(store.config().settings.phone, settings.phone);
});

test('o agendador tenta novamente depois de uma falha anterior ao envio', async t => {
  const store = memory(t);
  let now = at;
  let calls = 0;
  const link = { status: 'online' as const, prepare: async () => async () => {} };
  const scheduler = new Scheduler(store, link, async () => {
    if (++calls === 1) throw new Error('IA indisponível');
    return message;
  }, 'real', () => now);
  await scheduler.tick();
  assert.deepEqual(store.history(), []);
  now = new Date(at.getTime() + 60_000);
  await scheduler.tick();
  assert.equal(calls, 1);
  now = new Date(at.getTime() + 300_000);
  await scheduler.tick();
  assert.equal(store.history()[0].status, 'sent');
});

test('a Groq recebe o contexto, mas o contato não sai da aplicação', async t => {
  const store = memory(t);
  store.reserve('2026-12-13', 'real', message, fingerprint(message.question));
  let requests = 0;
  const fresh = { ...message, question: 'Qual invenção deixaria a sua rua mais divertida?' };
  const generator = new Generator(store, 'fake', async (url, options) => {
    requests += 1;
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(String(options?.body).includes(settings.phone), false);
    assert.ok(String(options?.body).includes(message.question));
    return Response.json({ choices: [{ message: { content: JSON.stringify(requests === 1 ? message : fresh) } }] });
  });
  assert.deepEqual(await generator.generate('real'), fresh);
  assert.equal(requests, 2);
  const limited = new Generator(store, 'fake', async () => new Response('', { status: 429 }));
  await assert.rejects(limited.generate('real'), { code: 'groq_http', status: 429 });
});

test('painel protege QR, dados e alterações, sem devolver chave Groq', async t => {
  const store = memory(t);
  const app = webApp({
    store, wa: { status: 'qr', connect() {}, stop() {}, qrImage: async () => 'synthetic', prepare: async () => assert.fail() },
    generator: new Generator(store), mode: 'simulation', password: 'fake-password-for-test', secureCookie: true,
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const root = 'http://127.0.0.1:' + address.port;
  const request = (path: string, init?: RequestInit) => fetch(root + path, init);
  const post = (password: string, header = true) => request('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(header ? { 'X-BomDiaIA': '1' } : {}) },
    body: JSON.stringify({ password }),
  });
  assert.equal((await request('/', { redirect: 'manual' })).status, 302);
  assert.equal((await request('/assets/panel.html')).status, 404);
  for (const path of ['qr', 'logs', 'history', 'state'])
    assert.equal((await request('/api/' + path)).status, 401);
  assert.equal((await post('fake-password-for-test', false)).status, 403);
  assert.equal((await post('bad-password')).status, 401);
  const login = await post('fake-password-for-test');
  assert.equal(login.status, 200);
  const rawCookie = login.headers.get('set-cookie') ?? '';
  assert.match(rawCookie, /HttpOnly/);
  assert.match(rawCookie, /SameSite=Strict/);
  assert.match(rawCookie, /Secure/);
  const cookie = rawCookie.split(';')[0];
  const headers = { Cookie: cookie, 'X-BomDiaIA': '1', 'Content-Type': 'application/json' };
  const qr = await request('/api/qr', { headers });
  assert.equal(qr.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await qr.json(), { image: 'synthetic' });
  const groqKey = 'gsk_not-a-real-secret-test';
  const save = () => request('/api/settings', {
    method: 'PUT', headers, body: JSON.stringify({ ...settings, groqKey, revision: 1 }),
  });
  assert.equal((await save()).status, 200);
  assert.equal((await save()).status, 409);
  assert.equal(store.config().groqKey, groqKey);
  const config = await request('/api/state', { headers });
  assert.equal((await config.text()).includes(groqKey), false);
  const preview = await request('/api/preview', { method: 'POST', headers, body: '{}' });
  assert.equal(preview.status, 200);
  assert.match((await preview.json()).question, /\?$/);
  assert.equal((await request('/api/logout', { method: 'POST', headers, body: '{}' })).status, 200);
  assert.equal((await request('/api/qr', { headers })).status, 401);
});
