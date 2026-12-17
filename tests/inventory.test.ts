import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('appearance data carries only art and layer', () => {
  const source = readFileSync(resolve(ROOT, 'server/game/inventory.ts'), 'utf8');
  assert.match(source, /appearance\?: \{ art: string; layer: string \};/);
});