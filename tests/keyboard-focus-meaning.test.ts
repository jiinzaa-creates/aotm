/**
 * Guard: keyboard focus stays visible (Batch 683).
 *
 * The key-help panel no longer suppresses its focus ring.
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

test('the key-help panel keeps its focus ring', () => {
  const css = read('web/src/styles.css');
  const r = rule(css, '.key-help');
  assert.doesNotMatch(r, /outline:\s*none/, 'focus ring is not suppressed');
});

test("the What's New feed names the focus fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-focus-stays-visible-in-key-help');
  assert.ok(note, 'the focus note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /focus ring/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-overflow-carries-its-own-signal'),
    'the focus note stays ahead of the overflow note',
  );
});
