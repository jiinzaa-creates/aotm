/**
 * Batch 180: no accidental ruin.
 *
 * Two promises under test:
 *   * a stale respec screen is refused before any gold moves, and a fresh
 *     confirmation charges the exact expected cost once;
 *   * destructive and high-value controls ask first with the specific
 *     consequence named, and a confirm's safe default is its Cancel button.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow, respec, respecCost } from '../server/game/character.ts';

const NOW = Date.UTC(2026, 11, 16, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

const SOURCE = {
  inventory: readFileSync('web/src/panels/Inventory.tsx', 'utf8'),
  social: readFileSync('web/src/panels/Social.tsx', 'utf8'),
  combat: readFileSync('web/src/panels/Combat.tsx', 'utf8'),
  housing: readFileSync('web/src/panels/Housing.tsx', 'utf8'),
  cosmetics: readFileSync('web/src/panels/Cosmetics.tsx', 'utf8'),
  ui: readFileSync('web/src/ui.tsx', 'utf8'),
};

function seed(): string {
  seq += 1;
  const userId = `u-ruin-${RUN}-${seq}`;
  const charId = `c-ruin-${RUN}-${seq}`;
  const name = `Ruin Walker ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  const attrs = { str: 15, dex: 5, agi: 5, vit: 5, int: 5, wis: 5, per: 5, cha: 5, wil: 5, end: 5 };
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', ?,
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', 10000, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    JSON.stringify(attrs),
    NOW,
    NOW,
  );
  run('UPDATE characters SET level = 10, attribute_points = 0, respec_used = 0 WHERE id = ?', charId);
  return charId;
}

function refusal(fn: () => unknown): { status: number; code: string; message: string } {
  try {
    fn();
  } catch (error) {
    const err = error as { status: number; code: string; message: string };
    return { status: err.status, code: err.code, message: err.message };
  }
  throw new Error('expected a refusal');
}

test('a stale respec screen is refused before any gold or points move', () => {
  const charId = seed();
  const free = respec(charId, 0);
  assert.equal(free.free, true, 'the first respec is free');
  assert.equal(free.cost, 0);

  // Put points back on the sheet so a second respec is possible, but leave the
  // free respec spent. A screen that still showed "free" is now stale.
  const attrs = { str: 12, dex: 5, agi: 5, vit: 5, int: 5, wis: 5, per: 5, cha: 5, wil: 5, end: 5 };
  run(
    'UPDATE characters SET attr_json = ?, attribute_points = 0, gold = 10000, level = 10 WHERE id = ?',
    JSON.stringify(attrs),
    charId,
  );
  const before = loadCharacterOrThrow(charId);
  const stale = refusal(() => respec(charId, 0));
  assert.equal(stale.status, 409);
  assert.equal(stale.code, 'price_changed');
  const unchanged = loadCharacterOrThrow(charId);
  assert.equal(unchanged.gold, before.gold, 'no gold is charged on a stale screen');
  assert.deepEqual(unchanged.attrs, before.attrs, 'the attribute spread is untouched');
  assert.equal(unchanged.attributePoints, before.attributePoints, 'no points move');

  // The fresh price is accepted and charged exactly once.
  const expected = respecCost(before);
  const paid = respec(charId, expected);
  assert.equal(paid.free, false);
  assert.equal(paid.cost, expected);
  assert.equal(loadCharacterOrThrow(charId).gold, before.gold - expected);
});

test('a malformed expected respec cost is refused before any charge', () => {
  const charId = seed();
  respec(charId, 0);
  const attrs = { str: 12, dex: 5, agi: 5, vit: 5, int: 5, wis: 5, per: 5, cha: 5, wil: 5, end: 5 };
  run(
    'UPDATE characters SET attr_json = ?, attribute_points = 0, gold = 10000, level = 10 WHERE id = ?',
    JSON.stringify(attrs),
    charId,
  );
  const before = loadCharacterOrThrow(charId);
  const bad = refusal(() => respec(charId, -5));
  assert.equal(bad.status, 400);
  assert.equal(bad.code, 'bad_expected_cost');
  assert.equal(loadCharacterOrThrow(charId).gold, before.gold);
});

test('salvage names the item and says it cannot be bought back', () => {
  assert.match(SOURCE.inventory, /Salvage “\$\{target\.name\}”/, 'salvage confirm names the item');
  assert.match(SOURCE.inventory, /cannot be bought back/, 'salvage confirm tells the truth about recovery');
});

test('enhance shows the resulting balance and asks above +5 when a level can drop', () => {
  assert.match(SOURCE.inventory, /state\.character\.gold\)\} →/, 'the button shows gold before and after');
  assert.match(SOURCE.inventory, /target\.upgrade >= 5/, 'the downgrade-risk confirm only arms at +5 or above');
  assert.match(SOURCE.inventory, /can drop one level/, 'the confirm names the downgrade risk');
  assert.match(SOURCE.inventory, /At \+5 or higher, a failed enhancement can drop/, 'the risk stays visible beside the button');
});

test('ending an active mentorship asks first and names the person and forfeit', () => {
  assert.match(SOURCE.social, /End the mentorship with \$\{endPair\.otherName\}\?/, 'the confirm names the partner');
  assert.match(SOURCE.social, /anything unclaimed is forfeited/, 'the confirm names what is lost');
  assert.match(SOURCE.social, /stops being your mentee|stops being your mentor/, 'the confirm names the relationship');
});

test('leaving a party from combat asks first with the shared-fight and disband risk', () => {
  assert.match(SOURCE.combat, /Leave the party now\?/, 'leaving from combat confirms');
  assert.match(SOURCE.combat, /step out of the shared fight/, 'it names the shared fight');
  assert.match(SOURCE.combat, /disbands for every member/, 'it names the leader consequence');
});

test('buying a house or a cosmetic arms once and shows the gold left', () => {
  assert.match(SOURCE.housing, /pendingBuy/, 'house purchase has an armed step');
  assert.match(SOURCE.housing, /Confirm \$\{formatCount\(type\.price\)\} g · \$\{formatCount\(view\.gold - type\.price\)\} left/, 'the house confirm shows the balance left');
  assert.match(SOURCE.cosmetics, /setBuying\(item\.id\)/, 'cosmetic purchase has an armed step');
  assert.match(SOURCE.cosmetics, /Confirm \$\{formatCount\(item\.price\)\} g · \$\{formatCount\(gold - item\.price\)\} left/, 'the cosmetic confirm shows the balance left');
});

test('a confirm dialog starts on its Cancel button, not the dangerous action', () => {
  assert.match(SOURCE.ui, /querySelector<HTMLElement>\('\[data-autofocus\]'\)/, 'Modal honours a preferred safe default');
  assert.match(SOURCE.ui, /<button className="btn ghost" data-autofocus onClick=\{onClose\}>/, 'ConfirmDialog marks Cancel');
});
