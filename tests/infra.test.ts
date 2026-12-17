/**
 * Infrastructure tests: configuration, request validation, the error boundary,
 * log redaction and the migration runner. These are the guarantees every later
 * milestone builds on, so they are exercised directly rather than through HTTP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ConfigError, configWarnings, loadConfig, parseList } from '../server/config.ts';
import { ValidationError, HttpError, errorPayload, isAppError } from '../server/errors.ts';
import { schema, validateBody } from '../server/validate.ts';
import { redact } from '../server/logger.ts';
import { applyMigrations, loadMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';
import { serveStatic } from '../server/http.ts';
import { clearMaintenanceState, maintenanceState, setMaintenanceState } from '../server/maintenance.ts';
import { configureProfiling, normaliseSql, queryStats, recordQuery, resetProfiling } from '../server/profiling.ts';

const scratch = mkdtempSync(join(tmpdir(), 'aotm-infra-'));

test.after(() => rmSync(scratch, { recursive: true, force: true }));

/* ------------------------------------------------------------------ config --- */

test('config defaults are usable without any environment', () => {
  const config = loadConfig({});
  assert.equal(config.port, 8787);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.isProduction, false);
  assert.equal(config.isTest, false);
  assert.equal(config.characterLimit, 4);
  assert.equal(config.sessionTtlHours, 336);
  assert.deepEqual(config.allowedOrigins, []);
  assert.equal(config.databaseUrl, null);
  assert.equal(config.databaseReplicaUrl, null);
  assert.equal(config.databasePoolMax, 10);
  assert.equal(config.databaseStatementTimeoutMs, 10_000);
});

test('config reads and normalises environment overrides', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '9123',
    HOST: '127.0.0.1',
    MULTIVERSE_DB: '/tmp/example.db',
    ALLOWED_ORIGINS: 'a.example, b.example  a.example:443',
    LOG_LEVEL: 'warn',
    MAX_BODY_BYTES: '4096',
    CHARACTER_LIMIT: '2',
    RATE_LIMIT_USER: '60',
    SESSION_TTL_HOURS: '2',
  });
  assert.equal(config.port, 9123);
  assert.equal(config.isTest, true);
  assert.equal(config.dbPath, '/tmp/example.db');
  assert.deepEqual(config.allowedOrigins, ['a.example', 'b.example', 'a.example:443']);
  assert.equal(config.logLevel, 'warn');
  assert.equal(config.maxBodyBytes, 4096);
  assert.equal(config.characterLimit, 2);
  assert.equal(config.limits.user.limit, 60);
  assert.equal(config.sessionTtlHours, 2);
});

