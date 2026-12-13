# AOTM character art bible

This is the drawing law for the paperdoll. It describes how a body, a face and a
worn piece are drawn. It does not describe what exists today — see
[manifest.md](manifest.md) for the honest count.

## 1. Original art only

Every file is drawn for AOTM. No asset is copied, traced, recoloured or
downloaded from AdventureQuest Worlds, a game rip, a stock pack or a generator
output. A style may be studied; a file may not be reused. Reference boards are
notes, never a source layer.

## 2. Layered paperdoll discipline

A body is drawn once per rig, never stretched to fit another. Worn art is drawn
per station and per rig. If a piece is not drawn for a rig, it is reported
`unverified` — it is not warped, scaled or squeezed to look right.

The one allowed transform is a whole-body mesh warp between measured bodies, and
only for a file that has no fitted variant. A warp never replaces a missing rig.
It is a bridge, not a drawing.

## 3. One square, one seam

512 × 512, transparent, centreline x = 256, ground y = 512. The figure stands on
the baseline and is centred on the seam. Symmetry is the default; a shoulder, a
knee and a boot are mirrored unless the pose says otherwise.

## 4. Silhouette first

At 38 px the card crops to head and shoulders. The silhouette must read at that
size: a clear crown, a neck, a shoulder line and a hair shape. Detail that only
reads at 148 px is added after the silhouette works.

## 5. Line and light

- One deliberate line weight per piece, dark, not black.
- Light from the upper left, one shadow mass, one highlight.
- No soft airbrush haze, no photographic texture, no gradient mesh.
- A metal reads by edge and reflection, not by a grey fill.
- Cloth reads by fold direction, not by noise.

## 6. Palette

Each species has a two-colour palette. Cloth and skin may use it; line art stays
dark. A skin tone is a masked tint, so a base is drawn in neutral values and the
mask carries the tone. A worn piece may carry its own colours and must stay
readable on every skin tone and every species palette.

## 7. Species anatomy

Anatomy is drawn into the base, not added as a sticker: ears, horns, a tail, a
wing, fur or markings belong to the species silhouette. A feature that sits
behind the body is drawn on the back station; one that sits in front is drawn on
effects. A feature with no file is listed with a null path and draws nothing.

## 8. Occlusion is drawn and declared

A helm that covers hair is drawn over the hair and declares `hidesHair`. A hood
that covers the face declares `hidesFace`. A halo sits above the hair and hides
nothing. If the drawing and the declaration disagree, the declaration is wrong.

## 9. Rear and front

Rear hair, a cloak and a back-slung weapon are separate drawings on separate
stations. One flat item layer per slot is not enough for a cloak. If a piece has
a rear part, it is drawn twice: back station and front station.

## 10. Masks

A skin mask is a white silhouette of the skin area only, on transparent, with no
feather wider than 2 px. A blank mask is a defect, not a style choice. A mask
never covers cloth, hair or line.

## 11. What never ships

- A base that fills the whole square.
- A file with no alpha channel.
- A drawing outside the body band around the seam.
- A blank skin mask.
- A file named for a rig that does not exist.
- A generic file relabelled as a fitted one.
