import { api } from './api.js';

const byId = id => document.getElementById(id);
const form = byId('settings');
const controls = form.elements;
const submit = form.querySelector('button[type="submit"]');
const toggle = byId('toggle');
const connect = byId('connect');
let state;
let saving = false;
let alertThrough = 0;
let notifiedThrough;
let previewing = false;
let whatsappBusy = false;
let sendDraft;
let recipientOption;
const modelLabels = new Map([...controls.model.options].map(option => [option.value, option.textContent]));

const links = {
  idle: ['Desconectado', 'Abra o WhatsApp no celular e tenha o aparelho à mão para conectar.'],
  connecting: ['Conectando', 'Aguarde enquanto a conexão é aberta.'],
  qr: ['Aguardando leitura', 'No celular, abra Aparelhos conectados e escolha Conectar um aparelho.'],
  online: ['Conectado', 'Contas conectadas retomam a sessão após reiniciar o aplicativo.'],
  retrying: ['Reconectando', 'Houve uma interrupção. O BomDiaIA está tentando voltar.'],
  disconnecting: ['Desconectando', 'Aguarde o encerramento da sessão.'],
  blocked: ['Conexão interrompida', 'Consulte os registros antes de tentar conectar novamente.'],
  storage_error: ['Erro ao salvar sessão', 'Verifique o volume de dados antes de reconectar.'],
  simulation: ['Simulação', 'A simulação usa exemplos locais e mantém o WhatsApp desconectado.'],
};
const deliveryLabels = {
  submitted: 'Aguardando confirmação', sent: 'Aceita pelo WhatsApp', delivered: 'Entregue',
  read: 'Lida', simulated: 'Simulada', uncertain: 'Resultado incerto', failed: 'Falha confirmada',
};
const sources = { groq: 'Groq', fallback: 'Mensagem de reserva', simulation: 'Simulação' };
const logLabels = {
  wa_online: 'WhatsApp conectado',
  wa_logged_out: 'Sessão revogada. Conecte novamente com o QR Code.',
  wa_blocked: 'WhatsApp recusou a sessão',
  wa_reconnecting: 'WhatsApp reconectando',
  wa_qr_ready: 'Código de pareamento disponível no painel',
  wa_session_recovered: 'Sessão recuperada sem novo QR Code',
  wa_session_recovery_started: 'Teste de recuperação da sessão iniciado',
  wa_disconnected: 'Sessão local desconectada e removida',
  wa_disconnect_failed: 'Falha ao desconectar o WhatsApp',
  wa_test_contact_failed: 'Não foi possível confirmar o destinatário do teste',
  wa_test_submitted: 'Mensagem de teste submetida ao WhatsApp',
  wa_test_uncertain: 'Resultado do envio de teste incerto',
  wa_test_failed: 'WhatsApp informou falha no teste',
  wa_test_sent: 'WhatsApp aceitou a mensagem de teste',
  wa_test_delivered: 'WhatsApp confirmou a entrega do teste',
  wa_test_read: 'WhatsApp confirmou a leitura do teste',
  wa_connect_failed: 'Falha ao abrir a conexão',
  wa_storage_failed: 'Falha ao gravar a sessão',
  wa_waiting_for_connection: 'Aguardando uma conexão para enviar',
  wa_contact_failed: 'Falha ao localizar o contato no WhatsApp',
  wa_contact_invalid: 'Número fora do formato internacional',
  wa_contact_not_found: 'WhatsApp não encontrou o número autorizado',
  wa_contact_mismatch: 'O identificador retornado difere do contato autorizado',
  wa_contact_ambiguous: 'WhatsApp retornou mais de uma identidade para a consulta',
  wa_contact_lid_unverified: 'Não foi possível vincular o identificador privado ao contato autorizado',
  wa_contact_lookup_unavailable: 'Consulta de contatos do WhatsApp indisponível',
  wa_offline: 'WhatsApp desconectou durante a consulta',
  groq_missing: 'Chave Groq ausente',
  groq_http: 'Groq retornou erro HTTP',
  groq_unavailable: 'Groq indisponível ou resposta demorou demais',
  groq_no_unique_message: 'Groq não gerou uma pergunta nova no formato esperado',
  local_catalog_exhausted: 'Sem perguntas de reserva inéditas para os assuntos escolhidos',
  generation_failed: 'Falha durante a geração da mensagem',
  delivery_submitted: 'Mensagem submetida ao WhatsApp',
  delivery_fallback: 'Usada uma mensagem de reserva',
  delivery_failed: 'WhatsApp informou falha no envio',
  receipt_storage_failed: 'Falha ao gravar confirmação do WhatsApp',
  schedule_missed: 'A janela de envio terminou sem uma tentativa confirmada',
  backup_failed: 'Falha ao criar o backup',
  delivery_uncertain: 'Envio incerto. A tentativa de hoje não será repetida.',
  delivery_simulated: 'Envio simulado gravado',
  scheduler_failed: 'Falha ao executar o agendamento',
  settings_saved: 'Configuração atualizada',
  admin_login_limited: 'Muitas tentativas de acesso ao painel',
  web_request_failed: 'Falha ao processar uma solicitação do painel',
};

