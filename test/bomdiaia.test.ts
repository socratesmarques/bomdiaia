import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type WASocket, DisconnectReason, WAMessageStatus } from 'baileys';
import { encryptedBackup, restoreBackup } from '../src/backup.js';
import { nearMeaning } from '../src/content.js';
import { failureNotifier } from '../src/notifications.js';
import { fingerprint, Generator } from '../src/groq.js';
import { Scheduler } from '../src/scheduler.js';
import { defaults, dueDay, parseSettings, type Settings } from '../src/settings.js';
import { Store } from '../src/store.js';
import { webApp } from '../src/web.js';
import { authState, retryDelay, WhatsAppLink } from '../src/whatsapp.js';
import { WhatsAppRecipientError } from '../src/whatsapp-errors.js';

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
  await (await authState(store)).keys.set({ 'pre-key': { '1': { public: Buffer.from([1, 2]), private: Buffer.from([3, 4]) } } });
  assert.equal(store.reserve('2026-12-14', 'real', message, fingerprint(message.question)), true);
  store.write('example', 'credencial-de-teste');
  store.close();
  assert.equal(readFileSync(file).includes(Buffer.from('credencial-de-teste')), false);
  assert.throws(() => new Store(file, randomBytes(32)), /DATA_KEY/);
  store = new Store(file, key);
  try {
    assert.equal(store.read('example'), 'credencial-de-teste');
    const keys = await (await authState(store)).keys.get('pre-key', ['1', '2']);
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
  const fake = { ev, end() {}, onWhatsApp: async () => [{ exists: true, jid: '558599999999:2@s.whatsapp.net' }],
    sendMessage: async (jid: string) => { assert.equal(jid, '558599999999@s.whatsapp.net'); return { key: { id: 'test' } }; },
  } as unknown as WASocket;
  const link = new WhatsAppLink(store, false, () => fake);
  t.after(() => link.stop());
  await link.connect();
  ev.emit('connection.update', { qr: 'synthetic-qr' });
  assert.match((await link.qrImage()) ?? '', /^data:image\/png;base64,/);
  ev.emit('creds.update', {});
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(store.read('wa/credentials'));
  ev.emit('connection.update', { connection: 'open' });
  assert.equal(await link.qrImage(), undefined);
  assert.equal(link.status, 'online');
  const send = await link.prepare(settings.phone);
  await send('mensagem de teste', 'test');
  await assert.rejects(link.prepare('+5585888888888'));
  ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(link.status, 'idle');
  assert.equal(store.read('wa/credentials'), undefined);
  await assert.rejects(send('mensagem após a desconexão', 'test'));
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
  await link.connect();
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

test('uma instância substituída para sem bloquear a recuperação da próxima', async t => {
  const store = memory(t);
  const first = new EventEmitter();
  const next = new EventEmitter();
  const original = new WhatsAppLink(store, false, options => {
    options.auth!.creds.registered = true;
    return { ev: first, end() {} } as unknown as WASocket;
  });
  t.after(() => original.stop());
  await original.connect();
  first.emit('creds.update', {});
  first.emit('connection.update', { connection: 'open' });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(store.read('wa/credentials'));
  first.emit('connection.update', { connection: 'close', lastDisconnect: {
    error: { output: { statusCode: DisconnectReason.connectionReplaced } },
  } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(original.status, 'blocked');
  assert.equal(store.read('wa/blocked'), undefined);

  const restored = new WhatsAppLink(store, false, options => {
    assert.equal(options.auth!.creds.registered, true);
    return { ev: next, end() {} } as unknown as WASocket;
  });
  t.after(() => restored.stop());
  store.write('wa/blocked', String(DisconnectReason.forbidden));
  await restored.restore();
  assert.equal(restored.status, 'blocked');
  assert.equal(store.read('wa/blocked'), String(DisconnectReason.forbidden));
  store.write('wa/blocked', String(DisconnectReason.connectionReplaced));
  await restored.restore();
  next.emit('connection.update', { connection: 'open' });
  assert.equal(restored.status, 'online');
  assert.equal(store.read('wa/blocked'), undefined);
  assert.ok(store.events().some(event => event.code === 'wa_session_recovered'));
});

test('o teste de recuperação reabre a sessão e desconectar remove as credenciais', async t => {
  const store = memory(t);
  const sockets = [new EventEmitter(), new EventEmitter()];
  const openedAgain = new EventEmitter();
  let socketsOpened = 0;
  let logouts = 0;
  const link = new WhatsAppLink(store, false, options => {
    const ev = sockets[socketsOpened++];
    if (socketsOpened === 1) options.auth!.creds.registered = true;
    else {
      assert.equal(options.auth!.creds.registered, true);
      queueMicrotask(() => openedAgain.emit('ready'));
    }
    return {
      ev, end() {},
      async logout() {
        logouts++;
        ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
      },
    } as unknown as WASocket;
  });
  t.after(() => link.stop());
  await link.connect();
  sockets[0].emit('creds.update', {});
  sockets[0].emit('connection.update', { connection: 'open' });
  const ready = once(openedAgain, 'ready', { signal: AbortSignal.timeout(2_000) });
  const keepAlive = setTimeout(() => {}, 2100);
  try {
    assert.equal(await link.reconnect(), true);
    await ready;
    sockets[1].emit('connection.update', { connection: 'open' });
    assert.equal(link.status, 'online');
    assert.ok(store.events().some(event => event.code === 'wa_session_recovered'));
    assert.equal(await link.disconnect(), true);
    assert.equal(logouts, 1);
    assert.equal(link.status, 'idle');
    assert.equal(store.read('wa/credentials'), undefined);
    await link.restore();
    assert.equal(socketsOpened, 2);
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
  let requests = 0;
  const generator = new Generator(store, undefined, async () => {
    requests++;
    throw new Error('acesso inesperado à Groq');
  });
  const scheduler = new Scheduler(store, link, mode => generator.generate(mode), 'simulation', () => at);
  await scheduler.tick();
  assert.equal(store.history()[0].status, 'simulated');
  assert.notEqual((await generator.generate('simulation')).question, store.history()[0].question);
  assert.equal(requests, 0);
});

test('a simulação pode usar a Groq com a chave do ambiente e mantém o transporte desligado', async t => {
  const store = memory(t);
  store.write('config', JSON.stringify({ settings, revision: 2, groqKey: 'stored' }));
  const link = { status: 'simulation' as const, prepare: async () => assert.fail('acesso ao WhatsApp') };
  const requests: Array<{ url: string; auth: string | null; body: unknown }> = [];
  const generator = new Generator(store, 'environment', async (url, init) => {
    requests.push({ url: String(url), auth: new Headers(init?.headers).get('Authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (String(url).endsWith('/models')) return Response.json({ data: [
      { id: 'openai/gpt-oss-20b', active: true },
      { id: 'openai/gpt-oss-120b', active: true },
      { id: 'whisper-large-v3' },
    ] });
    return Response.json({ choices: [{ message: { content: JSON.stringify(message) } }] });
  });
  assert.deepEqual(await generator.testConnection(), { models: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'] });
  const preview = await generator.generate('simulation', { source: 'groq', model: 'openai/gpt-oss-120b' });
  assert.equal(preview.source, 'groq');
  assert.deepEqual(store.history(), []);
  const scheduler = new Scheduler(store, link, mode => generator.generate(mode), 'simulation', () => at);
  await scheduler.tick();
  assert.equal(store.history()[0].source, 'groq');
  assert.equal(store.history()[0].status, 'simulated');
  assert.ok(requests.every(request => request.auth === 'Bearer environment'));
  assert.equal((requests[1].body as { model: string }).model, 'openai/gpt-oss-120b');
  assert.equal((requests[2].body as { model: string }).model, settings.model);
  assert.ok(requests.every(request => !JSON.stringify(request.body ?? {}).includes(settings.phone)));
});

test('o modo de validação não aciona o agendador mesmo com consentimento e horário elegível', async t => {
  const store = memory(t);
  let transportCalls = 0;
  const scheduler = new Scheduler(store, {
    status: 'online',
    prepare: async () => { transportCalls++; return async () => { transportCalls++; }; },
  }, async () => { transportCalls++; return message; }, 'validation', () => at);
  scheduler.start();
  await scheduler.tick();
  await scheduler.stop();
  assert.equal(transportCalls, 0);
  assert.equal(scheduler.lastCheck, undefined);
  assert.deepEqual(store.history(), []);
});

test('a prévia explicitamente Groq retorna o erro sem substituir por um exemplo local', async t => {
  const store = memory(t);
  const generator = new Generator(store, 'environment', async () => new Response('', { status: 401 }));
  await assert.rejects(generator.generate('simulation', { source: 'groq' }), { code: 'groq_http', status: 401 });
  const local = await generator.generate('simulation', { source: 'local' });
  assert.equal(local.source, 'simulation');
  assert.deepEqual(store.history(), []);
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

test('mudar de validação para real preserva o consentimento e mantém a agenda pausada', t => {
  const store = memory(t);
  store.initializeMode('validation');
  store.write('config', JSON.stringify({ settings, revision: 3 }));
  store.initializeMode('real');
  const expected = { settings: { ...settings, active: false }, revision: 4 };
  assert.deepEqual(store.config().settings, expected.settings);
  store.initializeMode('real');
  assert.equal(store.config().revision, expected.revision);
  assert.deepEqual(store.config().settings, expected.settings);
});

test('a ativação real verifica a identidade salva e trocar o contato pausa a agenda', async t => {
  const store = memory(t);
  store.write('config', JSON.stringify({ settings: { ...settings, active: false }, revision: 1 }));
  let verified = false;
  let lookups = 0;
  const password = 'fake-password-for-test';
  const app = webApp({ store, mode: 'real', password, secureCookie: false, generator: new Generator(store, undefined),
    wa: { status: 'online', connect() {}, stop() {}, qrImage: async () => undefined,
      prepare: async phone => {
        assert.equal(phone, settings.phone);
        lookups++;
        if (!verified) throw new WhatsAppRecipientError('wa_contact_mismatch');
        return async () => { assert.fail('a ativação não deve chamar o transporte'); };
      } } });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const root = 'http://127.0.0.1:' + address.port;
  const headers = { 'X-BomDiaIA': '1', 'Content-Type': 'application/json' };
  const login = await fetch(root + '/api/login', { method: 'POST', headers, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const save = (input: object) => fetch(root + '/api/settings', {
    method: 'PUT', headers: { ...headers, Cookie: cookie }, body: JSON.stringify(input),
  });

  const rejected = await save({ ...settings, revision: 1 });
  assert.equal(rejected.status, 422);
  assert.equal((await rejected.text()).includes(settings.phone), false);
  assert.equal(store.config().settings.active, false);
  verified = true;
  assert.equal((await save({ ...settings, revision: 1 })).status, 200);
  assert.equal(store.config().settings.active, true);

  const nextPhone = '+5585888888888';
  assert.equal((await save({ ...settings, phone: nextPhone, revision: 2 })).status, 200);
  assert.equal(store.config().settings.phone, nextPhone);
  assert.equal(store.config().settings.active, false);
  assert.equal((await save({ ...settings, phone: nextPhone, consent: false, revision: 3 })).status, 200);
  assert.equal(store.config().settings.consent, false);
  assert.equal(store.config().settings.active, false);
  assert.equal(lookups, 2);
  assert.deepEqual(store.history(), []);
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
  assert.equal(store.history()[0].status, 'submitted');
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
    const content = requests === 1 ? message : requests === 2 ? fresh : { repetida: false };
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
  });
  const generated = await generator.generate('real');
  assert.equal(generated.question, fresh.question);
  assert.equal(generated.greeting, fresh.greeting);
  assert.equal(generated.source, 'groq');
  assert.equal(requests, 3);
  let limitedCalls = 0;
  const limited = new Generator(store, 'fake', async () => {
    limitedCalls++;
    return new Response('', { status: 429 });
  });
  assert.equal((await limited.generate('real')).source, 'fallback');
  assert.equal((await limited.generate('real')).source, 'fallback');
  assert.equal(limitedCalls, 1);
});

test('perguntas parecidas são comparadas com sinônimos e assuntos respeitam o tom', async t => {
  assert.equal(nearMeaning('Que brincadeira da infância você adorava?', 'Qual jogo de criança você adorava?'), true);
  assert.equal(nearMeaning('Que brincadeira da infância você adorava?', 'Que ave você gostaria de observar?'), false);
  const store = memory(t);
  store.write('config', JSON.stringify({ settings: { ...settings, topics: ['natureza'], tone: 'breve' }, revision: 2 }));
  const generator = new Generator(store);
  const result = await generator.generate('real');
  assert.match(result.concept ?? '', /^natureza-/);
  assert.match(result.greeting, /^Bom dia[!,]/);
  assert.equal(result.source, 'fallback');
  assert.ok(store.alerts().some(alert => alert.code === 'groq_missing'));
});

test('uma pergunta com vocabulário diferente pode ser recusada pelo filtro semântico', async t => {
  const store = memory(t);
  store.reserve('2026-12-13', 'real', message, fingerprint(message.question));
  const rejected = { ...message, question: 'O que anda intrigando a sua cabeça?' };
  const accepted = { ...message, question: 'Em qual bairro você abriria uma livraria?' };
  const responses = [rejected, { repetida: true }, accepted, { repetida: false }];
  const generator = new Generator(store, 'fake', async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(responses.shift()) } }] }));
  assert.equal((await generator.generate('real')).question, accepted.question);
  assert.equal(responses.length, 0);
});

test('webhook envia um alerta limitado a código e horário, sem repetir a mesma falha', async () => {
  let calls = 0;
  const notify = failureNotifier('https://example.com/alerts', 'test-token', async (_url, options) => {
    calls++;
    assert.equal(options?.redirect, 'error');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-token');
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(Object.keys(body).sort(), ['event', 'service', 'timestamp']);
    assert.equal(body.event, 'schedule_missed');
    return new Response(null, { status: 204 });
  });
  notify?.('schedule_missed');
  notify?.('schedule_missed');
  notify?.('settings_saved');
  assert.equal(calls, 1);
});

test('o cooldown do agendamento sobrevive a mudar de instância e janelas passadas ficam registradas', async t => {
  const store = memory(t);
  const link = { status: 'idle' as const, prepare: async () => assert.fail('offline') };
  let now = at;
  await new Scheduler(store, link, async () => message, 'real', () => now).tick();
  now = new Date('2026-12-14T11:01:00Z');
  await new Scheduler(store, link, async () => message, 'real', () => now).tick();
  assert.equal(store.events().filter(item => item.code === 'wa_waiting_for_connection').length, 1);
  now = new Date('2026-12-15T10:00:00Z');
  await new Scheduler(store, link, async () => message, 'real', () => now).tick();
  assert.deepEqual(store.missedHistory('real').map(item => item.day), ['2026-12-14']);
  assert.deepEqual(store.history(), []);
});

test('recibos de mensagens próprias só avançam o status da tentativa associada', async t => {
  const store = memory(t);
  const ev = new EventEmitter();
  const socket = { ev, end() {} } as unknown as WASocket;
  const link = new WhatsAppLink(store, false, () => socket);
  t.after(() => link.stop());
  await link.connect();
  store.reserve('2026-12-14', 'real', message, fingerprint(message.question), 'known');
  function update(id: string, status: number, fromMe = true) {
    ev.emit('messages.update', [{ key: { id, fromMe }, update: { status } }]);
  }
  update('unrelated', WAMessageStatus.READ);
  update('known', WAMessageStatus.READ, false);
  assert.equal(store.history()[0].status, 'uncertain');
  update('known', WAMessageStatus.SERVER_ACK);
  store.finalize('2026-12-14', 'submitted');
  assert.equal(store.history()[0].status, 'sent');
  update('known', WAMessageStatus.DELIVERY_ACK);
  update('known', WAMessageStatus.SERVER_ACK);
  assert.equal(store.history()[0].status, 'delivered');
  update('known', WAMessageStatus.READ);
  assert.equal(store.history()[0].status, 'read');
});

test('backup cifrado restaura o histórico e a sessão com envios pausados', async t => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'bomdiaia-backup-test-'));
  const key = randomBytes(32);
  const source = new Store(join(dir, 'current.sqlite'), key);
  t.after(() => {
    source.close();
    rmSync(dir, { recursive: true, force: true });
  });
  source.write('config', JSON.stringify({ settings, revision: 1 }));
  source.write('wa/credentials', 'sessao-de-teste');
  source.reserve('2026-12-14', 'real', message, fingerprint(message.question));
  const archive = await encryptedBackup(source, key);
  assert.equal(archive.includes(Buffer.from(message.question)), false);
  const file = join(dir, 'archive.bomdiaia');
  writeFileSync(file, archive);
  const output = join(dir, 'restored');
  assert.throws(() => restoreBackup(file, output, randomBytes(32)), /Chave incorreta/);
  restoreBackup(file, output, key);
  assert.throws(() => restoreBackup(file, output, key), /EEXIST/);
  const restored = new Store(join(output, 'bomdiaia.sqlite'), key);
  try {
    assert.equal(restored.read('wa/credentials'), 'sessao-de-teste');
    assert.equal(restored.config().settings.active, false);
    assert.equal(restored.config().settings.consent, false);
    assert.equal(restored.history()[0].question, message.question);
  } finally {
    restored.close();
  }
});

