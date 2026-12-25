/** Assembles the authoritative world state DTO the client renders. */
import { all, one } from '../db.ts';
import { ABILITY_BY_ID } from '../content/abilities.ts';
import {
  BACKGROUNDS_BY_ID,
  BLOODLINES,
  ORIGINS_BY_ID,
  PHYSIQUES,
  SPECIES_BY_ID,
  TALENTS,
  speciesPercentLine,
} from '../content/species.ts';
import { ITEM_BY_ID } from '../content/items.ts';
import { ENEMY_BY_ID, WORLD_BOSSES } from '../content/enemies.ts';
import { LOCATION_BY_ID, NPC_BY_ID, PORTALS_FROM, WORLD_BY_ID } from '../content/worlds.ts';
import { QUEST_BY_ID } from '../content/quests.ts';
import { DIALOGUE_BY_NPC } from '../content/dialogues.ts';
import type { Character, Element, StatusInstance } from '../core.ts';
import {
  chosenTitles,
  derivedFor,
  displayedTitles,
  knownAbilityIds,
  loadCharacterOrThrow,
  refundablePoints,
  respecCost,
  saveCharacter,
} from './character.ts';
import { activeCompanionBonus, type ActiveCompanionBonus } from './companionbonus.ts';
import { applyOutOfCombatStaminaRegen, type StaminaRecovery } from './stamina.ts';
import { xpToNext } from './formulas.ts';
import { activeEventViews, type EventView } from './events.ts';
import { activeQuestViews, availableQuests, completedQuestViews, questCounts } from './quests.ts';
import { discoveriesFor, npcsHere, trainerOffers } from './world.ts';
import { combatView, encounterForChar, inventoryConsumables } from './combat.ts';
import {
  buybackShelf,
  inventoryView,
  marketListings,
  marketTotal,
  myListings,
  type BuybackView,
  type ItemView,
  type MarketListing,
} from './inventory.ts';
import { factionViews, type FactionView } from './social.ts';
import { factionWarState, type FactionWarView } from './factionwar.ts';
import { partyForChar } from './party.ts';
import { chatChannelsFor, chatHistoryFor, type ChatLineView } from './chat.ts';
import { raidViewsFor, type RaidView } from './raids.ts';
import { dungeonViewFor, type DungeonView } from './dungeons.ts';
import { bossStateFor, worldBossAtLocation } from './worldboss.ts';
import { presenceInWorld, onlineCharacterIds, type PresenceSummary } from '../hub.ts';
import { blockedPeerIds } from './blocks.ts';
import { equippedCosmetics } from './cosmetics.ts';
import { isFounder } from './entitlements.ts';
import { dailySummary, type DailySummary } from './daily.ts';
import { goalCue } from './goals.ts';
import { syncAchievementRewards } from './achievements.ts';
import { professionViewsFor, type ProfessionView } from '../content/professions.ts';
import { FISHING_SPOTS_BY_LOCATION, FISHING_STAMINA, fishingOdds } from '../content/fishing.ts';
import { prestigeSummary, type PrestigeSummary } from './prestige.ts';
import { mailUnread } from './mail.ts';
import { bountyBoard } from './bounties.ts';
import { loadoutsFor, type LoadoutsView } from './loadouts.ts';
import { syncFactionRankTitle, tollWaivedFor } from './factionranks.ts';
import { noticesUnread } from '../notices.ts';
import { notesUnread } from './notes.ts';
import { firstStepsFor, panelHintsFor, syncFirstSteps, type FirstStepsView } from './firstSteps.ts';
import { activeFormFromStatuses, type ActiveFormView } from './forms.ts';
import {
  activeTravelCompanionFor,
  travelCompanionsFor,
  travelStaminaQuote,
  type TravelCompanionChip,
  type TravelCompanionsView,
} from './travelcompanions.ts';

const FORM_ICONS = new Map([
  ['surge', 'surge'],
  ['bloodlust', 'blood'],
  ['ascension', 'wings'],
]);

/** A player in the same world, with the look their cosmetics give. */
export type NearbyView = PresenceSummary;