function feedback(text, error = false) {
  const node = byId('feedback');
  node.textContent = text;
  node.classList.toggle('error', error);
}

function fillForm() {
  for (const name of ['phone', 'time', 'style', 'tone']) controls[name].value = state.settings[name];
  if (![...controls.model.options].some(option => option.value === state.settings.model)) {
    controls.model.add(new Option(state.settings.model, state.settings.model));
  }
  controls.model.value = state.settings.model;
  controls.consent.checked = state.settings.consent;
  for (const day of controls.days) day.checked = state.settings.days.includes(Number(day.value));
  for (const topic of controls.topics) topic.checked = state.settings.topics.includes(topic.value);
  controls.groqKey.value = '';
  controls.removeGroqKey.checked = false;
}

function showSettings() {
  const validation = state.mode === 'validation';
  byId('mode').textContent = validation ? 'Validação do WhatsApp' : state.mode === 'simulation' ? 'Modo de simulação' : 'Envio pelo WhatsApp';
  byId('schedule').textContent = state.settings.time;
  byId('activity').textContent = validation ? 'Agendamento bloqueado' : state.settings.active ? 'Envios ativos' : 'Envios pausados';
  byId('activity').classList.toggle('active', state.settings.active);
  byId('groq-state').textContent = state.groqConfigured ? 'Chave configurada' : 'Chave pendente';
  toggle.textContent = state.settings.active ? 'Pausar envios' : 'Ativar envios';
  toggle.disabled = saving || validation;
  toggle.hidden = validation;
  byId('wa-validation').hidden = !validation;
  showValidation();
  submit.disabled = saving;
  byId('preview').disabled = previewing;
  byId('preview-local').disabled = previewing;
  byId('test-groq').disabled = false;
}

function showValidation() {
  if (state?.mode !== 'validation') return;
  const online = state.whatsapp === 'online' && !whatsappBusy;
  const authorized = state.settings.consent ? state.settings.phone : '';
  const recipient = byId('wa-recipient');
  if (recipientOption !== authorized) {
    recipientOption = authorized;
    recipient.replaceChildren(new Option('Selecione o contato salvo', ''));
    if (authorized) recipient.add(new Option(authorized, authorized));
  }
  byId('wa-reconnect').disabled = !online;
  byId('wa-disconnect').disabled = !online;
  recipient.disabled = !authorized || whatsappBusy || saving;
  byId('wa-recipient-help').hidden = Boolean(authorized);
  const selected = recipient.value;
  if (sendDraft && (sendDraft.phone !== selected || sendDraft.revision !== state.revision || sendDraft.expiresAt <= Date.now())) {
    sendDraft = undefined;
  }
  byId('wa-preview').disabled = !online || !selected || saving;
  byId('wa-test').disabled = !online || !sendDraft || saving;
  const draft = byId('wa-draft');
  draft.hidden = !sendDraft;
  draft.textContent = sendDraft
    ? sendDraft.model + ' · ' + sendDraft.phone + '\n\n' + sendDraft.message.greeting + '\n\n' + sendDraft.message.question
    : '';
  const test = state.test;
  byId('wa-test-status').textContent = test
    ? 'Último teste: ' + (deliveryLabels[test.status] ?? test.status) + ' · ' + date.format(new Date(test.updated_at ?? test.timestamp))
    : '';
}

