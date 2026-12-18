const recipientErrors = {
  wa_contact_invalid: { status: 422, message: 'Confira o número salvo no formato internacional, com DDI e DDD.' },
  wa_contact_not_found: { status: 422, message: 'O WhatsApp não encontrou o número autorizado. Confira o DDI, o DDD e o celular com o destinatário.' },
  wa_contact_mismatch: { status: 422, message: 'O WhatsApp retornou uma identidade diferente do número autorizado. Confirme o número com o destinatário.' },
  wa_contact_ambiguous: { status: 422, message: 'O WhatsApp retornou mais de uma identidade. O destinatário não pôde ser confirmado com segurança.' },
  wa_contact_lid_unverified: { status: 422, message: 'O WhatsApp retornou um identificador privado que não pôde ser vinculado ao número autorizado.' },
  wa_contact_lookup_unavailable: { status: 503, message: 'A consulta de destinatários do WhatsApp está indisponível. Aguarde e tente novamente.' },
  wa_offline: { status: 409, message: 'O WhatsApp desconectou durante a verificação. Reconecte e tente novamente.' },
  wa_contact_failed: { status: 422, message: 'Não foi possível confirmar o destinatário autorizado no WhatsApp. Consulte os registros.' },
} as const;

export class WhatsAppRecipientError extends Error {
  constructor(readonly code: keyof typeof recipientErrors) {
    super(code);
  }
}

export function recipientFailure(error: unknown) {
  const code = error instanceof WhatsAppRecipientError ? error.code : 'wa_contact_failed';
  return { code, ...recipientErrors[code] };
}
