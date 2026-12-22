/** Shared domain types and small deterministic utilities. */
import { randomUUID, randomBytes, createHash } from 'node:crypto';

/* ------------------------------------------------------------------ core --- */

export type AttrKey = 'str' | 'dex' | 'agi' | 'vit' | 'int' | 'wis' | 'per' | 'cha' | 'wil' | 'end';
export const ATTR_KEYS: AttrKey[] = ['str', 'dex', 'agi', 'vit', 'int', 'wis', 'per', 'cha', 'wil', 'end'];
export const ATTR_LABELS: Record<AttrKey, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  agi: 'Agility',
  vit: 'Vitality',
  int: 'Intelligence',
  wis: 'Wisdom',
  per: 'Perception',
  cha: 'Charisma',
  wil: 'Willpower',
  end: 'Endurance',
};
export type Attributes = Record<AttrKey, number>;

export type Element = 'physical' | 'fire' | 'ice' | 'lightning' | 'void' | 'holy' | 'shadow' | 'arcane' | 'tech';

export type Tree = 'martial' | 'ki' | 'arcane' | 'cursed' | 'divine' | 'tech';
export const TREE_LABELS: Record<Tree, string> = {
  martial: 'Martial Arts',
  ki: 'Ki & Chakra',
  arcane: 'Arcane Magic',
  cursed: 'Cursed & Soul',
  divine: 'Divine & Cosmic',
  tech: 'Technology',
};

export type Slot = 'weapon' | 'head' | 'chest' | 'legs' | 'hands' | 'feet' | 'ring' | 'amulet' | 'relic' | 'none';

export type ItemKind = 'weapon' | 'armor' | 'accessory' | 'consumable' | 'material' | 'manual' | 'relic';

export type RarityId =
  'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythical' | 'divine' | 'transcendent' | 'unique';

export type StatKey = AttrKey | 'attack' | 'defense' | 'hp' | 'energy' | 'stamina' | 'crit' | 'evasion' | 'power';

export type SpeciesId = string;
export type WorldId = string;
export type LocationId = string;
export type EnemyId = string;
export type AbilityId = string;

export const now = (): number => Date.now();
export const uid = (): string => randomUUID();
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
export const randomToken = (): string => randomBytes(32).toString('base64url');

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** inclusive integer roll */
export function rollInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
export function rollFloat(min: number, max: number): number {
  return Math.random() * (max - min) + min;
}
export function chance(p: number): boolean {
  return Math.random() < p;
}
export function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}
export function weightedPick<T>(entries: readonly { item: T; weight: number }[]): T {
  const total = entries.reduce((s, e) => s + Math.max(0, e.weight), 0);
  let r = Math.random() * total;
  for (const e of entries) {
    r -= Math.max(0, e.weight);
    if (r <= 0) return e.item;
  }
  return entries[entries.length - 1]!.item;
}

/* ------------------------------------------------------------- characters --- */

export interface CharacterRow {
  id: string;
  user_id: string;
  name: string;
  name_lower: string;
  species: string;
  origin: string;
  background: string;
  alignment: string;
  level: number;
  xp: number;
  gold: number;
  power: number;
  attr_json: string;
  hp: number;
  energy: number;
  stamina: number;
  world_id: string;
  location_id: string;
  talent: string;
  physique: string;
  bloodline: string;
  potential: number;
  faction: string | null;
  faction_rank: number;
  faction_rep: number;
  prestige: number;
  /** The optional vow made with the last prestige, or null. */
  prestige_constraint: string | null;
  /** True once the character abandoned a vow before the journey ended. */
  constraint_broken: number;
  skill_points: number;
  attribute_points: number;
  titles_json: string;
  displayed_titles_json: string;
  profession_json: string;
  respec_used: number;
  created_at: number;
  last_seen: number;
}

export interface Character {
  id: string;
  userId: string;
  name: string;
  species: string;
  origin: string;
  background: string;
  alignment: string;
  level: number;
  xp: number;
  gold: number;
  power: number;
  attrs: Attributes;
  hp: number;
  energy: number;
  stamina: number;
  worldId: string;
  locationId: string;
  talent: string;
  physique: string;
  bloodline: string;
  potential: number;
  faction: string | null;
  factionRank: number;
  factionRep: number;
  prestige: number;
  /** The optional vow made with the last prestige, or null. */
  prestigeConstraint: string | null;
  /** True once the character abandoned a vow before the journey ended. */
  constraintBroken: boolean;
  skillPoints: number;
  attributePoints: number;
  titles: string[];
  /** Titles the player has chosen to wear, in order. Empty means "use first three owned". */
  displayedTitles: string[];
  professions: Record<string, number>;
  /** True once the one free attribute respec has been spent. */
  respecUsed: boolean;
}

/* ------------------------------------------------------------------ items --- */

export interface AffixRoll {
  id: string;
  label: string;
  stat: StatKey;
  value: number;
}

