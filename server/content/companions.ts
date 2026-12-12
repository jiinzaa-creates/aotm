/**
 * Companions: six small lives that walk beside a character.
 *
 * A companion is company with a small specialty. Each one adds at most +5% to
 * one existing channel, scaled by bond tier: tier 0 pays nothing, and tier 5
 * pays +5%. Only the active companion applies. The bonus is derived from
 * `bond_points` here; the client never stores a tier and never sends a number.
 * The bonus is not gold, not a drop and not a purchasable power.
 *
 * Every companion is earned from a fact the server already keeps: a level, a
 * finished quest, a trade tier, a guild expedition stage, or a Second Journey.
 * None is bought with gold or premium currency, and none comes from a roll.
 *
 * Names, species and stories are original to this world. There is no franchise
 * reference and no borrowed creature.
 */
import { ITEM_BY_ID } from './items.ts';
import { NPCS, WORLD_BY_ID } from './worlds.ts';
import { QUESTS } from './quests.ts';

/** Bond points needed for each tier. Tier 5 is the top and pays a final title. */
export const BOND_THRESHOLDS = [0, 50, 150, 350, 700, 1200] as const;
export const BOND_MAX_TIER = BOND_THRESHOLDS.length - 1;
export const BOND_TIER_NAMES = ['New', 'Curious', 'Friendly', 'Close', 'Devoted', 'Bound'] as const;
export const BOND_KILL_POINTS = 1;
export const BOND_KILL_DAILY_CAP = 30;
export const BOND_FEED_FAVOURITE = 5;
export const BOND_FEED_ORDINARY = 1;
export const BOND_FEEDS_PER_DAY = 3;
/** Used by the feed rule when a favourite is sold by a trader. */
export const BOND_VENDOR_FEED = BOND_FEED_ORDINARY;
export const COMPANION_NAME_MIN = 1;
export const COMPANION_NAME_MAX = 24;
/** Every bond tier adds one percentage point to the companion's one channel. */
export const BOND_BONUS_PER_TIER = 1;
/** Tier 5 is the cap: +5% on that channel. */
export const BOND_BONUS_MAX_PCT = BOND_MAX_TIER * BOND_BONUS_PER_TIER;

export type CompanionBonusChannel = 'xp' | 'health' | 'speed' | 'attack' | 'defense' | 'spellPower';

export interface CompanionBonusDef {
  channel: CompanionBonusChannel;
  /** The one line a companion card and the Codex print. */
  label: string;
  description: string;
}

export type CompanionUnlock =
  | { kind: 'level'; level: number }
  | { kind: 'quest'; questId: string }
  | { kind: 'profession'; tier: number }
  | { kind: 'expedition'; stage: number; level: number }
  | { kind: 'prestige'; journeys: number };

export interface CompanionDef {
  id: string;
  name: string;
  species: string;
  worldId: string;
  /** Art under `web/public/art/companions/`, or null for the drawn sigil. */
  art: string | null;
  palette: [string, string];
  unlock: CompanionUnlock;
  /** The printed condition, shown on every locked card. */
  condition: string;
  /** A second printed line when the condition hides a level gate. */
  levelNote: string | null;
  /** Existing item ids. A favourite is +5 bond unless a trader sells it. */
  favouriteFoods: string[];
  /** The three title tiers: 2, 4 and 5. */
  bondTitles: { 2: string; 4: string; 5: string };
  /** The one existing channel this companion improves, at most +5% at tier 5. */
  bonus: CompanionBonusDef;
  /** The cosmetic pose this companion shows from bond tier 3. Never a stat. */
  pose: string;
  /** Two or three short paragraphs for the Codex. */
  lore: string[];
  /** One line for each bond tier, 0 to 5. */
  codex: string[];
}

/** The ordinary meal: an existing consumable. Materials are not eaten. */
export const COMPANION_EDIBLE_ITEMS = ['minor-potion', 'greater-potion', 'energy-tonic', 'antidote', 'insight-tonic'];

/** Every item a vendor can sell. A favourite on this list cannot pay +5. */
export const VENDOR_SOLD_ITEMS: ReadonlySet<string> = new Set(NPCS.flatMap((npc) => npc.stock ?? []));

