/** One equipped cosmetic, as the avatar view publishes it. */
export interface AvatarEquipped {
  slot: string;
  id: string;
  name: string;
  colors: [string, string];
  rarity?: string;
}

/** One worn item's art, in the order the compositor draws it. */
export interface AvatarLayer {
  slot: string;
  itemId: string;
  itemName: string;
  /** Path under `/art/avatar/`; the most generic candidate. */
  art: string;
  /** Ordered files for this body, most specific first; the last one is `art`. */
  candidates: string[];
  tint?: string;
  /** The paperdoll station from the one draw order (Batch 47). */
  layer?: string;
  /** A helm covers the hair under it; a full hood also covers the face. */
  hidesHair?: boolean;
  hidesFace?: boolean;
}

/** One piece of anatomy: wings, horns, war paint. */
export interface AvatarFeature {
  id: string;
  label: string;
  art: string | null;
  layer: 'behind' | 'body' | 'front';
}

/** One resolved customization pick: an option id, its label, art and tint. */
export interface AvatarPick {
  id: string;
  label: string;
  art: string | null;
  /** Ordered files for a fitted hair, eye or expression pick; empty otherwise. */
  candidates: string[];
  tint: string | null;
  /** Skin only: the server names the blend and strength. */
  blend: 'multiply' | 'overlay' | null;
  opacity: number | null;
}

export type Presentation = 'masculine' | 'feminine' | 'androgynous';
export type AuraStyle = 'none' | 'glow' | 'flames' | 'orbit' | 'halo-ring';

export interface HairAnchor {
  dx: number;
  dy: number;
  scale: number;
}

/** One body's anchor points on the art square, plus its weapon scale. */
export interface AvatarWarpBody {
  id: string;
  build: string;
  presentation: string;
  /** `[x, y]` in 0..1, keyed by anchor name; only the slot's points are used. */
  points: Record<string, [number, number]>;
  scale: number;
}

/**
 * The warp a card draws with: the wearer's body, the anchor groups per slot, and
 * every body this character's fitted files could have been drawn on.
 */
export interface AvatarWarp {
  target: string;
  slots: Record<string, string[]>;
  bodies: Record<string, AvatarWarpBody>;
}

/** Presentation, face, build, skin and aura, resolved server-side. */
/**
 * Where the generic face sits on a rig's drawn head, in art pixels. `source`
 * says whether the numbers were measured on the drawing or are the canonical
 * human head.
 */
export interface FaceAnchor {
  cx: number;
  eyeY: number;
  mouthY: number;
  headW: number;
  hairW: number;
  hairY: number;
  rigId: string;
  source: 'measured' | 'canonical';
}

export interface AvatarCustomization {
  presentation: AvatarPick;
  hairStyle: AvatarPick;
  hairColor: AvatarPick;
  eyes: AvatarPick;
  smile: AvatarPick;
  ears: AvatarPick;
  bodyShape: AvatarPick;
  skinTone: AvatarPick;
  auraStyle: AvatarPick;
  auraColor: AvatarPick;
  /** The blank-face base. Missing files leave the sigil underneath. */
  baseArt: string;
  /** Skin-only mask; a missing mask draws no tint. */
  skinMask: string | null;
  hairAnchor: HairAnchor;
  /** Measured face placement for this rig; see `shared/faceanchor.ts`. */
  faceAnchor: FaceAnchor;
  /** True when the species owns its ears and a pick is refused. */
  earsLocked: boolean;
}

export interface AvatarAura {
  source: 'base' | 'equipped' | 'none';
  style: AuraStyle | 'equipped' | 'none';
  color: string | null;
  colors: [string, string] | null;
}

/** A slot whose look is set by the wardrobe, not by what is equipped. */
export interface AvatarWardrobe {
  slot: string;
  source: 'item' | 'cosmetic';
  sourceId: string;
  label: string;
}

/** A character as other players see them: palette, titles and equipped look. */
export interface AvatarView {
  characterId: string;
  name: string;
  level: number;
  speciesId: string;
  speciesName: string;
  speciesPalette: [string, string];
  titles: string[];
  equipped: AvatarEquipped[];
  /** Base body art for this species and build; the file may be missing. */
  baseArt?: string | null;
  customization?: AvatarCustomization;
  features?: AvatarFeature[];
  layers?: AvatarLayer[];
  /** Ring, amulet and relic icons, drawn as a chip row rather than on the body. */
  chips?: AvatarLayer[];
  wardrobe?: AvatarWardrobe[];
  /** The one aura the card draws: equipped vfx, else the base aura. */
  aura?: AvatarAura;
  /** Body anchors for the equipment warp; absent means draw the files as-is. */
  warp?: AvatarWarp;
}

export type AttrKey = 'str' | 'dex' | 'agi' | 'vit' | 'int' | 'wis' | 'per' | 'cha' | 'wil' | 'end';

export interface AbilityView {
  id: string;
  name: string;
  tree: string;
  category: string;
  description: string;
  rarity: string;
  element: string;
  power: number;
  cost: { energy?: number; stamina?: number };
  cooldown: number;
  mastery: number;
  icon: string;
  ready: boolean;
  cooldownLeft: number;
}

export interface ItemView {
  id: string;
  inventoryId: string;
  templateId: string;
  name: string;
  kind: string;
  slot: string;
  rarity: string;
  tier: number;
  power: number;
  defense: number;
  upgrade: number;
  affixes: { id: string; label: string; stat: string; value: number }[];
  element?: string;
  minLevel: number;
  icon: string;
  desc: string;
  effect?: { heal?: number; energy?: number; stamina?: number; cure?: string; teaches?: string; xp?: number };
  qty: number;
  equipped: boolean;
  slotLabel: string;
  value: number;
  rarityColor: string;
  /** Wear percent 0-100 for gear; absent on consumables and materials. */
  durability?: number;
  /** Gold to restore this piece to 100 durability; 0 when full. */
  repairCost?: number;
  /** Player-set keep flag. Private bag state. */
  kept?: boolean;
  /** Avatar art from the template, when it has any. */
  appearance?: { art: string; layer: string };
}

export type LoadoutSlotStatus =
  'present' | 'missing' | 'listed' | 'level' | 'not_equippable' | 'slot' | 'vow' | 'empty';

/** One equipment slot in a saved arrangement, resolved against the bag. */
export interface LoadoutSlotView {
  slot: string;
  label: string;
  /** Remembered name; shown struck through when the row is not usable. */
  savedName: string | null;
  status: LoadoutSlotStatus;
  reason: string | null;
  /** Null for missing, listed or empty slots: the client never invents an item. */
  item: ItemView | null;
  minLevel: number | null;
}

export interface LoadoutView {
  id: string;
  position: number;
  name: string;
  slots: LoadoutSlotView[];
  createdAt: number;
  updatedAt: number;
}

export interface LoadoutsView {
  max: number;
  slots: { id: string; label: string }[];
  loadouts: LoadoutView[];
}

export interface City {
  name: string;
}

export interface FactionView {
  id: string;
  name: string;
  alignment: string;
  description: string;
  color: string;
  ranks: { name: string; rep: number; perk: string }[];
  rivals: string[];
  joined: boolean;
  reputation: number;
  rank: number;
  rankName: string;
  nextRank?: { name: string; rep: number };
}

export interface PrestigePip {
  kind: 'journey' | 'constraint';
  label: string;
  color: string;
}

