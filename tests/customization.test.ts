/**
 * Character customization: hair, eyes, expression, ears, build and skin.
 *
 * These tests treat the look as a server contract, not a client choice. A
 * character with no stored row keeps its species default, a pick is checked
 * against the catalog and the species anatomy, and no look ever moves a stat or
 * a coin. The Mirror is free and unlimited, so two changes in a row both land.
 *
 * The art files are not shipped; every path is asserted to stay inside
 * `web/public/art/avatar/`, and a missing file is the card's fallback, not a
 * test failure.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { COSMETIC_BY_ID } from '../server/content/cosmetics.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { SPECIES, SPECIES_BY_ID } from '../server/content/species.ts';
import {
  CUSTOM_FIELD_DEFS,
  baseArtFor,
  customizationCatalog,
  customizationContentErrors,
  defaultCustomization,
  earsLocked,
  hairAnchorFor,
  legacyBaseArtFor,
  skinMaskFor,
} from '../server/content/customization.ts';
import { validateContent } from '../server/content/index.ts';
import { avatarFor, avatarsFor } from '../server/game/avatar.ts';
import { lookFor, setCustomization, storedLooks } from '../server/game/appearance.ts';
import { buyCosmetic, equipCosmetic, unequipCosmetic } from '../server/game/cosmetics.ts';
import { createCharacter } from '../server/game/creation.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { queryStats, resetProfiling } from '../server/profiling.ts';
import { randomUUID } from 'node:crypto';

const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);
/** Character names take letters only, so the tag drops digits. */
const TAG = (RUN.replace(/[^a-z]/g, '') + 'xyz').slice(0, 4);
const ART_PATH = /^[a-z0-9-]+\/[a-z0-9-]+\.png$/;
let seq = 0;

function seedCharacter(species = 'human', gold = 2_000): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-look-${RUN}-${seq}`;
  const charId = `c-look-${RUN}-${seq}`;
  const name = `Look ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, ?, 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    species,
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId, name };
}

function seedUser(id: string, name: string): void {
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
}

function equipItem(charId: string, templateId: string): void {
  const template = ITEM_BY_ID.get(templateId);
  assert.ok(template, `unknown template ${templateId}`);
  const id = randomUUID();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
    id,
    charId,
    JSON.stringify({ id, templateId, name: template.name, slot: template.slot }),
    templateId,
    template.slot,
    NOW,
  );
}

function codeOf(fn: () => void): string {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code ?? 'no_code';
  }
  return 'no_error';
}

test('a character with no stored row keeps its species default look', () => {
  const human = seedCharacter('human');
  const avatar = avatarFor(human.charId)!;
  const defaults = defaultCustomization('human');
  assert.equal(avatar.customization.hairStyle.id, defaults.hairStyle);
  assert.equal(avatar.customization.hairColor.id, defaults.hairColor);
  assert.equal(avatar.customization.eyes.id, defaults.eyes);
  assert.equal(avatar.customization.smile.id, defaults.smile);
  assert.equal(avatar.customization.ears.id, defaults.ears);
  assert.equal(avatar.customization.bodyShape.id, defaults.bodyShape);
  assert.equal(avatar.customization.skinTone.id, defaults.skinTone);
  assert.equal(avatar.customization.presentation.id, 'masculine', 'an existing look stays masculine');
  assert.equal(avatar.customization.auraStyle.id, 'none', 'no base aura is forced on');
  assert.equal(avatar.customization.auraColor.id, 'gold');
  assert.equal(avatar.aura.source, 'none');
  assert.equal(avatar.baseArt, 'bases/human-athletic-masculine.png');
  assert.equal(avatar.customization.baseFallbackArt, 'bases/human-athletic.png');
  assert.equal(avatar.customization.skinMask, 'bases/human-athletic-masculine-skinmask.png');
  assert.equal(avatar.customization.earsLocked, false);
  // No row was written to show a default.
  assert.deepEqual(storedLooks([human.charId]), new Map(), 'a default is not stored as a pick');

  // The two species whose base proportions differ get their own default build.
  const deepstone = seedCharacter('deepstone');
  assert.equal(avatarFor(deepstone.charId)!.baseArt, 'bases/deepstone-stocky-masculine.png');
  assert.equal(avatarFor(deepstone.charId)!.customization.bodyShape.id, 'stocky');
  const moonhowl = seedCharacter('moonhowl');
  assert.equal(avatarFor(moonhowl.charId)!.baseArt, 'bases/moonhowl-broad-masculine.png');
  assert.equal(avatarFor(moonhowl.charId)!.customization.bodyShape.id, 'broad');
});

