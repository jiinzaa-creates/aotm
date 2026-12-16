/**
 * First Steps: the first hour, guided.
 *
 * Every step is read from state the game already keeps — a dialogue visit, an
 * achievement row, a claimed quest, a level, a learned art, a worn item, the
 * world the character stands in, one social row. There is no checklist table and
 * no per-step progress: the same rows that made the deed true answer the
 * question "is it done yet".
 *
 * Nothing here pays gold, experience, items or stats. The only honour is the
 * title First Door, granted once when every step is done, and only because the
 * First Door achievement does not already grant that title. The title is granted
 * by `syncFirstSteps`, which is safe to call on every read.
 *
 * Dismissal and panel hints are preferences, not progress. They live in the
 * existing `meta` key-value store under a key that names the character, so no
 * migration is needed and deleting the character leaves no live state behind.
 */
import { all, audit, metaGet, metaSet, one } from '../db.ts';
import { ACHIEVEMENT_BY_ID } from '../content/achievements.ts';
import { LOCATION_BY_ID, NPC_BY_ID } from '../content/worlds.ts';
import { QUEST_BY_ID } from '../content/quests.ts';
import type { Character } from '../core.ts';
import { grantTitle, saveCharacter } from './character.ts';

export type FirstStepId =
  | 'meet-oracle'
  | 'first-fight'
  | 'first-quest'
  | 'level-two'
  | 'first-skill'
  | 'first-equip'
  | 'second-world'
  | 'say-hello';

export interface FirstStep {
  id: FirstStepId;
  label: string;
  hint: string;
  done: boolean;
}

export interface FirstStepsView {
  steps: FirstStep[];
  /** The one highlighted step, or null when every step is done. */
  nextId: FirstStepId | null;
  complete: boolean;
  dismissed: boolean;
  /** The one honour the checklist grants when every step is done. */
  title: string;
}

/**
 * Order matters: it is the order the card highlights. Each hint names one
 * concrete action in one line; the client decides which tab that action opens.
 */
const STEP_DEFS: { id: FirstStepId; label: string; hint: string }[] = [
  {
    id: 'meet-oracle',
    label: 'Meet the Oracle',
    hint: 'Talk to the Oracle once. She stands in Nexus Plaza — take the Return Door from your hub to the Crossroads.',
  },
  { id: 'first-fight', label: 'Win a fight', hint: 'Beat the training construct in the Duel Ring in the Crossroads.' },
  { id: 'first-quest', label: 'Claim a quest', hint: 'Finish one quest and claim its reward.' },
  { id: 'level-two', label: 'Reach level 2', hint: 'Fight or quest until level 2.' },
  {
    id: 'first-skill',
    label: 'Learn a skill',
    hint: 'Spend a skill point at a trainer in Abilities. The Hall of Instructors in the Crossroads teaches every tree.',
  },
  { id: 'first-equip', label: 'Wear something', hint: 'Equip any item in Inventory.' },
  { id: 'second-world', label: 'Step into a second world', hint: 'Walk through a door to another world.' },
  {
    id: 'say-hello',
    label: 'Say hello to someone',
    hint: 'Say hello in chat, join a guild, add a friend, send a letter, or take a mentor.',
  },
];

export const FIRST_STEPS_TITLE = 'First Door';
const COMPLETED_AUDIT_KEY = (charId: string) => `firststeps.completed.${charId}`;
const DISMISSED_KEY = (charId: string) => `firststeps.dismissed.${charId}`;
const HINT_KEY = (charId: string) => `firststeps.hints.${charId}`;
const CURRENT_RULES_KEY = (charId: string) => `firststeps.rules.current.${charId}`;
const SKILL_SPENT_KEY = (charId: string) => `firststeps.skill-spent.${charId}`;
const SAID_HELLO_KEY = (charId: string) => `firststeps.said-hello.${charId}`;

function hasRow(sql: string, ...params: (string | number)[]): boolean {
  return Boolean(one<{ n: number }>(sql, ...params));
}

/** True when any accepted friendship names this character on either side. */
function hasFriend(charId: string): boolean {
  return hasRow(
    `SELECT 1 AS n FROM friendships
      WHERE status = 'accepted' AND (requester_char_id = ? OR addressee_char_id = ?) LIMIT 1`,
    charId,
    charId,
  );
}

/** True when this character has written at least one letter. */
function hasSentLetter(charId: string): boolean {
  return hasRow('SELECT 1 AS n FROM mail WHERE sender_char_id = ? LIMIT 1', charId);
}

/** New characters use the conditions that match the actions the guide asks for. */
export function markFirstStepsRules(charId: string): void {
  if (metaGet(CURRENT_RULES_KEY(charId)) === null) metaSet(CURRENT_RULES_KEY(charId), '1');
}

function usesCurrentRules(charId: string): boolean {
  return metaGet(CURRENT_RULES_KEY(charId)) !== null;
}