test('postgres configuration validates the URL, replica pairing and pool bounds', () => {
  const pg = loadConfig({
    DATABASE_URL: 'postgres://app:secret@db.example:5432/multiverse',
    DATABASE_REPLICA_URL: 'postgresql://app:secret@replica.example:5432/multiverse',
    DATABASE_POOL_MAX: '7',
    DATABASE_STATEMENT_TIMEOUT_MS: '2500',
  });
  assert.equal(pg.databaseUrl, 'postgres://app:secret@db.example:5432/multiverse');
  assert.equal(pg.databaseReplicaUrl, 'postgresql://app:secret@replica.example:5432/multiverse');
  assert.equal(pg.databasePoolMax, 7);
  assert.equal(pg.databaseStatementTimeoutMs, 2500);

  assert.throws(
    () => loadConfig({ DATABASE_REPLICA_URL: 'postgres://replica.example/db' }),
    /DATABASE_REPLICA_URL requires DATABASE_URL/,
  );
  assert.throws(() => loadConfig({ DATABASE_URL: 'mysql://db.example/db' }), /postgres:\/\/ or postgresql:\/\//);
  assert.throws(() => loadConfig({ DATABASE_URL: 'not a url' }), /not a valid Postgres URL/);
  assert.throws(
    () => loadConfig({ DATABASE_URL: 'postgres://db.example/db', DATABASE_POOL_MAX: '0' }),
    /DATABASE_POOL_MAX must be between 1 and 50/,
  );
  assert.throws(
    () => loadConfig({ DATABASE_URL: 'postgres://db.example/db', DATABASE_STATEMENT_TIMEOUT_MS: '100' }),
    /DATABASE_STATEMENT_TIMEOUT_MS must be between 1000 and 60000/,
  );
});

test('a client on another site is configured deliberately', () => {
  const client = loadConfig({
    CROSS_SITE_ORIGINS: 'https://client.example, https://second.example',
    SESSION_COOKIE_SAMESITE: 'none',
  });
  assert.deepEqual(client.crossSiteOrigins, ['https://client.example', 'https://second.example']);
  assert.equal(client.cookieSameSite, 'none', 'SameSite is opt-in, once the allow-list exists');

  assert.equal(loadConfig({}).cookieSameSite, 'lax', 'the default keeps the browser guard');
  assert.throws(
    () => loadConfig({ SESSION_COOKIE_SAMESITE: 'none' }),
    /SESSION_COOKIE_SAMESITE=none needs CROSS_SITE_ORIGINS/,
    'SameSite=None without an allow-list would remove the only guard',
  );
  assert.throws(() => loadConfig({ CROSS_SITE_ORIGINS: 'https://client.example/app' }), /bare origin/);
  assert.throws(() => loadConfig({ CROSS_SITE_ORIGINS: 'client.example' }), /not a URL/);
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', CROSS_SITE_ORIGINS: 'http://client.example' }),
    /must use https in production/,
  );
});

test('a hosted Postgres without TLS is called out at boot', () => {
  const plain = configWarnings(loadConfig({ DATABASE_URL: 'postgres://app:secret@db.abc.supabase.co:5432/postgres' }));
  assert.ok(
    plain.some((warning) => /sslmode=require/.test(warning)),
    'a managed database usually refuses a plain connection',
  );
  const tls = configWarnings(
    loadConfig({ DATABASE_URL: 'postgres://app:secret@db.abc.supabase.co:5432/postgres?sslmode=require' }),
  );
  assert.ok(!tls.some((warning) => /sslmode=require/.test(warning)), 'a TLS connection is not flagged');
  const local = configWarnings(loadConfig({ DATABASE_URL: 'postgres://app:secret@127.0.0.1:5432/game' }));
  assert.ok(!local.some((warning) => /sslmode=require/.test(warning)), 'a local database is not flagged');
});

test('an allow-listed origin with a Lax cookie warns at boot', () => {
  const warnings = configWarnings(loadConfig({ CROSS_SITE_ORIGINS: 'https://client.example' }));
  assert.ok(
    warnings.some((warning) => /SameSite=Lax/.test(warning)),
    'a browser on another site will not send a Lax cookie, which is worth saying out loud',
  );
  const crossSite = configWarnings(
    loadConfig({ CROSS_SITE_ORIGINS: 'https://client.example', SESSION_COOKIE_SAMESITE: 'none' }),
  );
  assert.ok(
    crossSite.some((warning) => /Secure is only added in production/.test(warning)),
    'SameSite=None needs Secure, which this environment does not add',
  );
});

test('invalid configuration fails fast and reports every problem', () => {
  assert.throws(
    () => loadConfig({ PORT: 'eighty', LOG_LEVEL: 'loud', NODE_ENV: 'staging', ALLOWED_ORIGINS: 'https://x.example' }),
    (err: unknown) => {
      assert.ok(err instanceof ConfigError);
      assert.equal(err.problems.length, 4, err.message);
      assert.match(err.message, /PORT must be a whole number/);
      assert.match(err.message, /LOG_LEVEL must be one of/);
      assert.match(err.message, /NODE_ENV must be one of/);
      assert.match(err.message, /ALLOWED_ORIGINS entry/);
      return true;
    },
  );
});

