/**
 * SQLite persistence layer: connection, migrations, prepared-statement cache,
 * transactions and health probes. Schema lives in `migrations/*.sql`; nothing
 * here creates tables by hand any more.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.ts';
import { logger } from './logger.ts';
import { applyMigrations, loadMigrations } from './migrate.ts';

const DB_PATH = config.dbPath;
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA busy_timeout = 5000');

const startup = applyMigrations(db, { baselineIfPopulated: true });
if (startup.adopted.length > 0) {
  logger.info('database.baseline_adopted', { versions: startup.adopted, path: DB_PATH });
}
if (startup.applied.length > 0) {
  logger.info('database.migrations_applied', { versions: startup.applied });
}

/** Number of known migrations; kept for callers that report a schema version. */
export const SCHEMA_VERSION = loadMigrations().length;

const statementCache = new Map<string, ReturnType<typeof db.prepare>>();

function stmt(sql: string) {
  let s = statementCache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    statementCache.set(sql, s);
  }
  return s;
}

type Param = string | number | bigint | null | Uint8Array;

export function all<T = Record<string, unknown>>(sql: string, ...params: Param[]): T[] {
  return stmt(sql).all(...params) as T[];
}

export function one<T = Record<string, unknown>>(sql: string, ...params: Param[]): T | undefined {
  return stmt(sql).get(...params) as T | undefined;
}

export function run(sql: string, ...params: Param[]): { changes: number; lastInsertRowid: number } {
  const r = stmt(sql).run(...params);
  return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}

let depth = 0;

/** Runs fn inside BEGIN IMMEDIATE; nested calls join the outer transaction. */
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw err;
  } finally {
    depth--;
  }
}

export function audit(actorCharId: string | null, event: string, detail: unknown): void {
  run(
    'INSERT INTO audit_log (at, actor_char_id, event, detail_json) VALUES (?, ?, ?, ?)',
    Date.now(),
    actorCharId,
    event,
    JSON.stringify(detail),
  );
}

export function metaGet(key: string): string | null {
  const row = one<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row?.value ?? null;
}

export function metaSet(key: string, value: string): void {
  run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function dbPath(): string {
  return DB_PATH;
}

/**
 * On-disk size of the database, for the metrics endpoint. In WAL mode most recent
 * writes live in the `-wal` file, so the main file alone understates the data.
 */
export function dbSizeBytes(): number {
  let total = 0;
  for (const suffix of ['', '-wal']) {
    try {
      total += statSync(DB_PATH + suffix).size;
    } catch {
      /* file not created yet */
    }
  }
  return total;
}

export function dbHealth(): boolean {
  try {
    const r = one<{ ok: number }>('SELECT 1 AS ok');
    return r?.ok === 1;
  } catch {
    return false;
  }
}

export function closeDb(): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
  } catch {
    /* ignore */
  }
}
