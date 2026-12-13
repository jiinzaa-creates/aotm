# Character asset manifest

Measured from the repository on 2026-12-13, Batch 52. Every number below is a
count of files or entries, not a plan. Batch 50 puts the Batch 49 segmentation
tool in the preview and changes no art; the numbers were measured again after
Muse's `177cb3b`, `a6e8b9f`, `e07efb1`, `aff9e5e`, `a47bf3d`, `1a528aa`, `7a6d7ea`,
`ba7a586` and `1972a0d` art commits.

## Totals

| Kind | Count |
| --- | --- |
| Rig ids in the registry | 168 |
| Rig bases drawn | **85** |
| Rig bases missing | **83** |
| Proof files (`proofs/*.png`) | **0** |
| Skin mask files | 85 |
| Skin masks with pixels | 34 |
| Skin masks blank | 11 |
| Skin masks with no alpha channel | 40 |
| Occlusion mask files (`equipment/masks/*.png`) | **0** |
| Occlusion mask metadata records | 4 |
| Rig compatibility records | 168 (56 species-build pairs × 3) |
| Canonical composites that build | 168 |
| Custom face part files | 24 |
| Species feature files | 2 |
| Equipment art files (worn + chip) | 59 |
| Worn items with a paperdoll entry | 44 |
| Paperdoll stations | 22 |
| Rig regions | 18 |

## Batch 48 gate counts

| Gate | Result |
| --- | --- |
| Anatomy pass | **12 of 57** — the 12 human bases, which are their own reference |
| Non-human bases inside 4 px | **0 of 45** |
| Anatomy bbox failures | 6 |
| Anatomy width failures | 249 |
| Extraction fidelity | not run: 0 proofs |
| Bases with no proof | 85 |
| Rectangular cuts | 0 |
| Mask holes | 0: no occlusion mask file |
| Masks with no alpha channel | 40 (nine demonborn, eleven celestial, three human stocky, nine seraphim, seven nightblood, sylvan athletic feminine) |
| Compatibility records failing | 0 |
| Canonical composites failing | 0 |

## Batch 50 split counts

| Check | Result |
| --- | --- |
| Proofs drawn | **0** |
| Splits run | **0** |
| Splits pass | 0 |
| Splits fail | 0 |
| Rigs not run (no proof) | **168** |
| Gold rig `human-athletic-masculine` | FAIL: `proof-missing` at 0,0 |
| Approval overrides | none: no field and no route |

The full report, with coordinates, is [validation-report.md](validation-report.md).
The rules are [validation-gates.md](validation-gates.md).

## Rig bases by species

| Species | Drawn / 12 | Missing |
| --- | --- | --- |
| human | 12 | 0 |
| celestial | 9 | 3 (stocky) |
| vaelin | 3 | 9 |
| veyra | 3 | 9 |
| demonborn | 3 | 9 |
| seraphim | 3 | 9 |
| nightblood | 3 | 9 |
| moonhowl | 3 | 9 |
| sylvan | 3 | 9 |
| deepstone | 3 | 9 |
| beastkin | 3 | 9 |
| synthetic | 3 | 9 |
| revenant | 3 | 9 |
| umbral | 3 | 9 |
| **total** | **57** | **111** |

The drawn sets are the athletic presentation for ten species, the broad
presentation for moonhowl, the stocky presentation for deepstone, slim, athletic
and broad for celestial, and the whole human set.

## Custom face parts: 24 files

| Field | Files |
| --- | --- |
| hair | 8 (`custom/hair-*.png`) |
| eyes | 6 (`custom/eyes-*.png`) |
| expression | 6 (`custom/smile-*.png`) |
| ears | 4 (`custom/ears-*.png`) |

These are one drawing each, shared by every species, build and presentation. No
presentation variant file exists. The card tries `-<presentation>` first and
falls back to the plain file, so adding a variant needs no code change.

## Species features: 2 files

- `features/vaelin-war-markings.png`
- `features/veyra-mind-wisps.png`

Eleven other species declare features with a null art path. A null path draws
nothing and is not a defect; it is a feature that has no drawing yet.

## Equipment: 59 files, 44 worn entries

| Slot | Worn items | Station |
| --- | --- | --- |
| weapon | 18 | weapon-front |
| chest | 6 | chest |
| head | 5 | head |
| legs | 5 | legs |
| hands | 5 | gloves |
| feet | 5 | legs |
| ring, amulet, relic | chips, not body layers | — |

Every worn item is `all-unverified`: one generic file, no rig confirmed. The
remaining 15 equipment files are chip icons.

## Missing rig list

All 83 ids are printed by:

```
node scripts/paperdoll-preflight.mjs --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).missingRigs.join('\n')))"
```

The same list appears in Admin → Paperdoll → Contact sheet, with a "no base" tile
for each.

## What this manifest is not

It is not a promise list. A file counted here exists on disk and passed the
checks the gate can run. Whether the drawing is good is Muse's review, not a
count.
