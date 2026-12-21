/**
 * Guard: overflow is honestly signalled (Batch 680).
 *
 * The tab row no longer hides its scrollbar, so an overflowed tab is discoverable.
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

test('the tab row does not hide its scrollbar', () => {
  const css = read('web/src/styles.css');
  const r = rule(css, '.topnav-row');
  assert.doesNotMatch(r, /scrollbar-width:\s*none/, 'scrollbar stays visible');
});

test('there is no hidden-scrollbar rule for the tab row', () => {
  const css = read('web/src/styles.css');
  assert.doesNotMatch(css, /\.topnav-row::-webkit-scrollbar\s*\{\s*display:\s*none/, 'webkit scrollbar stays visible');
});

test("the What's New feed names the overflow fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-overflow-carries-its-own-signal');
  assert.ok(note, 'the overflow note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /scrollbar/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-slot-names-use-one-case'),
    'the overflow note stays ahead of the typography note',
  );
});