/** The Second Journey, exactly as the server derives it. */
export interface PrestigeSummary {
  prestige: number;
  pips: PrestigePip[];
  gateLevel: number;
  sectionLevel: number;
  eligible: boolean;
  blocked: string | null;
  constraint: { id: string; name: string; rule: string; effect: string; color: string } | null;
  constraintBroken: boolean;
  keepsakes: { id: string; name: string; detail: string | null; journey: number; effect: string }[];
  counts: {
    attribute: Record<string, number>;
    skill: number;
    xp: number;
    profession: Record<string, number>;
    title: number;
  };
  xpBonus: number;
  nextJourney: number;
}

export interface PrestigePreview {
  eligible: boolean;
  blocked: string | null;
  gateLevel: number;
  sectionLevel: number;
  prestige: number;
  nextPrestige: number;
  keepsakes: {
    id: string;
    name: string;
    tagline: string;
    effect: string;
    detail?: 'attribute' | 'profession';
    cap: string | null;
  }[];
  constraints: { id: string; name: string; rule: string; effect: string; title: string; color: string }[];
  choice: {
    keepsake: string;
    detail: string | null;
    constraint: string | null;
    detailOptions: { id: string; label: string; used: number; max: number | null }[] | null;
    applied: string;
  };
  attrs: { key: string; label: string; from: number; to: number }[];
  reset: { label: string; from: string; to: string }[];
  kept: { label: string; detail: string }[];
  unequipped: { inventoryId: string; name: string; slot: string; rarity: string; minLevel: number }[];
  sheet: {
    level: number;
    xp: number;
    xpNeeded: number;
    attrs: Record<string, number>;
    attributePoints: number;
    skillPoints: number;
    respecUsed: boolean;
    maxHp: number;
    maxEnergy: number;
    maxStamina: number;
    power: number;
    attack: number;
    spellPower: number;
    defense: number;
    crit: number;
    evasion: number;
    speed: number;
  };
  questsAgain: number;
}

export interface CharacterView {
  id: string;
  name: string;
  species: string;
  speciesName: string;
  speciesPalette: [string, string];
  affinity: string;
  trait: { name: string; description: string };
  /** Born strength as fractions; the server also sends the line it prints. */
  speciesPercent: Partial<Record<string, number>>;
  speciesPercentText: string;
  origin: string;
  originName: string;
  background: string;
  backgroundName: string;
  alignment: string;
  level: number;
  xp: number;
  xpNeeded: number;
  xpPercent: number;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  stamina: number;
  maxStamina: number;
  /** One stamina point arrives every this many milliseconds outside a fight. */
  staminaRegenMs: number;
  staminaNextInMs: number;
  /** Free once, then 50 × level; `refund` is what the sheet gives back. */
  respec: { free: boolean; cost: number; refund: number };
  attack: number;
  spellPower: number;
  defense: number;
  crit: number;
  evasion: number;
  speed: number;
  energyRegen: number;
  dotResist: number;
  gold: number;
  power: number;
  gearScore: number;
  /** The one active companion bonus folded into the derived numbers above. */
  companionBonus: ActiveCompanionBonus | null;
  /** The active transformation form, if any. Forms are exclusive. */
  activeForm: ActiveFormView | null;
  /** True while the one-time Founder pack is owned on the account. */
  founderBadge: boolean;
  /** The earned travel companion easing stamina costs, if one is active. */
  activeTravelCompanion: TravelCompanionChip | null;
  attrs: Record<AttrKey, number>;
  attributePoints: number;
  skillPoints: number;
  titles: string[];
  /** Titles the player has chosen to wear, in order. Empty means the first three earned. */
  chosenTitles: string[];
  /** The titles that actually show on the sheet and card. */
  displayedTitles: string[];
  talent: { name: string; description: string };
  physique: { name: string; description: string };
  bloodline: { name: string; description: string };
  faction: FactionView | null;
  professions: Record<string, number>;
  /** The same counters as tiers and unlocks, derived on the server. */
  professionDetail: ProfessionView[];
  worldId: string;
  locationId: string;
  prestige: number;
  prestigeView: PrestigeSummary;
}

/** One trade's tier, progress and unlocks, as the server derives them. */
export interface ProfessionView {
  id: 'gathering' | 'fishing' | 'smithing' | 'alchemy';
  label: string;
  points: number;
  tier: number;
  tierName: string;
  nextTierAt: number | null;
  nextTierName: string | null;
  progress: number;
  unlocks: string[];
  nextUnlocks: string[];
  title: string;
}

export interface NpcView {
  id: string;
  name: string;
  title: string;
  role: string;
  greeting: string;
  quests: string[];
  /** Set only for an NPC with a dialogue tree; null hides the Talk button. */
  dialogueId: string | null;
}

export interface LocationView {
  id: string;
  name: string;
  kind: string;
  description: string;
  danger: number;
  resting: boolean;
  worldId: string;
  worldName: string;
  exits: { id: string; name: string; kind: string; worldId: string; danger: number; staminaCost: number }[];
  portals: {
    id: string;
    to: string;
    toName: string;
    name: string;
    flavor: string;
    toll: number;
    staminaCost: number;
    locked: string | null;
  }[];
  npcs: NpcView[];
  resources: { id: string; name: string }[];
  fishingSpots: {
    id: string;
    name: string;
    description: string;
    stamina: number;
    odds: { itemId: string | null; name: string; icon: string; weight: number; chance: number }[];
  }[];
  enemies: { id: string; name: string; level: number; archetype: string; hp: number; icon: string }[];
  boss: { id: string; name: string; level: number; worldBoss: boolean; hp: number; maxHp: number | null } | null;
  hiddenHint: string | null;
}

export interface QuestObjectiveView {
  id: string;
  text: string;
  done: number;
  count: number;
  type: string;
  target: string;
  npcName?: string;
  locationName?: string;
  itemName?: string;
  have?: number;
  canDeliver?: boolean;
  hint?: string;
}

export interface QuestView {
  id: string;
  name: string;
  status: 'active' | 'complete' | 'claimed';
  giverName: string;
  world: string;
  text: string;
  completion: string;
  repeatable: boolean;
  objectives: QuestObjectiveView[];
  rewards: { xp: number; gold: number; item?: string; ability?: string; title?: string; reputation?: number };
}

export interface QuestOffer {
  id: string;
  name: string;
  minLevel: number;
  giverName: string;
  text: string;
  objectives: { id: string; text: string; type: string; count: number }[];
  rewards: QuestView['rewards'];
  repeatable: boolean;
  locked?: string;
}

export interface FormRequirementView {
  questId: string;
  questName: string;
  questMet: boolean;
  bossId: string;
  bossName: string;
  bossMet: boolean;
  itemId: string;
  itemName: string;
  itemQty: number;
  itemHave: number;
  itemUnkept: number;
  itemMet: boolean;
  missing: string[];
  ready: boolean;
}

export interface ActiveFormView {
  id: string;
  name: string;
  icon: string;
  remaining: number;
  effect: string;
}

export interface TrainerOffer {
  abilityId: string;
  name: string;
  tree: string;
  description: string;
  rarity: string;
  minLevel: number;
  cost: number;
  trainer: string;
  known: boolean;
  locked?: string;
  mastery: number;
  form?: FormRequirementView;
}

export interface StatusView {
  id: string;
  name: string;
  kind: string;
  stacks: number;
  description: string;
  remaining?: number;
}

