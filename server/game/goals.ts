/**
 * The ambition board: goals a character pins to their own sheet.
 *
 * Nothing here is tracked separately. Every number is read from a table the game
 * already writes — quests, achievements, dialogue visits, season points, faction
 * reputation, guild missions, profession counters, cosmetics and discoveries —
 * so a goal can never disagree with the panel that owns that data.
 *
 * Pinning is the only thing the player decides. The server decides the rest: a
 * goal completes when its stored progress reaches its need, the completion is
 * written once, the gold is paid once and the log line is sent once. A client
 * that asks for the board again gets the same answer and no second payment.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { notify } from '../notices.ts';
import {
  GOALS,
  GOAL_BY_KEY,
  GOAL_GOLD,
  GOAL_PIN_LIMIT,
  type GoalContext,
  type GoalDef,
  type GoalHorizon,
} from '../content/goals.ts';
import { QUESTS } from '../content/quests.ts';
import { DIALOGUES } from '../content/dialogues.ts';
import { LOCATION_BY_ID } from '../content/worlds.ts';
import { passSeasonId } from '../content/pass.ts';
import { guildLevelFor } from '../content/guilds.ts';
import type { Character } from '../core.ts';
import { HttpError } from '../http.ts';
import { sendToChar } from '../hub.ts';
import { grantGold, loadCharacterOrThrow, saveCharacter } from './character.ts';
import { awardFor } from './achievements.ts';

/** How many goals one character may hold at the same time. */
export const MAX_PINNED_GOALS = GOAL_PIN_LIMIT;

export interface GoalProgress {
  have: number;
  need: number;
}

export interface GoalRow {
  key: string;
  kind: string;
  name: string;
  desc: string;
  icon: string;
  horizon: GoalHorizon;
  gold: number;
  title: string | null;
  /** True when the goal reads guild state and cannot be finished without a guild. */
  needsGuild: boolean;
  progress: GoalProgress;
  pinned: boolean;
  completed: boolean;
  completedAt: number | null;
  suggested: boolean;
}

export interface GoalsView {
  pinned: GoalRow[];
  short: GoalRow[];
  medium: GoalRow[];
  long: GoalRow[];
  suggested: GoalRow[];
  completed: GoalRow[];
  best: { label: string; value: string }[];
  counts: { pinned: number; max: number; completed: number; total: number; soloTotal: number };
  goldEarned: number;
}

export interface GoalUnlock {
  key: string;
  name: string;
  gold: number;
}

interface PinRow {
  goal_key: string;
  kind: string;
  created_at: number;
  completed_at: number | null;
}

/* ---------------------------------------------------------------- context -- */

/** End nodes are the ones with a choice that closes the conversation. */
const END_NODES = new Map<string, Set<string>>(
  DIALOGUES.map((dialogue) => [
    dialogue.id,
    new Set(
      dialogue.nodes.filter((node) => node.choices.some((choice) => choice.nextNodeId === null)).map((node) => node.id),
    ),
  ]),
);

const QUEST_PREREQS = new Map<string, string[]>(QUESTS.map((quest) => [quest.id, quest.prereq]));

function contextFor(char: Character, now: number): GoalContext {
  const claimed = new Set(
    all<{ quest_id: string }>(
      "SELECT quest_id FROM quests WHERE char_id = ? AND (status = 'claimed' OR claimed_journey IS NOT NULL)",
      char.id,
    ).map((row) => row.quest_id),
  );
  const achievements = new Set(
    all<{ achievement_id: string }>(
      'SELECT achievement_id FROM character_achievements WHERE character_id = ?',
      char.id,
    ).map((row) => row.achievement_id),
  );

  const finishedDialogues = new Set<string>();
  for (const row of all<{ dialogue_id: string; node_id: string }>(
    'SELECT dialogue_id, node_id FROM character_dialogue_visits WHERE character_id = ?',
    char.id,
  )) {
    if (END_NODES.get(row.dialogue_id)?.has(row.node_id)) finishedDialogues.add(row.dialogue_id);
  }

  const passRow = one<{ points: number }>(
    'SELECT points FROM season_progress WHERE user_id = ? AND season_id = ?',
    char.userId,
    passSeasonId(now),
  );

  const guildRow = one<{ id: string; xp: number }>(
    'SELECT g.id, g.xp FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.char_id = ?',
    char.id,
  );
  const guild = guildRow
    ? {
        level: guildLevelFor(guildRow.xp).level,
        missions: new Set(
          all<{ mission_key: string }>(
            "SELECT mission_key FROM guild_missions WHERE guild_id = ? AND status = 'complete'",
            guildRow.id,
          ).map((row) => row.mission_key),
        ),
      }
    : null;

  const cosmeticOwned = new Set(
    all<{ cosmetic_id: string }>('SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ?', char.userId).map(
      (row) => row.cosmetic_id,
    ),
  );

  const worlds = new Set<string>();
  for (const row of all<{ location_id: string }>('SELECT location_id FROM discoveries WHERE char_id = ?', char.id)) {
    const location = LOCATION_BY_ID.get(row.location_id);
    if (location) worlds.add(location.worldId);
  }
  // Standing in a world counts even before a second location there is found.
  worlds.add(char.worldId);

  return {
    claimed,
    achievements,
    finishedDialogues,
    passPoints: passRow?.points ?? 0,
    factionRep: char.factionRep,
    factionRank: char.factionRank,
    guild,
    professions: char.professions,
    cosmetics: cosmeticOwned,
    worlds,
    titles: char.titles,
    prestige: char.prestige,
  };
}

