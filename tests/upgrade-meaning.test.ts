/**
 * Guard: upgrade means improved (Batch 763).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('enhancement is disabled without enough gold or unkept dust', () => {
  const source = read('web/src/panels/Inventory.tsx');
  assert.ok(source.includes('const enhanceDustOwned = items'), 'unkept dust is counted');
  assert.ok(source.includes('const enhanceBlocked = selected ? !enhanceGoldOk || !enhanceDustOk : false;'), 'shortfall blocks enhancement');
  assert.ok(source.includes('disabled={game.busy || enhanceMaxed || enhanceBlocked}'), 'the button is disabled on shortfall');
});

test("the What's New feed names the upgrade fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-upgrade-means-improved');
  assert.ok(note, 'the upgrade note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /disabled|shortfall|materials/i);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-craft-means-created'),
    'the upgrade note stays ahead of the craft note',
  );
});
