# Avatar art

Layered character art for the avatar card. Every file here is optional: when one
is missing the card hides that layer and falls back to what is underneath, so the
game renders with or without this folder.

## Art direction (canon, World Bible §7b)

Grounded anime cel — Naruto base, Dragon Ball Super energy. Bold cel shading,
clean strong linework, expressive large eyes, practical dark outfits with ONE
vivid accent colour per character, and ONE glowing element (aura, weapon edge,
halo, wisps). Grounded first, heroic second. Species features must read instantly
at 38px. The mix-demonborn proof is the reference: dark crimson practical armour,
horns and tail unmistakable, red aura along the blade only. Original characters
only. Never a named character, costume or design from an existing anime.

## Provenance

- Batch 22 ships **no binary files**. Every path below is expected but not yet
  drawn, so every layer falls back today (base -> sigil).
- **GENERATED — Dec 11, 2026 (Muse, owner-approved push), on top of Batch 22:**
  all 14 species bases below are AI-generated in the locked "Grounded anime cel"
  direction (World Bible §7b), then chroma-keyed to transparent PNGs by
  `avatar-key.py`. Generated files (renamed to the Batch 22 build paths the
  view actually uses; defaults: Deepstone stocky, Moonhowl broad, all others
  athletic): `bases/human-athletic.png`, `bases/vaelin-athletic.png`,
  `bases/veyra-athletic.png`, `bases/demonborn-athletic.png`,
  `bases/seraphim-athletic.png`, `bases/nightblood-athletic.png`,
  `bases/moonhowl-broad.png`, `bases/sylvan-athletic.png`,
  `bases/deepstone-stocky.png`, `bases/beastkin-athletic.png`,
  `bases/synthetic-athletic.png`, `bases/revenant-athletic.png`,
  `bases/umbral-athletic.png`, `bases/celestial-athletic.png`. Each base
  shows the species in a plain dark training outfit (no armour, no weapons) so
  equipment layers read on top. Also generated in this push: both species
  features (`features/vaelin-war-markings.png`, `features/veyra-mind-wisps.png`)
  and the first 2 equipment layers (`equipment/weapon-scrap-sword.png`,
  `equipment/weapon-apprentice-staff.png`, placed by `avatar-place.py` at the
  right hand). **Itch AI disclosure note:** the itch page currently says
  "No generative AI was used" on the owner's hand-made-art call; these generated
  files are recorded here and the disclosure needs the owner's decision before
  it is re-stated anywhere.
- **GENERATED — Dec 11, 2026 (Muse), Batch 21 slice equipment completed:**
  8 more equipment layers, AI-generated in the same locked direction,
  chroma-keyed and placed by `avatar-place.py`, each verified composited over
  `bases/human-athletic.png`: `equipment/weapon-pulse-pistol.png` (right
  hand), `equipment/head-frontier-cap.png`, `equipment/chest-frontier-vest.png`,
  `equipment/legs-frontier-greaves.png`, `equipment/hands-frontier-gloves.png`
  (single glove mirrored to both hands), `equipment/feet-frontier-boots.png`
  (single boot mirrored to both feet), `equipment/head-aegis-helm.png`,
  `equipment/chest-aegis-plate.png`. The itch AI disclosure note above still
  applies: the disclosure decision is the owner's.
- **GENERATED — Dec 11, 2026 (Muse), next 12 item assets (all weapons):**
  12 more equipment layers, AI-generated in the same locked direction,
  chroma-keyed and placed by `avatar-place.py`, each verified composited over
  `bases/human-athletic.png` on the game's dark background:
  `equipment/weapon-hunter-knife.png`, `equipment/weapon-iron-gauntlet.png`,
  `equipment/weapon-bamboo-spear.png`, `equipment/weapon-chakra-kunai.png`,
  `equipment/weapon-vibro-blade.png`, `equipment/weapon-arc-runner-rifle.png`,
  `equipment/weapon-spirit-katana.png`, `equipment/weapon-thunder-wraps.png`
  (single wrap mirrored to both hands), `equipment/weapon-void-scythe.png`,
  `equipment/weapon-wrecker-hook.png`, `equipment/weapon-grafting-lancet.png`,
  `equipment/weapon-starfall-glaive.png`. The itch AI disclosure note above
  still applies: the disclosure decision is the owner's.