export interface CombatView {
  id: string;
  kind: string;
  round: number;
  enemy: {
    id: string;
    contentId: string;
    name: string;
    level: number;
    hp: number;
    maxHp: number;
    archetype: string;
    icon: string;
    isBoss: boolean;
    phaseName: string | null;
    telegraph: string | null;
    statuses: StatusView[];
    weak: string[];
    resist: string[];
    lore?: string;
  };
  player: {
    hp: number;
    maxHp: number;
    energy: number;
    maxEnergy: number;
    stamina: number;
    maxStamina: number;
    statuses: StatusView[];
    guarding: boolean;
    evading: boolean;
  };
  worldBoss: { hp: number; maxHp: number } | null;
  shared: { name: string; level: number; damage: number }[] | null;
  raid: { id: string; name: string; partySize: number; mechanics: string[] } | null;
  log: string[];
  logTotal?: number;
  total?: number;
  logs?: string[];
  lines?: string[];
  entries?: string[];
  messages?: string[];
  rows?: string[];
}

export interface MarketListing {
  id: string;
  sellerName: string;
  price: number;
  item: ItemView;
  createdAt: number;
}

export interface BuybackView {
  id: string;
  buybackId?: string;
  item: ItemView;
  name?: string;
  qty: number;
  price: number;
  pricePaid?: number;
  soldAt: number;
  expiresAt?: number;
  timeLeft?: number;
  timeLeftMs?: number;
  remainingMs?: number;
  timeLeftLabel?: string;
  timeLeftText?: string;
  timeLeftFormatted?: string;
  remainingText?: string;
  timeText?: string;
}

export interface BossBoardEntry {
  rank: number;
  name: string;
  damage: number;
  worldId: string;
  worldName: string;
  cursor: string;
}

export interface BossBoardPage {
  entries: BossBoardEntry[];
  total: number;
  pageSize: number;
  standing: BossBoardEntry | null;
}

export interface BossState {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  status: string;
  respawnAt: number;
  contributors: number;
  kind: 'world' | 'cross';
  worlds: { worldId: string; worldName: string; damage: number; share: number; contributors: number }[];
  top: BossBoardEntry[];
  topTotal: number;
  topPageSize: number;
  standing: BossBoardEntry | null;
}

export interface FactionRef {
  id: string;
  name: string;
  color: string;
}

export interface WarStanding extends FactionRef {
  points: number;
}

export interface WarWorldView {
  id: string;
  name: string;
  owner: FactionRef | null;
  status: 'scheduled' | 'active' | 'settled';
  open: boolean;
  startsAt: number;
  endsAt: number;
  nextOpensAt: number;
  myPoints: number;
  standings: WarStanding[];
  minPointsToClaim: number;
}

export interface VendorItemView {
  templateId: string;
  name: string;
  kind: string;
  slot: string;
  tier: number;
  icon: string;
  minLevel: number;
  desc: string;
  price: number;
  basePrice: number;
  repRequired: number;
  rankName: string;
  unlocked: boolean;
  affordable: boolean;
}

export interface FactionVendorView {
  factionId: string;
  factionName: string;
  color: string;
  npcName: string;
  title: string;
  greeting: string;
  location: { worldId: string; worldName: string; locationId: string; name: string };
  accessible: boolean;
  reason: string;
  discount: boolean;
  rankDiscount: boolean;
  items: VendorItemView[];
}

export interface FactionWarView {
  serverNow: number;
  worlds: WarWorldView[];
  me: (FactionRef & { points: number }) | null;
  openWorlds: number;
  nextWindowAt: number;
  maxPointsPerWar: number;
  history: {
    id?: string;
    worldId: string;
    worldName: string;
    cycle: number;
    settledAt: number;
    winner: FactionRef | null;
    winnerPoints?: number | null;
    myPoints?: number;
    myFactionPoints?: number;
    myRank?: number | null;
    cursor?: string;
  }[];
  historyTotal?: number;
  totalHistory?: number;
  settlementsTotal?: number;
  totalSettlements?: number;
  historyPageSize?: number;
  historyLimit?: number;
  vendor: FactionVendorView | null;
}

export interface RaidView {
  id: string;
  name: string;
  worldId: string;
  worldName: string;
  locationId: string;
  locationName: string;
  description: string;
  lore: string;
  minLevel: number;
  minPower: number;
  partySize: number;
  boss: { id: string; name: string; level: number; hp: number; icon: string };
  mechanics: { id: string; name: string; atHp: number; description: string }[];
  resetAt: number;
  locked: boolean;
  clearedAt: number | null;
  canEnter: boolean;
  issue: string | null;
  party: { id: string; size: number; maxSize: number; ready: number; leader: string; atLocation: number } | null;
}

/** The closed set of things the board may say. Mirrors the server's list. */
export type NoticeKind =
  | 'party_invite'
  | 'guild_invite'
  | 'friend_request'
  | 'market_sold'
  | 'achievement'
  | 'ambition_settled'
  | 'profession_tier'
  | 'profession_recipe'
  | 'prestige'
  | 'faction_war_closed'
  | 'world_rotation'
  | 'arena_timeout'
  | 'arena_result'
  | 'trade_settled';

/** Where a notice may send the reader: an intent, not a URL. */
export type NoticeAction = 'open-social' | 'market' | 'bounties' | 'guild' | 'party' | 'arena' | 'character' | 'trade';

export interface NoticeView {
  id: string;
  kind: NoticeKind;
  label: string;
  title: string;
  body: string;
  action: NoticeAction | null;
  read: boolean;
  createdAt: number;
}

export interface NoticeList {
  notices: NoticeView[];
  unread: number;
  total: number;
  cap: number;
}

/** One patch-note entry, exactly as the server's content defines it. */
export interface NoteView {
  id: string;
  /** UTC day, YYYY-MM-DD. */
  date: string;
  title: string;
  body: string;
  tags: string[];
  /** True when this entry arrived after the account's seen marker. */
  isNew: boolean;
}

export interface NotesPage {
  notes: NoteView[];
  hasEarlier: boolean;
  nextBefore: string | null;
  seenEntryId: string | null;
  /** Entries newer than the marker, across the whole feed. */
  unread: number;
  total: number;
  pageSize: number;
}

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
  nextId: FirstStepId | null;
  complete: boolean;
  dismissed: boolean;
  title: string;
}

export interface DungeonRoomView {
  number: number;
  enemyId: string;
  name: string;
  level: number;
  hp: number;
  attack: number;
  defense: number;
  miniBoss: boolean;
}

export interface DungeonRunView {
  id: string;
  status: 'active' | 'cleared' | 'abandoned' | 'defeated';
  roomIndex: number;
  roomsCleared: number;
  totalRooms: number;
  currentRoom: DungeonRoomView | null;
  rooms: DungeonRoomView[];
  inRoom: boolean;
  paid: boolean;
  reward: { gold: number; xp: number };
  startedAt: number;
  endedAt: number | null;
  clearedAt: number | null;
  participants: { charId: string; name: string; active: boolean }[];
}

export interface DungeonView {
  locationId: string;
  worldId: string;
  name: string;
  tier: number;
  totalRooms: number;
  miniBoss: { name: string; level: number; hp: number };
  clearReward: { gold: number; xp: number };
  rooms: DungeonRoomView[];
  active: boolean;
  canStart: boolean;
  issue: string | null;
  run: DungeonRunView | null;
}

