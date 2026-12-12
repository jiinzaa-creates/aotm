/**
 * Where a body sits on the 512 art square, for every build and presentation.
 *
 * Equipment and hair are drawn once, on one body: the athletic masculine base.
 * On every other body the same drawing lands in the wrong place — a broad chest
 * pulls the shoulder seams in, a feminine waist leaves the belt hanging. Rather
 * than ship a file per body per item, the card warps the drawn file from the
 * body it was drawn on to the body it is worn by.
 *
 * This file is the single source for that table. It holds normalized points (0
 * to 1 on the art square, y down), so one table serves a 38px row and a 148px
 * sheet. Six groups of points name the body: head, shoulders, waist, hips,
 * knees, ankles and toes, wrists and fingertips. A slot uses only the groups it
 * covers, and a weapon is never moved: it is scaled about the centre, because a
 * sword is held, not worn.
 *
 * A species may override any point, because a Vaelin is taller than a human at
 * the same build. The override map is empty today; Muse tunes it against the art
 * with no server or client change.
 *
 * This module is deliberately pure: content and game code both import it, and it
 * imports nothing, so it can never close an import cycle.
 */

/** The anchor points, in a fixed order, so the table stays readable. */
export const ANCHOR_IDS = [
  'crown',
  'earL',
  'earR',
  'chin',
  'shoulderL',
  'shoulderR',
  'waistL',
  'waistR',
  'hipL',
  'hipR',
  'kneeL',
  'kneeR',
  'ankleL',
  'ankleR',
  'toeL',
  'toeR',
  'wristL',
  'wristR',
  'fingerL',
  'fingerR',
] as const;

export type AnchorId = (typeof ANCHOR_IDS)[number];

/** A point on the art square: 0 is the left or top edge, 1 the right or bottom. */
export type AnchorPoint = [number, number];

export type AnchorPoints = Record<AnchorId, AnchorPoint>;

export interface AnchorBody {
  /** `<build>-<presentation>`, the id the client keys a body by. */
  id: string;
  build: string;
  presentation: string;
  points: AnchorPoints;
  /** Weapon only: how much bigger the body draws a held item. */
  scale: number;
}

export const BUILDS = ['slim', 'athletic', 'broad', 'stocky'] as const;
export const PRESENTATIONS = ['masculine', 'feminine', 'androgynous'] as const;

/** Every item file is drawn on this body; a warp starts from its anchors. */
export const SOURCE_BUILD = 'athletic';
export const SOURCE_PRESENTATION = 'masculine';
export const SOURCE_BODY_ID = `${SOURCE_BUILD}-${SOURCE_PRESENTATION}`;

/** The slot groups the client warps: a slot moves only the points it covers. */
export type WarpSlot = 'chest' | 'head' | 'legs' | 'feet' | 'hands' | 'weapon';

export const SLOT_ANCHORS: Record<WarpSlot, AnchorId[]> = {
  chest: ['shoulderL', 'shoulderR', 'waistL', 'waistR', 'hipL', 'hipR'],
  head: ['crown', 'earL', 'earR', 'chin'],
  legs: ['hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'],
  feet: ['ankleL', 'ankleR', 'toeL', 'toeR'],
  hands: ['wristL', 'wristR', 'fingerL', 'fingerR'],
  // Empty on purpose: a held item is scaled, never stretched point by point.
  weapon: [],
};

/** A build's widths and where its joints sit, before the presentation applies. */
interface BodyFrame {
  headWidth: number;
  shoulderWidth: number;
  waistWidth: number;
  hipWidth: number;
  kneeWidth: number;
  ankleWidth: number;
  toeWidth: number;
  wristWidth: number;
  fingerWidth: number;
  scale: number;
}