- **GENERATED — Dec 11, 2026 (Muse), next 12 item assets (weapons finished,
  armour sets begun):** 12 more equipment layers, AI-generated in the same
  locked direction, chroma-keyed and placed by `avatar-place.py`, each
  verified composited over `bases/human-athletic.png` on the game's dark
  background: `equipment/weapon-singularity-orb.png` (floats at the right
  hand), `equipment/weapon-eternity-edge.png`, `equipment/legs-aegis-greaves.png`,
  `equipment/hands-aegis-gauntlets.png` (single gauntlet mirrored to both
  hands), `equipment/feet-aegis-boots.png` (single boot mirrored to both
  feet), `equipment/chest-spirit-weave-robe.png`,
  `equipment/head-spirit-weave-hood.png` (face opening cut transparent so
  the face shows), `equipment/legs-spirit-weave-leggings.png`,
  `equipment/hands-spirit-weave-wraps.png` (single wrap mirrored),
  `equipment/feet-spirit-weave-sandals.png` (single sandal mirrored),
  `equipment/chest-void-mantle.png`, `equipment/head-void-crown.png`
  (brightened so it reads against dark hair). The itch AI disclosure note
  above still applies: the disclosure decision is the owner's.
- **GENERATED — Dec 11, 2026 (Muse), final 10 worn item assets (void set
  completed, eternity set, Season 1 pair):** 10 more equipment layers,
  AI-generated in the same locked direction, chroma-keyed and placed by
  `avatar-place.py`, each verified composited over
  `bases/human-athletic.png` on the game's dark background:
  `equipment/feet-void-treads.png` (single boot mirrored to both feet,
  brightened so the violet reads against the dark outfit),
  `equipment/legs-void-leggings.png`,
  `equipment/hands-void-gauntlets.png` (single gauntlet mirrored, brightened),
  `equipment/chest-eternity-plate.png`, `equipment/head-eternity-halo.png`
  (ring of light above the head), `equipment/legs-eternity-greaves.png`,
  `equipment/hands-eternity-gauntlets.png` (single gauntlet mirrored),
  `equipment/feet-eternity-sabatons.png` (single boot mirrored),
  `equipment/weapon-ember-archive-blade.png` (brightened; ember edge),
  `equipment/chest-cinder-fox-mantle.png` (brightened). All 44 worn layers
  now exist; the 13 chip icons remain. The itch AI disclosure note above
  still applies: the disclosure decision is the owner's.
- **GENERATED — Dec 11, 2026 (Muse), all 13 chip icons (ring/amulet/relic):**
  AI-generated in the same locked direction, chroma-keyed, centred at ~70% of
  a 512x512 transparent canvas, each verified on the game's dark background
  at full size and shrunk to 48px: `equipment/chip-copper-band.png`,
  `equipment/chip-aether-pendant.png`, `equipment/chip-hunter-tag.png`,
  `equipment/chip-sage-beads.png`, `equipment/chip-void-signet.png`
  (brightened so the dark ring reads on the dark plate),
  `equipment/chip-echo-relic.png`, `equipment/chip-ashen-heart.png`,
  `equipment/chip-ledger-lantern.png`, `equipment/chip-hollow-bell.png`,
  `equipment/chip-null-relic.png`, `equipment/chip-eternity-relic.png`,
  `equipment/chip-solar-eclipse-signet.png`,
  `equipment/chip-archivists-oath.png`. All 57 item assets now exist
  (44 worn + 13 chips). The itch AI disclosure note above still applies:
  the disclosure decision is the owner's.
