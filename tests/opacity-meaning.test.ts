/**
 * Guard: dimness means disabled, never the opposite.
 *
 * Batch 661. An empty saved loadout slot is an instruction to take that piece
 * off when the loadout is applied, so it stays at full strength and the
 * Loadouts panel and slot title say what it does. Disabled, locked, claimed and
 * unreached states keep their dim treatment and always name the state in words.
 * Decorative softening (icons, hair art, background dots, carets) stays on the
 * decorative element and never marks a usable card as disabled.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

/** The declarations of one exact selector, e.g. `.choice:disabled`. */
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

test('an empty saved loadout slot is not dimmed like a disabled control and says what it does', () => {
  const inventoryCss = read('web/src/panels/Inventory.css');
  const emptySlot = rule(inventoryCss, '.loadout-slot.empty');
  assert.doesNotMatch(emptySlot, /opacity:/, 'an empty saved slot is an active take-off instruction, not a disabled control');
  assert.match(emptySlot, /color:\s*var\(--ink-3\);/, 'the empty slot is marked by muted text, not opacity');

  // Disabled controls keep their shared dim steps.
  const styles = read('web/src/styles.css');
  assert.match(rule(styles, '.btn:disabled'), /opacity:\s*0\.45;/);
  assert.match(rule(styles, '.choice:disabled'), /opacity:\s*0\.55;/);
  assert.match(rule(styles, '.topnav-item:disabled'), /opacity:\s*0\.35;/);
  assert.match(rule(styles, '.ability-btn:disabled'), /opacity:\s*0\.5;/);
  assert.match(rule(read('web/src/components/appearance.css'), '.appearance-option:disabled'), /opacity:\s*0\.45;/);

  const inventory = read('web/src/panels/Inventory.tsx');
  assert.match(
    inventory,
    /An empty slot takes that piece off when you\n\s*apply the loadout\./,
    'the Loadouts panel legend says what an empty slot does',
  );
  assert.match(inventory, /`\$\{slot\.label\}: empty — takes this piece off when applied`/, 'the slot tooltip names the action');
  assert.match(
    inventory,
    /\{slot\.status === 'empty' && \(\s*<span className="sr-only">empty, takes this piece off when applied: <\/span>\s*\)\}/,
    'the slot announces its empty take-off state to assistive tech',
  );

  // The server truth this presentation must match: an empty saved slot takes the piece off.
  assert.match(
    read('tests/loadouts.test.ts'),
    /\/\/ An empty saved slot means "take this off", not "leave it as it is"\./,
    'the server test still defines an empty saved slot as take-off',
  );
});

