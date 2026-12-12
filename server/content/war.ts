/**
 * Faction wars: the eight contested worlds, the daily war window, contribution
 * values and each faction's quartermaster. Prices, ranks and stock are content,
 * not client input.
 */
import { WORLD_BY_ID, WORLDS } from './worlds.ts';

export const FACTION_WAR = {
  /** Every war window starts on a fixed UTC epoch and repeats daily. */
  epoch: Date.UTC(2026, 0, 1),
  cycleHours: 24,
  windowHours: 6,
  /** A faction must reach this much war contribution to take a world. */
  minPointsToClaim: 20,
  /** Supplied gold converts at one war point per ten gold. */
  goldPerPoint: 10,
  minSupply: 50,
  maxSupply: 5_000,
  /** One character cannot dominate an entire window with stored gold. */
  maxPointsPerWar: 500,
  /** A kill is worth a base amount plus a little for stronger enemies. */
  killBasePoints: 2,
  killLevelDivisor: 5,
  /** The controlling faction fights better and buys cheaper in that world. */
  xpBonus: 0.1,
  vendorDiscount: 0.1,
  /** A faction item costs this much more than a common merchant's price. */
  vendorMarkup: 1.4,
  historyLimit: 8,
} as const;

export interface WarWindow {
  cycle: number;
  startsAt: number;
  endsAt: number;
}

const CYCLE_MS = FACTION_WAR.cycleHours * 60 * 60 * 1000;
const WINDOW_MS = FACTION_WAR.windowHours * 60 * 60 * 1000;

export function warWindow(now = Date.now()): WarWindow {
  const cycle = Math.max(0, Math.floor((now - FACTION_WAR.epoch) / CYCLE_MS));
  const startsAt = FACTION_WAR.epoch + cycle * CYCLE_MS;
  return { cycle, startsAt, endsAt: startsAt + WINDOW_MS };
}

export interface WarWorld {
  id: string;
  name: string;
  hubLocation: string;
  homeFaction: string;
}

/** Worlds with a resident faction are the ones a war can be fought over. */
export const WAR_WORLDS: WarWorld[] = WORLDS.filter((world) => world.factions.length > 0).map((world) => ({
  id: world.id,
  name: world.name,
  hubLocation: world.hubLocation,
  homeFaction: world.factions[0]!,
}));

export const WAR_WORLD_BY_ID = new Map(WAR_WORLDS.map((world) => [world.id, world]));

/** The world where a faction keeps its quartermaster. */
export const FACTION_HOME_WORLD = new Map(WAR_WORLDS.map((world) => [world.homeFaction, world]));

export interface VendorStockEntry {
  templateId: string;
  rep: number;
  rarity: 'uncommon' | 'rare' | 'epic';
}

export interface FactionVendorDef {
  factionId: string;
  npcName: string;
  title: string;
  greeting: string;
  stock: VendorStockEntry[];
}

