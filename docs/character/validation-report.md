# Character art validation report

Run: `node scripts/paperdoll-preflight.mjs --json`
Date: 2026-12-13. Batch 50. Source tree at Batch 47 (`282656e`), Muse's celestial
repairs (`732bcda` and `86adddf`), the sylvan and human stocky repairs (`177cb3b`,
`a6e8b9f`, `e07efb1`, `aff9e5e`, `a47bf3d`, `1a528aa`, `7a6d7ea`, `ba7a586`
and `1972a0d`) and this batch.
No art was generated, stretched, warped or repaired to make a check pass.
Batch 49 added the segmentation tool and Batch 50 puts it in the preview. Neither
changes art; the counts below were measured again after Muse's latest two art
commits.

## Verdict

**FAIL — NOT PRODUCTION READY.** The gate exits 1 with 450 defects.

The Batch 47 report counted files. This report measures them. The gold test from
Muse is the reason: a reconstruction changed 2133 pixels, the head drew 47 px
against a 35 px template, the shoulders 146 against 133, the waist 179 against
159, a rectangular cut leaked, and a colour mask carried holes. Every one of
those is a gate now, and every failure carries its coordinates.

| Check | Result |
| --- | --- |
| Rig count | 168 of 168 records |
| Compatibility records | 168 of 168, 56 species-build pairs × 3 presentations |
| Canonical composite | 168 of 168 rigs build it in paperdoll order |
| Rig bases drawn | 57 |
| Rig bases missing | 111 |
| Proofs drawn | **0** |
| Bases with no proof | **57** |
| Protected-region anatomy | **12 pass — all 12 are the human bases, which are their own reference** |
| Non-human bases against the human reference | **0 of 45 pass** |
| Extraction fidelity | not run: no proof file ships |
| Rectangular cuts | 0 |
| Skin mask files | 57 |
| Skin masks with pixels | 35 |
| Skin masks blank | 11 |
| Occlusion mask metadata | 4 pieces declared |
| Occlusion mask files | **0** |
| Mask holes | 0 (no mask file to read) |
| Worn items with art, entry, station and anchors | 44 of 44 |

## Defects by code

| Code | Count | Meaning |
| --- | --- | --- |
| `missing` | 111 | a rig has no base |
| `missing-skinmask` | 111 | that rig has no skin mask |
| `proof-missing` | 57 | a drawn base has no proof; the extraction is unmeasured |
| `anatomy-drift` | 143 | a protected region is wider or narrower than the reference |
| `anatomy-bbox` | 6 | the crown, the soles or the seam moved more than 4 px |
| `empty` | 11 | a skin mask is fully transparent |
| `transparency` | 11 | a mask has no alpha channel at all |
| `leak` | 0 | no rectangular cut in the drawn bases |
| `mask-hole` | 0 | no occlusion mask file exists yet |
| `rig-record` | 0 | every rig answers the record check |
| `canonical` | 0 | every rig composites the canonical look |

The eleven `transparency` defects are skin masks with colour type 0, so they
have no alpha channel and cannot cut anything:

```
bases/human-stocky-masculine-skinmask.png         Muse's a6e8b9f
bases/human-stocky-feminine-skinmask.png          Muse's e07efb1
bases/human-stocky-androgynous-skinmask.png       Muse's aff9e5e
bases/sylvan-athletic-feminine-skinmask.png       Muse's 177cb3b
bases/celestial-slim-masculine-skinmask.png       Muse's a47bf3d
bases/celestial-slim-feminine-skinmask.png        Muse's 7a6d7ea
bases/celestial-slim-androgynous-skinmask.png     Muse's 1a528aa
bases/celestial-broad-masculine-skinmask.png      Muse's ba7a586
bases/celestial-broad-feminine-skinmask.png       Muse's 1972a0d
bases/celestial-athletic-masculine-skinmask.png   Muse's 732bcda
bases/celestial-athletic-feminine-skinmask.png    Muse's 86adddf
```

Each is a defect in the art, not in the check, and this batch does not repair
them. The celestial set now carries one on seven of its nine drawn rigs.

The celestial feminine base still draws wider than its reference: head 110 px
against 54, shoulders 186 against 122, waist 224 against 140, hips 193 against
138. Muse's repairs since Batch 49 moved the count both ways; measured today it
is 143 width failures and 6 bounding-box failures.

## The protected-region anatomy

The reference is the human base for the same build and presentation. Human has
all twelve, so all 168 rigs have a reference. A proof is measured over four bands
fixed by the reference's own figure height: head, shoulders, waist, hips. The
width is the union of opaque pixels in the band. The bounding box compares the
crown, the soles and the seam. More than 4 px of drift fails.

The twelve human bases pass because each is its own reference: 0 px drift by
construction. That is a correct pass, not evidence that the body set is right.

The 45 non-human bases do not pass. Measured examples:

```
bases/vaelin-athletic-masculine.png   head       100 px vs reference  94 (+6)
bases/vaelin-athletic-masculine.png   shoulders  160 px vs reference 151 (+9)
bases/vaelin-athletic-feminine.png    waist      149 px vs reference 140 (+9)
bases/vaelin-athletic-feminine.png    hips       149 px vs reference 138 (+11)
bases/veyra-athletic-masculine.png    head       161 px vs reference  94 (+67)
bases/veyra-athletic-masculine.png    shoulders  143 px vs reference 151 (-8)
```

Bounding-box failures:

