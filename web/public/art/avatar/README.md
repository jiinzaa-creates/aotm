# Avatar art

Layered character art for the avatar card. Every file here is optional: when one
is missing the card hides that layer and falls back to what is underneath, so the
game renders with or without this folder.

## Provenance

- Batch 21 ships **no binary files**. Every file listed below is expected but not
  yet drawn, so every layer falls back today (species base -> sigil).
- Provenance for every asset, when it lands: **hand-made** by the owner. The itch
  AI disclosure is "No". If a later batch generates any of these images, it must
  say so here, file by file, before the file is committed. Never mix generated art
  in silently with hand-made art.

## Expected files

512x512 transparent PNG, ink line and cel wash, colour held inside the species
palette.

Species bases (`bases/<species-id>.png`):

1. `bases/human.png`
2. `bases/vaelin.png`
3. `bases/veyra.png`

Species features (`features/<species-id>-<feature-id>.png`):

4. `features/vaelin-war-markings.png`
5. `features/veyra-mind-wisps.png`

Equipment layers (`equipment/<slot>-<item-slug>.png`):

6. `equipment/weapon-scrap-sword.png`
7. `equipment/weapon-apprentice-staff.png`
8. `equipment/weapon-pulse-pistol.png`
9. `equipment/head-frontier-cap.png`
10. `equipment/chest-frontier-vest.png`
11. `equipment/legs-frontier-greaves.png`
12. `equipment/hands-frontier-gloves.png`
13. `equipment/feet-frontier-boots.png`
14. `equipment/head-aegis-helm.png`
15. `equipment/chest-aegis-plate.png`

Paths are relative to this folder. The server refuses any path that leaves the
tree (`validateContent()`), and the client draws them from `/art/avatar/<path>`.

## Draw order

Species base, then species features with layer `behind`, then legs, feet, chest,
hands, head, then features with layer `body` or `front`, then the weapon, then
the aura ring. A hat therefore covers horns only where its art says so; nothing
here implements hidden occlusion rules.
