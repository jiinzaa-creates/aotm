/**
 * Where the drawn head sits on the 512 art square.
 *
 * The generic eyes, smile, ears and hair are drawn once, on the human head. A
 * head of another species or build sits higher, lower, wider or off the seam,
 * and the same file then lands on the forehead or under the chin. The fix is one
 * anchor per rig, and an anchor is only worth anything if it was measured on the
 * drawing, not guessed from the body table.
 *
 * Two readings make one anchor:
 *
 *   - the skin column: the longest vertical run of skin near the seam. It starts
 *     at the forehead and ends where the collar cuts the neck; a halo, a horn or
 *     a highlight is not skin, so it cannot move the start or the end;
 *   - the silhouette: the widest opaque run through the seam between those two
 *     rows, which is the head's width, and its midpoint, which is the head's
 *     seam. A horn or an ear can spike one row, so the row at the eye line is
 *     used, not the widest row of the whole head.
 *
 * The eye and mouth rows are fixed fractions of the measured face height, so the
 * same rule places the eyes at y 36 and the mouth at y 54 on the canonical head.
 * The hair line sits one pixel above the forehead.
 *
 * A drawing the measure cannot trust returns null. The resolver then answers
 * with the canonical anchor and says so, so an unmeasured rig is visible in the
 * preview instead of being quietly guessed.
 */
import { alphaMask, type PngImage } from '../../shared/pngalpha.ts';
import type { FileImage } from './assetgates.ts';

/** The canonical head, in pixels: the human head the generic face is drawn for. */
export const CANONICAL_FACE = {
  cx: 256,
  eyeY: 36,
  mouthY: 54,
  headW: 49,
  hairW: 55,
  hairY: 0,
} as const;

/** Fractions of the forehead-to-collar height that put the eyes and mouth in place. */
export const EYE_RATIO = 36 / 67;
export const MOUTH_RATIO = 54 / 67;

export interface MeasuredHead {
  /** Top of the skin at the forehead. */
  top: number;
  /** Bottom of the skin run, where the collar cuts the neck. */
  chin: number;
  /** The widest row of the head silhouette between the two. */
  headW: number;
  /** Left edge of the head at the eye row. */
  left: number;
  /** Seam of the head at the eye row. */
  cx: number;
}

export interface FaceAnchor {
  cx: number;
  eyeY: number;
  mouthY: number;
  headW: number;
  hairW: number;
  hairY: number;
}

/** Why a measurement was refused, for the report. */
export type MeasureRefusal = 'missing' | 'blank' | 'no-skin' | 'shape';

export interface MeasureOutcome {
  head: MeasuredHead | null;
  refusal: MeasureRefusal | null;
  /** What the pixels said, even when the shape was refused, for the report. */
  raw: MeasuredHead | null;
}

/** The canvas edge of every art file. */
const SIZE = 512;
const SEAM = 256;

/**
 * Skin: a lit, warm, low-saturation tone. Clothing, linework, gold and every
 * ornament fail it, so the reading follows the face and not the costume. The
 * test is deliberately wide: species palettes run from pale peach to grey.
 */
function isSkin(image: PngImage, x: number, y: number): boolean {
  const at = (y * SIZE + x) * 4;
  const r = image.pixels[at]!;
  const g = image.pixels[at + 1]!;
  const b = image.pixels[at + 2]!;
  const a = image.pixels[at + 3]!;
  if (a <= 200) return false;
  const warm = r >= 150 && g >= 120 && r >= g - 6 && g >= b - 6 && r - b >= 3 && r - b <= 95 && r + g + b > 470;
  // Species palettes also run to stone, ash and pearl: a lit, low-chroma tone
  // is a face too. Gold, fur and clothing carry more chroma or less light.
  const high = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const neutral = high >= 150 && high - low <= 45 && low >= 100;
  return warm || neutral;
}

/** The width of the opaque run through x on one row, or 0. */
function runWidth(mask: Uint8Array, y: number, x: number): number {
  if (!mask[y * SIZE + x]) return 0;
  let left = x;
  let right = x;
  while (left > 0 && mask[y * SIZE + left - 1]) left -= 1;
  while (right < SIZE - 1 && mask[y * SIZE + right + 1]) right += 1;
  return right - left + 1;
}

