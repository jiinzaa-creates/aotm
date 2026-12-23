/** Item templates, rarities, affix pools, crafting recipes. */
import type { Element, ItemKind, RarityId, Slot } from '../core.ts';

export interface ItemTemplate {
  id: string;
  name: string;
  slot: Slot;
  kind: ItemKind;
  tier: number;
  power: number;
  defense: number;
  icon: string;
  element?: Element;
  minLevel: number;
  desc: string;
  effect?: { heal?: number; energy?: number; stamina?: number; cure?: string; xp?: number; teaches?: string };
  /**
   * Layered avatar art. `art` is a path under `web/public/art/avatar/` and
   * `layer` is where it draws: the equipment slot for worn gear, or `chip` for a
   * ring, amulet or relic, which are too small to read on a full body and show
   * as a small chip on the card instead. Every equippable item carries this
   * field (Batch 22); a consumable or material carries none, because it is
   * never worn or held. The file itself may still be missing — the card then
   * drops that layer and falls back, so data and art can ship apart.
   */
  appearance?: { art: string; layer: string };
  setId?: string;
}

/** Slots too small to read on a full body: they show as a card chip, not a layer. */
export const CHIP_SLOTS = ['ring', 'amulet', 'relic'] as const;

/**
 * Avatar art paths are checked at boot: a path must stay inside
 * `web/public/art/avatar/` (no parent hops, no absolute path, a .png name), the
 * file name must start with the slot it draws on (`chip-` for a ring, amulet or
 * relic), and the layer must be that slot or `chip` for those three. Every
 * equippable item needs the field and a `slot: 'none'` item must not carry one:
 * a potion is never worn. A missing file is allowed — the card falls back — but
 * a path that could escape the tree, or data that claims a layer it cannot
 * draw, is not.
 */
export function itemAppearanceErrors(): string[] {
  const errors: string[] = [];
  const chip = (slot: string): boolean => (CHIP_SLOTS as readonly string[]).includes(slot);
  for (const item of ITEM_TEMPLATES) {
    if (item.slot === 'none') {
      if (item.appearance) errors.push(`Item ${item.id} is never worn but carries an appearance layer`);
      continue;
    }
    if (!item.appearance) {
      errors.push(`Item ${item.id} is equippable but has no appearance art`);
      continue;
    }
    const { art, layer } = item.appearance;
    if (!/^[a-z0-9-]+\/[a-z0-9-]+\.png$/.test(art)) {
      errors.push(`Item ${item.id} has an avatar art path outside the avatar tree: ${art}`);
      continue;
    }
    const expected = chip(item.slot) ? 'chip' : item.slot;
    if (layer !== expected) {
      errors.push(`Item ${item.id} draws on layer ${layer} but its slot is ${item.slot}`);
    }
    const prefix = chip(item.slot) ? 'chip' : item.slot;
    if (!art.startsWith(`equipment/${prefix}-`)) {
      errors.push(`Item ${item.id} has art ${art} but a ${item.slot} file starts with ${prefix}-`);
    }
  }
  return errors;
}

/** Everything a character can wear, as opposed to a consumable or a material. */
export const EQUIPMENT_KINDS = ['weapon', 'armor', 'accessory', 'relic'] as const;

export interface ItemSetBonus {
  /** Pieces of the set that must be equipped for this tier to apply. */
  pieces: number;
  label: string;
  attack?: number;
  power?: number;
  defense?: number;
  hp?: number;
  energy?: number;
  crit?: number;
  evasion?: number;
}

export interface ItemSetDef {
  id: string;
  name: string;
  pieceCount: number;
  bonuses: ItemSetBonus[];
}

/**
 * Gear sets: wearing enough pieces of one family unlocks flat bonuses on top of
 * the pieces themselves. Tiers stack (two pieces also counts toward four), and
 * only equipped pieces count, so a set is a reason to give up a better single
 * item rather than a free upgrade.
 */
export const ITEM_SETS: ItemSetDef[] = [
  {
    id: 'frontier',
    name: 'Frontier Kit',
    pieceCount: 5,
    bonuses: [
      { pieces: 2, label: '+6 defense', defense: 6 },
      { pieces: 4, label: '+40 health', hp: 40 },
      { pieces: 5, label: '+8 attack, +2% crit', attack: 8, crit: 0.02 },
    ],
  },
  {
    id: 'aegis',
    name: 'Aegis Riot Gear',
    pieceCount: 5,
    bonuses: [
      { pieces: 2, label: '+10 defense', defense: 10 },
      { pieces: 4, label: '+80 health', hp: 80 },
      { pieces: 5, label: '+3% evasion', evasion: 0.03 },
    ],
  },
  {
    id: 'spiritweave',
    name: 'Spirit Weave',
    pieceCount: 5,
    bonuses: [
      { pieces: 2, label: '+8 power', power: 8 },
      { pieces: 4, label: '+30 energy', energy: 30 },
      { pieces: 5, label: '+3% crit', crit: 0.03 },
    ],
  },
  {
    id: 'voidmantle',
    name: 'Void Mantle',
    pieceCount: 3,
    bonuses: [
      { pieces: 2, label: '+12 attack, +12 power', attack: 12, power: 12 },
      { pieces: 3, label: '+5% crit, +2% evasion', crit: 0.05, evasion: 0.02 },
    ],
  },
  {
    id: 'eternity',
    name: 'Eternity Regalia',
    pieceCount: 5,
    bonuses: [
      { pieces: 2, label: '+18 defense', defense: 18 },
      { pieces: 4, label: '+240 health', hp: 240 },
      { pieces: 5, label: '+22 attack, +4% crit', attack: 22, crit: 0.04 },
    ],
  },
  /*
   * Season rewards carry their extra stat as a one-piece set, so the bonus only
   * ever applies while that exact item is worn and every other set rule (only
   * equipped pieces count, nothing stacks with an unworn piece) is unchanged.
   */
  {
    id: 'ember-year',
    name: 'Year of Embers',
    pieceCount: 1,
    bonuses: [{ pieces: 1, label: '+4% crit', crit: 0.04 }],
  },
  {
    id: 'archivists-oath',
    name: "Archivist's Oath",
    pieceCount: 1,
    bonuses: [{ pieces: 1, label: '+20 energy', energy: 20 }],
  },
];

export const ITEM_SET_BY_ID = new Map(ITEM_SETS.map((set) => [set.id, set]));

export interface RarityDef {
  id: RarityId;
  name: string;
  color: string;
  affixes: number;
  multiplier: number;
  weight: number;
}