const FRAMES: Record<string, BodyFrame> = {
  slim: {
    headWidth: 0.1,
    shoulderWidth: 0.3,
    waistWidth: 0.2,
    hipWidth: 0.24,
    kneeWidth: 0.18,
    ankleWidth: 0.13,
    toeWidth: 0.16,
    wristWidth: 0.44,
    fingerWidth: 0.46,
    scale: 0.96,
  },
  athletic: {
    headWidth: 0.11,
    shoulderWidth: 0.4,
    waistWidth: 0.26,
    hipWidth: 0.31,
    kneeWidth: 0.22,
    ankleWidth: 0.15,
    toeWidth: 0.18,
    wristWidth: 0.48,
    fingerWidth: 0.5,
    scale: 1,
  },
  broad: {
    headWidth: 0.115,
    shoulderWidth: 0.52,
    waistWidth: 0.3,
    hipWidth: 0.36,
    kneeWidth: 0.25,
    ankleWidth: 0.17,
    toeWidth: 0.2,
    wristWidth: 0.52,
    fingerWidth: 0.54,
    scale: 1.05,
  },
  stocky: {
    headWidth: 0.12,
    shoulderWidth: 0.46,
    waistWidth: 0.4,
    hipWidth: 0.44,
    kneeWidth: 0.28,
    ankleWidth: 0.19,
    toeWidth: 0.22,
    wristWidth: 0.52,
    fingerWidth: 0.55,
    scale: 1.07,
  },
};

/**
 * The presentation changes three widths and the head: shoulders narrower, waist
 * narrower, hips wider, head slightly smaller. Vertical positions do not move, so
 * a helmet stays on the crown and a belt stays on the waist.
 */
const PRESENTATION_FACTORS: Record<string, { shoulder: number; waist: number; hip: number; head: number; scale: number }> = {
  masculine: { shoulder: 1, waist: 1, hip: 1, head: 1, scale: 1 },
  feminine: { shoulder: 0.92, waist: 0.82, hip: 1.08, head: 0.98, scale: 0.97 },
  androgynous: { shoulder: 0.96, waist: 0.91, hip: 1.04, head: 0.99, scale: 0.985 },
};

/** Vertical stations, the same for every body: only the widths change. */
const STATIONS = {
  crown: 0.105,
  ears: 0.175,
  chin: 0.245,
  shoulders: 0.315,
  waist: 0.465,
  hips: 0.555,
  wrists: 0.615,
  fingers: 0.695,
  knees: 0.715,
  ankles: 0.865,
  toes: 0.925,
};

function pointsFor(build: string, presentation: string): AnchorPoints {
  const frame = FRAMES[build]!;
  const factor = PRESENTATION_FACTORS[presentation]!;
  const half = (width: number): [number, number] => [0.5 - width / 2, 0.5 + width / 2];
  const [shoulderL, shoulderR] = half(frame.shoulderWidth * factor.shoulder);
  const [waistL, waistR] = half(frame.waistWidth * factor.waist);
  const [hipL, hipR] = half(frame.hipWidth * factor.hip);
  const [kneeL, kneeR] = half(frame.kneeWidth * factor.hip);
  const [ankleL, ankleR] = half(frame.ankleWidth * factor.hip);
  const [toeL, toeR] = half(frame.toeWidth * factor.hip);
  const [wristL, wristR] = half(frame.wristWidth * factor.shoulder);
  const [fingerL, fingerR] = half(frame.fingerWidth * factor.shoulder);
  const [earL, earR] = half(frame.headWidth * factor.head);
  return {
    crown: [0.5, STATIONS.crown],
    earL: [earL, STATIONS.ears],
    earR: [earR, STATIONS.ears],
    chin: [0.5, STATIONS.chin],
    shoulderL: [shoulderL, STATIONS.shoulders],
    shoulderR: [shoulderR, STATIONS.shoulders],
    waistL: [waistL, STATIONS.waist],
    waistR: [waistR, STATIONS.waist],
    hipL: [hipL, STATIONS.hips],
    hipR: [hipR, STATIONS.hips],
    wristL: [wristL, STATIONS.wrists],
    wristR: [wristR, STATIONS.wrists],
    fingerL: [fingerL, STATIONS.fingers],
    fingerR: [fingerR, STATIONS.fingers],
    kneeL: [kneeL, STATIONS.knees],
    kneeR: [kneeR, STATIONS.knees],
    ankleL: [ankleL, STATIONS.ankles],
    ankleR: [ankleR, STATIONS.ankles],
    toeL: [toeL, STATIONS.toes],
    toeR: [toeR, STATIONS.toes],
  };
}

/** All twelve bodies: four builds, three presentations. */
export const BODY_ANCHORS: AnchorBody[] = BUILDS.flatMap((build) =>
  PRESENTATIONS.map((presentation) => ({
    id: `${build}-${presentation}`,
    build,
    presentation,
    points: pointsFor(build, presentation),
    scale: Math.round(FRAMES[build]!.scale * PRESENTATION_FACTORS[presentation]!.scale * 1000) / 1000,
  })),
);

const BY_ID = new Map(BODY_ANCHORS.map((body) => [body.id, body]));

