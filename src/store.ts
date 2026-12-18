import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { backup, DatabaseSync } from 'node:sqlite';
import pino from 'pino';
import { defaultModel, defaults, type Settings } from './settings.js';
import { snapshotTables, tableNames, type Snapshot } from './snapshot.js';

export type Mode = 'real' | 'simulation' | 'validation';
export type DeliveryStatus = 'attempting' | 'submitted' | 'sent' | 'delivered' | 'read' | 'simulated' | 'uncertain' | 'failed';
export type Receipt = 'sent' | 'delivered' | 'read' | 'failed';
export interface Message {
  greeting: string;
  question: string;
  source?: 'groq' | 'fallback' | 'simulation';
  concept?: string;
}
export interface Delivery extends Message {
  day: string; mode: Mode; status: DeliveryStatus; timestamp: string; updated_at: string | null; model?: string | null;
}

export type Config = { settings: Settings; revision: number; groqKey?: string };

export function settingsAfterModeChange(settings: Settings, previous: string | undefined, mode: Mode): Settings {
  // Validation uses the real WhatsApp account. Simulation consent cannot authorize a real send.
  return { ...settings, active: false, consent: previous === 'validation' && mode === 'real' && settings.consent };
}

export const receiptPredecessors: Record<Receipt, string[]> = {
  failed: ['attempting', 'submitted', 'uncertain'],
  sent: ['attempting', 'submitted', 'uncertain', 'failed'],
  delivered: ['attempting', 'submitted', 'uncertain', 'failed', 'sent'],
  read: ['attempting', 'submitted', 'uncertain', 'failed', 'sent', 'delivered'],
};

export function decodeConfig(raw?: string): Config {
  if (!raw) return { settings: defaults, revision: 0 };
  const config = JSON.parse(raw) as Config;
  const settings = { ...defaults, ...config.settings };
  if (settings.model === 'llama-3.3-70b-versatile') settings.model = defaultModel;
  return { ...config, settings };
}

export function openValue(key: Buffer, name: string, value: Uint8Array) {
  const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
}

