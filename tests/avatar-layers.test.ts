/**
 * The layered avatar: species bases and features, one layer per worn item, the
 * wardrobe override that changes the look without touching the stats, and the
 * chip row that stands in for a ring, amulet or relic.
 *
 * The art files themselves are not shipped, so these tests check the contract
 * the client renders against: a path, a feature list with a layer, layers in
 * draw order, chips for the small slots, and an override that is validated
 * server-side and never moves power or gold.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from '../server/db.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { SPECIES_BY_ID } from '../server/content/species.ts';
import {
  avatarFor,
  avatarsFor,
  clearWardrobeOverride,
  setWardrobeOverride,
  wardrobeFor,
} from '../server/game/avatar.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { queryStats, resetProfiling } from '../server/profiling.ts';

const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(species = 'human', gold = 5_000): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-layers-${RUN}-${seq}`;
  const charId = `c-layers-${RUN}-${seq}`;
  const name = `Layers ${RUN} ${seq}`;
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

/** Puts a real catalog item in a slot, which is what the avatar view reads. */
function equipItem(charId: string, templateId: string): string {
  const template = ITEM_BY_ID.get(templateId);
  assert.ok(template, `unknown template ${templateId}`);
  const id = randomUUID();
  const instance = {
    id,
    templateId,
    name: template.name,
    slot: template.slot,
    kind: template.kind,
    rarity: 'common',
    tier: template.tier,
    power: template.power,
    defense: template.defense,
    upgrade: 0,
    affixes: [],
    minLevel: template.minLevel,
    icon: template.icon,
    desc: template.desc,
  };
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
    id,
    charId,
    JSON.stringify(instance),
    templateId,
    template.slot,
    Date.now(),
  );
  return id;
}

