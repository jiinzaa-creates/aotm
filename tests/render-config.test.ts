import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * `render.yaml` is the release. A wrong line here is a paid plan, a service that
 * does not boot, or a health check that never passes, and none of those shows up
 * until the deploy is already running.
 */
const blueprint = readFileSync('render.yaml', 'utf8');

test('the blueprint stays on the free plan', () => {
  assert.match(blueprint, /^\s*plan: free$/m);
  assert.doesNotMatch(blueprint, /plan: (starter|standard|pro|professional)\b/);
  assert.doesNotMatch(blueprint, /type: (background_worker|private_service|cron_job|keyvalue|redis)/);
});

test('the build writes the manifest the server reports, and the start command is production', () => {
  // `NODE_ENV=production` below makes `npm ci` skip devDependencies, and vite and typescript live there.
  assert.match(blueprint, /npm ci --include=dev /);
  assert.match(blueprint, /npm run build/);
  assert.match(blueprint, /npm run release -- --skip-build/);
  assert.match(blueprint, /startCommand: .*npm start/);
  // `server/index.ts` serves dist/ only in production.
  assert.match(blueprint, /key: NODE_ENV\n\s+value: production/);
});

test('the health check is a route the server answers', () => {
  const path = blueprint.match(/healthCheckPath: (\S+)/)?.[1];
  assert.equal(path, '/api/health/ready');
  assert.match(readFileSync('server/routes.ts', 'utf8'), /'\/api\/health\/ready'/);
});

test('the database is a secret the dashboard asks for, not a value in git', () => {
  assert.match(blueprint, /key: DATABASE_URL\n\s+sync: false/);
  assert.doesNotMatch(blueprint, /postgres(ql)?:\/\//);
});