export const FACTION_VENDORS: FactionVendorDef[] = [
  {
    factionId: 'wardens-of-the-hedge',
    npcName: 'Quartermaster Brann',
    title: 'Warden Supply Cache',
    greeting: 'Take what the wall can spare. Leave what the wall will need.',
    stock: [
      { templateId: 'frontier-vest', rep: 0, rarity: 'uncommon' },
      { templateId: 'hunter-knife', rep: 100, rarity: 'rare' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'ashen-covenant',
    npcName: 'The Ember Clerk',
    title: 'Covenant Pyre Market',
    greeting: 'Everything here has been through a fire. Some of it twice.',
    stock: [
      { templateId: 'iron-gauntlet', rep: 0, rarity: 'uncommon' },
      { templateId: 'ashen-heart', rep: 300, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'softpath-vale',
    npcName: 'Quartermaster Shin',
    title: 'Vale Quiet Stores',
    greeting: 'You did not see this stock, and it was not here.',
    stock: [
      { templateId: 'chakra-kunai', rep: 0, rarity: 'uncommon' },
      { templateId: 'spirit-weave-wraps', rep: 300, rarity: 'rare' },
      { templateId: 'energy-tonic', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'aegis-initiative',
    npcName: 'Requisition Officer Hale',
    title: 'Aegis Licensed Stores',
    greeting: 'Sign here, here and here. The armour is the easy part.',
    stock: [
      { templateId: 'aegis-plate', rep: 0, rarity: 'uncommon' },
      { templateId: 'pulse-pistol', rep: 100, rarity: 'rare' },
      { templateId: 'insight-tonic', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'ironhold-syndicate',
    npcName: 'Yard Boss Tull',
    title: 'Syndicate Scrapyard',
    greeting: 'If it still works, it is not scrap. If it does not, we can fix that.',
    stock: [
      { templateId: 'vibro-blade', rep: 0, rarity: 'uncommon' },
      { templateId: 'star-metal', rep: 100, rarity: 'rare' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'ninefold-order',
    npcName: 'Archivist Shen',
    title: 'Ninefold Vault Exchange',
    greeting: 'The vault lends nothing. The vault exchanges, at length.',
    stock: [
      { templateId: 'thunder-wraps', rep: 0, rarity: 'uncommon' },
      { templateId: 'sage-beads', rep: 300, rarity: 'epic' },
      { templateId: 'spirit-ember', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'lantern-court-order',
    npcName: 'Notary Vex',
    title: 'Court Evidence Locker',
    greeting: 'Every item has a previous owner and a debt attached. Choose carefully.',
    stock: [
      { templateId: 'spirit-katana', rep: 0, rarity: 'uncommon' },
      { templateId: 'void-signet', rep: 300, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'void-choir-faction',
    npcName: 'The Quiet Chorus',
    title: 'Choir Reliquary',
    greeting: 'The stock is not stored here. It is merely owed here.',
    stock: [
      { templateId: 'void-mantle', rep: 0, rarity: 'uncommon' },
      { templateId: 'void-leggings', rep: 150, rarity: 'rare' },
      { templateId: 'void-gauntlets', rep: 150, rarity: 'rare' },
      { templateId: 'eternity-plate', rep: 0, rarity: 'uncommon' },
      { templateId: 'eternity-halo', rep: 0, rarity: 'uncommon' },
      { templateId: 'eternity-greaves', rep: 150, rarity: 'rare' },
      { templateId: 'void-scythe', rep: 300, rarity: 'epic' },
      { templateId: 'eternity-gauntlets', rep: 300, rarity: 'epic' },
      { templateId: 'eternity-sabatons', rep: 300, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'light-ledger',
    npcName: 'Clerk Ivo',
    title: 'Harbour Ledger Stores',
    greeting: 'Everything here is recorded twice. Once for the harbour, once for the light.',
    stock: [
      { templateId: 'aether-pendant', rep: 0, rarity: 'uncommon' },
      { templateId: 'ledger-lantern', rep: 300, rarity: 'epic' },
      { templateId: 'insight-tonic', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'row-keepers',
    npcName: 'Grafter Maud',
    title: 'Orchard Yard Stores',
    greeting: 'Take only what you will tend. The rows remember the rest.',
    stock: [
      { templateId: 'bamboo-spear', rep: 0, rarity: 'uncommon' },
      { templateId: 'grafting-lancet', rep: 300, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'moonfall-shrine',
    npcName: 'Bell-Keeper Yuna',
    title: 'Shrine Bell Stores',
    greeting: 'The bells are quiet today. That is the best price I can offer you.',
    stock: [
      { templateId: 'apprentice-staff', rep: 0, rarity: 'uncommon' },
      { templateId: 'echo-relic', rep: 400, rarity: 'epic' },
      { templateId: 'energy-tonic', rep: 0, rarity: 'uncommon' },
    ],
  },
  {
    factionId: 'the-patient-court',
    npcName: 'Usher Pell',
    title: 'First Gate Stores',
    greeting: 'The Court has waited this long to sell you a hook. It can wait for you to decide.',
    stock: [
      { templateId: 'copper-band', rep: 0, rarity: 'uncommon' },
      { templateId: 'wrecker-hook', rep: 500, rarity: 'epic' },
      { templateId: 'greater-potion', rep: 0, rarity: 'uncommon' },
    ],
  },
];

export const FACTION_VENDOR_BY_ID = new Map(FACTION_VENDORS.map((vendor) => [vendor.factionId, vendor]));

export function vendorLocationFor(factionId: string): { worldId: string; locationId: string } | null {
  const home = FACTION_HOME_WORLD.get(factionId);
  if (!home) return null;
  const world = WORLD_BY_ID.get(home.id);
  if (!world) return null;
  return { worldId: world.id, locationId: world.hubLocation };
}
