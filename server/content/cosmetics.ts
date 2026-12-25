/**
 * Cosmetics catalog.
 *
 * A cosmetic changes how a character looks and nothing else: no attack, no
 * defence, no experience bonus. The store sells appearance, so every record here
 * is a name, a slot, a rarity, a gold price and a two-colour palette the client
 * tints with. `server/content/index.ts` refuses to boot on a duplicate id, a
 * non-positive price or a colour that is not a hex triplet.
 *
 * Prices are gold. Real-money purchase is not part of this milestone: no payment
 * provider is configured, and the schema records the price paid so a future
 * purchase ledger can reuse it.
 */

export type CosmeticSlot = 'outfit' | 'mount' | 'vfx' | 'frame';
export type CosmeticSource = 'store' | 'pass' | 'premium' | 'founder' | 'shards';
export type CosmeticRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface CosmeticDef {
  id: string;
  name: string;
  slot: CosmeticSlot;
  /** `store` is sold for gold, `pass` is a free track reward, `premium` is the paid track, `founder` is the one-time pack, `shards` is sold for Aether Shards. */
  source: CosmeticSource;
  /** Set on pass and premium rewards: the season that first offered them. */
  season?: string;
  rarity: CosmeticRarity;
  /** Gold price. Positive for `store`, 0 for every other source. */
  price: number;
  /** Aether Shard price. Positive for `shards` items, absent otherwise. */
  shardPrice?: number;
  desc: string;
  /** [primary, shadow] used by the client for the look strip and the card. */
  colors: [string, string];
}

export const COSMETIC_SLOTS: { id: CosmeticSlot; label: string; description: string }[] = [
  { id: 'outfit', label: 'Outfit', description: 'The clothes and silhouette on your character card.' },
  { id: 'mount', label: 'Mount', description: 'What carries you between locations.' },
  { id: 'vfx', label: 'Aura', description: 'The effect that plays around you in the world.' },
  { id: 'frame', label: 'Frame', description: 'The border around your name and profile.' },
];