export const RARITIES: RarityDef[] = [
  { id: 'common', name: 'Common', color: '#9aa4b2', affixes: 0, multiplier: 1, weight: 40 },
  { id: 'uncommon', name: 'Uncommon', color: '#5fd18b', affixes: 1, multiplier: 1.12, weight: 26 },
  { id: 'rare', name: 'Rare', color: '#4aa8ff', affixes: 2, multiplier: 1.28, weight: 16 },
  { id: 'epic', name: 'Epic', color: '#b06bff', affixes: 3, multiplier: 1.48, weight: 9 },
  { id: 'legendary', name: 'Legendary', color: '#ffb347', affixes: 4, multiplier: 1.72, weight: 5 },
  { id: 'mythical', name: 'Mythical', color: '#ff5ea8', affixes: 5, multiplier: 2.0, weight: 2.4 },
  { id: 'divine', name: 'Divine', color: '#ffe066', affixes: 6, multiplier: 2.35, weight: 1.2 },
  { id: 'transcendent', name: 'Transcendent', color: '#7ff5ff', affixes: 7, multiplier: 2.75, weight: 0.5 },
  { id: 'unique', name: 'Unique', color: '#ff3d3d', affixes: 8, multiplier: 3.1, weight: 0.2 },
];

export const RARITY_BY_ID = new Map(RARITIES.map((r) => [r.id, r]));

