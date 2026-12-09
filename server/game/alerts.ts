/**
 * Audit-log anomaly alerts for operators.
 *
 * The audit trail records every operator action and every failed sign-in. This
 * module turns that trail into a small, explainable set of threshold rules: a
 * burst of role changes, bans, grants, content edits or failed logins is worth a
 * human look, even when every single action was allowed. There is no scoring or
 * machine learning here; an operator can read the rule and the count.
 */
import { all } from '../db.ts';
import { logger } from '../logger.ts';

export type AlertSeverity = 'low' | 'medium' | 'high';

export interface AlertRule {
  rule: string;
  event: string;
  threshold: number;
  severity: AlertSeverity;
  detail: string;
}

export interface SecurityAlert {
  rule: string;
  event: string;
  severity: AlertSeverity;
  count: number;
  threshold: number;
  windowMinutes: number;
  firstAt: number;
  lastAt: number;
  actors: number;
  detail: string;
}

export const ALERT_RULES: AlertRule[] = [
  {
    rule: 'admin_role_changes',
    event: 'admin_player_role',
    threshold: 3,
    severity: 'high',
    detail: 'Role changes are rare; several in one window can be a privilege escalation attempt.',
  },
  {
    rule: 'admin_bans',
    event: 'admin_player_ban',
    threshold: 3,
    severity: 'high',
    detail: 'A ban burst can be a hijacked operator session or a destructive mistake.',
  },
  {
    rule: 'admin_signouts',
    event: 'admin_player_signout',
    threshold: 5,
    severity: 'medium',
    detail: 'Repeated forced sign-outs can disconnect players without a ban.',
  },
  {
    rule: 'admin_gold_grants',
    event: 'admin_player_gold',
    threshold: 10,
    severity: 'medium',
    detail: 'Many gold grants in one window can inflate the economy.',
  },
  {
    rule: 'admin_xp_grants',
    event: 'admin_player_xp',
    threshold: 10,
    severity: 'medium',
    detail: 'Many experience grants in one window can skip progression.',
  },
  {
    rule: 'admin_item_grants',
    event: 'admin_player_item',
    threshold: 10,
    severity: 'medium',
    detail: 'Many item grants in one window can bypass loot and crafting.',
  },
  {
    rule: 'admin_profile_edits',
    event: 'admin_player_profile',
    threshold: 5,
    severity: 'low',
    detail: 'Full sheet edits change many values at once; several are worth a review.',
  },
  {
    rule: 'content_edits',
    event: 'content_update',
    threshold: 10,
    severity: 'low',
    detail: 'A burst of balance edits can be a mistake or an unauthorised change.',
  },
  {
    rule: 'failed_signins',
    event: 'auth_failed',
    threshold: 10,
    severity: 'medium',
    detail: 'Repeated failed sign-ins can be a credential-stuffing attempt.',
  },
];

const MIN_WINDOW_MINUTES = 5;
const MAX_WINDOW_MINUTES = 1440;

export function clampWindow(windowMinutes: number): number {
  if (!Number.isFinite(windowMinutes)) return 60;
  return Math.min(MAX_WINDOW_MINUTES, Math.max(MIN_WINDOW_MINUTES, Math.round(windowMinutes)));
}

/** Rules that currently exceed their threshold, newest window first by severity. */
export function securityAlerts(windowMinutes = 60, at = Date.now()): SecurityAlert[] {
  const window = clampWindow(windowMinutes);
  const since = at - window * 60_000;
  const rows = all<{ event: string; count: number; first_at: number; last_at: number; actors: number }>(
    `SELECT event, COUNT(*) AS count, MIN(at) AS first_at, MAX(at) AS last_at,
            COUNT(DISTINCT actor_char_id) AS actors
       FROM audit_log
      WHERE at >= ?
      GROUP BY event`,
    since,
  );
  const byEvent = new Map(rows.map((row) => [row.event, row]));
  const alerts: SecurityAlert[] = [];
  for (const rule of ALERT_RULES) {
    const row = byEvent.get(rule.event);
    const count = Number(row?.count ?? 0);
    if (!row || count < rule.threshold) continue;
    alerts.push({
      rule: rule.rule,
      event: rule.event,
      severity: rule.severity,
      count,
      threshold: rule.threshold,
      windowMinutes: window,
      firstAt: Number(row.first_at),
      lastAt: Number(row.last_at),
      actors: Number(row.actors),
      detail: rule.detail,
    });
  }
  const rank: Record<AlertSeverity, number> = { high: 0, medium: 1, low: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || b.count - a.count);
}

/** One log line per rule per 15-minute bucket, so a live alert cannot flood the log. */
const logged = new Map<string, number>();

export function sweepSecurityAlerts(at = Date.now()): SecurityAlert[] {
  let alerts: SecurityAlert[] = [];
  try {
    alerts = securityAlerts(60, at);
  } catch (err) {
    logger.error('security_alert_sweep_failed', { message: err instanceof Error ? err.message : String(err) });
    return [];
  }
  const bucket = Math.floor(at / (15 * 60_000));
  for (const alert of alerts) {
    const key = `${alert.rule}:${bucket}`;
    if (logged.has(key)) continue;
    logged.set(key, at);
    logger.warn('security_alert', {
      rule: alert.rule,
      severity: alert.severity,
      count: alert.count,
      threshold: alert.threshold,
      windowMinutes: alert.windowMinutes,
      actors: alert.actors,
    });
  }
  if (logged.size > 200) {
    for (const key of logged.keys()) {
      if (!key.endsWith(`:${bucket}`)) logged.delete(key);
    }
  }
  return alerts;
}
