# Character art validation report

Run: `node scripts/paperdoll-preflight.mjs --json`
Date: 2026-12-13. Batch 47. Source tree at Batch 46 (`ba7d14c`) plus this batch.

## Verdict

**NOT PRODUCTION READY.** The gate exits 1 with 233 defects.

| Check | Result |
| --- | --- |
| Rig count | 168 of 168 defined |
| Rig bases drawn | 57 |
| Rig bases missing | 111 |
| Skin masks present | 57 |
| Skin masks with pixels | 46 |
| Skin masks blank | 11 |
| Format, canvas, transparency, bounds of drawn bases | all pass |
| Worn items with a paperdoll entry | 44 of 44 |
| Worn items with art | 44 of 44 |
| Layer, anchor and compatibility checks | pass |
| Duplicate ids | none |
| Rig references | every base names a real rig |

## Defects

### 1. Missing rig bases — 111

Nine each for vaelin, veyra, demonborn, seraphim, nightblood, sylvan, beastkin,
synthetic, revenant and umbral (slim, broad and stocky). Moonhowl misses slim,
athletic and stocky; deepstone misses slim, athletic and broad; celestial misses
stocky. Human is complete.

### 2. Missing skin masks — 111

A rig without a base has no mask either. These follow the missing bases.

### 3. Blank skin masks — 11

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

## What passed

- All 57 drawn bases are real PNGs, 512 × 512, 8-bit, non-interlaced, with alpha.
- No base fills the whole square.
- No base sits outside the body band or stops above the knees.
- All 44 worn items have art, an entry, a station, anchors and coverage.
- Full suits cover arms and legs; only headgear hides the face.
- The Seraphim stocky legacy base, the widest drawing, sits inside the band at
  x 59–451.
- The registry and the metadata pass their boot checks.

## Reproduce

```
npm run art:preflight          # prints the report, exits 1
node scripts/paperdoll-preflight.mjs --report   # prints, exits 0
```

The seeded-defect test proves the gate fails a bad file by code:
`tests/paperdoll.test.ts`.

## After Muse draws the gold slice

Add the bases and masks, then rerun. The counts in this report, the manifest and
the compatibility matrix must be updated in the same commit. A doc that still
says 111 after the files land is a failed batch.
