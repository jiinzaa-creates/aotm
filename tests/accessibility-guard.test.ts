import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('styles respect prefers-reduced-motion', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/styles.css'), 'utf8');
  assert.match(source, /prefers-reduced-motion/);
});