test('an unknown field or option is refused with a 400, and nothing is stored', () => {
  const { charId } = seedCharacter('human');
  assert.equal(
    codeOf(() => setCustomization(charId, { hairStyle: 'mohawk' })),
    'bad_customization',
    'an unknown style id is refused',
  );
  assert.equal(
    codeOf(() => setCustomization(charId, { tattoo: 'dragon' })),
    'bad_customization',
    'an unknown field is refused',
  );
  assert.equal(
    codeOf(() => setCustomization(charId, { eyes: 7 as unknown as string })),
    'bad_customization',
    'a non-string value is refused',
  );
  assert.equal(
    codeOf(() => setCustomization(charId, 'hairStyle=long' as unknown as object)),
    'bad_customization',
    'a body that is not an object is refused',
  );
  for (const bad of [{ presentation: 'robot' }, { auraStyle: 'sparkles' }, { auraColor: 'beige' }]) {
    assert.equal(codeOf(() => setCustomization(charId, bad)), 'bad_customization', `${JSON.stringify(bad)} is refused`);
  }
  assert.deepEqual(storedLooks([charId]), new Map(), 'a refused pick writes no row');
});

test('a species that owns its ears refuses a conflicting pick', () => {
  const { charId } = seedCharacter('beastkin');
  const before = avatarFor(charId)!;
  assert.equal(before.customization.ears.id, 'pointed', 'beastkin ears are the species default');
  assert.equal(before.customization.earsLocked, true);

  assert.equal(
    codeOf(() => setCustomization(charId, { ears: 'human' })),
    'species_ears',
    'the species anatomy wins',
  );
  assert.deepEqual(storedLooks([charId]), new Map(), 'a refused pick stores nothing');
  assert.equal(avatarFor(charId)!.customization.ears.id, 'pointed', 'the refusal changes no look');

  // Picking the species' own ear shape again is allowed and harmless.
  setCustomization(charId, { ears: 'pointed' });
  assert.equal(avatarFor(charId)!.customization.ears.id, 'pointed');

  // A species without its own ears can choose any of the four.
  const human = seedCharacter('human');
  setCustomization(human.charId, { ears: 'long' });
  assert.equal(avatarFor(human.charId)!.customization.ears.id, 'long');
});

test('the Mirror round-trips every field and changes no stat', () => {
  const { charId } = seedCharacter('human');
  const before = loadCharacterOrThrow(charId);
  const pick = {
    hairStyle: 'braided',
    hairColor: 'violet',
    eyes: 'glowing',
    smile: 'grin',
    ears: 'pointed',
    bodyShape: 'slim',
    skinTone: 'deep',
    presentation: 'feminine',
    auraStyle: 'flames',
    auraColor: 'frost',
  };

  const view = setCustomization(charId, pick);
  assert.equal(view.hairStyle.id, 'braided');
  assert.equal(view.hairStyle.label, 'Braided');
  assert.equal(view.hairStyle.art, 'custom/hair-braided.png');
  assert.equal(view.hairColor.tint, '#7a4fb3', 'a hair colour is a tint, not a file');
  assert.equal(view.skinTone.tint, '#4a2c1f');
  assert.equal(view.skinTone.blend, 'multiply', 'deep on a light base multiplies');
  assert.equal(view.skinTone.opacity, 1, 'skin is full strength through its mask');
  assert.equal(view.baseArt, 'bases/human-slim-feminine.png');
  assert.equal(view.baseFallbackArt, 'bases/human-slim.png');
  assert.equal(view.skinMask, 'bases/human-slim-feminine-skinmask.png');
  assert.deepEqual(view.hairAnchor, hairAnchorFor('human', 'feminine'));

  const avatar = avatarFor(charId)!;
  assert.deepEqual(
    {
      hairStyle: avatar.customization.hairStyle.id,
      hairColor: avatar.customization.hairColor.id,
      eyes: avatar.customization.eyes.id,
      smile: avatar.customization.smile.id,
      ears: avatar.customization.ears.id,
      bodyShape: avatar.customization.bodyShape.id,
      skinTone: avatar.customization.skinTone.id,
      presentation: avatar.customization.presentation.id,
      auraStyle: avatar.customization.auraStyle.id,
      auraColor: avatar.customization.auraColor.id,
    },
    pick,
  );
  assert.equal(avatar.baseArt, 'bases/human-slim-feminine.png', 'build and presentation swap the base layer');

  // A second change keeps the fields it does not mention.
  setCustomization(charId, { eyes: 'narrow' });
  assert.equal(lookFor(charId)!.eyes, 'narrow');
  assert.equal(lookFor(charId)!.hairStyle, 'braided', 'a partial pick keeps the rest');

  const stored = one<{ customization_json: string }>(
    'SELECT customization_json FROM character_customization WHERE character_id = ?',
    charId,
  )!;
  assert.ok(stored.customization_json.length >= 2 && stored.customization_json.length <= 512, 'the look fits the JSON check');

  const after = loadCharacterOrThrow(charId);
  assert.equal(after.power, before.power, 'a look never changes power');
  assert.equal(after.gold, before.gold, 'the Mirror is free');
  assert.equal(after.xp, before.xp);
  assert.equal(after.level, before.level);
  assert.equal(after.attributePoints, before.attributePoints);
  assert.deepEqual(after.attrs, before.attrs, 'a look is not a stat');
});

