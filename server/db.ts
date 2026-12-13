/**
 * Persistence facade.
 *
 * The game services use one small synchronous contract (`all`, `one`, `run`,
 * `tx`, audit and meta helpers). This module selects a SQLite or Postgres
 * repository behind that contract. Postgres is selected with `DATABASE_URL`;
 * `DATABASE_REPLICA_URL` adds a read pool for explicitly replica-safe reads.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.ts';
import { logger } from './logger.ts';
import { configureProfiling, recordQuery } from './profiling.ts';
import {
  applyMigrations,
  loadMigrations,
  migrationStatus,
  rollbackMigration,
  type ApplyResult,
  type MigrationStatus,
} from './migrate.ts';
import { applyPostgresMigrations, postgresMigrationStatus, rollbackPostgresMigration } from './migrate-postgres.ts';
import { PostgresBackend, type DatabaseStats } from './pg.ts';

type Param = string | number | bigint | null | Uint8Array;

configureProfiling(config.slowQueryMs);

export type DatabaseKind = 'sqlite' | 'postgres';

interface Repository {
  kind: DatabaseKind;
  all<T>(sql: string, params: Param[], read?: boolean): T[];
  run(sql: string, params: Param[]): { changes: number; lastInsertRowid: number };
  exec(sql: string): void;
  tx<T>(fn: () => T): T;
  health(): boolean;
  sizeBytes(): number;
  tableCount(): number;
  stats(): DatabaseStats;
  close(): void;
}

/* ------------------------------------------------------------------ SQLite --- */

