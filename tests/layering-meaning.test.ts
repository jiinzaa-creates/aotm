/**
 * Guard: being on top means one thing everywhere (Batch 667).
 *
 * An ambient, non-blocking surface (the connection status strip) must never
 * layer above a blocking/confirmation surface (dialogs). It stays below the
 * dialog scrim so dialog buttons remain reachable.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

function zIndex(selector: string, source: string): number {
  const block = source.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s*\\{[^}]*z-index:\\s*(\\d+)`, 'm'));
  assert.ok(block, `no z-index found for ${selector}`);
  return Number(block![1]);
}

test('connection strip stays below blocking dialogs', () => {
  const css = read('web/src/styles.css');
  const strip = zIndex('.connection-strip', css);
  const modal = zIndex('.modal-backdrop', css);
  assert.ok(strip < modal, `connection strip (${strip}) must be below dialogs (${modal})`);
});

test('toasts stay below blocking dialogs', () => {
  const css = read('web/src/styles.css');
  const toasts = zIndex('.toasts', css);
  const modal = zIndex('.modal-backdrop', css);
  assert.ok(toasts < modal, `toasts (${toasts}) must be below dialogs (${modal})`);
});

test("the What's New feed names the layering fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-on-top-means-something');
  assert.ok(note, 'the layering note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /below confirmation dialogs/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-gradient-points-the-same-way'),
    'the layering note stays ahead of the gradient note',
  );
});
