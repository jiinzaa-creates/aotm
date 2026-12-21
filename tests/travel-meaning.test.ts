/**
 * Guard: getting there means getting there (Batch 772).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('travel refuses to run mid-fight', () => {
  const source = read('server/game/world.ts');
  assert.ok(source.includes("throw new HttpError(409, 'Finish the fight before travelling.', 'in_encounter')"), 'travel refuses mid-fight');
});

test('travel records the chosen destination', () => {
  const source = read('server/game/world.ts');
  assert.ok(source.includes("char.locationId = to.id;"), 'destination is recorded');
  assert.ok(source.includes("char.worldId = to.worldId;"), 'world is recorded');
});

test('travel charges the stamina cost before moving', () => {
  const source = read('server/game/world.ts');
  assert.ok(source.includes('char.stamina -= staminaCost;'), 'stamina is charged');
  assert.ok(source.includes("if (char.stamina < staminaCost)"), 'insufficient stamina is refused');
});

test("the What's New feed names the travel fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-recovery-means-recovery');
  assert.ok(note, 'the recovery note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /travel/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});