class SqliteBackend implements Repository {
  readonly kind = 'sqlite' as const;
  readonly path: string;
  private db: DatabaseSync;
  private cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  private depth = 0;

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA busy_timeout = 5000');
  }

  private stmt(sql: string) {
    let statement = this.cache.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.cache.set(sql, statement);
    }
    return statement;
  }

  all<T>(sql: string, params: Param[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  run(sql: string, params: Param[]): { changes: number; lastInsertRowid: number } {
    const result = this.stmt(sql).run(...params);
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw err;
    } finally {
      this.depth--;
    }
  }

  migrate(): ApplyResult {
    return applyMigrations(this.db, { baselineIfPopulated: true });
  }

  migrationStatus(): MigrationStatus {
    return migrationStatus(this.db);
  }

  rollback(): string | null {
    return rollbackMigration(this.db);
  }

  health(): boolean {
    try {
      return (this.stmt('SELECT 1 AS ok').get() as { ok: number } | undefined)?.ok === 1;
    } catch {
      return false;
    }
  }

  sizeBytes(): number {
    let total = 0;
    for (const suffix of ['', '-wal']) {
      try {
        total += statSync(this.path + suffix).size;
      } catch {
        /* file not created yet */
      }
    }
    return total;
  }

  tableCount(): number {
    const row = this.stmt("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get() as
      { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  stats(): DatabaseStats {
    return {
      kind: 'sqlite',
      primary: null,
      replica: null,
      primaryQueries: 0,
      replicaQueries: 0,
      replicaFallbacks: 0,
      transactions: 0,
    };
  }

  close(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}

/* ---------------------------------------------------------------- selection --- */

function makeRepository(): Repository {
  if (!config.databaseUrl) return new SqliteBackend(config.dbPath);
  return new PostgresBackend({
    primaryUrl: config.databaseUrl,
    replicaUrl: config.databaseReplicaUrl,
    poolMax: config.databasePoolMax,
    statementTimeoutMs: config.databaseStatementTimeoutMs,
  });
}

const repository = makeRepository();

if (repository.kind === 'sqlite') {
  const startup = (repository as SqliteBackend).migrate();
  if (startup.adopted.length > 0) {
    logger.info('database.baseline_adopted', { versions: startup.adopted, path: config.dbPath });
  }
  if (startup.applied.length > 0) {
    logger.info('database.migrations_applied', { versions: startup.applied });
  }
} else {
  const postgres = repository as PostgresBackend;
  const startup = applyPostgresMigrations(postgres, { baselineIfPopulated: true });
  if (startup.adopted.length > 0) {
    logger.info('database.postgres_baseline_adopted', { versions: startup.adopted });
  }
  if (startup.applied.length > 0) {
    logger.info('database.migrations_applied', { versions: startup.applied, engine: 'postgres' });
  }
}

const sqlite = repository.kind === 'sqlite' ? (repository as SqliteBackend) : null;
const postgres = repository.kind === 'postgres' ? (repository as PostgresBackend) : null;

/** Number of known SQLite migrations; kept for callers that report a generation. */
export const SCHEMA_VERSION = loadMigrations().length;

export const dbKind: DatabaseKind = repository.kind;

/* --------------------------------------------------------------- repository --- */

/** Times one statement and records it in the bounded profiler. */
function timed<T>(sql: string, statement: () => T): T {
  const startedAt = performance.now();
  try {
    return statement();
  } finally {
    recordQuery(sql, performance.now() - startedAt);
  }
}

export function all<T = Record<string, unknown>>(sql: string, ...params: Param[]): T[] {
  return timed(sql, () => repository.all<T>(sql, params));
}

export function one<T = Record<string, unknown>>(sql: string, ...params: Param[]): T | undefined {
  return all<T>(sql, ...params)[0];
}

export function run(sql: string, ...params: Param[]): { changes: number; lastInsertRowid: number } {
  return timed(sql, () => repository.run(sql, params));
}

/** Replica-safe reads. Outside a transaction these may go to a read replica. */
export function readAll<T = Record<string, unknown>>(sql: string, ...params: Param[]): T[] {
  return timed(sql, () => repository.all<T>(sql, params, true));
}

export function readOne<T = Record<string, unknown>>(sql: string, ...params: Param[]): T | undefined {
  return readAll<T>(sql, ...params)[0];
}

/* ---------------------------------------------------------- commit hooks --- */

/**
 * Work that must happen only if the change around it commits.
 *
 * A notice is the first user: it narrates gameplay and must never be able to
 * undo it. A hook is queued while a transaction is open and runs after the
 * commit, so a rolled-back fight says nothing and a notice that cannot be
 * written costs the player nothing. Each hook is isolated: one failure is a log
 * line, not an error for the caller.
 */
let txDepth = 0;
const commitHooks: Array<() => void> = [];

function runHook(hook: () => void): void {
  try {
    hook();
  } catch (err) {
    logger.warn('after_commit_failed', { message: err instanceof Error ? err.message : String(err) });
  }
}

/** Runs now outside a transaction, or after the current one commits. */
export function afterCommit(hook: () => void): void {
  if (txDepth === 0) {
    runHook(hook);
    return;
  }
  commitHooks.push(hook);
}

/** Runs fn inside a primary transaction; nested calls join the outer transaction. */
export function tx<T>(fn: () => T): T {
  if (txDepth > 0) {
    txDepth += 1;
    try {
      return fn();
    } finally {
      txDepth -= 1;
    }
  }
  txDepth = 1;
  let outcome: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    outcome = { ok: true, value: repository.tx(fn) };
  } catch (error) {
    outcome = { ok: false, error };
  }
  txDepth = 0;
  if (!outcome.ok) {
    // Nothing that did not happen is announced, and a stale hook cannot outlive
    // the transaction that queued it.
    commitHooks.length = 0;
    throw outcome.error;
  }
  for (const hook of commitHooks.splice(0)) runHook(hook);
  return outcome.value;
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

/* --------------------------------------------------------------- operations --- */

function redactedPostgresUrl(value: string): string {
  try {
    const url = new URL(value);
    url.password = '';
    url.username = '';
    url.search = '';
    return url.toString();
  } catch {
    return 'postgres://[invalid]';
  }
}

export function dbPath(): string {
  return sqlite ? sqlite.path : redactedPostgresUrl(config.databaseUrl!);
}

export function dbSizeBytes(): number {
  return repository.sizeBytes();
}

export function dbHealth(): boolean {
  return repository.health();
}

export function tableCount(): number {
  return repository.tableCount();
}

export function dbStats(): DatabaseStats {
  return repository.stats();
}

export function schemaStatus(): MigrationStatus {
  return sqlite ? sqlite.migrationStatus() : postgresMigrationStatus(postgres!);
}

export function rollbackSchema(): string | null {
  return sqlite ? sqlite.rollback() : rollbackPostgresMigration(postgres!);
}

export function closeDb(): void {
  repository.close();
}