/** Durable proof that this character spent a skill point on an art. */
export function markSkillPointSpent(charId: string): void {
  if (metaGet(SKILL_SPENT_KEY(charId)) === null) metaSet(SKILL_SPENT_KEY(charId), String(Date.now()));
}

/** Durable proof that this character said hello in a chat channel. */
export function markSaidHello(charId: string): void {
  if (metaGet(SAID_HELLO_KEY(charId)) === null) metaSet(SAID_HELLO_KEY(charId), String(Date.now()));
}

/** True when this character has a mentor pair that is open or finished. */
function hasMentor(charId: string): boolean {
  return hasRow(
    `SELECT 1 AS n FROM mentorships
      WHERE mentee_char_id = ? AND status IN ('active', 'graduated') LIMIT 1`,
    charId,
  );
}

function inGuild(charId: string): boolean {
  return hasRow('SELECT 1 AS n FROM guild_members WHERE char_id = ? LIMIT 1', charId);
}

/**
 * Every world this character has stood in, read from three durable records:
 * the world they are in now, locations found, and quests taken from a giver in
 * another world. Returning home does not erase the trip.
 */
function worldsVisited(char: Character): Set<string> {
  const worlds = new Set<string>();
  if (char.worldId) worlds.add(char.worldId);
  for (const row of all<{ location_id: string }>('SELECT location_id FROM discoveries WHERE char_id = ?', char.id)) {
    const worldId = LOCATION_BY_ID.get(row.location_id)?.worldId;
    if (worldId) worlds.add(worldId);
  }
  for (const row of all<{ quest_id: string }>('SELECT quest_id FROM quests WHERE char_id = ?', char.id)) {
    const giver = QUEST_BY_ID.get(row.quest_id)?.giver;
    const locationId = giver ? NPC_BY_ID.get(giver)?.locationId : undefined;
    const worldId = locationId ? LOCATION_BY_ID.get(locationId)?.worldId : undefined;
    if (worldId) worlds.add(worldId);
  }
  return worlds;
}

function doneFor(char: Character): Record<FirstStepId, boolean> {
  const currentRules = usesCurrentRules(char.id);
  const visited = worldsVisited(char);
  const skillDone = currentRules
    ? metaGet(SKILL_SPENT_KEY(char.id)) !== null
    : hasRow('SELECT 1 AS n FROM abilities WHERE char_id = ? LIMIT 1', char.id);
  // New characters count the world they came from as the first of the two.
  // Existing characters keep the old signal, so no old step changes by itself.
  const withOrigin = new Set(visited);
  if (char.origin) withOrigin.add(char.origin);
  const secondWorldDone = currentRules
    ? withOrigin.size > 1
    : [...visited].some((worldId) => worldId !== 'crossroads');

  return {
    'meet-oracle': hasRow(
      `SELECT 1 AS n FROM character_dialogue_visits
        WHERE character_id = ? AND dialogue_id = 'oracle-first-talk' LIMIT 1`,
      char.id,
    ),
    // The first blood achievement is the one durable record a won fight leaves.
    'first-fight': hasRow(
      "SELECT 1 AS n FROM character_achievements WHERE character_id = ? AND achievement_id = 'first-blood' LIMIT 1",
      char.id,
    ),
    'first-quest': hasRow("SELECT 1 AS n FROM quests WHERE char_id = ? AND status = 'claimed' LIMIT 1", char.id),
    'level-two': char.level >= 2,
    // New characters start with a background art for free; the guide asks for a
    // skill point spent in Abilities. Existing characters keep the old signal.
    'first-skill': skillDone,
    'first-equip': hasRow('SELECT 1 AS n FROM inventory WHERE char_id = ? AND slot IS NOT NULL LIMIT 1', char.id),
    // New characters must stand in two different worlds, counting the origin.
    // Existing characters keep the earlier signal, which treated any world
    // other than the Crossroads as a second world.
    'second-world': secondWorldDone,
    'say-hello':
      inGuild(char.id) ||
      hasFriend(char.id) ||
      hasSentLetter(char.id) ||
      hasMentor(char.id) ||
      metaGet(SAID_HELLO_KEY(char.id)) !== null,
  };
}

/** The card as the client renders it. Pure: reads state, writes nothing. */
export function firstStepsFor(char: Character): FirstStepsView {
  const done = doneFor(char);
  const steps = STEP_DEFS.map((def) => ({ ...def, done: done[def.id] }));
  const next = steps.find((step) => !step.done);
  return {
    steps,
    nextId: next?.id ?? null,
    complete: steps.every((step) => step.done),
    dismissed: isFirstStepsDismissed(char.id),
    title: FIRST_STEPS_TITLE,
  };
}

/**
 * Grants the one honour the checklist carries, at most once, and writes one
 * audit row when the last step lands. Returns true when the title list changed.
 *
 * The First Door achievement pays gold and no title. If a later content change
 * gives that achievement the title, this grant stands aside rather than hand out
 * a second copy.
 */
