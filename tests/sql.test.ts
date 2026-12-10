/**
 * SQL compatibility tests for the Postgres translator. They are deliberately
 * database-free: every runtime statement must still bind its values, and a
 * question mark in a string or comment must never become a parameter.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { translatePlaceholders, translateSql } from '../server/sql.ts';

test('placeholders are numbered in order and never count quoted question marks', () => {
  const translated = translatePlaceholders(
    "SELECT '?' AS literal, \"?\" AS identifier, value FROM t WHERE a = ? AND b = ? -- ?\n/* ? */ AND c = 'it''s ?'",
  );
  assert.equal(translated.params, 2);
  assert.match(translated.text, /a = \$1 AND b = \$2/);
  assert.ok(translated.text.includes("'?' AS literal"));
  assert.ok(translated.text.includes('"?" AS identifier'));
  assert.equal(translated.text.includes('$3'), false);
});

test('SQLite scalar max/min become Postgres greatest/least', () => {
  assert.equal(
    translateSql('UPDATE t SET hp = MAX(0, hp - ?), mastery = MIN(10, uses) WHERE id = ?').text,
    'UPDATE t SET hp = GREATEST(0, hp - $1), mastery = LEAST(10, uses) WHERE id = $2',
  );
});

test('aggregate max/min stay aggregates, scalar max/min still convert', () => {
  assert.equal(
    translateSql(
      'SELECT event, MIN(at) AS first_at, MAX(at) AS last_at, MAX(0, hp - ?) AS floored FROM audit_log WHERE at >= ? GROUP BY event',
    ).text,
    'SELECT event, MIN(at) AS first_at, MAX(at) AS last_at, GREATEST(0, hp - $1) AS floored FROM audit_log WHERE at >= $2 GROUP BY event',
  );
});

test('insert or ignore becomes an idempotent Postgres insert', () => {
  const translated = translateSql('INSERT OR IGNORE INTO raid_lockouts (char_id, raid_id) VALUES (?, ?)');
  assert.equal(translated.text, 'INSERT INTO raid_lockouts (char_id, raid_id) VALUES ($1, $2) ON CONFLICT DO NOTHING');
  assert.equal(translated.params, 2);
});

test('an existing conflict clause is not duplicated', () => {
  const translated = translateSql('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
  assert.match(translated.text, /^INSERT INTO meta/);
  assert.equal((translated.text.match(/ON CONFLICT/g) ?? []).length, 1);
});
