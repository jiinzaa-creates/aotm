/**
 * Achievements: server-side checks, one row per unlock, gold and a title as the
 * reward.
 *
 * Nothing here is claimed by the client. `awardFor` is called by the module that
 * handled the event — a quest turn-in, the last choice of a conversation, a
 * victory, an arena result, a purchase — and it reads the stored data again.
 * A check that has no history to read (first blood, a boss kill) is an `event`
 * check: it only passes when the caller names that event, so opening the panel
 * can never unlock it.
 *
 * The gold is paid through `grantGold`, so it lands in the same balance a quest
 * turn-in pays into, and the title goes into `characters.titles_json`, the list
 * the character sheet already prints. No achievement touches a stat.
 */
import { all, audit, one, run, tx } from '../db.ts';
import {
  ACHIEVEMENTS,
  ACHIEVEMENT_BY_ID,
  ACHIEVEMENT_CATEGORIES,
  type AchievementCategory,
  type AchievementCheck,
  type AchievementDef,
  type AchievementEvent,
} from '../content/achievements.ts';
import { QUESTS } from '../content/quests.ts';
import { DIALOGUES } from '../content/dialogues.ts';
import { LOCATION_BY_ID, WORLDS } from '../content/worlds.ts';
import { COSMETIC_SLOTS } from '../content/cosmetics.ts';
import { passTierFor } from '../content/pass.ts';
import { syncedSeasonPoints } from './pass.ts';
import { seasonIdFor } from '../content/arena.ts';
import type { Character } from '../core.ts';
import { sendToChar } from '../hub.ts';
import { grantGold, loadCharacterOrThrow, safeJson, saveCharacter } from './character.ts';

export interface AchievementProgress {
  have: number;
  need: number;
}

export interface AchievementView {
  id: string;
  name: string;
  desc: string;
  icon: string;
  category: AchievementCategory;
  gold: number;
  title: string | null;
  unlocked: boolean;
  unlockedAt: number | null;
  progress: AchievementProgress;
}

export interface AchievementsView {
  total: number;
  unlocked: number;
  goldEarned: number;
  categories: { id: AchievementCategory; label: string; description: string }[];
  list: AchievementView[];
}

export interface AchievementUnlock {
  id: string;
  name: string;
  gold: number;
  title: string | null;
}

/* --------------------------------------------------------------- context -- */

export interface Context {
  char: Character;
  now: number;
  /** Quest ids turned in, not merely finished. */
  claimed: Set<string>;
  /** dialogueId -> every node the character has stood on. */
  visits: Map<string, Set<string>>;
  /** dialogueId -> flags the character set there. */
  flags: Map<string, Set<string>>;
  worlds: Set<string>;
  cosmeticOwned: Set<string>;
  equippedSlots: Set<string>;
  house: boolean;
  guild: boolean;
  friends: number;
  passPoints: number;
  arenaStreak: number;
  unlocked: Map<string, number>;
}

function contextFor(char: Character, now: number): Context {
  const claimed = new Set(
    all<{ quest_id: string }>("SELECT quest_id FROM quests WHERE char_id = ? AND status = 'claimed'", char.id).map(
      (row) => row.quest_id,
    ),
  );

  const visits = new Map<string, Set<string>>();
  for (const row of all<{ dialogue_id: string; node_id: string }>(
    'SELECT dialogue_id, node_id FROM character_dialogue_visits WHERE character_id = ?',
    char.id,
  )) {
    const set = visits.get(row.dialogue_id) ?? new Set<string>();
    set.add(row.node_id);
    visits.set(row.dialogue_id, set);
  }

  const flags = new Map<string, Set<string>>();
  for (const row of all<{ dialogue_id: string; flags_json: string }>(
    'SELECT dialogue_id, flags_json FROM character_dialogue_state WHERE character_id = ?',
    char.id,
  )) {
    flags.set(row.dialogue_id, new Set(safeJson<string[]>(row.flags_json, [])));
  }

  const worlds = new Set<string>();
  for (const row of all<{ location_id: string }>('SELECT location_id FROM discoveries WHERE char_id = ?', char.id)) {
    const location = LOCATION_BY_ID.get(row.location_id);
    if (location) worlds.add(location.worldId);
  }
  // Standing in a world counts even before a second location there is found.
  worlds.add(char.worldId);

  const cosmeticOwned = new Set(
    all<{ cosmetic_id: string }>('SELECT cosmetic_id FROM cosmetic_owned WHERE user_id = ?', char.userId).map(
      (row) => row.cosmetic_id,
    ),
  );
  const equippedSlots = new Set(
    all<{ slot: string }>('SELECT slot FROM cosmetic_equipped WHERE character_id = ?', char.id).map((row) => row.slot),
  );

  const house = Boolean(one<{ ok: number }>('SELECT 1 AS ok FROM houses WHERE char_id = ?', char.id));
  const guild = Boolean(one<{ ok: number }>('SELECT 1 AS ok FROM guild_members WHERE char_id = ?', char.id));
  const friendRow = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted' AND (requester_char_id = ? OR addressee_char_id = ?)",
    char.id,
    char.id,
  );
  // Season points are synced before they are read: a milestone that just earned a
  // tier must unlock Seasoned at that moment, not on the next pass view.
  const passPoints = syncedSeasonPoints(char, now);
  const streakRow = one<{ streak: number }>(
    'SELECT streak FROM pvp_ratings WHERE char_id = ? AND season = ?',
    char.id,
    seasonIdFor(now),
  );
  const unlocked = new Map(
    all<{ achievement_id: string; unlocked_at: number }>(
      'SELECT achievement_id, unlocked_at FROM character_achievements WHERE character_id = ?',
      char.id,
    ).map((row) => [row.achievement_id, row.unlocked_at]),
  );

  return {
    char,
    now,
    claimed,
    visits,
    flags,
    worlds,
    cosmeticOwned,
    equippedSlots,
    house,
    guild,
    friends: friendRow?.n ?? 0,
    passPoints,
    arenaStreak: streakRow?.streak ?? 0,
    unlocked,
  };
}

