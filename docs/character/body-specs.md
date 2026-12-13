# Body specs

Every rig shares one canvas, one seam and one ground line. A base drawn to any
other grid cannot be composited.

## The square

| Property | Value |
| --- | --- |
| Canvas | 512 × 512 px |
| Centreline | x = 256 (the seam every symmetric region is measured against) |
| Baseline | y = 512 (the soles stand on it) |
| Colour | RGBA, 8-bit, no interlacing |
| Background | transparent |
| Max drawn size | less than the full square — a full-bleed file cannot composite |

## Bodies: 4 builds × 3 presentations

Builds: `slim`, `athletic`, `broad`, `stocky`.
Presentations: `masculine`, `feminine`, `androgynous`.

A presentation moves three widths and the head only. Vertical stations do not
move, so a helm stays on the crown and a belt stays on the waist.

| Presentation | Shoulders | Waist | Hips | Head | Body scale |
| --- | --- | --- | --- | --- | --- |
| masculine | ×1.00 | ×1.00 | ×1.00 | ×1.00 | ×1.000 |
| feminine | ×0.92 | ×0.82 | ×1.08 | ×0.98 | ×0.970 |
| androgynous | ×0.96 | ×0.91 | ×1.04 | ×0.99 | ×0.985 |

Build frames, in fractions of the square width:

| Build | Head | Shoulders | Waist | Hips | Knees | Ankles | Toes | Weapon scale |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| slim | 0.100 | 0.300 | 0.200 | 0.240 | 0.180 | 0.130 | 0.160 | 0.960 |
| athletic | 0.110 | 0.400 | 0.260 | 0.310 | 0.220 | 0.150 | 0.180 | 1.000 |
| broad | 0.115 | 0.520 | 0.300 | 0.360 | 0.250 | 0.170 | 0.200 | 1.050 |
| stocky | 0.120 | 0.460 | 0.400 | 0.440 | 0.280 | 0.190 | 0.220 | 1.070 |

## Vertical stations

Fraction of the square, y down. These do not change with build or presentation.

| Station | y |
| --- | --- |
| crown | 0.105 |
| ears | 0.175 |
| chin | 0.245 |
| shoulders | 0.315 |
| waist | 0.465 |
| hips | 0.555 |
| wrists | 0.615 |
| fingers | 0.695 |
| knees | 0.715 |
| ankles | 0.865 |
| toes | 0.925 |

## Example: human, athletic, masculine

Measured from the registry. Use these numbers when drawing that base.

| Region | x | y | w | h |
| --- | --- | --- | --- | --- |
| head | 228 | 54 | 56 | 71 |
| eyes | 239 | 81 | 34 | 7 |
| brows | 238 | 75 | 36 | 6 |
| nose | 249 | 90 | 14 | 12 |
| mouth | 246 | 102 | 20 | 9 |
| ears | 228 | 82 | 56 | 18 |
| hair | 225 | 42 | 62 | 33 |
| horns | 227 | 14 | 58 | 46 |
| neck | 242 | 125 | 28 | 36 |
| shoulders | 154 | 151 | 204 | 36 |
| waist | 189 | 224 | 134 | 44 |
| hips | 177 | 266 | 158 | 44 |
| hands | 128 | 309 | 256 | 63 |
| knees | 200 | 346 | 112 | 42 |
| ankles | 218 | 431 | 76 | 24 |
| feet | 210 | 443 | 92 | 55 |
| weapon | 256 | 275 | 240 | 199 |
| back | 211 | 54 | 90 | 230 |

## Rules the boot check enforces

- 168 rigs exactly: 14 species × 4 builds × 3 presentations.
- One 512 square, centreline 256, baseline 512 per rig.
- All eighteen regions present, whole pixels, inside the square.
- Head above neck, neck above waist, waist above knees, knees above ankles.
- Waist narrower than shoulders.
- Eyes inside the head box.
- A species override names a real species and a real region.

A missing base file is not a boot error. The preflight gate reports it.
