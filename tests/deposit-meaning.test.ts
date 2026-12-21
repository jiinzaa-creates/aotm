/**
 * Guard: deposited means stored (Batch 768).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('taking from the chest checks bag room before moving', () => {
  const source = read('server/game/housing.ts');
  assert.ok(source.includes('hasBagRoom(char.id, item, row.qty)'), 'bag room is checked');
  assert.ok(source.includes("throw new HttpError(409, 'Your bag is full.', 'inventory_full')"), 'full bag is refused');
  assert.ok(source.includes("import { hasBagRoom, loadCharacterOrThrow, parseItem, saveCharacter, spendGold } from './character.ts'"), 'hasBagRoom is imported');
});

test("the What's New feed names the storage fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-deposit-means-stored');
  assert.ok(note, 'the storage note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /full bag/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});