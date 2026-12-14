/**
 * The facial anchor: where the generic eyes, smile, ears and hair sit on a rig.
 *
 * Muse drew the face once, against the human head. A celestial head hangs lower,
 * a demonborn skull is wider, a stocky human's chin sits further down: drawn on
 * any of them, the one face file lands on a forehead, a nose or the collar. This
 * table is the measured answer for each rig.
 *
 * Every number is in pixels on the 512 art square, read from the drawn base by
 * `facemeasure.ts`: the forehead is the top of the skin column, the chin is the
 * collar, the head width is the widest opaque run between the two, and the eye
 * and mouth rows are fixed fractions of that height. The comment on each entry
 * keeps the two rows the anchor came from, so a number can be checked against
 * the drawing.
 *
 * A rig with no entry answers with the canonical anchor and says `canonical`.
 * That is honest: the face is placed where the human head puts it, and the
 * preview reports the rig as unmeasured instead of pretending otherwise.
 *
 * The human rigs have no entry on purpose. The canonical anchor IS the human
 * head, measured once: cx 256, eyes y 36, mouth y 54, head width 49. A second
 * entry would only let the two drift apart.
 */
import { CANONICAL_FACE, type FaceAnchor } from './facemeasure.ts';

export { CANONICAL_FACE, canonicalFaceAnchor, isCanonical, type FaceAnchor } from './facemeasure.ts';

/** Where an anchor came from. */
export type FaceAnchorSource = 'measured' | 'canonical';

/** One resolved anchor, with the rig it belongs to and its source. */
export interface ResolvedFaceAnchor extends FaceAnchor {
  /** `<species>-<build>-<presentation>`, the rig the anchor was resolved for. */
  rigId: string;
  source: FaceAnchorSource;
}

/**
 * Measured anchors, keyed by rig id. The comment after each entry is the
 * measurement: the forehead row and the collar row.
 */
