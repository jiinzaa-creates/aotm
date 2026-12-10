/**
 * Release identity: the manifest the build writes, the validator the server uses
 * and the development fallback. `dist/release.json` is not committed, so these
 * tests build their own manifests in a temporary directory.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  packageVersion,
  readReleaseManifest,
  releaseInfo,
  resetReleaseInfo,
  validCommit,
  writeReleaseManifest,
} from '../server/release.ts';

const dir = mkdtempSync(join(tmpdir(), 'aotm-release-'));

test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a written manifest reads back with the same identity', () => {
  const written = writeReleaseManifest(dir, {
    version: '1.2.3',
    contentVersion: 'content-7',
    commit: 'a1b2c3d4e5f6',
    builtAt: 1_700_000_000_000,
  });
  assert.equal(written.source, 'manifest');
  const read = readReleaseManifest(dir);
  assert.equal(read?.version, '1.2.3');
  assert.equal(read?.contentVersion, 'content-7');
  assert.equal(read?.commit, 'a1b2c3d4e5f6');
  assert.equal(read?.builtAt, 1_700_000_000_000);
});

test('a malformed or incomplete manifest is rejected', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['missing version', { contentVersion: 'c', builtAt: 1 }],
    ['missing content', { version: '1.0.0', builtAt: 1 }],
    ['zero build time', { version: '1.0.0', contentVersion: 'c', builtAt: 0 }],
    ['not json', {}],
  ];
  for (const [label, body] of cases) {
    writeFileSync(join(dir, 'release.json'), label === 'not json' ? 'not json' : JSON.stringify(body), 'utf8');
    assert.equal(readReleaseManifest(dir), null, label);
  }
});

test('an invalid commit is dropped, not trusted', () => {
  assert.equal(validCommit('a1b2c3d'), 'a1b2c3d');
  assert.equal(validCommit('A1B2C3D4E5F6'), 'A1B2C3D4E5F6');
  assert.equal(validCommit('abc'), null, 'too short');
  assert.equal(validCommit('not-a-commit'), null);
  assert.equal(validCommit(42), null);

  const manifest = writeReleaseManifest(dir, {
    version: '1.0.0',
    contentVersion: 'c',
    commit: 'not-a-commit',
    builtAt: 1,
  });
  assert.equal(manifest.commit, null);
  assert.equal(readReleaseManifest(dir)?.commit, null);
});

test('without a manifest the process reports a development build', () => {
  const previous = process.env.MULTIVERSE_DIST;
  process.env.MULTIVERSE_DIST = join(dir, 'empty');
  resetReleaseInfo();
  try {
    const info = releaseInfo();
    assert.equal(info.source, 'dev');
    assert.equal(info.builtAt, null);
    assert.equal(info.version, packageVersion());
    assert.ok(info.contentVersion.length > 0);
  } finally {
    if (previous === undefined) delete process.env.MULTIVERSE_DIST;
    else process.env.MULTIVERSE_DIST = previous;
    resetReleaseInfo();
  }
});

test('with a manifest the process reports the released identity', () => {
  const previous = process.env.MULTIVERSE_DIST;
  process.env.MULTIVERSE_DIST = dir;
  resetReleaseInfo();
  try {
    writeReleaseManifest(dir, {
      version: '9.9.9',
      contentVersion: 'content-9',
      commit: 'deadbeef1234',
      builtAt: 1_700_000_000_000,
    });
    const info = releaseInfo();
    assert.equal(info.source, 'manifest');
    assert.equal(info.version, '9.9.9');
    assert.equal(info.contentVersion, 'content-9');
    assert.equal(info.commit, 'deadbeef1234');
  } finally {
    if (previous === undefined) delete process.env.MULTIVERSE_DIST;
    else process.env.MULTIVERSE_DIST = previous;
    resetReleaseInfo();
  }
});

test('the build writes a manifest even when the runtime environment is broken', () => {
  // The build step must not read DATABASE_URL: a wrong secret has to fail the server, not the
  // build, or every environment mistake looks like a broken commit.
  const out = join(dir, 'broken-env');
  execFileSync(process.execPath, ['--no-warnings', 'scripts/release.mjs', '--skip-build'], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: 'not a url', MULTIVERSE_DIST: out },
  });
  const manifest = readReleaseManifest(out);
  assert.ok(manifest, 'the manifest was written');
  assert.equal(manifest.version, packageVersion());
});