test('locked, claimed and closed states keep one dim treatment with a word label on every surface', () => {
  const checks: { css: string; selector: string; source: string; label: RegExp }[] = [
    { css: 'web/src/panels/Bounties.css', selector: '.bounty-card.is-claimed', source: 'web/src/panels/Bounties.tsx', label: /<Chip color="var\(--good\)">claimed<\/Chip>/ },
    { css: 'web/src/panels/Market.css', selector: '.shop-entry.locked', source: 'web/src/panels/Market.tsx', label: /needs level \$\{entry\.minLevel\}/ },
    { css: 'web/src/panels/Pass.css', selector: '.pass-tier.claimed', source: 'web/src/panels/Pass.tsx', label: /<Chip color="var\(--good\)">claimed<\/Chip>/ },
    { css: 'web/src/panels/Inventory.css', selector: '.craft-row.locked', source: 'web/src/panels/Inventory.tsx', label: />\s*Locked\s*<\/button>/ },
    { css: 'web/src/styles.css', selector: '.route.locked', source: 'web/src/panels/Explore.tsx', label: /\? ` · \$\{portal\.locked\}`/ },
    { css: 'web/src/styles.css', selector: '.offer.locked', source: 'web/src/panels/Abilities.tsx', label: /<Chip color="var\(--muted\)">\{offer\.locked\}<\/Chip>/ },
    { css: 'web/src/styles.css', selector: '.quest-card.locked', source: 'web/src/panels/Quests.tsx', label: /<Chip color="var\(--muted\)">\{quest\.locked\}<\/Chip>/ },
    { css: 'web/src/styles.css', selector: '.world-card.locked', source: 'web/src/panels/WorldMap.tsx', label: /\{here \? 'Here' : locked \? 'Locked' : closed \? 'Closed' : 'Open'\}/ },
    { css: 'web/src/styles.css', selector: '.location-tile.unknown', source: 'web/src/panels/WorldMap.tsx', label: /place\.reached \? ' · charted' : ' · uncharted'/ },
    { css: 'web/src/styles.css', selector: '.raid-card.locked', source: 'web/src/panels/Raids.tsx', label: /state === 'cleared' \? 'cleared' : state === 'open' \? 'open' : 'locked'/ },
    { css: 'web/src/styles.css', selector: '.companion-card.locked', source: 'web/src/panels/Character.tsx', label: /\{entry\.unlocked \? 'Claim' : 'Locked'\}/ },
  ];
  for (const check of checks) {
    assert.match(rule(read(check.css), check.selector), /opacity:/, `${check.selector} keeps its dim treatment`);
    assert.match(read(check.source), check.label, `${check.selector} carries a visible word label`);
  }

  // Closed origins and locked ears explain themselves in words, not by dimness alone.
  assert.match(read('web/src/screens/CreationScreen.tsx'), /\{closed && <span className="choice-perk">Closed until \{option\.opensOn\}<\/span>\}/);
  assert.match(
    read('web/src/components/AppearancePicker.tsx'),
    /This species grows its own ears, so the shape stays fixed\./,
  );
  assert.match(read('web/src/components/TopNav.tsx'), /title=\{disabled \? 'Finish the fight first' : item\.label\}/);
  // Cooling arts are disabled and show the remaining rounds beside the dim.
  assert.match(read('web/src/panels/Combat.tsx'), /\{!ability\.ready && <span className="cooldown-badge">\{ability\.cooldownLeft\}<\/span>\}/);
  // A self row is dimmed only beside a visible you label.
  const guild = read('web/src/panels/Guild.tsx');
  assert.match(guild, /\{isSelf \? 'you · ' : ''\}/);
  assert.match(guild, /\{contributor\.you \? ' · you' : ''\}/);
  assert.match(rule(read('web/src/styles.css'), '.player-row.self'), /opacity:\s*0\.85;/);
});

test('decorative and cosmetic translucency never marks a card or entity as disabled', () => {
  const styles = read('web/src/styles.css');
  assert.match(rule(styles, 'body::before'), /opacity:\s*0\.35;/, 'the dot texture is fixed decoration');
  assert.match(rule(styles, '.topnav-btn::before'), /opacity:\s*0\.6;/, 'the caret is decorative');
  const inventoryCss = read('web/src/panels/Inventory.css');
  assert.match(rule(inventoryCss, '.bag-card-icon'), /opacity:\s*0\.9;/, 'only the icon shell softens');
  assert.doesNotMatch(rule(inventoryCss, '.bag-card'), /opacity:/, 'a usable bag card is never dimmed as a whole');
  assert.match(read('web/src/components/avatar.css'), /\.avatar-face-art\.avatar-hair \{\s*opacity:\s*0\.92;/);

  // No player-facing source sets an inline opacity on a state or standing.
  for (const file of sourceFiles('web/src')) {
    if (!file.endsWith('.tsx')) continue;
    const source = read(file);
    assert.doesNotMatch(source, /opacity\s*:\s*(?:locked|disabled|claimed|0\.)/i, `${file} carries no inline state opacity`);
  }
});

test("the What's New feed names the opacity fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-empty-loadout-slots-say-what-they-do');
  assert.ok(note, 'the opacity note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /Empty slots in a saved loadout/);
  assert.match(note.body, /no longer look faded/);
  assert.match(note.body, /takes that piece off/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-patterns-keep-one-meaning'),
    'the opacity note stays in the 2026-12-21 run ahead of the pattern note',
  );
});