/** The run through x on one row: its edges and width. */
function runAt(mask: Uint8Array, y: number, x: number): { left: number; right: number; width: number } {
  if (!mask[y * SIZE + x]) return { left: 0, right: 0, width: 0 };
  let left = x;
  let right = x;
  while (left > 0 && mask[y * SIZE + left - 1]) left -= 1;
  while (right < SIZE - 1 && mask[y * SIZE + right + 1]) right += 1;
  return { left, right, width: right - left + 1 };
}

/**
 * The longest skin run near the seam. Returns the column, the first row and the
 * last row of the run, or null when the drawing has no face to read.
 */
function skinColumn(
  image: PngImage,
  minLength: number,
): { x: number; top: number; chin: number } | null {
  let best: { x: number; top: number; chin: number } | null = null;
  for (let x = SEAM - 26; x <= SEAM + 26; x += 2) {
    let y = 0;
    while (y < 200) {
      if (!isSkin(image, x, y)) {
        y += 1;
        continue;
      }
      const top = y;
      while (y < 260 && isSkin(image, x, y)) y += 1;
      const chin = y - 1;
      const length = chin - top;
      if (length >= minLength && (!best || length > best.chin - best.top)) best = { x, top, chin };
    }
  }
  return best;
}

/** Measures one base file, or says why it could not. */
export function measureFace(file: FileImage | null): MeasureOutcome {
  if (!file || !file.image) return { head: null, refusal: 'missing', raw: null };
  const image = file.image;
  const mask = alphaMask(image);
  const skin = skinColumn(image, 42);
  if (!skin || skin.top > 70) return { head: null, refusal: 'no-skin', raw: null };

  const { top, chin } = skin;
  const height = chin - top;
  if (height < 42 || height > 120) return { head: null, refusal: 'shape', raw: null };

  // The silhouette between forehead and collar: the widest run, then the row at
  // the eye line for the seam, so a horn above the eyes cannot pull the centre.
  // The widest run is the skull's widest point, which is symmetric about the
  // seam. The eye row is not used for the seam: a horn or a shaded cheek can
  // widen one side there and pull the whole face off centre.
  let headW = 0;
  let left = SEAM;
  let right = SEAM;
  for (let y = top; y <= chin; y += 1) {
    const run = runAt(mask, y, SEAM);
    if (run.width > headW) {
      headW = run.width;
      left = run.left;
      right = run.right;
    }
  }
  if (headW < 26 || headW > 100) return { head: null, refusal: 'shape', raw: null };
  // A head is never much wider than its own face is tall; a wider run is a
  // shoulder or a fur collar caught inside the skin band.
  if (headW > height * 1.3) return { head: null, refusal: 'shape', raw: null };

  // The seam is the face's own longest skin column: it runs through the nose,
  // so a horn's base or a shaded cheek cannot pull it off centre.
  const cx = skin.x;
  left = cx - Math.round(headW / 2);
  right = cx + Math.round(headW / 2);
  const head: MeasuredHead = { top, chin, headW, left, cx };
  if (cx < 200 || cx > 312) return { head: null, refusal: 'shape', raw: head };
  return { head, refusal: null, raw: head };
}

/** Turns a measured head into the anchor the client draws with. */
export function anchorFromHead(head: MeasuredHead): FaceAnchor {
  const height = head.chin - head.top;
  return {
    cx: head.cx,
    eyeY: Math.round(head.top + height * EYE_RATIO),
    mouthY: Math.round(head.top + height * MOUTH_RATIO),
    headW: head.headW,
    hairW: Math.round((head.headW * CANONICAL_FACE.hairW) / CANONICAL_FACE.headW),
    hairY: Math.max(0, head.top - 1),
  };
}

/** True when an anchor is exactly the canonical one. */
export function isCanonical(anchor: FaceAnchor): boolean {
  return (
    anchor.cx === CANONICAL_FACE.cx &&
    anchor.eyeY === CANONICAL_FACE.eyeY &&
    anchor.mouthY === CANONICAL_FACE.mouthY &&
    anchor.headW === CANONICAL_FACE.headW &&
    anchor.hairW === CANONICAL_FACE.hairW &&
    anchor.hairY === CANONICAL_FACE.hairY
  );
}

/** The canonical anchor, as a copy, so a caller cannot change the source. */
export function canonicalFaceAnchor(): FaceAnchor {
  return { ...CANONICAL_FACE };
}
