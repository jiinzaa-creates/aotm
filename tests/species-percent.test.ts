/**
 * Born to a build: species percent bonuses.
 *
 * A species scales the finished attribute sheet by a small fraction after gear
 * adds its flat points. The rules under test are the table itself, the rounding,
 * the floor on a scaled weakness, the fact that the stored sheet is never
 * written, that derived numbers and payloads read the scaled sheet, and that the
 * companion channel still multiplies on top.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { PERCENT_BONUS_BUDGET, SPECIES, SPECIES_BY_ID, speciesPercent, speciesPercentLine } from '../server/content/species.ts';
import { validateContent } from '../server/content/index.ts';
import { applySpeciesPercent, deriveStats, emptyBonuses } from '../server/game/formulas.ts';
import { derivedFor, loadCharacterOrThrow, refreshDerived } from '../server/game/character.ts';
import { buildCharacterView } from '../server/game/state.ts';
import { ATTR_KEYS, type Attributes, type Character } from '../server/core.ts';

const NOW = Date.UTC(2026, 1, 10, 12);
const BASE = { str: 100, dex: 100, agi: 100, vit: 100, int: 100, wis: 100, per: 100, cha: 100, wil: 100, end: 100 };
let seq = 0;

function seedCharacter(species: string, attrs: Attributes, level = 1): string {
  seq += 1;
  const user = `u-born-${seq}`;
  const charId = `c-born-${seq}`;
  const name = `Born Tester ${seq}`;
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
       (id, user_id, name, name_lower, species, origin, background, alignment, level, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, ?, 'crossroads', 'street-orphan', 'balance', ?, ?,
             500, 500, 500, 'crossroads', 'crossroads.plaza', 'gifted', 'ordinary', 'none', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    species,
    level,
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  return charId;
}

test('the species table validates and spends one budget', () => {
  assert.deepEqual(validateContent(), []);
  assert.equal(SPECIES.length, 14);
  for (const species of SPECIES) {
    const percent = species.percentBonus;
    assert.ok(percent && Object.keys(percent).length > 0, `${species.id} has a percent bonus`);
    const positive = ATTR_KEYS.filter((key) => (percent[key] ?? 0) > 0);
    const negative = ATTR_KEYS.filter((key) => (percent[key] ?? 0) < 0);
    if (species.id === 'human') {
      assert.equal(positive.length, ATTR_KEYS.length, 'the human baseline raises every attribute');
      assert.equal(negative.length, 0, 'the human baseline gives nothing back');
      for (const key of ATTR_KEYS) assert.equal(percent[key], 0.02, `human ${key}`);
      continue;
    }
    assert.equal(positive.length, 3, `${species.id} has three gifts`);
    assert.equal(negative.length, 1, `${species.id} has one weakness`);
    const budget = Number(positive.reduce((sum, key) => sum + (percent[key] ?? 0), 0).toFixed(4));
    assert.equal(budget, PERCENT_BONUS_BUDGET, `${species.id} spends the whole budget`);
    for (const key of ATTR_KEYS) {
      const value = percent[key] ?? 0;
      assert.ok(value >= -0.05 && value <= 0.1, `${species.id} ${key} stays small: ${value}`);
    }
  }

  // The table as the directive names it, species by species.
  assert.deepEqual(SPECIES_BY_ID.get('vaelin')?.percentBonus, { str: 0.08, vit: 0.05, agi: 0.03, int: -0.03 });
  assert.deepEqual(SPECIES_BY_ID.get('celestial')?.percentBonus, { wis: 0.08, wil: 0.05, cha: 0.03, str: -0.03 });
  assert.deepEqual(SPECIES_BY_ID.get('beastkin')?.percentBonus, { agi: 0.08, dex: 0.05, per: 0.03, int: -0.03 });
  assert.deepEqual(speciesPercent('deepstone'), { vit: 0.08, end: 0.05, str: 0.03, agi: -0.03 });
  assert.deepEqual(speciesPercent('not-a-species'), {}, 'an unknown species gives nothing');
});

test('rounding is exact and leaves the other attributes alone', () => {
  const vaelin = applySpeciesPercent(BASE, speciesPercent('vaelin'));
  assert.equal(vaelin.str, 108);
  assert.equal(vaelin.vit, 105);
  assert.equal(vaelin.agi, 103);
  assert.equal(vaelin.int, 97);
  for (const key of ['dex', 'wis', 'per', 'cha', 'wil', 'end'] as const) {
    assert.equal(vaelin[key], 100, `${key} is untouched by the Vaelin gift`);
  }
  assert.equal(BASE.str, 100, 'the base sheet is never written');

  const human = applySpeciesPercent(BASE, speciesPercent('human'));
  for (const key of ATTR_KEYS) assert.equal(human[key], 102, `human ${key}`);

  // A fraction lands on a whole point, so 9 strength at eight percent is 10.
  assert.equal(applySpeciesPercent({ ...BASE, str: 9 }, speciesPercent('vaelin')).str, 10);
  assert.equal(applySpeciesPercent({ ...BASE, str: 5 }, speciesPercent('vaelin')).str, 5, '5.4 rounds back to 5');
});

test('a scaled weakness keeps at least one point', () => {
  const tiny = applySpeciesPercent({ ...BASE, int: 0, str: 0 }, speciesPercent('vaelin'));
  assert.equal(tiny.int, 1, 'a minus on nothing still leaves one point');
  assert.equal(tiny.str, 0, 'an unscaled zero is left as it is');
  const small = applySpeciesPercent({ ...BASE, int: 1 }, speciesPercent('vaelin'));
  assert.equal(small.int, 1, 'rounding down to zero is refused');
});

test('the percent line reads the same on every surface', () => {
  assert.equal(
    speciesPercentLine(speciesPercent('vaelin')),
    '+8% Strength · +5% Vitality · +3% Agility · −3% Intelligence',
  );
  assert.equal(speciesPercentLine(speciesPercent('human')), '+2% to all attributes');
  assert.equal(speciesPercentLine(speciesPercent('celestial')), '+8% Wisdom · +5% Willpower · +3% Charisma · −3% Strength');
  assert.equal(speciesPercentLine({}), '');
  assert.equal(speciesPercentLine(null), '');
});

test('derived attack, health and power read the scaled sheet', () => {
  const char = { level: 1 } as Character;
  const vaelin = deriveStats({ ...char, attrs: BASE }, emptyBonuses(), 0, null, speciesPercent('vaelin'));
  assert.equal(vaelin.maxHp, 60 + 10 + 105 * 12, 'health reads vitality 105');
  assert.equal(vaelin.attack, Math.round(6 + 1.2 + 108 * 1.6 + 100 * 0.6), 'attack reads strength 108');
  assert.equal(vaelin.spellPower, Math.round(5 + 1.2 + 97 * 1.7 + 100 * 0.8), 'spell power reads intelligence 97');
  assert.equal(vaelin.power, 10 + 1013 * 2, 'power sums the scaled sheet');
  assert.equal(vaelin.attrs.str, 108, 'the derived sheet carries the scaled numbers');

  const human = deriveStats({ ...char, attrs: BASE }, emptyBonuses(), 0, null, speciesPercent('human'));
  assert.equal(human.attrs.str, 102);
  assert.equal(human.maxHp, 70 + 102 * 12);
  assert.ok(vaelin.attack > human.attack, 'the warrior hits harder than the baseline');
  assert.ok(human.spellPower > vaelin.spellPower, 'the baseline casts better than the warrior');
});

test('gear adds flat points before the species multiplies', () => {
  const char = { level: 1 } as Character;
  const gear = { ...emptyBonuses(), attrs: { str: 10 } };
  const vaelin = deriveStats({ ...char, attrs: BASE }, gear, 0, null, speciesPercent('vaelin'));
  assert.equal(vaelin.attrs.str, 119, '(100 + 10) × 1.08 rounds to 119');
});

test('the companion channel still multiplies after the species', () => {
  const char = { level: 1 } as Character;
  const plain = deriveStats({ ...char, attrs: BASE }, emptyBonuses(), 0, null, speciesPercent('vaelin'));
  const bonded = deriveStats({ ...char, attrs: BASE }, emptyBonuses(), 0, { channel: 'health', pct: 5 }, speciesPercent('vaelin'));
  assert.equal(bonded.maxHp, Math.round(plain.maxHp * 1.05), 'the companion takes a slice of the born health');
  assert.equal(bonded.attack, plain.attack, 'one channel only');
});

test('the stored sheet is never written', () => {
  const attrs = { ...BASE, str: 40, int: 30 };
  const charId = seedCharacter('vaelin', attrs);
  const before = one<{ attr_json: string }>('SELECT attr_json FROM characters WHERE id = ?', charId)!.attr_json;

  const stats = derivedFor(loadCharacterOrThrow(charId));
  assert.equal(stats.attrs.str, 43, '40 strength at eight percent is 43');
  assert.equal(stats.attrs.int, 29, '30 intelligence at minus three is 29');

  const char = loadCharacterOrThrow(charId);
  refreshDerived(char);
  const after = one<{ attr_json: string }>('SELECT attr_json FROM characters WHERE id = ?', charId)!.attr_json;
  assert.equal(after, before, 'derive and refresh write no attribute row');
  assert.deepEqual(JSON.parse(after), attrs);
});

test('the state payload carries the percent and its line', () => {
  const charId = seedCharacter('celestial', BASE);
  const view = buildCharacterView(loadCharacterOrThrow(charId));
  assert.equal(view.speciesPercent.wis, 0.08);
  assert.equal(view.speciesPercent.str, -0.03);
  assert.equal(view.speciesPercentText, '+8% Wisdom · +5% Willpower · +3% Charisma · −3% Strength');
  assert.equal(view.attrs.wis, 108, 'the sheet shows the scaled wisdom');
  assert.equal(view.maxHp, 60 + 10 + 100 * 12, 'a Celestial weakness costs no health');
});