export const ITEM_TEMPLATES: ItemTemplate[] = [
  /* weapons ------------------------------------------------------------- */
  {
    id: 'scrap-sword',
    name: 'Scrap Sword',
    slot: 'weapon',
    kind: 'weapon',
    tier: 1,
    power: 10,
    defense: 0,
    icon: 'sword',
    minLevel: 1,
    desc: 'Someone welded a length of rebar to a handle and called it a day.',
    appearance: { art: 'equipment/weapon-scrap-sword.png', layer: 'weapon' },
  },
  {
    id: 'hunter-knife',
    name: 'Hunter Knife',
    slot: 'weapon',
    kind: 'weapon',
    tier: 1,
    power: 8,
    defense: 0,
    icon: 'knife',
    minLevel: 1,
    desc: 'Short, sharp, and used mostly for opening crates.',
    appearance: { art: 'equipment/weapon-hunter-knife.png', layer: 'weapon' },
  },
  {
    id: 'apprentice-staff',
    name: 'Apprentice Staff',
    slot: 'weapon',
    kind: 'weapon',
    tier: 1,
    power: 9,
    defense: 0,
    icon: 'staff',
    element: 'arcane',
    minLevel: 1,
    desc: 'The focus stone is a marble. It still works.',
    appearance: { art: 'equipment/weapon-apprentice-staff.png', layer: 'weapon' },
  },
  {
    id: 'iron-gauntlet',
    name: 'Iron Gauntlet',
    slot: 'weapon',
    kind: 'weapon',
    tier: 1,
    power: 11,
    defense: 2,
    icon: 'fist',
    minLevel: 1,
    desc: 'A knuckle-duster for people who fight uphill.',
    appearance: { art: 'equipment/weapon-iron-gauntlet.png', layer: 'weapon' },
  },
  {
    id: 'pulse-pistol',
    name: 'Pulse Pistol',
    slot: 'weapon',
    kind: 'weapon',
    tier: 1,
    power: 9,
    defense: 0,
    icon: 'pistol',
    element: 'tech',
    minLevel: 1,
    desc: 'Ten shots, then a lecture from the battery.',
    appearance: { art: 'equipment/weapon-pulse-pistol.png', layer: 'weapon' },
  },
  {
    id: 'bamboo-spear',
    name: 'Bamboo Spear',
    slot: 'weapon',
    kind: 'weapon',
    tier: 1,
    power: 10,
    defense: 1,
    icon: 'spear',
    minLevel: 1,
    desc: 'Light, springy, and older than the empire that banned it.',
    appearance: { art: 'equipment/weapon-bamboo-spear.png', layer: 'weapon' },
  },
  {
    id: 'chakra-kunai',
    name: 'Chakra Kunai',
    slot: 'weapon',
    kind: 'weapon',
    tier: 2,
    power: 22,
    defense: 0,
    icon: 'knife',
    element: 'arcane',
    minLevel: 5,
    desc: 'The blade remembers being thrown. It arrives early.',
    appearance: { art: 'equipment/weapon-chakra-kunai.png', layer: 'weapon' },
  },
  {
    id: 'vibro-blade',
    name: 'Vibro Blade',
    slot: 'weapon',
    kind: 'weapon',
    tier: 2,
    power: 24,
    defense: 0,
    icon: 'sword',
    minLevel: 5,
    desc: 'Cuts by disagreement at the molecular level.',
    appearance: { art: 'equipment/weapon-vibro-blade.png', layer: 'weapon' },
  },
  {
    id: 'arc-runner-rifle',
    name: 'Arc Runner Rifle',
    slot: 'weapon',
    kind: 'weapon',
    tier: 2,
    power: 21,
    defense: 0,
    icon: 'rifle',
    element: 'tech',
    minLevel: 5,
    desc: 'Standard issue on a station that no longer has standards.',
    appearance: { art: 'equipment/weapon-arc-runner-rifle.png', layer: 'weapon' },
  },
  {
    id: 'spirit-katana',
    name: 'Spirit Katana',
    slot: 'weapon',
    kind: 'weapon',
    tier: 3,
    power: 40,
    defense: 0,
    icon: 'katana',
    element: 'shadow',
    minLevel: 12,
    desc: 'Forged from a promise. It is heavier than steel and harder to put down.',
    appearance: { art: 'equipment/weapon-spirit-katana.png', layer: 'weapon' },
  },
  {
    id: 'thunder-wraps',
    name: 'Thunder Wraps',
    slot: 'weapon',
    kind: 'weapon',
    tier: 3,
    power: 38,
    defense: 1,
    icon: 'fist',
    element: 'lightning',
    minLevel: 12,
    desc: 'Cloth that has been struck by lightning often enough to enjoy it.',
    appearance: { art: 'equipment/weapon-thunder-wraps.png', layer: 'weapon' },
  },
  {
    id: 'void-scythe',
    name: 'Void Scythe',
    slot: 'weapon',
    kind: 'weapon',
    tier: 3,
    power: 44,
    defense: 0,
    icon: 'scythe',
    element: 'void',
    minLevel: 14,
    desc: 'The blade is a gap in the air, held open by will.',
    appearance: { art: 'equipment/weapon-void-scythe.png', layer: 'weapon' },
  },
  {
    id: 'wrecker-hook',
    name: 'Wrecker Hook',
    slot: 'weapon',
    kind: 'weapon',
    tier: 3,
    power: 38,
    defense: 0,
    icon: 'scythe',
    element: 'holy',
    minLevel: 13,
    desc: 'A boat hook with a lantern lashed to the barb. The lantern burns a year that already ended.',
    appearance: { art: 'equipment/weapon-wrecker-hook.png', layer: 'weapon' },
  },
  {
    id: 'grafting-lancet',
    name: 'Grafting Lancet',
    slot: 'weapon',
    kind: 'weapon',
    tier: 3,
    power: 41,
    defense: 0,
    icon: 'knife',
    minLevel: 14,
    desc: 'The knife that ties every cutting to the root. It has never once been clean, and it still expects to be handed back.',
    appearance: { art: 'equipment/weapon-grafting-lancet.png', layer: 'weapon' },
  },
  {
    id: 'starfall-glaive',
    name: 'Starfall Glaive',
    slot: 'weapon',
    kind: 'weapon',
    tier: 4,
    power: 66,
    defense: 2,
    icon: 'spear',
    element: 'holy',
    minLevel: 22,
    desc: 'A piece of a dead star, still falling, still loyal.',
    appearance: { art: 'equipment/weapon-starfall-glaive.png', layer: 'weapon' },
  },
  {
    id: 'singularity-orb',
    name: 'Singularity Orb',
    slot: 'weapon',
    kind: 'weapon',
    tier: 4,
    power: 70,
    defense: 0,
    icon: 'orb',
    element: 'void',
    minLevel: 24,
    desc: 'It hums the way a held breath hums.',
    appearance: { art: 'equipment/weapon-singularity-orb.png', layer: 'weapon' },
  },
  {
    id: 'eternity-edge',
    name: 'Eternity Edge',
    slot: 'weapon',
    kind: 'weapon',
    tier: 5,
    power: 100,
    defense: 4,
    icon: 'greatsword',
    element: 'arcane',
    minLevel: 35,
    desc: 'The first blade. Every other sword is an argument with it.',
    appearance: { art: 'equipment/weapon-eternity-edge.png', layer: 'weapon' },
  },

  /* armour --------------------------------------------------------------- */
  {
    id: 'frontier-vest',
    name: 'Frontier Vest',
    slot: 'chest',
    kind: 'armor',
    tier: 1,
    power: 0,
    defense: 6,
    icon: 'chest',
    minLevel: 1,
    desc: 'Boiled leather and three kinds of patch.',
    appearance: { art: 'equipment/chest-frontier-vest.png', layer: 'chest' },
    setId: 'frontier',
  },
  {
    id: 'frontier-cap',
    name: 'Frontier Cap',
    slot: 'head',
    kind: 'armor',
    tier: 1,
    power: 0,
    defense: 4,
    icon: 'helm',
    minLevel: 1,
    desc: 'Protects the head from weather and mild criticism.',
    appearance: { art: 'equipment/head-frontier-cap.png', layer: 'head' },
    setId: 'frontier',
  },
  {
    id: 'frontier-greaves',
    name: 'Frontier Greaves',
    slot: 'legs',
    kind: 'armor',
    tier: 1,
    power: 0,
    defense: 5,
    icon: 'legs',
    minLevel: 1,
    desc: 'Thorn-proof, mostly.',
    appearance: { art: 'equipment/legs-frontier-greaves.png', layer: 'legs' },
    setId: 'frontier',
  },
  {
    id: 'frontier-gloves',
    name: 'Frontier Gloves',
    slot: 'hands',
    kind: 'armor',
    tier: 1,
    power: 0,
    defense: 3,
    icon: 'gloves',
    minLevel: 1,
    desc: 'Thick enough to grab things that bite.',
    appearance: { art: 'equipment/hands-frontier-gloves.png', layer: 'hands' },
    setId: 'frontier',
  },
  {
    id: 'frontier-boots',
    name: 'Frontier Boots',
    slot: 'feet',
    kind: 'armor',
    tier: 1,
    power: 0,
    defense: 3,
    icon: 'boots',
    minLevel: 1,
    desc: 'They have walked further than they look.',
    appearance: { art: 'equipment/feet-frontier-boots.png', layer: 'feet' },
    setId: 'frontier',
  },
  {
    id: 'aegis-plate',
    name: 'Aegis Plate',
    slot: 'chest',
    kind: 'armor',
    tier: 2,
    power: 0,
    defense: 14,
    icon: 'chest',
    minLevel: 6,
    desc: 'Riot armour that survived a supervillain and got reissued.',
    appearance: { art: 'equipment/chest-aegis-plate.png', layer: 'chest' },
    setId: 'aegis',
  },
  {
    id: 'aegis-helm',
    name: 'Aegis Helm',
    slot: 'head',
    kind: 'armor',
    tier: 2,
    power: 0,
    defense: 9,
    icon: 'helm',
    minLevel: 6,
    desc: 'The visor has a heads-up display and a scratched cartoon.',
    appearance: { art: 'equipment/head-aegis-helm.png', layer: 'head' },
    setId: 'aegis',
  },
  {
    id: 'aegis-greaves',
    name: 'Aegis Greaves',
    slot: 'legs',
    kind: 'armor',
    tier: 2,
    power: 0,
    defense: 11,
    icon: 'legs',
    minLevel: 6,
    desc: 'Knee joints rated for falling buildings.',
    appearance: { art: 'equipment/legs-aegis-greaves.png', layer: 'legs' },
    setId: 'aegis',
  },
  {
    id: 'aegis-gauntlets',
    name: 'Aegis Gauntlets',
    slot: 'hands',
    kind: 'armor',
    tier: 2,
    power: 0,
    defense: 8,
    icon: 'gloves',
    minLevel: 6,
    desc: 'Grip strength of a small crane.',
    appearance: { art: 'equipment/hands-aegis-gauntlets.png', layer: 'hands' },
    setId: 'aegis',
  },
  {
    id: 'aegis-boots',
    name: 'Aegis Boots',
    slot: 'feet',
    kind: 'armor',
    tier: 2,
    power: 0,
    defense: 7,
    icon: 'boots',
    minLevel: 6,
    desc: 'Magnetic soles. Useful on billboards.',
    appearance: { art: 'equipment/feet-aegis-boots.png', layer: 'feet' },
    setId: 'aegis',
  },
  {
    id: 'spirit-weave-robe',
    name: 'Spirit Weave Robe',
    slot: 'chest',
    kind: 'armor',
    tier: 3,
    power: 0,
    defense: 26,
    icon: 'robe',
    minLevel: 14,
    desc: 'Woven from the quiet between two heartbeats.',
    appearance: { art: 'equipment/chest-spirit-weave-robe.png', layer: 'chest' },
    setId: 'spiritweave',
  },
  {
    id: 'spirit-weave-hood',
    name: 'Spirit Weave Hood',
    slot: 'head',
    kind: 'armor',
    tier: 3,
    power: 0,
    defense: 17,
    icon: 'hood',
    minLevel: 14,
    desc: 'Hides the face. Also hides the surprise.',
    appearance: { art: 'equipment/head-spirit-weave-hood.png', layer: 'head' },
    setId: 'spiritweave',
  },
  {
    id: 'spirit-weave-leggings',
    name: 'Spirit Weave Leggings',
    slot: 'legs',
    kind: 'armor',
    tier: 3,
    power: 0,
    defense: 21,
    icon: 'legs',
    minLevel: 14,
    desc: 'Movement without sound.',
    appearance: { art: 'equipment/legs-spirit-weave-leggings.png', layer: 'legs' },
    setId: 'spiritweave',
  },
  {
    id: 'spirit-weave-wraps',
    name: 'Spirit Weave Wraps',
    slot: 'hands',
    kind: 'armor',
    tier: 3,
    power: 0,
    defense: 14,
    icon: 'gloves',
    minLevel: 14,
    desc: 'Each thread is a name nobody says anymore.',
    appearance: { art: 'equipment/hands-spirit-weave-wraps.png', layer: 'hands' },
    setId: 'spiritweave',
  },
  {
    id: 'spirit-weave-sandals',
    name: 'Spirit Weave Sandals',
    slot: 'feet',
    kind: 'armor',
    tier: 3,
    power: 0,
    defense: 13,
    icon: 'boots',
    minLevel: 14,
    desc: 'Step lightly or not at all.',
    appearance: { art: 'equipment/feet-spirit-weave-sandals.png', layer: 'feet' },
    setId: 'spiritweave',
  },
  {
    id: 'void-mantle',
    name: 'Void Mantle',
    slot: 'chest',
    kind: 'armor',
    tier: 4,
    power: 0,
    defense: 44,
    icon: 'robe',
    minLevel: 24,
    desc: 'Armour made of absence. It fits perfectly.',
    appearance: { art: 'equipment/chest-void-mantle.png', layer: 'chest' },
    setId: 'voidmantle',
  },
  {
    id: 'void-crown',
    name: 'Void Crown',
    slot: 'head',
    kind: 'armor',
    tier: 4,
    power: 0,
    defense: 28,
    icon: 'hood',
    minLevel: 24,
    desc: 'Wearers report hearing their own names from far away.',
    appearance: { art: 'equipment/head-void-crown.png', layer: 'head' },
    setId: 'voidmantle',
  },
  {
    id: 'void-treads',
    name: 'Void Treads',
    slot: 'feet',
    kind: 'armor',
    tier: 4,
    power: 0,
    defense: 22,
    icon: 'boots',
    minLevel: 24,
    desc: 'Stand anywhere, including nowhere.',
    appearance: { art: 'equipment/feet-void-treads.png', layer: 'feet' },
    setId: 'voidmantle',
  },
  {
    id: 'void-leggings',
    name: 'Void Leggings',
    slot: 'legs',
    kind: 'armor',
    tier: 4,
    power: 0,
    defense: 34,
    icon: 'legs',
    minLevel: 24,
    desc: 'They were already wearing you. You only agreed to it.',
    appearance: { art: 'equipment/legs-void-leggings.png', layer: 'legs' },
    setId: 'voidmantle',
  },
  {
    id: 'void-gauntlets',
    name: 'Void Gauntlets',
    slot: 'hands',
    kind: 'armor',
    tier: 4,
    power: 0,
    defense: 20,
    icon: 'gloves',
    minLevel: 24,
    desc: 'Grip something long enough and it stops being there.',
    appearance: { art: 'equipment/hands-void-gauntlets.png', layer: 'hands' },
    setId: 'voidmantle',
  },
  {
    id: 'eternity-plate',
    name: 'Eternity Plate',
    slot: 'chest',
    kind: 'armor',
    tier: 5,
    power: 0,
    defense: 62,
    icon: 'chest',
    minLevel: 35,
    desc: 'Cut from the throne room floor. It does not dent because it does not agree that it can.',
    appearance: { art: 'equipment/chest-eternity-plate.png', layer: 'chest' },
    setId: 'eternity',
  },
  {
    id: 'eternity-halo',
    name: 'Eternity Halo',
    slot: 'head',
    kind: 'armor',
    tier: 5,
    power: 0,
    defense: 38,
    icon: 'helm',
    minLevel: 35,
    desc: 'A ring of light that the sovereign set aside. It still turns, and it still counts time.',
    appearance: { art: 'equipment/head-eternity-halo.png', layer: 'head' },
    setId: 'eternity',
  },
  {
    id: 'eternity-greaves',
    name: 'Eternity Greaves',
    slot: 'legs',
    kind: 'armor',
    tier: 5,
    power: 0,
    defense: 42,
    icon: 'legs',
    minLevel: 35,
    desc: 'Each step lands in a room where you have already stood.',
    appearance: { art: 'equipment/legs-eternity-greaves.png', layer: 'legs' },
    setId: 'eternity',
  },
  {
    id: 'eternity-gauntlets',
    name: 'Eternity Gauntlets',
    slot: 'hands',
    kind: 'armor',
    tier: 5,
    power: 0,
    defense: 26,
    icon: 'gloves',
    minLevel: 35,
    desc: 'They close slowly and hold on forever, which is the same thing at the end.',
    appearance: { art: 'equipment/hands-eternity-gauntlets.png', layer: 'hands' },
    setId: 'eternity',
  },
  {
    id: 'eternity-sabatons',
    name: 'Eternity Sabatons',
    slot: 'feet',
    kind: 'armor',
    tier: 5,
    power: 0,
    defense: 30,
    icon: 'boots',
    minLevel: 35,
    desc: 'The last floor is always under them.',
    appearance: { art: 'equipment/feet-eternity-sabatons.png', layer: 'feet' },
    setId: 'eternity',
  },

  /* accessories ---------------------------------------------------------- */
  {
    id: 'copper-band',
    name: 'Copper Band',
    slot: 'ring',
    kind: 'accessory',
    tier: 1,
    power: 2,
    defense: 1,
    icon: 'ring',
    minLevel: 1,
    desc: "A ring with someone else's initials. You never asked.",
    appearance: { art: 'equipment/chip-copper-band.png', layer: 'chip' },
  },
  {
    id: 'aether-pendant',
    name: 'Aether Pendant',
    slot: 'amulet',
    kind: 'accessory',
    tier: 1,
    power: 3,
    defense: 1,
    icon: 'amulet',
    minLevel: 1,
    desc: 'A shard of something that used to be a door.',
    appearance: { art: 'equipment/chip-aether-pendant.png', layer: 'chip' },
  },
  {
    id: 'hunter-tag',
    name: 'Hunter Tag',
    slot: 'amulet',
    kind: 'accessory',
    tier: 2,
    power: 6,
    defense: 2,
    icon: 'tag',
    minLevel: 5,
    desc: 'License, identification, and emergency snack, all in one.',
    appearance: { art: 'equipment/chip-hunter-tag.png', layer: 'chip' },
  },
  {
    id: 'sage-beads',
    name: 'Sage Beads',
    slot: 'amulet',
    kind: 'accessory',
    tier: 3,
    power: 12,
    defense: 4,
    icon: 'beads',
    minLevel: 13,
    desc: 'One bead per lesson survived.',
    appearance: { art: 'equipment/chip-sage-beads.png', layer: 'chip' },
  },
  {
    id: 'void-signet',
    name: 'Void Signet',
    slot: 'ring',
    kind: 'accessory',
    tier: 4,
    power: 20,
    defense: 6,
    icon: 'ring',
    minLevel: 23,
    desc: 'It signs documents in a language you do not read.',
    appearance: { art: 'equipment/chip-void-signet.png', layer: 'chip' },
  },

  /* relics --------------------------------------------------------------- */
  {
    id: 'echo-relic',
    name: 'Echo Relic',
    slot: 'relic',
    kind: 'relic',
    tier: 2,
    power: 8,
    defense: 8,
    icon: 'relic',
    minLevel: 8,
    desc: 'A stone that repeats the last thing you did, slightly better.',
    appearance: { art: 'equipment/chip-echo-relic.png', layer: 'chip' },
  },
  {
    id: 'ashen-heart',
    name: 'Ashen Heart',
    slot: 'relic',
    kind: 'relic',
    tier: 3,
    power: 16,
    defense: 16,
    icon: 'relic',
    minLevel: 16,
    desc: 'Still warm. Still beating. Not yours.',
    appearance: { art: 'equipment/chip-ashen-heart.png', layer: 'chip' },
  },
  {
    id: 'ledger-lantern',
    name: 'Ledger Lantern',
    slot: 'relic',
    kind: 'relic',
    tier: 3,
    power: 14,
    defense: 14,
    icon: 'relic',
    minLevel: 13,
    desc: 'A lamp that lists every light it has taken. The list is warm to hold.',
    appearance: { art: 'equipment/chip-ledger-lantern.png', layer: 'chip' },
  },
  {
    id: 'hollow-bell',
    name: 'Hollow Bell',
    slot: 'relic',
    kind: 'relic',
    tier: 3,
    power: 15,
    defense: 15,
    icon: 'relic',
    minLevel: 14,
    desc: 'Cast from the first bell she took down. It rings once for every cutting that took, and the tree keeps the rest of the note.',
    appearance: { art: 'equipment/chip-hollow-bell.png', layer: 'chip' },
  },
  {
    id: 'null-relic',
    name: 'Null Relic',
    slot: 'relic',
    kind: 'relic',
    tier: 4,
    power: 28,
    defense: 28,
    icon: 'relic',
    minLevel: 26,
    desc: 'An object that insists it does not exist.',
    appearance: { art: 'equipment/chip-null-relic.png', layer: 'chip' },
  },
  {
    id: 'eternity-relic',
    name: 'Eternity Relic',
    slot: 'relic',
    kind: 'relic',
    tier: 5,
    power: 40,
    defense: 40,
    icon: 'relic',
    minLevel: 35,
    desc: 'A relic from the throne. It expects to be carried.',
    appearance: { art: 'equipment/chip-eternity-relic.png', layer: 'chip' },
  },

  /* materials ------------------------------------------------------------ */
  {
    id: 'aether-dust',
    name: 'Aether Dust',
    slot: 'none',
    kind: 'material',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'dust',
    minLevel: 1,
    desc: 'Residue of spent magic. Enhancement fuel.',
  },
  {
    id: 'beast-hide',
    name: 'Beast Hide',
    slot: 'none',
    kind: 'material',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'hide',
    minLevel: 1,
    desc: 'Tough, useful, and slightly judgemental about being worn.',
  },
  {
    id: 'iron-ore',
    name: 'Iron Ore',
    slot: 'none',
    kind: 'material',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'ore',
    minLevel: 1,
    desc: 'Raw iron with imperial smithing marks.',
  },
  {
    id: 'spirit-ember',
    name: 'Spirit Ember',
    slot: 'none',
    kind: 'material',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'ember',
    minLevel: 10,
    desc: 'A fire that burns memory instead of wood.',
  },
  {
    id: 'void-shard',
    name: 'Void Shard',
    slot: 'none',
    kind: 'material',
    tier: 4,
    power: 0,
    defense: 0,
    icon: 'shard',
    minLevel: 20,
    desc: 'Cold in the shape of heat.',
  },
  {
    id: 'star-metal',
    name: 'Star Metal',
    slot: 'none',
    kind: 'material',
    tier: 4,
    power: 0,
    defense: 0,
    icon: 'ingot',
    minLevel: 20,
    desc: 'Mined from a star that died politely.',
  },
  {
    id: 'iron-ingot',
    name: 'Iron Ingot',
    slot: 'none',
    kind: 'material',
    tier: 2,
    power: 0,
    defense: 0,
    icon: 'ingot',
    minLevel: 1,
    desc: 'Two loads of ore, one bar. The middle of the smithing chain.',
  },
  {
    id: 'ember-glass',
    name: 'Ember Glass',
    slot: 'none',
    kind: 'material',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'ember',
    minLevel: 1,
    desc: 'A spirit ember cooled into a pane that still knows it was fire.',
  },
  {
    id: 'void-filament',
    name: 'Void Filament',
    slot: 'none',
    kind: 'material',
    tier: 4,
    power: 0,
    defense: 0,
    icon: 'shard',
    minLevel: 20,
    desc: 'A shard drawn thin enough to sew. It resents the needle.',
  },

  /* fishing catches ------------------------------------------------------ */
  {
    id: 'rust-minnow',
    name: 'Rust Minnow',
    slot: 'none',
    kind: 'material',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'beast',
    minLevel: 1,
    desc: 'A small fish that has eaten more rust than water. Common at the Dustport docks.',
  },
  {
    id: 'coolant-eel',
    name: 'Coolant Eel',
    slot: 'none',
    kind: 'material',
    tier: 2,
    power: 0,
    defense: 0,
    icon: 'beast',
    minLevel: 1,
    desc: 'Slick with sump runoff. Alchemists render it into a sharp tonic.',
  },
  {
    id: 'brass-carp',
    name: 'Brass Carp',
    slot: 'none',
    kind: 'material',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'shard',
    minLevel: 10,
    desc: 'Its scales ring like a struck bell. Smiths prize the metal in its fins.',
  },
  {
    id: 'glassfin',
    name: 'Glassfin',
    slot: 'none',
    kind: 'material',
    tier: 2,
    power: 0,
    defense: 0,
    icon: 'frost',
    minLevel: 1,
    desc: 'A pale fish with a glass-clear fin that bends light into old reflections.',
  },
  {
    id: 'prism-ray',
    name: 'Prism Ray',
    slot: 'none',
    kind: 'material',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'orb',
    minLevel: 10,
    desc: 'A flat ray that splits lamplight into seven quiet colours.',
  },
  {
    id: 'hourglass-sturgeon',
    name: 'Hourglass Sturgeon',
    slot: 'none',
    kind: 'material',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'beast',
    minLevel: 10,
    desc: 'An ancient sturgeon with sand trapped in its scales; its roe keeps time.',
  },
  {
    id: 'choirfish',
    name: 'Choirfish',
    slot: 'none',
    kind: 'material',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'beast',
    minLevel: 10,
    desc: 'A blind fish that hums one low note from the drowned choir’s register.',
  },
  {
    id: 'tidewell-roe',
    name: 'Tidewell Roe',
    slot: 'none',
    kind: 'material',
    tier: 4,
    power: 0,
    defense: 0,
    icon: 'orb',
    minLevel: 20,
    desc: 'A clutch of pale roe; alchemists say it keeps a body steady against the tide.',
  },
  {
    id: 'drowned-pearl',
    name: 'Drowned Pearl',
    slot: 'none',
    kind: 'material',
    tier: 4,
    power: 0,
    defense: 0,
    icon: 'shard',
    minLevel: 20,
    desc: 'A dark pearl carried up from the cathedral floor. It is warm, and it is listening.',
  },

  /* consumables ---------------------------------------------------------- */
  {
    id: 'minor-potion',
    name: 'Minor Healing Draught',
    slot: 'none',
    kind: 'consumable',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'potion',
    minLevel: 1,
    desc: 'Tastes like a hedge and closes small wounds.',
    effect: { heal: 90 },
  },
  {
    id: 'greater-potion',
    name: 'Greater Healing Draught',
    slot: 'none',
    kind: 'consumable',
    tier: 2,
    power: 0,
    defense: 0,
    icon: 'potion',
    minLevel: 5,
    desc: 'Closes wounds with authority.',
    effect: { heal: 340 },
  },
  {
    id: 'energy-tonic',
    name: 'Energy Tonic',
    slot: 'none',
    kind: 'consumable',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'flask',
    minLevel: 1,
    desc: 'Tastes of ozone and bad decisions. Restores energy.',
    effect: { energy: 90 },
  },
  {
    id: 'antidote',
    name: 'Cleansing Antidote',
    slot: 'none',
    kind: 'consumable',
    tier: 1,
    power: 0,
    defense: 0,
    icon: 'vial',
    minLevel: 1,
    desc: 'Removes burning, bleeding, poison and shock.',
    effect: { cure: 'all' },
  },
  {
    id: 'insight-tonic',
    name: 'Insight Tonic',
    slot: 'none',
    kind: 'consumable',
    tier: 2,
    power: 0,
    defense: 0,
    icon: 'vial',
    minLevel: 1,
    desc: 'Borrowed clarity. Grants experience.',
    effect: { xp: 300 },
  },

  /* manuals -------------------------------------------------------------- */
  {
    id: 'manual-spirit-bomb',
    name: 'Manual: Convergence Sphere',
    slot: 'none',
    kind: 'manual',
    tier: 3,
    power: 0,
    defense: 0,
    icon: 'book',
    minLevel: 18,
    desc: 'A scroll that weighs more than the mountain it was hidden in.',
    effect: { teaches: 'spirit-bomb' },
  },
  {
    id: 'manual-orbital-strike',
    name: 'Manual: Orbital Strike',
    slot: 'none',
    kind: 'manual',
    tier: 4,
    power: 0,
    defense: 0,
    icon: 'book',
    minLevel: 26,
    desc: 'Firing solutions for a weapon you do not own. Yet.',
    effect: { teaches: 'orbital-strike' },
  },

  /* season rewards -------------------------------------------------------- */
  // Four items the pass pays once per account. The stats are fixed, so a build
  // knows exactly what it is working towards, and each one is the best choice
  // for one build rather than for every build: the blade spends everything on
  // attack, the mantle on defense, the signet on crit and the oath on energy.
  {
    id: 'ember-archive-blade',
    name: 'Ember Archive Blade',
    slot: 'weapon',
    kind: 'weapon',
    tier: 3,
    power: 30,
    defense: 0,
    icon: 'blade',
    element: 'fire',
    minLevel: 10,
    desc: 'The spine of the archive, ground down to an edge. It remembers every page it burned.',
    appearance: { art: 'equipment/weapon-ember-archive-blade.png', layer: 'weapon' },
  },
  {
    id: 'cinder-fox-mantle',
    name: 'Cinder Fox Mantle',
    slot: 'chest',
    kind: 'armor',
    tier: 3,
    power: 6,
    defense: 24,
    icon: 'chest',
    minLevel: 10,
    desc: 'A fox that walked through the archive fire and kept its coat. The coat kept it back.',
    appearance: { art: 'equipment/chest-cinder-fox-mantle.png', layer: 'chest' },
  },
  {
    id: 'solar-eclipse-signet',
    name: 'Solar Eclipse Signet',
    slot: 'ring',
    kind: 'accessory',
    tier: 4,
    power: 12,
    defense: 8,
    icon: 'orb',
    minLevel: 15,
    desc: 'Two suns, one ring, and the moment between them pressed flat.',
    appearance: { art: 'equipment/chip-solar-eclipse-signet.png', layer: 'chip' },
    setId: 'ember-year',
  },
  {
    id: 'archivists-oath',
    name: "Archivist's Oath",
    slot: 'relic',
    kind: 'relic',
    tier: 4,
    power: 17,
    defense: 17,
    icon: 'scroll',
    minLevel: 20,
    desc: 'A promise written in a language that only spends itself when it is kept.',
    appearance: { art: 'equipment/chip-archivists-oath.png', layer: 'chip' },
    setId: 'archivists-oath',
  },
];

