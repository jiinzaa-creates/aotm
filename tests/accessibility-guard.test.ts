import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

import { appliedDamageNumbers } from '../web/src/combat-motion.ts';

test('styles respect prefers-reduced-motion', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/styles.css'), 'utf8');
  assert.match(source, /prefers-reduced-motion/);
});

test('the Reduce motion setting stills combat numbers instead of hiding them', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/styles.css'), 'utf8');
  assert.match(source, /html\.reduce-motion \.float-num\s*\{\s*animation:\s*none;\s*\}/);
  assert.match(source, /html\.reduce-motion \.orbit-ring\s*\{\s*display:\s*none;\s*\}/);
});

test('zero or negative damage numbers draw no float and no hit cue', () => {
  const raw = [
    { target: 'player', amount: 0, kind: 'heal' },
    { target: 'enemy', amount: -2, kind: 'hit' },
    { target: 'enemy', amount: 17, kind: 'crit' },
  ];
  assert.deepEqual(appliedDamageNumbers(raw), [raw[2]]);
  const server = readFileSync(resolve(ROOT, 'server/game/combat.ts'), 'utf8');
  assert.match(server, /if \(applied > 0\) numbers\.push\(\{ target: 'player', amount: applied, kind: 'heal' \}\)/);
});