export interface GameState {
  /** The server clock when this payload was built, in epoch milliseconds. */
  serverNow: number;
  character: CharacterView;
  /** Whether today's daily reward is still waiting, for the rail badge. */
  daily: {
    canClaim: boolean;
    streak: number;
    gold: number;
    xp: number;
    cosmetic: boolean;
    freezes: number;
    graceAvailable: boolean;
    bankedDays: number;
    welcomeReady: boolean;
  };
  /** The first pinned ambition, one line, or null when the board is empty. */
  goalCue: string | null;
  /** Server count of unread letters. The badge shows this number, never a guess. */
  mailUnread: number;
  /** Server count of unread notices whose subject is still open. */
  noticesUnread: number;
  /** Patch notes newer than this account's seen marker, for the What's New badge. */
  notesUnread: number;
  /** Server count of finished hunts waiting for a claim, for the PLAY badge. */
  bountyClaimable: number;
  /** The first hour, read from state the server already keeps. */
  firstSteps: FirstStepsView;
  /** Ids of untouched systems whose one-line hint is not dismissed yet. */
  panelHints: string[];
  location: LocationView;
  world: {
    id: string;
    name: string;
    tier: number;
    tagline: string;
    lore: string;
    palette: [string, string];
    image: string;
    minPower: number;
    hazards: string[];
    locations: { id: string; name: string; kind: string; danger: number; reached: boolean }[];
  };
  inventory: { items: ItemView[]; equipped: Record<string, ItemView | null>; capacity: number };
  buybackShelf?: BuybackView[];
  /** Four free arrangements of owned equipment. */
  loadouts: LoadoutsView;
  abilities: { known: AbilityView[]; trainers: TrainerOffer[] };
  quests: {
    active: QuestView[];
    completed: QuestView[];
    available: QuestOffer[];
    counts: { active: number; complete: number; claimed: number };
  };
  encounter: CombatView | null;
  worldBoss: BossState | null;
  nearby: {
    charId: string;
    name: string;
    level: number;
    power: number;
    worldId: string;
    locationId: string;
    locationName: string;
    avatar: AvatarView | null;
  }[];
  factions: FactionView[];
  factionWar: FactionWarView;
  raids: RaidView[];
  /** The dungeon run board for the current dungeon location, if any. */
  dungeon: DungeonView | null;
  market: { listings: MarketListing[]; mine: MarketListing[]; total: number };
  consumables: {
    id: string;
    name: string;
    qty: number;
    minLevel: number;
    effect?: { heal?: number; energy?: number; stamina?: number; cure?: string; teaches?: string; xp?: number };
  }[];
  chat: { id: number; channel: string; author: string; text: string; at: number }[];
  /** Guild and party tabs the server says this character may open now. */
  chatChannels: ('guild' | 'party')[];
  onlineCount: number;
  worldOnlineCount?: number;
  hereCount?: number;
  events: LiveEventView[];

  /** Appearance only: what this character wears, one cosmetic per slot. */
  cosmetics: { equipped: { slot: string; id: string; name: string; colors: [string, string] }[] };
  /** Earned travel companions: per-character ownership, active choice and rule. */
  travelCompanions: TravelCompanionsView;
}

export interface TravelCompanionChip {
  id: string;
  name: string;
  species: string;
  staminaDiscountPct: number;
}

export interface TravelCompanionView {
  id: string;
  name: string;
  species: string;
  worldId: string;
  worldName: string;
  description: string;
  staminaDiscountPct: number;
  glyph: string;
  condition: string;
  conditionMet: boolean;
  owned: boolean;
  active: boolean;
}

export interface TravelCompanionsView {
  activeId: string | null;
  active: TravelCompanionView | null;
  roster: TravelCompanionView[];
  rule: string;
}

export interface WorldWindow {
  worldId: string;
  worldName: string;
  tier: number;
  headline: string;
  opensAt: number;
  opensOn: string;
  scheduledAt: number;
  scheduledOn: string;
  open: boolean;
  daysLeft: number;
  onSchedule: boolean;
  reason: string;
}

export interface CadenceView {
  days: number;
  epoch: string;
  now: number;
  cadence: { nextWindowAt: number; nextWindowOn: string; daysToNextWindow: number };
  open: number;
  total: number;
  nextRelease: { worldId: string; worldName: string; opensAt: number; opensOn: string; daysLeft: number } | null;
  windows: WorldWindow[];
}

export interface Bootstrap {
  contentVersion: string;
  species: {
    id: string;
    name: string;
    description: string;
    modifiers: Partial<Record<AttrKey, number>>;
    /** Born strength, as fractions of the finished sheet. */
    percentBonus: Partial<Record<AttrKey, number>>;
    /** The same bonus written out for the card, e.g. "+8% Strength · …". */
    percentText: string;
    trait: { name: string; description: string; effect: Partial<Record<AttrKey, number>> };
    affinity: string;
    palette: [string, string];
  }[];
  backgrounds: {
    id: string;
    name: string;
    description: string;
    modifiers: Partial<Record<AttrKey, number>>;
    gold: number;
    ability: string;
    itemTemplate: string;
    /** The names the creation card prints for the starting art and item. */
    abilityName: string;
    itemName: string;
  }[];
  origins: {
    id: string;
    name: string;
    description: string;
    perk: string;
    gold: number;
    /** False while the world's cadence window has not arrived. */
    open: boolean;
    opensOn: string;
  }[];
  talents: { id: string; name: string; description: string }[];
  physiques: { id: string; name: string; description: string }[];
  bloodlines: { id: string; name: string; description: string }[];
  worlds: {
    id: string;
    name: string;
    tier: number;
    tagline: string;
    palette: [string, string];
    minPower: number;
    image: string;
    hubLocation: string;
    /** Where the Nexus Plaza door into this world lands. */
    gateLocation: string;
  }[];
  attributeKeys: AttrKey[];
  rarities: { id: string; name: string; color: string; affixes: number; multiplier: number }[];
  trees: string[];
  /** The creation step and the Mirror read the same option catalog. */
  customization: CustomizationCatalog;
}

export interface CustomizationOption {
  id: string;
  label: string;
  art?: string;
  tint?: string;
  blend?: 'multiply' | 'overlay';
  opacity?: number;
}

export interface CustomizationField {
  id: string;
  label: string;
  kind: 'art' | 'tint' | 'base' | 'aura';
  layer: string;
  group?: 'identity' | 'face' | 'body' | 'aura';
  options: CustomizationOption[];
}

export interface BaseVariant {
  art: string;
  skinMask: string;
}

export interface CustomizationCatalog {
  fields: CustomizationField[];
  /** Species id -> the look every character of that species starts with. */
  defaults: Record<string, Record<string, string>>;
  /** Species id -> build id -> presentation -> base and mask. */
  baseVariants: Record<string, Record<string, Record<string, BaseVariant>>>;
  /** Species id -> presentation -> server hair placement. */
  hairAnchors: Record<string, Record<string, HairAnchor>>;
  faceAnchors?: Record<string, Record<string, FaceAnchor>>;
  earsLocked: string[];
  /** The full body anchor table, so the Mirror preview warps like the sheet. */
  bodyAnchors?: { slots: Record<string, string[]>; bodies: Record<string, AvatarWarpBody> };
}

