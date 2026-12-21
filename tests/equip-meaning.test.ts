/**
 * Guard: equipped gear shows its own look (Batch 759).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('the inventory portrait reloads when the equipped rows change', () => {
  const source = read('web/src/panels/Inventory.tsx');
  assert.match(source, /const equippedKey = SLOTS\.map/, 'the equipped rows are summarised into a key');
  assert.match(source, /useEffect\(\(\) => \{\s*\n\s*loadAvatar\(\);\s*\n\s*\}, \[loadAvatar, equippedKey\]\)/, 'the portrait reloads on an equipment change');
});

test("the What's New feed names the equipped fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-equipped-means-worn');
  assert.ok(note, 'the equipped note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /look/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-claim-button-says-where-it-goes'),
    'the equipped note stays ahead of the claim note',
  );
});