export interface ItemInstance {
  id: string;
  templateId: string;
  name: string;
  slot: Slot;
  kind: ItemKind;
  rarity: RarityId;
  tier: number;
  power: number;
  defense: number;
  upgrade: number;
  affixes: AffixRoll[];
  element?: Element;
  minLevel: number;
  icon: string;
  desc: string;
  effect?: { heal?: number; energy?: number; stamina?: number; cure?: string; xp?: number; teaches?: string };
  setId?: string;
  /** Wear percent 0-100 for equipment; absent on consumables and materials. */
  durability?: number;
}

export interface InventoryRow {
  id: string;
  char_id: string;
  item_json: string;
  template_id: string;
  slot: string | null;
  qty: number;
  listed: number;
  kept: number;
  durability?: number;
  created_at: number;
}

export interface EquippedMap {
  weapon?: ItemInstance;
  head?: ItemInstance;
  chest?: ItemInstance;
  legs?: ItemInstance;
  hands?: ItemInstance;
  feet?: ItemInstance;
  ring?: ItemInstance;
  amulet?: ItemInstance;
  relic?: ItemInstance;
}

/* ------------------------------------------------------------- content --------- */

/** Where a species feature is drawn relative to the body art. */
export type SpeciesFeatureLayer = 'behind' | 'body' | 'front';

/**
 * One piece of anatomy a species carries: wings, horns, a tail, war paint. The
 * list is data even when the art is missing, so a later batch only adds files.
 */
export interface SpeciesFeature {
  id: string;
  label: string;
  /** PNG under `web/public/art/avatar/`. Missing art falls back to the sigil. */
  art?: string;
  layer: SpeciesFeatureLayer;
}

export interface SpeciesDef {
  id: string;
  name: string;
  description: string;
  modifiers: Partial<Attributes>;
  /**
   * The born strength of the species, as fractions of the finished sheet, e.g.
   * `{ str: 0.08 }` for eight percent. It scales the derived sheet; the stored
   * attribute row is never written with it.
   */
  percentBonus: Partial<Attributes>;
  trait: { name: string; description: string; effect: Partial<Attributes> };
  affinity: Tree;
  palette: [string, string];
  /** Base body art under `web/public/art/avatar/`, when this species has any. */
  baseArt?: string;
  /** Anatomy drawn around the base: wings, horns, markings. */
  features?: SpeciesFeature[];
}

export interface BackgroundDef {
  id: string;
  name: string;
  description: string;
  modifiers: Partial<Attributes>;
  gold: number;
  ability: string;
  itemTemplate: string;
}

export interface EnemyAbility {
  name: string;
  power: number;
  element: Element;
  status?: StatusDef;
  /** A buff the enemy gives itself, such as a ward. */
  selfStatus?: StatusDef;
  telegraph?: boolean;
  cooldown?: number;
}

export interface EnemyDef {
  id: string;
  name: string;
  archetype: 'brute' | 'duelist' | 'caster' | 'swarm' | 'sentinel' | 'trickster';
  level: number;
  hp: number;
  attack: number;
  defense: number;
  agility: number;
  xp: number;
  gold: number;
  weak: Element[];
  resist: Element[];
  abilities: EnemyAbility[];
  loot: LootEntry[];
  lore: string;
  icon: string;
}

export interface BossPhase {
  atHp: number;
  name: string;
  abilities: string[];
  telegraph: string;
  line: string;
}

export interface BossDef extends EnemyDef {
  isBoss: true;
  phases: BossPhase[];
  enrage: number;
  guaranteedLoot: string[];
}

export interface LootEntry {
  templateId: string;
  chance: number;
  rarityBonus?: number;
}

export interface FormRequirement {
  questId: string;
  bossId: string;
  itemId: string;
  itemQty: number;
}

export interface AbilityDef {
  id: string;
  name: string;
  tree: Tree;
  category: string;
  rarity: RarityId;
  description: string;
  power: number;
  coeff: number;
  element: Element;
  cost: { energy?: number; stamina?: number };
  cooldown: number;
  scaling: AttrKey;
  physical: boolean;
  status?: StatusDef;
  selfStatus?: StatusDef;
  comboWith?: string;
  comboBonus?: number;
  heal?: number;
  /** Transformation forms require a claimed quest, a boss kill and a consumed resource. */
  form?: FormRequirement;
  minLevel: number;
  trainer?: string;
  questOnly?: boolean;
  icon: string;
  lore?: string;
}

export interface StatusDef {
  id: string;
  name: string;
  kind: 'dot' | 'buff' | 'debuff' | 'control';
  rounds: number;
  damage?: number;
  power?: number;
  element?: Element;
  description: string;
}

export interface StatusInstance extends StatusDef {
  stacks: number;
}

export interface LocationDef {
  id: string;
  worldId: string;
  name: string;
  kind: 'hub' | 'wild' | 'city' | 'dungeon' | 'boss' | 'sanctum';
  description: string;
  danger: number;
  exits: string[];
  enemies: string[];
  resources: string[];
  npcs: string[];
  hidden?: { reveals: string; dc: number; text: string };
  boss?: string;
  /** Set when this location is the entrance to a four-player raid. */
  raid?: string;
  encounterRate: number;
  resting?: boolean;
}