/* ------------------------------------------------------------ check maths -- */

/** Prerequisite list per quest, so a chain is read from content, not guessed. */
const PREREQS = new Map<string, string[]>(QUESTS.map((quest) => [quest.id, quest.prereq]));
const WORLD_OF_QUEST = new Map<string, string>(QUESTS.map((quest) => [quest.id, quest.world]));

/** Longest run of claimed quests where each one is the next one's prerequisite. */
function longestClaimedChain(claimed: Set<string>): number {
  const memo = new Map<string, number>();
  const depth = (id: string, guard: Set<string>): number => {
    if (!claimed.has(id)) return 0;
    const done = memo.get(id);
    if (done !== undefined) return done;
    if (guard.has(id)) return 1;
    guard.add(id);
    let best = 0;
    for (const prereq of PREREQS.get(id) ?? []) best = Math.max(best, depth(prereq, guard));
    guard.delete(id);
    const value = best + 1;
    memo.set(id, value);
    return value;
  };
  let longest = 0;
  for (const id of claimed) longest = Math.max(longest, depth(id, new Set()));
  return longest;
}

/** Worlds where a claimed quest follows another claimed quest: a chain was finished there. */
function chainWorlds(claimed: Set<string>): number {
  const worlds = new Set<string>();
  for (const id of claimed) {
    const prereqs = PREREQS.get(id) ?? [];
    if (!prereqs.some((prereq) => claimed.has(prereq))) continue;
    const world = WORLD_OF_QUEST.get(id);
    if (world) worlds.add(world);
  }
  return worlds.size;
}

/** End nodes are the ones with a choice that closes the conversation. */
const END_NODES = new Map<string, Set<string>>(
  DIALOGUES.map((dialogue) => [
    dialogue.id,
    new Set(
      dialogue.nodes.filter((node) => node.choices.some((choice) => choice.nextNodeId === null)).map((node) => node.id),
    ),
  ]),
);

function finishedDialogues(ctx: Context): number {
  let count = 0;
  for (const [dialogueId, nodes] of ctx.visits) {
    const ends = END_NODES.get(dialogueId);
    if (!ends) continue;
    if ([...nodes].some((node) => ends.has(node))) count += 1;
  }
  return count;
}

/** Branches answered inside one tree: visited nodes other than the start node. */
function deepestBranches(ctx: Context): number {
  let best = 0;
  for (const dialogue of DIALOGUES) {
    const visited = ctx.visits.get(dialogue.id);
    if (!visited) continue;
    const branches = [...visited].filter((node) => node !== dialogue.startNodeId).length;
    best = Math.max(best, branches);
  }
  return best;
}

function titleEarned(ctx: Context, title: string): boolean {
  return ctx.char.titles.includes(title);
}

function passTier(ctx: Context): number {
  return passTierFor(ctx.passPoints);
}

/** How far along a data check is. Event checks are 0 or 1. */
export function progressFor(def: AchievementDef, ctx: Context): AchievementProgress {
  const check: AchievementCheck = def.check;
  switch (check.kind) {
    case 'event':
      return { have: ctx.unlocked.has(def.id) ? 1 : 0, need: 1 };
    case 'title':
      return { have: titleEarned(ctx, check.title) ? 1 : 0, need: 1 };
    case 'quest':
      return { have: ctx.claimed.has(check.questId) ? 1 : 0, need: 1 };
    case 'chain':
      return { have: Math.min(check.length, longestClaimedChain(ctx.claimed)), need: check.length };
    case 'chain_worlds':
      return { have: Math.min(check.worlds, chainWorlds(ctx.claimed)), need: check.worlds };
    case 'dialogue_any':
      return { have: Math.min(1, finishedDialogues(ctx)), need: 1 };
    case 'dialogue_branches':
      return { have: Math.min(check.branches, deepestBranches(ctx)), need: check.branches };
    case 'dialogue_all':
      return { have: Math.min(DIALOGUES.length, finishedDialogues(ctx)), need: DIALOGUES.length };
    case 'dialogue_flag':
      return { have: ctx.flags.get(check.dialogueId)?.has(check.flag) ? 1 : 0, need: 1 };
    case 'worlds_all':
      return { have: Math.min(WORLDS.length, ctx.worlds.size), need: WORLDS.length };
    case 'house':
      return { have: ctx.house ? 1 : 0, need: 1 };
    case 'guild':
      return { have: ctx.guild ? 1 : 0, need: 1 };
    case 'friends':
      return { have: Math.min(1, ctx.friends), need: 1 };
    case 'cosmetic_slots':
      return { have: Math.min(COSMETIC_SLOTS.length, ctx.equippedSlots.size), need: COSMETIC_SLOTS.length };
    case 'cosmetics':
      return { have: Math.min(check.count, ctx.cosmeticOwned.size), need: check.count };
    case 'pass_tier':
      return { have: Math.min(check.tier, passTier(ctx)), need: check.tier };
    case 'arena_streak':
      return { have: Math.min(check.streak, Math.max(0, ctx.arenaStreak)), need: check.streak };
    default:
      return { have: 0, need: 1 };
  }
}

