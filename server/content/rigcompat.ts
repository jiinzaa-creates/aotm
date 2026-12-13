/**
 * The per-rig compatibility record: one row for each of the 168 bodies.
 *
 * A rig is 14 species × 4 builds × 3 presentations. That is 56 species-build
 * pairs, each with three presentations, and every one of them needs the same
 * answers: which depth components it draws, which stations its body fills, which
 * canonical look it must composite, and which occlusion masks apply. Before
 * Batch 48 the answers lived in whoever read the file last.
 *
 * The record is data. It carries no pixel and no promise: the preflight gate
 * joins it with the files and reports what is drawn, drifted, missing or
 * unverified. A rig with no base is still a valid record — that is the truth the
 * record is there to state.
 *
 * The canonical look is the smallest full outfit: chest, head, legs, hands, feet
 * and a weapon. Every rig must composite it through the one paperdoll service,
 * so a body that cannot wear a full look fails the gate before an artist draws.
 */
import { RIGS, REGION_LAYER, RIG_REGIONS, type RigDef, type RigRegion } from './rigs.ts';
import { BUILDS, PRESENTATIONS } from './bodyanchors.ts';
import { EQUIPMENT_DOLL, equipmentDoll } from './equipmentdoll.ts';
import { PAPERDOLL_LAYERS, type PaperdollLayer } from '../../shared/paperdoll.ts';

/** The station the depth split sits on: layers before it are behind. */
export const DEPTH_SPLIT: PaperdollLayer = 'base';

export interface RigDepth {
  /** Components that draw behind the body: rear accessory, back, rear hair. */
  back: PaperdollLayer[];
  /** Components that draw on or in front of the body, base to aura. */
  front: PaperdollLayer[];
}

/** The one depth split. A rig may override it once its art needs to. */
const BASE_DEPTH: RigDepth = {
  back: PAPERDOLL_LAYERS.slice(0, PAPERDOLL_LAYERS.indexOf(DEPTH_SPLIT)),
  front: PAPERDOLL_LAYERS.slice(PAPERDOLL_LAYERS.indexOf(DEPTH_SPLIT)),
};

/** No rig needs a different split yet; the table exists for the first one. */
export const RIG_DEPTH_OVERRIDES: Record<string, Partial<RigDepth>> = {};

/** Each rig's depth record, built from the one paperdoll order. */
export const RIG_DEPTH: Record<string, RigDepth> = Object.fromEntries(
  RIGS.map((rig) => {
    const override = RIG_DEPTH_OVERRIDES[rig.id];
    return [
      rig.id,
      {
        back: override?.back ? [...override.back] : [...BASE_DEPTH.back],
        front: override?.front ? [...override.front] : [...BASE_DEPTH.front],
      },
    ];
  }),
);

/** The canonical look: one piece per worn slot, so every rig proves compositing. */
export const CANONICAL_LOOK: Record<string, string> = {
  chest: 'frontier-vest',
  head: 'frontier-cap',
  legs: 'frontier-greaves',
  hands: 'frontier-gloves',
  feet: 'frontier-boots',
  weapon: 'scrap-sword',
};

/** The stations the canonical look must fill on every rig. */
export const CANONICAL_REQUIRED: PaperdollLayer[] = ['chest', 'head', 'legs', 'gloves', 'weapon-front'];

export interface RigCompatibilityRecord {
  rigId: string;
  species: string;
  build: string;
  presentation: string;
  /** `<species>-<build>`: one of the 56 species-build pairs. */
  speciesBuild: string;
  /** Behind and in front of the body, in draw order. */
  depth: RigDepth;
  /** The stations this rig's own body fills, from its eighteen regions. */
  bodyLayers: PaperdollLayer[];
  /** The look the canonical composite wears. */
  canonicalLook: Record<string, string>;
  /** The stations that look must fill. */
  canonicalRequired: PaperdollLayer[];
  /** Items with an occlusion mask that can land on this rig. */
  occlusionMasks: string[];
  /** No fitted item is verified for this rig; the honest state today. */
  verifiedItems: string[];
  /**
   * `verified` needs a fitted file for this rig. No record may claim it while
   * `verifiedItems` is empty, which is why the boot check holds every record at
   * `unverified` today. The wider type lets a later batch lift that check.
   */
  status: 'verified' | 'unverified';
  /** Bumped when a record's drawing rules change. */
  version: number;
}

