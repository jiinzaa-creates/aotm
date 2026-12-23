import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('travel uses the shared travel stamina quote', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/world.ts'), 'utf8');
  assert.match(source, /travelStaminaQuote\(charId, to\.danger\)/);
});