export function sealValue(key: Buffer, name: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(name));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly key: Buffer, readonly notify?: (code: string) => void) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS vault (name TEXT PRIMARY KEY, value BLOB NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS deliveries (
        day TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
        greeting TEXT NOT NULL, question TEXT NOT NULL, fingerprint TEXT NOT NULL,
        timestamp TEXT NOT NULL, PRIMARY KEY(day, mode), UNIQUE(mode, fingerprint)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY, timestamp TEXT NOT NULL, level TEXT NOT NULL,
        code TEXT NOT NULL, detail INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS schedule_slots (
        day TEXT NOT NULL, mode TEXT NOT NULL, revision INTEGER NOT NULL,
        next_at INTEGER NOT NULL, missed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(day, mode)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS whatsapp_tests (
        id TEXT PRIMARY KEY, status TEXT NOT NULL, timestamp TEXT NOT NULL, updated_at TEXT
      ) STRICT;
    `);
    if (this.db.prepare('PRAGMA user_version').get()?.user_version === 0) {
      this.db.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE deliveries ADD COLUMN source TEXT;
        ALTER TABLE deliveries ADD COLUMN concept TEXT;
        ALTER TABLE deliveries ADD COLUMN message_id TEXT;
        ALTER TABLE deliveries ADD COLUMN updated_at TEXT;
        CREATE UNIQUE INDEX deliveries_message_id ON deliveries(message_id) WHERE message_id IS NOT NULL;
        UPDATE deliveries SET status = 'submitted' WHERE status = 'sent';
        PRAGMA user_version = 1;
        COMMIT;
      `);
    }
    if (this.db.prepare('PRAGMA user_version').get()?.user_version === 1) {
      this.db.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE whatsapp_tests ADD COLUMN greeting TEXT;
        ALTER TABLE whatsapp_tests ADD COLUMN question TEXT;
        ALTER TABLE whatsapp_tests ADD COLUMN model TEXT;
        PRAGMA user_version = 2;
        COMMIT;
      `);
    }
    try {
      if (this.read('key-check') === undefined) this.write('key-check', 'BomDiaIA');
    } catch {
      this.db.close();
      throw new Error('Não foi possível abrir o cofre com DATA_KEY.');
    }
  }

  close() { this.db.close(); }

  healthy() { return this.db.prepare('SELECT 1 FROM vault LIMIT 1').get() !== undefined; }

  async snapshot(path: string) { await backup(this.db, path); }

  databaseBytes() {
    const pages = Number(this.db.prepare('PRAGMA page_count').get()?.page_count);
    const pageBytes = Number(this.db.prepare('PRAGMA page_size').get()?.page_size);
    return pages * pageBytes;
  }

  read(name: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM vault WHERE name = ?').get(name);
    if (!row) return;
    return openValue(this.key, name, row.value as Uint8Array);
  }

  write(name: string, value: string | null) {
    if (value === null) {
      this.db.prepare('DELETE FROM vault WHERE name = ?').run(name);
      return;
    }
    this.db.prepare('INSERT OR REPLACE INTO vault VALUES (?, ?)').run(name, sealValue(this.key, name, value));
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  writeBatch(values: Iterable<[string, string | null]>) {
    this.transaction(() => {
      for (const [name, value] of values) this.write(name, value);
    });
  }

  exportRows(): Snapshot {
    return this.transaction(() => Object.fromEntries(tableNames.map(table => {
      const columns = snapshotTables[table];
      const rows = this.db.prepare(`SELECT ${columns.join(', ')} FROM ${table}`).all();
      return [table, rows.map(row => columns.map(column => row[column]))];
    })) as Snapshot);
  }

  loadSnapshot(snapshot: Snapshot) {
    this.transaction(() => {
      for (const table of tableNames) {
        const columns = snapshotTables[table];
        const verb = table === 'vault' ? 'INSERT OR REPLACE' : 'INSERT';
        const insert = this.db.prepare(`${verb} INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
        for (const row of snapshot[table]) insert.run(...row);
      }
    });
  }

  clearWhatsApp() {
    this.db.exec("DELETE FROM vault WHERE name LIKE 'wa/%'");
  }

  config(): Config {
    return decodeConfig(this.read('config'));
  }

  saveConfig(expected: number, config: Config) {
    return this.transaction(() => {
      if (this.config().revision !== expected) return false;
      this.write('config', JSON.stringify(config));
      return true;
    });
  }

  initializeMode(mode: Mode) {
    this.transaction(() => {
      const previous = this.read('mode');
      if (previous === mode) return;
      const config = this.config();
      const settings = settingsAfterModeChange(config.settings, previous, mode);
      this.write('mode', mode);
      this.write('config', JSON.stringify({ ...config, settings, revision: config.revision + 1 }));
    });
  }

  hasDay(day: string, mode: Mode) {
    return Boolean(this.db.prepare('SELECT 1 FROM deliveries WHERE day = ? AND mode = ?').get(day, mode));
  }

  hasQuestion(mode: Mode, fingerprint: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM deliveries WHERE mode = ? AND fingerprint = ?').get(mode, fingerprint));
  }

  reserve(day: string, mode: Mode, message: Message, fingerprint: string, id?: string) {
    return Boolean(this.db.prepare(`INSERT OR IGNORE INTO deliveries
      (day, mode, status, greeting, question, fingerprint, timestamp, source, concept, message_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(day, mode, mode === 'real' ? 'attempting' : 'simulated', message.greeting, message.question,
        fingerprint, new Date().toISOString(), message.source ?? null, message.concept ?? null, id ?? null).changes);
  }

  finalize(day: string, status: 'submitted' | 'uncertain') {
    this.db.prepare("UPDATE deliveries SET status = ?, updated_at = ? WHERE day = ? AND mode = 'real' AND status = 'attempting'")
      .run(status, new Date().toISOString(), day);
  }

  receipt(id: string, status: Receipt) {
    const states = receiptPredecessors[status];
    const placeholders = states.map(() => '?').join(',');
    const updatedAt = new Date().toISOString();
    const delivery = this.db.prepare(`UPDATE deliveries SET status = ?, updated_at = ?
      WHERE mode = 'real' AND message_id = ? AND status IN (${placeholders})`)
      .run(status, updatedAt, id, ...states);
    if (delivery.changes) return true;
    return Boolean(this.db.prepare(`UPDATE whatsapp_tests SET status = ?, updated_at = ?
      WHERE id = ? AND status IN (${placeholders})`)
      .run(status, updatedAt, id, ...states).changes);
  }

  reserveWhatsAppTest(id: string, message: Message, model: string) {
    return Boolean(this.db.prepare(`INSERT OR IGNORE INTO whatsapp_tests(id, status, timestamp, greeting, question, model)
      VALUES (?, 'attempting', ?, ?, ?, ?)`)
      .run(id, new Date().toISOString(), message.greeting, message.question, model).changes);
  }

  finishWhatsAppTest(id: string, status: 'submitted' | 'uncertain') {
    this.db.prepare("UPDATE whatsapp_tests SET status = ?, updated_at = ? WHERE id = ? AND status = 'attempting'")
      .run(status, new Date().toISOString(), id);
  }

  latestWhatsAppTest(id: string | null = null) {
    return this.db.prepare(`SELECT CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END AS status,
      timestamp, updated_at FROM whatsapp_tests WHERE (? IS NULL OR id = ?)
      ORDER BY timestamp DESC, rowid DESC LIMIT 1`).get(id, id);
  }

  messageContext(mode: Mode) {
    if (mode === 'validation') {
      return this.db.prepare('SELECT question, NULL AS concept FROM whatsapp_tests WHERE question IS NOT NULL ORDER BY timestamp DESC LIMIT 60')
        .all() as Array<{ question: string; concept: null }>;
    }
    return this.db.prepare('SELECT question, concept FROM deliveries WHERE mode = ? ORDER BY day DESC LIMIT 60')
      .all(mode) as Array<{ question: string; concept: string | null }>;
  }

  history() {
    return this.db.prepare(`SELECT day, mode, CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END AS status,
      greeting, question, timestamp, updated_at, source, NULL AS model FROM deliveries
      UNION ALL
      SELECT substr(timestamp, 1, 10), 'validation', CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END,
      coalesce(greeting, 'Mensagem de teste'), coalesce(question, ''), timestamp, updated_at,
      CASE WHEN model IS NOT NULL THEN 'groq' END, model FROM whatsapp_tests
      ORDER BY timestamp DESC LIMIT 60`)
      .all() as unknown as Delivery[];
  }

  delayAttempt(day: string, mode: Mode, revision: number, now: number) {
    return Boolean(this.db.prepare(`
      INSERT INTO schedule_slots(day, mode, revision, next_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(day, mode) DO UPDATE SET revision = excluded.revision, next_at = excluded.next_at
      WHERE missed = 0 AND (revision != excluded.revision OR next_at <= ?)
    `).run(day, mode, revision, now + 5 * 60_000, now).changes);
  }

  missed(day: string, mode: Mode, revision: number) {
    return Boolean(this.db.prepare(`
      INSERT INTO schedule_slots(day, mode, revision, next_at, missed)
      SELECT ?, ?, ?, 0, 1 WHERE NOT EXISTS (SELECT 1 FROM deliveries WHERE day = ? AND mode = ?)
      ON CONFLICT(day, mode) DO UPDATE SET missed = 1 WHERE missed = 0
    `).run(day, mode, revision, day, mode).changes);
  }

  missedHistory(mode: Mode) {
    return this.db.prepare('SELECT day FROM schedule_slots WHERE mode = ? AND missed = 1 ORDER BY day DESC LIMIT 30').all(mode);
  }

  record(level: 'info' | 'warn' | 'error', code: string, detail?: number) {
    this.db.prepare('INSERT INTO events(timestamp, level, code, detail) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), level, code, detail ?? null);
    this.db.exec('DELETE FROM events WHERE id <= (SELECT max(id) - 250 FROM events)');
  }

  events() {
    return this.db.prepare('SELECT id, timestamp, level, code, detail FROM events ORDER BY id DESC LIMIT 80').all();
  }

  alerts() {
    const seen = Number(this.read('alerts/seen') ?? 0);
    return this.db.prepare("SELECT id, timestamp, level, code, detail FROM events WHERE level IN ('warn', 'error') AND id > ? ORDER BY id DESC LIMIT 30").all(seen);
  }

  dismissAlerts(through: number) {
    const current = Number(this.read('alerts/seen') ?? 0);
    if (through > current) this.write('alerts/seen', String(through));
  }
}

export const logger = pino();

export type Persistence = {
  [K in Exclude<keyof Store, 'exportRows' | 'loadSnapshot' | 'notify'>]:
    Store[K] extends (...args: infer Args) => infer Result
      ? (...args: Args) => Result | Promise<Awaited<Result>>
      : Store[K];
} & Pick<Store, 'notify'>;

export function eventLog(store: Persistence, level: 'info' | 'warn' | 'error', code: string, detail?: number) {
  logger[level]({ event: code, detail });
  try {
    const pending = store.record(level, code, detail);
    if (pending) void pending.catch(() => logger.error({ event: 'storage_log_failed' }));
  } catch {
    logger.error({ event: 'storage_log_failed' });
  }
  if (level !== 'info') store.notify?.(code);
}
