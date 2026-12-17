import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('character creation starts with ten allocation points', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/screens/CreationScreen.tsx'), 'utf8');
  assert.match(source, /const remaining = 10 - spent;/);
});