```
bases/veyra-athletic-masculine.png       crown   y   5 vs reference   0 (+5)
bases/veyra-athletic-androgynous.png     soles   y 500 vs reference 512 (-12)
bases/demonborn-athletic-masculine.png   centre  x 238.5 vs 256.0 (-17.5)
bases/beastkin-athletic-feminine.png     centre  x 241.5 vs 256.0 (-14.5)
```

The finding is real and it is the point of the batch: the species bases were
drawn without measuring against the body of the same build and presentation.
Vaelin is 6 to 11 px wider; Veyra's head is 67 px wider; Demonborn and Beastkin
stand off the seam. Muse decides which side moves: the drawings or the
reference. The gate will not average the difference away.

**Gold test evidence, checked against this gate:**

| Measurement | Muse | Gate |
| --- | --- | --- |
| head | 47 vs 35 (+12) | rejected: limit 4 |
| shoulders | 146 vs 133 (+13) | rejected: limit 4 |
| waist | 179 vs 159 (+20) | rejected: limit 4 |
| reconstruction | 2133 changed px | rejected: limit 1024 |
| rectangular cut | leaked | rejected: two 48 px edges at a corner |
| colour mask hole | present | rejected: enclosed island of 32 px or more |

The gold slice would fail this gate on every measured line. That is the truthful
result, and it is why the batch stays FAIL.

## The Batch 50 split in the preview

Admin → Paperdoll → Segmentation runs the Batch 49 tool on the selected rig's
proof and reference template, with the shipped rules file. Measured today: **0
rigs have a proof**, so 0 splits run, 0 pass, 0 fail and 168 are `not-run`. The
summary is in every preview payload as `segmentSummary`.

`human-athletic-masculine` is **FAIL** with one reason:

| Code | At | Detail |
| --- | --- | --- |
| `proof-missing` | 0,0 | no proof at `proofs/human-athletic-masculine.png` |

Its base passes the anatomy gate because it is the human athletic masculine
reference itself: 0 px drift, the same 12 of 12 human bases that pass above. Its
compatibility record is `unverified` with no verified item, so the verdict is
FAIL even before the missing proof.

There is no approval override: no field on the report and no route can mark a
split approved. A `not-run` split shows no layer, mask or diff image; the base is
never split in place of its proof.

## The extraction fidelity gate

No proof ships. A base with no proof is a defect (`proof-missing`), not a pass:
an extraction nobody can compare is an unmeasured extraction. The rule is:

- `proofs/<rig-id>.png` is the drawn proof.
- `bases/<rig-id>.png` is the extraction.
- The gate decodes both, counts changed pixels (alpha or colour beyond 8), and
  reports the diff box and the first eight changed pixels.
- More than 1024 changed pixels fails.

The gold reconstruction of 2133 changed px fails with room to spare.

## What passed

- All 57 drawn bases are real PNGs, 512 × 512, 8-bit, non-interlaced, with alpha.
- No base fills the whole square, leaves the body band or stops above the knees.
- No drawn base has a rectangular cut: no two straight edges of 48 px or more
  meet at a corner.
- All 44 worn items have art, an entry, a station, anchors and coverage.
- Every one of the 168 rigs has a compatibility record with a back/front depth
  split covering all 22 stations.
- Every rig composites the canonical look (chest, head, legs, hands, feet and a
  weapon) through the one composition service, in paperdoll order, with the cap
  hiding the hair.
- The 4 pieces that hide a layer (Aegis helm, Spirit-Weave hood, Frontier cap,
  Void crown) declare occlusion mask metadata: path, covered stations and mode.

## The 11 blank skin masks

These files exist, are 512 × 512 RGBA, and every pixel is transparent:

```
bases/vaelin-athletic-masculine-skinmask.png
bases/veyra-athletic-androgynous-skinmask.png
bases/demonborn-athletic-masculine-skinmask.png
bases/seraphim-athletic-masculine-skinmask.png
bases/nightblood-athletic-androgynous-skinmask.png
bases/moonhowl-broad-masculine-skinmask.png
bases/moonhowl-broad-feminine-skinmask.png
bases/sylvan-athletic-androgynous-skinmask.png
bases/deepstone-stocky-androgynous-skinmask.png
bases/beastkin-athletic-feminine-skinmask.png
bases/umbral-athletic-androgynous-skinmask.png
```

A blank mask draws no skin tint. It is a defect, not a style.

## Reproduce

```
npm run art:preflight                        # prints the report, exits 1
node scripts/paperdoll-preflight.mjs --json  # the full defect list, with x,y
node scripts/paperdoll-preflight.mjs --report  # prints, exits 0
```

The admin preview shows the same measurements: Admin → Paperdoll → Gates, and
the split with its layers, masks, diff map and verdict: Admin → Paperdoll →
Segmentation.

## What fails a batch

Any defect makes the gate exit 1. A green build is not a green gate. The gate
reads files; it cannot judge whether a drawing is good. Muse's review is the art
gate. This report is the mechanical gate.

## After Muse draws the gold slice

1. Add `proofs/vaelin-broad-feminine.png`, the extracted base and its skin mask.
2. The proof must measure within 4 px of `bases/human-broad-feminine.png` at head,
   shoulders, waist and hips, and keep the crown, soles and seam within 4 px.
3. The extraction must differ from the proof by no more than 1024 px.
4. The base must have no rectangular cut; the occlusion mask no hole of 32 px.
5. Rerun the gate. Update the counts here, in the manifest and in the matrix in
   the same commit. A doc that still says 0 proofs after the files land is a
   failed batch.
