/**
 * Guard: a texture or pattern means the same thing everywhere.
 *
 * Batch 660. A dashed outline is never a lock; locked rows share one dimmed
 * solid treatment and keep a word label. The side-rail presence rows print the
 * place in words, matching the Explore list, so the glowing dot is never the
 * only cue. Decorative patterns (sigil glow, orbit rings, checkerboard only in
 * the operator paperdoll studio) carry no rarity, tier, danger or availability
 * claim, and reduced motion still stops every pattern animation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

/** The declarations of one exact selector, e.g. `.presence.here`. */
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

test('locked rows share one dimmed solid treatment; dashed borders stay for empty and optional places', () => {
  const inventory = read('web/src/panels/Inventory.css');
  const craftLocked = rule(inventory, '.craft-row.locked');
  assert.match(craftLocked, /opacity:\s*0\.72;/, 'an undiscovered recipe stays dimmed');
  assert.doesNotMatch(craftLocked, /dashed|dotted/, 'a locked recipe is not drawn with the empty-slot dashed border');
  assert.match(rule(inventory, '.craft-row'), /border:\s*1px solid var\(--line-soft\);/);

  for (const [cssPath, selector] of [
    ['web/src/styles.css', '.route.locked'],
    ['web/src/styles.css', '.offer.locked'],
    ['web/src/styles.css', '.quest-card.locked'],
    ['web/src/styles.css', '.raid-card.locked'],
    ['web/src/styles.css', '.companion-card.locked'],
    ['web/src/panels/Market.css', '.shop-entry.locked'],
  ] as const) {
    const body = rule(read(cssPath), selector);
    assert.match(body, /opacity:/, `${selector} shares the dimmed locked treatment`);
    assert.doesNotMatch(body, /dashed|dotted/, `${selector} does not use an empty-slot pattern for locked state`);
  }

  const craftSource = read('web/src/panels/Inventory.tsx');
  assert.match(craftSource, /<strong>Undiscovered \{recipe\.profession\} recipe<\/strong>/, 'the recipe names its hidden state');
  assert.match(craftSource, /<p className="fineprint">Unlock: \{recipe\.unlock\}<\/p>/, 'the unlock condition is printed');
  assert.match(craftSource, />\s*Locked\s*<\/button>/, 'the disabled action says Locked in words');

  // Dashed still marks the not-yet-filled places, and each one carries a word.
  assert.match(rule(read('web/src/panels/Inventory.css'), '.loadout-card'), /border:\s*1px dashed/);
  assert.match(rule(read('web/src/panels/Inventory.css'), '.loadout-card.filled'), /border-style:\s*solid/);
  assert.match(read('web/src/panels/Inventory.tsx'), /\{loadout \? \(blocked > 0 \? `\$\{blocked\} blocked` : 'ready'\) : 'empty'\}/);
  assert.match(rule(read('web/src/styles.css'), '.empty'), /border:\s*1px dashed/);
  assert.match(rule(read('web/src/ui.css'), '.ui-empty'), /border:\s*1px dashed/);
  assert.match(rule(read('web/src/styles.css'), '.gate-card.add'), /border-style:\s*dashed/);
  assert.match(rule(read('web/src/panels/social-kit.css'), '.mail-attach-pick'), /dashed/);
  assert.match(rule(read('web/src/styles.css'), '.paperdoll-gap'), /border:\s*1px dashed/);
  assert.match(read('web/src/panels/PaperdollPreview.tsx'), /<span className="paperdoll-gap">no base<\/span>/);
});

test('the side-rail presence row prints the place in words, so the glowing dot is not the only cue', () => {
  const shell = read('web/src/screens/GameShell.tsx');
  assert.match(shell, /const here = player\.locationId === state\.location\.id;/);
  assert.match(shell, /<span className="presence-where mono">\{here \? 'here' : player\.locationName\}<\/span>/);
  assert.match(shell, /<span className=\{`presence \$\{here \? 'here' : ''\}`\} aria-hidden="true" \/>/);

  const css = read('web/src/styles.css');
  assert.match(rule(css, '.presence.here'), /box-shadow:\s*0 0 8px var\(--good\);/);
  assert.match(rule(css, '.presence-row .presence-where'), /color:\s*var\(--ink-3\);/);
  assert.match(rule(css, '.presence-row .presence-where'), /text-overflow:\s*ellipsis;/);
});