export interface CharacterView {
  id: string;
  name: string;
  species: string;
  speciesName: string;
  speciesPalette: [string, string];
  affinity: string;
  trait: { name: string; description: string };
  /** Born strength, as fractions, so the client never guesses a number. */
  speciesPercent: Partial<Record<string, number>>;
  /** The same line the creation cards and the Codex entry show. */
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
  /** The respec the character sheet offers: free once, then 50 × level. */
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
  attrs: Record<string, number>;
  attributePoints: number;
  skillPoints: number;
  titles: string[];
  chosenTitles: string[];
  displayedTitles: string[];
  talent: { name: string; description: string };
  physique: { name: string; description: string };
  bloodline: { name: string; description: string };
  faction: FactionView | null;
  professions: Record<string, number>;
  /** The same counters read as tiers, thresholds and unlocks. Server-derived. */
  professionDetail: ProfessionView[];
  worldId: string;
  locationId: string;
  prestige: number;
  /** The Second Journey: gate, vow, keepsakes and pips, derived on the server. */
  prestigeView: PrestigeSummary;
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
  npcs: {
    id: string;
    name: string;
    title: string;
    role: string;
    greeting: string;
    quests: string[];
    /** Set only for an NPC with a dialogue tree; the Talk button reads this. */
    dialogueId: string | null;
  }[];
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

export interface AbilityView {
  id: string;
  name: string;
  tree: string;
  category: string;
  description: string;
  rarity: string;
  element: Element;
  power: number;
  cost: { energy?: number; stamina?: number };
  cooldown: number;
  mastery: number;
  icon: string;
  ready: boolean;
  cooldownLeft: number;
}

export interface GameState {
  /** The server clock when this payload was built, in epoch milliseconds. */
  serverNow: number;
  character: CharacterView;
  /** One line for the rail badge: whether today's reward is still waiting. */
  daily: DailySummary;
  /** The first pinned ambition, as one line for the character sheet. */
  goalCue: string | null;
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
  /** Four free arrangements of the equipment already in the bag. */
  loadouts: LoadoutsView;
  abilities: { known: AbilityView[]; trainers: ReturnType<typeof trainerOffers> };
  quests: {
    active: ReturnType<typeof activeQuestViews>;
    completed: ReturnType<typeof completedQuestViews>;
    available: ReturnType<typeof availableQuests>;
    counts: { active: number; complete: number; claimed: number };
  };
  encounter: ReturnType<typeof combatView> | null;
  worldBoss: ReturnType<typeof bossStateFor> | null;
  nearby: NearbyView[];
  factions: FactionView[];
  factionWar: FactionWarView;
  raids: RaidView[];
  /** The dungeon run board for the current dungeon location, if any. */
  dungeon: DungeonView | null;
  market: { listings: MarketListing[]; mine: MarketListing[]; total: number };
  consumables: { id: string; name: string; qty: number; effect?: { heal?: number; energy?: number } }[];
  /**
   * Global, this world's local, and the caller's guild and party, each capped
   * and block-filtered on the server. No scope id is sent; a channel name is
   * all the client needs to open the matching tab.
   */
  chat: ChatLineView[];
  /** Channels this character may open now: membership decides the tabs. */
  chatChannels: ('guild' | 'party')[];
  onlineCount: number;
  worldOnlineCount?: number;
  hereCount?: number;
  /** Server count of unread letters; the SOCIAL badge never invents one. */
  mailUnread: number;
  /** Server count of unread notices whose subject is still open, for the same badge. */
  noticesUnread: number;
  /** Patch notes newer than this account's seen marker, for the What's New badge. */
  notesUnread: number;
  /** Server count of finished hunts waiting for a claim, for the PLAY badge. */
  bountyClaimable: number;
  /** The first hour, derived from rows the game already keeps. */
  firstSteps: FirstStepsView;
  /** Ids of untouched systems whose one-line hint is not dismissed yet. */
  panelHints: string[];
  /** Operator and rotation events currently running in this character's world. */
  events: EventView[];

