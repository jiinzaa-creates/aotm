/**
 * Ambition board content: the goals a player may pin to their own board.
 *
 * A goal is a sentence about something the game already records (a quest, an
 * achievement, a conversation, a pass tier, a faction rank, a guild, a
 * profession counter, a cosmetic or a world) plus the gold it pays once. None of
 * them grants an item, an attribute point or anything bought with money, so a
 * pinned goal cannot make a character stronger than another one at the same
 * level.
 *
 * The `ref` on each goal names what it reads. `server/content/index.ts` uses it
 * at boot to prove the reference exists, and the board uses it to work out what
 * to suggest next. `progress` turns the same reference into a pair of numbers.
 *
 * The definitions live here, in code. The `character_goals` table only records
 * which goals a character pinned and when they finished them, so a later change
 * to this catalog never rewrites a player's history.
 */
import type { Character } from '../core.ts';
import { PASS_TIERS } from './pass.ts';
import { PROFESSION_IDS } from './professions.ts';

export type GoalKind =
  'quest' | 'achievement' | 'dialogue' | 'pass' | 'faction' | 'guild' | 'profession' | 'collection' | 'custom';

export type GoalHorizon = 'short' | 'medium' | 'long';

/**
 * What a goal reads when it works out its progress. `server/game/goals.ts` builds
 * one of these from the stored data before it asks a definition a question, so
 * every goal in a read sees the same snapshot and nothing is read twice.
 */
export interface GoalContext {
  /** Quest ids turned in, not merely finished. */
  claimed: Set<string>;
  /** Achievement ids already unlocked. */
  achievements: Set<string>;
  /** Dialogue ids taken through to an end node. */
  finishedDialogues: Set<string>;
  /** Season points the pass has counted for the current season. */
  passPoints: number;
  factionRep: number;
  factionRank: number;
  /** Null when the character is not in a guild. */
  guild: { level: number; missions: Set<string> } | null;
  professions: Record<string, number>;
  cosmetics: Set<string>;
  worlds: Set<string>;
  titles: string[];
  /** Journeys begun. Read from the character row, never from a client. */
  prestige: number;
}

/**
 * The content a goal names. Every field is checked at boot, so a goal can never
 * point at a quest, an achievement or a tier that no longer exists.
 */
export interface GoalRef {
  /** One quest, or a chain where each quest is the next one's prerequisite. */
  questIds?: string[];
  /** Quests turned in in total, for an open-ended goal. */
  questCount?: number;
  achievementId?: string;
  dialogueId?: string;
  passTier?: number;
  factionRep?: number;
  /** 0-based, as the character row stores it. */
  factionRank?: number;
  guildLevel?: number;
  guildMission?: string;
  professions?: string[];
  cosmetics?: number;
  worlds?: number;
  /** Any title at all. */
  anyTitle?: boolean;
  /** Journeys begun, for the Second Journey goals. */
  prestige?: number;
}

export interface GoalProgress {
  have: number;
  need: number;
}

export interface GoalDef {
  key: string;
  kind: GoalKind;
  name: string;
  desc: string;
  /** A glyph the client already draws. Checked at boot. */
  icon: string;
  horizon: GoalHorizon;
  /** An optional title added to the character's title list. */
  title?: string;
  ref: GoalRef;
  progress: (char: Character, ctx: GoalContext) => GoalProgress;
}

/**
 * Glyph ids a goal may use. They are the same names `web/src/glyphs.tsx`
 * resolves, so a typo fails the boot instead of drawing a blank sigil.
 */
export const GOAL_ICONS = [
  'fist',
  'step',
  'ward',
  'blade',
  'bolt',
  'thread',
  'mask',
  'aura',
  'mend',
  'orb',
  'light',
  'frost',
  'gear',
  'shard',
  'beast',
  'book',
  'coin',
  'phial',
  'home',
  'banner',
  'tower',
  'swords',
  'crown',
  'scroll',
  'world',
  'moth',
  'chest',
] as const;

export const GOAL_KINDS: GoalKind[] = [
  'quest',
  'achievement',
  'dialogue',
  'pass',
  'faction',
  'guild',
  'profession',
  'collection',
  'custom',
];

export const GOAL_PROFESSIONS: readonly string[] = PROFESSION_IDS;

export const GOAL_HORIZONS: { id: GoalHorizon; label: string; description: string }[] = [
  { id: 'short', label: 'Short-term', description: 'A session or two.' },
  { id: 'medium', label: 'Medium-term', description: 'A week of steady play.' },
  { id: 'long', label: 'Long-term', description: 'The work of a season.' },
];

