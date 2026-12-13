# Production standard

What "done" means for one character asset. An asset that fails any line is not
shipped, and the preflight gate fails the batch.

## A base body

1. Named `bases/<species>-<build>-<presentation>.png`, and the rig exists in the
   registry. A name outside the 168 is a defect.
2. PNG, 512 × 512, 8-bit, no interlacing.
3. Has an alpha channel. No alpha is a defect.
4. Not the whole square: at least 1 transparent pixel on every row and column
   edge that the body does not fill. A full square cannot composite.
5. Sits in the body band around x = 256 and stands on y = 512.
6. Starts at the head and reaches at least the knees. A bust or a crop fails.
7. Has a proof at `proofs/<rig-id>.png`. A base with no proof is a defect: an
   extraction nobody can compare is unmeasured.
8. Anatomy: head, shoulders, waist and hips are within 4 px of the reference
   body for the same build and presentation (`bases/human-<build>-<presentation>.png`).
   The crown, the soles and the seam are within 4 px too. A wider head, a narrow
   waist or an off-seam figure fails, with the row and the drift in the report.
9. No rectangular cut: two straight silhouette edges of 48 px or more must not
   meet at a corner. One straight edge can be correct anatomy; a corner is a crop.
10. The extraction differs from the proof by no more than 1024 changed pixels.
    The report gives the diff box and the first changed pixels.
11. Passes `node scripts/paperdoll-preflight.mjs` with no code against it.

## A proof

1. Named `proofs/<rig-id>.png`, the file the base is extracted from.
2. The same 512 square, with alpha.
3. Measures within the anatomy limits above.
4. Is never stretched, warped or filled to meet a check. A defect is reported.

## A skin mask

The same base rules, plus: it is a white-on-transparent skin silhouette, not a
blank file. Eleven masks are blank today; each is a named defect.

A skin mask is **not** judged for holes. It legitimately leaves clothing, eyes
and mouths transparent. Holes are a defect in an occlusion or colour mask, where
the covered area must be solid.

## An occlusion mask

1. Metadata is required for every piece that hides a layer: path, covered
   stations and mode. The path is `equipment/masks/<item-id>.png`.
2. A helm that hides hair cuts `rear-hair` and `front-hair`; a hood that hides the
   face cuts `face`, `eyes` and `brows`. The boot check refuses a mask that
   disagrees with the piece's own flags.
3. When the file is drawn it is a 512 square with alpha, and an enclosed hole of
   32 px or more is a defect: the piece hides nothing there.

## A worn piece

1. Has an appearance path under `web/public/art/avatar/equipment/` and the file
   exists.
2. Has one paperdoll entry: slot, station, anchors, coverage, occlusion, version.
3. A head piece states `hidesHair` as a boolean. A piece that covers the face
   states `hidesFace` and is headgear.
4. A full suit covers arms and legs, and is worn on the chest.
5. A chip item (ring, amulet, relic) never draws on the body.
6. Its rig state is the truth: `all-unverified` until fitted files exist, then an
   explicit rig list, then `all-verified` only when every rig is checked.

## A batch

1. `npm run typecheck` clean.
2. `npm test` green, including `tests/paperdoll.test.ts` and
   `tests/assetgates.test.ts`.
3. `node scripts/paperdoll-preflight.mjs` exits 0.
4. The preview shows the batch: card, overlay, contact sheet, equipment matrix,
   gates and the failure report with coordinates.
5. Every one of the 168 rigs has a compatibility record and composites the
   canonical look through the one composition service.
6. The docs count matches the files. A claim of 168 bases with 57 drawn fails the
   batch even when the code is green.

## What "production ready" does not mean

A green build does not mean the art is finished. The gate reads files; it cannot
judge whether a drawing is good. Muse's review is the art gate. This standard is
the mechanical gate.

## Current status

**FAIL, not production ready.** See [validation-report.md](validation-report.md):
111 rig bases missing, 111 skin masks missing, 11 masks blank, 11 masks with no
alpha channel, 0 proofs, 0 of 45 non-human bases inside the anatomy limit, and 0
occlusion mask files. The gate exits 1 with 450 defects. The preview runs the
split on the selected rig and reports `not-run` for all 168, because no proof is
drawn: a split that cannot run is a failure, never an approval.
