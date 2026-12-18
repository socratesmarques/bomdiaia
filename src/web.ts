import { createHash, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import express, { type ErrorRequestHandler } from 'express';
import { groqModelId, InputError, parseSettings } from './settings.js';
import { GenerationError, type Generator } from './groq.js';
import { eventLog, logger, type Message, type Mode, type Persistence } from './store.js';
import { PersistenceUnavailable } from './database-error.js';
import type { WhatsApp } from './whatsapp.js';
import { recipientFailure } from './whatsapp-errors.js';

const derive = promisify(scrypt);
const lifespan = 8 * 60 * 60_000;
const draftLifespan = 10 * 60_000;
const validationModel = 'openai/gpt-oss-20b';
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
type SendDraft = { id: string; revision: number; expiresAt: number; message: Message };

export function webApp(options: {
  store: Persistence; wa: WhatsApp; generator: Pick<Generator, 'generate' | 'hasKey' | 'testConnection'>;
  mode: Mode; password: string; secureCookie: boolean;
  downloadBackup?: () => Promise<Buffer>;
  schedulerCheck?: () => string | undefined;
  settingsChanged?: () => void;
}) {
  const { store, wa, generator, mode, password, secureCookie } = options;
  const sessions = new Map<string, number>();
  const salt = randomBytes(16);
  const expected = scryptSync(password, salt, 32);
  const cookieName = secureCookie ? '__Host-bomdiaia_session' : 'bomdiaia_session';
  const tokenPattern = new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})(?:;|$)');
  const cookie = { httpOnly: true, secure: secureCookie, sameSite: 'strict' as const, path: '/' };
  let failures = 0;
  let lockedUntil = 0;
  let checking = false;
  let previewing = false;
  let lastPreview = 0;
  let testingGroq = false;
  let lastGroqTest = 0;
  let backingUp = false;
  let sendingTest = false;
  const validationMode = mode === 'validation';
  const sendDrafts = new Map<string, SendDraft>();
  const app = express();
  app.disable('x-powered-by');
  app.use((_request, response, next) => {
    response.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      ...(secureCookie ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    });
    next();
  });

  app.use((request, response, next) => {
    if (request.method === 'GET' || request.method === 'HEAD') return next();
    // Browsers cannot attach this header cross-origin without a successful CORS preflight.
    if (request.get('X-BomDiaIA') !== '1' || !request.is('application/json') ||
        request.get('Sec-Fetch-Site') === 'cross-site')
      return response.status(403).json({ error: 'Origem ou formato da solicitação inválido.' });
    next();
  });

  app.use(express.json({ limit: '4kb' }));
  app.use((request, response, next) => {
    const token = tokenPattern.exec(request.headers.cookie ?? '')?.[1];
    if (token) {
      const hash = digest(token);
      if ((sessions.get(hash) ?? 0) > Date.now()) response.locals.session = hash;
      else sessions.delete(hash);
    }
    next();
  });

  app.use('/assets', express.static(resolve('public'), { index: false, redirect: false }));
  app.get('/favicon.ico', (_request, response) => response.status(204).end());
  app.get('/healthz', async (_request, response) => {
    try {
      if (await store.healthy()) return response.json({ status: 'ok' });
    } catch {
      // Only report readiness publicly. Connection and storage details stay in the panel.
    }
    response.status(503).json({ status: 'unavailable' });
  });
  app.get('/login', (_request, response) => {
    if (response.locals.session) return response.redirect('/');
    response.sendFile(resolve('views/login.html'));
  });
  app.get('/', (_request, response) => {
    if (!response.locals.session) return response.redirect('/login');
    response.sendFile(resolve('views/panel.html'));
  });

  app.post('/api/login', async (request, response) => {
    if (checking || Date.now() < lockedUntil)
      return response.status(429).json({ error: 'Aguarde antes de tentar entrar novamente.' });
    if (lockedUntil) {
      lockedUntil = 0;
      failures = 0;
    }
    checking = true;
    try {
      const candidate = request.body?.password;
      const valid = typeof candidate === 'string' && candidate.length <= 256 &&
        timingSafeEqual(expected, (await derive(candidate, salt, 32)) as Buffer);
      if (!valid) {
        if (++failures >= 5) {
          lockedUntil = Date.now() + 60_000;
          eventLog(store, 'warn', 'admin_login_limited');
        }
        return response.status(401).json({ error: 'Senha incorreta.' });
      }
      failures = 0;
      for (const [id, expires] of sessions) {
        if (expires <= Date.now()) sessions.delete(id);
      }
      if (response.locals.session) sessions.delete(response.locals.session);
      if (sessions.size >= 32) sessions.delete(sessions.keys().next().value!);
      const token = randomBytes(32).toString('hex');
      sessions.set(digest(token), Date.now() + lifespan);
      response.cookie(cookieName, token, { ...cookie, maxAge: lifespan }).json({ ok: true });
    } finally {
      checking = false;
    }
  });

  app.use('/api', (_request, response, next) => {
    if (!response.locals.session) return response.status(401).json({ error: 'Entre para acessar o painel.' });
    next();
  });

  app.post('/api/logout', (_request, response) => {
    sessions.delete(response.locals.session);
    sendDrafts.delete(response.locals.session);
    response.clearCookie(cookieName, cookie).json({ ok: true });
  });
  app.get('/api/state', async (_request, response) => {
    const config = await store.config();
    const { settings, revision } = config;
    response.json({
      settings: validationMode ? { ...settings, active: false } : settings, revision, mode,
      whatsapp: wa.status, groqConfigured: await generator.hasKey(config),
      test: validationMode ? await store.latestWhatsAppTest() : undefined,
    });
  });
  app.get('/api/link', async (_request, response) => response.json({
    whatsapp: wa.status, test: validationMode ? await store.latestWhatsAppTest() : undefined,
  }));
  app.get('/api/qr', async (_request, response) => response.json({ image: await wa.qrImage() }));
  app.post('/api/connect', async (_request, response) => {
    if (mode === 'simulation') throw new InputError('O WhatsApp fica desativado durante a simulação.');
    await wa.connect();
    response.json({ whatsapp: wa.status });
  });
  app.post('/api/whatsapp/reconnect', async (_request, response) => {
    if (!validationMode) return response.sendStatus(404);
    if (sendingTest || !await wa.reconnect?.())
      return response.status(409).json({ error: 'Conecte o WhatsApp e aguarde a sessão ser salva antes de testá-la.' });
    response.json({ whatsapp: wa.status });
  });
  app.post('/api/whatsapp/disconnect', async (request, response) => {
    if (!validationMode) return response.sendStatus(404);
    if (request.body?.confirmed !== true) throw new InputError('Confirme a desconexão do WhatsApp.');
    if (sendingTest) return response.status(409).json({ error: 'Aguarde a tentativa de envio em andamento.' });
    try {
      if (!await wa.disconnect?.()) return response.status(409).json({ error: 'O WhatsApp precisa estar conectado.' });
    } catch {
      return response.status(502).json({ error: 'A desconexão falhou. Confira o vínculo em Aparelhos conectados no celular.' });
    }
    response.json({ whatsapp: wa.status });
  });
  app.post('/api/whatsapp/test/preview', async (request, response) => {
    if (!validationMode) return response.sendStatus(404);
    const session: string = response.locals.session;
    const { settings, revision } = await store.config();
    if (request.body?.revision !== revision || !settings.consent || !settings.phone ||
        request.body?.phone !== settings.phone)
      return response.status(409).json({ error: 'Selecione o destinatário autorizado e salve a configuração.' });
    if (wa.status !== 'online')
      return response.status(409).json({ error: 'Conecte o WhatsApp antes de preparar o teste.' });
    if (sendingTest || previewing || Date.now() - lastPreview < 3_000)
      return response.status(429).json({ error: 'Aguarde antes de gerar outra prévia.' });
    previewing = true;
    lastPreview = Date.now();
    for (const [owner, draft] of sendDrafts) {
      if (draft.expiresAt <= Date.now() || !sessions.has(owner)) sendDrafts.delete(owner);
    }
    sendDrafts.delete(session);
    try {
      const message = await generator.generate('validation', { source: 'groq', model: validationModel });
      if ((await store.config()).revision !== revision || wa.status !== 'online' || (sessions.get(session) ?? 0) <= Date.now())
        return response.status(409).json({ error: 'A sessão, a conexão ou o destinatário mudou. Gere uma nova prévia.' });
      const draft = { id: randomUUID(), revision, expiresAt: Date.now() + draftLifespan, message };
      sendDrafts.set(session, draft);
      response.json({ ...draft, phone: settings.phone, model: validationModel });
    } catch (error) {
      response.status(502).json({ error: groqError(error) });
    } finally {
      previewing = false;
    }
  });
  app.post('/api/whatsapp/test', async (request, response) => {
    if (!validationMode) return response.sendStatus(404);
    const current = await store.config();
    const { confirmed, revision, requestId } = request.body ?? {};
    if (confirmed !== true || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId))
      throw new InputError('Confirme o envio individual antes de continuar.');
    if (revision !== current.revision || !current.settings.phone || !current.settings.consent)
      return response.status(409).json({ error: 'Salve um destinatário que tenha autorizado o envio de teste.' });
    const id = '3EB0' + createHash('sha256').update(requestId).digest('hex').slice(0, 18).toUpperCase();
    const previous = await store.latestWhatsAppTest(id);
    if (previous) return response.status(202).json({ test: previous });
    const session: string = response.locals.session;
    const draft = sendDrafts.get(session);
    if (!draft || draft.id !== requestId || draft.revision !== revision || draft.expiresAt <= Date.now())
      return response.status(409).json({ error: 'Gere e revise uma nova mensagem antes de confirmar o envio.' });
    if (wa.status !== 'online' || sendingTest)
      return response.status(409).json({ error: 'O WhatsApp precisa estar conectado e sem outro teste em andamento.' });
    sendingTest = true;
    try {
      let send: Awaited<ReturnType<WhatsApp['prepare']>>;
      try {
        send = await wa.prepare(current.settings.phone);
      } catch (error) {
        const failure = recipientFailure(error);
        eventLog(store, 'warn', failure.code);
        return response.status(failure.status).json({ error: failure.message });
      }
      if ((await store.config()).revision !== revision || wa.status !== 'online' ||
          sendDrafts.get(session) !== draft || draft.expiresAt <= Date.now() || (sessions.get(session) ?? 0) <= Date.now())
        return response.status(409).json({ error: 'A configuração, sessão ou prévia mudou. Gere uma nova prévia.' });
      if (!await store.reserveWhatsAppTest(id, draft.message, validationModel))
        return response.status(202).json({ test: await store.latestWhatsAppTest(id) });
      if ((await store.config()).revision !== revision || wa.status !== 'online' ||
          sendDrafts.get(session) !== draft || draft.expiresAt <= Date.now() || (sessions.get(session) ?? 0) <= Date.now())
        return response.status(409).json({ error: 'A configuração, sessão ou prévia mudou. Gere uma nova prévia.' });
      sendDrafts.delete(session);
      let outcome: 'submitted' | 'uncertain' = 'submitted';
      try {
        await send(draft.message.greeting + '\n\n' + draft.message.question, id);
      } catch {
        outcome = 'uncertain';
      }
      await store.finishWhatsAppTest(id, outcome);
      eventLog(store, outcome === 'submitted' ? 'info' : 'error', 'wa_test_' + outcome);
      response.status(202).json({ test: await store.latestWhatsAppTest(id) });
    } finally {
      sendingTest = false;
    }
  });
  app.put('/api/settings', async (request, response) => {
    const input = request.body;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Configuração inválida.');
    const current = await store.config();
    if (input.revision !== current.revision)
      return response.status(409).json({ error: 'A configuração mudou. Recarregue o painel e tente novamente.' });
    if (validationMode && input.active === true)
      return response.status(409).json({ error: 'O agendamento está bloqueado no modo de validação.' });
    const settings = parseSettings(input);
    const key = input.groqKey;
    if (key !== undefined && (typeof key !== 'string' || !/^gsk_[A-Za-z0-9_-]{15,250}$/.test(key)))
      throw new InputError('Informe uma chave Groq válida.');
    const groqKey = input.removeGroqKey === true ? undefined : key ?? current.groqKey;
    if (mode === 'real' && settings.active) {
      if (settings.phone !== current.settings.phone) {
        settings.active = false;
      } else if (!current.settings.active) {
        try {
          // Validate the saved recipient without invoking the transport returned by prepare().
          await wa.prepare(settings.phone);
        } catch (error) {
          const failure = recipientFailure(error);
          eventLog(store, 'warn', failure.code);
          return response.status(failure.status).json({ error: failure.message });
        }
      }
    }
    const next = { settings, groqKey, revision: current.revision + 1 };
    if (!await store.saveConfig(current.revision, next))
      return response.status(409).json({ error: 'A configuração mudou. Recarregue o painel e tente novamente.' });
    eventLog(store, 'info', 'settings_saved');
    options.settingsChanged?.();
    response.json({ settings, revision: next.revision, groqConfigured: await generator.hasKey(next) });
  });
  app.get('/api/history', async (_request, response) => response.json(await store.history()));
  app.get('/api/missed', async (_request, response) => response.json(await store.missedHistory(mode)));
  app.get('/api/logs', async (_request, response) => response.json(await store.events()));
  app.get('/api/alerts', async (_request, response) => response.json(await store.alerts()));
  app.post('/api/alerts/ack', async (request, response) => {
    const latest = Number((await store.alerts())[0]?.id ?? 0);
    const through = request.body?.through;
    if (!Number.isSafeInteger(through) || through <= 0 || through > latest)
      throw new InputError('Atualize a lista de alertas.');
    await store.dismissAlerts(through);
    response.json({ ok: true });
  });
  app.get('/api/diagnostics', async (_request, response) => response.json({
    status: await store.healthy() ? 'ok' : 'unavailable', mode, whatsapp: wa.status, groqConfigured: await generator.hasKey(),
    lastScheduleCheck: options.schedulerCheck?.() ?? null, schedulingBlocked: validationMode,
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMiB: Math.round(process.memoryUsage.rss() / 1024 / 1024),
    databaseKiB: Math.round(await store.databaseBytes() / 1024),
    cpuSeconds: Math.round(Object.values(process.cpuUsage()).reduce((sum, value) => sum + value, 0) / 1e5) / 10,
  }));
  app.get('/api/backup', async (_request, response) => {
    if (!options.downloadBackup) return response.sendStatus(404);
    if (backingUp) return response.status(409).json({ error: 'Já existe uma exportação em andamento.' });
    backingUp = true;
    try {
      const blob = await options.downloadBackup();
      const date = new Date().toISOString().slice(0, 10);
      response.attachment('bomdiaia-' + date + '.bomdiaia').type('application/octet-stream').send(blob);
    } catch {
      eventLog(store, 'error', 'backup_failed');
      response.status(503).json({ error: 'Não foi possível gerar o backup. Consulte os registros.' });
    } finally {
      backingUp = false;
    }
  });
  function groqError(error: unknown) {
    if (!(error instanceof GenerationError)) throw error;
    eventLog(store, 'warn', error.code, error.status);
    if (error.code === 'groq_missing') return 'Configure a chave Groq no ambiente ou pelo painel.';
    if (error.status === 401 || error.status === 403) return 'A Groq recusou a autenticação ou o acesso ao modelo.';
    if (error.status === 429) return 'A Groq atingiu o limite de requisições. Tente novamente mais tarde.';
    if (error.status === 400 || error.status === 404) return 'O modelo não aceitou a solicitação. Teste a conexão e escolha outro modelo.';
    return 'A Groq não retornou uma resposta que o painel possa usar. Confira os registros.';
  }

  app.post('/api/groq/test', async (_request, response) => {
    if (testingGroq || Date.now() - lastGroqTest < 3_000)
      return response.status(429).json({ error: 'Aguarde antes de testar a Groq novamente.' });
    testingGroq = true;
    lastGroqTest = Date.now();
    try {
      response.json({ connected: true, ...await generator.testConnection() });
    } catch (error) {
      response.status(502).json({ error: groqError(error) });
    } finally {
      testingGroq = false;
    }
  });

  app.post('/api/preview', async (request, response) => {
    const source = request.body?.source;
    const model = request.body?.model;
    if (source !== undefined && source !== 'groq' && source !== 'local')
      throw new InputError('Escolha a origem da prévia.');
    if (model !== undefined && (typeof model !== 'string' || !groqModelId.test(model)))
      throw new InputError('Informe um identificador de modelo válido.');
    if (previewing || Date.now() - lastPreview < 3_000)
      return response.status(429).json({ error: 'Aguarde antes de pedir outra prévia.' });
    previewing = true;
    lastPreview = Date.now();
    try {
      response.json(await generator.generate(mode, { source, model }));
    } catch (error) {
      response.status(502).json({ error: groqError(error) });
    } finally {
      previewing = false;
    }
  });
  app.use((_request, response) => response.status(404).json({ error: 'Endereço não encontrado.' }));
  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    if (error instanceof PersistenceUnavailable && !response.headersSent) {
      logger.warn({ event: 'database_unavailable' });
      return void response.status(503).json({ error: error.message });
    }
    if (error instanceof InputError) return void response.status(400).json({ error: error.message });
    if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large')
      return void response.status(error.type === 'entity.too.large' ? 413 : 400).json({ error: 'Corpo da solicitação inválido.' });
    eventLog(store, 'error', 'web_request_failed');
    if (!response.headersSent) response.status(500).json({ error: 'Ocorreu uma falha no painel. Confira os registros.' });
    else response.destroy();
  };
  app.use(handleError);
  return app;
}
