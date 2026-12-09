/**
 * Monitoring views: the Prometheus body, the bearer guard and the public status
 * report and page. These use the suite database supplied by `scripts/test.mjs`;
 * the HTTP endpoints are covered by the API suite.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import {
  backupState,
  escapeHtml,
  escapeLabel,
  metricsAuthorized,
  prometheusText,
  statusReport,
} from '../server/monitoring.ts';

function setMeta(key: string, value: string): void {
  run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

function clearBackup(): void {
  run("DELETE FROM meta WHERE key LIKE 'last_backup_%'");
}

test.after(clearBackup);

test('the Prometheus body is valid exposition and never contains NaN', () => {
  const text = prometheusText(0, Date.now());
  assert.match(text, /^# TYPE aotm_up gauge$/m);
  assert.match(text, /^aotm_up 1$/m);
  assert.match(text, /^aotm_migrations_pending \d+$/m);
  assert.match(text, /^aotm_content_info\{version="[^"]+"\} 1$/m);
  assert.match(text, /^aotm_http_requests_total \d+$/m);
  assert.equal(/NaN|Infinity/.test(text), false);
  assert.ok(text.endsWith('\n'));
});

test('labels and HTML values are escaped', () => {
  assert.equal(escapeLabel('a"b\\c\nd'), 'a\\"b\\\\c\\nd');
  assert.equal(escapeHtml('<b>&"\''), '&lt;b&gt;&amp;&quot;&#39;');
});

test('the bearer guard rejects a missing, wrong or lowercase token', () => {
  assert.equal(metricsAuthorized(undefined, null), false, 'no token configured means no access');
  assert.equal(metricsAuthorized('Bearer secret-token-1234', null), false);
  assert.equal(metricsAuthorized(undefined, 'secret-token-1234'), false);
  assert.equal(metricsAuthorized('Bearer wrong-token-1234', 'secret-token-1234'), false);
  assert.equal(metricsAuthorized('bearer secret-token-1234', 'secret-token-1234'), false);
  assert.equal(metricsAuthorized('Bearer secret-token-1234', 'secret-token-1234'), true);
});

test('the status report names every check and stays up without a backup', () => {
  clearBackup();
  const report = statusReport(3, Date.now());
  assert.deepEqual(
    report.checks.map((check) => check.name),
    ['database', 'migrations', 'content', 'backup'],
  );
  assert.equal(report.checks[0]!.ok, true);
  assert.equal(report.checks[3]!.detail, 'no backup recorded');
  assert.equal(report.checks[3]!.ok, true);
  assert.notEqual(report.status, 'down');
  assert.equal(report.online, 3);
  assert.ok(report.uptimeMs >= 0);
  assert.match(report.version.contentVersion, /\d+\.\d+\.\d+/);
});

test('a stale backup degrades the report and never makes it down', () => {
  const now = Date.now();
  setMeta('last_backup_at', String(now - 100 * 3_600_000));
  setMeta('last_backup_file', '/backups/old.db');
  const stale = statusReport(0, now);
  assert.equal(stale.backup.ok, false);
  assert.ok(stale.backup.ageMs !== null && stale.backup.ageMs > 3_600_000);
  assert.equal(stale.status, 'degraded');
  assert.match(stale.checks[3]!.detail, /limit/);

  setMeta('last_backup_at', String(now - 60_000));
  const fresh = statusReport(0, now);
  assert.equal(fresh.backup.ok, true);
  assert.equal(fresh.status, 'ok');
  assert.match(fresh.checks[3]!.detail, /1m ago/);
  assert.equal(backupState(now).ok, true);
});
