import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WASocket } from 'baileys';
import { recipientFailure } from '../src/whatsapp-errors.js';
import { resolveWhatsAppRecipient } from '../src/whatsapp-recipient.js';

type Lookup = WASocket['onWhatsApp'];
type Mapping = WASocket['signalRepository']['lidMapping'];

function directory(lookup: Lookup, toPhone: Mapping['getPNForLID'] = async () => null,
  toLid: Mapping['getLIDForPN'] = async () => null) {
  return {
    onWhatsApp: lookup,
    signalRepository: { lidMapping: { getPNForLID: toPhone, getLIDForPN: toLid } },
  } as Pick<WASocket, 'onWhatsApp' | 'signalRepository'>;
}

const mobile = '+5585981234567';
const legacy = '+558581234567';
const lid = '1234567890123@lid';

test('usa o PN normalizado devolvido pelo WhatsApp, mesmo sem o nono dígito', async () => {
  const socket = directory(async (...queries) => {
    assert.deepEqual(queries, [mobile]);
    return [{ exists: true, jid: '558581234567:4@c.us' }];
  });
  assert.equal(await resolveWhatsAppRecipient(socket, mobile), '558581234567@s.whatsapp.net');
});

test('consulta separadamente a variante de celular brasileiro quando o número exato está ausente', async () => {
  for (const [saved, alternative] of [[legacy, mobile], [mobile, legacy]]) {
    const seen: string[] = [];
    const socket = directory(async (...[phone]) => {
      seen.push(phone);
      return phone === alternative ? [{ exists: true, jid: phone.slice(1) + '@s.whatsapp.net' }] : [];
    });
    assert.equal(await resolveWhatsAppRecipient(socket, saved), alternative.slice(1) + '@s.whatsapp.net');
    assert.deepEqual(seen, [saved, alternative]);
  }
});

test('não tenta variantes para números estrangeiros ou fixos nem infere um DDI', async () => {
  const seen: string[] = [];
  const socket = directory(async (...queries) => { seen.push(...queries); return []; });
  for (const phone of ['+447911123456', '+558532345678', '+5585912345678']) {
    await assert.rejects(resolveWhatsAppRecipient(socket, phone), { code: 'wa_contact_not_found' });
  }
  await assert.rejects(resolveWhatsAppRecipient(socket, '85981234567'), { code: 'wa_contact_invalid' });
  assert.deepEqual(seen, ['+447911123456', '+558532345678', '+5585912345678']);
});

test('valida LID usando o vínculo reverso conhecido ou a consulta direta ao PN autorizado', async () => {
  const lookup: Lookup = async () => [{ exists: true, jid: '1234567890123:6@lid' }];
  const cached = directory(lookup, async id => {
    assert.equal(id, lid);
    return '558581234567:2@s.whatsapp.net';
  });
  assert.equal(await resolveWhatsAppRecipient(cached, mobile), lid);
  const fresh = directory(lookup, async () => null, async jid => {
    assert.equal(jid, '5585981234567@s.whatsapp.net');
    return lid;
  });
  assert.equal(await resolveWhatsAppRecipient(fresh, mobile), lid);
});

test('rejeita grupo, PN diferente, LID sem vínculo ou resposta com identidades divergentes', async () => {
  const from = (jids: string[]) => directory(async () => jids.map(jid => ({ jid, exists: true })));
  for (const jid of ['123@g.us', '5585981234566@s.whatsapp.net', '5585981234567@broadcast']) {
    await assert.rejects(resolveWhatsAppRecipient(from([jid]), mobile), { code: 'wa_contact_mismatch' });
  }
  await assert.rejects(resolveWhatsAppRecipient(from([lid]), mobile), { code: 'wa_contact_lid_unverified' });
  await assert.rejects(resolveWhatsAppRecipient(from(['5585981234567@s.whatsapp.net', lid]), mobile), {
    code: 'wa_contact_ambiguous',
  });
  const mismatched = directory(async () => [{ exists: true, jid: lid }], async () => '5585981234566@s.whatsapp.net',
    async () => assert.fail('Não consulte outro vínculo depois de encontrar uma contradição'));
  await assert.rejects(resolveWhatsAppRecipient(mismatched, mobile), { code: 'wa_contact_mismatch' });
});

test('separa consulta indisponível de ausência e oculta detalhes retornados pela biblioteca', async () => {
  const failed = directory(async () => { throw new Error('Número privado ' + mobile); });
  await assert.rejects(resolveWhatsAppRecipient(failed, mobile), error => {
    const failure = recipientFailure(error);
    assert.equal(failure.status, 503);
    assert.equal(failure.code, 'wa_contact_lookup_unavailable');
    assert.equal(JSON.stringify(failure).includes(mobile), false);
    return true;
  });
  await assert.rejects(resolveWhatsAppRecipient(directory(async () => undefined), mobile), {
    code: 'wa_contact_lookup_unavailable',
  });
  await assert.rejects(resolveWhatsAppRecipient(directory(async () => [{ exists: false, jid: lid }]), mobile), {
    code: 'wa_contact_not_found',
  });
});