export const ITEM_BY_ID = new Map(ITEM_TEMPLATES.map((t) => [t.id, t]));

export interface AffixDef {
  id: string;
  label: string;
  stat: string;
  min: number;
  max: number;
  weight: number;
  percent?: boolean;
}

export const AFFIXES: AffixDef[] = [
  { id: 'str', label: 'Strength', stat: 'str', min: 1, max: 4, weight: 9 },
  { id: 'dex', label: 'Dexterity', stat: 'dex', min: 1, max: 4, weight: 9 },
  { id: 'agi', label: 'Agility', stat: 'agi', min: 1, max: 4, weight: 9 },
  { id: 'vit', label: 'Vitality', stat: 'vit', min: 1, max: 4, weight: 9 },
  { id: 'int', label: 'Intelligence', stat: 'int', min: 1, max: 4, weight: 9 },
  { id: 'wis', label: 'Wisdom', stat: 'wis', min: 1, max: 4, weight: 9 },
  { id: 'per', label: 'Perception', stat: 'per', min: 1, max: 4, weight: 9 },
  { id: 'cha', label: 'Charisma', stat: 'cha', min: 1, max: 4, weight: 6 },
  { id: 'wil', label: 'Willpower', stat: 'wil', min: 1, max: 4, weight: 8 },
  { id: 'end', label: 'Endurance', stat: 'end', min: 1, max: 4, weight: 8 },
  { id: 'hp', label: 'Health', stat: 'hp', min: 12, max: 40, weight: 10 },
  { id: 'attack', label: 'Attack', stat: 'attack', min: 2, max: 7, weight: 8 },
  { id: 'defense', label: 'Defence', stat: 'defense', min: 2, max: 7, weight: 8 },
  { id: 'energy', label: 'Energy', stat: 'energy', min: 5, max: 16, weight: 7 },
  { id: 'crit', label: 'Critical Chance', stat: 'crit', min: 1, max: 4, weight: 5, percent: true },
  { id: 'evasion', label: 'Evasion', stat: 'evasion', min: 1, max: 3, weight: 4, percent: true },
  { id: 'power', label: 'Spell Power', stat: 'power', min: 2, max: 8, weight: 7 },
];