export const COMPANIONS: CompanionDef[] = [
  {
    id: 'tallow',
    name: 'Tallow',
    species: 'Lantern Moth',
    worldId: 'crossroads',
    art: '/art/companions/tallow.png',
    palette: ['#f0c76a', '#40311c'],
    bonus: { channel: 'xp', label: 'Experience', description: 'Experience from every source that uses the normal reward path.' },
    unlock: { kind: 'level', level: 5 },
    condition: 'Reach level 5.',
    levelNote: null,
    favouriteFoods: ['ember-glass'],
    bondTitles: { 2: 'Tallow’s Lamplighter', 4: 'Tallow’s Night-Walker', 5: 'Tallow’s Own' },
    pose: 'Perched on your shoulder',
    lore: [
      'Tallow hatched in a lamp above the Bazaar of Doors and has never been able to explain how. The moth is small, warm and entirely convinced that every road is improved by a light.',
      'It follows the first traveller who feeds it, and it keeps following when the road turns bad. The lantern-moths of the Crossroads are said to remember every door their person refused to open.',
      'A Tallow at full bond sits quietly on the shoulder and dims when its person is sad. Nobody has found a use for this. That is rather the point.',
    ],
    codex: [
      'Tallow keeps a little closer than yesterday.',
      'Tallow knows the sound of your step and turns toward it.',
      'Tallow has begun to glow when you come back from a fight.',
      'Tallow rides your shoulder and glows on its own, a small lamp with opinions.',
      'Tallow waits at the door when you are away and does not pretend otherwise.',
      'Tallow would follow you through a closing door. It has, once, and the door complained.',
    ],
  },
  {
    id: 'bracken',
    name: 'Bracken',
    species: 'Hedge Hound',
    worldId: 'verdant-frontier',
    art: '/art/companions/bracken.png',
    palette: ['#8fbf72', '#23301f'],
    bonus: { channel: 'health', label: 'Maximum health', description: 'Maximum health, after gear and attributes.' },
    unlock: { kind: 'quest', questId: 'rootmother-rite' },
    condition: 'Finish The Rootmother Rite in the Verdant Frontier.',
    levelNote: null,
    favouriteFoods: ['ember-glass', 'beast-hide'],
    bondTitles: { 2: 'Bracken’s Keeper', 4: 'Bracken’s Trailmate', 5: 'Bracken’s Heart' },
    pose: 'Nose to the ground beside you',
    lore: [
      'Bracken was the smallest hound in the Hedgegate litter and the only one that would not stay behind the fence. The wardens stopped calling it a runaway when it started coming back with lost children.',
      'The hound has no nose for treasure and a perfect nose for trouble. It will sit down in the middle of a road until you notice what you were about to walk past.',
      'The Rootmother’s people say a hedge hound chooses one person and then spends the rest of its life pretending that was an accident.',
    ],
    codex: [
      'Bracken sniffs your boots and decides you are coming along.',
      'Bracken checks on you after every fight, nose first.',
      'Bracken has started growling at things you cannot see yet.',
      'Bracken walks at your heel with a stick it has decided is important.',
      'Bracken sleeps across the doorway, which is inconvenient and clearly deliberate.',
      'Bracken would take a blow for you and be smug about it afterward.',
    ],
  },
  {
    id: 'gull',
    name: 'Gull',
    species: 'Tide Wren',
    worldId: 'glass-coast',
    art: '/art/companions/gull.png',
    palette: ['#7fd0d8', '#1c3138'],
    bonus: { channel: 'speed', label: 'Speed', description: 'Combat speed, after agility and dexterity.' },
    unlock: { kind: 'quest', questId: 'wrecker-hoard' },
    condition: 'Finish The Wreckmaster’s Hoard on the Glass Coast.',
    levelNote: null,
    favouriteFoods: ['iron-ingot', 'insight-tonic'],
    bondTitles: { 2: 'Gull’s Lookout', 4: 'Gull’s Crew', 5: 'Gull’s Horizon' },
    pose: 'Circling above you',
    lore: [
      'Gull is a tide wren that learned to count the waves before it learned to fly. The registrar’s clerks on the Glass Coast use one as a clock, though they will not admit it.',
      'It steals small bright things, keeps them in a nest above the Drowned Cathedral, and gives them back when the tide is low. Nobody knows what it takes in exchange. It may just like the trade.',
      'A tide wren does not sing. It makes a sound like a coin dropped on a table, and every sailor on the coast turns around.',
    ],
    codex: [
      'Gull lands nearby and pretends it was always there.',
      'Gull brings you something small and bright, then takes it back.',
      'Gull has started calling out when you leave the room.',
      'Gull circles above you and keeps the gulls off.',
      'Gull shares its nest, which is the highest honour a tide wren has.',
      'Gull would follow a boat off the edge of the chart and expect you to be on it.',
    ],
  },
  {
    id: 'cinder',
    name: 'Cinder',
    species: 'Ember Fox',
    worldId: 'chakra-vale',
    art: '/art/companions/cinder.png',
    palette: ['#ff9a5c', '#3a1f16'],
    bonus: { channel: 'attack', label: 'Attack', description: 'Physical attack, after strength, dexterity and gear.' },
    unlock: { kind: 'profession', tier: 3 },
    condition: 'Reach tier 3 in any trade.',
    levelNote: null,
    favouriteFoods: ['ember-glass', 'spirit-ember'],
    bondTitles: { 2: 'Cinder’s Apprentice', 4: 'Cinder’s Colleague', 5: 'Cinder’s Fire' },
    pose: 'Curled by the hearth',
    lore: [
      'Cinder was born in a forge in the Chakra Vale and has strong opinions about temperature. The fox sits beside the anvil, watches the metal, and has been known to refuse work it considers sloppy.',
      'The smiths say an ember fox chooses a trade before it chooses a person. Cinder chose fire, then waited for someone who could keep it.',
      'It eats ember glass, which is either a delicacy or a medical condition. The vale’s alchemists have stopped asking.',
    ],
    codex: [
      'Cinder watches your hands more than your face.',
      'Cinder has started turning the page of your ledger when you are not looking.',
      'Cinder warms the bench before you sit down.',
      'Cinder curls by the hearth and lets you work in peace, mostly.',
      'Cinder has opinions about your tools and is usually right.',
      'Cinder would walk into the fire after you. It would complain the whole way.',
    ],
  },
  {
    id: 'anvil',
    name: 'Anvil',
    species: 'Cinder Mole',
    worldId: 'ironhold-reach',
    art: '/art/companions/anvil.png',
    palette: ['#b0a08c', '#2a2622'],
    bonus: { channel: 'defense', label: 'Defense', description: 'Defense, after vitality and gear.' },
    unlock: { kind: 'expedition', stage: 1, level: 15 },
    condition: 'In a guild, reach expedition stage 1 (Scouted).',
    levelNote: 'The stage is the awkward part. You must also be level 15.',
    favouriteFoods: ['iron-ingot', 'iron-ore'],
    bondTitles: { 2: 'Anvil’s Partner', 4: 'Anvil’s Crew', 5: 'Anvil’s Foundation' },
    pose: 'Digging beside you',
    lore: [
      'Anvil came up through the floor of the Ironhold scrap yards and was immediately put to work. The mole can find a seam of iron by tapping its claws and has never once been wrong in front of a witness.',
      'It is a guild creature in the way a good tool is a guild tool: not owned, but always there when the crew needs it. It prefers to be scratched behind the ear by whoever carried the most weight that day.',
      'The foreman’s rule is simple. If Anvil stops digging, the crew stops digging. Nobody argues with the mole.',
    ],
    codex: [
      'Anvil taps the floor and looks at you expectantly.',
      'Anvil has claimed a corner of the guild hall as its own.',
      'Anvil taps a seam you would have missed.',
      'Anvil digs beside you and keeps the pace.',
      'Anvil waits at the hall door for the crew to come back.',
      'Anvil would bring the mountain down to reach you. It would start with the floor.',
    ],
  },
  {
    id: 'echo',
    name: 'Echo',
    species: 'Moon Moth',
    worldId: 'hollow-moon',
    art: '/art/companions/echo.png',
    palette: ['#b8a8e8', '#241f38'],
    bonus: { channel: 'spellPower', label: 'Ability power', description: 'Spell and ability power, after intelligence, wisdom and gear.' },
    unlock: { kind: 'prestige', journeys: 1 },
    condition: 'Begin a Second Journey at level 50.',
    levelNote: 'A Second Journey opens at level 50 and is never bought.',
    favouriteFoods: ['void-filament', 'insight-tonic'],
    bondTitles: { 2: 'Echo’s Rememberer', 4: 'Echo’s Return', 5: 'Echo’s Answer' },
    pose: 'Hovering at your shoulder',
    lore: [
      'Echo is a moon moth from the water beneath the Drowned Cathedral. The species is drawn to people who have already ended once, which the Hollow Moon considers polite and the rest of the multiverse considers unsettling.',
      'It does not speak. It repeats the last word you said before a long silence, in your own voice, and then waits to see what you do with it.',
      'A moon moth that stays after a Second Journey is said to be carrying the answer to a question the person has not asked yet. It has never confirmed this.',
    ],
    codex: [
      'Echo repeats a word you said and waits.',
      'Echo has started finishing your sentences, badly and on purpose.',
      'Echo hovers at your shoulder, a small pale light.',
      'Echo has begun to repeat the voice of someone you miss.',
      'Echo no longer repeats you. It answers.',
      'Echo would follow you back through every door you closed. It remembers which ones.',
    ],
  },
];

