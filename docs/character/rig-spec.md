# Rig specification

A rig is the one body a drawing is made for. This page is the contract for
`server/content/rigs.ts`.

## Identity

```
<species>-<build>-<presentation>
```

- species: the fourteen shipped ids (`human`, `vaelin`, `veyra`, `demonborn`,
  `seraphim`, `nightblood`, `moonhowl`, `sylvan`, `deepstone`, `beastkin`,
  `synthetic`, `revenant`, `umbral`, `celestial`)
- build: `slim`, `athletic`, `broad`, `stocky`
- presentation: `masculine`, `feminine`, `androgynous`

Count: 14 × 4 × 3 = **168**. The registry holds exactly 168 entries.

## One rig

| Field | Value |
| --- | --- |
| `id` | the identity above |
| `species`, `build`, `presentation` | the parts of the id |
| `canvas` | `{ width: 512, height: 512 }` |
| `centerline` | `256` |
| `baseline` | `512` |
| `regions` | eighteen boxes, see below |
| `base` | `bases/<id>.png` |
| `skinMask` | `bases/<id>-skinmask.png` |
| `legacyBase` | `bases/<species>-<build>.png`, the pre-Batch-38 fallback |

## The eighteen regions

`head, eyes, brows, nose, mouth, ears, hair, horns, neck, shoulders, waist, hips,
hands, knees, ankles, feet, weapon, back`

Each is `{ x, y, w, h }` in whole pixels, top-left origin, y down.

The regions are derived from the measured body anchors, so a region and a warp
point agree by construction:

- head: ears width, crown to chin
- eyes: 38–48% of the head height, 62% of the head half-width
- brows: 30–38% of the head height
- nose: 50–68% of the head height, narrow
- mouth: 68–80% of the head height
- ears: the ear station, the head width
- hair: above the brows, 112% of the head half-width
- horns: one band above the crown
- neck: chin to the shoulder station
- shoulders, waist, hips: the anchor widths at their stations
- hands: wrist to fingertip
- knees: the knee station, anchor width
- ankles: the ankle station
- feet: ankle to toe, plus the sole
- weapon: the right-hand column, wrist to toe
- back: the torso column behind the body, crown to hips

## Species overrides

`SPECIES_RIG_OVERRIDES` maps a species to a region patch. It is empty today: no
art has been measured for a nudge. The boot check rejects an unknown species, an
unknown region and an unknown field.

## Validation

`rigErrors()` runs at boot through `validateContent()` and fails the server when:

- the list is not 168, or an id repeats, or an id has no definition;
- an id does not match its species, build and presentation;
- the canvas is not 512, or the centreline and baseline are not 256 and 512;
- the base or mask path is not the derived path;
- a region is missing, empty, non-integer or outside the square;
- the head is below the neck, the neck below the waist, the waist below the
  knees, or the knees below the ankles;
- the waist is as wide as or wider than the shoulders;
- the eyes leave the head box;
- an override names an unknown species, region or field.

A missing base file is not a boot error. It is a preflight defect, so data can
ship before art and the gate still refuses the release.

## Why a rig, not a scale

Scaling one drawing to 168 bodies changes the silhouette: a stocky body is not a
wide slim body, and a feminine shoulder line is not a narrowed masculine one.
A rig is drawn. A warp is a temporary bridge between measured bodies and never a
substitute for the missing 111.
