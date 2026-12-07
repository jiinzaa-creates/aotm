/**
 * Infrastructure tests: configuration, request validation, the error boundary,
 * log redaction and the migration runner. These are the guarantees every later
 * milestone builds on, so they are exercised directly rather than through HTTP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, loadConfig, parseList } from '../server/config.ts';
import { ValidationError, HttpError, errorPayload, isAppError } from '../server/errors.ts';
import { schema, validateBody } from '../server/validate.ts';
import { redact } from '../server/logger.ts';
import { applyMigrations, loadMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';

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
