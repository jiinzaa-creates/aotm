/**
 * Guard: depth means the same thing everywhere.
 *
 * Batch 664. Dialogs and the legal page share one stacking layer and one
 * shadow depth, and toasts stay below dialogs so a notification can never
 * cover a dialog button or take its tap. Interactive controls keep their press
 * feedback and no control relies on a hover lift. Selected choices in character
 * creation announce their state with aria-pressed, not colour or shadow alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

/** The declarations of one exact selector, e.g. `.modal-backdrop`. */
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
    else if (rel.endsWith('.css') || rel.endsWith('.tsx')) out.push(rel);
  }
  return out;
}

function zIndex(css: string, selector: string): number {
  const match = /z-index:\s*(\d+);/.exec(rule(css, selector));
  assert.ok(match, `${selector} has a z-index`);
  return Number(match[1]);
}

test('dialogs and the legal page share one layer and depth, above toasts', () => {
  const styles = read('web/src/styles.css');
  const legal = read('web/src/panels/Legal.css');

  const modal = zIndex(styles, '.modal-backdrop');
  const legalLayer = zIndex(legal, '.legal-overlay');
  const toasts = zIndex(styles, '.toasts');
  const connection = zIndex(styles, '.connection-strip');
  const header = zIndex(styles, '.game-header');

  assert.equal(modal, 80, 'the dialog backdrop is the dialog layer');
  assert.equal(legalLayer, modal, 'the legal overlay sits in the same dialog layer as Modal');
  assert.ok(toasts < modal, 'toasts stay below dialogs');
  assert.ok(toasts > header, 'toasts still sit above the game header');
  assert.ok(connection < modal, 'the connection strip stays below blocking dialogs (Batch 667)');

  const modalShadow = /box-shadow:\s*([^;]+);/.exec(rule(styles, '.modal'))?.[1]?.trim();
  const legalShadow = /box-shadow:\s*([^;]+);/.exec(rule(legal, '.legal-sheet'))?.[1]?.trim();
  assert.ok(modalShadow, 'the dialog has a shadow');
  assert.equal(legalShadow, modalShadow, 'the legal sheet shares the dialog shadow depth');

  const shell = read('web/src/screens/GameShell.tsx');
  assert.match(
    shell,
    /<button key=\{toast\.id\} className=\{`toast \$\{toast\.kind\}`\} onClick=\{\(\) => game\.dismissToast\(toast\.id\)\}>/,
    'a toast is a clickable control, so it must not sit on top of a dialog',
  );
});

test('interactive controls keep press feedback and no control relies on a hover lift', () => {
  const styles = read('web/src/styles.css');
  assert.match(rule(styles, '.btn:active:not(:disabled)'), /transform:\s*translateY\(1px\);/, 'a button presses down one pixel');
  assert.match(rule(styles, '.btn:disabled'), /opacity:\s*0\.45;/, 'a disabled button stays flat and faded');

  for (const file of sourceFiles('web/src')) {
    if (!file.endsWith('.css')) continue;
    const css = read(file);
    assert.doesNotMatch(css, /:hover[^{}]*\{[^{}]*transform:\s*translate(?:Y\(-|3d)/, `${file} has no hover-only lift that touch devices cannot show`);
    assert.doesNotMatch(css, /:hover[^{}]*\{[^{}]*box-shadow:\s*0\s+\d+px/, `${file} does not add elevation on hover only`);
  }
});

test('creation choices announce selection instead of relying on edge or shadow alone', () => {
  const screen = read('web/src/screens/CreationScreen.tsx');
  assert.match(screen, /className=\{alignment === value \? 'active' : ''\}\s*aria-pressed=\{alignment === value\}/, 'alignment buttons announce the selected alignment');
  assert.match(screen, /className=\{`choice \$\{origin === option\.id \? 'active' : ''\} \$\{closed \? 'closed' : ''\}`\}\s*aria-pressed=\{origin === option\.id\}/, 'origin buttons announce the selected origin');
  assert.match(screen, /className=\{`species-card \$\{species === option\.id \? 'active' : ''\}`\}\s*aria-pressed=\{species === option\.id\}/, 'species buttons announce the selected species');
  assert.match(screen, /className=\{`choice \$\{background === option\.id \? 'active' : ''\}`\}\s*aria-pressed=\{background === option\.id\}/, 'background buttons announce the selected background');
});

test("the What's New feed names the depth fix", () => {
  const note = NOTES.find((entry) => entry.id === '2026-12-21-dialogs-sit-above-toasts');
  assert.ok(note, 'the depth note is in the feed');
  assert.equal(note.date, '2026-12-21');
  assert.match(note.body, /one top layer above notifications/);
  assert.match(note.body, /legal page sheet now uses the same shadow depth/);
  assert.match(note.body, /tell screen readers which choice is selected/);
  assert.doesNotMatch(`${note.title} ${note.body}`, /batch|commit|migration/i);
  assert.ok(
    NOTES.findIndex((entry) => entry.id === note.id) <
      NOTES.findIndex((entry) => entry.id === '2026-12-21-danger-edges-use-one-red'),
    'the depth note stays ahead of the edge note',
  );
});