test('painel protege QR, dados e alterações, sem devolver chave Groq', async t => {
  const store = memory(t);
  const app = webApp({
    store, wa: { status: 'qr', connect() {}, stop() {}, qrImage: async () => 'synthetic', prepare: async () => assert.fail() },
    generator: new Generator(store, undefined, async (url) =>
      String(url).endsWith('/models')
        ? Response.json({ data: [{ id: 'openai/gpt-oss-20b' }] })
        : Response.json({ choices: [{ message: { content: JSON.stringify(message) } }] })),
    mode: 'simulation', password: 'fake-password-for-test', secureCookie: true,
    downloadBackup: async () => Buffer.from('arquivo-cifrado-simulado'),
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
  for (const path of ['qr', 'logs', 'history', 'state', 'alerts', 'diagnostics', 'backup'])
    assert.equal((await request('/api/' + path)).status, 401);
  assert.equal((await request('/api/groq/test', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-BomDiaIA': '1',
  }, body: '{}' })).status, 401);
  assert.equal((await post('fake-password-for-test', false)).status, 403);
  assert.equal((await post('bad-password')).status, 401);
  const login = await post('fake-password-for-test');
  assert.equal(login.status, 200);
  const rawCookie = login.headers.get('set-cookie') ?? '';
  assert.match(rawCookie, /HttpOnly/);
  assert.match(rawCookie, /SameSite=Strict/);
  assert.match(rawCookie, /Secure/);
  assert.match(rawCookie, /^__Host-bomdiaia_session=/);
  const cookie = rawCookie.split(';')[0];
  const headers = { Cookie: cookie, 'X-BomDiaIA': '1', 'Content-Type': 'application/json' };
  const qr = await request('/api/qr', { headers });
  assert.equal(qr.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await qr.json(), { image: 'synthetic' });
  assert.equal((await request('/healthz')).status, 200);
  const backup = await request('/api/backup', { headers });
  assert.match(backup.headers.get('content-disposition') ?? '', /attachment/);
  assert.equal(await backup.text(), 'arquivo-cifrado-simulado');
  store.record('error', 'delivery_failed');
  const alerts = await (await request('/api/alerts', { headers })).json();
  assert.equal(alerts[0].code, 'delivery_failed');
  const ack = await request('/api/alerts/ack', { method: 'POST', headers, body: JSON.stringify({ through: alerts[0].id }) });
  assert.equal(ack.status, 200);
  assert.deepEqual(store.alerts(), []);
  const groqKey = 'gsk_not-a-real-secret-test';
  const save = () => request('/api/settings', {
    method: 'PUT', headers, body: JSON.stringify({ ...settings, groqKey, revision: 1 }),
  });
  assert.equal((await save()).status, 200);
  assert.equal((await save()).status, 409);
  assert.equal(store.config().groqKey, groqKey);
  const config = await request('/api/state', { headers });
  assert.equal((await config.text()).includes(groqKey), false);
  const provider = await request('/api/groq/test', { method: 'POST', headers, body: '{}' });
  assert.deepEqual(await provider.json(), { connected: true, models: ['openai/gpt-oss-20b'] });
  const preview = await request('/api/preview', {
    method: 'POST', headers, body: JSON.stringify({ source: 'groq', model: 'openai/gpt-oss-20b' }),
  });
  assert.equal(preview.status, 200);
  const generated = await preview.json();
  assert.match(generated.question, /\?$/);
  assert.equal(generated.source, 'groq');
  assert.equal((await request('/api/logout', { method: 'POST', headers, body: '{}' })).status, 200);
  assert.equal((await request('/api/qr', { headers })).status, 401);
});

