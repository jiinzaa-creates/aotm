/**
 * Directed hunts.
 *
 * A kill is credited where the game already counts one: the combat transaction
 * names the enemy and the world from the server's own encounter state. A party
 * credits every participant, exactly as the faction war does. No client sends a
 * kill, a world or a count.
 *
 * Progress is one row per character, period and hunt. The cap lives in the row,
 * so overkill never banks toward the next period: the next period has a new hunt
 * id and a new row. There is no accept step and no turn-in step; the board
 * accrues and a completed hunt waits for one claim.
 *
 * A claim is one conditional update. No row, wrong period, incomplete progress
 * or an earlier claim all leave gold and experience untouched.
 */
import { audit, all, one, run, tx } from '../db.ts';
import { randomUUID } from 'node:crypto';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import {
  BOUNTY_PROGRESS_KEEP_MS,
  bountyDayEnd,
  bountyDayStart,
  bountyPeriodStart,
  bountySlatesAt,
  bountyWeekEnd,
  bountyWeekStart,
  type BountyDef,
} from '../content/bounties.ts';
import { loadCharacterOrThrow, saveCharacter } from './character.ts';
import { grantGold } from './character.ts';
import { grantXp } from './progression.ts';
import { recordXp } from './receipts.ts';

export interface BountyView {
  id: string;
  kind: 'daily' | 'weekly';
  title: string;
  flavour: string;
  tier: string;
  tierLabel: string;
  worldId: string;
  worldName: string;
  enemyId: string;
  enemyName: string;
  level: number;
  count: number;
  progress: number;
  gold: number;
  xp: number;
  claimed: boolean;
  complete: boolean;
  /** True only when the reward can be taken right now. */
  claimable: boolean;
  periodEndsAt: number;
}

export interface BountyBoardView {
  /** The server clock when this board was built, in epoch milliseconds. */
  serverNow: number;
  daily: BountyView[];
  weekly: BountyView[];
  dailyEndsAt: number;
  weeklyEndsAt: number;
  /** Server count for the quiet PLAY badge. */
  claimable: number;
  /** One teaching line; the client adds no copy of its own. */
  cue: string;
}

interface ProgressRow {
  bounty_id: string;
  progress: number;
  claimed_at: number | null;
}

function progressRows(charId: string, periodStart: number): Map<string, ProgressRow> {
  const rows = all<ProgressRow>(
    'SELECT bounty_id, progress, claimed_at FROM bounty_progress WHERE char_id = ? AND period_start = ?',
    charId,
    periodStart,
  );
  return new Map(rows.map((row) => [row.bounty_id, row]));
}

function viewFor(def: BountyDef, row: ProgressRow | undefined): BountyView {
  const progress = Math.min(def.count, row?.progress ?? 0);
  const claimed = row?.claimed_at !== null && row?.claimed_at !== undefined;
  const complete = progress >= def.count;
  return {
    id: def.id,
    kind: def.kind,
    title: def.title,
    flavour: def.flavour,
    tier: def.tier,
    tierLabel: def.tierLabel,
    worldId: def.worldId,
    worldName: def.worldName,
    enemyId: def.enemyId,
    enemyName: def.enemyName,
    level: def.level,
    count: def.count,
    progress,
    gold: def.gold,
    xp: def.xp,
    claimed,
    complete,
    claimable: complete && !claimed,
    periodEndsAt: def.periodEnd,
  };
}

/**
 * Old rows are pruned when the board is read. The delete is bounded by the
 * character and an age, so calling it twice removes nothing the second time and
 * no background process is needed.
 */
export function pruneBountyProgress(charId: string, now = Date.now()): number {
  return run(
    'DELETE FROM bounty_progress WHERE char_id = ? AND period_start < ?',
    charId,
    now - BOUNTY_PROGRESS_KEEP_MS,
  ).changes;
}

export function bountyBoard(char: Character, now = Date.now()): BountyBoardView {
  pruneBountyProgress(char.id, now);
  const slates = bountySlatesAt(now);
  const dailyRows = progressRows(char.id, bountyDayStart(now));
  const weeklyRows = progressRows(char.id, bountyWeekStart(now));
  const daily = slates.daily.map((def) => viewFor(def, dailyRows.get(def.id)));
  const weekly = slates.weekly.map((def) => viewFor(def, weeklyRows.get(def.id)));
  const claimable = [...daily, ...weekly].filter((entry) => entry.claimable).length;
  return {
    serverNow: now,
    daily,
    weekly,
    dailyEndsAt: bountyDayEnd(now),
    weeklyEndsAt: bountyWeekEnd(now),
    claimable,
    cue:
      claimable > 0
        ? 'A hunt is finished. Take its pay before the board turns over.'
        : 'Kill the named target in its world. The board counts the kill and pays when the count is met.',
  };
}

/**
 * Credit one kill to every hunt that names this enemy in this world. Called from
 * the same transaction that settles the kill, for the solo and the party path.
 * Returns the hunts that moved, so a fight log can name them.
 */