export interface Codex {
  worlds: {
    id: string;
    name: string;
    tier: number;
    tagline: string;
    lore: string;
    minPower: number;
    hazards: string[];
    palette: [string, string];
    image: string;
    locations: { id: string; name: string; kind: string; danger: number; description: string }[];
  }[];
  abilities: {
    id: string;
    name: string;
    tree: string;
    category: string;
    rarity: string;
    description: string;
    power: number;
    element: string;
    cost: { energy?: number; stamina?: number };
    cooldown: number;
    minLevel: number;
    questOnly: boolean;
    icon: string;
  }[];
  bestiary: {
    id: string;
    name: string;
    level: number;
    archetype: string;
    lore: string;
    icon: string;
    isBoss: boolean;
    weak: string[];
    resist: string[];
    faced?: number;
    felled?: number;
    firstFelledAt?: number | null;
  }[];
  summary?: {
    distinctFaced: number;
    distinctFelled: number;
    total: number;
    bossesFelled: number;
    bossesTotal: number;
  };
  items: {
    id: string;
    name: string;
    kind: string;
    slot: string;
    tier: number;
    icon: string;
    minLevel: number;
    desc: string;
  }[];
  rarities: { id: string; name: string; color: string; affixes: number }[];
  factions: {
    id: string;
    name: string;
    alignment: string;
    description: string;
    ranks: { name: string; rep: number; perk: string }[];
  }[];
  quests: { id: string; name: string; world: string; minLevel: number; giverName: string; text: string }[];
  recipes: {
    id: string;
    name: string;
    output: string;
    qty: number;
    gold: number;
    materials: { id: string; qty: number }[];
    minLevel: number;
    description: string;
    profession: 'smithing' | 'alchemy';
    tier: number;
    discovery: 'known' | 'tier' | 'gather' | 'fish' | 'salvage';
    /** True when the output is gear, so quality can roll. */
    rollsQuality: boolean;
    /** The exact condition that reveals an undiscovered recipe. */
    unlock: string;
    /** True when this character may craft it. Always true for a guest. */
    learned: boolean;
    /** Why it is refused right now, or null. */
    locked: string | null;
  }[];
  professions: ProfessionView[];
  crafting: {
    tierThresholds: number[];
    quality: { tier: number; chances: { rarity: string; chance: number }[] }[];
    refund: { tier: number; chance: number }[];
    gatherBonusTier: number;
    alchemyBonusTier: number;
  };
  xpCurve: { level: number; xp: number }[];
}

export interface SessionCharacter {
  id: string;
  name: string;
  level: number;
  power: number;
  species: string;
  worldId: string;
  locationId: string;
}

export interface MeResponse {
  user: { id: string; username: string; role: 'player' | 'admin'; ageConfirmed?: boolean };
  characters: SessionCharacter[];
  active: string | null;
  state: GameState | null;
}

/** Counts only: the server never sends a recovery code except in a fresh set. */
export interface RecoveryCodeStatus {
  total: number;
  remaining: number;
  createdAt: number | null;
}

export interface RecoveryCodeSet {
  codes: string[];
  createdAt: number | null;
}

export type AdminContentKind = 'enemy' | 'item' | 'ability' | 'raid';

export interface AdminContentField {
  key: string;
  label: string;
  type: 'int' | 'number';
  min: number;
  max: number;
  step: number;
  base: number;
  value: number;
  overridden: boolean;
}

export interface AdminContentEntry {
  kind: AdminContentKind;
  id: string;
  name: string;
  subtitle: string;
  fields: AdminContentField[];
}

export interface AdminAuditEntry {
  id: number;
  at: number;
  actor: string | null;
  event: 'content_update' | 'content_reset';
  detail: Record<string, unknown>;
}

export interface AdminContentOverview {
  revision: number;
  kinds: { kind: AdminContentKind; label: string }[];
  entries: AdminContentEntry[];
  overrides: number;
  audit: AdminAuditEntry[];
}

/* ------------------------------------------------------------- live events --- */

export type LiveEventKind = 'xp' | 'gold' | 'drops' | 'war' | 'quest';

export interface LiveEventView {
  id: string;
  kind: LiveEventKind;
  kindLabel: string;
  label: string;
  note: string;
  multiplier: number;
  worldId: string | null;
  worldName: string | null;
  startsAt: number;
  endsAt: number;
  endedAt: number | null;
  status: 'scheduled' | 'active' | 'ended';
  remainingMs: number;
  createdBy: string | null;
  createdAt: number;
  source: 'operator' | 'rotation';
}

export interface UpcomingEventView {
  id: string;
  kind: LiveEventKind;
  kindLabel: string;
  label: string;
  multiplier: number;
  worldId: string | null;
  worldName: string | null;
  startsAt: number;
  endsAt: number;
}

export interface AdminEventsOverview {
  events: LiveEventView[];
  active: LiveEventView[];
  kinds: { kind: LiveEventKind; label: string; short: string; unit: string }[];
  total?: number;
  eventsTotal?: number;
  pageSize?: number;
  eventsPageSize?: number;
}

export interface AdminBetaOverview {
  generatedAt: number;
  windowDays: number;
  since: number;
  funnel: { step: string; label: string; users: number; conversion: number | null; dropOff: number }[];
  balance: {
    levels: { band: string; count: number }[];
    combat: { started: number; victories: number; defeats: number; winRate: number | null };
    economy: { characters: number; gold: number; avgGold: number; openListings: number };
  };
  activity: { day: string; users: number }[];
  telemetry: { events: number; lastAt: number | null };
}

export interface AdminPlayerSummary {
  userId: string;
  username: string;
  role: 'player' | 'admin';
  createdAt: number;
  banned: boolean;
  banReason: string | null;
  bannedUntil: number | null;
  characterCount: number;
  topLevel: number | null;
  activeName: string | null;
  lastSeen: number | null;
  online: boolean;
}

export interface AdminPlayerCharacter {
  id: string;
  name: string;
  level: number;
  xp: number;
  xpNeeded: number;
  gold: number;
  power: number;
  species: string;
  worldId: string;
  worldName: string;
  locationId: string;
  lastSeen: number;
  online: boolean;
  nameHistory: { name: string; renamedAt: number; source: 'player' | 'admin' }[];
}

export interface AdminPlayerDetail {
  user: {
    id: string;
    username: string;
    role: 'player' | 'admin';
    createdAt: number;
    banned: boolean;
    banReason: string | null;
    bannedUntil: number | null;
    sessions: number;
  };
  characters: AdminPlayerCharacter[];
  online: boolean;
}

export interface AdminActivityEntry {
  id: number;
  at: number;
  actor: string | null;
  event: string;
  detail: Record<string, unknown>;
}

export interface AdminPlayersOverview {
  players: AdminPlayerSummary[];
  activity: AdminActivityEntry[];
}

export interface AdminAbilityEntry {
  id: string;
  name: string;
  tree: string;
  category: string;
  rarity: string;
  minLevel: number;
  description: string;
  learned: boolean;
  mastery: number;
  uses: number;
}

export interface AdminChoice {
  id: string;
  name: string;
  description: string;
  note: string;
}

export interface AdminCustomization {
  id: string;
  userId: string;
  name: string;
  level: number;
  xp: number;
  xpNeeded: number;
  gold: number;
  skillPoints: number;
  attributePoints: number;
  prestige: number;
  species: string;
  origin: string;
  background: string;
  alignment: string;
  talent: string;
  physique: string;
  bloodline: string;
  potential: number;
  attrs: Record<string, number>;
  professions: Record<string, number>;
  titles: string[];
  faction: string | null;
  factionRank: number;
  factionRep: number;
  abilities: AdminAbilityEntry[];
  catalog: {
    species: AdminChoice[];
    origins: AdminChoice[];
    backgrounds: AdminChoice[];
    talents: AdminChoice[];
    physiques: AdminChoice[];
    bloodlines: AdminChoice[];
    attributes: { key: string; label: string }[];
    alignments: string[];
    factions: { id: string; name: string; ranks: { name: string; rep: number }[] }[];
    professions: string[];
  };
}

export interface CompanionChipView {
  id: string;
  name: string;
  species: string;
  art: string | null;
  palette: [string, string];
  bond: number;
  tier: number;
  tierName: string;
  pose: string | null;
}

export interface CompanionFeedItemView {
  inventoryId: string;
  templateId: string;
  name: string;
  qty: number;
  favourite: boolean;
  vendorSold: boolean;
  /** +5 for a favourite that is not sold, +1 otherwise. */
  value: number;
}