/** The body every drawn file starts from. */
export const SOURCE_ANCHORS: AnchorBody = BY_ID.get(SOURCE_BODY_ID)!;

/**
 * An optional per-species nudge: a point moves, everything else stays. Empty
 * today, so every species shares one table until Muse measures the art.
 */
export const SPECIES_ANCHOR_OVERRIDES: Record<string, Partial<Record<string, Partial<AnchorPoints>>>> = {};

function clone(points: AnchorPoints): AnchorPoints {
  return { ...points };
}

/** One body's anchors, with its species override applied. Never undefined. */
export function anchorBody(species: string | null | undefined, build: string, presentation: string): AnchorBody {
  const base = BY_ID.get(`${build}-${presentation}`) ?? SOURCE_ANCHORS;
  const override = species ? SPECIES_ANCHOR_OVERRIDES[species]?.[base.presentation] : undefined;
  if (!override) return base;
  return { ...base, points: { ...base.points, ...override } };
}

/**
 * The bodies one avatar can need: its own, and the three a fitted file can be
 * drawn on. A candidate is named `-<build>-<presentation>`, `-<presentation>`
 * (drawn on the athletic body) or `-<build>` (drawn on the masculine body).
 */
export function warpBodiesFor(
  species: string | null | undefined,
  build: string,
  presentation: string,
): Record<string, AnchorBody> {
  const ids = [
    `${build}-${presentation}`,
    `${SOURCE_BUILD}-${presentation}`,
    `${build}-${SOURCE_PRESENTATION}`,
    SOURCE_BODY_ID,
  ];
  const out: Record<string, AnchorBody> = {};
  for (const id of ids) {
    const body = anchorBody(species, ...(id.split('-') as [string, string]));
    out[body.id] = body;
  }
  return out;
}

/** The whole table, for the bootstrap catalog the Mirror previews against. */
export function anchorCatalog(): Record<string, AnchorBody> {
  const out: Record<string, AnchorBody> = {};
  for (const body of BODY_ANCHORS) out[body.id] = body;
  return out;
}

const BUILD_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Boot checks for the table: every body present, every point inside the square,
 * one point record per body, and a weapon scale that never leaves the art.
 */
export function bodyAnchorErrors(): string[] {
  const errors: string[] = [];
  for (const build of BUILDS) {
    if (!BUILD_SLUG.test(build)) errors.push(`Build ${build} cannot be used in a body id.`);
    for (const presentation of PRESENTATIONS) {
      const id = `${build}-${presentation}`;
      const body = BY_ID.get(id);
      if (!body) {
        errors.push(`Body ${id} has no anchor points.`);
        continue;
      }
      const keys = Object.keys(body.points);
      if (keys.length !== ANCHOR_IDS.length) {
        errors.push(`Body ${id} has ${keys.length} anchor points, not ${ANCHOR_IDS.length}.`);
      }
      for (const anchor of ANCHOR_IDS) {
        const point = body.points[anchor];
        if (!point || point.length !== 2) {
          errors.push(`Body ${id} is missing ${anchor}.`);
          continue;
        }
        const [x, y] = point;
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
          errors.push(`Body ${id} ${anchor} is outside the art square: ${x},${y}.`);
        }
      }
      if (!(body.scale > 0.5 && body.scale < 1.6)) {
        errors.push(`Body ${id} weapon scale must be between 0.5 and 1.6, not ${body.scale}.`);
      }
      // A waist wider than the shoulders is a drawing error, not a build.
      const shoulder = body.points.shoulderR[0] - body.points.shoulderL[0];
      const waist = body.points.waistR[0] - body.points.waistL[0];
      if (waist >= shoulder) errors.push(`Body ${id} waist (${waist}) must be narrower than its shoulders (${shoulder}).`);
    }
  }
  for (const [species, byPresentation] of Object.entries(SPECIES_ANCHOR_OVERRIDES)) {
    for (const presentation of Object.keys(byPresentation)) {
      if (!(PRESENTATIONS as readonly string[]).includes(presentation)) {
        errors.push(`Species ${species} overrides an unknown presentation ${presentation}.`);
      }
    }
  }
  const clone1 = clone(SOURCE_ANCHORS.points);
  if (JSON.stringify(clone1) !== JSON.stringify(SOURCE_ANCHORS.points)) {
    errors.push('The source anchor copy does not match the table.');
  }
  return errors;
}
