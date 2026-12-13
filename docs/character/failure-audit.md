# Character asset failure audit

Date: 2026-12-13. Batch 47. Source: Batch 46 (`ba7d14c`), migration head 0041.

This page records what the audit found and what Batch 47 changed. It is a build
system, not new art. Nothing here claims a base that is not drawn.

## What the audit measured

| Claim | Measured |
| --- | --- |
| 14 species × 4 builds × 3 presentations | 168 rigs |
| Base files drawn | **57** |
| Rigs with no base | **111** |
| Skin masks shipped | 57 files, **46 with pixels**, 11 blank |
| Custom face part files (hair, eyes, expression, ears) | 24 |
| Species feature files | 2 |
| Equipment files | 59 |
| Worn items needing a paperdoll entry | 44 |
| Rig bases drawn, by species | human 12/12, celestial 9/12, moonhowl 3/12 (broad), deepstone 3/12 (stocky), ten species 3/12 (athletic) |

The 111 missing rigs are every build except the one drawn set for each species:
ten species are missing slim, broad and stocky; moonhowl is missing slim,
athletic and stocky; deepstone is missing slim, athletic and broad; celestial is
missing stocky.

## Root causes

1. **No canonical rig.** A body was implied by a file name. Nothing could say
   which of the 168 bodies a drawing was for, so a generic file was treated as
   universal. That is why rig bases stopped at 57.
2. **No measured anchor schema.** Batch 45 measured twelve warp bodies, but the
   regions an artist needs (head, eyes, mouth, hands, weapon, back) had no table.
   A drawing had no target to align to.
3. **One generic face, hair and equipment drawing.** Custom files are 24 for
   every species and every presentation, and every worn item is one generic PNG.
4. **Warp used as a stand-in for drawn variants.** A warp moves a drawing; it
   does not draw the far side of a body. Stretching a generic bust across 168 rigs
   is the CSS-stretch fix the directive forbids.
5. **No rear hair, cloak or weapon split.** Equipment was one flat layer per
   slot, so a cloak could not sit behind a body and a back weapon could not exist.
6. **No occlusion or coverage data.** A helm covered hair only where pixels
   happened to overlap. No item declared what it covered.
7. **No preflight and no preview.** Nothing read the files, so a blank skin mask
   or a 512 square with no transparency shipped without a report.
8. **Text-only generation.** Art was described, not drawn against a grid, so the
   result was generic by construction.

## What Batch 47 changed

- `server/content/rigs.ts`: 168 named rigs, 512 square, centreline 256, baseline
  512, eighteen regions per rig derived from the measured body anchors, with a
  species override slot. Boot fails on a missing or doubled rig.
- `shared/paperdoll.ts`: one twenty-two station draw order and one compositor
  with occlusion as data.
- `server/content/equipmentdoll.ts`: one metadata row per worn item — station,
  anchors, coverage, occlusion, rig state, version. A helm states `hidesHair`; a
  full suit states sleeves and a skirt.
- `server/game/paperdoll.ts`: the composition service and the preview payload.
- `web/src/components/AvatarCard.tsx`: draws the composed stack, not a hand
  order. Creation, the Mirror, profiles, equipment, wardrobe, inspection and
  guild rows all draw this one card.
- `scripts/paperdoll-preflight.mjs`: the gate. It reads the pixels and reports a
  stable code per defect.
- `docs/character/`: this audit and the specifications that follow.

## What Batch 47 did not do

- No base was drawn. The count stays 57 of 168.
- No blank skin mask was repainted. All eleven are reported.
- No warp was widened, stretched or tuned to hide a missing rig.
- No item was given a fitted file. Every item is `all-unverified`.
- No database migration. The build system is content and code only.

## Gate result at the time of writing

`node scripts/paperdoll-preflight.mjs` exits 1:

- 111 missing rig bases
- 111 missing skin masks
- 11 skin masks with no pixels

Everything drawn passes format, canvas, transparency and bounds. See
[validation-report.md](validation-report.md).