- **GENERATED — Dec 11, 2026 (Muse), all 24 customization layers:**
  AI-generated in the same locked direction, chroma-keyed and placed on the
  512x512 canvas aligned to the human base (eyes centred ~(256,61), mouth
  ~(256,86), ears at the head sides, hair over the crown), each verified
  composited over `bases/human-athletic.png` on the game's dark background.
  Hair files are alpha silhouettes the client tints by hair colour (verified
  blonde/blue/violet): `custom/hair-short.png`, `custom/hair-long.png`,
  `custom/hair-tied.png`, `custom/hair-spiked.png`, `custom/hair-shaved.png`,
  `custom/hair-braided.png`, `custom/hair-wild.png`,
  `custom/hair-topknot.png`. Eyes: `custom/eyes-round.png`,
  `custom/eyes-sharp.png`, `custom/eyes-narrow.png`, `custom/eyes-wide.png`,
  `custom/eyes-glowing.png`, `custom/eyes-heterochromia.png`. Expressions:
  `custom/smile-smile.png`, `custom/smile-grin.png`,
  `custom/smile-serious.png`, `custom/smile-smirk.png`,
  `custom/smile-open.png`, `custom/smile-neutral.png`. Ears:
  `custom/ears-human.png`, `custom/ears-pointed.png`, `custom/ears-long.png`,
  `custom/ears-small.png`. All 24 customization layers now exist; only the
  42 remaining base builds are outstanding. The itch AI disclosure note
  above still applies: the disclosure decision is the owner's.
- **GENERATED — Dec 11, 2026 (Muse), slim build for all 14 species:**
  AI-generated in the same locked direction, each redrawn from its species'
  existing default base (same face, hair, skin, species features and plain
  dark training outfit; only the build is leaner), chroma-keyed to 512x512
  transparent PNGs, each verified on the game's dark background beside its
  default build: `bases/human-slim.png`, `bases/vaelin-slim.png`,
  `bases/veyra-slim.png`, `bases/demonborn-slim.png`,
  `bases/seraphim-slim.png`, `bases/nightblood-slim.png`,
  `bases/moonhowl-slim.png`, `bases/sylvan-slim.png`,
  `bases/deepstone-slim.png`, `bases/beastkin-slim.png`,
  `bases/synthetic-slim.png`, `bases/revenant-slim.png`,
  `bases/umbral-slim.png`, `bases/celestial-slim.png`. 28 of 56 base bodies
  now exist; 28 base builds (broad/stocky sets) remain outstanding. The itch
  AI disclosure note above still applies: the disclosure decision is the
  owner's.
- **GENERATED — Dec 11, 2026 (Muse), broad build for the 13 species missing
  it** (moonhowl-broad already existed as its default): AI-generated in the
  same locked direction, each redrawn from its species' existing default
  base (same face, hair, skin, species features and plain dark training
  outfit; only the build is broader — wider shoulders, heavier muscle),
  chroma-keyed to 512x512 transparent PNGs, each verified on the game's dark
  background beside its default build; five were regenerated for flaws
  (deepstone skin tone/chest gem, nightblood and sylvan hair colour,
  synthetic and celestial not broad enough): `bases/human-broad.png`,
  `bases/vaelin-broad.png`, `bases/veyra-broad.png`,
  `bases/demonborn-broad.png`, `bases/seraphim-broad.png`,
  `bases/nightblood-broad.png`, `bases/sylvan-broad.png`,
  `bases/deepstone-broad.png`, `bases/beastkin-broad.png`,
  `bases/synthetic-broad.png`, `bases/revenant-broad.png`,
  `bases/umbral-broad.png`, `bases/celestial-broad.png`. 41 of 56 base
  bodies now exist (124 of 139 manifest files); 15 base builds remain
  (stocky for 13 species, athletic for moonhowl and deepstone). The itch AI
  disclosure note above still applies: the disclosure decision is the
  owner's.
- **GENERATED — Dec 11, 2026 (Muse), final base builds — manifest
  complete:** AI-generated in the same locked direction, each redrawn from
  its species' existing default base (same face, hair, skin, species
  features and plain dark training outfit; only the build changes — stocky
  is shorter, compact and heavy-framed, athletic is the standard fit build),
  chroma-keyed to 512x512 transparent PNGs, each verified on the game's dark
  background beside its default and other builds; several were regenerated
  for flaws (beastkin muzzle/grey hair, nightblood aura colour, moonhowl
  hair/eyes, deepstone skin keying): `bases/human-stocky.png`,
  `bases/vaelin-stocky.png`, `bases/veyra-stocky.png`,
  `bases/demonborn-stocky.png`, `bases/seraphim-stocky.png`,
  `bases/nightblood-stocky.png`, `bases/moonhowl-stocky.png`,
  `bases/moonhowl-athletic.png`, `bases/sylvan-stocky.png`,
  `bases/beastkin-stocky.png`, `bases/synthetic-stocky.png`,
  `bases/revenant-stocky.png`, `bases/umbral-stocky.png`,
  `bases/celestial-stocky.png`, `bases/deepstone-athletic.png`. All 56 base
  bodies now exist — **the avatar art manifest is complete at 139 of 139
  files.** The itch AI disclosure note above still applies: the disclosure
  decision is the owner's.