export const AFFIX_BY_ID = new Map(AFFIXES.map((a) => [a.id, a]));

/**
 * A recipe belongs to one trade, sits at one tier of it, and is found in one of
 * five ways. `known` is learned from the first day (the four recipes that always
 * shipped); `tier` is learned the moment the trade reaches that tier; `gather`,
 * `fish` and `salvage` are learned once by doing the named thing and are then
 * kept forever. Discovery is deterministic: no roll ever decides whether a
 * recipe is known, so no player pays for a rumour.
 */
export type RecipeProfession = 'smithing' | 'alchemy';
export type RecipeDiscovery = 'known' | 'tier' | 'gather' | 'fish' | 'salvage';
export type RecipeCondition =
  | { kind: 'gather'; itemId: string }
  | { kind: 'fish'; itemId: string }
  | { kind: 'salvage'; minTier: number };

export interface RecipeDef {
  id: string;
  name: string;
  output: string;
  qty: number;
  gold: number;
  materials: { id: string; qty: number }[];
  minLevel: number;
  description: string;
  /** Which trade the craft advances, and which tier gates it. */
  profession: RecipeProfession;
  tier: number;
  discovery: RecipeDiscovery;
  /** The exact thing that reveals a `gather` or `salvage` recipe. */
  discoverOn?: RecipeCondition;
}