test('list parsing trims, splits on either separator and de-duplicates', () => {
  assert.deepEqual(parseList(' one, two\none\tthree '), ['one', 'two', 'three']);
  assert.deepEqual(parseList(''), []);
  assert.deepEqual(parseList(undefined), []);
});

/* -------------------------------------------------------------- validation --- */

const createSchema = schema.object({
  username: schema.string({ min: 2, max: 8 }),
  age: schema.int({ min: 1, max: 120 }),
  role: schema.enum(['admin', 'player']).optional(),
  tags: schema.array(schema.string({ min: 1 })).optional(),
  stats: schema.record(schema.int({ min: 0, max: 10 })).optional(),
});

test('validation accepts a well-formed body and normalises strings', () => {
  const body = validateBody(createSchema, { username: '  neo  ', age: 31, tags: ['a'], stats: { str: 3 } });
  assert.equal(body.username, 'neo');
  assert.equal(body.age, 31);
  assert.equal(body.role, undefined);
  assert.deepEqual(body.tags, ['a']);
  assert.deepEqual(body.stats, { str: 3 });
});

test('validation rejects wrong types without coercing them', () => {
  assert.throws(
    () => validateBody(createSchema, { username: 'neo', age: '31' }),
    (err: unknown) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.status, 400);
      assert.equal(err.code, 'invalid_input');
      assert.deepEqual(err.issues, [{ path: 'age', message: 'age must be a number.' }]);
      return true;
    },
  );
});

test('validation reports nested paths and every problem at once', () => {
  const nested = schema.object({ profile: schema.object({ name: schema.string({ min: 3 }) }) });
  assert.throws(
    () => validateBody(nested, { profile: { name: 'ab' } }),
    (err: unknown) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.issues[0]!.path, 'profile.name');
      return true;
    },
  );

  assert.throws(
    () => validateBody(createSchema, { username: 'x', age: 0, role: 'god', stats: { str: 99 } }),
    (err: unknown) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.issues.length, 4, JSON.stringify(err.issues));
      return true;
    },
  );
});

test('missing required fields are rejected and optional ones are not', () => {
  assert.throws(
    () => validateBody(createSchema, {}),
    (err: unknown) => err instanceof ValidationError && err.issues.length === 2,
  );
  const minimal = validateBody(schema.object({ name: schema.string() }), { name: 'ok' });
  assert.equal(minimal.name, 'ok');
});

/* ------------------------------------------------------------------ errors --- */

test('application errors map to a stable wire shape', () => {
  const notFound = errorPayload(new HttpError(404, 'No such legend.', 'no_profile'), 'req-1');
  assert.deepEqual(notFound, {
    error: { message: 'No such legend.', code: 'no_profile', requestId: 'req-1' },
  });
  assert.equal(isAppError(new HttpError(400, 'bad', 'bad_input')), true);
  assert.equal(isAppError(new Error('plain')), false);

  const validation = errorPayload(new ValidationError([{ path: 'name', message: 'name is required.' }]));
  assert.equal(validation.error.code, 'invalid_input');
  assert.deepEqual(validation.error.details, { issues: [{ path: 'name', message: 'name is required.' }] });
});

test('unexpected errors never leak their message or stack to the caller', () => {
  const internal = errorPayload(new Error('scrypt failed for user secret'), 'req-2');
  assert.equal(internal.error.message, 'Internal server error.');
  assert.equal(internal.error.code, 'internal');
  assert.equal(internal.error.requestId, 'req-2');

  const hiddenServerError = errorPayload(new HttpError(500, 'database path /srv/secret.db'));
  assert.equal(hiddenServerError.error.message, 'Internal server error.');
  assert.equal(hiddenServerError.error.details, undefined);
});

test('validation issues are redacted from a 500 but exposed on a 400', () => {
  const bad = errorPayload(new HttpError(400, 'Address required.', 'bad_input', { field: 'address' }));
  assert.deepEqual(bad.error.details, { field: 'address' });
});

