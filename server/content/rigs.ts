/**
 * The canonical rig registry: 14 species × 4 builds × 3 presentations = 168.
 *
 * A rig is the one body a piece of art is drawn for. Before Batch 47 the only
 * body was implied by a file name, so nothing could say that a broad feminine
 * Vaelin had no base art, or that a helm was verified for one rig and not the
 * other 167. This file names every rig, gives it one 512 square, and measures
 * the eighteen body regions an artist draws into.
 *
 * The regions are not invented: each one is derived from the body anchor table
 * that Batch 45 already measured, so a region and a warp point agree by
 * construction. A species may override any region once its art is measured;
 * the override table is empty today, because no art has been measured for it.
 *
 * The canvas is fixed at 512 with a centreline at x = 256 and a baseline at
 * y = 512. A base drawn on any other grid cannot be composited with the rest,
 * so the preflight script checks the file, not just this table.
 *
 * This module is pure data: the preflight script and the server both import it.
 */
import { SPECIES } from './species.ts';
import { BUILDS, PRESENTATIONS, anchorBody, type AnchorPoints } from './bodyanchors.ts';
import type { PaperdollLayer } from '../../shared/paperdoll.ts';

/** One art square, shared by every rig, every base, every worn piece. */
export const RIG_CANVAS = 512;
export const RIG_CENTERLINE = 256;
export const RIG_BASELINE = 512;

/** The eighteen regions an artist draws into, in the order a body reads. */
export const RIG_REGIONS = [
  'head',
  'eyes',
  'brows',
  'nose',
  'mouth',
  'ears',
  'hair',
  'horns',
  'neck',
  'shoulders',
  'waist',
  'hips',
  'hands',
  'knees',
  'ankles',
  'feet',
  'weapon',
  'back',
] as const;

export type RigRegion = (typeof RIG_REGIONS)[number];

/** One region on the art square, in pixels, top-left origin, y down. */
export interface RigRegionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type RigRegions = Record<RigRegion, RigRegionBox>;

export interface RigDef {
  /** `<species>-<build>-<presentation>`, the id in every file name. */
  id: string;
  species: string;
  build: string;
  presentation: string;
  canvas: { width: number; height: number };
  /** Vertical seam every symmetric region is measured against. */
  centerline: number;
  /** Ground line: the soles of the feet sit on it. */
  baseline: number;
  regions: RigRegions;
  /** The base PNG this rig draws, under `web/public/art/avatar/`. */
  base: string;
  /** The skin-only mask for that base. */
  skinMask: string;
  /**
   * The drawn proof this base is extracted from. The fidelity gate compares the
   * two files pixel by pixel, so an extraction that moved something is caught.
   */
  proof: string;
  /** The pre-Batch-38 base, kept as the second candidate. */
  legacyBase: string;
}

/** One region may be nudged for a species, once its art has been measured. */
export type SpeciesRigOverrides = Record<string, Partial<Record<RigRegion, Partial<RigRegionBox>>>>;

/**
 * No species override is measured yet. The table exists so Muse can land one
 * without a code change, and so the preview can show which rigs still need it.
 */
export const SPECIES_RIG_OVERRIDES: SpeciesRigOverrides = {};

/** Rounds a normalized point pair to a whole pixel on the art square. */
function px([x, y]: [number, number]): [number, number] {
  return [Math.round(x * RIG_CANVAS), Math.round(y * RIG_CANVAS)];
}