function earnedFor(def: AchievementDef, ctx: Context, events: AchievementEvent[]): boolean {
  if (def.check.kind === 'event') return events.includes(def.check.event);
  const progress = progressFor(def, ctx);
  return progress.have >= progress.need;
}

/* ------------------------------------------------------------------ views -- */

function viewOf(def: AchievementDef, ctx: Context): AchievementView {
  const unlockedAt = ctx.unlocked.get(def.id) ?? null;
  return {
    id: def.id,
    name: def.name,
    desc: def.desc,
    icon: def.icon,
    category: def.category,
    gold: def.gold,
    title: def.title ?? null,
    unlocked: unlockedAt !== null,
    unlockedAt,
    progress: progressFor(def, ctx),
  };
}

export function achievementsFor(char: Character, now = Date.now()): AchievementsView {
  const ctx = contextFor(char, now);
  const list = ACHIEVEMENTS.map((def) => viewOf(def, ctx));
  const unlocked = list.filter((entry) => entry.unlocked);
  return {
    total: list.length,
    unlocked: unlocked.length,
    goldEarned: unlocked.reduce((sum, entry) => sum + entry.gold, 0),
    categories: ACHIEVEMENT_CATEGORIES.map((category) => ({ ...category })),
    list,
  };
}

/** One achievement by id, for a panel that only needs the row it just unlocked. */
export function achievementFor(char: Character, id: string, now = Date.now()): AchievementView | null {
  const def = ACHIEVEMENT_BY_ID.get(id);
  if (!def) return null;
  return viewOf(def, contextFor(char, now));
}

/* ---------------------------------------------------------------- granting -- */

/**
 * Grants every achievement that is earned and not yet recorded. Returns the new
 * ones so the caller can add them to its answer. Safe to call more than once: a
 * recorded unlock is never paid twice.
 *
 * `events` names what just happened, so an event check only fires from the code
 * that handled that event.
 */
export function awardFor(charId: string, events: AchievementEvent[] = [], now = Date.now()): AchievementUnlock[] {
  const char = loadCharacterOrThrow(charId);
  const ctx = contextFor(char, now);
  const earned = ACHIEVEMENTS.filter((def) => !ctx.unlocked.has(def.id) && earnedFor(def, ctx, events));
  if (earned.length === 0) return [];

  const unlocks: AchievementUnlock[] = [];
  let titlesChanged = false;

  tx(() => {
    for (const def of earned) {
      const inserted = run(
        `INSERT INTO character_achievements (character_id, achievement_id, unlocked_at)
         VALUES (?, ?, ?)
         ON CONFLICT(character_id, achievement_id) DO NOTHING`,
        char.id,
        def.id,
        now,
      );
      if (inserted.changes === 0) continue;
      grantGold(char, def.gold);
      if (def.title && !char.titles.includes(def.title)) {
        char.titles.push(def.title);
        titlesChanged = true;
      }
      audit(char.id, 'achievement.unlock', { achievementId: def.id, gold: def.gold, title: def.title ?? null });
      unlocks.push({ id: def.id, name: def.name, gold: def.gold, title: def.title ?? null });
    }
    if (titlesChanged) saveCharacter(char);
  });

  for (const unlock of unlocks) {
    // The log line the player sees, whether the panel is open or not.
    sendToChar(char.id, {
      type: 'achievement',
      id: unlock.id,
      name: unlock.name,
      gold: unlock.gold,
      title: unlock.title,
      at: now,
    });
  }
  return unlocks;
}

/** Gold a character earns by unlocking every achievement once. */
export const ACHIEVEMENT_TOTAL_GOLD = ACHIEVEMENTS.reduce((sum, def) => sum + def.gold, 0);

/** Exposed for the content validator: which catalog entries exist by category. */
export function achievementsByCategory(category: AchievementCategory): AchievementDef[] {
  return ACHIEVEMENTS.filter((def) => def.category === category);
}