/* ------------------------------------------------------------------ logger --- */

test('log redaction removes secrets at any depth', () => {
  const redacted = redact({
    username: 'neo',
    password: 'hunter2',
    pass_hash: 'scrypt$...',
    nested: { token: 'abc', userId: 'u1' },
    list: [{ cookie: 'mv_session=x' }, { apiKey: 'k' }],
  }) as Record<string, any>;

  assert.equal(redacted.username, 'neo');
  assert.equal(redacted.password, '[redacted]');
  assert.equal(redacted.pass_hash, '[redacted]');
  assert.equal(redacted.nested.token, '[redacted]');
  assert.equal(redacted.nested.userId, 'u1');
  assert.equal(redacted.list[0].cookie, '[redacted]');
  assert.equal(redacted.list[1].apiKey, '[redacted]');
});

test('log redaction keeps errors readable but bounded', () => {
  const redacted = redact({ err: new Error('boom') }) as { err: { message: string; stack?: string } };
  assert.equal(redacted.err.message, 'boom');
  assert.ok((redacted.err.stack?.split('\n').length ?? 0) <= 6);
});

/* -------------------------------------------------------------- migrations --- */

function tableNames(db: DatabaseSync): string[] {
  return (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]
  ).map((row) => row.name);
}

test('the real migrations build the schema from empty and roll back cleanly', () => {
  const db = new DatabaseSync(':memory:');
  const first = applyMigrations(db);
  const known = loadMigrations().map((migration) => migration.version);
  assert.deepEqual(first.applied, known);
  assert.deepEqual(first.adopted, []);

  const tables = tableNames(db);
  for (const expected of ['users', 'characters', 'inventory', 'abilities', 'quests', 'market', 'sessions']) {
    assert.ok(tables.includes(expected), `missing table ${expected}`);
  }

  const status = migrationStatus(db);
  assert.equal(status.upToDate, true);
  assert.equal(status.pending.length, 0);
  assert.equal(status.current, known[known.length - 1]);

  const again = applyMigrations(db);
  assert.deepEqual(again.applied, [], 're-running must be a no-op');

  for (const version of [...known].reverse()) {
    assert.equal(rollbackMigration(db), version);
  }
  assert.equal(tableNames(db).includes('users'), false, 'down migrations drop the tables');
  assert.equal(rollbackMigration(db), null, 'nothing left to roll back');
  db.close();
});

test('migrations are ordered, reversible only when declared, and tamper-evident', () => {
  const dir = mkdtempSync(join(scratch, 'migrations-'));
  writeFileSync(
    join(dir, '0001_alpha.sql'),
    '-- +migrate up\nCREATE TABLE alpha (id TEXT PRIMARY KEY);\n-- +migrate down\nDROP TABLE alpha;\n',
  );
  writeFileSync(join(dir, '0002_beta.sql'), '-- +migrate up\nCREATE TABLE beta (id TEXT PRIMARY KEY);\n');

  const db = new DatabaseSync(':memory:');
  assert.deepEqual(applyMigrations(db, { dir }).applied, ['0001', '0002']);
  assert.equal(migrationStatus(db, dir).current, '0002');

  assert.throws(
    () => rollbackMigration(db, dir),
    /no down section/,
    'an up-only migration must refuse to pretend it can roll back',
  );

  writeFileSync(
    join(dir, '0001_alpha.sql'),
    '-- +migrate up\nCREATE TABLE alpha (id TEXT PRIMARY KEY, extra TEXT);\n-- +migrate down\nDROP TABLE alpha;\n',
  );
  assert.throws(() => applyMigrations(db, { dir }), /changed after it was applied/);
  db.close();
});

/* -------------------------------------------------------------- profiling --- */