async function showLink(status) {
  const view = links[status] ?? links.idle;
  byId('connection').textContent = view[0];
  byId('link-help').textContent = view[1];
  connect.disabled = ['simulation', 'online', 'connecting', 'retrying', 'qr', 'disconnecting'].includes(status);
  if (state) {
    state.whatsapp = status;
    showValidation();
  }
  const qr = byId('qr');
  const { image } = status === 'qr' ? await api('qr') : {};
  if (image) {
    if (qr.getAttribute('src') !== image) qr.src = image;
  } else {
    qr.removeAttribute('src');
  }
  qr.hidden = !image;
}

const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' });

function showItems(id, rows, empty, render) {
  const target = byId(id);
  if (!rows.length) {
    if (target.textContent !== empty) target.textContent = empty;
    return;
  }
  const data = JSON.stringify(rows);
  if (target.dataset.rows === data) return;
  target.dataset.rows = data;
  const list = document.createElement('ul');
  for (const row of rows) {
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = row.timestamp;
    time.textContent = date.format(new Date(row.timestamp));
    const content = document.createElement('div');
    const [label, detail] = render(row);
    const strong = document.createElement('strong');
    strong.textContent = label;
    content.append(strong);
    if (detail) {
      const text = document.createElement('p');
      text.textContent = detail;
      content.append(text);
    }
    item.append(time, content);
    list.append(item);
  }
  target.replaceChildren(list);
}

async function refreshLists() {
  const [history, logs, alerts, missed] = await Promise.all([api('history'), api('logs'), api('alerts'), api('missed')]);
  showItems('history-items', history, 'Nenhuma tentativa registrada.', item =>
    [[item.mode === 'validation' ? 'Teste individual' : '', deliveryLabels[item.status] ?? item.status,
      item.model ?? sources[item.source]].filter(Boolean).join(' · '), item.greeting + ' ' + item.question]);
  showItems('missed-items', missed.map(item => ({ timestamp: item.day + 'T13:01:00Z' })),
    'Nenhuma janela perdida registrada.', () => ['Envio ficou fora da janela', '']);
  showItems('log-items', logs, 'Nenhum evento registrado.', item =>
    [logLabels[item.code] ?? item.code, item.detail ? 'Código ' + item.detail : '']);
  showItems('alert-items', alerts, 'Nenhum alerta pendente.', item => [logLabels[item.code] ?? item.code, '']);
  alertThrough = alerts[0]?.id ?? 0;
  byId('ack-alerts').disabled = !alertThrough;
  byId('alert-count').hidden = !alerts.length;
  byId('alert-count').textContent = String(alerts.length);
  const newer = alerts.find(alert => alert.id > notifiedThrough);
  if (newer && globalThis.Notification?.permission === 'granted') {
    try { new Notification('BomDiaIA', { body: logLabels[newer.code] ?? 'Há um alerta no painel.' }); } catch { /* Badge remains available. */ }
  }
  notifiedThrough = Math.max(notifiedThrough ?? 0, alertThrough);
}

byId('ack-alerts').addEventListener('click', async () => {
  try {
    await api('alerts/ack', 'POST', { through: alertThrough });
    await refreshLists();
  } catch (error) {
    feedback(error.message, true);
  }
});

byId('enable-notifications').addEventListener('click', async () => {
  try {
    if (!globalThis.Notification) return feedback('Use os alertas do painel neste navegador.');
    const permission = await Notification.requestPermission();
    feedback(permission === 'granted' ? 'Notificações do navegador ativadas.' : 'Os alertas continuam disponíveis no painel.');
  } catch {
    feedback('Use os alertas do painel neste navegador.');
  }
});

