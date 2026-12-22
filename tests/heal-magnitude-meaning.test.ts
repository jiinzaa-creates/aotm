/**
 * Guard: healing magnitude labels match the mend they promise (Batch 866).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ABILITY_BY_ID } from '../server/content/abilities.ts';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('Hollow Regeneration states the exact share of maximum health it restores', () => {
  const ability = ABILITY_BY_ID.get('hollow-regeneration');
  assert.ok(ability, 'Hollow Regeneration exists');
  assert.equal(ability.heal, 0.25);
  assert.match(ability.description, /Heals 25% of your maximum health\./);
});

test('arena healing arts state spell-power scaling in their own description', () => {
  const source = read('server/game/arena.ts');
  assert.match(
    source,
    /description: ability\.heal\s*\?\s*`\$\{ability\.description\} In the arena, each point of spell power increases this healing by 1%\.`\s*:\s*ability\.description/,
    'arena fighter view tells players that spell power increases healing by 1% per point',
  );
  assert.ok(
    source.includes('Math.min(actor.maxHp - actor.hp, Math.round(actor.maxHp * ability.heal * (1 + actor.spellPower / 100)))'),
    'arena heal uses the stated maximum-health share plus 1% per spell power',
  );
});

test('arena tooltip shows the ability description without a raw ratio', () => {
  const source = read('web/src/panels/Arena.tsx');
  assert.ok(source.includes('title={ability.description}'), 'tooltip uses the server description');
  assert.ok(!source.includes('heals ${ability.heal}'), 'tooltip no longer prints the raw heal ratio');
});

test('mastery rules are scoped to combat where uses count and mastery applies', () => {
  const source = read('web/src/panels/Abilities.tsx');
  assert.match(
    source,
    /Every use in combat counts\. Mastery 10 adds 40% effectiveness to an art's damage and healing there\.\s+Nothing is bought\./,
    'mastery rules name combat rather than claiming every arena use counts',
  );
});

test("the What's New feed names the healing-label alignment", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-22-healing-labels-match-the-mend');
  assert.ok(note, 'the healing-label note is in the feed');
  assert.equal(note.date, '2026-12-22');
  assert.match(`${note.title} ${note.body}`, /Hollow Regeneration|spell power|mastery/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});
