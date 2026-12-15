import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('the restore rehearsal succeeds against a synthetic database', () => {
  const result = spawnSync(process.execPath, ['--no-warnings', 'scripts/rehearse-restore.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'error' },
  });
  assert.equal(result.status, 0, result.stderr);
  const info = JSON.parse(result.stdout) as { ok: boolean; restoredUsers: number };
  assert.equal(info.ok, true);
  assert.equal(info.restoredUsers, 1);
});

test('the restore rehearsal refuses to run when DATABASE_URL is set', () => {
  const result = spawnSync(process.execPath, ['--no-warnings', 'scripts/rehearse-restore.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://user:pass@127.0.0.1:5432/game',
      LOG_LEVEL: 'error',
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL is set/);
});