test('the Mirror is free and unlimited', () => {
  const { charId } = seedCharacter('human', 90);
  setCustomization(charId, { hairStyle: 'long' });
  setCustomization(charId, { hairStyle: 'spiked' });
  setCustomization(charId, { hairStyle: 'topknot', smile: 'open' });
  const after = loadCharacterOrThrow(charId);
  assert.equal(after.gold, 90, 'three changes in a row cost nothing');
  assert.equal(avatarFor(charId)!.customization.hairStyle.id, 'topknot');
});

test('creation stores a chosen look and falls back to the species default', () => {
  const chosenUser = `u-create-${RUN}-a`;
  const plainUser = `u-create-${RUN}-b`;
  seedUser(chosenUser, `Create A ${RUN}`);
  seedUser(plainUser, `Create B ${RUN}`);

  const chosen = createCharacter(chosenUser, {
    name: `Chosen ${TAG} One`,
    species: 'human',
    origin: 'crossroads',
    background: 'street-orphan',
    alignment: 'balance',
    attributes: {},
    appearance: {
      hairStyle: 'wild',
      hairColor: 'green',
      eyes: 'wide',
      bodyShape: 'broad',
      skinTone: 'brown',
      presentation: 'androgynous',
      auraStyle: 'halo-ring',
      auraColor: 'verdant',
    },
  });
  const chosenAvatar = avatarFor(chosen.id)!;
  assert.equal(chosenAvatar.customization.hairStyle.id, 'wild');
  assert.equal(chosenAvatar.customization.hairColor.id, 'green');
  assert.equal(chosenAvatar.customization.eyes.id, 'wide');
  assert.equal(chosenAvatar.customization.smile.id, 'neutral', 'unmentioned fields keep the default');
  assert.equal(chosenAvatar.customization.presentation.id, 'androgynous');
  assert.equal(chosenAvatar.customization.auraStyle.id, 'halo-ring');
  assert.equal(chosenAvatar.aura.source, 'base');
  assert.equal(chosenAvatar.aura.style, 'halo-ring');
  assert.equal(chosenAvatar.baseArt, 'bases/human-broad-androgynous.png');

  const plain = createCharacter(plainUser, {
    name: `Plain ${TAG} Two`,
    species: 'sylvan',
    origin: 'crossroads',
    background: 'street-orphan',
    alignment: 'balance',
    attributes: {},
  });
  const plainAvatar = avatarFor(plain.id)!;
  assert.equal(plainAvatar.customization.hairStyle.id, defaultCustomization('sylvan').hairStyle);
  assert.equal(plainAvatar.baseArt, 'bases/sylvan-athletic-masculine.png');
  assert.equal(plainAvatar.customization.presentation.id, 'masculine');
  assert.deepEqual(storedLooks([plain.id]), new Map(), 'creation without a look stores none');
});

