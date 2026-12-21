/**
 * Guard: one colour means one thing, and shared meanings use shared tokens.
 *
 * Batch 656. Colours that carry a server meaning (rarity, danger, good,
 * neutral/inactive) must come from the same source everywhere. Hardcoded copies
 * of a token drift apart, and a rarity colour on a surface that does not know
 * the item's rarity claims a tier the server never sent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(resolve(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(resolve(ROOT, rel)).isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.(tsx?|css)$/.test(name)) out.push(rel);
  }
  return out;
}

const styles = read('web/src/styles.css');
const rootTokens = new Map<string, string>();
const rootBlock = styles.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
for (const match of rootBlock.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6});/g)) {
  rootTokens.set(match[1]!, match[2]!.toLowerCase());
}

test('every rarity has one colour in the server data, the client map and the CSS tokens', () => {
  const server = read('server/content/items.ts');
  const serverRarities = new Map<string, string>();
  for (const match of server.matchAll(
    /\{\s*id:\s*'(\w+)',\s*name:\s*'[^']+',\s*color:\s*'(#[0-9a-fA-F]{6})'/g,
  )) {
    serverRarities.set(match[1]!, match[2]!.toLowerCase());
  }
  const glyphBlock = read('web/src/glyphs.tsx').split('export const RARITY_COLORS')[1] ?? '';
  const clientRarities = new Map<string, string>();
  for (const match of glyphBlock.matchAll(/^\s*(\w+):\s*'(#[0-9a-fA-F]{6})',$/gm)) {
    clientRarities.set(match[1]!, match[2]!.toLowerCase());
  }
  assert.equal(serverRarities.size, 9, 'all nine server rarities are read');
  for (const [id, color] of serverRarities) {
    assert.equal(clientRarities.get(id), color, `client rarity colour for ${id} matches the server`);
    assert.equal(rootTokens.get(`--${id}`), color, `CSS token --${id} matches the server rarity colour`);
  }
  assert.equal(clientRarities.size, serverRarities.size, 'the client map has no extra rarity names');
  assert.ok(!rootTokens.has('--mythic'), 'the mythical rarity token uses the server id, not an abbreviation');
});

test('the muted neutral token exists, survives high contrast, and no surface hardcodes its grey', () => {
  assert.equal(rootTokens.get('--muted'), '#8b93a7', 'muted is a shared token');
  assert.match(styles, /:root\.high-contrast\s*\{[^}]*--muted:/, 'high contrast strengthens muted');
  assert.doesNotMatch(styles, /var\(--muted,\s*#9aa4b2\)/, 'muted never falls back to the common rarity colour');
  assert.doesNotMatch(read('web/src/components/avatar.css'), /var\(--ink-3,\s*#8b93a7\)/);

  const offenders: string[] = [];
  for (const file of sourceFiles('web/src')) {
    if (file === 'web/src/styles.css' || file === 'web/src/glyphs.tsx') continue;
    const source = read(file);
    for (const literal of ['#8b93a7', '#6b7280', '#ff8a8a', '#9fd6b4']) {
      if (source.toLowerCase().includes(literal)) offenders.push(`${file}: ${literal}`);
    }
  }
  assert.deepEqual(offenders, [], 'inactive and danger states use shared tokens, not one-off greys or reds');
});

test('the good token is not duplicated as a hardcoded green on panels', () => {
  const offenders: string[] = [];
  for (const file of sourceFiles('web/src')) {
    if (file === 'web/src/styles.css' || file === 'web/src/glyphs.tsx') continue;
    if (/color(?:=|:\s*['"])\s*#7ff5b0/i.test(read(file))) offenders.push(file);
  }
  assert.deepEqual(offenders, [], 'good states use var(--good) rather than a copied hex value');
});

test('quest reward item chips do not claim the epic tier', () => {
  const quests = read('web/src/panels/Quests.tsx');
  assert.match(quests, /rewards\.item && <Chip color="var\(--accent\)">item: /);
  assert.doesNotMatch(quests, /<Chip color="var\(--epic\)">item:/, 'reward item rarity is rolled by the server and is not always epic');
});

test('rift and world map state chips use the same shared tokens as the rest of the game', () => {
  const cross = read('web/src/panels/CrossBoss.tsx');
  assert.match(cross, /<Chip color="var\(--danger\)">\{healthPct\}% health<\/Chip>/);
  assert.doesNotMatch(cross, /healthPct[^\n]*var\(--gold\)/, 'low rift health is danger red, not reward gold');
  assert.doesNotMatch(cross, /color="#[0-9a-fA-F]{3,8}"/, 'rift chips use shared tokens');

  const map = read('web/src/panels/WorldMap.tsx');
  assert.match(map, /locked \|\| closed \? 'var\(--stamina\)' : 'var\(--good\)'/);
  assert.match(map, /entry\.open \? 'var\(--good\)' : 'var\(--stamina\)'/);
  assert.doesNotMatch(map, /#ffb27a|#ff8a5c|<Chip color="#7ff5b0">/, 'open, locked and closed gates share tokens');
});

test('chip outlines tint correctly for both hex colours and CSS tokens', () => {
  const ui = read('web/src/ui.tsx');
  assert.match(ui, /function toneBorder\(color: string\): string \{\s*return `color-mix\(in srgb, \$\{color\} 40%, transparent\)`;/);
  assert.match(ui, /className="chip ui-rarity" style=\{\{ borderColor: toneBorder\(color\), color \}\}/);
  assert.match(ui, /className="chip" style=\{color \? \{ borderColor: toneBorder\(color\), color \} : undefined\}/);
  assert.doesNotMatch(ui, /borderColor: `\$\{color\}66`/, 'no hex-only alpha suffix that breaks var() tokens');
});
