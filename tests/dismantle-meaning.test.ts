/**
 * Guard: dismantle means taken apart (Batch 764).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('salvage pays per unit of a stack', () => {
  const source = read('server/game/inventory.ts');
  assert.ok(source.includes('const units = Math.max(1, row.qty);'), 'stack size is used');
  assert.ok(source.includes('const dust = perUnitDust * units;'), 'dust scales with the stack');
  assert.ok(source.includes('const gold = perUnitGold * units;'), 'gold scales with the stack');
});

test("the What's New feed names the salvage fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-dismantle-means-taken-apart');
  assert.ok(note, 'the salvage note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /stack/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-upgrade-means-improved'),
    'the salvage note stays ahead of the upgrade note',
  );
});
