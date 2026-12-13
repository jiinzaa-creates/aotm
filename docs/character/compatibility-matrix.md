# Compatibility matrix

Three matrices: rig bases, equipment stations, and the rigs an item is verified
for. All counts are measured from the repository, not planned.

## 1. Rig bases: 57 of 168

`●` drawn, `·` missing. Columns: slim, athletic, broad, stocky, each with
masculine / feminine / androgynous.

| Species | slim m/f/a | athletic m/f/a | broad m/f/a | stocky m/f/a | drawn |
| --- | --- | --- | --- | --- | --- |
| human | ● ● ● | ● ● ● | ● ● ● | ● ● ● | 12/12 |
| celestial | ● ● ● | ● ● ● | ● ● ● | · · · | 9/12 |
| vaelin | · · · | ● ● ● | · · · | · · · | 3/12 |
| veyra | · · · | ● ● ● | · · · | · · · | 3/12 |
| demonborn | · · · | ● ● ● | · · · | · · · | 3/12 |
| seraphim | · · · | ● ● ● | · · · | · · · | 3/12 |
| nightblood | · · · | ● ● ● | · · · | · · · | 3/12 |
| moonhowl | · · · | · · · | ● ● ● | · · · | 3/12 |
| sylvan | · · · | ● ● ● | · · · | · · · | 3/12 |
| deepstone | · · · | · · · | · · · | ● ● ● | 3/12 |
| beastkin | · · · | ● ● ● | · · · | · · · | 3/12 |
| synthetic | · · · | ● ● ● | · · · | · · · | 3/12 |
| revenant | · · · | ● ● ● | · · · | · · · | 3/12 |
| umbral | · · · | ● ● ● | · · · | · · · | 3/12 |

Missing: **111 rig bases**. Ten species miss nine (every build except athletic),
moonhowl misses slim, athletic and stocky, deepstone misses slim, athletic and
broad, and celestial misses stocky. Human is the only complete species.

## 2. Skin masks

57 mask files exist. 46 contain pixels. 11 are a fully transparent 512 square:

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
| head | 5 | head | crown, ears, chin | head |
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
