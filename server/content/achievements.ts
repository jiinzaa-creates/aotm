/**
 * Achievements catalog.
 *
 * An achievement is a record, not a mechanic: it pays gold and, where it fits, a
 * title that the existing title list already shows on the character sheet. None
 * of them grants an attribute point, an item that changes a fight or anything
 * bought with real money, so no achievement can make a character stronger than
 * another one at the same level.
 *
 * Every check names data the game already records — a claimed quest, a visited
 * dialogue node, a title, a discovery, a house, a guild, a cosmetic, pass
 * progress, an arena streak — or an event the server reports at the moment it
 * happens (`event`). `server/content/index.ts` refuses to boot on a duplicate id,
 * an id that is not a known glyph, a quest or title that does not exist, a gold
 * reward outside the band, or two achievements that grant the same title.
 */

export type AchievementCategory = 'quests' | 'dialogue' | 'combat' | 'exploration' | 'social' | 'collection';

/**
 * What unlocks an achievement.
 *
 * A `check` is read from stored data: the same value a panel shows as progress.
 * An `event` check has no history to read — first blood cannot be replayed out of
 * the tables — so the module that handles the event names it when it awards.
 */
export type AchievementCheck =
  | { kind: 'event'; event: AchievementEvent }
  | { kind: 'title'; title: string }
  | { kind: 'quest'; questId: string }
  /** Any chain of linked quests of this length, claimed end to end. */
  | { kind: 'chain'; length: number }
  /** Chains finished in this many different worlds. */
  | { kind: 'chain_worlds'; worlds: number }
  | { kind: 'dialogue_any' }
  /** Branches answered inside one tree. */
  | { kind: 'dialogue_branches'; branches: number }
  | { kind: 'dialogue_all' }
  | { kind: 'dialogue_flag'; dialogueId: string; flag: string }
  | { kind: 'worlds_all' }
  | { kind: 'house' }
  | { kind: 'guild' }
  | { kind: 'friends' }
  | { kind: 'cosmetic_slots' }
  | { kind: 'cosmetics'; count: number }
  | { kind: 'pass_tier'; tier: number }
  | { kind: 'arena_streak'; streak: number };

export type AchievementEvent = 'combat_win' | 'boss_win' | 'world_boss';

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  /** A glyph the client already draws. Checked at boot. */
  icon: string;
  category: AchievementCategory;
  /** Gold paid once, on unlock. 50 to 500 by difficulty, never a stat. */
  gold: number;
  /** An optional title added to the character's title list. */
  title?: string;
  check: AchievementCheck;
}

/**
 * Glyph ids this catalog may use. They are the same names `web/src/glyphs.tsx`
 * resolves, so a typo fails the boot instead of drawing a blank sigil.
 */