/* ------------------------------------------------------------------ rows --- */

function progressOf(def: GoalDef, char: Character, ctx: GoalContext): GoalProgress {
  const raw = def.progress(char, ctx);
  const need = Math.max(1, Math.floor(raw.need));
  return { have: Math.max(0, Math.min(need, Math.floor(raw.have))), need };
}

function rowOf(def: GoalDef, ctx: GoalContext, char: Character, pin: PinRow | undefined): GoalRow {
  const progress = progressOf(def, char, ctx);
  const completedAt = pin?.completed_at ?? null;
  return {
    key: def.key,
    kind: def.kind,
    name: def.name,
    desc: def.desc,
    icon: def.icon,
    horizon: def.horizon,
    gold: GOAL_GOLD[def.horizon],
    title: def.title ?? null,
    needsGuild: def.kind === 'guild',
    progress,
    pinned: Boolean(pin) && completedAt === null,
    completed: completedAt !== null,
    completedAt,
    suggested: false,
  };
}

/* ------------------------------------------------------------- completing -- */

/**
 * Records every pinned goal whose progress reached its need, pays its gold, adds
 * its title and says so in the log. Safe to call on every read: the update only
 * touches a row with no completion time, so a second read pays nothing.
 *
 * A goal that names an achievement runs the achievement path afterwards, which is
 * where that achievement's own gold and title come from. Both pay their own way,
 * so neither is paid twice.
 */
function settle(char: Character, ctx: GoalContext, pins: Map<string, PinRow>, now: number): GoalUnlock[] {
  const due: GoalDef[] = [];
  for (const [key, pin] of pins) {
    if (pin.completed_at !== null) continue;
    const def = GOAL_BY_KEY.get(key);
    if (!def) continue;
    const progress = progressOf(def, char, ctx);
    if (progress.have >= progress.need) due.push(def);
  }
  if (due.length === 0) return [];

  const unlocks: GoalUnlock[] = [];
  let titlesChanged = false;
  tx(() => {
    for (const def of due) {
      const gold = GOAL_GOLD[def.horizon];
      const written = run(
        'UPDATE character_goals SET completed_at = ? WHERE character_id = ? AND goal_key = ? AND completed_at IS NULL',
        now,
        char.id,
        def.key,
      );
      if (written.changes === 0) continue;
      grantGold(char, gold);
      if (def.title && !char.titles.includes(def.title)) {
        char.titles.push(def.title);
        titlesChanged = true;
      }
      audit(char.id, 'goal.complete', { goalKey: def.key, gold, title: def.title ?? null });
      unlocks.push({ key: def.key, name: def.name, gold });
    }
    if (titlesChanged) saveCharacter(char);
  });

  if (unlocks.length === 0) return [];

  for (const unlock of unlocks) {
    sendToChar(char.id, { type: 'goal', key: unlock.key, name: unlock.name, gold: unlock.gold, at: now });
    // A goal settles once, so its notice is keyed by the goal itself.
    notify(
      char.id,
      'ambition_settled',
      { name: unlock.name, gold: unlock.gold },
      { dedupeKey: `ambition:${unlock.key}` },
    );
  }
  // The achievement path reads its own data and pays its own reward, once.
  awardFor(char.id, [], now);
  return unlocks;
}

/* ---------------------------------------------------------------- suggests -- */

