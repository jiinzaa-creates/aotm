# Rendering implementation

One card, one stack, one order. This page describes how a character is drawn and
what changed in Batch 47, with the Batch 48 measurement in the preview.

## The stack

`shared/paperdoll.ts` holds the only draw order:

```
rear-accessory, back, rear-hair, base, skin, under, legs, chest, waist,
shoulders, arms, gloves, neck, face, eyes, brows, front-hair, head,
facial-accessory, weapon-front, effects, aura
```

`composePaperdoll(layers)` sorts by that order, keeps insertion order inside one
station, and applies occlusion:

- a visible `head` layer with `hidesHair` hides `rear-hair` and `front-hair`;
- a visible `head` layer with `hidesFace` hides `face`, `eyes` and `brows`;
- a hidden layer never hides another;
- hidden layers are returned with `hidden` and `hiddenBy`, never dropped.

## Inputs

`AvatarCard` names the layers it has, then draws the result:

| Source | Station | Kind |
| --- | --- | --- |
| base art | base | base |
| skin mask | skin | skin |
| species feature, behind | back | feature |
| species feature, body | under | feature |
| species feature, front | effects | feature |
| ears, expression | face | ears / smile |
| eyes | eyes | eyes |
| hair | front-hair | hair |
| worn item | its metadata station | equipment |
| aura | aura | aura |

A worn item's station and occlusion come from `server/content/equipmentdoll.ts`
through the avatar view:
`layer`, `hidesHair`, `hidesFace`. An older payload without `layer` falls back to
the slot: weapon is `weapon-front`, hands `gloves`, feet and legs `legs`, head
`head`, otherwise `chest`.

## Surfaces

Every surface draws `AvatarCard`, so a look cannot differ between screens:

- creation (`CreationScreen`)
- the Mirror and the character sheet (`Character`, including equipment and
  inspection)
- profiles (`Social`, `Rankings`, `Arena`)
- the wardrobe (`Cosmetics`)
- guild rows (`Guild`)
- party, friends, ladders and mail rows

The payloads are unchanged: the avatar view is built server-side by
`server/game/avatar.ts` and is public, read-only and free of gold, ownership and
account ids. The wardrobe override still changes the look and never the stats.

## The preview

`GET /api/admin/paperdoll` (admin only) returns one report:

- `rig`: the selected rig with its regions and anchors;
- `avatar`: a synthetic view, built from the rig and the picks, never stored;
- `stack`: the composed layers with occlusion applied;
- `hidden`: what a helm or a hidden toggle covered, and by what;
- `contactSheet`: all 168 rigs with `baseExists`;
- `summary`: rigs, bases, missing, missing by species;
- `equipment` and `catalog`: the selected fits and the whole wardrobe;
- `gaps`: required stations the look leaves empty;
- `missing` and `incompatible` lists;
- `compatibility`: the Batch 48 record for the rig (depth, body stations,
  canonical look, occlusion masks);
- `gates`: the anatomy, fidelity, leak and mask results for one rig, with
  coordinates;
- `canonical`: the canonical look composed through `composeAvatar`;
- `gateSummary`, `occlusionGates` and `gateFailures`: the headline counts, the
  four occlusion mask declarations, and the failure report with `x, y, w, h`;
- `segments`: the Batch 49 split of the selected proof, with the layers, masks,
  diff map, measurements, gates and failure coordinates;
- `segmentSummary`: how many rigs have a proof and how many splits ran or passed;
- `compatibilityVerdict`: the record joined with the gates and the split, one
  PASS or FAIL with coordinate reasons and no approval override.

`GET /api/admin/paperdoll/matrix` returns the equipment matrix by slot.

The Admin screen's Paperdoll tab draws the preview with the same `AvatarCard`,
an SVG overlay of the regions and anchors, layer toggles, the contact sheet and
the matrix. It is a read: it writes nothing.

## Gates in the preview

The Gates tab shows the Batch 48 measurement for the selected rig:

- the protected-region table: reference width, proof width, drift, and the row
  and x where the widest run was measured;
- the anatomy status, the fidelity changed-pixel count, the rectangular cuts and
  the blank-mask flag;
- the compatibility record: back and front depth components, the body stations,
  the canonical look;
- the canonical composite: order, base layer, occlusion and gaps;
- the four occlusion mask declarations and whether each file is drawn;
- the failure report: every failure across the 168 rigs, capped, with `x, y`
  and the detail.

The same values come from `runPreflight`, so the screen and the command cannot
disagree. A measurement is read from the file on disk, cached by path and
modification time: a redrawn file is measured again on the next request.

## Fallback

- A base that fails to load shows the sigil, exactly as before.
- The legacy base is the second candidate; when it loads, the card hides the eyes
  and expression so two faces never stack.
- A face pick walks its fitted candidate first and hides only when all fail.
- A missing worn file drops that one layer. No placeholder is invented.

## Warp

Batch 45's mesh warp still runs for a file drawn on another body. It is not the
fix for a missing rig and it is not used to resize a body. A fitted file drawn
for the rig draws plain; a generic file warps from its source body.

The Batch 48 gates never warp. A proof is measured against the reference body as
it is drawn; a drift is reported, not compensated. Warping a proof to fit the
template would hide exactly the defect the gate exists to find.

## Performance

- The card composes from data: no image decode, no measurement pass.
- Warped layers are cached by file, body, slot and size.
- The sm card draws plain CSS art and skips the mesh.
- The preview reads the filesystem only on an admin request.
