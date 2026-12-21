/**
 * Guard: craft means created (Batch 761).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('kept materials make a recipe not ready on the bench', () => {
  const source = read('web/src/panels/Inventory.tsx');
  assert.match(source, /const unkeptByTemplate = useMemo/, 'unkept material counts are tracked');
  assert.ok(source.includes('const missing = materials.filter((material) => material.unkept < material.qty);'), 'readiness uses unkept material');
  assert.ok(source.includes("color={material.unkept >= material.qty ? 'var(--good)' : 'var(--danger)'}"), 'chips reflect usable material');
});

test("the What's New feed names the craft fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-craft-means-created');
  assert.ok(note, 'the craft note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /kept/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-used-means-consumed'),
    'the craft note stays ahead of the use note',
  );
});