- Expected files: 56 base bodies, 24 customization layers, 2 species features, 57 item assets (44 worn, 13 chips).
- Provenance for every asset, when it lands, is recorded here file by file.
  Do not commit generated or stock art under these names without changing
  this file.
- Never commit a placeholder and call it art. A path with no file is honest;
  a grey box claimed as a portrait is not.

## Layer order

base body (species + build) -> skin tone (tint masked to the base) -> behind
features -> ears -> eyes -> expression -> hair -> species body/front features ->
legs -> feet -> chest -> hands -> head -> weapon -> aura -> frame.

Occlusion: hair is drawn under the head slot, so an opaque helm covers it. Skin
tone is drawn before every equipment layer, so it never recolours gear. The
weapon draws after the hands, so the grip overlaps the hand. Ring, amulet and
relic never draw on the body; they are chips beside the name.

## Base bodies (56)

`bases/<species>-<build>.png`, one per species and build, 512x512 transparent PNG.

1. `bases/human-slim.png`
2. `bases/human-athletic.png`
3. `bases/human-broad.png`
4. `bases/human-stocky.png`
5. `bases/vaelin-slim.png`
6. `bases/vaelin-athletic.png`
7. `bases/vaelin-broad.png`
8. `bases/vaelin-stocky.png`
9. `bases/veyra-slim.png`
10. `bases/veyra-athletic.png`
11. `bases/veyra-broad.png`
12. `bases/veyra-stocky.png`
13. `bases/demonborn-slim.png`
14. `bases/demonborn-athletic.png`
15. `bases/demonborn-broad.png`
16. `bases/demonborn-stocky.png`
17. `bases/seraphim-slim.png`
18. `bases/seraphim-athletic.png`
19. `bases/seraphim-broad.png`
20. `bases/seraphim-stocky.png`
21. `bases/nightblood-slim.png`
22. `bases/nightblood-athletic.png`
23. `bases/nightblood-broad.png`
24. `bases/nightblood-stocky.png`
25. `bases/moonhowl-slim.png`
26. `bases/moonhowl-athletic.png`
27. `bases/moonhowl-broad.png`
28. `bases/moonhowl-stocky.png`
29. `bases/sylvan-slim.png`
30. `bases/sylvan-athletic.png`
31. `bases/sylvan-broad.png`
32. `bases/sylvan-stocky.png`
33. `bases/deepstone-slim.png`
34. `bases/deepstone-athletic.png`
35. `bases/deepstone-broad.png`
36. `bases/deepstone-stocky.png`
37. `bases/beastkin-slim.png`
38. `bases/beastkin-athletic.png`
39. `bases/beastkin-broad.png`
40. `bases/beastkin-stocky.png`
41. `bases/synthetic-slim.png`
42. `bases/synthetic-athletic.png`
43. `bases/synthetic-broad.png`
44. `bases/synthetic-stocky.png`
45. `bases/revenant-slim.png`
46. `bases/revenant-athletic.png`
47. `bases/revenant-broad.png`
48. `bases/revenant-stocky.png`
49. `bases/umbral-slim.png`
50. `bases/umbral-athletic.png`
51. `bases/umbral-broad.png`
52. `bases/umbral-stocky.png`
53. `bases/celestial-slim.png`
54. `bases/celestial-athletic.png`
55. `bases/celestial-broad.png`
56. `bases/celestial-stocky.png`

## Customization layers (24)

