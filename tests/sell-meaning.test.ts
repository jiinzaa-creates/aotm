/**
 * Guard: sell means sold (Batch 765).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('selling or listing a traded item is refused honestly', () => {
  const source = read('server/game/inventory.ts');
  const checks = source.match(/trade_items ti JOIN trades/g) ?? [];
  assert.ok(checks.length >= 3, 'sell, market listing and salvage all refuse a traded item');
  assert.ok(source.includes("That item is on the trade table."), 'the refusal names the trade table');
});

test("the What's New feed names the sell fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-sell-means-sold');
  assert.ok(note, 'the sell note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /trade/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-dismantle-means-taken-apart'),
    'the sell note stays ahead of the dismantle note',
  );
});