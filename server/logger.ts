/**
 * Structured JSON logging plus cheap in-process metrics.
 *
 * Every line is one JSON object on stdout (debug/info) or stderr (warn/error),
 * so a log collector or `jq` can read it directly. Sensitive fields are
 * redacted by key before serialisation: passwords, tokens and cookies must
 * never reach a log file, even by accident.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function initialLevel(): LogLevel {
  const value = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (value && (LOG_LEVELS as readonly string[]).includes(value)) return value as LogLevel;
  return process.env.NODE_ENV === 'production' ? 'info' : 'debug';
}

let threshold: LogLevel = initialLevel();

export function setLogLevel(level: LogLevel): void {
  threshold = level;
}

export function shouldLog(level: LogLevel): boolean {
  return ORDER[level] >= ORDER[threshold];
}

/* --------------------------------------------------------------- redaction --- */

const SENSITIVE = /(pass(word)?|pass_hash|secret|token|authorization|cookie|session|hash|api[-_]?key|private[-_]?key)/i;

function redactValue(value: unknown, depth: number): unknown {
  if (depth > 6) return '[depth-limit]';
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, depth + 1));
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack?.split('\n').slice(0, 6).join('\n') };
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE.test(key) ? '[redacted]' : redactValue(entry, depth + 1);
  }
  return out;
}

/** Deep-copies a log payload, replacing values under sensitive keys. */
export function redact<T>(value: T): unknown {
  return redactValue(value, 0);
}

/* ------------------------------------------------------------------- logs --- */

export type LogFields = Record<string, unknown>;

export interface LogRecord extends LogFields {
  level: LogLevel;
  time: string;
  event: string;
}

function write(level: LogLevel, event: string, fields: LogFields): void {
  if (!shouldLog(level)) return;
  const record: LogRecord = {
    ...(redact(fields) as LogFields),
    level,
    time: new Date().toISOString(),
    event,
  };
  const line = `${JSON.stringify(record)}\n`;
  if (ORDER[level] >= ORDER.warn) process.stderr.write(line);
  else process.stdout.write(line);
}

export function log(level: LogLevel, event: string, fields: LogFields = {}): void {
  write(level, event, fields);
}

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(bindings: LogFields): Logger;
}

function makeLogger(bindings: LogFields): Logger {
  const withBindings = (fields: LogFields): LogFields => ({ ...bindings, ...fields });
  return {
    debug: (event, fields = {}) => write('debug', event, withBindings(fields)),
    info: (event, fields = {}) => write('info', event, withBindings(fields)),
    warn: (event, fields = {}) => write('warn', event, withBindings(fields)),
    error: (event, fields = {}) => write('error', event, withBindings(fields)),
    child: (extra) => makeLogger({ ...bindings, ...extra }),
  };
}

export const logger: Logger = makeLogger({ service: 'aotm' });

/** Logs an unexpected error with a bounded stack (never a full client payload). */
export function logError(event: string, err: unknown, fields: LogFields = {}): void {
  const error = err instanceof Error ? err : new Error(String(err));
  logger.error(event, {
    ...fields,
    message: error.message,
    stack: error.stack?.split('\n').slice(0, 8).join(' | '),
  });
  metrics.errors++;
  metrics.lastErrorAt = Date.now();
}

/* ---------------------------------------------------------------- metrics --- */

export interface MetricsSnapshot {
  startedAt: number;
  uptimeMs: number;
  requests: number;
  responses: Record<string, number>;
  errors: number;
  lastErrorAt: number | null;
  wsOpened: number;
  wsClosed: number;
}

export const metrics = {
  startedAt: Date.now(),
  requests: 0,
  responses: {} as Record<string, number>,
  errors: 0,
  lastErrorAt: null as number | null,
  wsOpened: 0,
  wsClosed: 0,
};

export function recordRequest(status: number): void {
  metrics.requests++;
  const key = String(status);
  metrics.responses[key] = (metrics.responses[key] ?? 0) + 1;
}

export function recordSocket(direction: 'open' | 'close'): void {
  if (direction === 'open') metrics.wsOpened++;
  else metrics.wsClosed++;
}

export function metricsSnapshot(): MetricsSnapshot {
  return {
    startedAt: metrics.startedAt,
    uptimeMs: Date.now() - metrics.startedAt,
    requests: metrics.requests,
    responses: { ...metrics.responses },
    errors: metrics.errors,
    lastErrorAt: metrics.lastErrorAt,
    wsOpened: metrics.wsOpened,
    wsClosed: metrics.wsClosed,
  };
}
