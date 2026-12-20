import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

const glyphs = read('web/src/glyphs.tsx');
const aliases = new Map<string, string>();
for (const match of glyphs.matchAll(/^\s*['"]?([\w-]+)['"]?:\s*['"]([\w-]+)['"],?$/gm)) {
  aliases.set(match[1]!, match[2]!);
}
const shapes = new Set<string>();
for (const match of glyphs.matchAll(/case '([\w-]+)':/g)) shapes.add(match[1]!);

test('every named glyph and content icon resolves to a drawn mark, not the generic rune', () => {
  // 'rune' is the deliberate generic mark used by the search box.
  const names = new Set<string>();
  for (const file of [
    'web/src/screens/GameShell.tsx',
    'web/src/panels/Daily.tsx',
    'web/src/panels/Explore.tsx',
    'web/src/panels/Combat.tsx',
    'web/src/panels/Settings.tsx',
    'web/src/panels/Abilities.tsx',
    'web/src/components/AvatarCard.tsx',
    'web/src/screens/CharacterGate.tsx',
    'web/src/panels/WorldMap.tsx',
    'web/src/panels/Character.tsx',
  ]) {
    for (const match of read(file).matchAll(/<Glyph\s+name="([\w-]+)"/g)) names.add(match[1]!);
  }
  for (const match of read('server/content/items.ts').matchAll(/icon:\s*'([\w-]+)'/g)) names.add(match[1]!);
  for (const match of read('server/content/abilities.ts').matchAll(/icon:\s*'([\w-]+)'/g)) names.add(match[1]!);
  for (const match of read('server/content/enemies.ts').matchAll(/icon:\s*'([\w-]+)'/g)) names.add(match[1]!);
  for (const match of read('server/content/achievements.ts').matchAll(/icon:\s*'([\w-]+)'/g)) names.add(match[1]!);
  for (const match of read('server/content/goals.ts').matchAll(/icon:\s*'([\w-]+)'/g)) names.add(match[1]!);

  assert.ok(shapes.size >= 20, 'the glyph set still defines its families');
  for (const name of names) {
    if (name === 'rune') continue;
    const family = aliases.get(name);
    assert.ok(family, `${name} has no glyph alias and would draw the generic rune`);
    assert.ok(shapes.has(family), `${name} maps to unknown family ${family}`);
  }
  assert.equal(aliases.get('ward'), 'ward', 'the shield mark draws its own shape');
  assert.equal(aliases.get('aura'), 'aura');
  assert.equal(aliases.get('mask'), 'mask');
  assert.equal(aliases.get('eye'), 'eye');
  assert.equal(aliases.get('bolt'), 'bolt');
  assert.equal(aliases.get('bomb'), 'orb');
  assert.equal(aliases.get('undead'), 'beast');
  assert.match(glyphs, /case 'eye':/, 'the scouting and incoming marks draw an eye');
});

test('header gold uses the coin mark, never the gear mark, and names gold in text', () => {
  const shell = read('web/src/screens/GameShell.tsx');
  assert.match(shell, /<div className="header-gold mono" title="Gold">\s*<Glyph name="coin" size=\{14\} \/>/);
  assert.match(shell, /<span className="sr-only">Gold: <\/span>/);
  assert.doesNotMatch(shell, /header-gold[\s\S]{0,160}<Glyph name="tag"/, 'gold is not drawn as gear');
});

test('daily ladder marks are written in words, not carried by an icon alone', () => {
  const daily = read('web/src/panels/Daily.tsx');
  assert.match(daily, /className="daily-cosmetic"[^>]*>\s*\+ cosmetic\s*<\/span>/);
  assert.match(daily, /rung\.done && <Chip color="var\(--good\)">✓ done<\/Chip>/);
  assert.doesNotMatch(daily, /<Glyph name="moth"/, 'the frost mark is not reused for a cosmetic reward');
});

test('First Steps states are announced, and the hidden-text utility exists', () => {
  const card = read('web/src/components/FirstStepsCard.tsx');
  assert.match(card, /<span className="sr-only">\{step\.done \? 'done: ' : 'to do: '\}<\/span>/);
  assert.match(read('web/src/styles.css'), /\.sr-only\s*\{/);
});