export function syncFirstSteps(char: Character): boolean {
  const view = firstStepsFor(char);
  if (!view.complete) return false;
  if (metaGet(COMPLETED_AUDIT_KEY(char.id)) !== null) return false;
  const achievement = ACHIEVEMENT_BY_ID.get('first-door');
  let changed = false;
  if (!achievement?.title && grantTitle(char, FIRST_STEPS_TITLE)) changed = true;
  if (changed) saveCharacter(char);
  metaSet(COMPLETED_AUDIT_KEY(char.id), String(Date.now()));
  // Counts and a fixed title only: no name, no account, no personal data.
  audit(char.id, 'first_steps.completed', { title: FIRST_STEPS_TITLE, steps: view.steps.length });
  return changed;
}

/** One tap, permanent for this character. Returns the card with no shaming line. */
export function dismissFirstSteps(char: Character, now = Date.now()): FirstStepsView {
  if (!isFirstStepsDismissed(char.id)) {
    metaSet(DISMISSED_KEY(char.id), String(now));
    audit(char.id, 'first_steps.dismissed', {});
  }
  return firstStepsFor(char);
}

/**
 * Clears a dismissal. The Oracle calls this when the player asks what to do
 * first, so a dismissed card comes back while steps remain. An empty value is
 * "not dismissed"; the row stays only so the key is never ambiguous.
 */
export function showFirstSteps(charId: string): void {
  if (!isFirstStepsDismissed(charId)) return;
  metaSet(DISMISSED_KEY(charId), '');
}

/** True only when a real dismissal was written for this character. */
export function isFirstStepsDismissed(charId: string): boolean {
  const value = metaGet(DISMISSED_KEY(charId));
  return value !== null && value !== '';
}

/* ------------------------------------------------------------- panel hints -- */

interface HintDef {
  id: string;
  /** True when the system already has a row of the character's own. */
  touched: (char: Character) => boolean;
}

const HINT_DEFS: HintDef[] = [
  {
    id: 'market',
    touched: (char) => hasRow('SELECT 1 AS n FROM market WHERE seller_char_id = ? LIMIT 1', char.id),
  },
  {
    id: 'guild',
    touched: (char) => inGuild(char.id),
  },
  {
    id: 'arena',
    touched: (char) =>
      hasRow(
        'SELECT 1 AS n FROM pvp_matches WHERE attacker_char_id = ? OR defender_char_id = ? LIMIT 1',
        char.id,
        char.id,
      ),
  },
  {
    id: 'housing',
    touched: (char) => hasRow('SELECT 1 AS n FROM houses WHERE char_id = ? LIMIT 1', char.id),
  },
  {
    id: 'bounties',
    touched: (char) => hasRow('SELECT 1 AS n FROM bounty_progress WHERE char_id = ? LIMIT 1', char.id),
  },
  {
    id: 'factions',
    touched: (char) => Boolean(char.faction),
  },
];

function dismissedHints(charId: string): Set<string> {
  const raw = metaGet(HINT_KEY(charId));
  if (!raw) return new Set();
  try {
    const list = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * The hint ids to show: a system the character has never touched, and whose
 * hint they have not dismissed. At most six, one per panel. The wording lives
 * in the client with the panel it describes, so the payload carries no prose.
 */
export function panelHintsFor(char: Character): string[] {
  const dismissed = dismissedHints(char.id);
  return HINT_DEFS.filter((hint) => !dismissed.has(hint.id) && !hint.touched(char)).map((hint) => hint.id);
}

/** Dismisses one hint for this character. Unknown ids change nothing. */
export function dismissPanelHint(charId: string, hintId: string, now = Date.now()): boolean {
  if (!HINT_DEFS.some((hint) => hint.id === hintId)) return false;
  const dismissed = dismissedHints(charId);
  if (dismissed.has(hintId)) return false;
  dismissed.add(hintId);
  metaSet(HINT_KEY(charId), JSON.stringify([...dismissed].sort()));
  audit(charId, 'first_steps.hint_dismissed', { hintId, at: now });
  return true;
}

/* ----------------------------------------------------------------- Oracle -- */

/** The three live systems the Oracle points at once the first hour is over. */
const LIVING_POINTERS = [
  'The first hour is behind you. The Bounty slate still pays for hunts. Open Bounties and take one that names a beast you can beat.',
  'The first hour is behind you. The world rotation moves on its own clock. Open World Map and read which world is open.',
  'The first hour is behind you. The Ambition Board holds a promise you write yourself. Open Ambitions and pin one.',
];

/**
 * What the Oracle says when asked "what should I do first?". It reads the same
 * server view the card reads, so the answer and the highlighted step cannot
 * disagree. When every step is done it turns to a live system instead.
 */
export function oracleFirstStepsLine(char: Character, now = Date.now()): string {
  const view = firstStepsFor(char);
  const next = view.steps.find((step) => step.id === view.nextId);
  if (!view.complete && next) {
    return `${next.label}. ${next.hint} That is the one door in front of you. Come back when it is behind you.`;
  }
  const day = Math.floor(now / 86_400_000);
  return LIVING_POINTERS[day % LIVING_POINTERS.length]!;
}
