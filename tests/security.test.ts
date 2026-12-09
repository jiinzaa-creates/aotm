/**
 * Audit-log anomaly rules: a burst over a threshold must alert, one action below
 * it must not, and a row outside the window must be ignored. These run against a
 * throwaway database supplied by `scripts/test.mjs`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, run } from '../server/db.ts';
import { ALERT_RULES, securityAlerts, sweepSecurityAlerts } from '../server/game/alerts.ts';

test.before(() => run('DELETE FROM audit_log'));
test.after(() => run('DELETE FROM audit_log'));

test('an audit burst alerts only at its threshold', () => {
  run('DELETE FROM audit_log');
  const now = Date.now();
  for (let index = 0; index < 2; index++) audit('char-one', 'admin_player_role', { userId: `u${index}` });
  assert.deepEqual(securityAlerts(60, now), [], 'two role changes are below the threshold');

  audit('char-one', 'admin_player_role', { userId: 'u2' });
  const alerts = securityAlerts(60, now);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]!.rule, 'admin_role_changes');
  assert.equal(alerts[0]!.severity, 'high');
  assert.equal(alerts[0]!.count, 3);
  assert.equal(alerts[0]!.threshold, 3);
  assert.equal(alerts[0]!.actors, 1);
  assert.match(alerts[0]!.detail, /privilege/);
});

test('rows outside the window and unrelated events do not alert', () => {
  run('DELETE FROM audit_log');
  const now = Date.now();
  for (let index = 0; index < 3; index++) audit('char-one', 'admin_player_role', {});
  audit('char-one', 'market_buy', {});
  assert.equal(securityAlerts(60, now + 61 * 60_000).length, 0, 'the window has passed');
  assert.equal(securityAlerts(60, now).length, 1, 'unrelated events are not a rule');
  assert.equal(securityAlerts(5, now).length, 1, 'the window clamps to at least five minutes');
});

test('failed sign-ins are a medium alert and severity orders the list', () => {
  run('DELETE FROM audit_log');
  const now = Date.now();
  for (let index = 0; index < 10; index++) audit(null, 'auth_failed', { username: 'tester', ip: '127.0.0.1' });
  for (let index = 0; index < 3; index++) audit('char-one', 'admin_player_ban', {});
  const alerts = securityAlerts(60, now);
  assert.deepEqual(
    alerts.map((alert) => alert.rule),
    ['admin_bans', 'failed_signins'],
  );
  assert.equal(alerts[1]!.severity, 'medium');
  assert.equal(alerts[1]!.actors, 0, 'an anonymous failure has no character actor');
});

test('every rule names an audit event and a positive threshold', () => {
  for (const rule of ALERT_RULES) {
    assert.ok(rule.event.length > 0);
    assert.ok(rule.threshold > 0);
    assert.ok(rule.detail.length > 20);
  }
  assert.equal(new Set(ALERT_RULES.map((rule) => rule.rule)).size, ALERT_RULES.length);
});

test('the sweeper returns the same snapshot and is safe on a clean log', () => {
  run('DELETE FROM audit_log');
  assert.deepEqual(sweepSecurityAlerts(), []);
  for (let index = 0; index < 3; index++) audit('char-one', 'admin_player_ban', {});
  const swept = sweepSecurityAlerts();
  assert.equal(swept.length, 1);
  assert.equal(swept[0]!.rule, 'admin_bans');
});