/** The occlusion mask item ids: a helm, a hood, a cap, a crown. */
const OCCLUSION_ITEMS: string[] = EQUIPMENT_DOLL.filter((doll) => doll.occlusionMask !== null).map(
  (doll) => doll.itemId,
);

/** The hand order of the eighteen regions, without duplicate stations. */
const BODY_LAYERS: PaperdollLayer[] = RIG_REGIONS.reduce<PaperdollLayer[]>((out, region) => {
  const layer = REGION_LAYER[region as RigRegion];
  if (!out.includes(layer)) out.push(layer);
  return out;
}, []);

function recordFor(rig: RigDef): RigCompatibilityRecord {
  return {
    rigId: rig.id,
    species: rig.species,
    build: rig.build,
    presentation: rig.presentation,
    speciesBuild: `${rig.species}-${rig.build}`,
    depth: { back: [...RIG_DEPTH[rig.id]!.back], front: [...RIG_DEPTH[rig.id]!.front] },
    bodyLayers: [...BODY_LAYERS],
    canonicalLook: { ...CANONICAL_LOOK },
    canonicalRequired: [...CANONICAL_REQUIRED],
    occlusionMasks: [...OCCLUSION_ITEMS],
    verifiedItems: [],
    status: 'unverified',
    version: 1,
  };
}

/** All 168 records, in registry order. */
export const RIG_COMPATIBILITY: RigCompatibilityRecord[] = RIGS.map(recordFor);

export const RIG_COMPATIBILITY_BY_ID = new Map(RIG_COMPATIBILITY.map((record) => [record.rigId, record]));

/** One record for one rig id, or null when no rig has that id. */
export function compatibilityFor(rigId: string): RigCompatibilityRecord | null {
  return RIG_COMPATIBILITY_BY_ID.get(rigId) ?? null;
}

export interface SpeciesBuildRecord {
  species: string;
  build: string;
  speciesBuild: string;
  /** The three presentations, keyed by presentation id. */
  presentations: Record<string, RigCompatibilityRecord>;
}

/** The 56 species-build pairs, each holding its three presentation records. */
export const SPECIES_BUILD_RECORDS: Record<string, SpeciesBuildRecord> = Object.fromEntries(
  RIG_COMPATIBILITY.reduce<[string, SpeciesBuildRecord][]>((entries, record) => {
    let entry = entries.find(([key]) => key === record.speciesBuild)?.[1];
    if (!entry) {
      entry = {
        species: record.species,
        build: record.build,
        speciesBuild: record.speciesBuild,
        presentations: {},
      };
      entries.push([record.speciesBuild, entry]);
    }
    entry.presentations[record.presentation] = record;
    return entries;
  }, []),
);

/**
 * Boot checks for the records: one per rig, the 56 species-build pairs each hold
 * three presentations, the depth split covers every station exactly once, the
 * canonical look is a real worn item in its own slot, and every mask item exists.
 *
 * A missing base is not checked here: that is the art gate's report.
 */