export interface NpcDef {
  id: string;
  name: string;
  role: 'trainer' | 'merchant' | 'quest' | 'lore';
  locationId: string;
  title: string;
  greeting: string;
  trains?: string[];
  stock?: string[];
  quests?: string[];
}

export interface PortalDef {
  id: string;
  from: string;
  to: string;
  name: string;
  requirement: { minPower?: number; minLevel?: number; item?: string; quest?: string; faction?: string };
  toll: number;
  flavor: string;
}

export interface WorldDef {
  id: string;
  name: string;
  tier: number;
  tagline: string;
  lore: string;
  palette: [string, string];
  minPower: number;
  hubLocation: string;
  locations: LocationDef[];
  hazards: string[];
  factions: string[];
  image: string;
}

export interface DialogueChoiceDef {
  id: string;
  label: string;
  /** The node this choice opens. `null` ends the conversation. */
  nextNodeId: string | null;
  /** Only shown when the character has claimed or completed this quest. */
  requiresQuest?: string;
  /** Remembered on the character when the choice is taken. */
  setsFlag?: string;
}

export interface DialogueNodeDef {
  id: string;
  speaker: 'oracle' | 'npc' | 'player';
  text: string;
  choices: DialogueChoiceDef[];
}

export interface DialogueDef {
  id: string;
  npcId: string;
  startNodeId: string;
  nodes: DialogueNodeDef[];
}

export type QuestObjectiveType = 'kill' | 'gather' | 'visit' | 'boss' | 'craft' | 'talk' | 'deliver';

export interface QuestObjective {
  id: string;
  type: QuestObjectiveType;
  target: string;
  count: number;
  text: string;
  /** For deliver objectives: the NPC who receives the items. */
  npc?: string;
}

export interface QuestDef {
  id: string;
  name: string;
  world: string;
  giver: string;
  giverName: string;
  minLevel: number;
  objectives: QuestObjective[];
  rewards: { xp: number; gold: number; item?: string; ability?: string; title?: string; reputation?: number };
  prereq: string[];
  repeatable: boolean;
  text: string;
  completion: string;
  faction?: string;
}

/**
 * What a rank does beyond its prose. A rank carries either a merchant discount
 * or one effect, never both and never neither, so no rank promises what the
 * game does not do.
 */
export type FactionRankEffect =
  | { kind: 'title'; title: string }
  | { kind: 'toll-waiver'; worldId: string }
  | { kind: 'xp-bonus'; rate: number; worldId: string }
  | { kind: 'honour'; text: string };

export interface FactionRankDef {
  name: string;
  rep: number;
  perk: string;
  /** A merchant discount this rank actually grants at its quartermaster, e.g. 0.05. */
  merchantDiscount?: number;
  /** The one structured effect this rank grants when it carries no discount. */
  effect?: FactionRankEffect;
}

export interface FactionDef {
  id: string;
  name: string;
  alignment: 'order' | 'balance' | 'chaos';
  description: string;
  ranks: FactionRankDef[];
  rivals: string[];
  color: string;
}

/* ---------------------------------------------------------------- combat --- */

export interface Combatant {
  id: string;
  contentId: string;
  name: string;
  level: number;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  agility: number;
  statuses: StatusInstance[];
  weak: Element[];
  resist: Element[];
  archetype: string;
  icon: string;
  isBoss?: boolean;
  phase?: number;
  phaseName?: string | null;
  telegraph?: string | null;
  abilities: EnemyAbility[];
  abilityCooldowns: Record<string, number>;
  lore?: string;
}

export interface EncounterState {
  id: string;
  charId: string;
  kind: 'wild' | 'boss' | 'worldboss';
  worldId: string;
  locationId: string;
  enemy: Combatant;
  playerStatuses: StatusInstance[];
  cooldowns: Record<string, number>;
  round: number;
  guarding: boolean;
  evading: boolean;
  comboSetup: string | null;
  worldBossId: string | null;
  /** Set when this fight is one participant's view of a party encounter. */
  partyEncounterId?: string | null;
  /** Set when this fight is one room of a dungeon run. */
  dungeonRunId?: string | null;
  dungeonRoomIndex?: number | null;
  log: string[];
  /** Total lines ever written to this fight's log, including those trimmed from `log`. */
  logTotal?: number;
  startedAt: number;
}

export interface LogEntry {
  text: string;
  kind: 'action' | 'damage' | 'status' | 'system' | 'loot' | 'phase';
}

export interface CombatTurnResult {
  logs: LogEntry[];
  damageNumbers: { target: 'player' | 'enemy'; amount: number; kind: string }[];
  state: EncounterState;
  outcome: 'ongoing' | 'victory' | 'defeat' | 'fled';
  rewards?: CombatRewards;
}

export interface CombatRewards {
  xp: number;
  gold: number;
  items: ItemInstance[];
  levelUps: number;
  titles: string[];
  bossDamage?: number;
  bossDefeated?: boolean;
  /** Set on a party kill: drops that became rolls instead of entering a bag. */
  partyRolls?: number;
}
