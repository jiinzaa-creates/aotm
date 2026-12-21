/**
 * Guard: rename means renamed (Batch 792).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('renameCharacter conditionally updates the character row so a racing rename cannot overwrite another', () => {
  const source = read('server/game/rename.ts');
  assert.match(source, /UPDATE characters SET name = \?, name_lower = \? WHERE id = \? AND name = \?/);
  assert.match(source, /if \(updated\.changes !== 1\)/);
});
