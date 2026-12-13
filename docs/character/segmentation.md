# Segmentation extraction

Batch 49 adds `tools/segment-layers`: the tool that cuts one artist proof into
the armour, cloak, weapon and head layers, then judges the cut with the Batch 48
gates. It comes from Muse's gold evidence, which named what works — a
morph-close and fill-holes armour mask, the weapon split at the purple orb, the
cloak on the navy mask — and what still fails review: the shoulder occlusion,
the skin arms and the anatomy drift.

The tool does not draw, fill, morph, stretch or warp. It sorts the proof's own
pixels into named layers, writes them on the proof's own canvas and reports what
the gates measured. A split that fails is written anyway, so the artist can open
the exact file and see the exact pixel.

## Inputs

| Input | Meaning |
| --- | --- |
| proof | the artist's drawn proof, the same square the base will be |
| template | the reference body for the same build and presentation (`bases/human-<build>-<presentation>.png`) |
| rules | a JSON file that names each layer and the colours it owns |

The proof and the template must be the same square. A mismatch is refused before
any file is written: a resize would move every coordinate, and the report would
point at the wrong pixel.

## Rules

```json
{
  "layers": [
    { "id": "weapon", "match": { "hue": [255, 300], "sat": [0.25, 1] }, "depthSplit": { "axis": "y", "at": 300 } },
    { "id": "cloak", "match": { "hue": [210, 250], "sat": [0.2, 1], "light": [0.08, 0.7] }, "depth": "back" },
    { "id": "armour", "match": { "hue": [185, 208], "sat": [0.05, 0.55], "light": [0.2, 0.8] } },
    { "id": "head" }
  ]
}
```

- `hue` is degrees 0–360. A band may wrap: `[350, 10]` is red on both sides.
- `sat` and `light` are 0–1, inclusive.
- `region` limits a rule to a box, `{ "x", "y", "w", "h" }`, in art pixels.
- The first rule that matches a pixel owns it.
- `head` is the remainder: every drawn pixel no other rule claims. It cannot
  match a colour and cannot be depth-split.
- `depth: "back" | "front"` puts the whole layer behind or in front of the body
  and names the output `<id>-<depth>`.
- `depthSplit: { "axis": "x" | "y", "at": <pixel> }` splits one drawing into
  `<id>-back` and `<id>-front` on the operator's line. Pixels before the line are
  behind the body. This is how the purple orb splits: the operator says where the
  body crosses it, because a flat proof cannot know what is behind what.

The four named layers must each appear once. A layer that matches no pixel is
allowed — that piece is not in this proof. A rules file that cannot be applied is
an error, not a silent default.

## Outputs

```
out/segments/<rig>/
  layers/armour.png          masks/armour.png
  layers/cloak-back.png      masks/cloak-back.png
  layers/weapon-back.png     masks/weapon-back.png
  layers/weapon-front.png    masks/weapon-front.png
  layers/head.png            masks/head.png
  diff-map.png
  measurements.json
```

Every layer and mask is the proof's canvas. A pixel at `x 206, y 82` in the
proof is at `x 206, y 82` in the layer, in the mask, in the diff map and in the
report. Layer pixels are copied byte for byte: colour and alpha do not change.

`diff-map.png` is red where the recomposed layers differ from the proof. The
split is lossless, so it is transparent; a red pixel means the tool lost or moved
something, and the fidelity gate fails on it.

`measurements.json` carries the canvas, the four layers with pixel counts, share,
box and file names, the anatomy bands, the fidelity count and box, the leaks and
holes by layer, and every failure with `x`, `y`, `w` and `h`.

## Gates

The tool runs the Batch 48 gates on what it wrote:

| Gate | Measures |
| --- | --- |
| anatomy | proof against template: head, shoulders, waist and hips width, and the bounding box, 4 px limit |
| fidelity | proof against the recomposition: changed pixels, 1024 limit |
| leak | every mask: two straight edges of 48 px or more meeting at a corner |
| mask hole | every non-head mask: an enclosed transparent island of 32 px or more over body |

Two rules keep the gates honest for a layered drawing:

- The head is the base body, like a skin mask. It legitimately leaves clothing,
  eyes and mouths out, so it is not judged for holes.
- A piece in front legitimately cuts the piece behind it. The orb cuts the armour
  mask by design, so a hole counts only where the base body shows through and no
  other worn layer stands in front.

Anatomy is measured on the proof, not on a layer: a layer's mask is a piece, and
only the whole drawing has a body to protect.

## Run it

```
npm run art:segment -- --proof proofs/<rig>.png --template bases/human-<build>-<presentation>.png \
  --rules tools/segment-layers/rules.example.json --out out/segments/<rig>
```

Exit codes: `0` the gates pass, `1` the gates reject the split, `2` bad input.
The command prints each layer, the gate summary and every failure with its
coordinates. `--json` prints the measurements file instead. `--out` defaults to
`out/segments/<proof name>`; `out/` is ignored by git, and the tool refuses to
write anywhere under `web/public/art/`.

## In the preview

Admin → Paperdoll → Segmentation runs the same tool for the selected rig, on
its proof and its reference template, with the shipped rules file. It does not
write a file: the layers, the masks and the diff map travel to the browser as
data URLs built from the proof's own PNG bytes, so no split can land in the art
tree and no rig can load one by accident.

`GET /api/admin/paperdoll` now carries three more fields:

- `segments`: the selected rig's split — status `pass`, `fail` or `not-run`, the
  layer table with pixel counts, share and box, the anatomy bands, the fidelity
  count and diff box, the leaks and holes by layer, every failure with `x`, `y`,
  `w` and `h`, and the layer, mask and diff images;
- `segmentSummary`: how many of the 168 rigs have a proof, how many splits ran,
  and how many passed, failed or did not run;
- `compatibilityVerdict`: the rig's Batch 48 record joined with the gates and the
  split, with one PASS or FAIL and a reason list that keeps each coordinate.

A rig whose proof is not drawn is `not-run`, with a `proof-missing` reason at
`0,0` and the exact path an artist must draw. The extracted base is never used
as its own proof: the split would then measure the output of the step it is
meant to check.

### No approval override

There is no control and no route that marks a split approved. The verdict is
PASS only when the record is verified, every art gate passes and the split
passes. A failing split cannot be accepted on this screen: the only way to clear
it is a proof that passes.

## Tests

`tests/segmentation.test.ts` draws its own proofs and holds both answers:

- a clean proof splits into four layers, all five files per split, and passes;
- a proof 20% wider fails anatomy on every protected region, with pixels;
- a 52 × 60 armour block fails as a leak on the armour and the cloak;
- a 10 × 10 skin island fails as a hole in the armour mask;
- a weapon in front does not count as an armour hole;
- the orb splits on the line, and both halves hold every orb pixel;
- bad rules and a size mismatch are refused before a file is written;
- the command exits 0 on a clean split, 1 on a leak and 2 on bad rules;
- the tool refuses the art tree as an output.

`tests/segments.test.ts` holds the Batch 50 wiring:

- a drawn proof splits through the preview service, passes the gates and returns
  five layers with layer, mask and diff data URLs;
- a 20% wider proof fails anatomy with pixels and still shows every layer;
- a missing proof is `not-run`, with a `proof-missing` reason at `0,0` and the
  exact path, and no layer or image is invented;
- `human-athletic-masculine` is FAIL, every reason carries an integer `x` and
  `y`, and the verdict has no approval field;
- no POST or DELETE route names the paperdoll, so no override can be sent;
- the preview payload carries the split, the verdict and the summary.

No test asks the tool to repair a pixel, and no test writes into the repository.
