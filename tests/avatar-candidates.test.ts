/**
 * Equipment fits every body: ordered art candidates.
 *
 * One generic file was drawn for a single build and presentation, so it fits one
 * body and hangs on the others. The server now names a list per worn slot and
 * per fitted face pick: the most specific file first, the generic file last. The
 * card walks the list and hides the layer when every file fails.
 *
 * The rules under test are the order, the wardrobe override using the same list,
 * the payload shape, the pure client walk, and the fact that a variant file that
 * has not shipped yet is not a content error.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { one, run } from '../server/db.ts';
import { ITEM_BY_ID } from '../server/content/items.ts';
import { avatarFor, setWardrobeOverride } from '../server/game/avatar.ts';
import { setCustomization } from '../server/game/appearance.ts';
import { avatarCandidateErrors, customizationView } from '../server/content/customization.ts';
import { avatarCandidates, customCandidates, AVATAR_ART_PATH } from '../server/content/avatarart.ts';
import { nextArtCandidate } from '../web/src/components/avatarart.ts';
import { validateContent } from '../server/content/index.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(species = 'human'): string {
  seq += 1;
  const user = `u-fit-${RUN}-${seq}`;
  const charId = `c-fit-${RUN}-${seq}`;
  const name = `Fit ${RUN} ${seq}`;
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
  return charId;
}

function equipItem(charId: string, templateId: string): string {
  const template = ITEM_BY_ID.get(templateId)!;
  const id = randomUUID();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
    id,
    charId,
    JSON.stringify({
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
    }),
    templateId,
    template.slot,
    NOW,
  );
  return id;
}

test('every body gets four candidates, most specific first', () => {
  const art = 'equipment/weapon-scrap-sword.png';
  assert.deepEqual(avatarCandidates(art, 'athletic', 'masculine'), [
    'equipment/weapon-scrap-sword-athletic-masculine.png',
    'equipment/weapon-scrap-sword-masculine.png',
    'equipment/weapon-scrap-sword-athletic.png',
    art,
  ]);

  for (const build of ['slim', 'athletic', 'broad', 'stocky']) {
    for (const presentation of ['masculine', 'feminine', 'androgynous']) {
      const list = avatarCandidates(art, build, presentation);
      assert.equal(list.length, 4, `${build} ${presentation} gets four files`);
      assert.equal(list[0], `equipment/weapon-scrap-sword-${build}-${presentation}.png`);
      assert.equal(list[1], `equipment/weapon-scrap-sword-${presentation}.png`);
      assert.equal(list[2], `equipment/weapon-scrap-sword-${build}.png`);
      assert.equal(list[3], art, 'the generic file is always the last resort');
      assert.equal(new Set(list).size, 4, 'no candidate repeats another');
      for (const candidate of list) assert.match(candidate, AVATAR_ART_PATH);
    }
  }

  // A missing build or presentation drops the candidates that need it.
  assert.deepEqual(avatarCandidates(art, null, 'feminine'), [
    'equipment/weapon-scrap-sword-feminine.png',
    art,
  ]);
  assert.deepEqual(avatarCandidates(art, 'broad', null), ['equipment/weapon-scrap-sword-broad.png', art]);
  assert.deepEqual(avatarCandidates(art, null, null), [art]);
});

test('a face pick fits the presentation only', () => {
  const hair = customCandidates('custom/hair-long.png', 'feminine');
  assert.deepEqual(hair, ['custom/hair-long-feminine.png', 'custom/hair-long.png']);
  for (const presentation of ['masculine', 'feminine', 'androgynous']) {
    const list = customCandidates('custom/eyes-wide.png', presentation);
    assert.equal(list.length, 2);
    assert.equal(list[1], 'custom/eyes-wide.png');
    for (const candidate of list) assert.match(candidate, AVATAR_ART_PATH);
  }
});

test('the payload carries the list for worn items and for chips', () => {
  const charId = seedCharacter();
  equipItem(charId, 'frontier-vest');
  equipItem(charId, 'scrap-sword');
  equipItem(charId, 'copper-band');
  const avatar = avatarFor(charId)!;

  // A fresh human defaults to the athletic build and the masculine presentation.
  assert.deepEqual(
    avatar.layers.map((layer) => layer.art),
    ['equipment/chest-frontier-vest.png', 'equipment/weapon-scrap-sword.png'],
  );
  for (const layer of avatar.layers) {
    assert.equal(layer.candidates.length, 4, `${layer.slot} carries four files`);
    assert.equal(layer.candidates[0], `${layer.art.replace(/\.png$/, '')}-athletic-masculine.png`);
    assert.equal(layer.candidates[layer.candidates.length - 1], layer.art, 'the generic file ends the list');
  }
  assert.equal(avatar.chips.length, 1);
  assert.equal(avatar.chips[0]!.candidates.length, 4, 'a chip walks the same list');
  assert.equal(avatar.chips[0]!.candidates.at(-1), avatar.chips[0]!.art);
});

test('the body decides the candidates, not the item alone', () => {
  const charId = seedCharacter();
  equipItem(charId, 'frontier-vest');
  setCustomization(charId, { presentation: 'feminine', bodyShape: 'broad' });
  const layer = avatarFor(charId)!.layers[0]!;
  assert.deepEqual(layer.candidates, [
    'equipment/chest-frontier-vest-broad-feminine.png',
    'equipment/chest-frontier-vest-feminine.png',
    'equipment/chest-frontier-vest-broad.png',
    'equipment/chest-frontier-vest.png',
  ]);
});

test('a wardrobe override draws the same candidates as the item it stands in for', () => {
  const charId = seedCharacter();
  equipItem(charId, 'frontier-vest');
  const lookId = equipItem(charId, 'aegis-plate');
  run('UPDATE inventory SET slot = NULL WHERE char_id = ? AND id = ?', charId, lookId);
  setCustomization(charId, { presentation: 'androgynous' });
  setWardrobeOverride(charId, 'chest', 'item', lookId);

  const avatar = avatarFor(charId)!;
  assert.equal(avatar.layers[0]!.itemId, 'aegis-plate', 'the override decides what shows');
  assert.deepEqual(avatar.layers[0]!.candidates, [
    'equipment/chest-aegis-plate-athletic-androgynous.png',
    'equipment/chest-aegis-plate-androgynous.png',
    'equipment/chest-aegis-plate-athletic.png',
    'equipment/chest-aegis-plate.png',
  ]);
  assert.deepEqual(avatar.wardrobe, [{ slot: 'chest', source: 'item', sourceId: lookId, label: 'Aegis Plate' }]);
});

test('hair, eyes and expression carry a fitted candidate; ears do not', () => {
  const view = customizationView('human', { presentation: 'feminine', hairStyle: 'long', eyes: 'wide' });
  assert.deepEqual(view.hairStyle.candidates, ['custom/hair-long-feminine.png', 'custom/hair-long.png']);
  assert.equal(view.hairStyle.art, 'custom/hair-long.png', 'the generic path is unchanged');
  assert.deepEqual(view.eyes.candidates, ['custom/eyes-wide-feminine.png', 'custom/eyes-wide.png']);
  assert.ok(view.smile.candidates.length === 2);
  assert.deepEqual(view.ears.candidates, [], 'ears are one shape for everybody');
  assert.deepEqual(view.presentation.candidates, [], 'a presentation has no art of its own');
  assert.deepEqual(view.hairColor.candidates, [], 'a tint has no file');

  const charId = seedCharacter();
  setCustomization(charId, { presentation: 'androgynous', hairStyle: 'braided' });
  const avatar = avatarFor(charId)!;
  assert.deepEqual(avatar.customization.hairStyle.candidates, [
    'custom/hair-braided-androgynous.png',
    'custom/hair-braided.png',
  ]);
});

test('the client walk tries each candidate once and then gives up', () => {
  const list = avatarCandidates('equipment/weapon-scrap-sword.png', 'slim', 'feminine');
  assert.equal(nextArtCandidate(list, list[0]!), list[1]);
  assert.equal(nextArtCandidate(list, list[1]!), list[2]);
  assert.equal(nextArtCandidate(list, list[2]!), list[3]);
  assert.equal(nextArtCandidate(list, list[3]!), null, 'the last failure hides the layer');
  assert.equal(nextArtCandidate([] as string[], 'anything.png'), null);
  assert.equal(nextArtCandidate(['a.png'], 'a.png'), null, 'one file and it failed: nothing left');
  // A path that is not in the list starts the walk at the top rather than hanging.
  assert.equal(nextArtCandidate(list, 'elsewhere.png'), list[0]);
});

test('a variant that has not shipped is not a content error', () => {
  assert.deepEqual(validateContent(), []);
  assert.deepEqual(avatarCandidateErrors(), []);

  // The fitted names are legal paths even though no such file exists; the
  // generic file the card falls back to is the one that ships today.
  const generic = 'web/public/art/avatar/equipment/weapon-scrap-sword.png';
  assert.ok(existsSync(resolve(ROOT, generic)), 'the generic file exists, so the fallback draws');
  const candidates = avatarCandidates('equipment/weapon-scrap-sword.png', 'stocky', 'feminine');
  assert.equal(candidates.at(-1), 'equipment/weapon-scrap-sword.png', 'the shipped file is last');
});

test('nothing here touches a stat, a gold amount or progress', () => {
  const charId = seedCharacter();
  equipItem(charId, 'frontier-vest');
  const sql = 'SELECT power, gold, xp, level, attribute_points FROM characters WHERE id = ?';
  const before = one<Record<string, number>>(sql, charId);
  setCustomization(charId, { presentation: 'feminine', bodyShape: 'slim' });
  const layer = avatarFor(charId)!.layers[0]!;
  assert.equal(layer.candidates.length, 4);
  assert.deepEqual(one<Record<string, number>>(sql, charId), before, 'a look is not a stat');
});
