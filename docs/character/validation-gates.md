# Validation gates

Batch 48 replaces "the file exists" with "the file was measured". A gate reads
the pixels, compares them with a named reference, and fails with the exact
coordinates of the defect. It never repairs, stretches, warps or fills an image:
the directive forbids compensation, and a gate that fixes what it measures cannot
report it.

The thresholds live in `server/content/assetgates.ts`, so the preflight script
and the admin preview cannot disagree.

| Gate | Limit | Rejects |
| --- | --- | --- |
| Anatomy width | 4 px | head, shoulders, waist or hips wider or narrower than the reference |
| Anatomy bbox | 4 px | crown, soles or seam moved off the reference |
| Extraction fidelity | 1024 changed px | an extraction that differs from its proof |
| Rectangular cut | 48 px edges | two straight silhouette edges meeting at a corner |
| Mask hole | 32 body px | an enclosed transparent island in an occlusion mask |
| Canvas | exactly 512 × 512 | any other size, 8-bit, non-interlaced |
| Blank mask | 1 opaque px | a fully transparent skin mask |

## Protected-region anatomy

The reference body is `bases/human-<build>-<presentation>.png`: the human set is
complete, so every rig has one. The proof is measured over four bands fixed by
the reference's own figure height:

| Region | Band, share of figure height |
| --- | --- |
| head | 0.02–0.16 |
| shoulders | 0.22–0.34 |
| waist | 0.42–0.52 |
| hips | 0.52–0.64 |

The width is the union of opaque pixels across the band: the figure's visual
width, arms included. The bbox compares the crown, the soles and the horizontal
centre. A failure looks like this:

```
anatomy-drift  bases/vaelin-athletic-masculine.png [150,173 160x1]
  shoulders is 160 px wide at y 173, reference 151 px (drift +9, limit 4)
```

`x`, `y`, `w` and `h` are the pixel box the report points at. A gate that names
only the file makes an artist search a 512 square.

## Extraction fidelity

`proofs/<rig-id>.png` is the drawn proof; `bases/<rig-id>.png` is the extraction.
The gate decodes both and counts a pixel as changed when one is visible and the
other is not, or when a visible pixel differs by more than 8 in alpha or colour.
Two fully transparent pixels are the same pixel.

A base with no proof fails (`proof-missing`). The gold evidence — 2133 changed
px — fails the 1024 limit, and the report gives the diff box and the first eight
changed pixels.

## Rectangular cuts

A cut made with a rectangle leaves two long straight edges that meet at a right
angle. One straight edge is normal: the inner line of a leg, the flat of a foot.
The gate finds runs of 48 px or more and reports a cut only when a vertical and a
horizontal run share a corner. The failing box is the corner's extent.

## Occlusion masks

A piece that hides a layer declares `occlusionMask`: path
`equipment/masks/<item-id>.png`, the stations it cuts, and mode `alpha-cut`. The
boot check refuses a mask that disagrees with the piece's own `hidesHair` and
`hidesFace` flags.

The file may be missing: metadata ships before art, and the preview says
"metadata only". When the file is drawn, an enclosed transparent island of 32 px
or more over the covered area is a defect. A skin mask is **not** judged this
way: it legitimately leaves clothing, eyes and mouths transparent.

## Canonical composite

Every one of the 168 rigs must composite the canonical look — `frontier-vest`,
`frontier-cap`, `frontier-greaves`, `frontier-gloves`, `frontier-boots`,
`scrap-sword` — through `composeAvatar`, the same service the card uses. The gate
checks that the base layer is present, the layers are in paperdoll order, the
look fills chest, head, legs, gloves and weapon-front, and the cap hides the
hair. A body that cannot wear a full look is not a rig yet.

This is structural. It passes while the art is missing, because the missing file
is the art gate's report.

## Compatibility records

`server/content/rigcompat.ts` holds 168 records: 14 species × 4 builds × 3
presentations, grouped as 56 species-build pairs. Each record carries:

- the back and front depth components, covering all 22 stations exactly once;
- the body stations its eighteen regions fill;
- the canonical look and the stations it must fill;
- the occlusion mask items that can land on it;
- `verifiedItems: []` and `status: 'unverified'` — no fitted file ships.

A record that disagrees with the rigs, the equipment table, the paperdoll order
or the mask metadata fails the boot check and the gate.

## Segmentation

Batch 49 adds the extraction side: `tools/segment-layers` cuts a proof into
armour, cloak, weapon and head layers by named colour rules, then runs these
gates on the result. It keeps the proof's canvas and copies pixels byte for byte,
so a failure keeps its coordinates. See
[segmentation.md](segmentation.md).

## Run it

```
npm run art:preflight                         # report, exits 1 on any defect
node scripts/paperdoll-preflight.mjs --json   # the same report as JSON
node scripts/paperdoll-preflight.mjs --report # print, exit 0, for a slice
npm run art:segment -- --proof proofs/<rig>.png \
  --template bases/human-<build>-<presentation>.png \
  --rules tools/segment-layers/rules.example.json
```

The JSON carries `thresholds`, `counts`, and an `errors` array. Every
pixel-level error has `x`, `y` and, where it has a size, `w` and `h`.

Admin → Paperdoll → Gates shows the same measurements for the selected rig, the
compatibility record, the canonical composite, the occlusion masks and a failure
report with coordinates. Admin → Paperdoll → Segmentation runs the Batch 49
tool on the selected rig's proof and shows the layers, masks, diff map,
measurements and pass/fail, plus the compatibility verdict with every reason's
coordinates. There is no approval override on either screen.

## Seeded tests

`tests/assetgates.test.ts` draws its own fixtures and proves each gate both
ways:

- a clean proof passes; a proof 20% wider fails on every region with a pixel;
- a clean extraction passes; 1500 changed pixels fail with a diff box;
- a tapered body passes; a notched block fails as a rectangular cut;
- a solid mask passes; a 10 × 10 hole fails; a 2 × 2 seam passes;
- every one of the 168 records and canonical composites passes;
- the real tree reports the truthful counts, and a seeded tree reports
  `anatomy-drift`, `leak`, `mask-hole` and `proof-missing` by code.

## What a gate does not decide

Whether a drawing is good. The gate measures alignment, extraction, cuts, holes
and structure. Muse's review is the art gate. A green gate is a floor, not a
verdict.
