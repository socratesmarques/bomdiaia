import cron from 'node-cron';
import { fingerprint, GenerationError } from './groq.js';
import { dueDay, timezone } from './settings.js';
import { eventLog, type Mode, type Store, type Message } from './store.js';
import type { WhatsApp } from './whatsapp.js';

export class Scheduler {
  private pending?: Promise<void>;
  private nextAttempt = 0;
  private lastRevision = -1;
  private stopped = false;
  private task?: ReturnType<typeof cron.schedule>;

  constructor(
    private store: Store,
    private wa: Pick<WhatsApp, 'status' | 'prepare'>,
    private generate: (mode: Mode) => Promise<Message>,
    private mode: Mode,
    private now = () => new Date(),
  ) {}

  start() {
    this.task = cron.schedule('* * * * *', () => this.tick(), { timezone, noOverlap: true });
    void this.tick();
  }

  tick() {
    if (this.stopped) return Promise.resolve();
    this.pending ??= this.run().catch(() => eventLog(this.store, 'error', 'scheduler_failed'))
      .finally(() => { this.pending = undefined; });
    return this.pending;
  }

  async stop() {
    this.stopped = true;
    await this.task?.destroy();
    await this.pending;
  }

  private async run() {
    const { settings, revision } = this.store.config();
    const now = this.now();
    const day = dueDay(settings, now);
    if (!day || this.store.hasDay(day, this.mode)) return;
    if (revision !== this.lastRevision) {
      this.lastRevision = revision;
      this.nextAttempt = 0;
    }
    if (now.getTime() < this.nextAttempt) return;
    this.nextAttempt = now.getTime() + 5 * 60_000;

    let send: ((message: string) => Promise<void>) | undefined;
    if (this.mode === 'real') {
      if (this.wa.status !== 'online') {
        eventLog(this.store, 'warn', 'wa_waiting_for_connection');
        return;
      }
      try {
        send = await this.wa.prepare(settings.phone);
      } catch {
        eventLog(this.store, 'warn', 'wa_contact_failed');
        return;
      }
    }

    let message: Message;
    try {
      message = await this.generate(this.mode);
    } catch (error) {
      if (error instanceof GenerationError) eventLog(this.store, 'warn', error.code, error.status);
      else eventLog(this.store, 'error', 'generation_failed');
      return;
    }

    const current = this.store.config();
    if (this.stopped || current.revision !== revision || dueDay(current.settings, this.now()) !== day ||
        (this.mode === 'real' && this.wa.status !== 'online')) return;
    if (!this.store.reserve(day, this.mode, message, fingerprint(message.question))) return;

    if (!send) {
      eventLog(this.store, 'info', 'delivery_simulated');
      return;
    }
    // From here the outcome may be ambiguous after a network drop or process exit.
    try {
      await send(message.greeting + '\n\n' + message.question);
    } catch {
      this.store.finalize(day, 'uncertain');
      eventLog(this.store, 'error', 'delivery_uncertain');
      return;
    }
    this.store.finalize(day, 'sent');
    eventLog(this.store, 'info', 'delivery_sent');
  }
}