async function diagnostics() {
  const button = byId('refresh-diagnostics');
  button.disabled = true;
  try {
    const info = await api('diagnostics');
    const pairs = [
      ['Armazenamento', info.status === 'ok' ? 'Disponível' : 'Indisponível'],
      ['WhatsApp', links[info.whatsapp]?.[0] ?? info.whatsapp],
      ['Chave Groq', info.groqConfigured ? 'Configurada' : 'Pendente'],
      ['Última verificação da agenda', info.schedulingBlocked ? 'Agendamento bloqueado'
        : info.lastScheduleCheck ? date.format(new Date(info.lastScheduleCheck)) : 'Pendente'],
      ['Tempo no ar', info.uptimeSeconds + ' s'],
      ['Memória residente', info.memoryMiB + ' MiB'],
      ['CPU acumulada', info.cpuSeconds + ' s'],
      ['Banco SQLite', info.databaseKiB + ' KiB'],
    ];
    byId('diagnostic-values').replaceChildren(...pairs.flatMap(([label, value]) => {
      const term = document.createElement('dt');
      const item = document.createElement('dd');
      term.textContent = label;
      item.textContent = value;
      return [term, item];
    }));
  } catch (error) {
    feedback(error.message, true);
  } finally {
    button.disabled = false;
  }
}
byId('refresh-diagnostics').addEventListener('click', diagnostics);

async function save(settings, fill) {
  if (!state || saving) return;
  saving = true;
  submit.disabled = true;
  toggle.disabled = true;
  try {
    const updated = await api('settings', 'PUT', { ...settings, revision: state.revision });
    state = { ...state, ...updated };
    if (fill) fillForm();
    feedback('Configuração salva.');
    try {
      await refreshLists();
    } catch {
      feedback('Configuração salva. Não foi possível atualizar o histórico agora.');
    }
  } catch (error) {
    feedback(error.message, true);
  } finally {
    saving = false;
    showSettings();
  }
}

controls.phone.addEventListener('input', () => { controls.consent.checked = false; });
form.addEventListener('submit', event => {
  event.preventDefault();
  const fields = new FormData(form);
  const key = fields.get('groqKey').trim();
  save({
    phone: fields.get('phone').trim(), time: fields.get('time'), days: fields.getAll('days').map(Number),
    tone: fields.get('tone'), topics: fields.getAll('topics'),
    style: fields.get('style'), model: fields.get('model').trim(), consent: fields.has('consent'),
    active: state.settings.active, ...(key ? { groqKey: key } : {}), removeGroqKey: fields.has('removeGroqKey'),
  }, true);
});
toggle.addEventListener('click', () => {
  if (state.mode === 'validation') return;
  if (!state.settings.active && !state.settings.consent)
    return feedback('Salve um contato autorizado antes de ativar os envios.', true);
  void save({ ...state.settings, active: !state.settings.active }, false);
});
connect.addEventListener('click', async () => {
  connect.disabled = true;
  try {
    const { whatsapp } = await api('connect', 'POST');
    await showLink(whatsapp);
  } catch (error) {
    connect.disabled = false;
    feedback(error.message, true);
  }
});

async function whatsappAction(action, body, success) {
  if (whatsappBusy) return;
  whatsappBusy = true;
  showValidation();
  const result = byId('wa-result');
  result.textContent = '';
  try {
    const data = await api('whatsapp/' + action, 'POST', body);
    if (data.test) {
      state.test = data.test;
      sendDraft = undefined;
    }
    if (data.whatsapp) await showLink(data.whatsapp);
    result.textContent = success;
    await refreshLists();
  } catch (error) {
    result.textContent = error.message;
  } finally {
    whatsappBusy = false;
    showValidation();
  }
}

byId('wa-reconnect').addEventListener('click', () =>
  void whatsappAction('reconnect', {}, 'Reconectando com a sessão salva. Confira o estado e os registros.'));
