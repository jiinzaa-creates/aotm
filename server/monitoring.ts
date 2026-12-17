/**
 * Production monitoring and the public status report.
 *
 * One module renders the three views operators and players see: the readiness
 * probe, the Prometheus text scrape and the status page. They read the same
 * database, counters and backup record, so the JSON, the HTML and the metric
 * family cannot disagree about whether the service is healthy.
 *
 * Nothing here exposes a player identifier. Metrics are counters and sizes; the
 * status page names checks and versions only.
 */
import { timingSafeEqual } from 'node:crypto';
import type { ReadinessResponse } from '../shared/api.ts';
import { config } from './config.ts';
import { maintenanceState } from './maintenance.ts';
import { dbHealth, dbSizeBytes, metaGet, one, schemaStatus } from './db.ts';
import { CONTENT_VERSION, validateContent } from './content/index.ts';
import { metrics, metricsSnapshot } from './logger.ts';
import { queryStats } from './profiling.ts';
import { releaseInfo } from './release.ts';

export interface StatusCheck {
  name: 'database' | 'migrations' | 'content' | 'backup';
  ok: boolean;
  detail: string;
}

export interface BackupState {
  at: number | null;
  ageMs: number | null;
  file: string | null;
  ok: boolean;
}

export interface StatusResponse {
  status: 'ok' | 'degraded' | 'down';
  checkedAt: number;
  uptimeMs: number;
  online: number;
  version: { version: string; contentVersion: string; commit: string | null; builtAt: number | null };
  checks: StatusCheck[];
  backup: BackupState;
  migrations: { applied: number; pending: number; current: string | null };
  maintenance: { enabled: boolean; message: string | null; until: number | null };
}

export function migrationSummary(): ReadinessResponse['migrations'] {
  const status = schemaStatus();
  return { applied: status.applied.length, pending: status.pending.length, current: status.current };
}

/** Database, migrations and content: a failure here means the service cannot serve. */
export function readinessReport(): ReadinessResponse {
  const contentErrors = validateContent();
  const status = schemaStatus();
  const checks: ReadinessResponse['checks'] = {
    database: { ok: dbHealth() },
    migrations: {
      ok: status.upToDate,
      detail: status.upToDate
        ? 'up to date'
        : status.pending.length > 0
          ? `${status.pending.length} pending`
          : 'migration ledger mismatch',
    },
    content: {
      ok: contentErrors.length === 0,
      detail: contentErrors.length === 0 ? `${CONTENT_VERSION} valid` : contentErrors[0],
    },
  };
  return {
    ready: Object.values(checks).every((check) => check.ok),
    checkedAt: Date.now(),
    checks,
    migrations: migrationSummary(),
  };
}

/**
 * The newest snapshot recorded by `scripts/backup.mjs`, or an honest "not
 * recorded". A deployment on Postgres has no row here, so the page says so
 * instead of claiming a backup exists.
 */
export function backupState(at = Date.now()): BackupState {
  const raw = Number(metaGet('last_backup_at'));
  if (!Number.isFinite(raw) || raw <= 0) {
    return { at: null, ageMs: null, file: metaGet('last_backup_file'), ok: true };
  }
  const ageMs = Math.max(0, at - raw);
  return {
    at: raw,
    ageMs,
    file: metaGet('last_backup_file'),
    ok: ageMs <= config.backupMaxAgeHours * 3_600_000,
  };
}

/**
 * Public state. Only database, migrations and content can make it `down`; a
 * stale backup is `degraded`, and a deployment with no backup yet is not
 * pretended to be broken.
 */
export function statusReport(online: number, at = Date.now()): StatusResponse {
  const ready = readinessReport();
  const backup = backupState(at);
  const checks: StatusCheck[] = [
    { name: 'database', ok: ready.checks.database.ok, detail: ready.checks.database.ok ? 'reachable' : 'unreachable' },
    {
      name: 'migrations',
      ok: ready.checks.migrations.ok,
      detail: ready.checks.migrations.detail ?? (ready.checks.migrations.ok ? 'up to date' : 'pending'),
    },
    {
      name: 'content',
      ok: ready.checks.content.ok,
      detail: ready.checks.content.detail ?? (ready.checks.content.ok ? 'valid' : 'invalid'),
    },
    {
      name: 'backup',
      ok: backup.ok,
      detail:
        backup.at === null
          ? 'no backup recorded'
          : backup.ok
            ? `last backup ${Math.floor((backup.ageMs ?? 0) / 60_000)}m ago`
            : `last backup ${Math.floor((backup.ageMs ?? 0) / 3_600_000)}h ago (limit ${config.backupMaxAgeHours}h)`,
    },
  ];
  const hard = checks.filter((check) => check.name !== 'backup');
  const status: StatusResponse['status'] = hard.some((check) => !check.ok)
    ? 'down'
    : checks.some((check) => !check.ok)
      ? 'degraded'
      : 'ok';
  const version = releaseInfo();
  return {
    status,
    checkedAt: at,
    uptimeMs: at - metrics.startedAt,
    online,
    version: {
      version: version.version,
      contentVersion: version.contentVersion,
      commit: version.commit,
      builtAt: version.builtAt,
    },
    checks,
    backup,
    migrations: ready.migrations,
    maintenance: maintenanceState(),
  };
}