export function rigCompatibilityErrors(): string[] {
  const errors: string[] = [];
  const expected = 168;
  if (RIG_COMPATIBILITY.length !== expected) {
    errors.push(`There are ${RIG_COMPATIBILITY.length} rig compatibility records, not ${expected}.`);
  }
  const speciesBuildKeys = Object.keys(SPECIES_BUILD_RECORDS);
  const expectedPairs = 56;
  if (speciesBuildKeys.length !== expectedPairs) {
    errors.push(`There are ${speciesBuildKeys.length} species-build records, not ${expectedPairs}.`);
  }

  const seen = new Set<string>();
  for (const record of RIG_COMPATIBILITY) {
    if (seen.has(record.rigId)) errors.push(`Rig ${record.rigId} has two compatibility records.`);
    seen.add(record.rigId);
    if (record.speciesBuild !== `${record.species}-${record.build}`) {
      errors.push(`Rig ${record.rigId} names species-build ${record.speciesBuild}.`);
    }
    if (!RIGS.some((rig) => rig.id === record.rigId)) errors.push(`Record ${record.rigId} names no rig.`);

    const depth = [...record.depth.back, ...record.depth.front];
    if (record.depth.back.length === 0) errors.push(`Rig ${record.rigId} has no back depth component.`);
    if (record.depth.front.length === 0) errors.push(`Rig ${record.rigId} has no front depth component.`);
    if (depth.length !== PAPERDOLL_LAYERS.length || new Set(depth).size !== PAPERDOLL_LAYERS.length) {
      errors.push(`Rig ${record.rigId} depth does not cover the twenty-two stations once.`);
    }
    for (const layer of PAPERDOLL_LAYERS) {
      if (!depth.includes(layer)) errors.push(`Rig ${record.rigId} depth leaves ${layer} out.`);
    }
    if (record.depth.back[record.depth.back.length - 1] !== PAPERDOLL_LAYERS[PAPERDOLL_LAYERS.indexOf(DEPTH_SPLIT) - 1]) {
      errors.push(`Rig ${record.rigId} splits its depth somewhere other than ${DEPTH_SPLIT}.`);
    }
    if (record.depth.front[0] !== DEPTH_SPLIT) {
      errors.push(`Rig ${record.rigId} does not start its front depth with ${DEPTH_SPLIT}.`);
    }

    for (const [slot, itemId] of Object.entries(record.canonicalLook)) {
      const doll = equipmentDoll(itemId);
      if (!doll) {
        errors.push(`Rig ${record.rigId} canonical look names ${itemId}, which is not worn.`);
        continue;
      }
      if (doll.slot !== slot) {
        errors.push(`Rig ${record.rigId} canonical ${slot} is worn in ${doll.slot}.`);
      }
    }
    for (const layer of record.canonicalRequired) {
      if (!(PAPERDOLL_LAYERS as readonly string[]).includes(layer)) {
        errors.push(`Rig ${record.rigId} canonical look requires unknown station ${String(layer)}.`);
      }
    }
    for (const itemId of record.occlusionMasks) {
      const doll = equipmentDoll(itemId);
      if (!doll || !doll.occlusionMask) {
        errors.push(`Rig ${record.rigId} lists an occlusion mask for ${itemId}, which has none.`);
      }
    }
    if (record.status !== 'unverified' || record.verifiedItems.length !== 0) {
      errors.push(`Rig ${record.rigId} claims a verified item, but no fitted file ships.`);
    }
    if (!Number.isInteger(record.version) || record.version < 1) {
      errors.push(`Rig ${record.rigId} needs a whole record version of 1 or more.`);
    }
    for (const layer of record.bodyLayers) {
      if (!(PAPERDOLL_LAYERS as readonly string[]).includes(layer)) {
        errors.push(`Rig ${record.rigId} body layer ${String(layer)} is not a station.`);
      }
    }
  }

  for (const species of new Set(RIGS.map((rig) => rig.species))) {
    for (const build of BUILDS) {
      const key = `${species}-${build}`;
      const entry = SPECIES_BUILD_RECORDS[key];
      if (!entry) {
        errors.push(`Species-build ${key} has no compatibility record.`);
        continue;
      }
      if (Object.keys(entry.presentations).length !== PRESENTATIONS.length) {
        errors.push(`Species-build ${key} has ${Object.keys(entry.presentations).length} presentations, not ${PRESENTATIONS.length}.`);
      }
      for (const presentation of PRESENTATIONS) {
        if (!entry.presentations[presentation]) errors.push(`Species-build ${key} has no ${presentation} record.`);
      }
    }
  }
  if (speciesBuildKeys.length !== 14 * BUILDS.length) {
    errors.push(`There are ${speciesBuildKeys.length} species-build pairs, not 14 x ${BUILDS.length}.`);
  }
  return errors;
}
