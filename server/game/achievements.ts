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
 * the character sheet already prints. A hard record also pays its extras —
 * attribute points, a skill point, or an access — once each, through
 * `character_reward_grant`, so a reward added after an unlock is paid on the next
 * pass and the gold is never paid twice.
 */
import { all, audit, one, run, tx } from '../db.ts';
import { notify } from '../notices.ts';
import {
  ACHIEVEMENTS,
  ACHIEVEMENT_BY_ID,
  ACHIEVEMENT_CATEGORIES,
  rewardLabels,
  rewardLabel,
  type AccessId,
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
import { grantShards } from './shards.ts';
import { seasonIdFor } from '../content/arena.ts';
import type { Character } from '../core.ts';
import { sendToChar } from '../hub.ts';
import {
  grantAttributePoints,
  grantGold,
  grantSkillPoints,
  grantTitle,
  loadCharacterOrThrow,
  safeJson,
  saveCharacter,
  teachAbility,
} from './character.ts';

/** Small Aether Shard trickle per achievement unlock. */
export const ACHIEVEMENT_SHARDS = 5;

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
  /** The extras a hard record pays, in words the panel can print. */
  rewards: { kind: string; label: string; amount: number }[];
  unlocked: boolean;
  unlockedAt: number | null;
  /** Set when the record cannot be earned alone: it needs a guild or a friend. */
  socialNeed: 'guild' | 'friend' | null;
  progress: AchievementProgress;
}

export interface AchievementsView {
  total: number;
  /** Records that can be earned without another player. */
  soloTotal: number;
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
  /** What was paid beside the gold, settled in this same pass. */
  rewards: { kind: string; label: string; amount: number }[];
}

/** One row of `character_access`: an unlock a real gate reads. */
export interface AccessRow {
  access_id: string;
  granted_at: number;
  used_at: number | null;
}

/** True while the access can still be used. A spent one-use access is false. */
export function hasAccess(charId: string, accessId: AccessId): boolean {
  const row = one<AccessRow>(
    'SELECT access_id, granted_at, used_at FROM character_access WHERE character_id = ? AND access_id = ?',
    charId,
    accessId,
  );
  if (!row) return false;
  return accessId === 'free-ability-learn' ? row.used_at === null : true;
}

/** Spends a one-use access. False when it was already spent or never held. */
export function consumeAccess(charId: string, accessId: AccessId, now = Date.now()): boolean {
  const updated = run(
    'UPDATE character_access SET used_at = ? WHERE character_id = ? AND access_id = ? AND used_at IS NULL',
    now,
    charId,
    accessId,
  );
  return updated.changes > 0;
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
  // A quest turned in on an earlier journey still counts: re-running it on a
  // later journey moves the row back to active, but claimed_journey stays set,
  // so no achievement ever regresses.
  const claimed = new Set(
    all<{ quest_id: string }>(
      "SELECT quest_id FROM quests WHERE char_id = ? AND (status = 'claimed' OR claimed_journey IS NOT NULL)",
      char.id,
    ).map((row) => row.quest_id),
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
    case 'prestige':
      return { have: Math.min(check.count, Math.max(0, ctx.char.prestige)), need: check.count };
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

function socialNeedFor(def: AchievementDef): 'guild' | 'friend' | null {
  if (def.check.kind === 'guild') return 'guild';
  if (def.check.kind === 'friends') return 'friend';
  return null;
}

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
    rewards: rewardLabels(def),
    unlocked: unlockedAt !== null,
    unlockedAt,
    socialNeed: socialNeedFor(def),
    progress: progressFor(def, ctx),
  };
}