test('the same player carries the same presence dot and place text on Explore and the side rail', () => {
  const explore = read('web/src/panels/Explore.tsx');
  const shell = read('web/src/screens/GameShell.tsx');
  for (const [name, source] of [
    ['Explore', explore],
    ['GameShell', shell],
  ] as const) {
    assert.match(source, /className=\{`presence \$\{(?:here|player\.locationId === location\.id) \? 'here' : ''\}`\}/, `${name} uses the shared here class`);
    assert.match(source, /player\.locationName/, `${name} prints the server's location name`);
  }
  assert.match(explore, /level \{player\.level\} · power \{player\.power\} · \{player\.locationName\}/);
  const files = sourceFiles('web/src');
  const renderers = files.filter((file) => file.endsWith('.tsx') && /className=\{`presence \$\{/.test(read(file)));
  assert.deepEqual(renderers.sort(), ['web/src/panels/Explore.tsx', 'web/src/screens/GameShell.tsx'], 'both presence lists share one dot class');
});

test('decorative patterns never claim rarity, tier, danger or availability', () => {
  const styles = read('web/src/styles.css');
  const sigil = rule(styles, '.sigil');
  assert.match(sigil, /box-shadow:\s*\n?\s*0 0 22px -8px currentColor,/, 'every sigil glow uses the same currentColor weight');
  assert.doesNotMatch(sigil, /rarity|tier|boss|locked|ready|danger/i, 'the sigil glow does not read a state');
  for (const file of sourceFiles('web/src')) {
    if (!file.endsWith('.css')) continue;
    const css = read(file);
    assert.doesNotMatch(css, /\.sigil\.(?:rare|epic|legendary|boss|elite|locked)\b/, `${file} has no rarity or state sigil pattern`);
    assert.doesNotMatch(css, /\.sigil\.[a-z-]+\s*\{[^}]*box-shadow/, `${file} does not vary the sigil glow by state`);
  }
  const rings = rule(styles, '.orbit-ring');
  assert.match(rings, /border:\s*1px dashed #ffffff1f;/);
  assert.match(rule(styles, '.orbit-ring.two'), /border-style:\s*dotted;/);
  assert.match(rule(styles, '.combat.boss-fight .combat-arena'), /background:\s*radial-gradient/);
  assert.match(read('web/src/panels/Combat.tsx'), /\{enemy\.isBoss \? 'boss' : enemy\.archetype\} · level \{enemy\.level\}/, 'the boss pattern sits beside the word boss');

  // The only checkerboard is the transparency proof in the operator's studio.
  const checkerboard = sourceFiles('web/src').filter((file) => /repeating-conic-gradient/.test(read(file)));
  assert.deepEqual(checkerboard, ['web/src/styles.css']);
  assert.match(rule(styles, '.paperdoll-segments img'), /repeating-conic-gradient/, 'the checkerboard marks transparency');
  assert.doesNotMatch(styles, /repeating-linear-gradient/, 'no stripe pattern implies a state anywhere');
  const admin = read('web/src/panels/Admin.tsx');
  assert.match(admin, /import \{ PaperdollStudio \} from '\.\/PaperdollPreview\.tsx';/);
  const importers = sourceFiles('web/src').filter((file) => file.endsWith('.tsx') && /from '\.\/PaperdollPreview\.tsx'|from '\.\.\/panels\/PaperdollPreview\.tsx'/.test(read(file)));
  assert.deepEqual(importers, ['web/src/panels/Admin.tsx'], 'the paperdoll checkerboard surface stays operator-only');
});

test('reduced motion stops every pattern animation', () => {
  const styles = read('web/src/styles.css');
  const reduced = styles.slice(styles.indexOf('@media (prefers-reduced-motion: reduce)'));
  for (const selector of ['.quest-tracker.ready', '.splash-rune', '.socket-dot.connecting', '.toast', '.orbit-ring', '.pulse', '.float-num']) {
    assert.ok(reduced.includes(selector), `${selector} stops under reduced motion`);
  }
  const avatar = read('web/src/components/avatar.css');
  const avatarReduced = avatar.slice(avatar.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(avatarReduced, /\.avatar-base-aura::before/);
  assert.match(avatarReduced, /animation:\s*none !important;/);
});

test("other pattern cues keep their words, and the What's New feed names the pattern fixes", () => {
  const styles = read('web/src/styles.css');
  assert.match(read('web/src/screens/GameShell.tsx'), /\{pinnedQuest\.status === 'complete' && <span className="tracker-flag">claim now<\/span>\}/, 'the pulsing tracker says claim now');
  assert.match(read('web/src/panels/WorldMap.tsx'), /\{here \? 'Here' : locked \? 'Locked' : closed \? 'Closed' : 'Open'\}/, 'the world card glow carries a state word');
  const sideDot = rule(styles, '.side-dot');
  assert.match(sideDot, /box-shadow:\s*0 0 8px var\(--danger\);/);
  assert.match(read('web/src/screens/GameShell.tsx'), /<i className="side-dot" aria-label=\{`\$\{chatUnread\} new message\(s\)`\} \/>/);

  const note = NOTES.find((entry) => entry.id === '2026-12-21-patterns-keep-one-meaning');
  assert.ok(note, 'the pattern note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /Undiscovered crafting recipes/);
  assert.match(note.body, /dashed outline/);
  assert.match(note.body, /nearby player row now says in words/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-shape-marks-say-what-they-mean'),
    'the pattern note stays in the 2026-12-21 run ahead of the shape note',
  );
});
