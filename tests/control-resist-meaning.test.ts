/**
 * Guard: no crowd-control resistance magnitude surface exists (Batch 870).
 *
 * The only resistance stat is willpower's damage-over-time cut. Control effects
 * (slow, bound, stagger, silence) have no resistance amount, no duration cut and
 * no immunity window. Enemy archetypes can shake off an incoming status entirely;
 * that is Batch 823's "whether control applies" question, not a stated magnitude.
 * If a control-resistance surface is added, replace this absence guard with
 * magnitude and transition tests.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyStatus } from '../server/game/combat.ts';
import { STATUSES } from '../server/content/abilities.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('combat applies each control status at its exact stated rounds', () => {
  for (const id of ['slow', 'bound', 'stagger', 'silence']) {
    const def = STATUSES[id]!;
    const list = [] as Parameters<typeof applyStatus>[0];
    applyStatus(list, def, [], 'You');
    assert.equal(list.length, 1, `${id} is applied`);
    assert.equal(list[0]!.remaining, def.rounds, `${id} keeps its stated ${def.rounds} rounds`);
  }
});

test('the willpower damage-over-time cut is not wired into control duration', () => {
  const combat = read('server/game/combat.ts');
  const formulas = read('server/game/formulas.ts');
  const arena = read('server/game/arena.ts');

  assert.equal((combat.match(/\.dotResist\b/g) ?? []).length, 1, 'combat reads dotResist once, for DoT damage');
  assert.match(combat, /const playerDot = Math\.round\(rawDot \* \(1 - stats\.dotResist\)\);/);
  assert.doesNotMatch(arena, /\bdotResist\b|\bwillpower\b|resistChance/i, 'arena statuses have no resist modifier');
  assert.doesNotMatch(formulas, /\b(?:controlResist|statusResist|ccResist|tenacity|durationMult|roundsMult)\b/i);
  assert.match(arena, /holder\.statuses\.push\(\{ \.\.\.statusDef, stacks: 1 \}\);/);
  assert.match(arena, /status\.rounds -= 1;/);
});

test('player-facing content and UI state no control-resistance magnitude or control shortening', () => {
  const content = [
    'server/content/abilities.ts',
    'server/content/enemies.ts',
    'server/content/items.ts',
    'server/content/species.ts',
    'server/content/companions.ts',
    'server/content/prestige.ts',
    'web/src/panels/Character.tsx',
    'web/src/panels/Combat.tsx',
    'web/src/panels/Abilities.tsx',
    'web/src/panels/Codex.tsx',
    'web/src/screens/CreationScreen.tsx',
  ]
    .map(read)
    .join('\n');
  const control = 'stun|root|freeze|slow|silence|bound|stagger|control';

  assert.doesNotMatch(
    content,
    new RegExp(`(?:${control})[^\\n]{0,60}[0-9]+%|[0-9]+%[^\\n]{0,60}(?:${control})`, 'i'),
    'no quantified control resistance is advertised',
  );
  assert.doesNotMatch(
    content,
    new RegExp(`(?:${control})[^\\n]{0,60}(?:resist|reduc|shorter)|(?:resist|reduc|shorter)[^\\n]{0,60}(?:${control})`, 'i'),
    'no control shortening is advertised',
  );
  assert.match(read('web/src/panels/Character.tsx'), /<span>Damage over time cut<\/span>/);
});
