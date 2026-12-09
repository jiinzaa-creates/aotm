/**
 * Postgres repository.
 *
 * `pg` is asynchronous; the existing game services are not. This module keeps
 * the repository contract synchronous by running the pools in a worker and
 * blocking on a SharedArrayBuffer until the worker answers. It is a compatibility
 * boundary for the current single-process server, not a claim that blocking
 * database I/O is the long-term ideal.
 */
import { Worker } from 'node:worker_threads';
import { MessageChannel, receiveMessageOnPort, type MessagePort } from 'node:worker_threads';
import { translateSql } from './sql.ts';

type Param = string | number | bigint | null | Uint8Array;

interface WorkerResponse {
  id?: number;
  type?: string;
  ok?: boolean;
  result?: unknown;
  error?: { message: string; code: string | null; detail: string | null; constraint: string | null };
}

const CONSTRAINT_MESSAGES: Record<string, string> = {
  '23505': 'UNIQUE constraint failed',
  '23514': 'CHECK constraint failed',
  '23503': 'FOREIGN KEY constraint failed',
  '23502': 'NOT NULL constraint failed',
  '22P02': 'invalid input syntax',
};

function normaliseError(error: NonNullable<WorkerResponse['error']>): Error & { code?: string } {
  const prefix = error.code ? CONSTRAINT_MESSAGES[error.code] : undefined;
  const text = prefix
    ? `${prefix}: ${error.constraint ?? error.detail ?? error.message}`
    : error.message || 'Postgres query failed.';
  const out = new Error(text) as Error & { code?: string };
  out.name = 'PostgresError';
  if (error.code) out.code = error.code;
  return out;
}

export interface PostgresOptions {
  primaryUrl: string;
  replicaUrl: string | null;
  poolMax: number;
  statementTimeoutMs: number;
}

export interface PoolStats {
  max: number | null;
  total: number;
  idle: number;
  waiting: number;
}

export interface DatabaseStats {
  kind: 'postgres' | 'sqlite';
  primary: PoolStats | null;
  replica: PoolStats | null;
  primaryQueries: number;
  replicaQueries: number;
  replicaFallbacks: number;
  transactions: number;
}

export class PostgresBackend {
  readonly kind = 'postgres' as const;
  private worker: Worker;
  private channel: MessagePort;
  private signal: Int32Array;
  private nextId = 1;
  private depth = 0;
  private closed = false;
  private readonly statementTimeoutMs: number;

  constructor(options: PostgresOptions) {
    this.statementTimeoutMs = options.statementTimeoutMs;
    const { port1, port2 } = new MessageChannel();
    this.channel = port1;
    this.channel.start();
    const buffer = new SharedArrayBuffer(4);
    this.signal = new Int32Array(buffer);
    this.worker = new Worker(new URL('./pg-worker.mjs', import.meta.url));
    this.worker.unref();
    this.worker.postMessage(
      {
        port: port2,
        signal: buffer,
        primaryUrl: options.primaryUrl,
        replicaUrl: options.replicaUrl,
        poolMax: options.poolMax,
        statementTimeoutMs: options.statementTimeoutMs,
      },
      [port2],
    );
    this.waitForInit(options.statementTimeoutMs + 10_000);
  }

  private waitForInit(timeoutMs: number): void {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const message = this.receive(deadline);
      if (message.type === 'ready') return;
      if (message.type === 'init_error') {
        throw normaliseError(
          message.error ?? { message: 'Postgres failed to start.', code: null, detail: null, constraint: null },
        );
      }
    }
  }

  private receive(deadline: number): WorkerResponse {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        this.worker.terminate();
        this.closed = true;
        throw new Error('Postgres bridge timed out.');
      }
      Atomics.store(this.signal, 0, 0);
      const message = receiveMessageOnPort(this.channel)?.message as WorkerResponse | undefined;
      if (message) return message;
      Atomics.wait(this.signal, 0, 0, Math.min(remaining, 1000));
      const next = receiveMessageOnPort(this.channel)?.message as WorkerResponse | undefined;
      if (next) return next;
    }
  }

  private request<T>(op: string, payload: Record<string, unknown> = {}, timeoutMs = 30_000): T {
    if (this.closed) throw new Error('Postgres repository is closed.');
    const id = this.nextId++;
    Atomics.store(this.signal, 0, 0);
    this.channel.postMessage({ id, op, ...payload });
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        this.worker.terminate();
        this.closed = true;
        throw new Error(`Postgres ${op} timed out.`);
      }
      Atomics.wait(this.signal, 0, 0, Math.min(remaining, 1000));
      for (;;) {
        const message = receiveMessageOnPort(this.channel)?.message as WorkerResponse | undefined;
        if (!message) break;
        // Unsolicited pool errors are diagnostics, not responses. Ignore them
        // and keep waiting for the id that belongs to this request.
        if (message.id !== id) continue;
        if (!message.ok) throw normaliseError(message.error!);
        return message.result as T;
      }
    }
  }

  all<T = Record<string, unknown>>(sql: string, params: Param[], read = false): T[] {
    return this.query<T>(sql, params, read);
  }

  query<T = Record<string, unknown>>(sql: string, params: Param[], read = false): T[] {
    const translated = translateSql(sql);
    if (translated.params !== params.length) {
      throw new Error(`SQL placeholder count mismatch: ${translated.params} placeholders for ${params.length} values.`);
    }
    return this.request<{ rows: T[] }>('query', { sql: translated.text, params, read }, this.queryTimeout()).rows;
  }

  run(sql: string, params: Param[]): { changes: number; lastInsertRowid: number } {
    const translated = translateSql(sql);
    if (translated.params !== params.length) {
      throw new Error(`SQL placeholder count mismatch: ${translated.params} placeholders for ${params.length} values.`);
    }
    const result = this.request<{ rowCount: number }>('query', { sql: translated.text, params }, this.queryTimeout());
    return { changes: result.rowCount, lastInsertRowid: 0 };
  }

  exec(sql: string): void {
    this.request('exec', { sql }, this.queryTimeout());
  }

  private queryTimeout(): number {
    return Math.max(30_000, this.statementTimeoutMs + 5_000);
  }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.request('begin', {}, 15_000);
    this.depth++;
    try {
      const out = fn();
      this.request('commit', {}, 25_000);
      return out;
    } catch (err) {
      try {
        this.request('rollback', {}, 25_000);
      } catch {
        /* the original error is more useful */
      }
      throw err;
    } finally {
      this.depth--;
    }
  }

  health(): boolean {
    try {
      return Boolean(this.request<{ ok: boolean }>('health', {}, 5000).ok);
    } catch {
      return false;
    }
  }

  sizeBytes(): number {
    try {
      return Number(this.request<{ bytes: number }>('size', {}, 5000).bytes);
    } catch {
      return 0;
    }
  }

  tableCount(): number {
    return Number(this.request<{ n: number }>('tableCount', {}, 5000).n);
  }

  stats(): DatabaseStats {
    return this.request<DatabaseStats>('stats', {}, 5000);
  }

  close(): void {
    if (this.closed) return;
    try {
      this.request('close', {}, 10_000);
    } catch {
      /* closing anyway */
    }
    this.closed = true;
    this.worker.terminate();
  }
}
