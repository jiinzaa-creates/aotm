# Compatibility matrix

Three matrices: rig bases, equipment stations, and the rigs an item is verified
for. All counts are measured from the repository, not planned.

## 1. Rig bases: 85 of 168

`●` drawn, `·` missing. Columns: slim, athletic, broad, stocky, each with
masculine / feminine / androgynous.

| Species | slim m/f/a | athletic m/f/a | broad m/f/a | stocky m/f/a | drawn |
| --- | --- | --- | --- | --- | --- |
| human | ● ● ● | ● ● ● | ● ● ● | ● ● ● | 12/12 |
| celestial | ● ● ● | ● ● ● | ● ● ● | ● ● ● | 12/12 |
| vaelin | · · · | ● ● ● | · · · | · · · | 3/12 |
| veyra | · · · | ● ● ● | · · · | · · · | 3/12 |
| demonborn | ● ● ● | ● ● ● | ● ● ● | ● ● ● | 12/12 |
| seraphim | ● ● ● | ● ● ● | ● ● ● | ● ● ● | 12/12 |
| nightblood | ● ● ● | ● ● ● | ● ● ● | ● · · | 10/12 |
| moonhowl | · · · | · · · | ● ● ● | · · · | 3/12 |
| sylvan | · · · | ● ● ● | · · · | · · · | 3/12 |
| deepstone | · · · | · · · | · · · | ● ● ● | 3/12 |
| beastkin | · · · | ● ● ● | · · · | · · · | 3/12 |
| synthetic | · · · | ● ● ● | · · · | · · · | 3/12 |
| revenant | · · · | ● ● ● | · · · | · · · | 3/12 |
| umbral | · · · | ● ● ● | · · · | · · · | 3/12 |

Missing: **83 rig bases**. Nine species miss all nine of their undrawn builds
(vaelin, veyra, moonhowl, sylvan, deepstone, beastkin, synthetic, revenant and
umbral), nightblood misses two (stocky feminine and androgynous). Human,
celestial, demonborn and seraphim are complete.

## 2. Skin masks

85 mask files exist. 34 contain pixels. 11 are a fully transparent 512 square,
and 40 have no alpha channel at all: nine demonborn masks, eleven celestial
masks, all three human stocky masks, nine seraphim masks, seven nightblood masks
and the sylvan athletic feminine mask.
- vaelin-athletic-masculine
- veyra-athletic-androgynous
- demonborn-athletic-masculine
- seraphim-athletic-masculine
- nightblood-athletic-androgynous
- moonhowl-broad-masculine
- moonhowl-broad-feminine
- sylvan-athletic-androgynous
- deepstone-stocky-androgynous
- beastkin-athletic-feminine
- umbral-athletic-androgynous

A blank mask draws no skin tint on that rig. Muse repaints them; the code does
not guess a mask.

## 3. Equipment stations: 44 worn items

| Slot | Items | Station | Anchors | Covers |
| --- | --- | --- | --- | --- |
| head | 5 | head | crown, ears, chin | head (occlusion mask metadata for 4) |
| chest | 6 | chest | shoulders, waist, hips | chest, waist, shoulders (full suits add arms, neck, legs) |
| legs | 5 | legs | hips, knees, ankles | legs |
| hands | 5 | gloves | wrists, fingers | gloves |
| feet | 5 | legs (shared station) | ankles, toes | legs |
| weapon | 18 | weapon-front | none — a held item is scaled, not worn | weapon-front |

Full suits: `aegis-plate`, `spirit-weave-robe`, `void-mantle`, `eternity-plate`,
`cinder-fox-mantle`. They cover sleeves and a skirt, not only a chest.

Occlusion:

| Item | Hides hair | Hides face |
| --- | --- | --- |
| aegis-helm | yes | yes (visor) |
| spirit-weave-hood | yes | yes |
| frontier-cap | yes | no |
| void-crown | yes | no |
| eternity-halo | no — sits above the hair | no |

Chips: ring, amulet and relic never draw on the body. They keep the card chip row.

Occlusion mask metadata ships for the four pieces that hide a layer:

| Item | Mask path | Covers | File |
| --- | --- | --- | --- |
| aegis-helm | `equipment/masks/aegis-helm.png` | rear hair, front hair, face, eyes, brows | not drawn |
| spirit-weave-hood | `equipment/masks/spirit-weave-hood.png` | rear hair, front hair, face, eyes, brows | not drawn |
| frontier-cap | `equipment/masks/frontier-cap.png` | rear hair, front hair | not drawn |
| void-crown | `equipment/masks/void-crown.png` | rear hair, front hair | not drawn |

Metadata is required; the file is not yet. The compositor still hides the whole
layer through the boolean flags, so a missing mask is a known refinement gap, not
a wrong picture. `eternity-halo` hides nothing and has no mask.

## 4. Rig verification: 0 verified, 44 unverified

No item has a fitted file. Every worn item is `all-unverified`: one generic PNG,
correct on the body it was drawn for and unconfirmed on the other 167. The
preview and the matrix print `unverified`, never a false `verified`.

When Muse lands a fitted file, the item entry names its rigs:

```ts
{ itemId: 'aegis-helm', rigs: ['human-athletic-masculine', 'celestial-athletic-feminine'] }
```

An item with a rig list that does not include the selected rig is reported as
`incompatible` by the preview, not drawn on that body.

## 5. Per-rig compatibility records: 168

`server/content/rigcompat.ts` answers the same questions for every rig: 14
species × 4 builds × 3 presentations, grouped as **56 species-build pairs**.

Each record carries the depth split, the body stations, the canonical look, the
occlusion masks and the verified items (none today).

| Depth component | Stations |
| --- | --- |
| back | rear-accessory, back, rear-hair |
| front | base, skin, under, legs, chest, waist, shoulders, arms, gloves, neck, face, eyes, brows, front-hair, head, facial-accessory, weapon-front, effects, aura |

The split sits on `base`: 3 stations behind, 19 in front. Every station appears
exactly once. A rig may override its split when its art needs to; no rig does.

## 6. Anatomy gates: 12 pass, 45 fail

The reference body is `bases/human-<build>-<presentation>.png`. The twelve human
bases pass as their own reference. The 45 non-human bases drift past 4 px: Vaelin
is 6 to 11 px wider, Veyra's head is 67 px wider, Demonborn and Beastkin stand
off the seam. The measurements and coordinates are in
[validation-report.md](validation-report.md). No fitted item is verified, so no
rig can claim compatibility yet.
