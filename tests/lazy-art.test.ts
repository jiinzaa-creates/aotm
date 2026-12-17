import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('companion and inventory art load lazily', () => {
  const companion = readFileSync('web/src/components/CompanionChip.tsx', 'utf8');
  assert.match(companion, /loading="lazy"/);
  assert.match(companion, /decoding="async"/);
  const inventory = readFileSync('web/src/panels/Inventory.tsx', 'utf8');
  assert.match(inventory, /className="equip-thumb"[\s\S]*?loading="lazy"/);
});