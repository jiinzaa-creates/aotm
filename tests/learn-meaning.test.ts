/**
 * Guard: learn means learned (Batch 784).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('learnAbility re-checks already-known inside every payment path', () => {
  const source = read('server/game/world.ts');
  assert.ok(source.includes("if (alreadyKnown) throw new HttpError(400, 'You already know that ability.', 'already_known');"));
  const count = (source.match(/alreadyKnown/g) ?? []).length;
  assert.ok(count >= 3, `expected at least 3 alreadyKnown guards, got ${count}`);
});