test('a bad look refuses the whole character', () => {
  const userId = `u-create-${RUN}-bad`;
  seedUser(userId, `Create Bad ${RUN}`);
  assert.equal(
    codeOf(() =>
      createCharacter(userId, {
        name: `Bad ${TAG} Three`,
        species: 'human',
        origin: 'crossroads',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: {},
        appearance: { hairStyle: 'mohawk' },
      }),
    ),
    'bad_customization',
  );
  const count = one<{ n: number }>('SELECT COUNT(*) AS n FROM characters WHERE user_id = ?', userId);
  assert.equal(count?.n, 0, 'a refused look creates no character at all');
});

test('the catalog has the promised counts and passes the boot check', () => {
  const counts = Object.fromEntries(CUSTOM_FIELD_DEFS.map((field) => [field.id, field.options.length]));
  assert.deepEqual(counts, {
    presentation: 3,
    hairStyle: 8,
    hairColor: 8,
    eyes: 6,
    smile: 6,
    ears: 4,
    bodyShape: 4,
    skinTone: 6,
    auraStyle: 5,
    auraColor: 8,
  });
  assert.deepEqual(customizationContentErrors(), []);
  const contentErrors = validateContent().filter((error) => /customization/i.test(error));
  assert.deepEqual(contentErrors, [], 'validateContent() accepts the catalog');
});

test('every option and base path stays inside the avatar tree', () => {
  const catalog = customizationCatalog();
  for (const field of catalog.fields) {
    for (const option of field.options) {
      if (!option.art) continue;
      assert.match(option.art, ART_PATH, `${field.id}/${option.id} must stay inside the avatar tree`);
      assert.ok(
        option.art.startsWith('custom/') || option.art.startsWith('bases/'),
        `${field.id}/${option.id} must live under a known folder`,
      );
    }
  }
  for (const species of SPECIES) {
    const shapes = catalog.bases[species.id]!;
    assert.deepEqual(Object.keys(shapes).sort(), ['athletic', 'broad', 'slim', 'stocky']);
    for (const [shape, path] of Object.entries(shapes)) {
      assert.equal(path, legacyBaseArtFor(species.id, shape), 'older clients keep the legacy path');
      assert.match(path, ART_PATH);
      assert.ok(path.startsWith('bases/'));
      for (const presentation of ['masculine', 'feminine', 'androgynous']) {
        const variant = catalog.baseVariants[species.id]![shape]![presentation]!;
        assert.equal(variant.art, baseArtFor(species.id, shape, presentation as 'masculine'));
        assert.equal(variant.fallback, legacyBaseArtFor(species.id, shape));
        assert.equal(variant.skinMask, skinMaskFor(species.id, shape, presentation as 'masculine'));
      }
    }
    // Every species has a full default that uses real options.
    assert.equal(Object.keys(catalog.defaults[species.id]!).length, 10);
  }
  assert.deepEqual([...catalog.earsLocked].sort(), ['beastkin', 'moonhowl']);
  for (const species of SPECIES) {
    assert.equal(earsLocked(species.id), catalog.earsLocked.includes(species.id));
  }
  assert.deepEqual(
    SPECIES.filter((species) => earsLocked(species.id))
      .map((species) => species.id)
      .sort(),
    ['beastkin', 'moonhowl'],
  );
  assert.ok(SPECIES_BY_ID.has('human'));
});

test('the batched avatar read stays at five queries with a stored look', () => {
  const first = seedCharacter('human');
  const second = seedCharacter('beastkin');
  setCustomization(first.charId, { hairStyle: 'long' });
  setCustomization(second.charId, { smile: 'grin' });

  resetProfiling();
  const batch = avatarsFor([first.charId, second.charId]);
  assert.equal(batch.size, 2);
  assert.equal(queryStats().total, 5, 'the appearance read joins the batch, it does not loop');

  resetProfiling();
  avatarsFor([first.charId, first.charId]);
  assert.equal(queryStats().total, 5, 'a repeated id adds no query');
  assert.equal(avatarFor(first.charId)!.customization.hairStyle.id, 'long');
});

