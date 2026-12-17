import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import pino from 'pino';
import { defaults, type Settings } from './settings.js';

export type Mode = 'real' | 'simulation';
export type DeliveryStatus = 'attempting' | 'sent' | 'simulated' | 'uncertain';
export interface Message { greeting: string; question: string }
export interface Delivery extends Message {
  day: string; mode: Mode; status: DeliveryStatus; timestamp: string;
}

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly key: Buffer) {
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
    `);
    try {
      if (this.read('key-check') === undefined) this.write('key-check', 'BomDiaIA');
    } catch {
      this.db.close();
      throw new Error('Não foi possível abrir o cofre com DATA_KEY.');
    }
  }

  close() { this.db.close(); }

  read(name: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM vault WHERE name = ?').get(name);
    if (!row) return;
    const value = Buffer.from(row.value as Uint8Array);
    const decipher = createDecipheriv('aes-256-gcm', this.key, value.subarray(0, 12));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(value.subarray(12, 28));
    return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
  }

  write(name: string, value: string | null) {
    if (value === null) {
      this.db.prepare('DELETE FROM vault WHERE name = ?').run(name);
      return;
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(name));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    this.db.prepare('INSERT OR REPLACE INTO vault VALUES (?, ?)').run(name, Buffer.concat([iv, cipher.getAuthTag(), ciphertext]));
  }

  writeBatch(values: Iterable<[string, string | null]>) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [name, value] of values) this.write(name, value);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  clearWhatsApp() {
    this.db.exec("DELETE FROM vault WHERE name LIKE 'wa/%'");
  }

  config(): { settings: Settings; revision: number; groqKey?: string } {
    const raw = this.read('config');
    return raw ? JSON.parse(raw) : { settings: defaults, revision: 0 };
  }

  initializeMode(mode: Mode) {
    const previous = this.read('mode');
    if (previous === mode) return;
    const config = this.config();
    const settings = { ...config.settings, active: false, consent: false };
    this.writeBatch([
      ['mode', mode],
      ['config', JSON.stringify({ ...config, settings, revision: config.revision + 1 })],
    ]);
  }

  hasDay(day: string, mode: Mode) {
    return Boolean(this.db.prepare('SELECT 1 FROM deliveries WHERE day = ? AND mode = ?').get(day, mode));
  }

  hasQuestion(mode: Mode, fingerprint: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM deliveries WHERE mode = ? AND fingerprint = ?').get(mode, fingerprint));
  }

  reserve(day: string, mode: Mode, message: Message, fingerprint: string) {
    return Boolean(this.db.prepare('INSERT OR IGNORE INTO deliveries VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(day, mode, mode === 'real' ? 'attempting' : 'simulated', message.greeting, message.question,
        fingerprint, new Date().toISOString()).changes);
  }

  finalize(day: string, status: 'sent' | 'uncertain') {
    this.db.prepare("UPDATE deliveries SET status = ? WHERE day = ? AND mode = 'real'").run(status, day);
  }

  recent(mode: Mode, limit = 20) {
    return this.db.prepare('SELECT question FROM deliveries WHERE mode = ? ORDER BY day DESC LIMIT ?').all(mode, limit)
      .map(row => String(row.question));
  }

  history() {
    return this.db.prepare("SELECT day, mode, CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END AS status, greeting, question, timestamp FROM deliveries ORDER BY timestamp DESC LIMIT 60").all() as unknown as Delivery[];
  }

  record(level: 'info' | 'warn' | 'error', code: string, detail?: number) {
    this.db.prepare('INSERT INTO events(timestamp, level, code, detail) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), level, code, detail ?? null);
    this.db.exec('DELETE FROM events WHERE id <= (SELECT max(id) - 250 FROM events)');
  }

  events() {
    return this.db.prepare('SELECT timestamp, level, code, detail FROM events ORDER BY id DESC LIMIT 80').all();
  }
}

export const logger = pino();

export function eventLog(store: Store, level: 'info' | 'warn' | 'error', code: string, detail?: number) {
  logger[level]({ event: code, detail });
  try {
    store.record(level, code, detail);
  } catch {
    logger.error({ event: 'storage_log_failed' });
  }
}