export type CompanionBonusChannel = 'xp' | 'health' | 'speed' | 'attack' | 'defense' | 'spellPower';

export interface ActiveCompanionBonus {
  companionId: string;
  name: string;
  channel: CompanionBonusChannel;
  label: string;
  description: string;
  tier: number;
  pct: number;
  nextTier: number | null;
  nextPct: number;
}

export interface CompanionView {
  id: string;
  name: string;
  species: string;
  worldId: string;
  worldName: string;
  art: string | null;
  palette: [string, string];
  lore: string[];
  unlocked: boolean;
  conditionMet: boolean;
  condition: string;
  levelNote: string | null;
  claimed: boolean;
  active: boolean;
  claimedAt: number | null;
  bondPoints: number;
  overflowPoints: number;
  tier: number;
  tierName: string;
  nextThreshold: number | null;
  progress: number;
  pips: { tier: number; reached: boolean }[];
  titles: { tier: number; title: string; earned: boolean }[];
  pose: { label: string; unlocked: boolean };
  bonus: {
    channel: CompanionBonusChannel;
    label: string;
    description: string;
    currentPct: number;
    nextTier: number | null;
    nextPct: number;
    active: boolean;
  };
  codex: { tier: number; text: string; unlocked: boolean }[];
  favouriteFoods: { id: string; name: string; vendorSold: boolean; value: number }[];
  feedsToday: number;
  feedsLeft: number;
  killsToday: number;
  killCap: number;
  feedables: CompanionFeedItemView[];
}

export interface CompanionRosterView {
  companions: CompanionView[];
  activeId: string | null;
  caps: {
    bondTiers: number[];
    killDailyCap: number;
    feedsPerDay: number;
    feedsPerCompanion: number;
    bonusPerTier: number;
    bonusMaxPct: number;
  };
  today: string;
}

export interface MentorshipChipView {
  role: 'mentor' | 'mentee';
  name: string;
}

export interface MentorshipMilestoneView {
  id: string;
  label: string;
  description: string;
  points: number;
  gold: number;
  itemName: string;
  reached: boolean;
  preMet: boolean;
  claimed: boolean;
  graduates: boolean;
}

export interface MentorshipPairView {
  id: string;
  role: 'mentor' | 'mentee';
  otherName: string;
  otherLevel: number;
  status: 'pending' | 'active' | 'ended' | 'graduated' | 'expired';
  createdAt: number;
  acceptedAt: number | null;
  closedAt: number | null;
  claimedCount: number;
  pointsEarned: number;
  milestones: MentorshipMilestoneView[];
  cursor: string;
}

export interface MentorshipHistoryPage {
  history: MentorshipPairView[];
  entries: MentorshipPairView[];
  items: MentorshipPairView[];
  total: number;
  historyTotal: number;
  pageSize: number;
}

export interface MentorshipRequestView {
  id: string;
  name: string;
  level: number;
  role: 'mentor' | 'mentee';
  createdAt: number;
  expiresAt: number;
}

export interface MentorshipView {
  role: 'mentor' | 'mentee' | null;
  eligibility: { canMentor: boolean; canMentee: boolean; graduated: boolean; reason: string };
  points: {
    mentorPoints: number;
    nextLifetime: { points: number; title: string } | null;
    lifetimeTitles: { points: number; title: string; earned: boolean }[];
    milestoneTitles: { at: number; title: string; earned: boolean }[];
  };
  activeMentees: number;
  maxMentees: number;
  acceptedToday: number;
  maxNewPerDay: number;
  pairs: MentorshipPairView[];
  incoming: MentorshipRequestView[];
  outgoing: MentorshipRequestView[];
  history: MentorshipPairView[];
  historyTotal: number;
  historyPageSize: number;
  catalog: {
    milestones: { id: string; label: string; description: string; points: number; gold: number; itemName: string }[];
    mentorMilestoneTitles: { at: number; title: string }[];
    lifetimeTitles: { points: number; title: string }[];
    caps: {
      mentorMinLevel: number;
      menteeMaxLevel: number;
      graduationLevel: number;
      maxMentees: number;
      maxNewPerDay: number;
      requestTtlDays: number;
      goldTotal: number;
      pointsTotal: number;
    };
  };
}

export interface PartyMemberView {
  charId: string;
  name: string;
  level: number;
  species: string;
  leader: boolean;
  ready: boolean;
  joinedAt: number;
  avatar: AvatarView;
  companion: CompanionChipView | null;
}

export interface PartyView {
  id: string;
  leaderCharId: string;
  worldId: string;
  locationId: string;
  maxSize: number;
  lootRule: string;
  status: 'open' | 'closed' | 'disbanded';
  createdAt: number;
  updatedAt: number;
  members: PartyMemberView[];
  nextSpoilsName?: string | null;
}

export interface OpenPartyView {
  id: string;
  leaderName: string;
  leaderAvatar: AvatarView;
  worldId: string;
  locationId: string;
  members: number;
  maxSize: number;
  lootRule: string;
  createdAt: number;
}

export interface FriendEntry {
  charId: string;
  name: string;
  level: number;
  species: string;
  friendsSince: number;
  avatar: AvatarView;
}

export interface FriendRequestEntry {
  requestId: string;
  charId: string;
  name: string;
  level: number;
  createdAt: number;
  direction: 'incoming' | 'outgoing';
  /** Set only on a lapsed request: when the seven-day window closed it. */
  lapsedAt?: number;
  avatar: AvatarView;
}

export interface BlockedEntry {
  charId: string;
  name: string;
  level: number;
  blockedSince: number;
  avatar: AvatarView;
}

export interface SpoilView {
  id: string;
  item: { name: string; rarity: string; slot: string; icon: string; power: number };
  rule: string;
  resolvedAt: number;
  status: 'awarded' | 'unclaimed';
  winner: string | null;
  winnerCharId: string | null;
  winnerName: string | null;
  unclaimed: boolean;
  choices: { need: string[]; greed: string[]; pass: string[]; noAnswer: string[] };
  need: string[];
  greed: string[];
  pass: string[];
  noAnswer: string[];
  eligible: number;
  rolls: { name: string; value: number }[];
  callerChoice: 'need' | 'greed' | 'pass' | null;
  callerOutcome: 'won' | 'lost' | 'passed' | 'unclaimed';
  outcome: string;
  cursor: string;
}

export interface SpoilPage {
  spoils: SpoilView[];
  entries: SpoilView[];
  items: SpoilView[];
  total: number;
  spoilsTotal: number;
  pageSize: number;
}

export interface FriendsView {
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
  outgoing?: FriendRequestEntry[];
  /** Own requests that waited seven days with no answer; never a manual decline. */
  lapsed?: FriendRequestEntry[];
  /** Only the caller's own block list; the blocked player sees nothing here. */
  blocked: BlockedEntry[];
}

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
  claimable: boolean;
  periodEndsAt: number;
}

export interface BountyBoardView {
  serverNow: number;
  daily: BountyView[];
  weekly: BountyView[];
  dailyEndsAt: number;
  weeklyEndsAt: number;
  claimable: number;
  cue: string;
}

export interface MailItem {
  templateId: string;
  qty: number;
  name: string;
  icon: string;
}

export interface MailEntry {
  id: string;
  senderName: string;
  senderAvatar: AvatarView | null;
  fromSystem: boolean;
  subject: string;
  body: string;
  gold: number;
  items: MailItem[];
  createdAt: number;
  expiresAt: number;
  readAt: number | null;
  claimedAt: number | null;
  expired: boolean;
  returned: boolean;
}