export const COMPANION_BY_ID = new Map(COMPANIONS.map((entry) => [entry.id, entry]));

/** Tier for a raw bond. Points are whole and never negative. */
export function bondTier(points: number): number {
  const safe = Math.max(0, Math.floor(points));
  let tier = 0;
  for (let index = 0; index < BOND_THRESHOLDS.length; index += 1) {
    if (safe >= BOND_THRESHOLDS[index]!) tier = index;
  }
  return tier;
}

/** The one percentage a bond tier pays. Tier 0 is zero; tier 5 is +5%. */
export function companionBonusPct(tier: number): number {
  const safe = Math.max(0, Math.min(BOND_MAX_TIER, Math.floor(tier)));
  return safe * BOND_BONUS_PER_TIER;
}

export function bondThreshold(tier: number): number | null {
  if (tier >= BOND_MAX_TIER) return null;
  return BOND_THRESHOLDS[tier + 1] ?? null;
}

export function bondProgress(points: number): number {
  const tier = bondTier(points);
  const floor = BOND_THRESHOLDS[tier]!;
  const next = BOND_THRESHOLDS[tier + 1];
  if (next === undefined) return 1;
  return Math.max(0, Math.min(1, (Math.max(0, Math.floor(points)) - floor) / (next - floor)));
}