Hair files are silhouettes the client tints with the chosen colour, so eight
colours need no extra files. Skin tone is a tint of the base file and has no file.

1. `custom/hair-short.png`
2. `custom/hair-long.png`
3. `custom/hair-tied.png`
4. `custom/hair-spiked.png`
5. `custom/hair-shaved.png`
6. `custom/hair-braided.png`
7. `custom/hair-wild.png`
8. `custom/hair-topknot.png`
9. `custom/eyes-round.png`
10. `custom/eyes-sharp.png`
11. `custom/eyes-narrow.png`
12. `custom/eyes-wide.png`
13. `custom/eyes-glowing.png`
14. `custom/eyes-heterochromia.png`
15. `custom/smile-smile.png`
16. `custom/smile-grin.png`
17. `custom/smile-serious.png`
18. `custom/smile-smirk.png`
19. `custom/smile-open.png`
20. `custom/smile-neutral.png`
21. `custom/ears-human.png`
22. `custom/ears-pointed.png`
23. `custom/ears-long.png`
24. `custom/ears-small.png`

## Species features (2)

1. `features/vaelin-war-markings.png`
2. `features/veyra-mind-wisps.png`

## Item assets (57)

Worn slots (`equipment/<slot>-<item-id>.png`), drawn in the slot they belong to:

1. `[object Object]`
2. `[object Object]`
3. `[object Object]`
4. `[object Object]`
5. `[object Object]`
6. `[object Object]`
7. `[object Object]`
8. `[object Object]`
9. `[object Object]`
10. `[object Object]`
11. `[object Object]`
12. `[object Object]`
13. `[object Object]`
14. `[object Object]`
15. `[object Object]`
16. `[object Object]`
17. `[object Object]`
18. `[object Object]`
19. `[object Object]`
20. `[object Object]`
21. `[object Object]`
22. `[object Object]`
23. `[object Object]`
24. `[object Object]`
25. `[object Object]`
26. `[object Object]`
27. `[object Object]`
28. `[object Object]`
29. `[object Object]`
30. `[object Object]`
31. `[object Object]`
32. `[object Object]`
33. `[object Object]`
34. `[object Object]`
35. `[object Object]`
36. `[object Object]`
37. `[object Object]`
38. `[object Object]`
39. `[object Object]`
40. `[object Object]`
41. `[object Object]`
42. `[object Object]`
43. `[object Object]`
44. `[object Object]`

Chips (`equipment/chip-<item-id>.png`), shown beside the name at md/lg:

1. `[object Object]`
2. `[object Object]`
3. `[object Object]`
4. `[object Object]`
5. `[object Object]`
6. `[object Object]`
7. `[object Object]`
8. `[object Object]`
9. `[object Object]`
10. `[object Object]`
11. `[object Object]`
12. `[object Object]`
13. `[object Object]`

Paths are relative to this folder. The server refuses any path that leaves the
tree (`validateContent()`), and the client draws them from `/art/avatar/<path>`.

- Creator overhaul Dec 12, 2026: human-athletic-{masculine,feminine,androgynous}.png blank-face presentation bases + skin masks (generated, magenta-keyed); eyes/smile layers rescaled/re-anchored to blank-face anchor.
- Creator overhaul: celestial-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: demonborn-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: seraphim-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: nightblood-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: moonhowl-broad-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: deepstone-stocky-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: vaelin-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: sylvan-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: beastkin-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: synthetic-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: revenant-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: umbral-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: veyra-athletic-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed). All 14 species default-build presentation sets complete.
- Creator overhaul: human-slim-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: human-broad-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: human-stocky-{masculine,feminine,androgynous} blank-face bases + skin masks (generated). Human all 4 builds complete.
- Creator overhaul: celestial-slim-{masculine,feminine,androgynous} blank-face bases + skin masks (generated, magenta-keyed).
- Creator overhaul: celestial-broad-{masculine,feminine,androgynous} blank-face bases + skin masks (generated).
- Bodysuit base (Jawanza Dec 12, supersedes training outfit; feminine gear/assets sexier direction): human-athletic-{masculine,feminine,androgynous} blank mannequin bases + masks (generated).
- Bodysuit base: celestial-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Equipment fit feminine variants (fitted alluring): chest-eternity-plate-feminine, chest-frontier-vest-feminine (generated).
- Bodysuit base: demonborn-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: seraphim-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: nightblood-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: moonhowl-broad-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: deepstone-stocky-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: vaelin-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: sylvan-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: beastkin-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: synthetic-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: revenant-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: umbral-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: veyra-athletic-{masculine,feminine,androgynous} blank mannequin + masks (generated). ALL 14 species default-build bodysuit bases complete.
- Bodysuit base: human-slim-{masculine,feminine,androgynous} blank mannequin + masks (generated).
- Bodysuit base: human-broad-{masculine,feminine,androgynous} blank mannequin + masks (generated).