  /** Appearance only: what this character wears, one cosmetic per slot. */
  cosmetics: { equipped: ReturnType<typeof equippedCosmetics> };
  /** Earned travel companions: per-character ownership, active choice and rule. */
  travelCompanions: TravelCompanionsView;
}

export function buildCharacterView(
  char: Character,
  recovery: StaminaRecovery = { regenerated: 0, nextInMs: 120_000, rateMs: 120_000 },
  activeForm: ActiveFormView | null = null,
): CharacterView {
  const stats = derivedFor(char);
  const species = SPECIES_BY_ID.get(char.species);
  const talent = TALENTS.find((t) => t.id === char.talent);
  const physique = PHYSIQUES.find((p) => p.id === char.physique);
  const bloodline = BLOODLINES.find((b) => b.id === char.bloodline);
  const factions = factionViews(char);
  const needed = xpToNext(char.level);
  return {
    id: char.id,
    name: char.name,
    species: char.species,
    speciesName: species?.name ?? char.species,
    speciesPalette: species?.palette ?? ['#9aa4b2', '#1b2030'],
    affinity: species?.affinity ?? 'martial',
    trait: species?.trait ?? { name: 'Unknown', description: '' },
    speciesPercent: species?.percentBonus ?? {},
    speciesPercentText: speciesPercentLine(species?.percentBonus),
    origin: char.origin,
    originName: ORIGINS_BY_ID.get(char.origin)?.name ?? char.origin,
    background: char.background,
    backgroundName: BACKGROUNDS_BY_ID.get(char.background)?.name ?? char.background,
    alignment: char.alignment,
    level: char.level,
    xp: char.xp,
    xpNeeded: needed,
    xpPercent: Math.min(100, Math.round((char.xp / needed) * 100)),
    hp: Math.round(char.hp),
    maxHp: stats.maxHp,
    energy: Math.round(char.energy),
    maxEnergy: stats.maxEnergy,
    stamina: Math.round(char.stamina),
    maxStamina: stats.maxStamina,
    staminaRegenMs: recovery.rateMs,
    staminaNextInMs: recovery.nextInMs,
    respec: {
      free: !char.respecUsed,
      cost: respecCost(char),
      refund: refundablePoints(char),
    },
    attack: stats.attack,
    spellPower: stats.spellPower,
    defense: stats.defense,
    crit: Number(stats.crit.toFixed(3)),
    evasion: Number(stats.evasion.toFixed(3)),
    speed: Math.round(stats.speed),
    energyRegen: stats.energyRegen,
    dotResist: stats.dotResist,
    gold: char.gold,
    power: stats.power,
    gearScore: stats.gearScore,
    companionBonus: activeCompanionBonus(char.id),
    activeForm,
    founderBadge: isFounder(char.userId),
    activeTravelCompanion: activeTravelCompanionFor(char.id),
    attrs: stats.attrs as unknown as Record<string, number>,
    attributePoints: char.attributePoints,
    skillPoints: char.skillPoints,
    titles: char.titles,
    chosenTitles: chosenTitles(char),
    displayedTitles: displayedTitles(char),
    talent: { name: talent?.name ?? 'Unknown', description: talent?.description ?? '' },
    physique: { name: physique?.name ?? 'Unknown', description: physique?.description ?? '' },
    bloodline: { name: bloodline?.name ?? 'Unknown', description: bloodline?.description ?? '' },
    faction: factions.find((f) => f.joined) ?? null,
    professions: char.professions,
    professionDetail: professionViewsFor(char.professions),
    worldId: char.worldId,
    locationId: char.locationId,
    prestige: char.prestige,
    prestigeView: prestigeSummary(char),
  };
}

function buildLocationView(char: Character, discovered: Set<string>): LocationView {
  const location = LOCATION_BY_ID.get(char.locationId);
  if (!location) throw new Error(`Character ${char.id} is at unknown location ${char.locationId}`);
  const world = WORLD_BY_ID.get(location.worldId);

  const portals = (PORTALS_FROM.get(location.id) ?? []).map((p) => {
    const target = LOCATION_BY_ID.get(p.to);
    const targetWorld = WORLD_BY_ID.get(target?.worldId ?? '');
    let locked: string | null = null;
    const neededPower = Math.max(p.requirement.minPower ?? 0, targetWorld?.minPower ?? 0);
    if (neededPower > char.power) {
      locked = `Requires power ${neededPower} (you have ${char.power})`;
    } else if (p.requirement.minLevel && char.level < p.requirement.minLevel) {
      locked = `Requires level ${p.requirement.minLevel}`;
    } else if (p.requirement.item) {
      const held = one<{ total: number | null }>(
        'SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND listed = 0 AND template_id = ?',
        char.id,
        p.requirement.item,
      );
      if ((held?.total ?? 0) < 1) locked = `Requires ${ITEM_BY_ID.get(p.requirement.item)?.name ?? p.requirement.item}`;
    } else if (p.requirement.quest) {
      const done = one<{ status: string }>(
        'SELECT status FROM quests WHERE char_id = ? AND quest_id = ?',
        char.id,
        p.requirement.quest,
      );
      if (!done || done.status === 'active') {
        locked = `Requires ${QUEST_BY_ID.get(p.requirement.quest)?.name ?? p.requirement.quest}`;
      }
    }
    return {
      id: p.id,
      to: p.to,
      toName: target?.name ?? p.to,
      name: p.name,
      flavor: p.flavor,
      // The counter shows the price this character would pay now.
      toll: tollWaivedFor(char, target?.worldId ?? '') ? 0 : p.toll,
      staminaCost: travelStaminaQuote(char.id, target?.danger ?? 0).staminaCost,
      locked,
    };
  });

  let boss: LocationView['boss'] = null;
  if (location.boss) {
    const def = ENEMY_BY_ID.get(location.boss);
    const isWorldBoss = WORLD_BOSSES.some((b) => b.locationId === location.id);
    const state = isWorldBoss ? worldBossAtLocation(location.id) : null;
    boss = {
      id: location.boss,
      name: def?.name ?? location.boss,
      level: def?.level ?? 0,
      worldBoss: isWorldBoss,
      hp: state?.row.hp ?? 0,
      maxHp: state ? state.row.max_hp : null,
    };
  }

  return {
    id: location.id,
    name: location.name,
    kind: location.kind,
    description: location.description,
    danger: location.danger,
    resting: Boolean(location.resting),
    worldId: location.worldId,
    worldName: world?.name ?? location.worldId,
    exits: location.exits.map((id) => {
      const exit = LOCATION_BY_ID.get(id);
      return {
        id,
        name: exit?.name ?? id,
        kind: exit?.kind ?? 'wild',
        worldId: exit?.worldId ?? location.worldId,
        danger: exit?.danger ?? 0,
        staminaCost: travelStaminaQuote(char.id, exit?.danger ?? 0).staminaCost,
      };
    }),
    portals,
    npcs: npcsHere(location.id).map((n) => ({
      id: n.id,
      name: n.name,
      title: n.title,
      role: n.role,
      greeting: n.greeting,
      quests: n.quests ?? [],
      dialogueId: DIALOGUE_BY_NPC.get(n.id)?.id ?? null,
    })),
    resources: location.resources.map((id) => ({ id, name: ITEM_BY_ID.get(id)?.name ?? id })),
    fishingSpots: (FISHING_SPOTS_BY_LOCATION.get(location.id) ?? []).map((spot) => ({
      id: spot.id,
      name: spot.name,
      description: spot.description,
      stamina: FISHING_STAMINA,
      odds: fishingOdds(spot).map((entry) => {
        const item = entry.itemId ? ITEM_BY_ID.get(entry.itemId) : undefined;
        return {
          itemId: entry.itemId,
          name: item?.name ?? (entry.itemId ? entry.itemId : 'Nothing'),
          icon: item?.icon ?? 'fish',
          weight: entry.weight,
          chance: entry.chance,
        };
      }),
    })),
    enemies: location.enemies
      .map((id) => ENEMY_BY_ID.get(id))
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => ({ id: d.id, name: d.name, level: d.level, archetype: d.archetype, hp: d.hp, icon: d.icon })),
    boss,
    hiddenHint:
      location.hidden && !discovered.has(location.hidden.reveals)
        ? `Something is hidden here (scout DC ${location.hidden.dc}).`
        : null,
  };
}

