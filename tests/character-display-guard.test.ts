import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('every character surface draws the one AvatarCard', () => {
  const surfaces = [
    'web/src/screens/CreationScreen.tsx',
    'web/src/panels/Character.tsx',
    'web/src/panels/Social.tsx',
    'web/src/panels/Cosmetics.tsx',
    'web/src/panels/Guild.tsx',
    'web/src/panels/Party.tsx',
    'web/src/panels/Arena.tsx',
    'web/src/panels/Rankings.tsx',
  ];
  for (const path of surfaces) {
    const source = readFileSync(resolve(ROOT, path), 'utf8');
    assert.match(source, /AvatarCard/, `${path} renders the one card`);
  }
});

test('the face anchor always states its source', () => {
  const source = readFileSync(resolve(ROOT, 'server/content/faceanchors.ts'), 'utf8');
  assert.match(source, /source: 'measured'|source: 'canonical'/);
  const card = readFileSync(resolve(ROOT, 'web/src/components/AvatarCard.tsx'), 'utf8');
  assert.match(card, /source: 'canonical'/, 'a payload without an anchor keeps the canonical head honestly');
});

test('the warp cache key names the target body', () => {
  const source = readFileSync(resolve(ROOT, 'web/src/components/avatarwarpcanvas.ts'), 'utf8');
  assert.match(source, /warp\.target/, 'the cache key includes the body being worn');
});