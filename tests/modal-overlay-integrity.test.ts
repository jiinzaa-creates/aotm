import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('Modal names itself from its heading and locks background scroll', () => {
  const ui = source('web/src/ui.tsx');
  assert.match(ui, /aria-labelledby=\{title \? titleId : undefined\}/, 'Modal uses aria-labelledby');
  assert.match(ui, /lockScroll\(\)/, 'Modal locks scroll on open');
  assert.match(ui, /unlockScroll\(\)/, 'Modal unlocks scroll on close');
  assert.match(ui, /isConnected \|\| document\.contains\(previous\)/, 'Modal restores focus safely');
});

test('LegalOverlay names itself from its heading and locks background scroll', () => {
  const legal = source('web/src/panels/Legal.tsx');
  assert.match(legal, /aria-labelledby=\{`legal-title-\$\{id\}`\}/, 'LegalOverlay uses aria-labelledby');
  assert.match(legal, /lockScroll\(\)/, 'LegalOverlay locks scroll on open');
  assert.match(legal, /unlockScroll\(\)/, 'LegalOverlay unlocks scroll on close');
  assert.match(legal, /isConnected \|\| document\.contains\(previous\)/, 'LegalOverlay restores focus safely');
});

test('Only the topmost overlay answers Escape and Back', () => {
  const ui = source('web/src/ui.tsx');
  const legal = source('web/src/panels/Legal.tsx');
  assert.match(ui, /modalStack\[modalStack\.length - 1\] !== id/, 'Modal guards on the top of the stack');
  assert.match(legal, /topModal\(\) !== id/, 'LegalOverlay guards on the top of the stack');
});