export const MEASURED_FACE_ANCHORS: Record<string, FaceAnchor> = {
  'vaelin-athletic-masculine': { cx: 254, eyeY: 35, mouthY: 53, headW: 52, hairW: 58, hairY: 0 }, // top 1 chin 65
  'vaelin-athletic-feminine': { cx: 252, eyeY: 36, mouthY: 54, headW: 56, hairW: 63, hairY: 0 }, // top 1 chin 67
  'vaelin-athletic-androgynous': { cx: 254, eyeY: 35, mouthY: 52, headW: 53, hairW: 59, hairY: 0 }, // top 1 chin 64
  'veyra-athletic-masculine': { cx: 256, eyeY: 60, mouthY: 76, headW: 49, hairW: 55, hairY: 26 }, // top 27 chin 88
  'veyra-athletic-feminine': { cx: 244, eyeY: 40, mouthY: 58, headW: 64, hairW: 72, hairY: 4 }, // top 5 chin 71
  'veyra-athletic-androgynous': { cx: 258, eyeY: 54, mouthY: 72, headW: 52, hairW: 58, hairY: 19 }, // top 20 chin 84
  'demonborn-slim-masculine': { cx: 254, eyeY: 43, mouthY: 61, headW: 57, hairW: 64, hairY: 6 }, // top 7 chin 74
  'demonborn-slim-androgynous': { cx: 250, eyeY: 46, mouthY: 66, headW: 63, hairW: 71, hairY: 5 }, // top 6 chin 80
  'demonborn-athletic-masculine': { cx: 236, eyeY: 44, mouthY: 62, headW: 63, hairW: 71, hairY: 8 }, // top 9 chin 75
  'demonborn-athletic-feminine': { cx: 256, eyeY: 38, mouthY: 57, headW: 73, hairW: 82, hairY: 0 }, // top 1 chin 70
  'demonborn-athletic-androgynous': { cx: 256, eyeY: 48, mouthY: 66, headW: 60, hairW: 67, hairY: 9 }, // top 10 chin 80
  'demonborn-broad-feminine': { cx: 246, eyeY: 41, mouthY: 59, headW: 56, hairW: 63, hairY: 6 }, // top 7 chin 71
  'demonborn-broad-androgynous': { cx: 254, eyeY: 41, mouthY: 59, headW: 66, hairW: 74, hairY: 2 }, // top 3 chin 73
  'demonborn-stocky-feminine': { cx: 252, eyeY: 48, mouthY: 66, headW: 70, hairW: 79, hairY: 10 }, // top 11 chin 79
  'demonborn-stocky-androgynous': { cx: 244, eyeY: 45, mouthY: 63, headW: 68, hairW: 76, hairY: 6 }, // top 7 chin 77
  'seraphim-slim-masculine': { cx: 254, eyeY: 68, mouthY: 83, headW: 45, hairW: 51, hairY: 36 }, // top 37 chin 94
  'seraphim-slim-feminine': { cx: 254, eyeY: 52, mouthY: 71, headW: 59, hairW: 66, hairY: 14 }, // top 15 chin 84
  'seraphim-slim-androgynous': { cx: 254, eyeY: 36, mouthY: 54, headW: 55, hairW: 62, hairY: 0 }, // top 1 chin 67
  'seraphim-athletic-masculine': { cx: 254, eyeY: 35, mouthY: 53, headW: 50, hairW: 56, hairY: 0 }, // top 1 chin 65
  'seraphim-athletic-feminine': { cx: 254, eyeY: 50, mouthY: 67, headW: 55, hairW: 62, hairY: 14 }, // top 15 chin 80
  'seraphim-athletic-androgynous': { cx: 254, eyeY: 39, mouthY: 58, headW: 60, hairW: 67, hairY: 0 }, // top 1 chin 72
  'seraphim-broad-masculine': { cx: 252, eyeY: 76, mouthY: 91, headW: 45, hairW: 51, hairY: 46 }, // top 47 chin 101
  'seraphim-broad-feminine': { cx: 254, eyeY: 40, mouthY: 57, headW: 56, hairW: 63, hairY: 4 }, // top 5 chin 70
  'seraphim-broad-androgynous': { cx: 256, eyeY: 92, mouthY: 106, headW: 42, hairW: 47, hairY: 63 }, // top 64 chin 116
  'seraphim-stocky-masculine': { cx: 254, eyeY: 50, mouthY: 67, headW: 50, hairW: 56, hairY: 16 }, // top 17 chin 79
  'seraphim-stocky-androgynous': { cx: 252, eyeY: 39, mouthY: 57, headW: 60, hairW: 67, hairY: 0 }, // top 1 chin 71
  'nightblood-slim-masculine': { cx: 254, eyeY: 37, mouthY: 55, headW: 56, hairW: 63, hairY: 0 }, // top 1 chin 68
  'nightblood-slim-feminine': { cx: 256, eyeY: 39, mouthY: 57, headW: 57, hairW: 64, hairY: 0 }, // top 1 chin 71
  'nightblood-slim-androgynous': { cx: 254, eyeY: 38, mouthY: 56, headW: 57, hairW: 64, hairY: 0 }, // top 1 chin 69
  'nightblood-athletic-masculine': { cx: 258, eyeY: 36, mouthY: 54, headW: 55, hairW: 62, hairY: 1 }, // top 2 chin 66
  'nightblood-athletic-feminine': { cx: 256, eyeY: 37, mouthY: 55, headW: 54, hairW: 61, hairY: 0 }, // top 1 chin 68
  'nightblood-athletic-androgynous': { cx: 244, eyeY: 39, mouthY: 58, headW: 58, hairW: 65, hairY: 1 }, // top 2 chin 71
  'nightblood-broad-masculine': { cx: 254, eyeY: 54, mouthY: 70, headW: 48, hairW: 54, hairY: 20 }, // top 21 chin 82
  'nightblood-broad-feminine': { cx: 252, eyeY: 35, mouthY: 53, headW: 50, hairW: 56, hairY: 0 }, // top 1 chin 65
  'nightblood-broad-androgynous': { cx: 252, eyeY: 35, mouthY: 52, headW: 51, hairW: 57, hairY: 0 }, // top 1 chin 64
  'nightblood-stocky-masculine': { cx: 252, eyeY: 35, mouthY: 52, headW: 53, hairW: 59, hairY: 0 }, // top 1 chin 64
  'nightblood-stocky-feminine': { cx: 254, eyeY: 70, mouthY: 87, headW: 59, hairW: 66, hairY: 34 }, // top 35 chin 100
  'nightblood-stocky-androgynous': { cx: 256, eyeY: 73, mouthY: 91, headW: 60, hairW: 67, hairY: 35 }, // top 36 chin 104
  'moonhowl-broad-masculine': { cx: 256, eyeY: 57, mouthY: 74, headW: 69, hairW: 77, hairY: 22 }, // top 23 chin 86
  'deepstone-stocky-masculine': { cx: 252, eyeY: 45, mouthY: 66, headW: 97, hairW: 109, hairY: 0 }, // top 1 chin 82
  'deepstone-stocky-feminine': { cx: 256, eyeY: 40, mouthY: 59, headW: 52, hairW: 58, hairY: 0 }, // top 1 chin 73
  'deepstone-stocky-androgynous': { cx: 254, eyeY: 42, mouthY: 62, headW: 68, hairW: 76, hairY: 1 }, // top 2 chin 76
  'beastkin-athletic-masculine': { cx: 248, eyeY: 51, mouthY: 68, headW: 61, hairW: 68, hairY: 16 }, // top 17 chin 80
  'beastkin-athletic-androgynous': { cx: 244, eyeY: 51, mouthY: 70, headW: 71, hairW: 80, hairY: 13 }, // top 14 chin 83
  'synthetic-athletic-masculine': { cx: 252, eyeY: 35, mouthY: 52, headW: 51, hairW: 57, hairY: 0 }, // top 1 chin 64
  'synthetic-athletic-feminine': { cx: 254, eyeY: 35, mouthY: 52, headW: 52, hairW: 58, hairY: 0 }, // top 1 chin 64
  'revenant-athletic-masculine': { cx: 258, eyeY: 36, mouthY: 53, headW: 52, hairW: 58, hairY: 0 }, // top 1 chin 66
  'revenant-athletic-feminine': { cx: 262, eyeY: 36, mouthY: 53, headW: 55, hairW: 62, hairY: 0 }, // top 1 chin 66
  'revenant-athletic-androgynous': { cx: 254, eyeY: 36, mouthY: 54, headW: 60, hairW: 67, hairY: 0 }, // top 1 chin 67
  'celestial-slim-masculine': { cx: 252, eyeY: 51, mouthY: 69, headW: 72, hairW: 81, hairY: 14 }, // top 15 chin 82
  'celestial-athletic-masculine': { cx: 244, eyeY: 62, mouthY: 78, headW: 52, hairW: 58, hairY: 28 }, // top 29 chin 90
  'celestial-broad-feminine': { cx: 254, eyeY: 54, mouthY: 73, headW: 85, hairW: 95, hairY: 16 }, // top 17 chin 86
  'celestial-broad-androgynous': { cx: 236, eyeY: 66, mouthY: 82, headW: 76, hairW: 85, hairY: 32 }, // top 33 chin 94
  'celestial-slim-feminine': { cx: 262, eyeY: 59, mouthY: 77, headW: 48, hairW: 54, hairY: 21 },
  'celestial-slim-androgynous': { cx: 235, eyeY: 77, mouthY: 94, headW: 49, hairW: 55, hairY: 42 },
  'celestial-athletic-feminine': { cx: 248, eyeY: 73, mouthY: 89, headW: 50, hairW: 56, hairY: 39 },
  'celestial-athletic-androgynous': { cx: 255, eyeY: 75, mouthY: 91, headW: 50, hairW: 56, hairY: 41 },
  'celestial-broad-masculine': { cx: 255, eyeY: 66, mouthY: 82, headW: 50, hairW: 56, hairY: 32 },
  'celestial-stocky-masculine': { cx: 242, eyeY: 69, mouthY: 87, headW: 59, hairW: 66, hairY: 32 },
  'celestial-stocky-feminine': { cx: 257, eyeY: 85, mouthY: 107, headW: 73, hairW: 82, hairY: 39 },
  'celestial-stocky-androgynous': { cx: 265, eyeY: 82, mouthY: 103, headW: 67, hairW: 75, hairY: 40 },
  'vaelin-slim-masculine': { cx: 246, eyeY: 37, mouthY: 55, headW: 63, hairW: 71, hairY: 0 }, // top 1 chin 68
  'vaelin-slim-feminine': { cx: 256, eyeY: 38, mouthY: 57, headW: 57, hairW: 64, hairY: 0 }, // top 1 chin 70
  'vaelin-slim-androgynous': { cx: 266, eyeY: 36, mouthY: 53, headW: 53, hairW: 59, hairY: 0 }, // top 1 chin 66
  'vaelin-broad-masculine': { cx: 254, eyeY: 35, mouthY: 53, headW: 55, hairW: 62, hairY: 0 }, // top 1 chin 65
  'vaelin-broad-feminine': { cx: 256, eyeY: 38, mouthY: 57, headW: 57, hairW: 64, hairY: 0 }, // top 1 chin 70
  'vaelin-broad-androgynous': { cx: 246, eyeY: 36, mouthY: 53, headW: 55, hairW: 62, hairY: 2 }, // top 3 chin 65
  'vaelin-stocky-masculine': { cx: 250, eyeY: 38, mouthY: 56, headW: 56, hairW: 63, hairY: 0 }, // top 1 chin 69
  'vaelin-stocky-feminine': { cx: 256, eyeY: 39, mouthY: 58, headW: 60, hairW: 67, hairY: 0 }, // top 1 chin 72
  'vaelin-stocky-androgynous': { cx: 254, eyeY: 44, mouthY: 65, headW: 67, hairW: 75, hairY: 0 }, // top 1 chin 81
  'moonhowl-slim-masculine': { cx: 252, eyeY: 60, mouthY: 78, headW: 77, hairW: 86, hairY: 25 }, // top 26 chin 90
  'moonhowl-athletic-feminine': { cx: 248, eyeY: 51, mouthY: 68, headW: 83, hairW: 93, hairY: 15 }, // top 16 chin 81
  'moonhowl-athletic-androgynous': { cx: 250, eyeY: 53, mouthY: 71, headW: 85, hairW: 95, hairY: 16 }, // top 17 chin 84
  'deepstone-slim-masculine': { cx: 256, eyeY: 37, mouthY: 55, headW: 53, hairW: 59, hairY: 0 }, // top 1 chin 68
  'deepstone-broad-androgynous': { cx: 252, eyeY: 46, mouthY: 68, headW: 71, hairW: 80, hairY: 0 }, // top 1 chin 84
  'beastkin-slim-feminine': { cx: 254, eyeY: 72, mouthY: 90, headW: 68, hairW: 76, hairY: 36 }, // top 37 chin 103
  'synthetic-slim-masculine': { cx: 254, eyeY: 35, mouthY: 53, headW: 48, hairW: 54, hairY: 0 }, // top 1 chin 65
  'synthetic-slim-feminine': { cx: 256, eyeY: 36, mouthY: 53, headW: 50, hairW: 56, hairY: 0 }, // top 1 chin 66
  'revenant-slim-androgynous': { cx: 254, eyeY: 37, mouthY: 55, headW: 55, hairW: 62, hairY: 0 }, // top 1 chin 68
  'revenant-broad-androgynous': { cx: 252, eyeY: 46, mouthY: 63, headW: 61, hairW: 68, hairY: 11 }, // top 12 chin 75
  'revenant-stocky-masculine': { cx: 252, eyeY: 42, mouthY: 60, headW: 52, hairW: 58, hairY: 7 }, // top 8 chin 72
  'revenant-stocky-androgynous': { cx: 254, eyeY: 38, mouthY: 56, headW: 54, hairW: 61, hairY: 0 }, // top 1 chin 69
};

/** The rig id for one species, build and presentation. */
export function faceRigId(species: string, build: string, presentation: string): string {
  return `${species}-${build}-${presentation}`;
}

/**
 * The anchor for one rig: the measured entry when one exists, the canonical
 * anchor otherwise. The answer always states its source, so a caller can never
 * mistake a fallback for a measurement.
 */
export function faceAnchorFor(species: string, build: string, presentation: string): ResolvedFaceAnchor {
  const rigId = faceRigId(species, build, presentation);
  const measured = MEASURED_FACE_ANCHORS[rigId];
  if (measured) return { ...measured, rigId, source: 'measured' };
  return { ...CANONICAL_FACE, rigId, source: 'canonical' };
}

/** True when a rig has a measured anchor. */
export function hasMeasuredFace(rigId: string): boolean {
  return Object.hasOwn(MEASURED_FACE_ANCHORS, rigId);
}
