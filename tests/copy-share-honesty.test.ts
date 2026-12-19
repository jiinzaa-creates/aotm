import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('CrossBoss share guards the clipboard and offers a selectable fallback', () => {
  const ui = source('web/src/panels/CrossBoss.tsx');
  assert.match(ui, /if \(!navigator\?\.clipboard\)/, 'missing clipboard is detected without throwing');
  assert.match(ui, /await navigator\.clipboard\.writeText\(text\)/, 'the write is awaited before success');
  assert.match(ui, /setShareText\(text\)/, 'clipboard failure stores the full text for manual copy');
  assert.match(ui, /readOnly/, 'the fallback is a read-only field');
  assert.match(ui, /aria-live="polite"/, 'the fallback is announced');
});

test('Settings recovery-code copy guards the clipboard and announces its notice', () => {
  const settings = source('web/src/panels/Settings.tsx');
  assert.match(settings, /if \(!navigator\?\.clipboard\)/, 'missing clipboard is detected without throwing');
  assert.match(settings, /await navigator\.clipboard\.writeText\(codes\.join/, 'the write is awaited before success');
  assert.match(settings, /role="status" aria-live="polite"/, 'the copy notice is announced to screen readers');
});