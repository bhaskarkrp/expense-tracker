/// <reference types="node" />
// Minimal stand-in for expo-sqlite's async API on top of Node's built-in SQLite,
// so the real migrations and queries run in tests.
import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

type Bind = (string | number | null)[];
const flat = (params: unknown[]): Bind =>
  (params.length === 1 && Array.isArray(params[0]) ? params[0] : params) as Bind;

export function createTestDb(path = ':memory:'): SQLiteDatabase & { close(): void } {
  const db = new DatabaseSync(path);
  const plain = <T>(row: unknown) => (row == null ? null : ({ ...(row as object) } as T));
  const api = {
    async execAsync(sql: string) { db.exec(sql); },
    async runAsync(sql: string, ...params: unknown[]) {
      const r = db.prepare(sql).run(...flat(params));
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async getFirstAsync<T>(sql: string, ...params: unknown[]) {
      return plain<T>(db.prepare(sql).get(...flat(params)));
    },
    async getAllAsync<T>(sql: string, ...params: unknown[]) {
      return db.prepare(sql).all(...flat(params)).map((r) => plain<T>(r)!);
    },
    async withTransactionAsync(task: () => Promise<void>) {
      db.exec('BEGIN');
      try { await task(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  return Object.assign(api, { close: () => db.close() }) as unknown as SQLiteDatabase & { close(): void };
}