/** One page of the open-party listing, plus the whole count. */
export interface OpenPartyPage {
  parties: OpenPartyView[];
  /** Every open party in this world with a free slot, not only this page. */
  total: number;
  pageSize: number;
}

export interface MailInbox {
  mail: MailEntry[];
  unread: number;
  cap: number;
  pageSize: number;
  /** Every letter the mailbox holds, not only the ones this page carries. */
  total: number;
}

export interface PartyInviteView {
  id: string;
  partyId: string;
  inviterCharId: string;
  inviterName: string;
  inviterLevel: number;
  inviterAvatar: AvatarView;
  members: number;
  maxSize: number;
  lootRule: string;
  worldId: string;
  locationId: string;
  createdAt: number;
  expiresAt: number;
}

export interface LootRollView {
  id: string;
  item: { name: string; rarity: string; slot: string; icon: string; power: number };
  rule: string;
  createdAt: number;
  expiresAt: number;
  eligible: number;
  votes: { name: string; choice: 'need' | 'greed' | 'pass' }[];
  myChoice: 'need' | 'greed' | 'pass' | null;
}

export interface LeaderboardNeighbour {
  name: string;
  value: number;
  rank: number;
  avatar: AvatarView;
}

export interface LeaderboardStanding {
  rank: number | null;
  total: number;
  value: number;
  ahead: LeaderboardNeighbour | null;
  behind: LeaderboardNeighbour | null;
}

export interface LeaderboardStandings {
  power: LeaderboardStanding;
  level: LeaderboardStanding;
  bossDamage: LeaderboardStanding;
}

export interface Leaderboards {
  power: {
    rank: number;
    name: string;
    level: number;
    power: number;
    species: string;
    prestige: number;
    pips: PrestigePip[];
    avatar: AvatarView;
    cursor?: string;
  }[];
  level: {
    rank: number;
    name: string;
    level: number;
    power: number;
    species: string;
    prestige: number;
    pips: PrestigePip[];
    avatar: AvatarView;
    cursor?: string;
  }[];
  bossDamage: { rank: number; name: string; damage: number; avatar: AvatarView; cursor?: string }[];
  /** True total boss damage across every contributor, for honest shares. */
  bossDamageTotal?: number;
  totalBossDamage?: number;
  bossTotalDamage?: number;
  bossTotal?: number;
  grandTotal?: number;
  /** The caller's own standing, present only for an active character. */
  you?: LeaderboardStandings;
  standing?: LeaderboardStandings;
}

export interface GuildBadge {
  name: string;
  tag: string;
}

/** The reasons a player report accepts. Fixed on the server too. */
export type ReportReason = 'harassment' | 'spam' | 'scam' | 'cheating' | 'name' | 'other';

export interface TradeItemView {
  inventoryId: string;
  name: string;
  slot: string;
  rarity: string;
  tier: number;
  upgrade: number;
  power: number;
  defense: number;
  qty: number;
  icon: string;
  affixes: { stat: string; value: number }[];
}

export interface TradeSideView {
  name: string;
  level: number;
  gold: number;
  items: TradeItemView[];
  locked: boolean;
  confirmed: boolean;
}

export type TradeStatus = 'invited' | 'open' | 'locked' | 'settled' | 'declined' | 'cancelled' | 'expired';

export interface TradeView {
  id: string;
  status: TradeStatus;
  version: number;
  side: 'inviter' | 'invitee';
  counterparty: { name: string; level: number };
  you: TradeSideView;
  them: TradeSideView;
  bothLocked: boolean;
  bothConfirmed: boolean;
  expiresAt: number;
  canEdit: boolean;
  eligible: TradeItemView[];
}

/** One row of the name search: public facts only. */
export interface PlayerSearchResult {
  name: string;
  species: string;
  speciesName: string;
  level: number;
  power: number;
  prestige: number;
  guild: GuildBadge | null;
  avatar: AvatarView;
  isSelf: boolean;
  isFriend: boolean;
  requestPending: boolean;
  pendingDirection: 'outgoing' | 'incoming' | null;
  blockedByMe: boolean;
}

export interface PlayerSearchView {
  query: string;
  minChars: number;
  limit: number;
  offset: number;
  total: number;
  results: PlayerSearchResult[];
  note: string;
  cursor: string | null;
  nextCursor: string | null;
  next: string | null;
  before: string | null;
  nextBefore: string | null;
  nextOffset: number | null;
  hasMore: boolean;
}

export interface PlayerReportView {
  id: number;
  at: number;
  reporter: string | null;
  target: string;
  reason: string;
  note: string;
  /** The chat line the reporter could see, read and kept by the server. */
  evidence: { channel: string; author: string; text: string; at: number } | null;
}

export interface Profile {
  name: string;
  level: number;
  power: number;
  species: string;
  speciesName: string;
  titles: string[];
  factionName: string | null;
  guild: GuildBadge | null;
  world: string;
  location: string;
  equipped: { slot: string; name: string; rarity: string; upgrade: number }[];
  bossDamage: number;
  avatar: AvatarView;
  /** Role and name only: no location, presence or account detail. */
  mentorship: MentorshipChipView | null;
  /** The active earned travel companion; null for a blocked pair. */
  travelCompanion: TravelCompanionChip | null;
  /** Shown only when the owner opted in; null otherwise. */
  formerName: string | null;
}

/** The server's answer to "may I rename, and when next?". */
export interface RenameHistoryEntry {
  name: string;
  nameLower: string;
  renamedAt: number;
  source: 'player' | 'admin';
}

export interface RenameView {
  name: string;
  cooldownDays: number;
  lastRenamedAt: number | null;
  nextRenameAt: number | null;
  canRename: boolean;
  free: true;
  formerName: string | null;
  formerNames: RenameHistoryEntry[];
  formerNameHistory: RenameHistoryEntry[];
  nameHistory: RenameHistoryEntry[];
  showFormerName: boolean;
}

export interface RewardItem {
  templateId: string;
  name?: string;
  rarity?: string;
  icon?: string;
  qty?: number;
}

export interface CombatRewards {
  xp: number;
  gold: number;
  items: RewardItem[];
  levelUps: number;
  titles: string[];
  bossDamage?: number;
  bossDefeated?: boolean;
  /** Set on a party kill: drops that became rolls instead of entering a bag. */
  partyRolls?: number;
}

export interface GuildMemberView {
  charId: string;
  name: string;
  level: number;
  prestige: number;
  pips: PrestigePip[];
  species: string;
  rank: 'leader' | 'officer' | 'member' | 'recruit';
  rankName: string;
  leader: boolean;
  contributedGold: number;
  contributedXp: number;
  joinedAt: number;
  avatar: AvatarView;
  companion: CompanionChipView | null;
}

export interface GuildMissionView {
  key: string;
  name: string;
  description: string;
  metric: 'kills' | 'gold' | 'items';
  progress: number;
  target: number;
  status: 'active' | 'complete';
  xp: number;
  gold: number;
}

export interface GuildUpgradeView {
  key: string;
  name: string;
  description: string;
  level: number;
  maxLevel: number;
  nextCost: number | null;
  effectText: string;
}

export interface GuildBankItemView {
  id: string;
  name: string;
  kind: string;
  rarity: string;
  rarityColor: string;
  tier: number;
  icon: string;
  qty: number;
  depositedByName: string | null;
  depositedAt: number;
}