/**
 * How ready a goal looks right now. A quest whose prerequisites are all claimed
 * is next in line, so it beats a quest further down the chain; otherwise the
 * answer is how far along the bar already is.
 */
function readiness(def: GoalDef, row: GoalRow, ctx: GoalContext): number {
  const ratio = row.progress.need > 0 ? row.progress.have / row.progress.need : 0;
  if (def.ref.questIds && def.ref.questIds.length > 0) {
    const next = def.ref.questIds.find((id) => !ctx.claimed.has(id));
    if (!next) return ratio;
    const prereqs = QUEST_PREREQS.get(next) ?? [];
    return prereqs.every((id) => ctx.claimed.has(id)) ? 1 + ratio : ratio;
  }
  if (def.ref.dialogueId) {
    const done = ctx.finishedDialogues.has(def.ref.dialogueId) ? 1 : 0;
    return done >= 1 ? ratio : 0.5 + ratio;
  }
  if (def.ref.passTier !== undefined) {
    return ctx.passPoints < row.progress.need ? 0.5 + ratio : ratio;
  }
  if (def.ref.factionRep !== undefined) {
    return ctx.factionRep >= row.progress.need ? ratio : 0.4 + ratio;
  }
  return ratio;
}

function suggestionOrder(rows: GoalRow[], ctx: GoalContext): GoalRow[] {
  const candidates = rows.filter((row) => !row.pinned && !row.completed && row.progress.have < row.progress.need);
  const scored = candidates.map((row) => {
    const def = GOAL_BY_KEY.get(row.key)!;
    return { row, score: readiness(def, row, ctx) };
  });
  scored.sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name));

  // One goal per kind first, so five suggestions are five different doors.
  const picked: GoalRow[] = [];
  const kinds = new Set<string>();
  for (const entry of scored) {
    if (picked.length >= 5) break;
    if (kinds.has(entry.row.kind)) continue;
    kinds.add(entry.row.kind);
    picked.push(entry.row);
  }
  for (const entry of scored) {
    if (picked.length >= 5) break;
    if (picked.includes(entry.row)) continue;
    picked.push(entry.row);
  }
  return picked;
}

/* ------------------------------------------------------------------ views -- */

function pinsFor(charId: string): Map<string, PinRow> {
  return new Map(
    all<PinRow>(
      'SELECT goal_key, kind, created_at, completed_at FROM character_goals WHERE character_id = ?',
      charId,
    ).map((row) => [row.goal_key, row]),
  );
}

/** Longest daily streak on record for this character, or zero. */
function streakOf(charId: string): number {
  return one<{ streak: number }>('SELECT streak FROM character_daily WHERE character_id = ?', charId)?.streak ?? 0;
}

/** The best arena rating the character ever reached, across every season. */
function bestRating(charId: string): number {
  return (
    one<{ best: number | null }>('SELECT MAX(rating) AS best FROM pvp_ratings WHERE char_id = ?', charId)?.best ?? 0
  );
}

/**
 * Builds the board from stored state. This function never pays: only `goalsFor`
 * settles, so a pin or an unpin can hand back a fresh board without granting
 * anything. A goal already at its target shows as pinned and unfinished here,
 * and pays on the next board read.
 */
function buildView(char: Character, ctx: GoalContext, pins: Map<string, PinRow>): GoalsView {
  const rows = GOALS.map((def) => rowOf(def, ctx, char, pins.get(def.key)));
  const suggested = suggestionOrder(rows, ctx);
  const suggestedKeys = new Set(suggested.map((row) => row.key));

  const ordered = rows
    .map((row) => (suggestedKeys.has(row.key) ? { ...row, suggested: true } : row))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return b.progress.have / b.progress.need - a.progress.have / a.progress.need || a.name.localeCompare(b.name);
    });

  const completed = rows
    .filter((row) => row.completed)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0) || a.name.localeCompare(b.name));

  return {
    pinned: ordered.filter((row) => row.pinned),
    short: ordered.filter((row) => row.horizon === 'short'),
    medium: ordered.filter((row) => row.horizon === 'medium'),
    long: ordered.filter((row) => row.horizon === 'long'),
    suggested: suggested.map((row) => ({ ...row, suggested: true })),
    completed,
    best: [
      { label: 'Best arena rating', value: String(bestRating(char.id)) },
      { label: 'Streak now', value: `${streakOf(char.id)} day${streakOf(char.id) === 1 ? '' : 's'}` },
      { label: 'Worlds visited', value: String(ctx.worlds.size) },
      { label: 'Quests claimed', value: String(ctx.claimed.size) },
    ],
    counts: {
      pinned: rows.filter((row) => row.pinned).length,
      max: MAX_PINNED_GOALS,
      completed: completed.length,
      total: rows.length,
      soloTotal: rows.filter((row) => !row.needsGuild).length,
    },
    goldEarned: completed.reduce((sum, row) => sum + row.gold, 0),
  };
}

