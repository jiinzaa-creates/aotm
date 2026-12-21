/**
 * Guard: shape means the same thing everywhere.
 *
 * Batch 659. A shape may never be the only cue for a standing: a vow pip is a
 * clear square with its vow count in words beside it, the rarity dot is one
 * shared mark on every surface (including the Codex list), and the appearance
 * picker explains its circle and diamond marks. Cosmetic aura shapes come from
 * free choices and never carry rarity, tier, rank or power.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';
import { CONSTRAINTS, prestigePips } from '../server/content/prestige.ts';
import { RARITIES } from '../server/content/items.ts';
import { AURA_STYLES } from '../server/content/customization.ts';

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
    else if (rel.endsWith('.tsx') || rel.endsWith('.css')) out.push(rel);
  }
  return out;
}

test('a vow pip is a clear square and the row prints the vow count in words', () => {
  const css = read('web/src/components/PrestigePips.css');
  const source = read('web/src/components/PrestigePips.tsx');
  assert.match(rule(css, '.prestige-pip'), /border-radius:\s*50%;/, 'a journey pip is round');
  const vow = rule(css, '.prestige-pip.constraint');
  assert.match(vow, /width:\s*7px;/);
  assert.match(vow, /height:\s*7px;/);
  assert.match(vow, /border-radius:\s*1px;/, 'the vow square has clear corners, not a rounded near-circle');
  assert.doesNotMatch(vow, /border-radius:\s*(50%|2px)/);
  assert.match(rule(css, '.prestige-vow'), /color:\s*var\(--muted\)/);

  assert.match(
    source,
    /const vowCount = \(pips \?\? \[\]\)\.filter\(\(pip\) => pip\.kind === 'constraint'\)\.length;/,
    'the row counts the real vow pips from the server list',
  );
  assert.match(source, /\{vowCount > 0 && \(/);
  assert.match(source, /<span className="prestige-vow mono">/);
  assert.match(source, /\{vowCount\} vow\{vowCount === 1 \? '' : 's'\}/, 'the vow count is written in words');
  assert.match(source, /aria-label=\{title\}/, 'the full pip labels stay announced');
});

test('the same pip list and shapes draw on every surface, never a local copy', () => {
  const pips = prestigePips(2, [CONSTRAINTS[0]!.title], null);
  assert.deepEqual(pips.map((pip) => pip.kind), ['journey', 'journey', 'constraint']);
  const source = read('web/src/components/PrestigePips.tsx');
  assert.match(source, /className=\{`prestige-pip \$\{pip\.kind\}`\}/, 'the server kind picks the shared shape');

  for (const surface of [
    'web/src/panels/Rankings.tsx',
    'web/src/panels/Guild.tsx',
    'web/src/panels/Arena.tsx',
    'web/src/panels/Character.tsx',
    'web/src/screens/GameShell.tsx',
  ]) {
    assert.match(read(surface), /<PrestigePips\b/, `${surface} draws the shared pips`);
  }
  const files = sourceFiles('web/src');
  const renderers = files.filter((file) => file.endsWith('.tsx') && /prestige-pip\b/.test(read(file)));
  assert.deepEqual(renderers, ['web/src/components/PrestigePips.tsx'], 'no panel hand-builds a pip shape');
  const cssOwners = files.filter((file) => file.endsWith('.css') && /\.prestige-pip\b/.test(read(file)));
  assert.deepEqual(cssOwners, ['web/src/components/PrestigePips.css'], 'one rule owns the pip shapes');
});

test('rarity keeps one shape: a dot and its name through RarityChip, the Codex list included', () => {
  const ui = read('web/src/ui.tsx');
  const chipStart = ui.indexOf('export function RarityChip');
  const chipEnd = ui.indexOf('export function timeAgo', chipStart);
  const chip = chipStart >= 0 && chipEnd > chipStart ? ui.slice(chipStart, chipEnd) : '';
  assert.ok(chip, 'RarityChip still exists');
  assert.match(chip, /suffix\?: string;/, 'the shared chip carries the Codex affix detail without a second shape');
  assert.match(chip, /<i className="ui-rarity-dot" style=\{\{ background: color \}\} aria-hidden="true" \/>/);
  assert.match(chip, /\{label\}/, 'the rarity is always named in text');
  assert.match(chip, /title=\{label\}/);
  assert.match(rule(read('web/src/ui.css'), '.ui-rarity-dot'), /border-radius:\s*50%;/, 'the rarity mark is one round dot');

  const codex = read('web/src/panels/Codex.tsx');
  assert.match(
    codex,
    /<RarityChip key=\{rarity\.id\} rarity=\{rarity\.id\} suffix=\{`· \$\{rarity\.affixes\} affixes`\} \/>/,
    'the Codex rarity list uses the shared chip, not an ad-hoc chip',
  );
  assert.doesNotMatch(codex, /<Chip key=\{rarity\.id\} color=\{rarityColor\(rarity\.id\)\}>/);
  assert.match(codex, /\bRarityChip,/, 'Codex imports the shared RarityChip');
  assert.doesNotMatch(codex, /\brarityColor,/, 'Codex no longer has a local rarity chip');
  assert.match(
    read('web/src/panels/Abilities.tsx'),
    /RARITY_ORDER\.map\(\(key\) => \(\s*<RarityChip key=\{key\} rarity=\{key\} \/>/,
    'the ability legend draws the same RarityChip',
  );
  assert.equal(RARITIES.length, 9, 'all nine server rarities are covered by the shared chip');
});

test('the appearance picker explains its circle and diamond marks', () => {
  const picker = read('web/src/components/AppearancePicker.tsx');
  assert.match(picker, /const hasMarks = catalog\.fields\.some/, 'the key shows only when marks are present');
  assert.match(picker, /<p className="fineprint appearance-key">/);
  assert.match(
    picker,
    /A circle marks a colour choice and a diamond marks a drawn art choice\. Any other choice has no mark\./,
    'the mark meanings are written where the player meets them',
  );
  assert.match(picker, /<span className="appearance-swatch" style=\{\{ background: option\.tint \}\} \/>/);
  assert.match(picker, /<span className="appearance-art-dot" aria-hidden="true" \/>/);
  assert.match(picker, /<span>\{option\.label\}<\/span>/, 'every option keeps its text label');

  const css = read('web/src/components/appearance.css');
  assert.match(rule(css, '.appearance-swatch'), /border-radius:\s*50%;/, 'a colour option is a round swatch');
  const art = rule(css, '.appearance-art-dot');
  assert.match(art, /border-radius:\s*2px;/);
  assert.match(art, /transform:\s*rotate\(45deg\);/, 'an art option is a diamond, never a second circle');
});

test('cosmetic shapes come from free choices and never from rarity, tier or rank', () => {
  const customization = read('server/content/customization.ts');
  for (const label of ['Glow', 'Flames', 'Orbit', 'Halo ring']) {
    assert.match(customization, new RegExp(`label: '${label}'`), `${label} stays a free base aura`);
  }
  const avatarCss = read('web/src/components/avatar.css');
  for (const style of AURA_STYLES.filter((entry) => entry !== 'none')) {
    assert.match(avatarCss, new RegExp(`\\.avatar-base-aura-${style}\\b`), `${style} draws its own named shape`);
  }
  const card = read('web/src/components/AvatarCard.tsx');
  assert.match(
    card,
    /'--avatar-frame': frame\?\.colors\[0\] \?\? 'var\(--line, #2a2f3d\)'/,
    'a frame dresses the border in its colours',
  );
  assert.match(card, /'--avatar-aura': aura\?\.colors\[0\] \?\? 'transparent'/, 'an aura dresses the ring in its colours');
  assert.doesNotMatch(
    card,
    /frame\?\.(rarity|tier|rank|power)|aura\?\.(rarity|tier|rank|power)/,
    'no cosmetic shape reads a standing',
  );

  const surfaceFiles = sourceFiles('web/src').filter((file) => file.endsWith('.tsx'));
  for (const file of surfaceFiles) {
    const source = read(file);
    // No card chooses a clip path or rotation from rarity, tier, rank or power.
    for (const match of source.matchAll(/(?:borderRadius|clipPath|transform)\s*:\s*([^,}\n]+)/g)) {
      assert.doesNotMatch(match[1]!, /rarity|tier|rank|power/i, `${file} shapes an entity from a standing`);
    }
  }
});

test("other shape marks keep their words, and the What's New feed names the shape fixes", () => {
  assert.match(
    read('web/src/components/FirstStepsCard.tsx'),
    /<span className="sr-only">\{step\.done \? 'done: ' : 'to do: '\}<\/span>/,
    'First Steps announces its mark',
  );
  assert.match(read('web/src/panels/Social.tsx'), /milestone\.claimed\s*\?\s*'claimed'/, 'mentorship marks keep a word');
  assert.match(read('web/src/panels/Pass.tsx'), /\{tier\.claimed && <Chip color="var\(--good\)">claimed<\/Chip>\}/);
  assert.match(read('web/src/panels/Goals.tsx'), /entry\.pinned && !entry\.completed && <span className="goal-pin">pinned<\/span>/);

  const note = NOTES.find((entry) => entry.id === '2026-12-21-shape-marks-say-what-they-mean');
  assert.ok(note, 'the shape note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /vow pip/);
  assert.match(note.body, /diamond marks/);
  assert.match(note.body, /rarity dot/);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) < NOTES.findIndex((entry) => entry.id === '2026-12-21-colours-match-meaning'),
    'the shape note stays in the 2026-12-21 run ahead of the colour note',
  );
});