export function bondTitleAt(def: CompanionDef, tier: number): string | null {
  if (tier === 2) return def.bondTitles[2];
  if (tier === 4) return def.bondTitles[4];
  if (tier === 5) return def.bondTitles[5];
  return null;
}

/** Titles earned at tier 2, 4 and 5, for the view and the grant path. */
export function bondTitlesReached(def: CompanionDef, tier: number): string[] {
  const titles: string[] = [];
  if (tier >= 2) titles.push(def.bondTitles[2]);
  if (tier >= 4) titles.push(def.bondTitles[4]);
  if (tier >= 5) titles.push(def.bondTitles[5]);
  return titles;
}

/** Tier 3 is a cosmetic pose; no title and no number changes. */
export function poseUnlocked(tier: number): boolean {
  return tier >= 3;
}

export function isEdibleItem(templateId: string): boolean {
  return COMPANION_EDIBLE_ITEMS.includes(templateId);
}

export function isFeedableItem(def: CompanionDef, templateId: string): boolean {
  if (def.favouriteFoods.includes(templateId)) return true;
  return isEdibleItem(templateId);
}

/**
 * Feed value for one item. A favourite pays +5, but a favourite any trader
 * sells pays the ordinary +1 instead: otherwise gold could buy bond.
 */
export function feedValue(def: CompanionDef, templateId: string): number {
  if (!def.favouriteFoods.includes(templateId)) return BOND_FEED_ORDINARY;
  return VENDOR_SOLD_ITEMS.has(templateId) ? BOND_VENDOR_FEED : BOND_FEED_FAVOURITE;
}

