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
7. Passes `node scripts/paperdoll-preflight.mjs` with no code against it.

## A skin mask

The same base rules, plus: it is a white-on-transparent skin silhouette, not a
blank file. Eleven masks are blank today; each is a named defect.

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
2. `npm test` green, including `tests/paperdoll.test.ts`.
3. `node scripts/paperdoll-preflight.mjs` exits 0.
4. The preview shows the batch: card, overlay, contact sheet, equipment matrix.
5. The docs count matches the files. A claim of 168 bases with 57 drawn fails the
   batch even when the code is green.

## What "production ready" does not mean

A green build does not mean the art is finished. The gate reads files; it cannot
judge whether a drawing is good. Muse's review is the art gate. This standard is
the mechanical gate.

## Current status

Not production ready. See [validation-report.md](validation-report.md): 111 rig
bases missing, 111 skin masks missing, 11 masks blank.