/**
 * The recipe book. Refined materials are the middle of the supply chain: raw
 * stock becomes an ingot, glass or filament, and every finished piece names one.
 * Nothing here makes a best-in-slot item, so the bench is a route to gear, never
 * the only route to the best gear.
 */
export const RECIPES: RecipeDef[] = [
  {
    id: 'brew-minor',
    name: 'Brew Minor Healing Draught',
    output: 'minor-potion',
    qty: 2,
    gold: 10,
    materials: [{ id: 'aether-dust', qty: 2 }],
    minLevel: 1,
    description: "Two doses of the frontier's favourite optimism.",
    profession: 'alchemy',
    tier: 1,
    discovery: 'known',
  },
  {
    id: 'brew-greater',
    name: 'Brew Greater Healing Draught',
    output: 'greater-potion',
    qty: 1,
    gold: 45,
    materials: [
      { id: 'aether-dust', qty: 3 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 5,
    description: 'Field medicine for people who fight things with teeth.',
    profession: 'alchemy',
    tier: 2,
    discovery: 'known',
  },
  {
    id: 'brew-tonic',
    name: 'Distill Energy Tonic',
    output: 'energy-tonic',
    qty: 2,
    gold: 30,
    materials: [
      { id: 'spirit-ember', qty: 1 },
      { id: 'aether-dust', qty: 1 },
    ],
    minLevel: 6,
    description: 'Bottled lightning with an aftertaste of regret.',
    profession: 'alchemy',
    tier: 2,
    discovery: 'known',
  },
  {
    id: 'forge-pendant',
    name: 'Forge Aether Pendant',
    output: 'aether-pendant',
    qty: 1,
    gold: 120,
    materials: [
      { id: 'star-metal', qty: 1 },
      { id: 'aether-dust', qty: 2 },
    ],
    minLevel: 10,
    description: "A focus for the multiverse's thinner seams.",
    profession: 'smithing',
    tier: 3,
    discovery: 'known',
  },
  /* ---------------------------------------------------------- refining --- */
  // A crafting station, when it ships, can gate these three recipes by location:
  // nothing in this batch depends on where the smith stands, so the chain works
  // from any bench today and a station is a later hook, not a rewrite.
  {
    id: 'refine-iron-ingot',
    name: 'Smelt Iron Ingot',
    output: 'iron-ingot',
    qty: 1,
    gold: 15,
    materials: [{ id: 'iron-ore', qty: 2 }],
    minLevel: 1,
    description: 'Two loads of ore, one honest bar. The first thing every smith learns to make.',
    profession: 'smithing',
    tier: 2,
    discovery: 'gather',
    discoverOn: { kind: 'gather', itemId: 'iron-ore' },
  },
  {
    id: 'refine-ember-glass',
    name: 'Melt Ember Glass',
    output: 'ember-glass',
    qty: 1,
    gold: 20,
    materials: [
      { id: 'spirit-ember', qty: 1 },
      { id: 'aether-dust', qty: 1 },
    ],
    minLevel: 1,
    description: 'A spirit ember held still in dust until it cools into a pane that remembers being fire.',
    profession: 'alchemy',
    tier: 2,
    discovery: 'gather',
    discoverOn: { kind: 'gather', itemId: 'spirit-ember' },
  },
  {
    id: 'refine-void-filament',
    name: 'Draw Void Filament',
    output: 'void-filament',
    qty: 1,
    gold: 40,
    materials: [
      { id: 'void-shard', qty: 1 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 20,
    description: 'A shard pulled thin against a hide until it becomes thread. It does not want to be worn.',
    profession: 'smithing',
    tier: 3,
    discovery: 'salvage',
    discoverOn: { kind: 'salvage', minTier: 2 },
  },
  /* ----------------------------------------------------------- smithing --- */
  {
    id: 'forge-scrap-sword',
    name: 'Forge Scrap Sword',
    output: 'scrap-sword',
    qty: 1,
    gold: 20,
    materials: [
      { id: 'iron-ore', qty: 1 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 1,
    description: 'The blade every smith makes first, and the one every smith pretends to have outgrown.',
    profession: 'smithing',
    tier: 1,
    discovery: 'tier',
  },
  {
    id: 'forge-hunter-tag',
    name: 'Forge Hunter Tag',
    output: 'hunter-tag',
    qty: 1,
    gold: 60,
    materials: [
      { id: 'iron-ingot', qty: 1 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 5,
    description: 'Stamped iron on a hide cord. The guild that issued it is long gone; the licence still works.',
    profession: 'smithing',
    tier: 2,
    discovery: 'tier',
  },
  {
    id: 'forge-vibro-blade',
    name: 'Forge Vibro Blade',
    output: 'vibro-blade',
    qty: 1,
    gold: 90,
    materials: [
      { id: 'iron-ingot', qty: 1 },
      { id: 'iron-ore', qty: 1 },
    ],
    minLevel: 5,
    description: 'The tang is the trick. Get the tang right and the edge argues for itself.',
    profession: 'smithing',
    tier: 2,
    discovery: 'tier',
  },
  {
    id: 'forge-spirit-katana',
    name: 'Forge Spirit Katana',
    output: 'spirit-katana',
    qty: 1,
    gold: 140,
    materials: [
      { id: 'ember-glass', qty: 1 },
      { id: 'spirit-ember', qty: 1 },
      { id: 'iron-ingot', qty: 1 },
    ],
    minLevel: 12,
    description: 'A promise folded into the steel. It is heavier than it looks, and it looks heavy.',
    profession: 'smithing',
    tier: 3,
    discovery: 'tier',
  },
  {
    id: 'forge-spirit-hood',
    name: 'Weave Spirit Hood',
    output: 'spirit-weave-hood',
    qty: 1,
    gold: 130,
    materials: [
      { id: 'ember-glass', qty: 2 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 14,
    description: 'Glass thread over hide. The hood hides a face; the glass hides the rest.',
    profession: 'smithing',
    tier: 3,
    discovery: 'tier',
  },
  {
    id: 'forge-starfall-glaive',
    name: 'Forge Starfall Glaive',
    output: 'starfall-glaive',
    qty: 1,
    gold: 260,
    materials: [
      { id: 'star-metal', qty: 1 },
      { id: 'iron-ingot', qty: 1 },
      { id: 'void-filament', qty: 1 },
    ],
    minLevel: 22,
    description:
      'A dead star on a long haft. The smith who first made one said it was still falling; it has not landed yet.',
    profession: 'smithing',
    tier: 4,
    discovery: 'tier',
  },
  {
    id: 'forge-void-crown',
    name: 'Forge Void Crown',
    output: 'void-crown',
    qty: 1,
    gold: 240,
    materials: [
      { id: 'void-filament', qty: 1 },
      { id: 'void-shard', qty: 1 },
      { id: 'star-metal', qty: 1 },
    ],
    minLevel: 24,
    description: 'A circlet with nothing inside it. Wearers say the nothing is the part that fits.',
    profession: 'smithing',
    tier: 4,
    discovery: 'tier',
  },
  /* ------------------------------------------------------------ alchemy --- */
  {
    id: 'brew-antidote',
    name: 'Brew Cleansing Antidote',
    output: 'antidote',
    qty: 2,
    gold: 25,
    materials: [
      { id: 'ember-glass', qty: 1 },
      { id: 'aether-dust', qty: 1 },
    ],
    minLevel: 2,
    description: 'The glass is ground into the dust and the dust does the work. Two doses, no aftertaste worth naming.',
    profession: 'alchemy',
    tier: 2,
    discovery: 'salvage',
    discoverOn: { kind: 'salvage', minTier: 3 },
  },
  {
    id: 'distill-insight',
    name: 'Distill Insight Tonic',
    output: 'insight-tonic',
    qty: 1,
    gold: 90,
    materials: [
      { id: 'spirit-ember', qty: 1 },
      { id: 'ember-glass', qty: 1 },
      { id: 'aether-dust', qty: 1 },
    ],
    minLevel: 5,
    description: 'Clarity, borrowed. The trick is not drinking it all at once.',
    profession: 'alchemy',
    tier: 3,
    discovery: 'gather',
    discoverOn: { kind: 'gather', itemId: 'aether-dust' },
  },
  /* ------------------------------------------------------------- fishing --- */
  {
    id: 'brew-coolant-tonic',
    name: 'Brew Coolant Tonic',
    output: 'energy-tonic',
    qty: 2,
    gold: 35,
    materials: [
      { id: 'coolant-eel', qty: 1 },
      { id: 'aether-dust', qty: 1 },
    ],
    minLevel: 4,
    description: 'The eel gives the tonic its bite; the dust keeps the bite from spreading.',
    profession: 'alchemy',
    tier: 2,
    discovery: 'fish',
    discoverOn: { kind: 'fish', itemId: 'coolant-eel' },
  },
  {
    id: 'brew-tide-draught',
    name: 'Brew Tidewell Draught',
    output: 'greater-potion',
    qty: 1,
    gold: 55,
    materials: [
      { id: 'tidewell-roe', qty: 1 },
      { id: 'aether-dust', qty: 2 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 10,
    description: 'Roe and dust, strained through hide. It closes a wound the way a tide closes a footprint.',
    profession: 'alchemy',
    tier: 3,
    discovery: 'tier',
  },
  {
    id: 'forge-pearl-charm',
    name: 'Forge Pearl Charm',
    output: 'hunter-tag',
    qty: 1,
    gold: 80,
    materials: [
      { id: 'drowned-pearl', qty: 1 },
      { id: 'iron-ingot', qty: 1 },
      { id: 'beast-hide', qty: 1 },
    ],
    minLevel: 10,
    description: 'A drowned pearl set in an iron tag. The cord is new; the weight is old.',
    profession: 'smithing',
    tier: 3,
    discovery: 'tier',
  },
];

export const RECIPE_BY_ID = new Map(RECIPES.map((recipe) => [recipe.id, recipe]));

export const MATERIAL_IDS = ITEM_TEMPLATES.filter((t) => t.kind === 'material').map((t) => t.id);