export function recordBountyKill(
  char: Character,
  enemyId: string,
  worldId: string,
  now = Date.now(),
): { title: string; progress: number; count: number }[] {
  const slates = bountySlatesAt(now);
  const moved: { title: string; progress: number; count: number }[] = [];
  for (const def of [...slates.daily, ...slates.weekly]) {
    if (def.worldId !== worldId || def.enemyId !== enemyId) continue;
    const saved = one<ProgressRow>(
      `INSERT INTO bounty_progress
         (id, char_id, period_start, bounty_id, progress, claimed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, NULL, ?, ?)
       ON CONFLICT (char_id, period_start, bounty_id) DO UPDATE SET
         progress = CASE WHEN bounty_progress.progress >= ? THEN bounty_progress.progress
                         ELSE bounty_progress.progress + 1 END,
         updated_at = excluded.updated_at
       RETURNING bounty_id, progress, claimed_at`,
      randomUUID(),
      char.id,
      def.periodStart,
      def.id,
      now,
      now,
      def.count,
    );
    if (saved) moved.push({ title: def.title, progress: Math.min(def.count, saved.progress), count: def.count });
  }
  return moved;
}

export interface BountyClaimResult {
  message: string;
  gold: number;
  xp: number;
  levelUps: number;
  level: number;
  board: BountyBoardView;
}

/** Resolve a bounty id against the two slates that are live right now. */
function currentDef(bountyId: string, now: number): BountyDef | undefined {
  const slates = bountySlatesAt(now);
  return [...slates.daily, ...slates.weekly].find((def) => def.id === bountyId);
}

export function claimBounty(char: Character, bountyId: string, now = Date.now()): BountyClaimResult {
  return tx(() => {
    const def = currentDef(bountyId, now);
    if (!def) throw new HttpError(404, 'That hunt is not on the board.', 'no_bounty');

    const row = one<ProgressRow>(
      'SELECT bounty_id, progress, claimed_at FROM bounty_progress WHERE char_id = ? AND period_start = ? AND bounty_id = ?',
      char.id,
      def.periodStart,
      def.id,
    );
    if (!row) throw new HttpError(409, 'That hunt has no progress yet.', 'bounty_incomplete');
    if (row.claimed_at !== null) throw new HttpError(409, 'That reward was already claimed.', 'bounty_claimed');
    if (row.progress < def.count) {
      throw new HttpError(409, 'The hunt is not finished yet.', 'bounty_incomplete');
    }

    const claimed = run(
      `UPDATE bounty_progress SET claimed_at = ?, updated_at = ?
        WHERE char_id = ? AND period_start = ? AND bounty_id = ?
          AND claimed_at IS NULL AND progress >= ?`,
      now,
      now,
      char.id,
      def.periodStart,
      def.id,
      def.count,
    );
    if (claimed.changes !== 1) throw new HttpError(409, 'That reward was already claimed.', 'bounty_claimed');

    const fresh = loadCharacterOrThrow(char.id);
    grantGold(fresh, def.gold);
    // The board shows one number, so the board pays that number: talent and
    // event multipliers apply to kills, not on top of a fixed bounty.
    const level = grantXp(fresh, def.xp, { applyTalent: false, eventBoost: false, companionBoost: false });
    saveCharacter(fresh);
    // Gold and experience both write one receipt, so a later history view can
    // reconcile every value the claim moved. The ref names the hunt and period.
    run(
      `INSERT INTO player_transactions
         (id, char_id, kind, currency, amount, balance_after, item_template_id, ref_type, ref_id, counterparty_char_id, at)
       VALUES (?, ?, 'reward', 'gold', ?, ?, NULL, 'bounty', ?, NULL, ?)`,
      randomUUID(),
      fresh.id,
      def.gold,
      fresh.gold,
      `${def.id}:${def.periodStart}`,
      now,
    );
    recordXp(fresh.id, level.xpGained, fresh.xp, {
      kind: 'reward',
      refType: 'bounty',
      refId: `${def.id}:${def.periodStart}`,
      at: now,
    });
    audit(fresh.id, 'bounty.claim', {
      bountyId: def.id,
      period: def.periodStart,
      tier: def.tier,
      gold: def.gold,
      xp: def.xp,
      levelUps: level.levelUps,
    });
    const levelNote =
      level.levelUps > 0
        ? ` Level ${fresh.level} reached: ${level.levelUps * 3} attribute point${level.levelUps * 3 === 1 ? '' : 's'} and ${level.levelUps} skill point${level.levelUps === 1 ? '' : 's'} earned.`
        : '';
    return {
      message: `${def.title} claimed: ${def.gold} gold and ${def.xp} experience.${levelNote}`,
      gold: def.gold,
      xp: def.xp,
      levelUps: level.levelUps,
      level: fresh.level,
      board: bountyBoard(fresh, now),
    };
  });
}