/** Gold a goal pays once, by horizon. Never a stat and never an item. */
export const GOAL_GOLD: Record<GoalHorizon, number> = { short: 50, medium: 150, long: 300 };

/** How many goals a character may pin at the same time. */
export const GOAL_PIN_LIMIT = 6;

/* ---------------------------------------------------------------- helpers -- */

/** One named quest, turned in. */
const quest =
  (questId: string): GoalDef['progress'] =>
  (_char, ctx) => ({ have: ctx.claimed.has(questId) ? 1 : 0, need: 1 });

/** A chain of quests, each one the prerequisite of the next. */
const chain =
  (questIds: string[]): GoalDef['progress'] =>
  (_char, ctx) => ({ have: questIds.filter((id) => ctx.claimed.has(id)).length, need: questIds.length });

/** Quests turned in in total, for the open-ended ones. */
const questCount =
  (count: number): GoalDef['progress'] =>
  (_char, ctx) => ({ have: Math.min(count, ctx.claimed.size), need: count });

const achievement =
  (achievementId: string): GoalDef['progress'] =>
  (_char, ctx) => ({ have: ctx.achievements.has(achievementId) ? 1 : 0, need: 1 });

const dialogue =
  (dialogueId: string): GoalDef['progress'] =>
  (_char, ctx) => ({ have: ctx.finishedDialogues.has(dialogueId) ? 1 : 0, need: 1 });

const anyDialogue: GoalDef['progress'] = (_char, ctx) => ({ have: Math.min(1, ctx.finishedDialogues.size), need: 1 });

/** A pass tier, shown as points toward it so the bar moves with every event. */
const passTier =
  (tier: number): GoalDef['progress'] =>
  (_char, ctx) => {
    const need = PASS_TIERS.find((entry) => entry.tier === tier)?.points ?? 0;
    return { have: Math.min(need, ctx.passPoints), need };
  };

const factionRep =
  (rep: number): GoalDef['progress'] =>
  (_char, ctx) => ({ have: Math.min(rep, ctx.factionRep), need: rep });

/** Faction ranks are stored 0-based, so rank three is the fourth rank. */
const factionRank =
  (rank: number): GoalDef['progress'] =>
  (_char, ctx) => ({ have: Math.min(rank, ctx.factionRank), need: rank });

const guildLevel =
  (level: number): GoalDef['progress'] =>
  (_char, ctx) => ({ have: Math.min(level, ctx.guild?.level ?? 0), need: level });

const guildMission =
  (missionKey: string): GoalDef['progress'] =>
  (_char, ctx) => ({ have: ctx.guild?.missions.has(missionKey) ? 1 : 0, need: 1 });

const profession =
  (keys: string[], count: number): GoalDef['progress'] =>
  (_char, ctx) => ({
    have: Math.min(
      count,
      keys.reduce((sum, key) => sum + (ctx.professions[key] ?? 0), 0),
    ),
    need: count,
  });

const cosmetics =
  (count: number): GoalDef['progress'] =>
  (_char, ctx) => ({ have: Math.min(count, ctx.cosmetics.size), need: count });

const worlds =
  (count: number): GoalDef['progress'] =>
  (_char, ctx) => ({ have: Math.min(count, ctx.worlds.size), need: count });

const anyTitle: GoalDef['progress'] = (_char, ctx) => ({ have: Math.min(1, ctx.titles.length), need: 1 });

/* ---------------------------------------------------------------- catalog -- */