export const ACHIEVEMENT_ICONS = [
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

export const ACHIEVEMENT_CATEGORIES: { id: AchievementCategory; label: string; description: string }[] = [
  { id: 'quests', label: 'Quests', description: 'The work you were asked to do.' },
  { id: 'dialogue', label: 'Dialogue', description: 'What people told you, and what you asked back.' },
  { id: 'combat', label: 'Combat', description: 'Fights that ended with someone standing.' },
  { id: 'exploration', label: 'Exploration', description: 'Where you have been and what you kept there.' },
  { id: 'social', label: 'Social', description: 'Other people, and the arrangements you make with them.' },
  { id: 'collection', label: 'Collection', description: 'Appearance and the season track. Never power.' },
];

export const ACHIEVEMENTS: AchievementDef[] = [
  /* ---------------------------------------------------------------- quests -- */
  {
    id: 'first-door',
    name: 'First Door',
    desc: 'Finish Farmland With Teeth, the last of the Oracle’s first four answers.',
    icon: 'step',
    category: 'quests',
    gold: 50,
    check: { kind: 'quest', questId: 'first-door-teeth' },
  },
  {
    id: 'chain-breaker',
    name: 'Chain Breaker',
    desc: 'Claim five linked quests end to end, each one the prerequisite of the next.',
    icon: 'scroll',
    category: 'quests',
    gold: 200,
    title: 'Chain Breaker',
    check: { kind: 'chain', length: 5 },
  },
  {
    id: 'licensed',
    name: 'Licensed',
    desc: 'Earn the title Licensed in Aegis Metro.',
    icon: 'ward',
    category: 'quests',
    gold: 100,
    check: { kind: 'title', title: 'Licensed' },
  },
  {
    id: 'heir-apparent',
    name: 'Heir Apparent',
    desc: 'Earn the title Heir Apparent on the Hollow Moon.',
    icon: 'crown',
    category: 'quests',
    gold: 150,
    check: { kind: 'title', title: 'Heir Apparent' },
  },
  {
    id: 'world-walker',
    name: 'World Walker',
    desc: 'Finish a linked chain of quests in five different worlds.',
    icon: 'world',
    category: 'quests',
    gold: 250,
    check: { kind: 'chain_worlds', worlds: 5 },
  },

  /* -------------------------------------------------------------- dialogue -- */
  {
    id: 'first-words',
    name: 'First Words',
    desc: 'Take any conversation through to its end.',
    icon: 'book',
    category: 'dialogue',
    gold: 50,
    check: { kind: 'dialogue_any' },
  },
  {
    id: 'curious',
    name: 'Curious',
    desc: 'Ask all three branches of a single tree.',
    icon: 'scroll',
    category: 'dialogue',
    gold: 100,
    check: { kind: 'dialogue_branches', branches: 3 },
  },
  {
    id: 'fourteen-voices',
    name: 'Fourteen Voices',
    desc: 'Finish every quest-giver tree in the game.',
    icon: 'mask',
    category: 'dialogue',
    gold: 300,
    title: 'Fourteen Voices',
    check: { kind: 'dialogue_all' },
  },
  {
    id: 'the-number',
    name: 'The Number',
    desc: 'Ask the Oracle what your number is.',
    icon: 'orb',
    category: 'dialogue',
    gold: 100,
    check: { kind: 'dialogue_flag', dialogueId: 'oracle-first-talk', flag: 'asked-number' },
  },

  /* ---------------------------------------------------------------- combat -- */
  {
    id: 'first-blood',
    name: 'First Blood',
    desc: 'Win your first fight.',
    icon: 'blade',
    category: 'combat',
    gold: 50,
    check: { kind: 'event', event: 'combat_win' },
  },
  {
    id: 'boss-down',
    name: 'Boss Down',
    desc: 'Defeat a location boss or a raid boss.',
    icon: 'swords',
    category: 'combat',
    gold: 150,
    check: { kind: 'event', event: 'boss_win' },
  },
  {
    id: 'world-boss',
    name: 'World Boss',
    desc: 'Have damage counted on a world boss or rift boss that dies.',
    icon: 'fist',
    category: 'combat',
    gold: 200,
    check: { kind: 'event', event: 'world_boss' },
  },
  {
    id: 'undefeated',
    name: 'Undefeated',
    desc: 'Win five rated arena bouts in a row.',
    icon: 'crown',
    category: 'combat',
    gold: 300,
    title: 'Undefeated',
    check: { kind: 'arena_streak', streak: 5 },
  },

  /* ----------------------------------------------------------- exploration -- */
  {
    id: 'cartographer',
    name: 'Cartographer',
    desc: 'Set foot in every world.',
    icon: 'world',
    category: 'exploration',
    gold: 400,
    title: 'Cartographer',
    check: { kind: 'worlds_all' },
  },
  {
    id: 'homeowner',
    name: 'Homeowner',
    desc: 'Buy a house of your own.',
    icon: 'home',
    category: 'exploration',
    gold: 150,
    check: { kind: 'house' },
  },
  {
    id: 'guilded',
    name: 'Guilded',
    desc: 'Join a guild.',
    icon: 'tower',
    category: 'exploration',
    gold: 100,
    check: { kind: 'guild' },
  },

  /* ------------------------------------------------------- social and looks -- */
  {
    id: 'first-friend',
    name: 'Known by Name',
    desc: 'Accept a friend and keep them on your list.',
    icon: 'thread',
    category: 'social',
    gold: 50,
    check: { kind: 'friends' },
  },
  {
    id: 'dressed',
    name: 'Dressed',
    desc: 'Wear a cosmetic in every slot at the same time.',
    icon: 'moth',
    category: 'collection',
    gold: 200,
    check: { kind: 'cosmetic_slots' },
  },
  {
    id: 'collector',
    name: 'Collector',
    desc: 'Own five cosmetics.',
    icon: 'coin',
    category: 'collection',
    gold: 250,
    check: { kind: 'cosmetics', count: 5 },
  },
  {
    id: 'seasoned',
    name: 'Seasoned',
    desc: 'Reach tier 5 of the season pass.',
    icon: 'phial',
    category: 'collection',
    gold: 500,
    title: 'Seasoned',
    check: { kind: 'pass_tier', tier: 5 },
  },
];

export const ACHIEVEMENT_BY_ID = new Map(ACHIEVEMENTS.map((entry) => [entry.id, entry]));

/** Gold range the validator enforces: enough to notice, never a balance lever. */
export const ACHIEVEMENT_GOLD_MIN = 50;
export const ACHIEVEMENT_GOLD_MAX = 500;
