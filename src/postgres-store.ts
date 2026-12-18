import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkServerIdentity } from 'node:tls';
import { fileURLToPath } from 'node:url';
import pg, { type PoolClient, type QueryResultRow } from 'pg';
import {
  Store, decodeConfig, logger, openValue, receiptPredecessors, sealValue, settingsAfterModeChange,
  type Config, type Delivery, type Message, type Mode, type Persistence, type Receipt,
} from './store.js';
import { PersistenceUnavailable } from './database-error.js';
import { snapshotDigest, snapshotTables, tableNames, type Snapshot } from './snapshot.js';

const schema = 'bomdiaia_private';
const migrations = fileURLToPath(new URL('../../migrations/', import.meta.url));
const lockId = 1056109437;

function poolConfiguration(env: NodeJS.ProcessEnv): pg.PoolConfig {
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || !url.username ||
        !url.password || !url.pathname.slice(1) || url.hash ||
        [...url.searchParams].some(([key, value]) => key !== 'sslmode' || !['verify-full', 'require'].includes(value))) {
      throw new Error();
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const ca = env.DATABASE_SSL_CA?.trim().replace(/\\n/g, '\n');
    return {
      host, port: url.port ? Number(url.port) : 5432, user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)),
      ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}), checkServerIdentity: (_, cert) => checkServerIdentity(host, cert) },
      max: 4, connectionTimeoutMillis: 5000, idleTimeoutMillis: 15_000, statement_timeout: 8000,
      lock_timeout: 5000, query_timeout: 10_000, application_name: 'bomdiaia',
    };
  } catch {
    throw new Error('DATABASE_URL inválida. Use a URL PostgreSQL do painel do Supabase com TLS verificado.');
  }
}

export class PostgresStore implements Persistence {
  private constructor(private readonly pool: pg.Pool, private readonly key: Buffer, readonly notify?: (code: string) => void) {}

  static async connect(env: NodeJS.ProcessEnv, key: Buffer, notify?: (code: string) => void) {
    const pool = new pg.Pool(poolConfiguration(env));
    pool.on('error', () => logger.warn({ event: 'postgres_connection_interrupted' }));
    const store = new PostgresStore(pool, key, notify);
    try {
      await store.migrate();
      return store;
    } catch (error) {
      await pool.end();
      throw error;
    }
  }

  async close() { await this.pool.end(); }

