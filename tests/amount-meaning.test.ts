/**
 * Guard: the amount you type is the amount that moves (Batch 778).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('guild bank deposit uses the typed amount without silent clamping', () => {
  const source = read('web/src/panels/Guild.tsx');
  assert.ok(source.includes("await run('gold', '/api/guild/bank/gold', { amount: gold })"), 'deposit sends the typed amount');
  assert.doesNotMatch(source, /amount: Math\.max\(1, Math\.round\(gold\)\)/, 'no silent clamp on deposit');
});

test('inventory market price keeps the typed value and validates bounds', () => {
  const source = read('web/src/panels/Inventory.tsx');
  assert.ok(source.includes('onChange={(e) => setPrice(Number(e.target.value))}'), 'price keeps the typed value');
  assert.match(source, /!Number\.isInteger\(price\) \|\| price < 1 \|\| price > 5000000/, 'price bounds are validated');
});

test('mail attachment quantity keeps the typed value', () => {
  const source = read('web/src/panels/Social.tsx');
  assert.doesNotMatch(source, /qty: Math\.max\(1, Math\.floor\(qty\) \|\| 1\)/, 'no silent clamp on attachment quantity');
});

test("the What's New feed names the amount fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-amount-means-amount');
  assert.ok(note, 'the amount note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /amount/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});
