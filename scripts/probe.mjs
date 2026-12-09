#!/usr/bin/env node
/**
 * Uptime probe for cron, a container orchestrator or an external monitor.
 *
 *   npm run probe -- https://game.example.com
 *
 * Checks readiness and identity, prints one JSON object and exits 1 on any
 * failure, so a scheduler can alert on the exit code alone.
 */
const arg = process.argv[2] ?? process.env.GAME_HTTP_URL;
if (!arg) {
  console.error('Usage: npm run probe -- <base-url>');
  process.exit(1);
}
const base = arg.replace(/\/+$/, '');

async function get(path) {
  const response = await fetch(`${base}${path}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const failures = [];
let ready = null;
let version = null;
try {
  ready = await get('/api/health/ready');
  if (ready.status !== 200 || ready.body?.ready !== true) {
    failures.push(`readiness ${ready.status}${ready.body?.checks ? `: ${JSON.stringify(ready.body.checks)}` : ''}`);
  }
} catch (err) {
  failures.push(`readiness unreachable: ${err instanceof Error ? err.message : String(err)}`);
}
try {
  version = await get('/api/version');
  if (version.status !== 200 || typeof version.body?.version !== 'string') {
    failures.push(`version ${version.status}`);
  }
} catch (err) {
  failures.push(`version unreachable: ${err instanceof Error ? err.message : String(err)}`);
}

console.log(
  JSON.stringify(
    {
      url: base,
      ok: failures.length === 0,
      checkedAt: new Date().toISOString(),
      ready: ready?.body?.ready ?? null,
      version: version?.body?.version ?? null,
      contentVersion: version?.body?.contentVersion ?? null,
      commit: version?.body?.commit ?? null,
      failures,
    },
    null,
    2,
  ),
);
if (failures.length) process.exit(1);