export const COSMETICS: CosmeticDef[] = [
  {
    id: 'ashen-duelist',
    name: 'Ashen Duelist Coat',
    slot: 'outfit',
    source: 'store',
    rarity: 'common',
    price: 400,
    desc: 'Grey wool, one shoulder cape, a belt of dull brass. The coat of someone who has already lost once.',
    colors: ['#8d8f96', '#2b2d33'],
  },
  {
    id: 'tidecaller-robes',
    name: 'Tidecaller Robes',
    slot: 'outfit',
    source: 'store',
    rarity: 'rare',
    price: 1400,
    desc: 'Deep blue cloth that moves a half-second after you do, as if it remembers the sea.',
    colors: ['#3f7fb8', '#12243a'],
  },
  {
    id: 'gilded-archivist',
    name: 'Gilded Archivist',
    slot: 'outfit',
    source: 'store',
    rarity: 'epic',
    price: 3200,
    desc: 'Gold thread over black linen, cut for long nights among shelves that should not exist.',
    colors: ['#e8c15a', '#241a0d'],
  },
  {
    id: 'void-hermit',
    name: 'Void Hermit Wraps',
    slot: 'outfit',
    source: 'store',
    rarity: 'legendary',
    price: 6000,
    desc: 'Bandages of a colour the eye refuses to name. They were someone else before you.',
    colors: ['#9b6cff', '#0d0718'],
  },
  {
    id: 'star-moth',
    name: 'Star Moth',
    slot: 'mount',
    source: 'store',
    rarity: 'rare',
    price: 1600,
    desc: 'A moth the size of a horse, wings dusted with cold light. It hums when it flies.',
    colors: ['#cfe3ff', '#2a3550'],
  },
  {
    id: 'obsidian-stag',
    name: 'Obsidian Stag',
    slot: 'mount',
    source: 'store',
    rarity: 'epic',
    price: 3400,
    desc: 'Black glass antlers, hooves that ring like struck bells. It never tires and never waits.',
    colors: ['#5c5f6b', '#101114'],
  },
  {
    id: 'paper-crane',
    name: 'Paper Crane',
    slot: 'mount',
    source: 'store',
    rarity: 'common',
    price: 500,
    desc: 'Folded from a page of a book nobody can read. Somehow it holds your weight.',
    colors: ['#f2ead8', '#6b5a44'],
  },
  {
    id: 'ember-aura',
    name: 'Ember Aura',
    slot: 'vfx',
    source: 'store',
    rarity: 'common',
    price: 350,
    desc: 'Sparks drift up from your shoulders and die before they reach your face.',
    colors: ['#ff8a4c', '#3a1408'],
  },
  {
    id: 'frost-bloom',
    name: 'Frost Bloom',
    slot: 'vfx',
    source: 'store',
    rarity: 'rare',
    price: 1500,
    desc: 'Thin ice flowers open and close around your steps, then melt into nothing.',
    colors: ['#a8e4ff', '#123244'],
  },
  {
    id: 'eclipse-ring',
    name: 'Eclipse Ring',
    slot: 'vfx',
    source: 'store',
    rarity: 'legendary',
    price: 6000,
    desc: 'A dark disc with a burning rim circles you once every minute. The light bends away.',
    colors: ['#ffd36b', '#1a0f2e'],
  },
  {
    id: 'bronze-laurel',
    name: 'Bronze Laurel',
    slot: 'frame',
    source: 'store',
    rarity: 'common',
    price: 300,
    desc: 'A simple laurel in worn bronze. It says you finished something.',
    colors: ['#b0794a', '#2a1c10'],
  },
  {
    id: 'astral-seal',
    name: 'Astral Seal',
    slot: 'frame',
    source: 'store',
    rarity: 'epic',
    price: 3000,
    desc: 'A ring of small constellations that turns slowly around your name.',
    colors: ['#9ec5ff', '#141a33'],
  },
  {
    id: 'ember-initiate',
    name: 'Ember Initiate Garb',
    slot: 'outfit',
    source: 'pass',
    season: 's1',
    rarity: 'rare',
    price: 0,
    desc: 'Charcoal cloth with a living ember stitched at the collar. The first mark of the season.',
    colors: ['#ff8a4c', '#241009'],
  },
  {
    id: 'archive-sparks',
    name: 'Archive Sparks',
    slot: 'vfx',
    source: 'pass',
    season: 's1',
    rarity: 'rare',
    price: 0,
    desc: 'Pages of light peel off your shoulders and burn out before they land.',
    colors: ['#ffd36b', '#3a1a08'],
  },
  {
    id: 'cinder-fox',
    name: 'Cinder Fox',
    slot: 'mount',
    source: 'pass',
    season: 's1',
    rarity: 'epic',
    price: 0,
    desc: 'A fox of warm ash. It leaves small burning paw prints that fade in a breath.',
    colors: ['#ff9a5a', '#2a1208'],
  },
  {
    id: 'ember-seal',
    name: 'Ember Seal',
    slot: 'frame',
    source: 'pass',
    season: 's1',
    rarity: 'epic',
    price: 0,
    desc: 'A ring of slow coals frames your name. It brightens when you are looked at.',
    colors: ['#ff8a4c', '#1a0d08'],
  },
  {
    id: 'archivist-regalia',
    name: 'Archivist Regalia',
    slot: 'outfit',
    source: 'pass',
    season: 's1',
    rarity: 'legendary',
    price: 0,
    desc: 'Robes of burnt umber and gold leaf, cut for the keeper of a library that keeps burning.',
    colors: ['#e8c15a', '#2b1a0a'],
  },
  {
    id: 'solar-eclipse-aura',
    name: 'Solar Eclipse Aura',
    slot: 'vfx',
    source: 'pass',
    season: 's1',
    rarity: 'legendary',
    price: 0,
    desc: 'A dark sun with a burning rim follows you. The light around it leans away.',
    colors: ['#ffd36b', '#1a0f2e'],
  },
  /* ------------------------------------------------ premium pass rewards --- */
  {
    id: 'premium-ember-crown',
    name: 'Crown of the Ember Chorus',
    slot: 'outfit',
    source: 'premium',
    season: 's1',
    rarity: 'rare',
    price: 0,
    desc: 'A travelling coat of black velvet and ember thread. Premium track tier 1.',
    colors: ['#ffb36b', '#2a1508'],
  },
  {
    id: 'premium-archive-halo',
    name: 'Archive Halo',
    slot: 'vfx',
    source: 'premium',
    season: 's1',
    rarity: 'rare',
    price: 0,
    desc: 'A slow ring of lit pages circles your shoulders. Premium track tier 2.',
    colors: ['#ffe0a3', '#3a220c'],
  },
  {
    id: 'premium-cinder-stag',
    name: 'Cinder Stag',
    slot: 'mount',
    source: 'premium',
    season: 's1',
    rarity: 'epic',
    price: 0,
    desc: 'A stag of charred branch and glowing antler. Premium track tier 3.',
    colors: ['#ff9a5a', '#241208'],
  },
  {
    id: 'premium-gilded-frame',
    name: 'Gilded Archive Frame',
    slot: 'frame',
    source: 'premium',
    season: 's1',
    rarity: 'epic',
    price: 0,
    desc: 'A frame of burnt gold with a small moving seal. Premium track tier 4.',
    colors: ['#e8c15a', '#2b1a0a'],
  },
  {
    id: 'premium-sovereign-mantle',
    name: 'Sovereign Mantle',
    slot: 'outfit',
    source: 'premium',
    season: 's1',
    rarity: 'legendary',
    price: 0,
    desc: 'A mantle of ember-lit static that trails behind you. Premium track tier 5.',
    colors: ['#ffd36b', '#1a0f2e'],
  },
  {
    id: 'premium-eclipse-ring',
    name: 'Eclipse Ring',
    slot: 'vfx',
    source: 'premium',
    season: 's1',
    rarity: 'legendary',
    price: 0,
    desc: 'A dark ring with a burning edge that turns over your head. Premium track tier 6.',
    colors: ['#ffd36b', '#10081c'],
  },
  /* --------------------------------------------------- Founder pack set --- */
  {
    id: 'founder-mantle',
    name: 'Founder’s Mantle',
    slot: 'outfit',
    source: 'founder',
    rarity: 'legendary',
    price: 0,
    desc: 'The coat of the first people through the door. Only in the Founder pack.',
    colors: ['#9ec5ff', '#141a33'],
  },
  {
    id: 'founder-halo',
    name: 'Founder’s Halo',
    slot: 'vfx',
    source: 'founder',
    rarity: 'legendary',
    price: 0,
    desc: 'A quiet ring of pale light that marks a Founder. Only in the Founder pack.',
    colors: ['#d7e8ff', '#182040'],
  },
  {
    id: 'founder-frame',
    name: 'Founder’s Frame',
    slot: 'frame',
    source: 'founder',
    rarity: 'legendary',
    price: 0,
    desc: 'A frame of clean starlight for a Founder’s name. Only in the Founder pack.',
    colors: ['#9ec5ff', '#0e1428'],
  },
  /* ------------------------------------------------- shard store pieces --- */
  {
    id: 'shard-void-regalia',
    name: 'Void Regalia',
    slot: 'outfit',
    source: 'shards',
    rarity: 'epic',
    price: 0,
    shardPrice: 400,
    desc: 'A tailored coat of folded night. Sold for Aether Shards.',
    colors: ['#7d7bff', '#120f2e'],
  },
  {
    id: 'shard-starfall-aura',
    name: 'Starfall Aura',
    slot: 'vfx',
    source: 'shards',
    rarity: 'epic',
    price: 0,
    shardPrice: 300,
    desc: 'Small white meteors fall through the air around you, again and again. Sold for Aether Shards.',
    colors: ['#bfe3ff', '#101a33'],
  },
  {
    id: 'shard-aether-frame',
    name: 'Aether Frame',
    slot: 'frame',
    source: 'shards',
    rarity: 'rare',
    price: 0,
    shardPrice: 250,
    desc: 'A thin frame of flowing blue light. Sold for Aether Shards.',
    colors: ['#8fd9ff', '#102436'],
  },
  {
    id: 'starforge-mantle',
    name: 'Starforge Mantle',
    slot: 'vfx',
    source: 'shards',
    rarity: 'epic',
    price: 0,
    shardPrice: 600,
    desc: 'An aura of cooling starlight. Also found in the Relic Banner.',
    colors: ['#ffe6a8', '#1b1636'],
  },
];

export const COSMETIC_BY_ID = new Map(COSMETICS.map((cosmetic) => [cosmetic.id, cosmetic]));

export function cosmeticsForSlot(slot: CosmeticSlot): CosmeticDef[] {
  return COSMETICS.filter((cosmetic) => cosmetic.slot === slot);
}
