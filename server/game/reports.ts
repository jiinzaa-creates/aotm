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
    name.trim().toLowerCase(),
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
    note: note.trim().slice(0, REPORT_NOTE_MAX),
    ...(evidence ? { evidence } : {}),
  });
  return { ok: true, message: REPORT_ACK };
}

export interface PlayerReportView {
  at: number;
  reporter: string | null;
  target: string;
  reason: string;
  note: string;
  /** The line the report pointed at, if the reporter could see it. */
  evidence: ChatEvidence | null;
}

/** The operator list, newest first. Bad rows are shown without their detail. */
export function recentPlayerReports(limit = 50): PlayerReportView[] {
  const bounded = Math.max(1, Math.min(100, Math.floor(limit) || 50));
  return all<{ at: number; reporter: string | null; detail_json: string }>(
    `SELECT a.at, c.name AS reporter, a.detail_json
       FROM audit_log a
       LEFT JOIN characters c ON c.id = a.actor_char_id
      WHERE a.event = ?
      ORDER BY a.at DESC, a.id DESC
      LIMIT ?`,
    REPORT_EVENT,
    bounded,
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
      at: row.at,
      reporter: row.reporter,
      target: live ?? (typeof detail.targetName === 'string' ? detail.targetName : 'unknown'),
      reason: typeof detail.reason === 'string' ? detail.reason : 'unknown',
      note: typeof detail.note === 'string' ? detail.note : '',
      evidence,
    };
  });
}
