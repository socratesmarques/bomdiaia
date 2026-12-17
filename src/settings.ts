export const timezone = 'America/Fortaleza';
export const defaultModel = 'llama-3.3-70b-versatile';

export interface Settings {
  phone: string;
  consent: boolean;
  time: string;
  days: number[];
  style: string;
  model: string;
  active: boolean;
}

export const defaults: Settings = {
  phone: '', consent: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6],
  style: 'Acolhedor e leve, com poucos emojis',
  model: defaultModel, active: false,
};

export class InputError extends Error {}

export function parseSettings(input: Record<string, unknown>): Settings {
  if (typeof input.phone !== 'string' || !/^(\+[1-9]\d{7,14})?$/.test(input.phone))
    throw new InputError('Use o número no formato internacional, como +5585999999999.');
  if (typeof input.time !== 'string' || !/^(0[7-9]:[0-5]\d|10:00)$/.test(input.time))
    throw new InputError('Escolha um horário entre 07:00 e 10:00.');
  if (!Array.isArray(input.days) || !input.days.length || !input.days.every(day => Number.isInteger(day) && day >= 0 && day <= 6))
    throw new InputError('Selecione pelo menos um dia da semana.');
  if (typeof input.style !== 'string' || !input.style.trim() || input.style.length > 240)
    throw new InputError('Informe um estilo com até 240 caracteres.');
  if (typeof input.model !== 'string' || !/^[\w./-]{1,100}$/.test(input.model))
    throw new InputError('Informe o identificador do modelo Groq.');
  if (typeof input.consent !== 'boolean' || typeof input.active !== 'boolean')
    throw new InputError('Confirme o estado dos envios e da autorização.');
  if (input.consent && !input.phone)
    throw new InputError('Informe o número da pessoa que autorizou os envios.');
  return {
    phone: input.phone, consent: input.consent, time: input.time, days: [...new Set(input.days)].sort(),
    style: input.style.trim(), model: input.model, active: input.active && input.consent,
  };
}

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: timezone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function dueDay(settings: Settings, now: Date): string | undefined {
  if (!settings.active || !settings.consent || !settings.phone) return;
  const parts = Object.fromEntries(clock.formatToParts(now).map(part => [part.type, part.value]));
  const time = parts.hour + ':' + parts.minute;
  if (time >= settings.time && time <= '10:00' && settings.days.includes(weekdays.indexOf(parts.weekday)))
    return parts.year + '-' + parts.month + '-' + parts.day;
}
