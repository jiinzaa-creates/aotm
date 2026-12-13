# Alignment guide

How to place one drawing on the 512 square so it lines up with every other layer.

## 1. Open the overlay

Admin → Paperdoll → Card. The overlay draws:

- the seam at x = 256, green dashed;
- the ground line at y = 512, gold;
- all eighteen region boxes, blue, named;
- the body anchor points, pink dots, each with its name on hover.

Switch layers on and off on the right. A hidden layer is listed with the layer
that hid it, so a helm that covers hair is visible as a decision, not a mystery.

## 2. Place the base first

Draw the body against the reference, not against the previous file. The reference
is `bases/human-<build>-<presentation>.png`; the human set is complete, so every
rig has one. The Batch 48 gate measures head, shoulders, waist and hips against
it, and allows 4 px of drift. Check:

- the crown touches the top of the `hair` box, within 4 px of the reference;
- the chin sits on the bottom of the `head` box;
- the shoulder line sits inside `shoulders`, within 4 px;
- the knees sit inside `knees`;
- the soles stand on y = 512, within 4 px.

A drawing that is 6 px wider than the reference fails. That is a measurement, not
a style opinion; redraw it or prove the reference is wrong.

## 3. Check the bounds the gate uses

- the drawing is inside x = 256 ± 215 (the body band);
- the topmost pixel is at or above the bottom of the head box;
- the bottom pixel is at or below the top of the knees box;
- no row or column edge is fully opaque.

A wing may leave the shoulders; it may not leave the band. The Seraphim stocky
base is the widest shipped file and sits inside the band at 59–451 px.

## 4. Place the face

Eyes sit in `eyes`, brows in `brows`, the nose in `nose`, the mouth in `mouth`.
The face is drawn blank on the base: eyes, brows and expression are separate
picks, so a base must not carry a drawn face. A base with a face stacks two
faces and is a defect.

## 5. Place worn art

Draw the piece on the rig you are targeting, then name that rig in the item's
paperdoll entry. A chest piece aligns to `shoulders`, `waist` and `hips`. Gloves
align to `hands`, boots to `ankles` and `feet`. A weapon aligns to the right hand
column: x from the seam to the edge, y from the wrist to the toes. A weapon is
scaled whole, never stretched point by point.

## 6. Rear parts

A cloak, rear hair or back-slung weapon is drawn on the back station and must sit
behind the body. Draw the rear part first, then the front part; do not merge them
into one file.

## 7. Species nudges

If a species' art needs a region moved, add a measured nudge to
`SPECIES_RIG_OVERRIDES` in `server/content/rigs.ts`:

```ts
export const SPECIES_RIG_OVERRIDES = {
  vaelin: { shoulders: { w: 210 } },
};
```

The override is checked at boot and shown in the preview. Do not move a station
to hide a drawing that is simply misplaced; redraw the file.

## 8. Approve with the gate

Run `node scripts/paperdoll-preflight.mjs`. A defect names the file, the code and
the exact `x, y, w, h` it measured. Fix the file, not the gate.

A base also needs `proofs/<rig-id>.png`, the drawing it was extracted from. The
fidelity gate counts the changed pixels; more than 1024 fails. A rectangular cut
(two straight edges of 48 px meeting at a corner) fails. Warping, stretching or
filling the proof to meet the gate is not a fix: it is the defect hidden.