export const GOALS: GoalDef[] = [
  /* -------------------------------------------------------------- short --- */
  {
    key: 'door-one',
    kind: 'quest',
    name: 'Number Nine Thousand',
    desc: 'Finish the Oracle’s first question: stand in the Hall of Instructors.',
    icon: 'step',
    horizon: 'short',
    ref: { questIds: ['first-door-number'] },
    progress: quest('first-door-number'),
  },
  {
    key: 'first-conversation',
    kind: 'dialogue',
    name: 'One Conversation',
    desc: 'Take any quest-giver conversation through to its end.',
    icon: 'book',
    horizon: 'short',
    ref: {},
    progress: anyDialogue,
  },
  {
    key: 'pass-first',
    kind: 'pass',
    name: 'Ember Initiate',
    desc: 'Reach tier 1 of the season pass: 100 points from the milestones the game already counts.',
    icon: 'phial',
    horizon: 'short',
    ref: { passTier: 1 },
    progress: passTier(1),
  },
  {
    key: 'one-cosmetic',
    kind: 'collection',
    name: 'Something to Wear',
    desc: 'Own one cosmetic, from the store or from the pass.',
    icon: 'moth',
    horizon: 'short',
    ref: { cosmetics: 1 },
    progress: cosmetics(1),
  },
  {
    key: 'guild-join',
    kind: 'guild',
    name: 'Sign the Roster',
    desc: 'Join a guild and keep your name on its list.',
    icon: 'tower',
    horizon: 'short',
    ref: { guildLevel: 1 },
    progress: guildLevel(1),
  },
  {
    key: 'first-craft',
    kind: 'profession',
    name: 'First Craft',
    desc: 'Forge or distil one item at a bench.',
    icon: 'gear',
    horizon: 'short',
    ref: { professions: ['smithing', 'alchemy'] },
    progress: profession(['smithing', 'alchemy'], 1),
  },
  {
    key: 'first-catch',
    kind: 'profession',
    name: 'First Catch',
    desc: 'Land one fish at any fishing spot.',
    icon: 'beast',
    horizon: 'short',
    ref: { professions: ['fishing'] },
    progress: profession(['fishing'], 1),
  },
  {
    key: 'three-worlds',
    kind: 'collection',
    name: 'Three Doors',
    desc: 'Set foot in three different worlds.',
    icon: 'world',
    horizon: 'short',
    ref: { worlds: 3 },
    progress: worlds(3),
  },
  {
    key: 'oracle-talk',
    kind: 'dialogue',
    name: 'The Oracle’s Number',
    desc: 'Finish the Oracle’s first conversation in the Crossroads.',
    icon: 'orb',
    horizon: 'short',
    ref: { dialogueId: 'oracle-first-talk' },
    progress: dialogue('oracle-first-talk'),
  },

  /* ------------------------------------------------------------- medium --- */
  {
    key: 'door-chain',
    kind: 'quest',
    name: 'Four Doors Inward',
    desc: 'Finish the Oracle’s first four questions, end to end.',
    icon: 'scroll',
    horizon: 'medium',
    ref: { questIds: ['first-door-number', 'first-door-notes', 'first-door-cost', 'first-door-teeth'] },
    progress: chain(['first-door-number', 'first-door-notes', 'first-door-cost', 'first-door-teeth']),
  },
  {
    key: 'aegis-license',
    kind: 'quest',
    name: 'Licensed',
    desc: 'Follow the Aegis Metro line through to the Licensed title.',
    icon: 'ward',
    horizon: 'medium',
    ref: { questIds: ['aegis-license'] },
    progress: quest('aegis-license'),
  },
  {
    key: 'rows-chain',
    kind: 'quest',
    name: 'Six Rows Down',
    desc: 'Finish the Bell Orchard chain from arrival to the mother.',
    icon: 'beast',
    horizon: 'medium',
    ref: {
      questIds: ['rows-arrival', 'rows-wights', 'rows-iron', 'rows-borers', 'rows-vault', 'rows-mother'],
    },
    progress: chain(['rows-arrival', 'rows-wights', 'rows-iron', 'rows-borers', 'rows-vault', 'rows-mother']),
  },
  {
    key: 'pass-third',
    kind: 'pass',
    name: 'Cinder Fox',
    desc: 'Reach tier 3 of the season pass: 500 points.',
    icon: 'phial',
    horizon: 'medium',
    ref: { passTier: 3 },
    progress: passTier(3),
  },
  {
    key: 'holt-talk',
    kind: 'dialogue',
    name: 'The Instructor',
    desc: 'Finish Holt’s conversation in Aegis Metro.',
    icon: 'book',
    horizon: 'medium',
    ref: { dialogueId: 'holt-first-talk' },
    progress: dialogue('holt-first-talk'),
  },
  {
    key: 'faction-rep-100',
    kind: 'faction',
    name: 'Known to a Faction',
    desc: 'Reach 100 reputation with the faction you carry.',
    icon: 'banner',
    horizon: 'medium',
    ref: { factionRep: 100 },
    progress: factionRep(100),
  },
  {
    key: 'guild-level-2',
    kind: 'guild',
    name: 'A Guild With a Roof',
    desc: 'Raise your guild to level 2 from its missions.',
    icon: 'tower',
    horizon: 'medium',
    ref: { guildLevel: 2 },
    progress: guildLevel(2),
  },
  {
    key: 'guild-war-chest',
    kind: 'guild',
    name: 'War Chest',
    desc: 'Complete the War Chest guild mission: bank 500 gold.',
    icon: 'coin',
    horizon: 'medium',
    ref: { guildMission: 'war-chest' },
    progress: guildMission('war-chest'),
  },
  {
    key: 'five-crafts',
    kind: 'profession',
    name: 'Five Times at the Bench',
    desc: 'Forge or distil five items.',
    icon: 'gear',
    horizon: 'medium',
    ref: { professions: ['smithing', 'alchemy'] },
    progress: profession(['smithing', 'alchemy'], 5),
  },
  {
    key: 'three-cosmetics',
    kind: 'collection',
    name: 'Wardrobe',
    desc: 'Own three cosmetics.',
    icon: 'moth',
    horizon: 'medium',
    ref: { cosmetics: 3 },
    progress: cosmetics(3),
  },
  {
    key: 'ten-quests',
    kind: 'quest',
    name: 'Ten Turned In',
    desc: 'Claim ten quests, in any world.',
    icon: 'book',
    horizon: 'medium',
    ref: { questCount: 10 },
    progress: questCount(10),
  },

  /* --------------------------------------------------------------- long --- */
  {
    key: 'chain-breaker',
    kind: 'achievement',
    name: 'Chain Breaker',
    desc: 'Claim five linked quests end to end, for the achievement of the same name.',
    icon: 'scroll',
    horizon: 'long',
    ref: { achievementId: 'chain-breaker' },
    progress: achievement('chain-breaker'),
  },
  {
    key: 'world-walker',
    kind: 'achievement',
    name: 'World Walker',
    desc: 'Finish a linked chain of quests in five different worlds.',
    icon: 'world',
    horizon: 'long',
    ref: { achievementId: 'world-walker' },
    progress: achievement('world-walker'),
  },
  {
    key: 'ten-worlds',
    kind: 'collection',
    name: 'Far Walker',
    desc: 'Set foot in ten different worlds.',
    icon: 'world',
    horizon: 'long',
    title: 'Far Walker',
    ref: { worlds: 10 },
    progress: worlds(10),
  },
  {
    key: 'pass-fifth',
    kind: 'pass',
    name: 'Archivist Regalia',
    desc: 'Reach tier 5 of the season pass: 1500 points.',
    icon: 'phial',
    horizon: 'long',
    ref: { passTier: 5 },
    progress: passTier(5),
  },
  {
    key: 'guild-level-4',
    kind: 'guild',
    name: 'Pillar of the Hall',
    desc: 'Raise your guild to level 4.',
    icon: 'tower',
    horizon: 'long',
    title: 'Pillar of the Hall',
    ref: { guildLevel: 4 },
    progress: guildLevel(4),
  },
  {
    key: 'faction-rank-3',
    kind: 'faction',
    name: 'Sworn',
    desc: 'Reach the fourth rank of your faction.',
    icon: 'banner',
    horizon: 'long',
    title: 'Sworn',
    ref: { factionRank: 3 },
    progress: factionRank(3),
  },
  {
    key: 'any-title',
    kind: 'custom',
    name: 'Any Title',
    desc: 'Earn any title, from a quest, an achievement or a faction.',
    icon: 'crown',
    horizon: 'long',
    ref: { anyTitle: true },
    progress: anyTitle,
  },
  {
    key: 'second-journey',
    kind: 'custom',
    name: 'The Second Journey',
    desc: 'Begin a new journey at level 50 and keep one permanent keepsake.',
    icon: 'step',
    horizon: 'long',
    ref: { prestige: 1 },
    progress: (char) => ({ have: Math.min(1, char.prestige), need: 1 }),
  },
  {
    key: 'third-journey',
    kind: 'custom',
    name: 'A Third Life',
    desc: 'Begin a third journey at level 50.',
    icon: 'world',
    horizon: 'long',
    ref: { prestige: 2 },
    progress: (char) => ({ have: Math.min(2, char.prestige), need: 2 }),
  },
];

export const GOAL_BY_KEY = new Map(GOALS.map((entry) => [entry.key, entry]));

/** Gold a character earns by finishing every goal on the board once. */
export const GOAL_TOTAL_GOLD = GOALS.reduce((sum, def) => sum + GOAL_GOLD[def.horizon], 0);
