#!/usr/bin/env node
/**
 * Check a published GitHub Pages build.
 *
 *   node scripts/verify-pages.mjs https://owner.github.io/repo/
 *
 * It fetches the page, then every script, stylesheet and icon the page names, plus
 * the release manifest and the `404.html` fallback, and exits 1 if one is missing
 * or has the wrong content type. A green deploy action only means the artifact was
 * uploaded; this is the check that the URL actually serves a game client.
 *
 * Set GITHUB_SHA to also compare the published manifest with the commit.
 */
const url = process.argv[2];
if (!url || !/^https?:\/\//.test(url)) {
  console.error('usage: node scripts/verify-pages.mjs <https://…/base/>');
  process.exit(2);
}

const base = url.endsWith('/') ? url : `${url}/`;
const problems = [];
let checked = 0;

async function get(target, { json = false } = {}) {
  let res;
  try {
    res = await fetch(target, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    problems.push(`${target} did not answer (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
  checked += 1;
  if (!res.ok) {
    problems.push(`${target} answered ${res.status}`);
    return null;
  }
  const type = res.headers.get('content-type') ?? '';
  return { res, type, body: json ? await res.json().catch(() => null) : await res.text() };
}

/** Resolve an attribute the way a browser would, so a relative or absolute base both work. */
function resolveHref(href) {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

const index = await get(base);
if (index) {
  if (!/<div id="root">/.test(index.body)) problems.push(`${base} does not look like the game shell`);
  const refs = [...index.body.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    const target = resolveHref(ref);
    if (!target || target.startsWith('data:')) continue;
    const asset = await get(target);
    if (!asset) continue;
    if (/\.js(\?|$)/.test(target) && !/javascript/.test(asset.type)) {
      problems.push(`${target} is served as "${asset.type}", not JavaScript`);
    }
    if (/\.css(\?|$)/.test(target) && !/text\/css/.test(asset.type)) {
      problems.push(`${target} is served as "${asset.type}", not CSS`);
    }
  }
}

// The fallback that makes a refresh or a deep link boot the client.
await get(new URL('404.html', base).toString());

// The manifest ties a page to a commit; the deploy writes it next to index.html.
const manifest = await get(new URL('release.json', base).toString(), { json: true });
if (manifest) {
  const data = manifest.body;
  if (!data || typeof data !== 'object') problems.push('release.json is not JSON');
  else if (process.env.GITHUB_SHA && data.commit && data.commit !== process.env.GITHUB_SHA) {
    problems.push(`release.json names commit ${data.commit}, expected ${process.env.GITHUB_SHA}`);
  }
}

if (problems.length) {
  console.error(`Pages check failed for ${base}`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`Pages check passed for ${base} (${checked} requests).`);
