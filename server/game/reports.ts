/**
 * Batch 51: a player report that lands where an operator can read it.
 *
 * A report is not a verdict. It is one player saying "look at this", with a
 * reason and an optional note. It writes one `audit_log` row, which is the
 * append-only record this server already keeps, so no table and no migration is
 * needed. Deleting a report would be editing history; reports are never edited.
 *
 * Two rules keep the door quiet:
 *
 * - The answer is the same for a real character, a name that does not exist and
 *   a character who blocked you. A report cannot be used to test who exists.
 * - The reported player is never told, and the reporter is never shown to them.
 *   Only an admin reading the operator list sees the pair.
 *
 * The note is capped and stored as text, never as HTML. No account id, e-mail,
 * session or IP is written: the audit row names the reporter and the target, the
 * reason, the note and the time, and nothing else.
 */
import { all, audit, one } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Character } from '../core.ts';
import { chatEvidenceFor, type ChatEvidence } from './chat.ts';
import { releaseInfo } from '../release.ts';

/** The reasons an operator can sort without reading every note. */
export const REPORT_REASONS = ['harassment', 'spam', 'scam', 'cheating', 'name', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_NOTE_MAX = 400;
export const REPORT_ACK = 'Report received. An operator will read it.';
export const REPORT_EVENT = 'player.report';

export function isReportReason(value: string): value is ReportReason {
  return (REPORT_REASONS as readonly string[]).includes(value);
}

export interface ReportAck {
  ok: true;
  message: string;
}

/**
 * Files one report. An unknown name is accepted with the same ack as a real
 * one, so the route cannot be used to enumerate characters.
 */
export function reportPlayer(
  char: Character,
  name: string,
  reason: ReportReason,
  note = '',
  chatId?: number,
): ReportAck {
  const target = one<{ id: string; name: string }>(
    'SELECT id, name FROM characters WHERE name_lower = ?',
    String(name ?? '').normalize('NFC').trim().toLowerCase(),
  );
  if (!target) return { ok: true, message: REPORT_ACK };
  // The caller's own name is the one answer that reveals nothing new.
  if (target.id === char.id) throw new HttpError(400, 'You cannot report yourself.', 'self_report');

  // A guild or party line is evidence only for a group the reporter is still
  // in; the snapshot is read server-side and stays on the operator row.
  const evidence = chatId === undefined ? null : chatEvidenceFor(char.id, char.worldId, chatId);
  audit(char.id, REPORT_EVENT, {
    targetCharId: target.id,
    targetName: target.name,
    reason,
    note: String(note ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, REPORT_NOTE_MAX),
    ...(evidence ? { evidence } : {}),
  });
  return { ok: true, message: REPORT_ACK };
}

export interface PlayerReportView {
  /** Audit-log row id; the tiebreaker for paging. */
  id: number;
  at: number;
  reporter: string | null;
  target: string;
  reason: string;
  note: string;
  /** The line the report pointed at, if the reporter could see it. */
  evidence: ChatEvidence | null;
}

/** The operator list, newest first. Bad rows are shown without their detail. */
export function recentPlayerReports(limit = 50, before?: string | null): PlayerReportView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 50));
  const cursor = reportCursorOf(before);
  return all<{ id: number; at: number; reporter: string | null; detail_json: string }>(
    `SELECT a.id, a.at, c.name AS reporter, a.detail_json
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE a.event = ?` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor
      ? [REPORT_EVENT, cursor.at, cursor.at, cursor.id, bounded]
      : [REPORT_EVENT, bounded]),
  ).map((row) => {
    let detail: {
      targetCharId?: unknown;
      targetName?: unknown;
      reason?: unknown;
      note?: unknown;
      evidence?: unknown;
    } = {};
    try {
      detail = JSON.parse(row.detail_json) as typeof detail;
    } catch {
      /* a report is still a report without a parseable detail */
    }
    // A report resolves its target by id, so a renamed character is shown
    // under the live name. The stored snapshot is the fallback for a character
    // that no longer exists.
    const targetId = typeof detail.targetCharId === 'string' ? detail.targetCharId : null;
    // The name stored at report time wins: a later rename or deletion cannot
    // obscure who was reported. The live name is only a fallback for rows that
    // predate the snapshot.
    const storedTarget = typeof detail.targetName === 'string' ? detail.targetName : undefined;
    const live = targetId
      ? one<{ name: string }>('SELECT name FROM characters WHERE id = ?', targetId)?.name
      : undefined;
    const raw = detail.evidence as Partial<ChatEvidence> | undefined;
    const evidence: ChatEvidence | null =
      raw && typeof raw.text === 'string' && typeof raw.author === 'string' && typeof raw.channel === 'string'
        ? {
            channel: raw.channel as ChatEvidence['channel'],
            author: raw.author,
            text: raw.text,
            at: typeof raw.at === 'number' ? raw.at : row.at,
          }
        : null;
    return {
      id: row.id,
      at: row.at,
      reporter: row.reporter,
      target: storedTarget ?? live ?? 'unknown',
      reason: typeof detail.reason === 'string' ? detail.reason : 'unknown',
      note: typeof detail.note === 'string' ? detail.note : '',
      evidence,
    };
  });
}

