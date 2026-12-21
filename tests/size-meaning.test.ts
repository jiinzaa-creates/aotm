/**
 * Guard: relative size means the same thing everywhere.
 *
 * Batch 658. A sigil must draw at a real, shared box on every surface; an
 * entity's size must not depend on rarity, tier, rank or power; and an icon
 * must still fit its own column when the layout narrows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

/** The declarations of one exact selector, e.g. `.sigil`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped} \\{`, 'm').exec(css);
  assert.ok(match, `${selector} has no rule`);
  const start = match.index + match[0].length;
  const end = css.indexOf('}', start);
  assert.ok(end > start, `${selector} rule is not closed`);
  return css.slice(start, end);
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(resolve(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(resolve(ROOT, rel)).isDirectory()) out.push(...sourceFiles(rel));
    else if (rel.endsWith('.tsx')) out.push(rel);
  }
  return out;
}

const styles = read('web/src/styles.css');
const ui = read('web/src/ui.tsx');

test('every sigil draws at a real shared box: 44px default, 34px inside a shop row', () => {
  const base = rule(styles, '.sigil');
  assert.match(base, /width:\s*44px;/, 'the base sigil has a 44px width');
  assert.match(base, /height:\s*44px;/, 'the base sigil has a 44px height');
  assert.match(ui, /size = 44,/, 'the Sigil component default is the same 44px');
  assert.match(ui, /style=\{\{ color, width: size, height: size \}\}/, 'Sigil passes the shared box inline');
  assert.match(ui, /<Glyph name=\{icon\} size=\{size \* 0\.62\} \/>/, 'the glyph scales from that box');

  const row = rule(styles, '.shop-entry .sigil');
  assert.match(row, /width:\s*34px;/);
  assert.match(row, /height:\s*34px;/);
  const market = read('web/src/panels/Market.tsx');
  assert.match(
    market,
    /<Sigil icon=\{entry\.icon\} size=\{34\} color="var\(--accent\)" \/>/,
    'the merchant stock row uses the same 34px sigil box',
  );
});

test('colour-switch sigils rely on the shared base box, never an ad-hoc size', () => {
  const allowed = new Set([
    'web/src/panels/CrossBoss.tsx',
    'web/src/panels/Pass.tsx',
    'web/src/panels/Cosmetics.tsx',
    'web/src/panels/Housing.tsx',
  ]);
  const found: string[] = [];
  for (const file of sourceFiles('web/src')) {
    const source = read(file);
    for (const match of source.matchAll(/<div\s+className="sigil"[\s\S]*?\/>/g)) {
      found.push(file);
      assert.ok(allowed.has(file), `${file} draws a bare colour-switch sigil`);
      const tag = match[0];
      assert.doesNotMatch(tag, /\b(width|height|fontSize)\s*:/, `${file} must not set an ad-hoc size on a switch sigil`);
      assert.match(tag, /background:/, `${file}'s switch sigil carries the colour gradient`);
    }
  }
  assert.ok(found.length >= 8, 'cosmetic, housing, pass and rift switches still exist');
  // The same base rule is what gives each of them a box, so they match each other.
  assert.match(read('web/src/panels/CrossBoss.tsx'), /className="sigil"/);
  for (const file of ['Pass.tsx', 'Cosmetics.tsx', 'Housing.tsx']) {
    assert.match(read(`web/src/panels/${file}`), /className="sigil"/, `${file} still uses the shared switch`);
  }
});

test('the ability card uses the shared Sigil at 44px instead of a hand-built span', () => {
  const abilities = read('web/src/panels/Abilities.tsx');
  assert.match(abilities, /\bSigil,/, 'Abilities imports the shared Sigil');
  assert.match(abilities, /<Sigil icon=\{ability\.icon\} size=\{44\} color=\{treeColor\} \/>/);
  assert.doesNotMatch(abilities, /<span className="sigil" style=\{\{ color: treeColor, width: 44, height: 44 \}\}>/);
  assert.doesNotMatch(abilities, /<Glyph name=\{ability\.icon\} size=\{27\} \/>/);
});

test('achievement and ambition icons keep their 34px box inside a 34px column at narrow widths', () => {
  for (const [css, row, icon] of [
    ['web/src/panels/Achievements.css', '.ach-row', '.ach-icon'],
    ['web/src/panels/Goals.css', '.goal-row', '.goal-icon'],
  ] as const) {
    const source = read(css);
    assert.match(rule(source, row), /grid-template-columns:\s*34px minmax\(0, 1fr\) auto;/, `${row} keeps its 34px track`);
    const box = rule(source, icon);
    assert.match(box, /width:\s*34px;/);
    assert.match(box, /height:\s*34px;/);
    const phone = source.slice(source.indexOf('@media (max-width: 760px)'));
    assert.match(phone, /grid-template-columns:\s*34px minmax\(0, 1fr\);/, `${row} keeps a 34px track on a phone`);
    assert.doesNotMatch(phone, /grid-template-columns:\s*30px/, `${row} no longer shrinks the track below the icon`);
  }
});

test('an entity size never depends on rarity, tier, rank or power', () => {
  const offenders: string[] = [];
  for (const file of sourceFiles('web/src')) {
    const source = read(file);
    for (const match of source.matchAll(/<Sigil\b[\s\S]*?\/>/g)) {
      const tag = match[0];
      const size = /\bsize=\{([^}]*)\}/.exec(tag);
      if (size) {
        if (!/^\d+$/.test(size[1]!.trim())) offenders.push(`${file}: sigil size is not one constant`);
        if (/rarity|tier|rank|power|level/i.test(size[1]!)) offenders.push(`${file}: sigil size follows a value`);
      }
    }
    for (const match of source.matchAll(/<CompanionSigil\b[\s\S]*?\/>/g)) {
      const size = /\bsize=\{([^}]*)\}/.exec(match[0]);
      if (size && !/^\d+$/.test(size[1]!.trim())) offenders.push(`${file}: companion sigil size is not one constant`);
    }
    for (const match of source.matchAll(/<AvatarCard\b[\s\S]*?\/>/g)) {
      const tag = match[0];
      assert.doesNotMatch(tag, /size=\{/, `${file} picks an avatar size from a value`);
      if (/\bsize=/.test(tag)) assert.match(tag, /\bsize="(sm|md|lg)"/, `${file} uses a named avatar size`);
    }
  }
  assert.deepEqual(offenders, [], 'size never stands for rarity, tier, rank or power');
});

test('the What\'s New feed names the size fixes', () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-size-switches-fit-their-rows');
  assert.ok(note, 'the size note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /colour switch at a full, steady size/);
  assert.match(note.body, /narrow screens/);
  assert.match(note.body, /never stands for power, rarity or rank/);
});
