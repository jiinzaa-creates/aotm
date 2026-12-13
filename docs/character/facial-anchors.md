# Facial anchors

Batch 52. The eyes, smile, ears and hair are drawn once, on the human head. A
celestial head hangs lower, a demonborn skull is wider, a stocky chin sits
further down; drawn unchanged, the same face lands on a forehead, a nose or the
collar. This batch measures where each rig's head really is and places the four
face layers there.

No migration. Nothing is stored per character: the anchor is content, resolved
from species, build and presentation on every read.

## The anchor

`AvatarCustomizationView.faceAnchor` carries six whole pixels on the 512 art
square:

| Field | Meaning |
| --- | --- |
| `cx` | the head's seam |
| `eyeY` | the eye row |
| `mouthY` | the mouth row |
| `headW` | the head's width |
| `hairW` | the hair's width |
| `hairY` | the hair's top row |

It also carries `rigId` and `source`. `source` is `measured` when the row came
from a measurement of that drawing, and `canonical` when it did not.

The canonical head, the one the generic art was drawn for, is
`cx 256, eyeY 36, mouthY 54, headW 49, hairW 55, hairY 0`. The twelve human rigs
have no table entry on purpose: the canonical anchor is the human measurement,
and a second copy would only let the two drift apart.

## How a row is measured

`server/content/facemeasure.ts` reads the drawn base. It never edits, resizes or
warps the file:

- the face's skin column is the longest vertical run of skin near the seam, so a
  halo, a horn or a sparkle cannot move it. Its first row is the forehead and its
  last row is where the collar cuts the neck;
- the head's width is the widest opaque run through the seam between those rows.
  A run wider than 1.3× the face's height is a shoulder or a fur collar, and the
  rig is refused instead of measured;
- the eyes and mouth are fixed fractions of the forehead-to-collar height, the
  same fractions that place the canonical eyes at y 36 and the mouth at y 54;
- the hair top is one pixel above the forehead.

A drawing that fails these bounds is not measured. Its rig is drawn on the
canonical anchor and reports `canonical`, so an unmeasured head is visible in the
preview instead of being quietly guessed.

Coverage today: of the 111 drawn bases, 12 are human (canonical), 53 have a
measured row and 46 are unmeasured. The unmeasured ones have no readable skin
tone at the seam — a full mask, a metal face, a fur head — and they fall back.

## How a layer is placed

`shared/faceanchor.ts` turns an anchor into one CSS transform per layer:

- one uniform scale, `headW / 49` (`hairW / 55` for hair). Never a second scale
  axis: a face is not stretched;
- one translation, the target row minus the canonical row;
- the scale happens about the layer's own anchor (eyes at 50% 7.031%, hair at
  50% 0%), so the translation stays a translation.

The card draws a face layer inside a plain wrapper: the wrapper takes the small
card's head-and-shoulders crop, the art inside takes the placement. No body warp
is involved. A body warp moves an item drawn on one build onto another; a face
follows a head, so it is placed.

Hair keeps its mask tint path: the file is a CSS mask, the colour still comes
from the chosen tone, and only its placement changes.

## Proof

The paperdoll preview has a **Face anchors** tab. It shows the resolved anchor
and its source, the drawn head the measurement read, and three proof rows:

| Layer | Anchor row | Measured row | Drift | Proof |
| --- | --- | --- | --- | --- |
| eyes | `eyeY` | read from the drawing | `anchor - measured` | PASS within 4 px |
| smile | `mouthY` | read from the drawing | `anchor - measured` | PASS within 4 px |
| hair | `hairY` | read from the drawing | `anchor - measured` | PASS within 4 px |

A rig on the canonical anchor whose drawing is not the human head fails, with the
drift in pixels. The adjacent **Anchor guides** panel draws the measured head box
(crown to collar), the eye row, the mouth row, the hair line and the seam over the
base, so a wrong anchor is a picture, not a number.

## Tests

`tests/faceanchor.test.ts` covers the resolution, the fallback and the math:

- a measured rig answers with its own row and `source: measured`, and a celestial
  eye row sits more than 20 px below the human one;
- a rig with no row, and an unknown species, answer with the canonical head and
  `source: canonical`;
- every measured row is whole, in bounds, near the seam, eyes above mouth, hair
  above eyes;
- the canonical anchor is the identity transform for all four layers;
- one uniform scale and one translation land eyes, smile and hair on the measured
  head, with exactly one `scale()` in the CSS;
- the customization view, the preview payload and the Mirror catalog all carry
  the resolved anchor;
- the face proof reports the rows and a zero drift for a measured rig;
- occlusion is unchanged: a helm still hides the hair with an anchor in place.
