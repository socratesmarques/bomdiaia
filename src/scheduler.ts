import cron from 'node-cron';
import { fingerprint, GenerationError } from './groq.js';
import { dueDay, localCalendar, timezone, type Settings } from './settings.js';
import { eventLog, type Mode, type Persistence, type Message } from './store.js';
import { PersistenceUnavailable } from './database-error.js';
import type { WhatsApp } from './whatsapp.js';
import { recipientFailure } from './whatsapp-errors.js';

export class Scheduler {
  private pending?: Promise<void>;
  private stopped = false;
  private tasks: Array<ReturnType<typeof cron.schedule>> = [];
  private checkpoint?: string;
  lastCheck?: string;

  constructor(
    private store: Persistence,
    private wa: Pick<WhatsApp, 'status' | 'prepare'>,
    private generate: (mode: Mode) => Promise<Message>,
    private mode: Mode,
    private now = () => new Date(),
  ) {}

  start() {
    if (this.mode === 'validation') return;
    this.tasks = ['* 7-9 * * *', '0,1 10 * * *'].map(expression =>
      cron.schedule(expression, () => this.tick(), { timezone, noOverlap: true }));
    void this.tick();
  }

  tick() {
    if (this.stopped || this.mode === 'validation') return Promise.resolve();
    this.pending ??= this.run().catch(error => eventLog(this.store, 'error',
      error instanceof PersistenceUnavailable ? 'database_unavailable' : 'scheduler_failed'))
      .finally(() => { this.pending = undefined; });
    return this.pending;
  }

  async stop() {
    this.stopped = true;
    await Promise.all(this.tasks.map(task => task.destroy()));
    await this.pending;
  }

  private async audit(settings: Settings, revision: number, now: Date) {
    const { day, time } = localCalendar(now);
    const closed = time > '10:00';
    const checkpoint = [day, revision, closed].join('/');
    if (this.checkpoint === checkpoint) return;
    const key = 'schedule/cursor/' + this.mode;
    const previous = await this.store.read(key);
    if (previous && settings.active && settings.consent && settings.phone) {
      const [since, previousRevision, wasClosed] = previous.split('/');
      if (Number(previousRevision) === revision) {
        const today = Date.parse(day + 'T12:00:00Z');
        for (let offset = 7; offset >= (closed ? 0 : 1); offset--) {
          const date = localCalendar(new Date(today - offset * 86_400_000));
          if (date.day < since || (date.day === since && wasClosed === 'true') ||
              !settings.days.includes(date.weekday)) continue;
          if (await this.store.missed(date.day, this.mode, revision)) eventLog(this.store, 'warn', 'schedule_missed');
        }
      }
    }
    await this.store.write(key, checkpoint);
    this.checkpoint = checkpoint;
  }

  private async run() {
    const { settings, revision } = await this.store.config();
    const now = this.now();
    this.lastCheck = now.toISOString();
    await this.audit(settings, revision, now);
    const day = dueDay(settings, now);
    if (!day || await this.store.hasDay(day, this.mode)) return;
    if (!await this.store.delayAttempt(day, this.mode, revision, now.getTime())) return;

    let send: ((message: string, id: string) => Promise<void>) | undefined;
    if (this.mode === 'real') {
      if (this.wa.status !== 'online') {
        eventLog(this.store, 'warn', 'wa_waiting_for_connection');
        return;
      }
      try {
        send = await this.wa.prepare(settings.phone);
      } catch (error) {
        eventLog(this.store, 'warn', recipientFailure(error).code);
        return;
      }
    }

    let message: Message;
    try {
      message = await this.generate(this.mode);
    } catch (error) {
      if (error instanceof PersistenceUnavailable) throw error;
      if (error instanceof GenerationError) eventLog(this.store, 'warn', error.code, error.status);
      else eventLog(this.store, 'error', 'generation_failed');
      return;
    }

    const id = send ? (await import('baileys')).generateMessageIDV2() : undefined;
    const current = await this.store.config();
    if (this.stopped || current.revision !== revision || dueDay(current.settings, this.now()) !== day ||
        (this.mode === 'real' && this.wa.status !== 'online')) return;
    if (!await this.store.reserve(day, this.mode, message, fingerprint(message.question), id)) return;

    if (message.source === 'fallback') eventLog(this.store, 'warn', 'delivery_fallback');
    if (!send || !id) {
      eventLog(this.store, 'info', 'delivery_simulated');
      return;
    }
    const reservedConfig = await this.store.config();
    if (this.stopped || reservedConfig.revision !== revision || dueDay(reservedConfig.settings, this.now()) !== day ||
        this.wa.status !== 'online') return;
    // From here the outcome may be ambiguous after a network drop or process exit.
    try {
      await send(message.greeting + '\n\n' + message.question, id);
    } catch {
      await this.store.finalize(day, 'uncertain');
      eventLog(this.store, 'error', 'delivery_uncertain');
      return;
    }
    await this.store.finalize(day, 'submitted');
    eventLog(this.store, 'info', 'delivery_submitted');
  }
}