export interface GuildBankLogView {
  seq: number;
  id: string;
  charName: string;
  action:
    | 'deposit'
    | 'withdraw'
    | 'gold_deposit'
    | 'gold_spend'
    | 'founded'
    | 'member_join'
    | 'member_leave'
    | 'member_kick'
    | 'member_rank'
    | 'member_transfer';
  detail: string;
  amount: number;
  at: number;
}

export interface GuildBankLogPage {
  entries: GuildBankLogView[];
  total: number;
  pageSize: number;
}

export interface GuildInviteView {
  id: string;
  guildId: string;
  guildName: string;
  guildTag: string;
  inviterName: string;
  members: number;
  memberLimit: number;
  createdAt: number;
  expiresAt: number;
}

export interface GuildPendingInviteView {
  id: string;
  inviteeName: string;
  createdAt: number;
  expiresAt: number;
}

export interface GuildView {
  id: string;
  name: string;
  tag: string;
  motto: string;
  announcement: { text: string; byName: string | null; at: number } | null;
  leaderCharId: string | null;
  leaderName: string;
  treasury: number;
  xp: number;
  level: number;
  levelXp: number;
  nextLevelXp: number | null;
  memberCount: number;
  memberLimit: number;
  bankSlotsUsed: number;
  bankSlotLimit: number;
  rank: 'leader' | 'officer' | 'member' | 'recruit';
  permissions: string[];
  members: GuildMemberView[];
  missions: GuildMissionView[];
  upgrades: GuildUpgradeView[];
  bank: GuildBankItemView[];
  log: GuildBankLogView[];
  /** Every movement the guild has logged. */
  logTotal: number;
  logPageSize: number;
  invites: GuildPendingInviteView[];
}

/* -------------------------------------------------------------- expedition --- */

/** One of the three stage thresholds on the shared bar. */
export interface ExpeditionStageView {
  at: number;
  label: string;
  reached: boolean;
}

export interface ExpeditionContributorView {
  name: string;
  points: number;
  you: boolean;
  cursor?: string;
}

export interface ExpeditionContributorsPage {
  contributors: ExpeditionContributorView[];
  entries: ExpeditionContributorView[];
  results: ExpeditionContributorView[];
  rows: ExpeditionContributorView[];
  total: number;
  totalContributors: number;
  contributorsTotal: number;
  pageSize: number;
  contributorsPageSize: number;
  hasMore: boolean;
  cursor: string | null;
  nextCursor: string | null;
  next: string | null;
  before: string | null;
  nextBefore: string | null;
  nextOffset: number | null;
  standing: ExpeditionContributorView | null;
}

/** One settled week, as the reader is allowed to see it. */
export interface ExpeditionHistoryView {
  key: string;
  name: string;
  periodStart: number;
  stage: number;
  target: number;
  progress: number;
  gold: number;
  yourGold: number;
  yourItems: string[];
  yourPoints: number;
  contributors: ExpeditionContributorView[];
  contributorsTotal: number;
  contributorsPageSize: number;
  contributorsCursor: string | null;
  contributorsHasMore: boolean;
  cursor: string;
}

export interface ExpeditionHistoryPage {
  history: ExpeditionHistoryView[];
  total: number;
  pageSize: number;
}

/** The guild's shared weekly job. Reading it rolls the week over. */
export interface ExpeditionView {
  serverNow: number;
  /** The next UTC midnight, when every member's daily cap is whole again. */
  capResetsAt: number;
  key: string;
  name: string;
  description: string;
  worldId: string;
  worldName: string;
  periodStart: number;
  periodEnd: number;
  target: number;
  progress: number;
  percent: number;
  stage: number;
  stages: ExpeditionStageView[];
  /** Gold the guild has banked so far, and the whole pool. */
  bankedGold: number;
  poolGold: number;
  itemCount: number;
  guildXp: number;
  /** How this week's target was set, in words. */
  targetNote: string;
  you: { points: number; today: number; cap: number; overflow: number; lastGold: number | null };
  contributors: ExpeditionContributorView[];
  contributorsTotal: number;
  contributorsPageSize: number;
  contributorsCursor: string | null;
  contributorsHasMore: boolean;
  /** Item names appear only after settlement. */
  pool: { gold: number; items: number };
  history: ExpeditionHistoryView[];
  historyTotal: number;
  historyPageSize: number;
  cue: string | null;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'good' | 'bad' | 'loot';
}

export interface ChatLine {
  id: number;
  channel: string;
  author: string;
  text: string;
  at: number;
  kind?: 'chat' | 'system' | 'pm' | 'self';
}

/* ------------------------------------------------------------------ arena --- */

export interface ArenaAbilityView {
  id: string;
  name: string;
  cost: { energy?: number; stamina?: number };
  cooldown: number;
  ready: boolean;
  element: string;
  power: number;
  heal: number;
  description: string;
}

export interface ArenaFighterView {
  name: string;
  level: number;
  prestige: number;
  pips: PrestigePip[];
  rating: number;
  avatar: AvatarView | null;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  stamina: number;
  maxStamina: number;
  statuses: { id: string; name: string; kind: string; remaining: number; description: string }[];
  guard: boolean;
  evade: boolean;
  missedTurns: number;
  abilities?: ArenaAbilityView[];
}

export interface ArenaMatchView {
  id: string;
  mode: 'async' | 'live';
  status: 'active' | 'finished' | 'forfeit' | 'expired';
  round: number;
  you: ArenaFighterView;
  opponent: ArenaFighterView;
  opponentRating: number;
  waiting: boolean;
  deadline: number;
  outcome: 'ongoing' | 'victory' | 'defeat' | 'expired';
  ratingDelta: number;
  note: string | null;
  log: { text: string; kind: string }[];
  logTotal?: number;
  total?: number;
  logs?: { text: string; kind: string }[];
  lines?: { text: string; kind: string }[];
  entries?: { text: string; kind: string }[];
  messages?: { text: string; kind: string }[];
  rows?: { text: string; kind: string }[];
}

export interface ArenaDefenseView {
  tactics: 'aggressive' | 'balanced' | 'defensive';
  power: number;
  version: number;
  updatedAt: number;
  abilities: number;
}

export interface ArenaHistoryEntry {
  id: string;
  mode: 'async' | 'live';
  opponentName: string;
  result: 'win' | 'loss' | 'expired';
  ratingDelta: number;
  rated: boolean;
  at: number;
}

export interface ArenaLadderEntry {
  rank: number;
  name: string;
  rating: number;
  bracket: string;
  wins: number;
  losses: number;
  avatar: AvatarView;
  cursor: string;
}

export interface ArenaLadderPage {
  ladder: ArenaLadderEntry[];
  total: number;
  pageSize: number;
}

export interface ArenaHistoryPage {
  history: ArenaHistoryEntry[];
  total: number;
  pageSize: number;
}

export interface ArenaView {
  serverNow: number;
  season: string;
  seasonLabel: string;
  seasonEndsAt: number;
  rating: number;
  peak: number;
  bracket: { id: string; label: string; color: string; title: string; min: number };
  nextBracket: { label: string; min: number } | null;
  wins: number;
  losses: number;
  streak: number;
  ratedMatches: number;
  rank: number | null;
  standing: ArenaLadderEntry | null;
  defense: ArenaDefenseView | null;
  defensesToday: number;
  defenseCap: number;
  activeMatch: ArenaMatchView | null;
  queue: { queued: boolean; since: number | null; window: number } | null;
  ladder: ArenaLadderEntry[];
  ladderTotal: number;
  ladderPageSize: number;
  history: ArenaHistoryEntry[];
  historyTotal: number;
  historyPageSize: number;
  seasonPayout: { season: string; rank: number; gold: number } | null;
}
