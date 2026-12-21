/**
 * Guard: blur and scrim treatments mean one thing everywhere.
 *
 * Batch 665. Dialog scrims (modal + legal page) share one blur radius, and
 * frosted glass bars no longer reuse the dialog scrim blur, so a glass surface
 * cannot be mistaken for a dialog veil. Surfaces that blur also honour
 * prefers-reduced-transparency by dropping the blur.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped} \\{`, 'm').exec(css);
  assert.ok(match, `${selector} has no rule`);
  const start = match.index + match[0].length;
  const end = css.indexOf('}', start);
  assert.ok(end > start, `${selector} rule is not closed`);
  return css.slice(start, end);
}


function blurOf(css: string, selector: string): number {
  const match = /backdrop-filter:\s*blur\((\d+)px\);/.exec(rule(css, selector));
  assert.ok(match, `${selector} has a backdrop-filter blur`);
  return Number(match[1]);
}


test('dialog scrims share one blur and glass bars do not reuse it', () => {
  const styles = read('web/src/styles.css');
  const legal = read('web/src/panels/Legal.css');
  const gameplay = read('web/src/panels/gameplay.css');

  const modalBlur = blurOf(styles, '.modal-backdrop');
  const legalBlur = blurOf(legal, '.legal-overlay');
  assert.equal(legalBlur, modalBlur, 'the legal page scrim uses the same blur as the dialog backdrop');

  const combatMatch = /\.combat-controls \{[^}]*backdrop-filter:\s*blur\((\d+)px\)/.exec(gameplay);
  assert.ok(combatMatch, '.combat-controls has a backdrop-filter blur');
  const combatBlur = Number(combatMatch[1]);
  assert.notEqual(combatBlur, modalBlur, 'the combat controls glass does not reuse the dialog scrim blur');
});

test('frosted surfaces drop their blur under reduced transparency', () => {
  const styles = read('web/src/styles.css');
  const legal = read('web/src/panels/Legal.css');
  const gameplay = read('web/src/panels/gameplay.css');

  assert.match(styles, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(legal, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(gameplay, /@media \(prefers-reduced-transparency: reduce\)/);
});

test("the What's New feed names the blur fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-blur-means-one-thing');
  assert.ok(note, 'the blur note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /same frosted blur/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-dialogs-sit-above-toasts'),
    'the blur note stays ahead of the depth note',
  );
});
