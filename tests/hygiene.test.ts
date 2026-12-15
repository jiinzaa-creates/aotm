import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('environment files are git-ignored and not tracked', () => {
  const tracked = spawnSync('git', ['ls-files', '.env', '.env.local', '.env.production'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(tracked.stdout.trim(), '', 'no .env file may be committed');
  assert.ok(existsSync(resolve(ROOT, '.env.example')), '.env.example documents the variables');
});

test('the lockfile is committed for reproducible installs', () => {
  assert.ok(existsSync(resolve(ROOT, 'package-lock.json')), 'package-lock.json is required');
});

test('package.json declares no install or postinstall hooks', () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublishOnly']) {
    assert.equal(pkg.scripts?.[hook], undefined, `unexpected ${hook} hook`);
  }
});