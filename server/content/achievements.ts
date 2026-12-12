/**
 * Achievements catalog.
 *
 * An achievement pays gold, and a hard one also pays something that makes the
 * character stronger: attribute points, a skill point, or access to a thing the
 * game already gates (half-price travel, an extra housing slot, a free ability).
 * The owner asked for exactly that: a hard record should be worth getting. The
 * whole catalog is capped at ten attribute points — three level-ups spread over
 * the twenty records — so an achievement never replaces levelling. None of them
 * grants an item, experience or anything bought with real money.
 *
 * Every check names data the game already records — a claimed quest, a visited
 * dialogue node, a title, a discovery, a house, a guild, a cosmetic, pass
 * progress, an arena streak — or an event the server reports at the moment it
 * happens (`event`). `server/content/index.ts` refuses to boot on a duplicate id,
 * an id that is not a known glyph, a quest or title that does not exist, a gold
 * reward outside the band, or two achievements that grant the same title.
 */

import { ABILITY_BY_ID } from './abilities.ts';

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
  | { kind: 'arena_streak'; streak: number }
  /** Journeys begun. Paid in gold and a title only, never an attribute point. */
  | { kind: 'prestige'; count: number };

export type AchievementEvent = 'combat_win' | 'boss_win' | 'world_boss';

/**
 * An access is a real gate the game already enforces, unlocked once and read
 * from `character_access`. Nothing here bypasses a world cadence window.
 */
export type AccessId = 'wayfarer' | 'extra-decor-slot' | 'free-ability-learn';

export const ACCESS_LABELS: Record<AccessId, string> = {
  wayfarer: 'Wayfarer: travel costs half the stamina',
  'extra-decor-slot': 'One extra housing slot',
  'free-ability-learn': 'One free ability learn',
};

/**
 * One thing an achievement hands over. Gold is the base `gold` field and is not
 * repeated here; these are the extras a hard record adds.
 */
export type AchievementReward =
  | { kind: 'attribute_points'; amount: number }
  | { kind: 'skill_points'; amount: number }
  | { kind: 'ability'; abilityId: string }
  | { kind: 'access'; accessId: AccessId }
  | { kind: 'gold'; amount: number }
  | { kind: 'title'; title: string };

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
  /** Extra rewards for a hard record. Paid once, beside the gold. */
  rewards?: AchievementReward[];
  check: AchievementCheck;
}

/** The plain words a panel and a toast use for one reward. */
export function rewardLabel(reward: AchievementReward): string {
  switch (reward.kind) {
    case 'attribute_points':
      return `+${reward.amount} attribute point${reward.amount === 1 ? '' : 's'}`;
    case 'skill_points':
      return `+${reward.amount} skill point${reward.amount === 1 ? '' : 's'}`;
    case 'ability':
      return `Learns ${reward.abilityId}`;
    case 'access':
      return ACCESS_LABELS[reward.accessId];
    case 'gold':
      return `+${reward.amount} gold`;
    case 'title':
      return `Title: ${reward.title}`;
    default:
      return 'Reward';
  }
}

/** Every reward of one achievement, in the words the client shows. */
export function rewardLabels(entry: AchievementDef): { kind: string; label: string; amount: number }[] {
  return (entry.rewards ?? []).map((reward) => ({
    kind: reward.kind,
    label: rewardLabel(reward),
    amount: 'amount' in reward ? reward.amount : 0,
  }));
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
    rewards: [{ kind: 'attribute_points', amount: 1 }],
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
    rewards: [{ kind: 'attribute_points', amount: 1 }],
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
    rewards: [{ kind: 'attribute_points', amount: 1 }],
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
    rewards: [{ kind: 'attribute_points', amount: 2 }],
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
    rewards: [
      { kind: 'attribute_points', amount: 2 },
      { kind: 'access', accessId: 'wayfarer' },
    ],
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
    rewards: [{ kind: 'access', accessId: 'extra-decor-slot' }],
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
    rewards: [
      { kind: 'skill_points', amount: 1 },
      { kind: 'access', accessId: 'free-ability-learn' },
    ],
    check: { kind: 'pass_tier', tier: 5 },
  },

  /* ----------------------------------------------------------- the journey -- */
  // Prestige pays gold and a title only. The ten-point attribute cap is law, so
  // a journey never hands out the currency that makes a character stronger.
  {
    id: 'second-journey',
    name: 'The Second Journey',
    desc: 'Begin a new journey at level 50.',
    icon: 'step',
    category: 'exploration',
    gold: 250,
    title: 'The Returned',
    check: { kind: 'prestige', count: 1 },
  },
  {
    id: 'keeper-of-lives',
    name: 'Keeper of Lives',
    desc: 'Begin a third journey.',
    icon: 'crown',
    category: 'exploration',
    gold: 350,
    title: 'Keeper of Lives',
    check: { kind: 'prestige', count: 2 },
  },
];