test('query profiling groups formatting variants and flags slow statements', () => {
  resetProfiling();
  configureProfiling(25);
  recordQuery('SELECT  a\n  FROM characters WHERE id = ?', 1);
  recordQuery('SELECT a FROM characters WHERE id = ?', 40);
  recordQuery('UPDATE characters SET gold = ? WHERE id = ?', 30);

  const stats = queryStats(5);
  assert.equal(stats.total, 3);
  assert.equal(stats.slowQueries, 2);
  assert.equal(stats.statements, 2, 'whitespace variants are one statement');
  assert.equal(stats.avgMs, 23.67);
  assert.equal(stats.maxMs, 40);
  assert.equal(normaliseSql('SELECT   a\nFROM t'), 'SELECT a FROM t');

  const select = stats.top.find((entry) => entry.sql.startsWith('SELECT'));
  assert.ok(select);
  assert.equal(select!.count, 2);
  assert.equal(select!.slow, 1);
  assert.equal(stats.top[0]!.sql.startsWith('SELECT'), true, 'sorted by total time');

  resetProfiling();
  configureProfiling(100);
});

test('query profiling is bounded and reports what it dropped', () => {
  resetProfiling();
  for (let index = 0; index < 260; index++) recordQuery(`SELECT ${index} FROM t`, 1);
  const stats = queryStats(1);
  assert.equal(stats.statements, 200);
  assert.equal(stats.truncated, 60);
  assert.equal(stats.total, 260, 'global counters still count every statement');
  resetProfiling();
});

/* ---------------------------------------------------------- static assets --- */

function fakeRequest(method: string, url: string, headers: Record<string, string> = {}): IncomingMessage {
  return { method, url, headers } as unknown as IncomingMessage;
}

function fakeResponse(): ServerResponse & { statusCode: number; headers: Record<string, string>; body: Buffer } {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: Buffer.alloc(0),
    writeHead(status: number, headers: Record<string, string>) {
      this.statusCode = status;
      this.headers = headers;
      return this;
    },
    end(body?: Buffer | string) {
      if (body) this.body = typeof body === 'string' ? Buffer.from(body) : Buffer.from(new Uint8Array(body));
    },
  };
  return res as unknown as ServerResponse & { statusCode: number; headers: Record<string, string>; body: Buffer };
}

