/**
 * Guard: gone means gone (Batch 770).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('salvage re-reads the item row before destroying it', () => {
  const source = read('server/game/inventory.ts');
  assert.ok(
    source.includes("SELECT id, item_json, template_id, slot, qty, listed, kept FROM inventory WHERE id = ? AND char_id = ?"),
    'fresh row is re-read before salvage',
  );
  assert.ok(source.includes("throw new HttpError(409, 'That item moved before it could be salvaged.', 'item_moved')"), 'moved items are refused');
});

test("the What's New feed names the discard fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-gone-means-gone');
  assert.ok(note, 'the discard note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /salvag|destroy|gone/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
});