export function achievementsFor(char: Character, now = Date.now()): AchievementsView {
  const ctx = contextFor(char, now);
  const list = ACHIEVEMENTS.map((def) => viewOf(def, ctx));
  const unlocked = list.filter((entry) => entry.unlocked);
  return {
    total: list.length,
    soloTotal: list.filter((entry) => entry.socialNeed === null).length,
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
 * Pays the extras of one achievement, once each.
 *
 * The ledger row is written first: a key that already exists means that reward
 * was paid, so a second pass changes nothing and a reward added to a record that
 * was unlocked last month is paid exactly once on the next pass. Returns what
 * this call actually handed over.
 */
function grantRewards(
  char: Character,
  def: AchievementDef,
  now: number,
): { kind: string; label: string; amount: number }[] {
  const rewards = def.rewards ?? [];
  const paid: { kind: string; label: string; amount: number }[] = [];
  rewards.forEach((reward, index) => {
    const amount = 'amount' in reward ? reward.amount : 0;
    const inserted = run(
      `INSERT INTO character_reward_grant (character_id, reward_key, kind, amount, granted_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(character_id, reward_key) DO NOTHING`,
      char.id,
      `${def.id}:${index}`,
      reward.kind,
      amount,
      now,
    );
    if (inserted.changes === 0) return;
    switch (reward.kind) {
      case 'attribute_points':
        grantAttributePoints(char, reward.amount);
        break;
      case 'skill_points':
        grantSkillPoints(char, reward.amount);
        break;
      case 'gold':
        grantGold(char, reward.amount, {
          kind: 'reward',
          refType: 'achievement_reward',
          refId: `${def.id}:${index}`,
          at: now,
        });
        break;
      case 'ability':
        teachAbility(char.id, reward.abilityId);
        break;
      case 'access':
        run(
          `INSERT INTO character_access (character_id, access_id, granted_at) VALUES (?, ?, ?)
           ON CONFLICT(character_id, access_id) DO NOTHING`,
          char.id,
          reward.accessId,
          now,
        );
        break;
      case 'title':
        grantTitle(char, reward.title);
        break;
      default:
        break;
    }
    audit(char.id, 'achievement.reward', { achievementId: def.id, kind: reward.kind, index });
    paid.push({ kind: reward.kind, label: rewardLabel(reward), amount });
  });
  return paid;
}

/**
 * Unlocked records whose reward rows are not all written yet, found in one
 * query. A record with no extras never appears, so the common path stays cheap.
 */
function pendingRewards(charId: string): Set<string> {
  const rows = all<{ achievement_id: string; n: number }>(
    `SELECT ca.achievement_id AS achievement_id, COUNT(r.reward_key) AS n
       FROM character_achievements ca
       LEFT JOIN character_reward_grant r
         ON r.character_id = ca.character_id
        AND r.reward_key LIKE ca.achievement_id || ':%'
      WHERE ca.character_id = ?
      GROUP BY ca.achievement_id`,
    charId,
  );
  const pending = new Set<string>();
  for (const row of rows) {
    const def = ACHIEVEMENT_BY_ID.get(row.achievement_id);
    if (!def) continue;
    if (row.n < (def.rewards ?? []).length) pending.add(row.achievement_id);
  }
  return pending;
}

/** The log line the player sees, whether the panel is open or not. */
function announce(charId: string, unlock: AchievementUnlock, now: number): void {
  sendToChar(charId, {
    type: 'achievement',
    id: unlock.id,
    name: unlock.name,
    gold: unlock.gold,
    title: unlock.title,
    rewards: unlock.rewards,
    at: now,
  });
  // One row per achievement, forever: a settled reward and a fresh unlock name
  // the same record, and the key is that record.
  notify(
    charId,
    'achievement',
    { name: unlock.name, gold: unlock.gold, title: unlock.title },
    { dedupeKey: `achievement:${unlock.id}` },
  );
}

/**
 * Grants every achievement that is earned and not yet recorded, and settles any
 * reward an older unlock still owes. Returns the newly unlocked records so the
 * caller can add them to its answer. Safe to call more than once: a recorded
 * unlock is never paid twice and the gold never rides along with an extra.
 *
 * `events` names what just happened, so an event check only fires from the code
 * that handled that event.
 */
export function awardFor(charId: string, events: AchievementEvent[] = [], now = Date.now()): AchievementUnlock[] {
  const char = loadCharacterOrThrow(charId);
  const ctx = contextFor(char, now);
  const earned = ACHIEVEMENTS.filter((def) => !ctx.unlocked.has(def.id) && earnedFor(def, ctx, events));
  const owed = pendingRewards(char.id);
  if (earned.length === 0 && owed.size === 0) return [];

  const unlocks: AchievementUnlock[] = [];
  const settled: AchievementUnlock[] = [];

  tx(() => {
    let changed = false;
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
      grantGold(char, def.gold, { kind: 'reward', refType: 'achievement', refId: def.id, at: now });
      // Aether Shards trickle in from achievements too, once per record.
      grantShards(char.userId, ACHIEVEMENT_SHARDS, {
        reason: 'achievement',
        refType: 'achievement',
        refId: def.id,
        idempotencyKey: `achievement:${char.userId}:${def.id}`,
        now,
      });
      if (def.title && grantTitle(char, def.title)) changed = true;
      audit(char.id, 'achievement.unlock', { achievementId: def.id, gold: def.gold, title: def.title ?? null, shards: ACHIEVEMENT_SHARDS });
      const unlock: AchievementUnlock = {
        id: def.id,
        name: def.name,
        gold: def.gold,
        title: def.title ?? null,
        rewards: [],
      };
      unlocks.push(unlock);
      settled.push(unlock);
      changed = true;
    }

    // Every record touched by this call, old or new, has its extras settled now.
    const touched = new Set<string>([...earned.map((def) => def.id), ...owed]);
    for (const def of ACHIEVEMENTS) {
      if (!touched.has(def.id)) continue;
      const paid = grantRewards(char, def, now);
      if (paid.length === 0) continue;
      changed = true;
      const target = settled.find((entry) => entry.id === def.id);
      if (target) target.rewards.push(...paid);
      else settled.push({ id: def.id, name: def.name, gold: 0, title: null, rewards: paid });
    }
    if (changed) saveCharacter(char);
  });

  for (const unlock of settled) announce(char.id, unlock, now);
  return unlocks;
}

/**
 * Pays what an older unlock still owes without waiting for an event. Called once
 * per app load, so a reward added after an unlock reaches the account on the next
 * sign-in and is announced the same way a fresh unlock is.
 */
export function syncAchievementRewards(charId: string, now = Date.now()): void {
  const owed = pendingRewards(charId);
  if (owed.size === 0) return;
  const char = loadCharacterOrThrow(charId);
  const settled: AchievementUnlock[] = [];
  tx(() => {
    for (const id of owed) {
      const def = ACHIEVEMENT_BY_ID.get(id);
      if (!def) continue;
      const paid = grantRewards(char, def, now);
      if (paid.length > 0) settled.push({ id: def.id, name: def.name, gold: 0, title: null, rewards: paid });
    }
    if (settled.length > 0) saveCharacter(char);
  });
  for (const unlock of settled) announce(charId, unlock, now);
}

/** Gold a character earns by unlocking every achievement once. */
export const ACHIEVEMENT_TOTAL_GOLD = ACHIEVEMENTS.reduce((sum, def) => sum + def.gold, 0);

/** Exposed for the content validator: which catalog entries exist by category. */
export function achievementsByCategory(category: AchievementCategory): AchievementDef[] {
  return ACHIEVEMENTS.filter((def) => def.category === category);
}