test('static files carry validators, gzip text and answer 304 without a body', async () => {
  const dist = mkdtempSync(join(scratch, 'dist-'));
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Age of the Multiverse</title>');
  const js = `console.log("${'x'.repeat(2000)}");`;
  writeFileSync(join(dist, 'assets', 'app.js'), js);

  const asset = fakeResponse();
  assert.equal(
    await serveStatic(fakeRequest('GET', '/assets/app.js', { 'accept-encoding': 'gzip' }), asset, dist),
    true,
  );
  assert.equal(asset.statusCode, 200);
  assert.match(asset.headers['Cache-Control']!, /immutable/);
  assert.match(asset.headers.ETag!, /^W\//);
  assert.equal(asset.headers['Content-Encoding'], 'gzip');
  assert.equal(asset.headers['X-Content-Type-Options'], 'nosniff');
  assert.match(asset.headers['Content-Security-Policy']!, /object-src 'none'/);
  assert.equal(gunzipSync(asset.body).toString('utf8'), js);

  const unchanged = fakeResponse();
  await serveStatic(fakeRequest('GET', '/assets/app.js', { 'if-none-match': asset.headers.ETag! }), unchanged, dist);
  assert.equal(unchanged.statusCode, 304);
  assert.equal(unchanged.body.length, 0);

  const html = fakeResponse();
  await serveStatic(fakeRequest('GET', '/', { 'accept-encoding': 'gzip' }), html, dist);
  assert.equal(html.statusCode, 200);
  assert.equal(html.headers['Cache-Control'], 'no-cache');
  assert.equal(html.headers['Content-Encoding'], undefined, 'the shell must revalidate every load');

  const head = fakeResponse();
  await serveStatic(fakeRequest('HEAD', '/assets/app.js'), head, dist);
  assert.equal(head.statusCode, 200);
  assert.equal(head.body.length, 0);
});

test('a database created before migrations existed is adopted, then upgraded in place', () => {
  // A real pre-migration install already has the whole baseline schema, created
  // by hand before `schema_migrations` existed. Build exactly that, then adopt it.
  const legacy = new DatabaseSync(':memory:');
  legacy.exec(loadMigrations()[0]!.up);
  legacy
    .prepare('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('u1', 'first-player', 'first-player', 'scrypt$legacy', Date.now());

  const result = applyMigrations(legacy, { baselineIfPopulated: true });
  assert.deepEqual(result.adopted, ['0001']);
  assert.ok(!result.applied.includes('0001'), 'the adopted baseline is not replayed');
  assert.deepEqual(
    result.applied,
    loadMigrations()
      .slice(1)
      .map((migration) => migration.version),
    'every later migration is applied on top of the adopted schema',
  );

  const kept = legacy.prepare('SELECT username FROM users').get() as { username: string };
  assert.equal(kept.username, 'first-player', 'existing rows survive adoption');
  assert.equal(migrationStatus(legacy).pending.length, 0);
  const tables = (
    legacy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  ).map((row) => row.name);
  assert.ok(tables.includes('guilds') && tables.includes('leaderboard_entries'), 'new tables were created');
  legacy.close();
});

/* ------------------------------------------------ migration safety (batch 162) --- */

test('a migration that fails midway is not recorded and leaves no partial table', () => {
  const dir = mkdtempSync(join(scratch, 'mig-fail-'));
  writeFileSync(
    join(dir, '0001_first.sql'),
    '-- +migrate up\nCREATE TABLE first_table (id TEXT PRIMARY KEY);\n-- +migrate down\nDROP TABLE first_table;\n',
  );
  writeFileSync(
    join(dir, '0002_broken.sql'),
    '-- +migrate up\nCREATE TABLE broken_table (id TEXT PRIMARY KEY);\nINSERT INTO broken_table (id) VALUES (1);\nINSERT INTO broken_table (id) VALUES (1);\n-- +migrate down\nDROP TABLE broken_table;\n',
  );

  const db = new DatabaseSync(':memory:');
  let threw = false;
  try {
    applyMigrations(db, { dir });
  } catch {
    threw = true;
  }
  assert.equal(threw, true, 'a failing migration must throw');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as { name: string }[];
  const names = tables.map((row) => row.name);
  assert.ok(names.includes('first_table'), 'the earlier migration stays applied');
  assert.ok(!names.includes('broken_table'), 'the failed migration is rolled back');
  const applied = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: string }[];
  assert.deepEqual(
    applied.map((row) => row.version),
    ['0001'],
    'only the successful migration is recorded',
  );
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('migrations can be applied in stages from a prior version', () => {
  const dir = mkdtempSync(join(scratch, 'mig-stage-'));
  writeFileSync(
    join(dir, '0001_first.sql'),
    '-- +migrate up\nCREATE TABLE first_table (id TEXT PRIMARY KEY);\n-- +migrate down\nDROP TABLE first_table;\n',
  );

  const db = new DatabaseSync(':memory:');
  const first = applyMigrations(db, { dir });
  assert.deepEqual(first.applied, ['0001']);
  assert.deepEqual(first.adopted, []);

  // A later migration arrives after the database is already on 0001.
  writeFileSync(
    join(dir, '0002_second.sql'),
    '-- +migrate up\nCREATE TABLE second_table (id TEXT PRIMARY KEY);\n-- +migrate down\nDROP TABLE second_table;\n',
  );
  const second = applyMigrations(db, { dir });
  assert.deepEqual(second.applied, ['0002'], 'only the new migration runs');
  assert.deepEqual(second.adopted, []);
  assert.equal(migrationStatus(db, dir).upToDate, true);
  assert.equal(migrationStatus(db, dir).pending.length, 0);

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as { name: string }[];
  const names = tables.map((row) => row.name);
  assert.ok(names.includes('first_table'));
  assert.ok(names.includes('second_table'));
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('re-running migrations is a no-op', () => {
  const db = new DatabaseSync(':memory:');
  const known = loadMigrations().map((migration) => migration.version);
  const first = applyMigrations(db);
  assert.deepEqual(first.applied, known);
  const again = applyMigrations(db);
  assert.deepEqual(again.applied, [], 're-running must apply nothing');
  assert.deepEqual(again.adopted, []);
  assert.equal(migrationStatus(db).upToDate, true);
  db.close();
});

test('a recorded migration whose file changed is not up to date', () => {
  const dir = mkdtempSync(join(scratch, 'mig-tamper-'));
  writeFileSync(
    join(dir, '0001_first.sql'),
    '-- +migrate up\nCREATE TABLE first_table (id TEXT PRIMARY KEY);\n-- +migrate down\nDROP TABLE first_table;\n',
  );

  const db = new DatabaseSync(':memory:');
  applyMigrations(db, { dir });
  assert.equal(migrationStatus(db, dir).upToDate, true);

  // The file changes after it has shipped: the ledger and disk now disagree.
  writeFileSync(
    join(dir, '0001_first.sql'),
    '-- +migrate up\nCREATE TABLE first_table (id TEXT PRIMARY KEY, extra TEXT);\n-- +migrate down\nDROP TABLE first_table;\n',
  );
  const status = migrationStatus(db, dir);
  assert.equal(status.upToDate, false, 'a checksum mismatch must not look current');

  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('a recorded migration whose file is missing is not up to date', () => {
  const dir = mkdtempSync(join(scratch, 'mig-missing-'));
  writeFileSync(
    join(dir, '0001_first.sql'),
    '-- +migrate up\nCREATE TABLE first_table (id TEXT PRIMARY KEY);\n-- +migrate down\nDROP TABLE first_table;\n',
  );

  const db = new DatabaseSync(':memory:');
  applyMigrations(db, { dir });
  rmSync(join(dir, '0001_first.sql'));

  const status = migrationStatus(db, dir);
  assert.equal(status.upToDate, false, 'a missing migration file must not look current');
  assert.equal(status.pending.length, 0);

  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/* --------------------------------------------------------------- maintenance --- */

test('maintenance mode defaults off and reads env overrides', () => {
  const off = loadConfig({});
  assert.equal(off.maintenanceMode, false);
  assert.equal(off.maintenanceMessage, null);
  assert.equal(off.maintenanceUntil, null);

  const on = loadConfig({
    MAINTENANCE_MODE: 'true',
    MAINTENANCE_MESSAGE: '  Doors closed for a migration.  ',
    MAINTENANCE_UNTIL: '2026-12-31T00:00:00.000Z',
  });
  assert.equal(on.maintenanceMode, true);
  assert.equal(on.maintenanceMessage, 'Doors closed for a migration.');
  assert.equal(on.maintenanceUntil, Date.parse('2026-12-31T00:00:00.000Z'));
});

test('maintenance mode rejects bad values', () => {
  assert.throws(() => loadConfig({ MAINTENANCE_MODE: 'maybe' }), /MAINTENANCE_MODE must be true or false/);
  assert.throws(() => loadConfig({ MAINTENANCE_UNTIL: 'not a date' }), /MAINTENANCE_UNTIL must be an ISO date/);
  assert.throws(() => loadConfig({ MAINTENANCE_MESSAGE: 'x'.repeat(281) }), /MAINTENANCE_MESSAGE must be at most 280/);
});

test('runtime maintenance toggle reports state and can be cleared', () => {
  clearMaintenanceState();
  assert.equal(maintenanceState().enabled, false);
  setMaintenanceState({ enabled: true, message: 'Closed', until: 123 });
  assert.deepEqual(maintenanceState(), { enabled: true, message: 'Closed', until: 123 });
  clearMaintenanceState();
  assert.equal(maintenanceState().enabled, false);
});