test('o teste de WhatsApp envia somente a prévia Groq aprovada e registra o recibo no histórico', async t => {
  const store = memory(t);
  store.initializeMode('validation');
  const wa = {
    status: 'online' as const, connect() {}, stop() {}, qrImage: async () => undefined,
    prepare: async (phone: string) => async (body: string, id: string) => {
      assert.equal(phone, settings.phone);
      assert.equal(body, message.greeting + '\n\n' + message.question);
      assert.equal(store.receipt(id, 'delivered'), true);
      sends++;
    },
  };
  let sends = 0;
  const generator = new Generator(store, 'api-test', async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    assert.equal(request.model, 'openai/gpt-oss-20b');
    assert.equal(String(options?.body).includes(settings.phone), false);
    return Response.json({ choices: [{ message: { content: JSON.stringify(message) } }] });
  });
  const app = webApp({ store, wa, generator, mode: 'validation',
    password: 'fake-password-for-test', secureCookie: false });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const root = 'http://127.0.0.1:' + address.port + '/api/';
  const headers = { 'X-BomDiaIA': '1', 'Content-Type': 'application/json' };
  const data = { confirmed: true, revision: 2, requestId: '11111111-1111-4111-8111-111111111111' };
  const post = (path: string, body: object, cookie?: string) => fetch(root + path, {
    method: 'POST', headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
  });
  assert.equal((await post('whatsapp/test', data)).status, 401);
  const login = await post('login', { password: 'fake-password-for-test' });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.equal((await post('whatsapp/test', data, cookie)).status, 409);
  const save = (active: boolean) => fetch(root + 'settings', {
    method: 'PUT', headers: { ...headers, Cookie: cookie ?? '' }, body: JSON.stringify({ ...settings, active, revision: 2 }),
  });
  assert.equal((await save(true)).status, 409);
  assert.equal((await save(false)).status, 200);
  assert.equal((await post('whatsapp/test', data, cookie)).status, 409);
  assert.equal((await post('whatsapp/test/preview', { revision: 3, phone: '+5585888888888' }, cookie)).status, 409);
  assert.equal((await post('whatsapp/test', { ...data, revision: 3 }, cookie)).status, 409);
  const preview = await post('whatsapp/test/preview', { revision: 3, phone: settings.phone }, cookie);
  assert.equal(preview.status, 200);
  const draft = await preview.json();
  assert.equal(draft.message.question, message.question);
  assert.equal(draft.message.source, 'groq');
  assert.equal(sends, 0);
  assert.deepEqual(store.history(), []);
  const authorized = { confirmed: true, revision: 3, requestId: draft.id };
  const otherLogin = await post('login', { password: 'fake-password-for-test' });
  const otherCookie = otherLogin.headers.get('set-cookie')?.split(';')[0];
  assert.equal((await post('whatsapp/test', authorized, otherCookie)).status, 409);
  assert.equal((await post('whatsapp/test', { ...authorized, confirmed: false }, cookie)).status, 400);
  const response = await post('whatsapp/test', { ...authorized, text: 'texto alterado externamente' }, cookie);
  assert.equal(response.status, 202);
  assert.equal((await response.json()).test.status, 'delivered');
  const replay = await post('whatsapp/test', authorized, cookie);
  assert.equal(replay.status, 202);
  assert.equal(sends, 1);
  assert.equal(store.config().settings.active, false);
  const history = await fetch(root + 'history', { headers: { Cookie: cookie ?? '' } });
  const [row] = await history.json();
  assert.equal(row.mode, 'validation');
  assert.equal(row.model, 'openai/gpt-oss-20b');
  assert.equal(row.question, message.question);
  assert.equal(row.status, 'delivered');
});