- celestial-athletic-masculine.png + skinmask: bodysuit repair Dec 12, generated reference-driven, replaces training outfit.

- celestial-athletic-feminine.png + skinmask: bodysuit repair Dec 13 generated.

- sylvan-athletic-feminine.png + skinmask: dark bodysuit repair Dec 13 generated.

- human-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- human-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- human-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Human 12/12 rigs complete.

- celestial-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- celestial-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- celestial-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- celestial-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- celestial-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- celestial-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- celestial-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- celestial-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- celestial-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated (boots baked, regen candidate).

- demonborn-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- demonborn-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- demonborn-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- demonborn-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- demonborn-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- demonborn-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- demonborn-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- demonborn-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- demonborn-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated.

- seraphim-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- seraphim-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- seraphim-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- seraphim-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- custom/*.png re-anchored Dec 13: eyes center y36, smile y54, hair width 54-72 (was 116) to measured human head x231-280 y1-66.

- seraphim-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- seraphim-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- seraphim-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- seraphim-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- seraphim-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Seraphim 12/12.

- nightblood-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- nightblood-slim-feminine.png + skinmask: bodysuit Dec 13 generated (v2 blank face).

- nightblood-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- nightblood-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- nightblood-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- nightblood-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- nightblood-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- nightblood-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- nightblood-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Nightblood 12/12.

- sylvan-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- sylvan-slim-feminine.png + skinmask: bodysuit Dec 13 generated.
- sylvan-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- sylvan-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- sylvan-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- sylvan-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- sylvan-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- sylvan-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- sylvan-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Sylvan 12/12.

- beastkin-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- beastkin-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- beastkin-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- beastkin-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- beastkin-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- beastkin-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- beastkin-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- beastkin-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- beastkin-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated.

- vaelin-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- vaelin-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- vaelin-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- vaelin-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- vaelin-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- vaelin-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- vaelin-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- vaelin-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- vaelin-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- vaelin-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Vaelin 12/12.

- deepstone-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- deepstone-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- deepstone-slim-androgynous.png + skinmask: bodysuit Dec 13 generated. Deepstone slim trio complete.

- deepstone-athletic-masculine.png + skinmask: bodysuit Dec 13 generated.

- deepstone-athletic-feminine.png + skinmask: bodysuit Dec 13 generated.

- deepstone-athletic-androgynous.png + skinmask: bodysuit Dec 13 generated.

- deepstone-broad-masculine.png + skinmask: bodysuit Dec 13 generated.
- deepstone-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- deepstone-broad-androgynous.png + skinmask: bodysuit Dec 13 generated. Deepstone 12/12.

- moonhowl-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-slim-androgynous.png + skinmask: bodysuit Dec 13 generated. Moonhowl slim trio complete.

- moonhowl-athletic-masculine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-athletic-feminine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-athletic-androgynous.png + skinmask: bodysuit Dec 13 generated. Moonhowl athletic trio complete.

- moonhowl-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Moonhowl 12/12.

- veyra-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- veyra-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- veyra-slim-androgynous.png + skinmask: bodysuit Dec 13 generated. Veyra slim trio complete.

- veyra-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- veyra-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- veyra-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- veyra-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- veyra-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- veyra-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Veyra 12/12.

- synthetic-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- moonhowl-broad-{feminine,masculine,androgynous}-skinmask.png: regenerated Dec 13 (prior masks were all-transparent / shading-lines only); segmented from the committed bases — face/arms/legs white, fur shoulder caps, ears, tail and bodysuit excluded, overlay-verified.

- synthetic-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- {beastkin-athletic-feminine,deepstone-stocky-androgynous,demonborn-athletic-masculine,nightblood-athletic-androgynous,sylvan-athletic-androgynous,vaelin-athletic-masculine,veyra-athletic-androgynous}-skinmask.png: regenerated Dec 13 (prior masks blank); segmented from committed bases by skin lightness/saturation, small components (aura/orb/wreath fragments) removed, overlay-verified; bodysuit, tails and aura excluded.

- synthetic-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- synthetic-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- synthetic-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- synthetic-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- synthetic-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- synthetic-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- synthetic-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Synthetic 12/12.

- revenant-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- revenant-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- revenant-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- revenant-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- revenant-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- revenant-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- revenant-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- revenant-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- revenant-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Revenant 12/12.

- umbral-slim-masculine.png + skinmask: bodysuit Dec 13 generated.

- umbral-slim-feminine.png + skinmask: bodysuit Dec 13 generated.

- umbral-slim-androgynous.png + skinmask: bodysuit Dec 13 generated.

- umbral-broad-masculine.png + skinmask: bodysuit Dec 13 generated.

- umbral-broad-feminine.png + skinmask: bodysuit Dec 13 generated.

- umbral-broad-androgynous.png + skinmask: bodysuit Dec 13 generated.

- umbral-stocky-masculine.png + skinmask: bodysuit Dec 13 generated.

- umbral-stocky-feminine.png + skinmask: bodysuit Dec 13 generated.

- umbral-stocky-androgynous.png + skinmask: bodysuit Dec 13 generated. Umbral 12/12. ALL 168 rigs drawn.

- celestial-stocky-androgynous.png regenerated Dec 13 (boots removed, bare feet).

- Blank skinmasks regenerated Dec 13: seraphim athletic masculine, umbral athletic androgynous, umbral stocky masculine.

- chest-aegis-plate-feminine.png: fitted feminine variant Dec 13 generated.

- chest-void-mantle-feminine.png: fitted feminine variant Dec 13 generated.

- chest-spirit-weave-robe-feminine.png: fitted feminine variant Dec 13 generated.

- chest-cinder-fox-mantle-feminine.png: fitted feminine variant Dec 13 generated. All 6 chest feminine variants done.

- legs-eternity-greaves-feminine.png: fitted feminine variant Dec 13 generated.

- legs-aegis-greaves-feminine.png: fitted feminine variant Dec 13 generated.

- legs-frontier-greaves-feminine.png: fitted feminine variant Dec 13 generated.

- legs-spirit-weave-leggings-feminine.png: fitted feminine variant Dec 13 generated.

- legs-void-leggings-feminine.png: fitted feminine variant Dec 13 generated.

- hands-eternity-gauntlets-feminine.png: fitted feminine variant Dec 13 generated.

- hands-aegis-gauntlets-feminine.png: fitted feminine variant Dec 13 generated.

- hands-frontier-gloves-feminine.png: fitted feminine variant Dec 13 generated.

- hands-spirit-weave-wraps-feminine.png: fitted feminine variant Dec 13 generated.

- hands-void-gauntlets-feminine.png: fitted feminine variant Dec 13 generated.

- feet-eternity-sabatons-feminine.png: fitted feminine variant Dec 13 generated.

- feet-aegis-boots-feminine.png: fitted feminine variant Dec 13 generated.

- feet-frontier-boots-feminine.png: fitted feminine variant Dec 13 generated.

- feet-spirit-weave-sandals-feminine.png: fitted feminine variant Dec 13 generated.

- feet-void-treads-feminine.png: fitted feminine variant Dec 13 generated.

- head-eternity-halo-feminine.png: fitted feminine variant Dec 13 generated.

- head-aegis-helm-feminine.png: fitted feminine variant Dec 13 generated.

- head-frontier-cap-feminine.png: fitted feminine variant Dec 13 generated.

- head-spirit-weave-hood-feminine.png: fitted feminine variant Dec 13 generated.

- head-void-crown-feminine.png: fitted feminine variant Dec 13 generated.
