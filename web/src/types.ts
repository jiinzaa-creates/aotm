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
  effect?: { heal?: number; energy?: number; teaches?: string; xp?: number };
  qty: number;
  equipped: boolean;
  slotLabel: string;
  value: number;
  rarityColor: string;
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

export interface CharacterView {
  id: string;
  name: string;
  species: string;
  speciesName: string;
  speciesPalette: [string, string];
  affinity: string;
  trait: { name: string; description: string };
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
  attack: number;
  spellPower: number;
  defense: number;
  crit: number;
  evasion: number;
  speed: number;
  gold: number;
  power: number;
  gearScore: number;
  attrs: Record<AttrKey, number>;
  attributePoints: number;
  skillPoints: number;
  titles: string[];
  talent: { name: string; description: string };
  physique: { name: string; description: string };
  bloodline: { name: string; description: string };
  faction: FactionView | null;
  professions: Record<string, number>;
  worldId: string;
  locationId: string;
  prestige: number;
}

export interface NpcView {
  id: string;
  name: string;
  title: string;
  role: string;
  greeting: string;
  quests: string[];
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
  exits: { id: string; name: string; kind: string; worldId: string; danger: number }[];
  portals: {
    id: string;
    to: string;
    toName: string;
    name: string;
    flavor: string;
    toll: number;
    locked: string | null;
  }[];
  npcs: NpcView[];
  resources: { id: string; name: string }[];
  enemies: { id: string; name: string; level: number; archetype: string; hp: number; icon: string }[];
  boss: { id: string; name: string; level: number; worldBoss: boolean; hp: number; maxHp: number | null } | null;
  hiddenHint: string | null;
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
  objectives: { id: string; text: string; done: number; count: number }[];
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
}

export interface StatusView {
  id: string;
  name: string;
  kind: string;
  stacks: number;
  description: string;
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
  log: string[];
}

export interface MarketListing {
  id: string;
  sellerName: string;
  price: number;
  item: ItemView;
  createdAt: number;
}

export interface BossState {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  status: string;
  respawnAt: number;
  contributors: number;
  top: { name: string; damage: number }[];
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
  items: VendorItemView[];
}

export interface FactionWarView {
  worlds: WarWorldView[];
  me: (FactionRef & { points: number }) | null;
  openWorlds: number;
  nextWindowAt: number;
  history: {
    worldId: string;
    worldName: string;
    cycle: number;
    settledAt: number;
    winner: FactionRef | null;
  }[];
  vendor: FactionVendorView | null;
}

export interface GameState {
  character: CharacterView;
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
  abilities: { known: AbilityView[]; trainers: TrainerOffer[] };
  quests: {
    active: QuestView[];
    available: QuestOffer[];
    counts: { active: number; complete: number; claimed: number };
  };
  encounter: CombatView | null;
  worldBoss: BossState | null;
  nearby: { name: string; level: number; power: number; worldId: string; locationId: string; locationName: string }[];
  factions: FactionView[];
  factionWar: FactionWarView;
  market: { listings: MarketListing[]; mine: MarketListing[] };
  consumables: { id: string; name: string; qty: number; effect?: { heal?: number; energy?: number } }[];
  chat: { id: number; channel: string; author: string; text: string; at: number }[];
  onlineCount: number;
}

export interface Bootstrap {
  contentVersion: string;
  species: {
    id: string;
    name: string;
    description: string;
    modifiers: Partial<Record<AttrKey, number>>;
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
  }[];
  origins: { id: string; name: string; description: string; perk: string; gold: number }[];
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
  }[];
  attributeKeys: AttrKey[];
  rarities: { id: string; name: string; color: string; affixes: number; multiplier: number }[];
  trees: string[];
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
  }[];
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
  }[];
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
  user: { id: string; username: string };
  characters: SessionCharacter[];
  active: string | null;
  state: GameState | null;
}

export interface PartyMemberView {
  charId: string;
  name: string;
  level: number;
  species: string;
  leader: boolean;
  ready: boolean;
  joinedAt: number;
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
}

export interface OpenPartyView {
  id: string;
  leaderName: string;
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
}

export interface FriendRequestEntry {
  requestId: string;
  charId: string;
  name: string;
  level: number;
  createdAt: number;
  direction: 'incoming' | 'outgoing';
}

export interface FriendsView {
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
}

export interface PartyInviteView {
  id: string;
  partyId: string;
  inviterCharId: string;
  inviterName: string;
  inviterLevel: number;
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

export interface Leaderboards {
  power: { rank: number; name: string; level: number; power: number; species: string }[];
  level: { rank: number; name: string; level: number; power: number; species: string }[];
  bossDamage: { rank: number; name: string; damage: number }[];
}

export interface Profile {
  name: string;
  level: number;
  power: number;
  species: string;
  speciesName: string;
  titles: string[];
  factionName: string | null;
  world: string;
  location: string;
  equipped: { slot: string; name: string; rarity: string; upgrade: number }[];
  bossDamage: number;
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
  species: string;
  rank: 'leader' | 'officer' | 'member' | 'recruit';
  rankName: string;
  leader: boolean;
  contributedGold: number;
  contributedXp: number;
  joinedAt: number;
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
  id: string;
  charName: string;
  action: 'deposit' | 'withdraw' | 'gold_deposit' | 'gold_spend';
  detail: string;
  amount: number;
  at: number;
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
  leaderCharId: string;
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
  invites: GuildPendingInviteView[];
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
  rating: number;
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

export interface ArenaView {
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
  defense: ArenaDefenseView | null;
  defensesToday: number;
  defenseCap: number;
  activeMatch: ArenaMatchView | null;
  queue: { queued: boolean; since: number | null; window: number } | null;
  ladder: { rank: number; name: string; rating: number; bracket: string; wins: number; losses: number }[];
  history: ArenaHistoryEntry[];
  seasonPayout: { season: string; rank: number; gold: number } | null;
}
