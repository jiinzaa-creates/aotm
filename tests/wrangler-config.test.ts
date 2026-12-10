import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * `scripts/wrangler-config.mjs` is the guard between a hand `wrangler deploy`
 * and a Worker that boots with an unusable cookie setting. These cases run it
 * the way a person does, from a directory, and read its exit code.
 *
 * The reason it exists: `cloudflare:check` bundles the Worker but never boots
 * the server, so only a `vars` check like this one can fail before an upload.
 */
const script = resolve('scripts/wrangler-config.mjs');

function run(text?: string) {
  const dir = text === undefined ? process.cwd() : mkdtempSync(join(tmpdir(), 'wrangler-config-'));
  try {
    if (text !== undefined) writeFileSync(join(dir, 'wrangler.jsonc'), text);
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    if (text !== undefined) rmSync(dir, { recursive: true, force: true });
  }
}

test('the shipped wrangler.jsonc passes: same-origin default, lax cookie', () => {
  const file = readFileSync('wrangler.jsonc', 'utf8');
  assert.match(file, /"SESSION_COOKIE_SAMESITE": "lax"/, 'the file must keep the safe default');
  const { status, output } = run();
  assert.equal(status, 0, output);
  assert.match(output, /cookies are lax, same-origin only/);
});

test('a cookie of `none` with no origin is refused', () => {
  const { status, output } = run(`{
    // a client on another site would be named here
    "name": "aotm",
    "vars": {
      "CROSS_SITE_ORIGINS": "",
      "SESSION_COOKIE_SAMESITE": "none",
    },
  }`);
  assert.equal(status, 1, output);
  assert.match(output, /not safe to deploy/);
  assert.match(output, /CROSS_SITE_ORIGINS is empty/);
});

test('an origin with a trailing slash is refused', () => {
  const { status, output } = run(
    `{"vars":{"CROSS_SITE_ORIGINS":"https://aotm.web.app/","SESSION_COOKIE_SAMESITE":"none"}}`,
  );
  assert.equal(status, 1, output);
  assert.match(output, /must be a bare https origin/);
});

test('a valid cross-site pair passes, and a URL inside a string survives the comment strip', () => {
  const { status, output } = run(`{
    "vars": {
      "CROSS_SITE_ORIGINS": "https://aotm.web.app",
      "SESSION_COOKIE_SAMESITE": "none",
    },
  }`);
  assert.equal(status, 0, output);
  assert.match(output, /cookies are none, 1 cross-site origin\(s\): https:\/\/aotm\.web\.app/);
});

test('a trailing comma and a comment do not stop the file from parsing', () => {
  const { status, output } = run(`{
    // see https://firebase.google.com/docs/hosting
    "name": "aotm",
    "vars": {
      "CROSS_SITE_ORIGINS": "",
      "SESSION_COOKIE_SAMESITE": "lax",
    },
  }`);
  assert.equal(status, 0, output);
});
