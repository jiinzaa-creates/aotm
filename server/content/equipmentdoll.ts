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

/**
 * The metadata for a piece that hides what is under it: a helm over hair, a hood
 * over a face. The mask file is optional until the piece is verified; the
 * metadata is not. It says which stations the mask removes and how its alpha
 * reads, so the compositor and the gate use one meaning of "covered".
 */
export interface OcclusionMaskMeta {
  /** Under `web/public/art/avatar/`; `equipment/masks/<itemId>.png`. */
  path: string;
  /** The draw stations the mask cuts away. Never empty. */
  covers: PaperdollLayer[];
  /** `alpha-cut`: opaque mask pixels hide the layer under them. */
  mode: 'alpha-cut';
}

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
  /** The mask that says where the piece hides what it covers, or null. */
  occlusionMask: OcclusionMaskMeta | null;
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

/** The stations a piece with no mask metadata would hide. */
const HAIR_STATIONS: PaperdollLayer[] = ['rear-hair', 'front-hair'];
const FACE_STATIONS: PaperdollLayer[] = ['face', 'eyes', 'brows'];

/**
 * The occlusion mask metadata for a piece, or null when it hides nothing.
 *
 * A mask is metadata, not art: the file path is fixed and may be missing, in
 * which case the compositor still hides the whole layer through the boolean
 * flags. When the file lands it refines the cut to the pixels it marks.
 */
function occlusionMaskFor(item: ItemTemplate, hidesHair: boolean, hidesFace: boolean): OcclusionMaskMeta | null {
  if (!hidesHair && !hidesFace) return null;
  const covers = [...(hidesHair ? HAIR_STATIONS : []), ...(hidesFace ? FACE_STATIONS : [])];
  return {
    path: `equipment/masks/${item.id}.png`,
    covers,
    mode: 'alpha-cut',
  };
}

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
    occlusionMask: occlusionMaskFor(item, hidesHair, FACE_COVERING.has(item.id)),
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
 * Boot checks for one occlusion mask: the path stays inside the avatar tree,
 * the stations it cuts are real draw stations, and the mask agrees with the
 * flags the compositor reads — a helm that hides hair must cut hair stations,
 * and a hood that hides the face must cut the face, the eyes and the brows.
 */
export function occlusionMaskErrors(doll: EquipmentDoll): string[] {
  const errors: string[] = [];
  const mask = doll.occlusionMask;
  if (!mask) {
    if (doll.occlusion.hidesHair || doll.occlusion.hidesFace) {
      errors.push(`Equipment ${doll.itemId} hides a layer but has no occlusion mask metadata.`);
    }
    return errors;
  }
  if (!/^equipment\/masks\/[a-z0-9-]+\.png$/.test(mask.path)) {
    errors.push(`Equipment ${doll.itemId} occlusion mask escapes the avatar tree: ${mask.path}`);
  }
  if (mask.path !== `equipment/masks/${doll.itemId}.png`) {
    errors.push(`Equipment ${doll.itemId} occlusion mask is named ${mask.path}.`);
  }
  if (mask.mode !== 'alpha-cut') {
    errors.push(`Equipment ${doll.itemId} occlusion mask has unknown mode ${String(mask.mode)}.`);
  }
  if (mask.covers.length === 0) errors.push(`Equipment ${doll.itemId} occlusion mask covers no station.`);
  for (const layer of mask.covers) {
    if (!(PAPERDOLL_LAYERS as readonly string[]).includes(layer)) {
      errors.push(`Equipment ${doll.itemId} occlusion mask covers unknown station ${String(layer)}.`);
    }
  }
  if (doll.occlusion.hidesHair) {
    for (const layer of HAIR_STATIONS) {
      if (!mask.covers.includes(layer)) errors.push(`Equipment ${doll.itemId} hides hair but its mask leaves ${layer}.`);
    }
  } else if (mask.covers.some((layer) => HAIR_STATIONS.includes(layer))) {
    errors.push(`Equipment ${doll.itemId} keeps the hair but its mask cuts hair.`);
  }
  if (doll.occlusion.hidesFace) {
    for (const layer of FACE_STATIONS) {
      if (!mask.covers.includes(layer)) errors.push(`Equipment ${doll.itemId} hides the face but its mask leaves ${layer}.`);
    }
  }
  return errors;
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
    errors.push(...occlusionMaskErrors(doll));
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
