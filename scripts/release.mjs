#!/usr/bin/env node
/**
 * Release helper: identify a build, and check what a deployed target serves.
 *
 *   npm run release                      build the client, then write dist/release.json
 *   npm run release -- --skip-build      write the manifest for an existing dist/
 *   npm run release -- --verify https://game.example.com
 *
 * `--verify` is the deploy gate. It compares the target's `GET /api/version` with
 * the local manifest and exits non-zero if the version, content version or commit
 * differs, so a stale container or a rolled-back bundle cannot pass unnoticed.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { CONTENT_VERSION } from '../server/content/index.ts';
import { packageVersion, readReleaseManifest, validCommit, writeReleaseManifest } from '../server/release.ts';

const args = process.argv.slice(2);
const distDir = resolve(process.env.MULTIVERSE_DIST ?? 'dist');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function flagValue(name) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) fail(`${name} needs a value.`);
  return value;
}

function gitCommit() {
  try {
    return validCommit(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
  } catch {
    return validCommit(process.env.GIT_COMMIT);
  }
}

async function verify(url) {
  const local = readReleaseManifest(distDir);
  if (!local) fail(`No ${distDir}/release.json. Run "npm run release" before verifying.`);
  const base = url.replace(/\/+$/, '');
  let response;
  try {
    response = await fetch(`${base}/api/version`, { headers: { accept: 'application/json' } });
  } catch (err) {
    fail(`Could not reach ${base}/api/version: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!response.ok) fail(`${base}/api/version answered ${response.status}.`);
  const remote = await response.json();
  const mismatches = [];
  if (remote.version !== local.version) mismatches.push(`version ${remote.version} != ${local.version}`);
  if (remote.contentVersion !== local.contentVersion)
    mismatches.push(`content ${remote.contentVersion} != ${local.contentVersion}`);
  if (local.commit && !remote.commit) mismatches.push('target reports no commit; it is a development build');
  else if (local.commit && remote.commit && local.commit !== remote.commit)
    mismatches.push(`commit ${remote.commit} != ${local.commit}`);
  if (!local.commit) mismatches.push('local manifest has no commit; build from a git checkout');
  console.log(JSON.stringify({ url: base, local, remote, mismatches }, null, 2));
  if (mismatches.length) {
    console.error(`Deploy check failed: ${mismatches.join('; ')}`);
    process.exit(1);
  }
  console.log('Deploy check passed: the target serves this build.');
}

if (args.includes('--verify')) {
  await verify(flagValue('--verify'));
} else {
  if (!args.includes('--skip-build')) {
    console.log('Building the client…');
    execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
  }
  const manifest = writeReleaseManifest(distDir, {
    version: packageVersion(),
    contentVersion: CONTENT_VERSION,
    commit: gitCommit(),
    builtAt: Date.now(),
  });
  console.log(JSON.stringify({ manifest: resolve(distDir, 'release.json'), ...manifest }, null, 2));
  if (!manifest.commit) {
    console.error('No git commit was found. Set GIT_COMMIT or build from a git checkout.');
    process.exitCode = 1;
  }
  // Read it back through the same validator the server uses.
  const checked = readReleaseManifest(distDir);
  if (!checked) fail('The manifest just written does not validate.');
}
