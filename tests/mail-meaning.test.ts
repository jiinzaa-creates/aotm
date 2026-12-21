/**
 * Guard: sent means delivered (Batch 769).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

test('mail re-reads each item row before removing it', () => {
  const source = read('server/game/mail.ts');
  assert.ok(source.includes("SELECT id, item_json, template_id, slot, qty, listed, kept FROM inventory WHERE id = ? AND char_id = ?"), 'fresh row is re-read');
  assert.ok(source.includes("throw new HttpError(409, 'The item moved before it could be mailed.', 'item_moved')"), 'stale rows are refused');
});