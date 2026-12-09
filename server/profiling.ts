/**
 * Query profiling for the database facade.
 *
 * Every statement that passes through `server/db.ts` is timed and grouped by a
 * whitespace-normalised SQL key. The counters are cheap enough to run always and
 * are bounded: at most `MAX_STATEMENTS` distinct statements are kept, so a
 * pathological query shape cannot grow the map without limit. A statement that
 * takes at least the configured threshold is counted as slow and logged at most
 * once per statement per five seconds, so a hot slow query cannot flood the log.
 */
import type { QueryStatView, QueryStatsView } from '../shared/api.ts';
import { logger } from './logger.ts';

const MAX_STATEMENTS = 200;
const MAX_SQL_LENGTH = 160;
const SLOW_LOG_INTERVAL_MS = 5000;

interface TrackedStatement extends QueryStatView {
  loggedAt: number;
}

let thresholdMs = 100;
let total = 0;
let totalMs = 0;
let maxMs = 0;
let slowQueries = 0;
let slowMs = 0;
let truncated = 0;
const statements = new Map<string, TrackedStatement>();

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Sets the slow-query threshold. Called once with `SLOW_QUERY_MS`. */
export function configureProfiling(slowMsThreshold: number): void {
  thresholdMs = slowMsThreshold;
}

/** Groups the same statement regardless of formatting or indentation. */
export function normaliseSql(sql: string): string {
  const oneLine = sql.replace(/\s+/g, ' ').trim();
  return oneLine.length > MAX_SQL_LENGTH ? `${oneLine.slice(0, MAX_SQL_LENGTH - 1)}…` : oneLine;
}

export function recordQuery(sql: string, ms: number): void {
  total++;
  totalMs += ms;
  if (ms > maxMs) maxMs = ms;
  const slow = ms >= thresholdMs;
  if (slow) {
    slowQueries++;
    slowMs += ms;
  }

  const key = normaliseSql(sql);
  let entry = statements.get(key);
  if (!entry) {
    if (statements.size >= MAX_STATEMENTS) {
      truncated++;
      return;
    }
    entry = { sql: key, count: 0, totalMs: 0, maxMs: 0, slow: 0, loggedAt: 0 };
    statements.set(key, entry);
  }
  entry.count++;
  entry.totalMs += ms;
  if (ms > entry.maxMs) entry.maxMs = ms;

  if (slow) {
    entry.slow++;
    const at = Date.now();
    if (at - entry.loggedAt >= SLOW_LOG_INTERVAL_MS) {
      entry.loggedAt = at;
      logger.warn('slow_query', { ms: round(ms), thresholdMs, sql: key, count: entry.count });
    }
  }
}

export function queryStats(limit = 10): QueryStatsView {
  const top = [...statements.values()]
    .sort((a, b) => b.totalMs - a.totalMs || b.count - a.count)
    .slice(0, Math.max(1, limit))
    .map((entry) => ({
      sql: entry.sql,
      count: entry.count,
      totalMs: round(entry.totalMs),
      maxMs: round(entry.maxMs),
      slow: entry.slow,
    }));
  return {
    thresholdMs,
    total,
    totalMs: round(totalMs),
    avgMs: total > 0 ? round(totalMs / total) : 0,
    maxMs: round(maxMs),
    slowQueries,
    slowMs: round(slowMs),
    statements: statements.size,
    truncated,
    top,
  };
}

/** Clears every counter. Used by tests; the process never calls it in play. */
export function resetProfiling(): void {
  total = 0;
  totalMs = 0;
  maxMs = 0;
  slowQueries = 0;
  slowMs = 0;
  truncated = 0;
  statements.clear();
}