test('Batch 38: presentation picks the base, mask and hair anchor, with a legacy fallback', () => {
  assert.equal(baseArtFor('human', 'athletic', 'feminine'), 'bases/human-athletic-feminine.png');
  assert.equal(baseArtFor('human', 'athletic', 'androgynous'), 'bases/human-athletic-androgynous.png');
  assert.equal(legacyBaseArtFor('human', 'athletic'), 'bases/human-athletic.png');
  assert.equal(skinMaskFor('human', 'athletic', 'feminine'), 'bases/human-athletic-feminine-skinmask.png');

  const human = seedCharacter('human');
  setCustomization(human.charId, { presentation: 'feminine' });
  const avatar = avatarFor(human.charId)!;
  assert.equal(avatar.baseArt, 'bases/human-athletic-feminine.png');
  assert.equal(avatar.customization.baseFallbackArt, 'bases/human-athletic.png');
  assert.equal(avatar.customization.skinMask, 'bases/human-athletic-feminine-skinmask.png');
  assert.deepEqual(avatar.customization.hairAnchor, hairAnchorFor('human', 'feminine'));

  // A species may tune the anchor against its own art.
  const demon = seedCharacter('demonborn');
  setCustomization(demon.charId, { presentation: 'feminine' });
  assert.deepEqual(avatarFor(demon.charId)!.customization.hairAnchor, {
    dx: 0.6,
    dy: -2.4,
    scale: 1.05,
  });
});

test('Batch 38: every skin tone is full strength and names its blend', () => {
  const { charId } = seedCharacter('human');
  const expected: Record<string, 'multiply' | 'overlay'> = {
    porcelain: 'overlay',
    fair: 'overlay',
    tan: 'multiply',
    bronze: 'multiply',
    brown: 'multiply',
    deep: 'multiply',
  };
  for (const [tone, blend] of Object.entries(expected)) {
    const view = setCustomization(charId, { skinTone: tone });
    assert.equal(view.skinTone.id, tone);
    assert.equal(view.skinTone.blend, blend, `${tone} names its blend`);
    assert.equal(view.skinTone.opacity, 1, `${tone} is drawn at full strength`);
    assert.match(view.skinMask ?? '', /-skinmask\.png$/, 'the mask stays per base');
  }
});

test('Batch 38: equipped vfx overrides the base aura and unequipping restores it', () => {
  const { charId } = seedCharacter('human', 10_000);
  setCustomization(charId, { auraStyle: 'flames', auraColor: 'frost' });

  let avatar = avatarFor(charId)!;
  assert.equal(avatar.aura.source, 'base');
  assert.equal(avatar.aura.style, 'flames');
  assert.equal(avatar.aura.color, '#8fd8ff');

  const vfx = COSMETIC_BY_ID.get('frost-bloom')!;
  buyCosmetic(charId, vfx.id);
  equipCosmetic(charId, vfx.id);
  avatar = avatarFor(charId)!;
  assert.equal(avatar.aura.source, 'equipped');
  assert.equal(avatar.aura.style, 'equipped');
  assert.equal(avatar.aura.color, vfx.colors[0], 'the equipped effect wins');

  unequipCosmetic(charId, 'vfx');
  avatar = avatarFor(charId)!;
  assert.equal(avatar.aura.source, 'base', 'the base aura comes back');
  assert.equal(avatar.aura.style, 'flames');
  assert.equal(avatar.aura.color, '#8fd8ff');

  setCustomization(charId, { auraStyle: 'none' });
  assert.equal(avatarFor(charId)!.aura.source, 'none');
});

test('a ring, amulet or relic is a chip and armour is a body layer', () => {
  const { charId } = seedCharacter('human');
  equipItem(charId, 'void-signet');
  equipItem(charId, 'sage-beads');
  equipItem(charId, 'echo-relic');
  equipItem(charId, 'frontier-vest');
  equipItem(charId, 'hunter-knife');
  const avatar = avatarFor(charId)!;
  assert.deepEqual(
    avatar.chips.map((chip) => chip.slot),
    ['ring', 'amulet', 'relic'],
  );
  assert.ok(
    avatar.chips.every((chip) => chip.art.startsWith('equipment/chip-')),
    'a chip points at its own icon file',
  );
  assert.deepEqual(
    avatar.layers.map((layer) => layer.slot),
    ['chest', 'weapon'],
    'armour and the weapon draw on the body, never as chips',
  );
  for (const layer of avatar.layers) {
    const template = ITEM_BY_ID.get(layer.itemId)!;
    assert.equal(layer.art, template.appearance!.art);
    assert.equal(template.appearance!.layer, template.slot);
  }
});
