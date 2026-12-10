#!/usr/bin/env node
/**
 * Check `wrangler.jsonc` before it is deployed.
 *
 *   node scripts/wrangler-config.mjs
 *
 * The dry run in `npm run cloudflare:check` bundles the Worker but never boots
 * the server, so it cannot catch a `vars` combination the server rejects. One
 * such pair is fatal: `SESSION_COOKIE_SAMESITE=none` with an empty
 * `CROSS_SITE_ORIGINS` throws `ConfigError` in `server/config.ts`, so the
 * Worker goes live and then refuses every request. This reads the file a hand
 * `wrangler deploy` would use and stops before the upload.
 *
 * The deploy workflow passes both values as `--var`, so the file can keep the
 * safe same-origin default: `lax` cookies and no cross-site origin.
 */
import { readFileSync } from 'node:fs';

const path = 'wrangler.jsonc';

/** JSONC to JSON: drop comments, then trailing commas. The guard keeps `//` in a URL. */
function parseJsonc(text) {
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'])\/\/[^\n]*/g, '$1');
  return JSON.parse(withoutComments.replace(/,(\s*[}\]])/g, '$1'));
}

let config;
try {
  config = parseJsonc(readFileSync(path, 'utf8'));
} catch (err) {
  console.error(`${path} does not parse: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const vars = config.vars ?? {};
const sameSite = String(vars.SESSION_COOKIE_SAMESITE ?? 'lax')
  .trim()
  .toLowerCase();
const origins = String(vars.CROSS_SITE_ORIGINS ?? '')
  .split(/[,\s]+/)
  .map((entry) => entry.trim())
  .filter(Boolean);

const problems = [];
if (sameSite !== 'lax' && sameSite !== 'none') {
  problems.push(`SESSION_COOKIE_SAMESITE is "${sameSite}"; it must be "lax" or "none".`);
}
if (sameSite === 'none' && origins.length === 0) {
  problems.push(
    'SESSION_COOKIE_SAMESITE is "none" but CROSS_SITE_ORIGINS is empty, so the server refuses to start. ' +
      'Keep "lax" for a same-origin deploy, or name the client origin, for example ' +
      '"CROSS_SITE_ORIGINS": "https://<project>.web.app".',
  );
}
for (const origin of origins) {
  if (!/^https:\/\/[^/]+$/.test(origin)) {
    problems.push(`CROSS_SITE_ORIGINS entry "${origin}" must be a bare https origin, with no path or slash.`);
  }
}

if (problems.length) {
  console.error(`${path} is not safe to deploy:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(
  `wrangler.jsonc is safe: cookies are ${sameSite}` +
    (origins.length ? `, ${origins.length} cross-site origin(s): ${origins.join(', ')}` : ', same-origin only') +
    '.',
);