  private async query<R extends QueryResultRow = QueryResultRow>(sql: string, args: unknown[] = [], client?: PoolClient) {
    try {
      return await (client ?? this.pool).query<R>(sql, args);
    } catch {
      throw new PersistenceUnavailable();
    }
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>, begin = 'BEGIN') {
    const client = await this.pool.connect().catch(() => { throw new PersistenceUnavailable(); });
    let discard = false;
    try {
      await this.query(begin, [], client);
      const result = await operation(client);
      await this.query('COMMIT', [], client);
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  private async locked<T>(operation: (client: PoolClient) => Promise<T>) {
    return this.transaction(async client => {
      await this.query('SELECT pg_advisory_xact_lock($1)', [lockId], client);
      return operation(client);
    });
  }

  private async migrate() {
    const files = readdirSync(migrations).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
    await this.locked(async client => {
      await this.query(`CREATE SCHEMA IF NOT EXISTS ${schema};
        CREATE TABLE IF NOT EXISTS ${schema}.schema_migrations (version integer PRIMARY KEY)`, [], client);
      const result = await this.query<{ version: number }>(`SELECT version FROM ${schema}.schema_migrations`, [], client);
      const applied = new Set(result.rows.map(row => row.version));
      const known = new Set(files.map(name => Number(name.slice(0, 3))));
      if ([...applied].some(version => !known.has(version))) throw new Error('O banco PostgreSQL foi migrado por uma versão mais recente.');
      for (const file of files) {
        const version = Number(file.slice(0, 3));
        if (applied.has(version)) continue;
        await this.query(readFileSync(join(migrations, file), 'utf8'), [], client);
        await this.query(`INSERT INTO ${schema}.schema_migrations(version) VALUES ($1)`, [version], client);
      }
      if (await this.readFrom('key-check', client) === undefined) await this.writeTo('key-check', 'BomDiaIA', client);
    });
  }

  async healthy() {
    return (await this.query(`SELECT 1 FROM ${schema}.vault WHERE name = $1`, ['key-check'])).rows.length !== 0;
  }

  async databaseBytes() {
    const result = await this.query<{ bytes: string }>(
      'SELECT SUM(pg_total_relation_size(oid)) AS bytes FROM pg_class WHERE relnamespace = $1::regnamespace AND relkind = $2',
      [schema, 'r'],
    );
    return Number(result.rows[0]?.bytes ?? 0);
  }

  private async readFrom(name: string, client?: PoolClient) {
    const { rows } = await this.query<{ value: Buffer }>(`SELECT value FROM ${schema}.vault WHERE name = $1`, [name], client);
    if (!rows[0]) return;
    try {
      return openValue(this.key, name, rows[0].value);
    } catch {
      throw new Error('Não foi possível abrir o cofre com DATA_KEY.');
    }
  }

  read(name: string) { return this.readFrom(name); }

  private async writeTo(name: string, value: string | null, client?: PoolClient) {
    if (value === null) {
      await this.query(`DELETE FROM ${schema}.vault WHERE name = $1`, [name], client);
    } else {
      await this.query(`INSERT INTO ${schema}.vault (name, value) VALUES ($1, $2)
        ON CONFLICT(name) DO UPDATE SET value = EXCLUDED.value`, [name, sealValue(this.key, name, value)], client);
    }
  }

  write(name: string, value: string | null) { return this.writeTo(name, value); }

  async writeBatch(values: Iterable<[string, string | null]>) {
    await this.transaction(async client => {
      for (const [name, value] of values) await this.writeTo(name, value, client);
    });
  }

  async clearWhatsApp() {
    await this.query(`DELETE FROM ${schema}.vault WHERE name LIKE $1`, ['wa/%']);
  }

  async config() { return decodeConfig(await this.read('config')); }

  async saveConfig(expected: number, config: Config) {
    return this.locked(async client => {
      if (decodeConfig(await this.readFrom('config', client)).revision !== expected) return false;
      await this.writeTo('config', JSON.stringify(config), client);
      return true;
    });
  }

  async initializeMode(mode: Mode) {
    await this.locked(async client => {
      const previous = await this.readFrom('mode', client);
      if (previous === mode) return;
      const config = decodeConfig(await this.readFrom('config', client));
      const settings = settingsAfterModeChange(config.settings, previous, mode);
      await this.writeTo('mode', mode, client);
      await this.writeTo('config', JSON.stringify({ ...config, settings, revision: config.revision + 1 }), client);
    });
  }

  async hasDay(day: string, mode: Mode) {
    return (await this.query(`SELECT 1 FROM ${schema}.deliveries WHERE day=$1 AND mode=$2`, [day, mode])).rows.length > 0;
  }

  async hasQuestion(mode: Mode, fingerprint: string) {
    return (await this.query(`SELECT 1 FROM ${schema}.deliveries WHERE mode=$1 AND fingerprint=$2`, [mode, fingerprint])).rows.length > 0;
  }

  async reserve(day: string, mode: Mode, message: Message, fingerprint: string, id?: string) {
    const result = await this.query(`INSERT INTO ${schema}.deliveries
      (day,mode,status,greeting,question,fingerprint,timestamp,source,concept,message_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
    [day, mode, mode === 'real' ? 'attempting' : 'simulated', message.greeting, message.question,
      fingerprint, new Date().toISOString(), message.source ?? null, message.concept ?? null, id ?? null]);
    return Boolean(result.rowCount);
  }

  async finalize(day: string, status: 'submitted' | 'uncertain') {
    await this.query(`UPDATE ${schema}.deliveries SET status=$1, updated_at=$2
      WHERE day=$3 AND mode='real' AND status='attempting'`, [status, new Date().toISOString(), day]);
  }

  async receipt(id: string, status: Receipt) {
    const params = [status, new Date().toISOString(), id, receiptPredecessors[status]];
    const result = await this.query(`UPDATE ${schema}.deliveries SET status=$1, updated_at=$2
      WHERE mode='real' AND message_id=$3 AND status=ANY($4::text[])`, params);
    if (result.rowCount) return true;
    return Boolean((await this.query(`UPDATE ${schema}.whatsapp_tests SET status=$1, updated_at=$2
      WHERE id=$3 AND status=ANY($4::text[])`, params)).rowCount);
  }

  async reserveWhatsAppTest(id: string, message: Message, model: string) {
    return Boolean((await this.query(`INSERT INTO ${schema}.whatsapp_tests(id,status,timestamp,greeting,question,model)
      VALUES ($1,'attempting',$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [id, new Date().toISOString(), message.greeting, message.question, model])).rowCount);
  }

  async finishWhatsAppTest(id: string, status: 'submitted' | 'uncertain') {
    await this.query(`UPDATE ${schema}.whatsapp_tests SET status=$1,updated_at=$2 WHERE id=$3 AND status='attempting'`,
      [status, new Date().toISOString(), id]);
  }

  async latestWhatsAppTest(id: string | null = null) {
    return (await this.query(`SELECT CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END AS status,
      timestamp,updated_at FROM ${schema}.whatsapp_tests WHERE ($1::text IS NULL OR id=$1) ORDER BY timestamp DESC,id DESC LIMIT 1`, [id])).rows[0];
  }

  async messageContext(mode: Mode) {
    const { rows } = mode === 'validation'
      ? await this.query<{ question: string; concept: null }>(`SELECT question,NULL AS concept FROM ${schema}.whatsapp_tests
        WHERE question IS NOT NULL ORDER BY timestamp DESC LIMIT 60`)
      : await this.query<{ question: string; concept: string | null }>(`SELECT question,concept FROM ${schema}.deliveries WHERE mode=$1 ORDER BY day DESC LIMIT 60`, [mode]);
    return rows;
  }

  async history() {
    return (await this.query<Delivery>(`SELECT day,mode,CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END AS status,
        greeting,question,timestamp,updated_at,source,NULL AS model FROM ${schema}.deliveries
      UNION ALL
      SELECT substr(timestamp,1,10),'validation',CASE status WHEN 'attempting' THEN 'uncertain' ELSE status END,
        coalesce(greeting,'Mensagem de teste'),coalesce(question,''),timestamp,updated_at,
        CASE WHEN model IS NOT NULL THEN 'groq' END,model FROM ${schema}.whatsapp_tests
      ORDER BY timestamp DESC LIMIT 60`)).rows;
  }

  async delayAttempt(day: string, mode: Mode, revision: number, now: number) {
    return Boolean((await this.query(`INSERT INTO ${schema}.schedule_slots AS slots(day,mode,revision,next_at)
      VALUES ($1,$2,$3,$4) ON CONFLICT(day,mode) DO UPDATE SET revision=EXCLUDED.revision,next_at=EXCLUDED.next_at
      WHERE slots.missed=0 AND (slots.revision!=EXCLUDED.revision OR slots.next_at<=$5)`,
    [day, mode, revision, now + 300_000, now])).rowCount);
  }

  async missed(day: string, mode: Mode, revision: number) {
    return Boolean((await this.query(`INSERT INTO ${schema}.schedule_slots AS slots(day,mode,revision,next_at,missed)
      SELECT $1::text,$2::text,$3::integer,0,1 WHERE NOT EXISTS (SELECT 1 FROM ${schema}.deliveries WHERE day=$1 AND mode=$2)
      ON CONFLICT(day,mode) DO UPDATE SET missed=1 WHERE slots.missed=0`, [day, mode, revision])).rowCount);
  }

  async missedHistory(mode: Mode) {
    return (await this.query(`SELECT day FROM ${schema}.schedule_slots WHERE mode=$1 AND missed=1 ORDER BY day DESC LIMIT 30`,
      [mode])).rows;
  }

  async record(level: 'info' | 'warn' | 'error', code: string, detail?: number) {
    await this.query(`INSERT INTO ${schema}.events(timestamp,level,code,detail) VALUES ($1,$2,$3,$4)`,
      [new Date().toISOString(), level, code, detail ?? null]);
    await this.query(`DELETE FROM ${schema}.events WHERE id <= (SELECT max(id) - 250 FROM ${schema}.events)`);
  }

  async events() {
    return (await this.query(`SELECT id,timestamp,level,code,detail FROM ${schema}.events ORDER BY id DESC LIMIT 80`)).rows;
  }

  async alerts() {
    const seen = Number(await this.read('alerts/seen') ?? 0);
    return (await this.query(`SELECT id,timestamp,level,code,detail FROM ${schema}.events
      WHERE level IN ('warn','error') AND id>$1 ORDER BY id DESC LIMIT 30`, [seen])).rows;
  }

  async dismissAlerts(through: number) {
    await this.locked(async client => {
      if (through > Number(await this.readFrom('alerts/seen', client) ?? 0))
        await this.writeTo('alerts/seen', String(through), client);
    });
  }

  private async exportRows(client: PoolClient): Promise<Snapshot> {
    const snapshot = {} as Snapshot;
    for (const table of tableNames) {
      const columns = snapshotTables[table];
      const { rows } = await this.query(`SELECT ${columns.join(', ')} FROM ${schema}.${table}`, [], client);
      snapshot[table] = rows.map(row => columns.map(column => column === 'next_at' ? Number(row[column]) : row[column]));
    }
    // Preserve the order implicit in SQLite rowids for older manual sends.
    snapshot.whatsapp_tests.sort((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0])));
    return snapshot;
  }

  async snapshot(path: string) {
    const data = await this.transaction(client => this.exportRows(client), 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const sqlite = new Store(path, this.key);
    try { sqlite.loadSnapshot(data); } finally { sqlite.close(); }
  }

  async importSnapshot(data: Snapshot) {
    const expected = snapshotDigest(data);
    return this.locked(async client => {
      await this.query(`LOCK TABLE ${tableNames.map(table => `${schema}.${table}`).join(', ')} IN SHARE ROW EXCLUSIVE MODE`, [], client);
      const initial = await this.exportRows(client);
      if (snapshotDigest(initial) === expected) return 'unchanged' as const;
      if (initial.vault.some(row => row[0] !== 'key-check') || tableNames.some(table => table !== 'vault' && initial[table].length))
        throw new Error('O destino contém dados diferentes. A migração não sobrescreve um banco em uso.');
      for (const table of tableNames) {
        const columns = snapshotTables[table];
        for (let offset = 0; offset < data[table].length; offset += 200) {
          const batch = data[table].slice(offset, offset + 200);
          const placeholders = batch.map((_, index) =>
            '(' + columns.map((_, col) => '$' + (index * columns.length + col + 1)).join(', ') + ')').join(', ');
          await this.query(`INSERT INTO ${schema}.${table}(${columns.join(', ')}) VALUES ${placeholders}
            ${table === 'vault' ? 'ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value' : ''}`,
          batch.flat().map(value => value instanceof Uint8Array ? Buffer.from(value) : value), client);
        }
      }
      if (snapshotDigest(await this.exportRows(client)) !== expected) throw new Error('A verificação de integridade falhou.');
      await this.query(`SELECT setval(pg_get_serial_sequence($1,'id'),
        coalesce((SELECT max(id) FROM ${schema}.events),1),exists(SELECT 1 FROM ${schema}.events))`, [schema + '.events'], client);
      return 'imported' as const;
    });
  }
}
