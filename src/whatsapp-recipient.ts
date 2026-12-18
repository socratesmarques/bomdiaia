import { jidDecode, jidEncode, jidNormalizedUser, type WASocket } from 'baileys';
import { WhatsAppRecipientError } from './whatsapp-errors.js';

type Directory = Pick<WASocket, 'onWhatsApp' | 'signalRepository'>;
const e164 = /^\+[1-9]\d{7,14}$/;

function candidateNumbers(phone: string) {
  if (!e164.test(phone)) throw new WhatsAppRecipientError('wa_contact_invalid');
  const digits = phone.slice(1);
  const brazil = /^(55[1-9]\d)(9?)([6-9]\d{7})$/.exec(digits);
  if (!brazil) return [digits];
  const [, region, ninth, subscriber] = brazil;
  return [digits, region + (ninth ? '' : '9') + subscriber];
}

function individualJid(jid: string) {
  if (!/^\+?\d+(?:_\d+)?(?::\d+)?@(?:s\.whatsapp\.net|c\.us|hosted|lid|hosted\.lid)$/.test(jid)) return;
  const decoded = jidDecode(jidNormalizedUser(jid));
  if (!decoded) return;
  const { user, server } = decoded;
  if (server === 'lid' || server === 'hosted.lid') {
    if (/^\d+$/.test(user)) return jidEncode(user, 'lid');
  } else {
    const digits = user.replace(/^\+/, '');
    if (e164.test('+' + digits)) return jidEncode(digits, 's.whatsapp.net');
  }
}

export async function resolveWhatsAppRecipient(socket: Directory, phone: string) {
  const numbers = candidateNumbers(phone);
  const authorized = new Set(numbers.map(number => jidEncode(number, 's.whatsapp.net')));
  for (const number of numbers) {
    let matches;
    try {
      matches = await socket.onWhatsApp('+' + number);
      if (!Array.isArray(matches)) throw new Error('Invalid directory response');
    } catch {
      throw new WhatsAppRecipientError('wa_contact_lookup_unavailable');
    }
    const results = matches.filter(item => item.exists === true);
    if (results.length === 0) continue;

    const identities = new Set(results.map(result => individualJid(result.jid)));
    if (identities.size !== 1) throw new WhatsAppRecipientError('wa_contact_ambiguous');
    const [target] = identities;
    if (!target) throw new WhatsAppRecipientError('wa_contact_mismatch');
    if (authorized.has(target)) return target;
    if (!target.endsWith('@lid')) throw new WhatsAppRecipientError('wa_contact_mismatch');

    const mapping = socket.signalRepository.lidMapping;
    let knownPhone: string | null;
    let knownLid: string | null = null;
    try {
      knownPhone = await mapping.getPNForLID(target);
      if (!knownPhone) knownLid = await mapping.getLIDForPN(jidEncode(number, 's.whatsapp.net'));
    } catch {
      throw new WhatsAppRecipientError('wa_contact_lookup_unavailable');
    }
    const decodedPhone = knownPhone && individualJid(knownPhone);
    if (decodedPhone && authorized.has(decodedPhone)) return target;
    if (knownPhone) throw new WhatsAppRecipientError('wa_contact_mismatch');
    if (knownLid && individualJid(knownLid) === target) return target;
    throw new WhatsAppRecipientError(knownLid ? 'wa_contact_mismatch' : 'wa_contact_lid_unverified');
  }
  throw new WhatsAppRecipientError('wa_contact_not_found');
}
