# Facial specification

The face is a stack, not a painted mask. A base carries a blank head; the eyes,
brows, ears and expression are separate picks, so a player can change a face
without a new body.

## Face regions

| Region | Purpose | Anchor source |
| --- | --- | --- |
| head | the skull and jaw | ears width, crown to chin |
| eyes | the eye pair | 38–48% of head height |
| brows | the brow pair | 30–38% of head height |
| nose | the nose | 50–68% of head height |
| mouth | the mouth and the expression layer | 68–80% of head height |
| ears | the ear pair | the ear station |
| hair | the front hair mass | above the brows |
| horns | horns and a crown | one band above the crown |

The eight face regions are a subset of the eighteen in
[rig-spec.md](rig-spec.md), measured on the same square.

## Draw order over the face

```
neck → face (ears) → eyes → brows → front-hair → head (helm) → facial-accessory
```

`face` carries the ears and the expression. Eyes draw above the face, brows above
the eyes, the front hair above the brows, and a helm above the hair.

## Picks

| Pick | Options | Files |
| --- | --- | --- |
| eyes | round, sharp, narrow, wide, glowing, heterochromia | 6 |
| expression | smile, grin, serious, smirk, open, neutral | 6 |
| ears | human, pointed, long, small | 4 |
| hair style | short, long, tied, spiked, shaved, braided, wild, topknot | 8 |

Hair colour is a tint on a mask, not a file: eight styles × eight colours would
be 64 files for 8 drawings. The tint is a server-owned colour, never a player
path.

## Occlusion

- A helm declares `hidesHair` and hides `front-hair` and `rear-hair`.
- A full hood declares `hidesFace` and hides `face` (ears and expression), `eyes`
  and `brows`.
- The eternity halo declares `hidesHair: false`: it sits above the hair.
- A hidden layer is reported, not deleted, so the preview can name the cover.

## Fitted face files

A pick may name a presentation variant before the plain file:

```
custom/eyes-sharp-feminine.png   (tried first)
custom/eyes-sharp.png            (fallback)
```

Every pick currently ships one plain file. No presentation variant exists, so the
fallback is the drawing every card shows. This is a known gap, not an error: the
card walks the candidate list and hides only when all fail.

## Reading at 38 px

The sm card crops to head and shoulders at 2.9×. A face must read there:

- two eyes, not a shape;
- a mouth, not a smudge;
- a hair silhouette that names the style;
- no detail that turns into noise under 40 px.

## What a base must not carry

A drawn face. The base is blank from the crown to the chin. A base with painted
eyes stacks a second face under the pick and is a defect. The legacy
pre-Batch-38 base is the one exception: when it loads, the card hides the eyes
and expression so two faces never stack.