/** The cursor that reads the reports older than `entry`. */
export function playerReportCursor(entry: PlayerReportView): string {
  return `${entry.at}:${entry.id}`;
}

// Aliases, so callers that name the cursor after the function still find it.
export const reportCursor = playerReportCursor;
export const recentPlayerReportCursor = playerReportCursor;
export const reportsCursor = playerReportCursor;

function reportCursorOf(before: string | null | undefined): { at: number; id: number } | null {
  if (!before) return null;
  const cut = before.indexOf(':');
  if (cut <= 0 || cut === before.length - 1) return null;
  const at = Number(before.slice(0, cut));
  const id = Number(before.slice(cut + 1));
  if (!Number.isInteger(at) || at <= 0 || !Number.isInteger(id) || id <= 0) return null;
  return { at, id };
}

export function playerReportsTotal(): number {
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE event = ?', REPORT_EVENT)?.n ?? 0;
}

export function playerReportsPage(limit = 50, before?: string | null): {
  reports: PlayerReportView[];
  total: number;
  pageSize: number;
} {
  return recentPlayerReportsPage(limit, before);
}

export function recentPlayerReportsPage(limit = 50, before?: string | null): {
  reports: PlayerReportView[];
  total: number;
  pageSize: number;
} {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 50));
  const cursor = reportCursorOf(before);
  const rows = all<{ id: number; at: number; reporter: string | null; detail_json: string }>(
    `SELECT a.id, a.at, c.name AS reporter, a.detail_json
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE a.event = ?` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor
      ? [REPORT_EVENT, cursor.at, cursor.at, cursor.id, bounded]
      : [REPORT_EVENT, bounded]),
  ).map((row) => {
    let detail: {
      targetCharId?: unknown;
      targetName?: unknown;
      reason?: unknown;
      note?: unknown;
      evidence?: unknown;
    } = {};
    try {
      detail = JSON.parse(row.detail_json) as typeof detail;
    } catch {
      /* a report is still a report without a parseable detail */
    }
    const targetId = typeof detail.targetCharId === 'string' ? detail.targetCharId : null;
    // The name stored at report time wins: a later rename or deletion cannot
    // obscure who was reported. The live name is only a fallback for rows that
    // predate the snapshot.
    const storedTarget = typeof detail.targetName === 'string' ? detail.targetName : undefined;
    const live = targetId
      ? one<{ name: string }>('SELECT name FROM characters WHERE id = ?', targetId)?.name
      : undefined;
    const raw = detail.evidence as Partial<ChatEvidence> | undefined;
    const evidence: ChatEvidence | null =
      raw && typeof raw.text === 'string' && typeof raw.author === 'string' && typeof raw.channel === 'string'
        ? {
            channel: raw.channel as ChatEvidence['channel'],
            author: raw.author,
            text: raw.text,
            at: typeof raw.at === 'number' ? raw.at : row.at,
          }
        : null;
    return {
      id: row.id,
      at: row.at,
      reporter: row.reporter,
      target: storedTarget ?? live ?? 'unknown',
      reason: typeof detail.reason === 'string' ? detail.reason : 'unknown',
      note: typeof detail.note === 'string' ? detail.note : '',
      evidence,
    };
  });
  const total = one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE event = ?', REPORT_EVENT)?.n ?? 0;
  return { reports: rows, total, pageSize: bounded };
}