/**
 * The board, and the only place a goal is paid. Reading settles every pinned
 * goal whose progress reached its need, so one read can complete a goal that was
 * pinned earlier and a second read pays nothing.
 */
export function goalsFor(char: Character, now = Date.now()): GoalsView {
  const ctx = contextFor(char, now);
  let pins = pinsFor(char.id);
  const settled = settle(char, ctx, pins, now);
  // A completion written in this call is not in the map read before it, so the
  // rows are read again whenever anything was paid.
  if (settled.length > 0) pins = pinsFor(char.id);
  return buildView(char, ctx, pins);
}

/** The one line the character sheet shows for the next unfinished pinned goal. */
export function goalCue(char: Character, now = Date.now()): string | null {
  const ctx = contextFor(char, now);
  const pins = pinsFor(char.id);
  const open = [...pins.values()].filter((pin) => pin.completed_at === null);
  if (open.length === 0) return null;
  open.sort((a, b) => a.created_at - b.created_at);
  const def = GOAL_BY_KEY.get(open[0]!.goal_key);
  if (!def) return null;
  const progress = progressOf(def, char, ctx);
  return `${def.name} (${progress.have}/${progress.need})`;
}

/* ------------------------------------------------------------------ writes -- */

export function pinGoal(
  charId: string,
  goalKey: string,
  now = Date.now(),
): { view: GoalsView; message: string; character: Character } {
  const def = GOAL_BY_KEY.get(goalKey);
  if (!def) throw new HttpError(404, 'No goal answers to that name.', 'no_goal');

  tx(() => {
    const existing = one<PinRow>(
      'SELECT goal_key, kind, created_at, completed_at FROM character_goals WHERE character_id = ? AND goal_key = ?',
      charId,
      goalKey,
    );
    if (existing && existing.completed_at !== null) {
      throw new HttpError(400, 'You already finished that one.', 'already_completed');
    }
    if (existing) return;
    const open = one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM character_goals WHERE character_id = ? AND completed_at IS NULL',
      charId,
    );
    if ((open?.n ?? 0) >= MAX_PINNED_GOALS) {
      throw new HttpError(400, 'You can pin six goals at once. Unpin one first.', 'pin_limit');
    }
    run(
      'INSERT INTO character_goals (character_id, goal_key, kind, created_at) VALUES (?, ?, ?, ?)\n       ON CONFLICT(character_id, goal_key) DO NOTHING',
      charId,
      def.key,
      def.kind,
      now,
    );
  });

  // A pin records the choice and nothing else: the board is built without
  // settling, so even a goal that is already at its target pays on the next read.
  const char = loadCharacterOrThrow(charId);
  const view = buildView(char, contextFor(char, now), pinsFor(charId));
  return { view, message: `Pinned ${def.name}.`, character: char };
}

export function unpinGoal(
  charId: string,
  goalKey: string,
  now = Date.now(),
): { view: GoalsView; message: string; character: Character } {
  const def = GOAL_BY_KEY.get(goalKey);
  if (!def) throw new HttpError(404, 'No goal answers to that name.', 'no_goal');

  tx(() => {
    const existing = one<PinRow>(
      'SELECT goal_key, kind, created_at, completed_at FROM character_goals WHERE character_id = ? AND goal_key = ?',
      charId,
      goalKey,
    );
    if (!existing) throw new HttpError(400, 'That goal is not on your board.', 'not_pinned');
    if (existing.completed_at !== null) {
      throw new HttpError(400, 'That one is finished and stays on your record.', 'already_completed');
    }
    run('DELETE FROM character_goals WHERE character_id = ? AND goal_key = ?', charId, goalKey);
  });

  // Unpinning pays nothing either: the board is read, not settled.
  const charAfter = loadCharacterOrThrow(charId);
  const view = buildView(charAfter, contextFor(charAfter, now), pinsFor(charId));
  return { view, message: `Unpinned ${def.name}.`, character: charAfter };
}