/** A box from two corners, clamped inside the square. */
function box(x1: number, y1: number, x2: number, y2: number): RigRegionBox {
  const left = Math.max(0, Math.min(RIG_CANVAS - 1, Math.round(Math.min(x1, x2))));
  const top = Math.max(0, Math.min(RIG_CANVAS - 1, Math.round(Math.min(y1, y2))));
  const right = Math.max(left + 1, Math.min(RIG_CANVAS, Math.round(Math.max(x1, x2))));
  const bottom = Math.max(top + 1, Math.min(RIG_CANVAS, Math.round(Math.max(y1, y2))));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** A symmetric box centred on the centreline, from one half width. */
function centred(halfWidth: number, y1: number, y2: number): RigRegionBox {
  return box(RIG_CENTERLINE - halfWidth, y1, RIG_CENTERLINE + halfWidth, y2);
}

/**
 * The eighteen regions of one body, derived from its measured anchors.
 *
 * Every vertical station comes from `anchorBody`, so a region moves with the
 * warp it belongs to. Two spans are fractions of the head: the eyes sit at 42%
 * of the crown-to-chin height, the brows just above them, and the mouth at 74%.
 */
function regionsFor(species: string, build: string, presentation: string): RigRegions {
  const body = anchorBody(species, build, presentation);
  const p: AnchorPoints = body.points;
  const [, crownY] = px(p.crown);
  const [, chinY] = px(p.chin);
  const [earLX] = px(p.earL);
  const [earRX] = px(p.earR);
  const [, shoulderY] = px(p.shoulderL);
  const [, waistY] = px(p.waistL);
  const [, hipY] = px(p.hipL);
  const [, wristY] = px(p.wristL);
  const [, fingerY] = px(p.fingerL);
  const [, kneeY] = px(p.kneeL);
  const [, ankleY] = px(p.ankleL);
  const [, toeY] = px(p.toeL);
  const [, earY] = px(p.earL);

  const headHalf = Math.max(10, earRX - RIG_CENTERLINE);
  const headBottom = Math.max(crownY + 24, chinY);
  const headHeight = headBottom - crownY;
  const eyeTop = crownY + Math.round(headHeight * 0.38);
  const eyeBottom = crownY + Math.round(headHeight * 0.48);
  const browTop = crownY + Math.round(headHeight * 0.3);
  const noseTop = crownY + Math.round(headHeight * 0.5);
  const mouthTop = crownY + Math.round(headHeight * 0.68);

  return {
    head: centred(headHalf, crownY, headBottom),
    eyes: centred(Math.round(headHalf * 0.62), eyeTop, eyeBottom),
    brows: centred(Math.round(headHalf * 0.66), browTop, eyeTop),
    nose: centred(Math.round(headHalf * 0.24), noseTop, mouthTop),
    mouth: centred(Math.round(headHalf * 0.34), mouthTop, crownY + Math.round(headHeight * 0.8)),
    // Ears sit on the ear station: the head's own box, split to its two sides.
    ears: box(earLX, earY - 8, earRX, earY + 10),
    hair: centred(Math.round(headHalf * 1.12), Math.max(0, crownY - 12), browTop),
    // Horns grow from the crown: one band above it, the full head width.
    horns: centred(Math.round(headHalf * 1.05), Math.max(0, crownY - 40), crownY + 6),
    neck: centred(Math.round(headHalf * 0.5), headBottom, Math.max(headBottom + 4, shoulderY)),
    shoulders: centred(Math.round((p.shoulderR[0] - p.shoulderL[0]) * RIG_CANVAS * 0.5), shoulderY - 10, shoulderY + 26),
    waist: centred(Math.round((p.waistR[0] - p.waistL[0]) * RIG_CANVAS * 0.5), waistY - 14, waistY + 30),
    hips: centred(Math.round((p.hipR[0] - p.hipL[0]) * RIG_CANVAS * 0.5), hipY - 18, hipY + 26),
    hands: centred(Math.round((p.fingerR[0] - p.fingerL[0]) * RIG_CANVAS * 0.5), wristY - 6, fingerY + 16),
    knees: centred(Math.round((p.kneeR[0] - p.kneeL[0]) * RIG_CANVAS * 0.5), kneeY - 20, kneeY + 22),
    ankles: centred(Math.round((p.ankleR[0] - p.ankleL[0]) * RIG_CANVAS * 0.5), ankleY - 12, ankleY + 12),
    feet: centred(Math.round((p.toeR[0] - p.toeL[0]) * RIG_CANVAS * 0.5), ankleY, Math.min(RIG_CANVAS, toeY + 24)),
    // A held item lives in the right hand's column, from the wrist to the edge.
    weapon: box(RIG_CENTERLINE, wristY - 40, RIG_CANVAS - 16, toeY),
    // The back is the whole torso column behind the body, head to hips.
    back: centred(Math.round(headHalf * 1.6), crownY, hipY),
  };
}

/** Applies a species' measured nudge to one body's regions. */
function withOverrides(species: string, regions: RigRegions): RigRegions {
  const overrides = SPECIES_RIG_OVERRIDES[species];
  if (!overrides) return regions;
  const out = { ...regions };
  for (const [region, patch] of Object.entries(overrides)) {
    const current = out[region as RigRegion];
    if (!current || !patch) continue;
    out[region as RigRegion] = {
      x: patch.x ?? current.x,
      y: patch.y ?? current.y,
      w: patch.w ?? current.w,
      h: patch.h ?? current.h,
    };
  }
  return out;
}

/** Every rig id, species-major, then build, then presentation. */
export function rigIds(): string[] {
  return SPECIES.flatMap((species) =>
    BUILDS.flatMap((build) => PRESENTATIONS.map((presentation) => `${species.id}-${build}-${presentation}`)),
  );
}

export const RIGS: RigDef[] = SPECIES.flatMap((species) =>
  BUILDS.flatMap((build) =>
    PRESENTATIONS.map((presentation) => {
      const id = `${species.id}-${build}-${presentation}`;
      return {
        id,
        species: species.id,
        build,
        presentation,
        canvas: { width: RIG_CANVAS, height: RIG_CANVAS },
        centerline: RIG_CENTERLINE,
        baseline: RIG_BASELINE,
        regions: withOverrides(species.id, regionsFor(species.id, build, presentation)),
        base: `bases/${id}.png`,
        skinMask: `bases/${id}-skinmask.png`,
        proof: `proofs/${id}.png`,
        legacyBase: `bases/${species.id}-${build}.png`,
      };
    }),
  ),
);

export const RIG_BY_ID = new Map(RIGS.map((rig) => [rig.id, rig]));

/** Empty on purpose: the registry is built from the species and body tables. */
export const RIG_COUNT = RIGS.length;

/** The rig one character stands on. Unknown parts fall back to the first body. */
export function rigFor(species: string, build: string, presentation: string): RigDef {
  return RIG_BY_ID.get(`${species}-${build}-${presentation}`) ?? RIG_BY_ID.get(`human-athletic-masculine`)!;
}

/** The paperdoll station a region is drawn on. Regions are body, layers are art. */
export const REGION_LAYER: Record<RigRegion, PaperdollLayer> = {
  head: 'head',
  eyes: 'eyes',
  brows: 'brows',
  nose: 'face',
  mouth: 'face',
  ears: 'face',
  hair: 'front-hair',
  horns: 'head',
  neck: 'neck',
  shoulders: 'shoulders',
  waist: 'waist',
  hips: 'waist',
  hands: 'gloves',
  knees: 'legs',
  ankles: 'legs',
  feet: 'legs',
  weapon: 'weapon-front',
  back: 'back',
};

/** True when a box is a whole, in-bounds rectangle with no rounding drift. */
function boxIsSane(region: RigRegionBox): boolean {
  return (
    Number.isInteger(region.x) &&
    Number.isInteger(region.y) &&
    Number.isInteger(region.w) &&
    Number.isInteger(region.h) &&
    region.w > 0 &&
    region.h > 0 &&
    region.x >= 0 &&
    region.y >= 0 &&
    region.x + region.w <= RIG_CANVAS &&
    region.y + region.h <= RIG_CANVAS
  );
}

/**
 * Boot checks for the registry. Every failure here is a broken body, so the
 * server refuses to start: a rig that is missing, doubled, off the canvas or
 * measured against a region it does not have cannot be drawn safely.
 *
 * A missing base file is NOT an error. Art ships separately from data, and the
 * preflight script reports the missing files and refuses the production gate —
 * the registry stays valid while the art is still being drawn.
 */
export function rigErrors(): string[] {
  const errors: string[] = [];
  const ids = rigIds();
  if (ids.length !== SPECIES.length * BUILDS.length * PRESENTATIONS.length) {
    errors.push(`The rig list has ${ids.length} ids, not ${SPECIES.length * BUILDS.length * PRESENTATIONS.length}.`);
  }
  if (RIGS.length !== ids.length) errors.push(`The rig table has ${RIGS.length} rigs, not ${ids.length}.`);
  if (RIG_COUNT !== 168) errors.push(`The rig registry has ${RIG_COUNT} rigs, not 168.`);

  const speciesIds = new Set(SPECIES.map((species) => species.id));
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) errors.push(`Rig ${id} is defined twice.`);
    seen.add(id);
    if (!RIG_BY_ID.has(id)) errors.push(`Rig ${id} is listed but has no definition.`);
  }

  for (const rig of RIGS) {
    if (rig.id !== `${rig.species}-${rig.build}-${rig.presentation}`) {
      errors.push(`Rig ${rig.id} does not match its species, build and presentation.`);
    }
    if (!speciesIds.has(rig.species)) errors.push(`Rig ${rig.id} names unknown species ${rig.species}.`);
    if (!(BUILDS as readonly string[]).includes(rig.build)) errors.push(`Rig ${rig.id} names unknown build ${rig.build}.`);
    if (!(PRESENTATIONS as readonly string[]).includes(rig.presentation)) {
      errors.push(`Rig ${rig.id} names unknown presentation ${rig.presentation}.`);
    }
    if (rig.canvas.width !== RIG_CANVAS || rig.canvas.height !== RIG_CANVAS) {
      errors.push(`Rig ${rig.id} must draw on a ${RIG_CANVAS} square, not ${rig.canvas.width}x${rig.canvas.height}.`);
    }
    if (rig.centerline !== RIG_CENTERLINE) errors.push(`Rig ${rig.id} must centre on ${RIG_CENTERLINE}.`);
    if (rig.baseline !== RIG_BASELINE) errors.push(`Rig ${rig.id} must stand on ${RIG_BASELINE}.`);
    if (rig.base !== `bases/${rig.id}.png`) errors.push(`Rig ${rig.id} base path is ${rig.base}.`);
    if (rig.skinMask !== `bases/${rig.id}-skinmask.png`) errors.push(`Rig ${rig.id} skin mask path is ${rig.skinMask}.`);
    if (rig.proof !== `proofs/${rig.id}.png`) errors.push(`Rig ${rig.id} proof path is ${rig.proof}.`);

    const keys = Object.keys(rig.regions);
    if (keys.length !== RIG_REGIONS.length) {
      errors.push(`Rig ${rig.id} has ${keys.length} regions, not ${RIG_REGIONS.length}.`);
    }
    for (const region of RIG_REGIONS) {
      const box = rig.regions[region];
      if (!box) {
        errors.push(`Rig ${rig.id} is missing its ${region} region.`);
        continue;
      }
      if (!boxIsSane(box)) {
        errors.push(`Rig ${rig.id} ${region} is not a whole box inside the square: ${JSON.stringify(box)}.`);
      }
    }

    const head = rig.regions.head;
    const neck = rig.regions.neck;
    const waist = rig.regions.waist;
    const knees = rig.regions.knees;
    const ankles = rig.regions.ankles;
    const eyes = rig.regions.eyes;
    if (head && neck && head.y + head.h > neck.y + neck.h) {
      errors.push(`Rig ${rig.id} puts the head below the neck.`);
    }
    if (neck && waist && neck.y >= waist.y + waist.h) errors.push(`Rig ${rig.id} puts the neck below the waist.`);
    if (waist && knees && waist.y >= knees.y + knees.h) errors.push(`Rig ${rig.id} puts the waist below the knees.`);
    if (knees && ankles && knees.y >= ankles.y + ankles.h) {
      errors.push(`Rig ${rig.id} puts the knees below the ankles.`);
    }
    if (head && eyes && (eyes.y < head.y || eyes.y + eyes.h > head.y + head.h)) {
      errors.push(`Rig ${rig.id} draws the eyes outside the head.`);
    }
  }

  for (const [species, byRegion] of Object.entries(SPECIES_RIG_OVERRIDES)) {
    if (!speciesIds.has(species)) errors.push(`A rig override names unknown species ${species}.`);
    for (const [region, patch] of Object.entries(byRegion)) {
      if (!(RIG_REGIONS as readonly string[]).includes(region)) {
        errors.push(`Species ${species} overrides unknown rig region ${region}.`);
        continue;
      }
      if (!patch) continue;
      for (const key of Object.keys(patch)) {
        if (!['x', 'y', 'w', 'h'].includes(key)) {
          errors.push(`Species ${species} override for ${region} sets an unknown field ${key}.`);
        }
      }
    }
  }
  return errors;
}
