/**
 * Guard: trade means traded (Batch 767).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('an offered item shows the agreed quantity from its snapshot', () => {
  const source = read('server/game/trade.ts');
  assert.ok(source.includes('const snapshot = JSON.parse(row.item_json) as { qty?: unknown };'), 'snapshot quantity is read');
  assert.ok(source.includes('qty: agreedQty,'), 'the offer uses the agreed quantity');
  assert.doesNotMatch(source, /stored\?\.\qty \?\? 1/, 'live quantity is no longer used');
});

test("the What's New feed names the trade fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-trade-means-traded');
  assert.ok(note, 'the trade note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /quantity/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-buy-means-bought'),
    'the trade note stays ahead of the buy note',
  );
});