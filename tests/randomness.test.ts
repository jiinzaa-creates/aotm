import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('gathering roll is computed in server code', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/world.ts'), 'utf8');
  assert.match(source, /function rollFloatLocal\(\): number/);
});