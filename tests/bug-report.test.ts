import test from 'node:test';
import assert from 'node:assert/strict';

import { all, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  BUG_REPORT_ACK,
  BUG_REPORT_MESSAGE_MAX,
  reportBug,
  recentBugReports,
} from '../server/game/reports.ts';

const RUN = Math.random().toString(36).slice(2, 7).toUpperCase();
let seq = 0;

function seed() {
  seq += 1;
  const userId = `u-bug-${RUN}-${seq}`;
  const charId = `c-bug-${RUN}-${seq}`;
  const name = `Bg${RUN}${seq}`;
  const now = Date.UTC(2026, 7, 1, 12, 0, 0);
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    now,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', 500, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    now,
    now,
  );
  return { userId, charId, name };
}

test('a bug report is recorded with safe context and an honest receipt', () => {
  const fixture = seed();
  const char = loadCharacterOrThrow(fixture.charId);
  const ack = reportBug(char, 'settings#report-a-problem', 'The save button did nothing.');
  assert.equal(ack.ok, true);
  assert.equal(ack.message, BUG_REPORT_ACK);
  assert.doesNotMatch(ack.message, /reply within|within \d|hours|days/i);

  const rows = recentBugReports(10);
  const row = rows.find((entry) => entry.reporter === fixture.name);
  assert.ok(row, 'the report lands where an operator can read it');
  assert.equal(row.screen, 'settings#report-a-problem');
  assert.equal(row.message, 'The save button did nothing.');

  const auditRows = all<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE event = 'support.bug_report'",
  );
  const parsed = JSON.parse(auditRows[auditRows.length - 1].detail_json) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsed).sort(), ['commit', 'contentVersion', 'message', 'screen', 'version']);
  for (const key of Object.keys(parsed)) {
    assert.doesNotMatch(key, /token|password|session|cookie|email|secret/i);
  }
});

test('an over-long bug report is capped server-side', () => {
  const fixture = seed();
  const char = loadCharacterOrThrow(fixture.charId);
  const longMessage = 'x'.repeat(BUG_REPORT_MESSAGE_MAX + 50);
  reportBug(char, 'settings', longMessage);
  const rows = recentBugReports(10);
  const row = rows.find((entry) => entry.reporter === fixture.name);
  assert.ok(row);
  assert.equal(row.message.length, BUG_REPORT_MESSAGE_MAX);
});