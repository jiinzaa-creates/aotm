/**
 * Guard: accuracy and hit-chance magnitude agree with the stated rules (Batch 872).
 *
 * Only the campaign attack formulas carry a stated magnitude: Dexterity opposes
 * enemy Agility at 0.4 percentage points per point, with action bases 93/92/84.
 * There is no accuracy stat, affix, status or form modifier. Heavy keeps the
 * same enemy-Agility term as a plain strike, so "less accurate" always holds.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attackHitChance } from '../server/game/formulas.ts';
import { chance } from '../server/core.ts';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

function approx(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${message}: got ${actual}, expected ${expected}`);
}

test('campaign hit-chance bases and magnitude are exact at low, typical and extreme values', () => {
  approx(attackHitChance(10, 10, 'attack'), 0.93, 'plain base');
  approx(attackHitChance(10, 10, 'ability'), 0.92, 'ability base');
  approx(attackHitChance(10, 10, 'heavy'), 0.84, 'heavy base');

  approx(
    attackHitChance(11, 10, 'attack') - attackHitChance(10, 10, 'attack'),
    0.004,
    'one Dexterity point adds 0.4 percentage points',
  );
  approx(
    attackHitChance(10, 11, 'attack') - attackHitChance(10, 10, 'attack'),
    -0.004,
    'one enemy Agility point removes 0.4 percentage points',
  );

  assert.ok(attackHitChance(0, 300, 'attack') < 0, 'low extreme falls below zero without a hidden floor');
  assert.ok(attackHitChance(300, 0, 'ability') > 1, 'high extreme passes one without a hidden ceiling');

  const original = Math.random;
  try {
    Math.random = () => 0.999999;
    assert.equal(chance(attackHitChance(300, 0, 'attack')), true, 'a chance above 1 always lands');
    assert.equal(chance(attackHitChance(0, 300, 'attack')), false, 'a chance below 0 never lands');
  } finally {
    Math.random = original;
  }
});

test('heavy stays exactly 9 percentage points less accurate than a plain strike', () => {
  for (const [dex, agi] of [
    [0, 0],
    [10, 10],
    [400, 1],
    [1, 400],
    [10, 46],
  ]) {
    approx(
      attackHitChance(dex!, agi!, 'attack') - attackHitChance(dex!, agi!, 'heavy'),
      0.09,
      `plain minus heavy at dex ${dex}, agility ${agi}`,
    );
  }
});

test('combat uses the shared formula for plain, ability and heavy; arena scope stays separate', () => {
  const combat = read('server/game/combat.ts');
  assert.match(combat, /chance\(attackHitChance\(stats\.attrs\.dex, enemyStats\.agility, 'attack'\)\)/);
  assert.match(combat, /chance\(attackHitChance\(stats\.attrs\.dex, enemyStats\.agility, 'heavy'\)\)/);
  assert.match(combat, /chance\(attackHitChance\(stats\.attrs\.dex, enemyStats\.agility, 'ability'\)\)/);
  assert.doesNotMatch(combat, /chance\(0\.(?:93|84|92)\b/, 'no separate hit roll drifts from the helper');

  const arena = read('server/game/arena.ts');
  assert.match(arena, /const hitChance = 0\.93 - defender\.evasion - evadeBonus;/);
  assert.ok(
    read('web/src/panels/Combat.tsx').includes('12 stamina · 1.55× · less accurate'),
    'the heavy label still claims less accuracy',
  );
});

test('no accuracy affix, status, form or bonus changes land/miss chance', () => {
  const formulas = read('server/game/formulas.ts');
  const items = read('server/content/items.ts');
  const abilities = read('server/content/abilities.ts');

  assert.doesNotMatch(items, /\baccuracy\b|hit chance|miss chance/i);
  assert.doesNotMatch(abilities, /\baccuracy\b|hit chance|miss chance/i);
  assert.doesNotMatch(formulas, /\baccuracy\b|\baccuracyAdd\b|hitChanceAdd|missChance/i);
});

test('the technical contract matches the enforced hit-chance formulas', () => {
  const docs = read('docs/02-TECHNICAL-DESIGN.md');
  assert.match(docs, /hitChance\s*=\s*0\.93 \+ \(dex - enemyAgi\)\*0\.004\s+\(plain; uncapped\)/);
  assert.match(docs, /abilityHit\s*=\s*0\.92 \+ \(dex - enemyAgi\)\*0\.004\s+\(damaging art; uncapped\)/);
  assert.match(docs, /heavyHit\s*=\s*0\.84 \+ \(dex - enemyAgi\)\*0\.004\s+\(heavy; uncapped\)/);
  assert.match(docs, /arenaHit\s*=\s*0\.93 - defenderEvasion - evadeBonus/);
  assert.match(docs, /evadeBonus 0\.25/);
  assert.doesNotMatch(docs, /clamp\(0\.92 \+/, 'no stale 55-99 clamp');
  assert.doesNotMatch(docs, /−18% accuracy/, 'no stale heavy penalty');
});

test("the What's New feed names the heavy accuracy alignment", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-23-heavy-attacks-respect-agility');
  assert.ok(note, 'the heavy-accuracy note is in the feed');
  assert.equal(note.date, '2026-12-23');
  assert.match(`${note.title} ${note.body}`, /heavy attack.*enemy agility|less accurate/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});