export const ACHIEVEMENT_BY_ID = new Map(ACHIEVEMENTS.map((entry) => [entry.id, entry]));

/** Gold range the validator enforces: enough to notice, never a balance lever. */
export const ACHIEVEMENT_GOLD_MIN = 50;
export const ACHIEVEMENT_GOLD_MAX = 500;

/**
 * Hard cap on the power the whole catalog can hand out. Levelling gives three
 * attribute points per level, so ten across twenty records is about three levels
 * and can never replace playing. `validateContent()` and the tests both check it.
 */
export const ACHIEVEMENT_ATTRIBUTE_POINT_CAP = 10;

/** Total attribute points the catalog pays once everything is unlocked. */
export const ACHIEVEMENT_TOTAL_ATTRIBUTE_POINTS = ACHIEVEMENTS.reduce(
  (sum, entry) =>
    sum +
    (entry.rewards ?? []).reduce(
      (inner, reward) => inner + (reward.kind === 'attribute_points' ? reward.amount : 0),
      0,
    ),
  0,
);

/**
 * Boot checks for the reward extras. Returns plain error strings, the shape
 * `validateContent()` collects. A reward may only name something that exists and
 * may not repeat an access or an ability inside one record.
 */
export function achievementRewardErrors(): string[] {
  const errors: string[] = [];
  for (const entry of ACHIEVEMENTS) {
    const seenAccess = new Set<string>();
    const seenAbility = new Set<string>();
    for (const reward of entry.rewards ?? []) {
      switch (reward.kind) {
        case 'attribute_points':
        case 'skill_points':
        case 'gold':
          if (!Number.isInteger(reward.amount) || reward.amount <= 0) {
            errors.push(`Achievement ${entry.id} has a ${reward.kind} reward that is not a positive number`);
          }
          break;
        case 'ability':
          if (!ABILITY_BY_ID.has(reward.abilityId)) {
            errors.push(`Achievement ${entry.id} grants unknown ability ${reward.abilityId}`);
          }
          if (seenAbility.has(reward.abilityId)) {
            errors.push(`Achievement ${entry.id} grants ability ${reward.abilityId} twice`);
          }
          seenAbility.add(reward.abilityId);
          break;
        case 'access':
          if (!ACCESS_LABELS[reward.accessId]) {
            errors.push(`Achievement ${entry.id} grants unknown access ${String(reward.accessId)}`);
          }
          if (seenAccess.has(reward.accessId)) {
            errors.push(`Achievement ${entry.id} grants access ${reward.accessId} twice`);
          }
          seenAccess.add(reward.accessId);
          break;
        case 'title':
          if (!reward.title || reward.title.length > 40) {
            errors.push(`Achievement ${entry.id} has a title reward of 1 to 40 characters`);
          }
          break;
        default:
          errors.push(
            `Achievement ${entry.id} has an unknown reward kind ${String((reward as { kind: string }).kind)}`,
          );
      }
    }
  }
  if (ACHIEVEMENT_TOTAL_ATTRIBUTE_POINTS > ACHIEVEMENT_ATTRIBUTE_POINT_CAP) {
    errors.push(
      `Achievements pay ${ACHIEVEMENT_TOTAL_ATTRIBUTE_POINTS} attribute points, over the cap of ${ACHIEVEMENT_ATTRIBUTE_POINT_CAP}`,
    );
  }
  return errors;
}
