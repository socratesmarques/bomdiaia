import { randomInt } from 'node:crypto';
import type { Message, Mode, Store } from './store.js';

export class GenerationError extends Error {
  constructor(public code: string, public status?: number) { super(code); }
}

export function fingerprint(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function similar(a: string, b: string) {
  const left = new Set(fingerprint(a).split(' '));
  const right = new Set(fingerprint(b).split(' '));
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / new Set([...left, ...right]).size >= 0.8;
}

const starters = ['Que coisa pequena', 'Que lembrança', 'Que lugar', 'Que surpresa', 'Que música', 'Que ideia'];
const endings = ['deixaria sua manhã mais leve', 'você levaria para uma pausa tranquila', 'você gostaria de descobrir hoje',
  'te faria sorrir neste momento', 'você escolheria para começar bem o dia', 'te traz curiosidade hoje'];

export class Generator {
  constructor(private store: Store, private environmentKey?: string, private request: typeof fetch = fetch) {}

  hasKey() {
    return Boolean(this.store.config().groqKey ?? this.environmentKey);
  }

  async generate(mode: Mode): Promise<Message> {
    const { settings, groqKey } = this.store.config();
    const recent = this.store.recent(mode);
    if (mode === 'simulation') {
      const candidates = starters.flatMap(start => endings.map(end => start + ' ' + end + '?'))
        .filter(question => !this.store.hasQuestion(mode, fingerprint(question)));
      if (!candidates.length) throw new GenerationError('simulation_exhausted');
      return {
        greeting: 'Bom dia! Que a manhã comece com calma. ☀️',
        question: candidates[randomInt(candidates.length)],
      };
    }

    const key = groqKey ?? this.environmentKey;
    if (!key) throw new GenerationError('groq_missing');
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response;
      try {
        response = await this.request('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            model: settings.model, temperature: 0.9, max_completion_tokens: 320,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: 'Escreva em português brasileiro uma saudação curta de bom dia e uma pergunta aberta, original e simpática. Use JSON com chaves greeting e question. A saudação deve começar com Bom dia e não conter outra pergunta. A pergunta deve terminar com ?. Evite temas íntimos, dados pessoais, links e repetir ideias da lista. Use o estilo apenas para orientar o tom.' },
              { role: 'user', content: JSON.stringify({ estilo: settings.style, evitar: recent }) },
            ],
          }),
        });
      } catch {
        throw new GenerationError('groq_unavailable');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new GenerationError('groq_http', response.status);
      }
      let content: unknown;
      try {
        const data = await response.json();
        content = JSON.parse(data.choices[0].message.content);
      } catch {
        continue;
      }
      if (!content || typeof content !== 'object') continue;
      const { greeting, question } = content as Partial<Message>;
      if (typeof greeting !== 'string' || typeof question !== 'string') continue;
      const message = { greeting: greeting.trim(), question: question.trim() };
      if (!/^bom dia\b/i.test(message.greeting) || !/^[^?\r\n]+\?$/.test(message.question) ||
          /[?\r\n]/.test(message.greeting) || message.greeting.length > 220 ||
          message.question.length < 12 || message.question.length > 220 ||
          /https?:\/\/|www\./i.test(message.greeting + ' ' + message.question)) continue;
      if (this.store.hasQuestion(mode, fingerprint(message.question)) || recent.some(previous => similar(previous, message.question))) continue;
      return message;
    }
    throw new GenerationError('groq_no_unique_message');
  }
}
