import { createHash } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';

export const snapshotTables = {
  vault: ['name', 'value'],
  deliveries: ['day', 'mode', 'status', 'greeting', 'question', 'fingerprint', 'timestamp', 'source', 'concept', 'message_id', 'updated_at'],
  events: ['id', 'timestamp', 'level', 'code', 'detail'],
  schedule_slots: ['day', 'mode', 'revision', 'next_at', 'missed'],
  whatsapp_tests: ['id', 'status', 'timestamp', 'updated_at', 'greeting', 'question', 'model'],
} as const;

export type SnapshotTable = keyof typeof snapshotTables;
export type Snapshot = Record<SnapshotTable, SQLInputValue[][]>;
export const tableNames = Object.keys(snapshotTables) as SnapshotTable[];

export function snapshotDigest(snapshot: Snapshot) {
  const normalized = tableNames.map(table => snapshot[table].map(row =>
    JSON.stringify(row.map(value => value instanceof Uint8Array
      ? Buffer.from(value).toString('base64') : value))).sort());
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