/* ------------------------------------------------------------- prometheus --- */

/** Prometheus label values escape backslash, quote and newline; nothing else. */
export function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function num(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

/**
 * Text exposition format 0.0.4. Counters are `_total`, gauges carry the current
 * value; the content version is an info gauge with a bounded label.
 */
export function prometheusText(online: number, at = Date.now()): string {
  const snapshot = metricsSnapshot();
  const queries = queryStats(10);
  const backup = backupState(at);
  const status = statusReport(online, at);
  const characters = Number(one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')?.n ?? 0);
  const users = Number(one<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0);
  const lines: string[] = [
    '# HELP aotm_up 1 while the game process is serving requests.',
    '# TYPE aotm_up gauge',
    'aotm_up 1',
    '# HELP aotm_status_ok 1 when every hard check passes and the backup is fresh.',
    '# TYPE aotm_status_ok gauge',
    `aotm_status_ok ${status.status === 'ok' ? 1 : 0}`,
    '# HELP aotm_uptime_seconds Seconds since this process started.',
    '# TYPE aotm_uptime_seconds gauge',
    `aotm_uptime_seconds ${num(Math.floor(snapshot.uptimeMs / 1000))}`,
    '# HELP aotm_http_requests_total HTTP requests seen by this process.',
    '# TYPE aotm_http_requests_total counter',
    `aotm_http_requests_total ${num(snapshot.requests)}`,
  ];
  for (const [code, count] of Object.entries(snapshot.responses).sort()) {
    lines.push(`aotm_http_responses_total{status="${escapeLabel(code)}"} ${num(count)}`);
  }
  lines.push(
    '# HELP aotm_http_errors_total Unexpected errors logged.',
    '# TYPE aotm_http_errors_total counter',
    `aotm_http_errors_total ${num(snapshot.errors)}`,
    '# HELP aotm_websockets_online Open WebSocket clients on this process.',
    '# TYPE aotm_websockets_online gauge',
    `aotm_websockets_online ${num(online)}`,
    '# HELP aotm_websockets_opened_total WebSocket connections accepted.',
    '# TYPE aotm_websockets_opened_total counter',
    `aotm_websockets_opened_total ${num(snapshot.wsOpened)}`,
    '# HELP aotm_websockets_closed_total WebSocket connections closed.',
    '# TYPE aotm_websockets_closed_total counter',
    `aotm_websockets_closed_total ${num(snapshot.wsClosed)}`,
    '# HELP aotm_memory_rss_bytes Resident set size.',
    '# TYPE aotm_memory_rss_bytes gauge',
    `aotm_memory_rss_bytes ${num(process.memoryUsage().rss)}`,
    '# HELP aotm_memory_heap_used_bytes V8 heap in use.',
    '# TYPE aotm_memory_heap_used_bytes gauge',
    `aotm_memory_heap_used_bytes ${num(process.memoryUsage().heapUsed)}`,
    '# HELP aotm_database_up 1 when the database answers.',
    '# TYPE aotm_database_up gauge',
    `aotm_database_up ${dbHealth() ? 1 : 0}`,
    '# HELP aotm_database_bytes Database file or store size.',
    '# TYPE aotm_database_bytes gauge',
    `aotm_database_bytes ${num(dbSizeBytes())}`,
    '# HELP aotm_characters Characters in the database.',
    '# TYPE aotm_characters gauge',
    `aotm_characters ${num(characters)}`,
    '# HELP aotm_users Accounts in the database.',
    '# TYPE aotm_users gauge',
    `aotm_users ${num(users)}`,
    '# HELP aotm_queries_total Statements timed by the profiler since boot.',
    '# TYPE aotm_queries_total counter',
    `aotm_queries_total ${num(queries.total)}`,
    '# HELP aotm_query_seconds_total Time spent in timed statements.',
    '# TYPE aotm_query_seconds_total counter',
    `aotm_query_seconds_total ${num(queries.totalMs / 1000)}`,
    '# HELP aotm_query_max_seconds Slowest statement since boot.',
    '# TYPE aotm_query_max_seconds gauge',
    `aotm_query_max_seconds ${num(queries.maxMs / 1000)}`,
    '# HELP aotm_slow_queries_total Statements at or above SLOW_QUERY_MS.',
    '# TYPE aotm_slow_queries_total counter',
    `aotm_slow_queries_total ${num(queries.slowQueries)}`,
    '# HELP aotm_migrations_pending Migrations not yet applied.',
    '# TYPE aotm_migrations_pending gauge',
    `aotm_migrations_pending ${num(status.migrations.pending)}`,
    '# HELP aotm_content_info Content version served by this process.',
    '# TYPE aotm_content_info gauge',
    `aotm_content_info{version="${escapeLabel(status.version.contentVersion)}"} 1`,
  );
  if (backup.ageMs !== null) {
    lines.push(
      '# HELP aotm_backup_age_seconds Seconds since the newest verified backup.',
      '# TYPE aotm_backup_age_seconds gauge',
      `aotm_backup_age_seconds ${num(Math.floor(backup.ageMs / 1000))}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Constant-time bearer check. No token configured means the endpoint is hidden. */
export function metricsAuthorized(header: string | undefined, token: string | null): boolean {
  if (!token) return false;
  const matched = /^Bearer (.+)$/.exec(header ?? '');
  if (!matched) return false;
  const given = Buffer.from(matched[1]!);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/* -------------------------------------------------------------- status page --- */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function humanDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/**
 * The public status page. One self-contained document, no script and no external
 * asset, so it renders even when the client bundle is broken. It refreshes every
 * 60 seconds on its own.
 */
export function renderStatusPage(report: StatusResponse, at = Date.now()): string {
  const label =
    report.status === 'ok' ? 'All systems normal' : report.status === 'degraded' ? 'Degraded' : 'Service down';
  const tone = report.status === 'ok' ? '#3ecf8e' : report.status === 'degraded' ? '#e0b341' : '#e05a4f';
  const rows = report.checks
    .map(
      (check) => `<tr>
        <td>${escapeHtml(check.name)}</td>
        <td class="${check.ok ? 'ok' : 'bad'}">${check.ok ? 'operational' : 'attention'}</td>
        <td>${escapeHtml(check.detail)}</td>
      </tr>`,
    )
    .join('\n');
  const commit = report.version.commit ? ` · ${escapeHtml(report.version.commit.slice(0, 12))}` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<title>Age of the Multiverse — Status</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; background: #0d1017; color: #d7dce6; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 720px; margin: 0 auto; padding: 40px 20px 64px; }
h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: 0.01em; }
p.kicker { margin: 0 0 24px; color: #8d97a8; font-size: 12px; text-transform: uppercase; letter-spacing: 0.12em; }
.badge { display: inline-block; margin-bottom: 24px; padding: 6px 12px; border-radius: 999px; background: ${tone}22; color: ${tone}; border: 1px solid ${tone}55; font-size: 13px; }
table { width: 100%; border-collapse: collapse; margin: 8px 0 24px; }
th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid #1e2533; font-size: 13.5px; }
th { color: #8d97a8; font-weight: 500; text-transform: uppercase; font-size: 11px; letter-spacing: 0.08em; }
td.ok { color: #3ecf8e; }
td.bad { color: #e05a4f; }
dl { display: grid; grid-template-columns: 180px 1fr; gap: 8px 12px; margin: 0 0 24px; font-size: 13.5px; }
dt { color: #8d97a8; }
dd { margin: 0; }
footer { color: #6c7686; font-size: 12px; border-top: 1px solid #1e2533; padding-top: 14px; }
</style>
</head>
<body>
<main>
<p class="kicker">Age of the Multiverse</p>
<h1>Service status</h1>
<div class="badge">${label}</div>
<table>
<thead><tr><th>Check</th><th>State</th><th>Detail</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<dl>
<dt>Uptime</dt><dd>${escapeHtml(humanDuration(report.uptimeMs))}</dd>
<dt>Players online</dt><dd>${report.online}</dd>
<dt>Version</dt><dd>${escapeHtml(report.version.version)} · content ${escapeHtml(report.version.contentVersion)}${commit}</dd>
<dt>Migrations</dt><dd>${escapeHtml(report.migrations.current ?? 'none')} · ${report.migrations.pending} pending</dd>
<dt>Last backup</dt><dd>${report.backup.at ? escapeHtml(new Date(report.backup.at).toISOString()) : 'no backup recorded'}</dd>
<dt>Checked</dt><dd>${escapeHtml(new Date(at).toISOString())}</dd>
</dl>
<footer>This page refreshes every 60 seconds. It reports checks and counts only; no player data appears here.</footer>
</main>
</body>
</html>
`;
}
