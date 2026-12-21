/**
 * Guard: buy means bought (Batch 766).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('a merchant purchase counts its quantity without producing NaN', () => {
  const source = read('server/game/shop.ts');
  assert.ok(source.includes('Number.isFinite(qty)'), 'invalid quantity is rejected safely');
  assert.ok(source.includes('Math.max(1, Math.min(10, Math.round(qty)))'), 'valid quantity is still clamped');
});

test("the What's New feed names the buy fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-buy-means-bought');
  assert.ok(note, 'the buy note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /quantity/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-sell-means-sold'),
    'the buy note stays ahead of the sell note',
  );
});