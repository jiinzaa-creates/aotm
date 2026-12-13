/**
 * Paperdoll metadata for every piece of equipment: where it draws, what it
 * covers, and which rigs it is verified against.
 *
 * Batch 47 stopped trusting a file name to carry the drawing rules. A helm now
 * says in data that it hides hair; a plate says which stations it covers; an
 * item says which rigs its art was drawn for. The compositor reads these fields
 * instead of a component deciding them, so a hood cannot hide a face on one
 * screen and not on another.
 *
 * Nothing here changes an item's stats, slot or art path. The table is derived
 * from the shipped item catalog, so a new item fails the boot check until it has
 * a paperdoll entry.
 *
 * Verified rigs: no fitted file ships yet, so every item is `all-unverified` —
 * one generic drawing, correct on the body it was drawn for and unconfirmed on
 * the other 167. That is the truth the audit asked for, not a promise.
 */
import { ITEM_TEMPLATES, CHIP_SLOTS, type ItemTemplate } from './items.ts';
import { SLOT_ANCHORS, type AnchorId, type WarpSlot } from './bodyanchors.ts';
import { PAPERDOLL_LAYERS, type PaperdollLayer } from '../../shared/paperdoll.ts';

/** Which rigs an item's art was drawn and checked for. */
export type EquipmentRigs =
  /** One generic file, no rig confirmed. The honest state today. */
  | 'all-unverified'
  /** Every rig has a fitted file and it was checked. */
  | 'all-verified'
  /** An explicit list of rig ids the art was checked for. */
  | string[];

export interface EquipmentDoll {
  itemId: string;
  name: string;
  slot: string;
  /** The draw station, from the one paperdoll order. */
  layer: PaperdollLayer;
  /** Art under `web/public/art/avatar/`; present for every worn item. */
  art: string;
  /** Anchor points the compositor moves with the body. */
  anchors: AnchorId[];
  /** The body points a fitted file would be warped through. */
  warpSlot: WarpSlot | null;
  /** A helm covers the hair; a full hood also covers the face. */
  occlusion: { hidesHair: boolean; hidesFace: boolean };
  /** The stations this piece fills. A full suit fills more than its own. */
  coverage: PaperdollLayer[];
  /** A full suit covers the arms and legs as well as the torso. */
  fullSuit: boolean;
  rigs: EquipmentRigs;
  /** Bumped when a drawing rule changes, so a preview can tell two apart. */
  version: number;
}

/** The station a slot draws on. Boots share the leg station; hands are gloves. */
const SLOT_LAYER: Record<string, PaperdollLayer> = {
  head: 'head',
  chest: 'chest',
  legs: 'legs',
  feet: 'legs',
  hands: 'gloves',
  weapon: 'weapon-front',
};

/** The anchor group a slot warps with, or null for a held item. */
const SLOT_WARP: Record<string, WarpSlot> = {
  head: 'head',
  chest: 'chest',
  legs: 'legs',
  feet: 'feet',
  hands: 'hands',
};

/** The stations one piece fills before its item-specific overrides apply. */
const SLOT_COVERAGE: Record<string, PaperdollLayer[]> = {
  head: ['head'],
  chest: ['chest', 'waist', 'shoulders'],
  legs: ['legs'],
  feet: ['legs'],
  hands: ['gloves'],
  weapon: ['weapon-front'],
};

/** A chest piece that is a whole suit, not a single plate of one. */
const FULL_SUITS = new Set([
  'aegis-plate',
  'spirit-weave-robe',
  'void-mantle',
  'eternity-plate',
  'cinder-fox-mantle',
]);

/** Headgear that covers the face as well as the hair. */
const FACE_COVERING = new Set(['aegis-helm', 'spirit-weave-hood']);

/** A halo sits above the hair, so it is the one head piece that hides none. */
const HAIR_CLEAR = new Set(['eternity-halo']);

/** The extra stations a full suit fills: sleeves and a skirt, not just a chest. */
const FULL_SUIT_COVERAGE: PaperdollLayer[] = ['arms', 'neck', 'legs', 'waist', 'shoulders'];

/** True for a slot too small to draw on the body: it shows as a card chip. */
export function isChipSlot(slot: string): boolean {
  return (CHIP_SLOTS as readonly string[]).includes(slot);
}

function dollFor(item: ItemTemplate): EquipmentDoll | null {
  const art = item.appearance?.art;
  if (!art || isChipSlot(item.slot) || item.slot === 'none') return null;
  const layer = SLOT_LAYER[item.slot] ?? 'chest';
  const fullSuit = FULL_SUITS.has(item.id);
  const coverage = fullSuit
    ? [...new Set([...(SLOT_COVERAGE[item.slot] ?? ['chest']), ...FULL_SUIT_COVERAGE])].sort(
        (a, b) => PAPERDOLL_LAYERS.indexOf(a) - PAPERDOLL_LAYERS.indexOf(b),
      )
    : [...(SLOT_COVERAGE[item.slot] ?? ['chest'])];
  const hidesHair = item.slot === 'head' ? !HAIR_CLEAR.has(item.id) : false;
  return {
    itemId: item.id,
    name: item.name,
    slot: item.slot,
    layer,
    art,
    anchors: SLOT_ANCHORS[SLOT_WARP[item.slot] ?? 'chest'],
    warpSlot: SLOT_WARP[item.slot] ?? null,
    occlusion: { hidesHair, hidesFace: FACE_COVERING.has(item.id) },
    coverage,
    fullSuit,
    rigs: 'all-unverified',
    version: 1,
  };
}