export function buildState(charId: string): GameState {
  // Settle any achievement reward an older unlock still owes on every read, so a
  // reward can never stay stranded behind a screen that never reloads.
  syncAchievementRewards(charId);
  const char = loadCharacterOrThrow(charId);
  // A rank earned before its title shipped still keeps its word on the next
  // read: the title is granted here and saved once, and never revoked.
  if (syncFactionRankTitle(char)) {
    char.titles = [...new Set(char.titles)];
    saveCharacter(char);
  }
  // The last First Step grants one title, once. Reading the state is the moment
  // that honour is settled, so no client action can claim or repeat it.
  syncFirstSteps(char);
  // Reading the state is also the moment free recovery happens: a character who
  // has been away regains stamina before the panel is rendered.
  const recovery = applyOutOfCombatStaminaRegen(char);
  const stats = derivedFor(char);
  const { items, equipped } = inventoryView(charId);
  const known = knownAbilityIds(charId);
  const masteryRows = all<{ ability_id: string; mastery: number }>(
    'SELECT ability_id, mastery FROM abilities WHERE char_id = ?',
    charId,
  );
  const mastery = new Map(masteryRows.map((r) => [r.ability_id, r.mastery]));
  const encounter = encounterForChar(charId);
  const activeForm = activeFormFromStatuses(encounter?.playerStatuses ?? [], FORM_ICONS);
  const world = WORLD_BY_ID.get(char.worldId);
  // One discovery read and one presence read serve both the state and its
  // counters; the response carries only what the client renders.
  const discovered = discoveriesFor(charId);
  const location = buildLocationView(char, discovered);
  const blockedPeers = blockedPeerIds(charId);
  const visibleWorld = presenceInWorld(char.worldId).filter(
    (player) => player.charId === charId || !blockedPeers.has(player.charId),
  );
  // Same-location players first, then a stable name/charId tie-break. Self is
  // excluded so an empty plaza is reachable instead of being masked by the
  // viewer's own presence.
  const nearby = visibleWorld
    .filter((player) => player.charId !== charId)
    .slice()
    .sort((a, b) => {
      const aHere = a.locationId === char.locationId ? 0 : 1;
      const bHere = b.locationId === char.locationId ? 0 : 1;
      if (aHere !== bHere) return aHere - bHere;
      const byName = a.name.localeCompare(b.name);
      if (byName !== 0) return byName;
      return a.charId.localeCompare(b.charId);
    });
  const worldOnlineCount = visibleWorld.length;
  const hereCount = visibleWorld.filter(
    (player) => player.charId !== charId && player.locationId === char.locationId,
  ).length;
  const globalVisibleIds = [...onlineCharacterIds()].filter(
    (id) => id === charId || !blockedPeers.has(id),
  );
  const globalOnlineCount = globalVisibleIds.length;

  const abilities: AbilityView[] = [];
  for (const id of known) {
    const def = ABILITY_BY_ID.get(id);
    if (!def) continue;
    const cd = encounter?.cooldowns[id] ?? 0;
    abilities.push({
      id,
      name: def.name,
      tree: def.tree,
      category: def.category,
      description: def.description,
      rarity: def.rarity,
      element: def.element,
      power: def.power,
      cost: def.cost,
      cooldown: def.cooldown,
      mastery: mastery.get(id) ?? 0,
      icon: def.icon,
      ready: cd <= 0,
      cooldownLeft: cd,
    });
  }
  abilities.sort((a, b) => a.name.localeCompare(b.name));

  const worldLocations = world?.locations ?? [];

  return {
    serverNow: Date.now(),
    character: buildCharacterView(char, recovery, activeForm),
    daily: dailySummary(char),
    goalCue: goalCue(char),
    location,
    world: {
      id: world?.id ?? char.worldId,
      name: world?.name ?? char.worldId,
      tier: world?.tier ?? 1,
      tagline: world?.tagline ?? '',
      lore: world?.lore ?? '',
      palette: world?.palette ?? ['#8fb4ff', '#241a4d'],
      image: world?.image ?? '',
      minPower: world?.minPower ?? 0,
      hazards: world?.hazards ?? [],
      locations: worldLocations.map((l) => ({
        id: l.id,
        name: l.name,
        kind: l.kind,
        danger: l.danger,
        reached:
          l.id === char.locationId ||
          discovered.has(l.id) ||
          worldLocations.some((x) => x.id === char.locationId && x.exits.includes(l.id)),
      })),
    },
    inventory: { items, equipped, capacity: 60 },
    buybackShelf: buybackShelf(charId),
    loadouts: loadoutsFor(charId),
    abilities: { known: abilities, trainers: trainerOffers(char) },
    quests: {
      active: activeQuestViews(charId),
      completed: completedQuestViews(charId),
      available: availableQuests(char),
      counts: questCounts(charId),
    },
    encounter: encounter ? combatView(encounter, stats, char) : null,
    worldBoss: (() => {
      const wb = worldBossAtLocation(char.locationId);
      return wb ? bossStateFor(wb.row, charId) : null;
    })(),
    nearby,
    factions: factionViews(char),
    factionWar: factionWarState(char, undefined, false),
    raids: raidViewsFor(char, partyForChar(charId)),
    dungeon: dungeonViewFor(char),
    market: { listings: marketListings(charId), mine: myListings(charId), total: marketTotal(charId) },
    // Every consumable effect is sent as data, so the client can label an
    // antidote or an insight tonic. Nothing is filtered out of the list.
    consumables: inventoryConsumables(charId).map((c) => ({
      id: c.id,
      name: c.name,
      qty: c.qty,
      minLevel: ITEM_BY_ID.get(c.templateId)?.minLevel ?? 1,
      effect: c.effect,
    })),
    chat: chatHistoryFor(charId, char.worldId),
    chatChannels: chatChannelsFor(charId),
    onlineCount: globalOnlineCount,
    worldOnlineCount,
    hereCount,
    mailUnread: mailUnread(charId, Date.now()),
    noticesUnread: noticesUnread(charId),
    notesUnread: notesUnread(char.userId),
    bountyClaimable: bountyBoard(char).claimable,
    firstSteps: firstStepsFor(char),
    panelHints: panelHintsFor(char),
    events: activeEventViews(char.worldId),
    cosmetics: { equipped: equippedCosmetics(charId) },
    travelCompanions: travelCompanionsFor(charId),
  };
}

export function statusSummary(statuses: StatusInstance[]): string[] {
  return statuses.map((s) => `${s.name} (${s.stacks})`);
}

export function npcGreeting(npcId: string): string | null {
  return NPC_BY_ID.get(npcId)?.greeting ?? null;
}
