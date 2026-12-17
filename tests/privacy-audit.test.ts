import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(process.cwd());

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

test('routine request logging does not record IP addresses', () => {
  const text = read('server/http.ts');
  const start = text.indexOf('const logRequest');
  const end = text.indexOf('return true;', start);
  const block = text.slice(start, end);
  assert.doesNotMatch(block, /\bip\b/, 'request debug log must not carry the client IP');
});

test('telemetry rows are anonymised on character and account deletion', () => {
  const text = read('server/game/account.ts');
  assert.match(text, /UPDATE telemetry_event SET char_ref = NULL WHERE char_ref IN/);
  assert.match(text, /UPDATE telemetry_event SET user_ref = NULL WHERE user_ref = \?/);
});

test('account export includes the account’s own telemetry rows', () => {
  const text = read('server/game/account.ts');
  assert.match(text, /FROM telemetry_event WHERE user_ref = \?/);
  assert.match(text, /telemetry: ExportTelemetry\[\]/);
});

test('telemetry writer stores only bounded milestone data', () => {
  const text = read('server/game/telemetry.ts');
  assert.match(text, /INSERT INTO telemetry_event \(at, name, char_ref, user_ref, props_json\)/);
  // Free-text and secret-bearing fields must never be written by this module.
  for (const forbidden of ['ip', 'email', 'password', 'token', 'body', 'subject', 'note', 'text']) {
    assert.doesNotMatch(text, new RegExp(`\\b${forbidden}\\b\\s*:`), `telemetry writer must not store ${forbidden}`);
  }
});