/** One entry per worn item: helmets, chests, legs, feet, hands and weapons. */
export const EQUIPMENT_DOLL: EquipmentDoll[] = ITEM_TEMPLATES.map(dollFor).filter(
  (doll): doll is EquipmentDoll => doll !== null,
);

export const EQUIPMENT_DOLL_BY_ID = new Map(EQUIPMENT_DOLL.map((doll) => [doll.itemId, doll]));

/** The metadata for one worn item, or null for a chip, a material or a potion. */
export function equipmentDoll(itemId: string): EquipmentDoll | null {
  return EQUIPMENT_DOLL_BY_ID.get(itemId) ?? null;
}

/** The stations a look fills, from the pushed layers its worn pieces claim. */
export function coveredStations(items: readonly string[]): PaperdollLayer[] {
  const out = new Set<PaperdollLayer>();
  for (const id of items) for (const layer of equipmentDoll(id)?.coverage ?? []) out.add(layer);
  return PAPERDOLL_LAYERS.filter((layer) => out.has(layer));
}

/**
 * Boot checks for the equipment table: every worn item has one entry, the layer
 * is a real station, the anchors are the slot's own group, a head piece states
 * whether it hides hair, and a full suit really covers more than a chest plate.
 */
export function equipmentDollErrors(): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const doll of EQUIPMENT_DOLL) {
    if (seen.has(doll.itemId)) errors.push(`Equipment ${doll.itemId} has two paperdoll entries.`);
    seen.add(doll.itemId);
    if (!isPaperdollStation(doll.layer)) {
      errors.push(`Equipment ${doll.itemId} draws on unknown layer ${String(doll.layer)}.`);
    }
    if (SLOT_LAYER[doll.slot] !== doll.layer) {
      errors.push(`Equipment ${doll.itemId} is a ${doll.slot} but draws on ${doll.layer}.`);
    }
    if (!doll.coverage.includes(doll.layer)) {
      errors.push(`Equipment ${doll.itemId} draws on ${doll.layer} but does not cover it.`);
    }
    for (const layer of doll.coverage) {
      if (!isPaperdollStation(layer)) errors.push(`Equipment ${doll.itemId} covers unknown layer ${String(layer)}.`);
    }
    if (doll.version < 1 || !Number.isInteger(doll.version)) {
      errors.push(`Equipment ${doll.itemId} needs a whole version of 1 or more.`);
    }
    if (doll.slot === 'head' && typeof doll.occlusion.hidesHair !== 'boolean') {
      errors.push(`Equipment ${doll.itemId} is headgear and must state hidesHair.`);
    }
    if (doll.fullSuit) {
      if (!doll.coverage.includes('arms')) errors.push(`Equipment ${doll.itemId} is a full suit with no sleeves.`);
      if (!doll.coverage.includes('legs')) errors.push(`Equipment ${doll.itemId} is a full suit with no skirt.`);
    }
    if (doll.fullSuit && doll.slot !== 'chest') {
      errors.push(`Equipment ${doll.itemId} is a full suit but is worn in ${doll.slot}.`);
    }
    if (doll.occlusion.hidesFace && doll.slot !== 'head') {
      errors.push(`Equipment ${doll.itemId} hides the face but is not headgear.`);
    }
    // A slot that warps must carry that slot's own anchor group.
    const warp = doll.warpSlot;
    if (warp && doll.anchors !== SLOT_ANCHORS[warp]) {
      errors.push(`Equipment ${doll.itemId} carries the wrong anchors for ${warp}.`);
    }
    if (Array.isArray(doll.rigs)) {
      if (doll.rigs.length === 0) errors.push(`Equipment ${doll.itemId} lists no verified rigs.`);
    } else if (doll.rigs !== 'all-unverified' && doll.rigs !== 'all-verified') {
      errors.push(`Equipment ${doll.itemId} has an unknown rig state ${String(doll.rigs)}.`);
    }
  }

  for (const item of ITEM_TEMPLATES) {
    if (item.slot === 'none' || isChipSlot(item.slot)) {
      if (EQUIPMENT_DOLL_BY_ID.has(item.id)) {
        errors.push(`Equipment ${item.id} is a ${item.slot} and must not draw on the body.`);
      }
      continue;
    }
    if (!EQUIPMENT_DOLL_BY_ID.has(item.id)) errors.push(`Equipment ${item.id} has no paperdoll entry.`);
  }
  return errors;
}

function isPaperdollStation(value: string): value is PaperdollLayer {
  return (PAPERDOLL_LAYERS as readonly string[]).includes(value);
}