byId('wa-disconnect').addEventListener('click', () => {
  if (window.confirm('Desconectar o WhatsApp e remover a sessão local?'))
    void whatsappAction('disconnect', { confirmed: true }, 'Sessão local removida. Confirme a remoção em Aparelhos conectados no celular.');
});
byId('wa-recipient').addEventListener('change', showValidation);
byId('wa-preview').addEventListener('click', async () => {
  if (whatsappBusy) return;
  whatsappBusy = true;
  sendDraft = undefined;
  const result = byId('wa-result');
  result.textContent = 'Gerando mensagem com a Groq…';
  showValidation();
  try {
    sendDraft = await api('whatsapp/test/preview', 'POST', { phone: byId('wa-recipient').value, revision: state.revision });
    result.textContent = 'Revise a mensagem antes de confirmar o envio.';
  } catch (error) {
    result.textContent = error.message;
  } finally {
    whatsappBusy = false;
    showValidation();
  }
});
byId('wa-test').addEventListener('click', () => {
  if (!sendDraft || !window.confirm('Enviar agora a mensagem da prévia para ' + sendDraft.phone + '?')) return;
  void whatsappAction('test', { confirmed: true, revision: sendDraft.revision, requestId: sendDraft.id },
    'Tentativa registrada. A confirmação aparece no estado do teste.');
});
byId('test-groq').addEventListener('click', async () => {
  const button = byId('test-groq');
  const result = byId('groq-result');
  button.disabled = true;
  result.textContent = 'Consultando a Groq…';
  try {
    const { models } = await api('groq/test', 'POST');
    const selected = controls.model.value;
    if (models.length) {
      controls.model.replaceChildren(...models.map(model => new Option(modelLabels.get(model) ?? model, model)));
      if (models.includes(selected)) controls.model.value = selected;
    }
    result.textContent = models.length
      ? 'Conexão confirmada. Escolha um modelo e gere uma prévia.'
      : 'Conexão confirmada. A Groq não listou nenhum dos modelos sugeridos para esta chave.';
  } catch (error) {
    result.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

async function showPreview(source) {
  if (previewing) return;
  const example = byId('example');
  const result = byId('preview-result');
  previewing = true;
  byId('preview').disabled = true;
  byId('preview-local').disabled = true;
  example.hidden = true;
  result.textContent = source === 'groq' ? 'Gerando com a Groq…' : 'Preparando exemplo local…';
  try {
    const message = await api('preview', 'POST', { source, ...(source === 'groq' ? { model: controls.model.value } : {}) });
    example.textContent = [sources[message.source], message.greeting + '\n\n' + message.question].filter(Boolean).join('\n\n');
    example.hidden = false;
    result.textContent = '';
  } catch (error) {
    result.textContent = error.message;
  } finally {
    previewing = false;
    byId('preview').disabled = false;
    byId('preview-local').disabled = false;
  }
}
byId('preview').addEventListener('click', () => void showPreview('groq'));
byId('preview-local').addEventListener('click', () => void showPreview('local'));
byId('logout').addEventListener('click', async () => {
  try {
    await api('logout', 'POST');
    location.assign('/login');
  } catch (error) {
    feedback(error.message, true);
  }
});

let lastLists = 0;
let refreshDelay = 12_000;
async function refresh() {
  try {
    if (document.hidden) return;
    const current = await api(state ? 'link' : 'state');
    if (!state) {
      state = current;
      fillForm();
      showSettings();
      void diagnostics();
    }
    if (state.mode === 'validation') state.test = current.test;
    refreshDelay = ['qr', 'connecting', 'retrying', 'disconnecting'].includes(current.whatsapp) ? 2000 : 12_000;
    await showLink(current.whatsapp);
    if (Date.now() - lastLists >= 24_000) {
      lastLists = Date.now();
      await refreshLists();
    }
  } catch (error) {
    feedback(error.message, true);
  } finally {
    setTimeout(() => void refresh(), refreshDelay);
  }
}
void refresh();
