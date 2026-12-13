/**
 * The facial transform: one anchor, four layers.
 *
 * The eyes, smile, ears and hair files are drawn once, on the human head. The
 * server measures where a rig's head really is and sends six numbers; this module
 * turns those numbers into the one CSS transform each layer needs.
 *
 * The rule is the same for every layer:
 *
 *   - one uniform scale, the head's width over the canonical head's width, so a
 *     wide skull gets a wide face and nothing is ever stretched;
 *   - one translation, the target anchor minus the canonical anchor, so the file
 *     lands on the drawn face;
 *   - the scale happens about the layer's own anchor, not the canvas centre, so
 *     the translation stays a translation.
 *
 * No body warp takes part. A body warp moves an item drawn on one build onto
 * another; a face follows the head, so it is placed, never warped.
 *
 * This module is pure and imports nothing, so the server, the card, the Mirror
 * preview and the tests all read the same numbers.
 */

/** The part of an anchor the client needs. Extra fields are ignored. */
export interface FaceAnchorLike {
  cx: number;
  eyeY: number;
  mouthY: number;
  headW: number;
  hairW: number;
  hairY: number;
}

/** What a layer is drawn for: the human head, in pixels on the 512 square. */
export const CANONICAL_LAYER_ANCHOR = {
  eyes: { x: 256, y: 36, width: 49 },
  smile: { x: 256, y: 54, width: 49 },
  // Ears hang at the eye line, from the head's own width.
  ears: { x: 256, y: 36, width: 49 },
  // The hair art starts at the top of the square and is wider than the head.
  hair: { x: 256, y: 0, width: 55 },
} as const;

export type FaceLayerKind = keyof typeof CANONICAL_LAYER_ANCHOR;

/** A face layer in art pixels: where it is drawn from and where it goes. */
export interface FaceLayerPlacement {
  /** Seam the scale is taken about, in art pixels. */
  originX: number;
  originY: number;
  /** Uniform scale about that seam. */
  scale: number;
  /** How far the seam moves, in art pixels. */
  dx: number;
  dy: number;
}

/**
 * Where one layer goes for one anchor. A uniform scale only: a face is not a
 * costume, and a stretched eye is a different eye.
 */
export function faceLayerPlacement(anchor: FaceAnchorLike, kind: FaceLayerKind): FaceLayerPlacement {
  const base = CANONICAL_LAYER_ANCHOR[kind];
  const scale = kind === 'hair' ? round3(anchor.hairW / base.width) : round3(anchor.headW / base.width);
  const targetY = kind === 'eyes' ? anchor.eyeY : kind === 'smile' ? anchor.mouthY : kind === 'hair' ? anchor.hairY : anchor.eyeY;
  return {
    originX: base.x,
    originY: base.y,
    scale,
    dx: round3(anchor.cx - base.x - (base.x - base.x) * scale),
    dy: round3(targetY - base.y),
  };
}

/** A number CSS can read without drift: three decimals is under a pixel at 512. */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The CSS the card sets on one face layer. */
export interface FaceCss {
  transform: string;
  transformOrigin: string;
}

/** Converts a placement into CSS, percentages of the 512 art square. */
export function faceLayerCss(placement: FaceLayerPlacement): FaceCss {
  const pct = (value: number): string => `${round3((value / 512) * 100)}%`;
  return {
    transform: `translate(${pct(placement.dx)}, ${pct(placement.dy)}) scale(${placement.scale})`,
    transformOrigin: `${pct(placement.originX)} ${pct(placement.originY)}`,
  };
}

/** The CSS for a layer, straight from an anchor. */
export function faceLayerCssFor(anchor: FaceAnchorLike, kind: FaceLayerKind): FaceCss {
  return faceLayerCss(faceLayerPlacement(anchor, kind));
}
