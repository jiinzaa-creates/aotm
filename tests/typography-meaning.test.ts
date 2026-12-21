/**
 * Guard: one type treatment carries one meaning everywhere (Batch 674).
 *
 * Equipment slot names keep the same capitalisation on a profile as in the bag.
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

test('equipment slot names are not forced to uppercase', () => {
  const css = read('web/src/styles.css');
  const r = rule(css, '.equip-readout .mono');
  assert.doesNotMatch(r, /text-transform:\s*uppercase/, 'slot names keep their house case');
});

test("the What's New feed names the typography fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-slot-names-use-one-case');
  assert.ok(note, 'the typography note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /capitalisation/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-advance-stays-on-the-same-side'),
    'the typography note stays ahead of the direction note',
  );
});