/** Boot checks: every reference exists and no reward is a power lever. */
export function companionContentErrors(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const titles = new Set<string>();
  const worlds = new Set<string>();
  const quests = new Set<string>();
  const channels = new Set<CompanionBonusChannel>();
  if (COMPANIONS.length !== 6) errors.push('Companions must be six');
  if (BOND_BONUS_MAX_PCT !== 5) errors.push('Companions must cap at +5%');
  if (companionBonusPct(BOND_MAX_TIER) !== BOND_BONUS_MAX_PCT) errors.push('Companion bonus cap and tier helper disagree');
  for (const def of COMPANIONS) {
    if (ids.has(def.id)) errors.push(`Companion ${def.id} is defined twice`);
    ids.add(def.id);
    if (names.has(def.name)) errors.push(`Companion name ${def.name} is reused`);
    names.add(def.name);
    if (!/^[a-z0-9-]+$/.test(def.id)) errors.push(`Companion ${def.id} has an invalid id`);
    if (!WORLD_BY_ID.has(def.worldId)) errors.push(`Companion ${def.id} names unknown world ${def.worldId}`);
    worlds.add(def.worldId);
    if (def.name.trim().length < 2 || def.name.length > 24) {
      errors.push(`Companion ${def.id} needs a name of 2 to 24 characters`);
    }
    if (def.species.trim().length < 2 || def.species.length > 40) {
      errors.push(`Companion ${def.id} needs a species of 2 to 40 characters`);
    }
    if (!def.bonus.label || def.bonus.label.length > 32) {
      errors.push(`Companion ${def.id} needs a bonus label of 1 to 32 characters`);
    }
    if (!def.bonus.description || def.bonus.description.length > 120) {
      errors.push(`Companion ${def.id} needs a bonus description of 1 to 120 characters`);
    }
    if (channels.has(def.bonus.channel)) {
      errors.push(`Companion ${def.id} reuses the ${def.bonus.channel} channel`);
    }
    channels.add(def.bonus.channel);
    for (const colour of def.palette) {
      if (!/^#[0-9a-f]{6}$/i.test(colour)) errors.push(`Companion ${def.id} has an invalid palette colour`);
    }
    for (const food of def.favouriteFoods) {
      if (!ITEM_BY_ID.has(food)) errors.push(`Companion ${def.id} names unknown favourite ${food}`);
      else if (!isEdibleItem(food) && ITEM_BY_ID.get(food)!.kind !== 'material') {
        errors.push(`Companion ${def.id} favourite ${food} is neither food nor a found treat`);
      }
    }
    if (def.favouriteFoods.length === 0) errors.push(`Companion ${def.id} has no favourite food`);
    for (const tier of [2, 4, 5] as const) {
      const title = def.bondTitles[tier];
      if (!title || title.length > 48) errors.push(`Companion ${def.id} needs a title at tier ${tier}`);
      else if (titles.has(title)) errors.push(`Companion title ${title} is reused`);
      else titles.add(title);
    }
    if (def.pose.trim().length === 0 || def.pose.length > 60) {
      errors.push(`Companion ${def.id} needs a pose line of 1 to 60 characters`);
    }
    if (def.lore.length < 2 || def.lore.length > 3) errors.push(`Companion ${def.id} needs 2 or 3 lore paragraphs`);
    if (def.codex.length !== BOND_THRESHOLDS.length) {
      errors.push(`Companion ${def.id} needs one Codex line per bond tier`);
    }
    if (def.unlock.kind === 'quest') {
      const questId = def.unlock.questId;
      if (!QUESTS.some((quest) => quest.id === questId)) {
        errors.push(`Companion ${def.id} names unknown quest ${questId}`);
      }
      quests.add(questId);
    }
    if (def.unlock.kind === 'level' && (!Number.isInteger(def.unlock.level) || def.unlock.level < 1)) {
      errors.push(`Companion ${def.id} has an impossible level gate`);
    }
    if (def.unlock.kind === 'profession' && (def.unlock.tier < 1 || def.unlock.tier > 5)) {
      errors.push(`Companion ${def.id} has an impossible trade tier`);
    }
    if (def.unlock.kind === 'expedition' && (def.unlock.stage < 1 || def.unlock.stage > 3)) {
      errors.push(`Companion ${def.id} has an impossible expedition stage`);
    }
    if (def.unlock.kind === 'prestige' && def.unlock.journeys < 1) {
      errors.push(`Companion ${def.id} has an impossible journey gate`);
    }
  }
  for (const item of COMPANION_EDIBLE_ITEMS) {
    const template = ITEM_BY_ID.get(item);
    if (!template) errors.push(`Companion food ${item} does not exist`);
    else if (template.kind !== 'consumable') errors.push(`Companion food ${item} is not a consumable`);
  }
  if (channels.size !== COMPANIONS.length) errors.push('Every companion needs a different bonus channel');
  const unlockKinds = new Set(COMPANIONS.map((def) => def.unlock.kind));
  for (const kind of ['level', 'quest', 'profession', 'expedition', 'prestige'] as const) {
    if (!unlockKinds.has(kind)) errors.push(`Companions have no ${kind} unlock`);
  }
  return errors;
}