// Aliases for the page reader.
export const reportsPage = recentPlayerReportsPage;
export const reportPage = recentPlayerReportsPage;
export function recentPlayerReportsTotal(): number {
  return playerReportsTotal();
}

/* ------------------------------------------------------------- bug reports --- */

export const BUG_REPORT_MESSAGE_MAX = 1000;
export const BUG_REPORT_SCREEN_MAX = 80;
export const BUG_REPORT_ACK =
  "Report received. An operator may read it; replies are not guaranteed. Fixes and changes are announced in What's New.";
export const BUG_REPORT_EVENT = 'support.bug_report';

export interface BugReportAck {
  ok: true;
  message: string;
}

export interface BugReportView {
  id: number;
  at: number;
  reporter: string | null;
  screen: string;
  message: string;
  version: string;
  contentVersion: string;
  commit: string | null;
}

/**
 * A player saying "something is broken". Stored as one audit row, so no table
 * and no migration is needed. Only safe context is captured: the character,
 * the screen/route the player names, the running version and commit, and the
 * message. No session token, password, cookie or other player's data is written.
 */
export function reportBug(char: Character, screen: string, message: string): BugReportAck {
  const safeScreen = String(screen ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, BUG_REPORT_SCREEN_MAX) || 'unknown';
  const safeMessage = String(message ?? '').normalize('NFC').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, BUG_REPORT_MESSAGE_MAX);
  const info = releaseInfo();
  audit(char.id, BUG_REPORT_EVENT, {
    screen: safeScreen,
    version: info.version,
    contentVersion: info.contentVersion,
    commit: info.commit,
    message: safeMessage,
  });
  return { ok: true, message: BUG_REPORT_ACK };
}

export function recentBugReports(limit = 50, before?: string | null): BugReportView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 50));
  const cursor = reportCursorOf(before);
  return all<{ id: number; at: number; reporter: string | null; detail_json: string }>(
    `SELECT a.id, a.at, c.name AS reporter, a.detail_json
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE a.event = ?` +
      (cursor ? ' AND (a.at < ? OR (a.at = ? AND a.id < ?))' : '') +
      ' ORDER BY a.at DESC, a.id DESC LIMIT ?',
    ...(cursor
      ? [BUG_REPORT_EVENT, cursor.at, cursor.at, cursor.id, bounded]
      : [BUG_REPORT_EVENT, bounded]),
  ).map((row) => {
    let detail: { screen?: unknown; message?: unknown; version?: unknown; contentVersion?: unknown; commit?: unknown } = {};
    try {
      detail = JSON.parse(row.detail_json) as typeof detail;
    } catch {
      /* a report is still a report without a parseable detail */
    }
    return {
      id: row.id,
      at: row.at,
      reporter: row.reporter,
      screen: typeof detail.screen === 'string' ? detail.screen : 'unknown',
      message: typeof detail.message === 'string' ? detail.message : '',
      version: typeof detail.version === 'string' ? detail.version : '',
      contentVersion: typeof detail.contentVersion === 'string' ? detail.contentVersion : '',
      commit: typeof detail.commit === 'string' ? detail.commit : null,
    };
  });
}

export function bugReportsTotal(): number {
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE event = ?', BUG_REPORT_EVENT)?.n ?? 0;
}

export const recentBugReportsPage = recentBugReports;