/** Owns a cosmetic without wearing it, so a wardrobe override can name it. */
function ownCosmetic(userId: string, cosmeticId: string): void {
  run(
    'INSERT INTO cosmetic_owned (user_id, cosmetic_id, acquired_at, price_paid) VALUES (?, ?, ?, 0)',
    userId,
    cosmeticId,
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

test('a slice species carries a build base image and its features in draw order', () => {
  const { charId } = seedCharacter('vaelin');
  const avatar = avatarFor(charId)!;
  // Every species has one base file per build and presentation; Vaelin defaults
  // to the masculine athletic base, with the old face base as fallback.
  assert.equal(avatar.baseArt, 'bases/vaelin-athletic-masculine.png');
  assert.equal(avatar.customization.baseArt, avatar.baseArt);
  assert.equal(avatar.customization.baseFallbackArt, 'bases/vaelin-athletic.png');
  assert.equal(avatar.speciesPalette[0], SPECIES_BY_ID.get('vaelin')!.palette[0]);
  assert.deepEqual(
    avatar.features.map((feature) => feature.id),
    ['war-markings'],
    'the war markings are the one Vaelin feature this slice draws',
  );
  assert.equal(avatar.features[0]!.art, 'features/vaelin-war-markings.png');
  assert.equal(avatar.features[0]!.layer, 'body');
});

test('a species without feature art still reports its feature data, with no path', () => {
  const { charId } = seedCharacter('demonborn');
  const avatar = avatarFor(charId)!;
  // The base path exists for every species and build; the file may be missing.
  assert.equal(avatar.baseArt, 'bases/demonborn-broad-masculine.png', 'a Demonborn defaults to a broad build');
  assert.deepEqual(
    avatar.features.map((feature) => [feature.id, feature.layer, feature.art]),
    [
      ['tail', 'behind', null],
      ['horns', 'body', null],
    ],
    'behind draws first, then body',
  );
});

test('human is the baseline: an athletic base image and no features', () => {
  const { charId } = seedCharacter('human');
  const avatar = avatarFor(charId)!;
  assert.equal(avatar.baseArt, 'bases/human-athletic-masculine.png');
  assert.deepEqual(avatar.features, []);
});

test('every equippable item becomes a layer and a consumable does not', () => {
  const { charId } = seedCharacter();
  equipItem(charId, 'scrap-sword');
  const withArt = avatarFor(charId)!;
  assert.equal(withArt.layers.length, 1);
  assert.deepEqual(withArt.layers[0], {
    slot: 'weapon',
    itemId: 'scrap-sword',
    itemName: 'Scrap Sword',
    art: 'equipment/weapon-scrap-sword.png',
    // Batch 47: the item names its paperdoll station, so the card draws it in the
    // one order every screen uses.
    layer: 'weapon-front',
    // Batch 43: the fitted files come first and the generic file still ends
    // the list, so a body with no fitted art yet looks exactly as before.
    candidates: [
      'equipment/weapon-scrap-sword-athletic-masculine.png',
      'equipment/weapon-scrap-sword-masculine.png',
      'equipment/weapon-scrap-sword-athletic.png',
      'equipment/weapon-scrap-sword.png',
    ],
  });

  // Hunter Knife used to be the example of an item with no art; batch 22 gave
  // every equippable item its own file path, so it layers like the rest.
  const { charId: other } = seedCharacter();
  equipItem(other, 'hunter-knife');
  assert.deepEqual(
    avatarFor(other)!.layers.map((layer) => layer.art),
    ['equipment/weapon-hunter-knife.png'],
  );
});

test('layers come out in the order the compositor draws them', () => {
  const { charId } = seedCharacter();
  equipItem(charId, 'aegis-helm');
  equipItem(charId, 'scrap-sword');
  equipItem(charId, 'frontier-boots');
  equipItem(charId, 'frontier-greaves');
  equipItem(charId, 'frontier-vest');
  const slots = avatarFor(charId)!.layers.map((layer) => layer.slot);
  assert.deepEqual(slots, ['legs', 'feet', 'chest', 'head', 'weapon']);
});

test('a ring is a chip, never a body layer', () => {
  const { charId } = seedCharacter();
  equipItem(charId, 'copper-band');
  equipItem(charId, 'aether-pendant');
  equipItem(charId, 'echo-relic');
  equipItem(charId, 'frontier-vest');
  const avatar = avatarFor(charId)!;
  assert.deepEqual(
    avatar.layers.map((layer) => layer.slot),
    ['chest'],
    'only the vest draws on the body',
  );
  assert.deepEqual(
    avatar.chips.map((chip) => [chip.slot, chip.art]),
    [
      ['ring', 'equipment/chip-copper-band.png'],
      ['amulet', 'equipment/chip-aether-pendant.png'],
      ['relic', 'equipment/chip-echo-relic.png'],
    ],
    'chips come in slot order, each with its own icon file',
  );
});

test('the wardrobe shows an owned look while the stats stay on the worn item', () => {
  const { charId } = seedCharacter();
  equipItem(charId, 'scrap-sword');
  const lookId = equipItem(charId, 'frontier-cap');

  // A cap cannot stand in for the weapon slot, so this is refused.
  assert.equal(
    codeOf(() => setWardrobeOverride(charId, 'weapon', 'item', lookId)),
    'wrong_slot',
  );

  const second = equipItem(charId, 'pulse-pistol');
  // A second weapon replaces the first in the slot; equip it explicitly.
  run('UPDATE inventory SET slot = NULL WHERE char_id = ? AND id <> ?', charId, second);
  run('UPDATE inventory SET slot = ? WHERE id = ?', 'weapon', second);
  const before = loadCharacterOrThrow(charId);
  const power = before.power;
  const gold = before.gold;

  setWardrobeOverride(charId, 'weapon', 'item', second);
  const avatar = avatarFor(charId)!;
  assert.equal(avatar.layers[0]!.itemId, 'pulse-pistol', 'the override decides what shows');
  assert.deepEqual(avatar.wardrobe, [{ slot: 'weapon', source: 'item', sourceId: second, label: 'Pulse Pistol' }]);
  assert.deepEqual(
    wardrobeFor(charId).map((row) => row.slot),
    ['weapon'],
  );

  const after = loadCharacterOrThrow(charId);
  assert.equal(after.power, power, 'an override never changes power');
  assert.equal(after.gold, gold, 'an override never costs gold');
  assert.equal(after.attributePoints, before.attributePoints);

  clearWardrobeOverride(charId, 'weapon');
  assert.deepEqual(avatarFor(charId)!.wardrobe, []);
  assert.equal(avatarFor(charId)!.layers[0]!.itemId, 'pulse-pistol', 'the worn item shows again');
});

test('an override needs an owned item in the right slot, or an owned outfit', () => {
  const { charId } = seedCharacter();
  const { charId: stranger } = seedCharacter();
  equipItem(charId, 'scrap-sword');
  const foreign = equipItem(stranger, 'frontier-vest');

  assert.equal(
    codeOf(() => setWardrobeOverride(charId, 'chest', 'item', foreign)),
    'not_owned',
  );
  assert.equal(
    codeOf(() => setWardrobeOverride(charId, 'nonsense', 'item', foreign)),
    'bad_slot',
  );
  assert.equal(
    codeOf(() => setWardrobeOverride(charId, 'chest', 'spell', foreign)),
    'bad_source',
  );

  // Every item now has art, so `no_appearance` is reachable only for a cosmetic
  // that is not an outfit; the item branch keeps its guard for future content.
  assert.equal(
    codeOf(() => setWardrobeOverride(charId, 'chest', 'cosmetic', 'tidecaller-robes')),
    'not_owned',
  );
  ownCosmetic(loadCharacterOrThrow(charId).userId, 'star-moth');
  assert.equal(
    codeOf(() => setWardrobeOverride(charId, 'chest', 'cosmetic', 'star-moth')),
    'no_appearance',
  );
});

test('an owned outfit can stand in for a slot and is labelled', () => {
  const { charId } = seedCharacter();
  const char = loadCharacterOrThrow(charId);
  equipItem(charId, 'frontier-vest');
  ownCosmetic(char.userId, 'tidecaller-robes');

  setWardrobeOverride(charId, 'chest', 'cosmetic', 'tidecaller-robes');
  const avatar = avatarFor(charId)!;
  assert.deepEqual(avatar.wardrobe, [
    { slot: 'chest', source: 'cosmetic', sourceId: 'tidecaller-robes', label: 'Tidecaller Robes' },
  ]);
  assert.deepEqual(avatar.layers, [], 'the outfit has no equipment art, so the slot draws none');
  assert.equal(avatar.equipped.length, 0, 'the cosmetic field still lists only equipped cosmetics');
});

test('the batched read is five queries for any list of characters', () => {
  const first = seedCharacter();
  const second = seedCharacter('veyra');
  const third = seedCharacter('vaelin');
  equipItem(first.charId, 'scrap-sword');
  equipItem(second.charId, 'aegis-plate');

  resetProfiling();
  const batch = avatarsFor([first.charId, second.charId, third.charId]);
  const count = queryStats().total;
  assert.equal(batch.size, 3);
  assert.equal(count, 5, 'characters, cosmetics, worn items, wardrobe and appearance: five queries, no N+1');

  resetProfiling();
  avatarsFor([first.charId, first.charId, second.charId]);
  assert.equal(queryStats().total, 5, 'a repeated id does not add a query');

  // The batched entry is the same payload the single read returns.
  assert.deepEqual(batch.get(first.charId), avatarFor(first.charId));
});

test('a character with no art anywhere still gets a complete view', () => {
  const { charId, name } = seedCharacter();
  const avatar = avatarFor(charId)!;
  assert.equal(avatar.name, name);
  assert.equal(avatar.baseArt, 'bases/human-athletic-masculine.png');
  assert.deepEqual(avatar.layers, []);
  assert.deepEqual(avatar.chips, []);
  assert.deepEqual(avatar.wardrobe, []);
  assert.ok(avatar.speciesPalette.every((color) => /^#[0-9a-f]{6}$/i.test(color)));

  const cleared = clearWardrobeOverride(charId, 'weapon');
  assert.equal(cleared, undefined, 'clearing a slot with no override is not an error');
});
