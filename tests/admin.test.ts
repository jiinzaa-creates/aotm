/**
 * End-to-end tests for milestone 24: content management tools.
 *
 * A real server, a player session and a CLI-granted admin session prove the
 * authority boundary, field-level validation (including a mixed patch that
 * writes nothing), the live effect of tuning on the public codex, raid views and
 * a real encounter, the before/after audit trail, reset to authored values and
 * persistence across a restart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8824;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-admin-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let log = '';

interface Client {
  cookie: string;
  charId: string;
  name: string;
  username: string;
}

function db(): DatabaseSync {
  const handle = new DatabaseSync(DB_PATH);
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}

async function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), MULTIVERSE_DB: DB_PATH, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  server.stderr!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  await waitForHealth();
}

async function waitForHealth(timeoutMs = 12_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`server did not become healthy in ${timeoutMs}ms\n${log}`);
}

async function stopServer(): Promise<void> {
  if (!server) return;
  const dying = server;
  server = null;
  await new Promise<void>((done) => {
    dying.once('exit', () => done());
    dying.kill('SIGTERM');
    setTimeout(() => {
      dying.kill('SIGKILL');
      done();
    }, 3000).unref();
  });
}

async function api(client: Client | null, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(client ? { Cookie: client.cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

function expectError(res: { status: number; body: any }, status: number, code: string, label: string): void {
  assert.equal(res.status, status, `${label}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.error?.code, code, `${label}: code ${res.body?.error?.code}`);
}

async function registerCharacter(prefix: string): Promise<Client> {
  const suffix = Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x');
  const name = `${prefix} ${suffix}`;
  const username = `${prefix.toLowerCase()}${suffix}`;
  const register = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'multiverse-123', ageConfirmed: true }),
  });
  assert.equal(register.status, 200, `register ${prefix}`);
  const cookie = (register.headers.getSetCookie?.() ?? [])
    .find((entry) => entry.startsWith('mv_session='))!
    .split(';')[0]!;
  const created = await fetch(`${BASE}/api/characters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      name,
      species: 'vaelin',
      origin: 'verdant-frontier',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 4, vit: 6 },
    }),
  });
  const payload = (await created.json()) as any;
  assert.equal(created.status, 200, `create ${prefix}: ${JSON.stringify(payload)}`);
  return { cookie, charId: payload.state.character.id, name, username };
}

function grantAdmin(username: string): void {
  const handle = db();
  try {
    handle.prepare("UPDATE users SET role = 'admin' WHERE username_lower = ?").run(username.toLowerCase());
  } finally {
    handle.close();
  }
}

function ironFist(body: any): any {
  return body.abilities.find((ability: any) => ability.id === 'iron-fist');
}

test.after(async () => {
  await stopServer();
  rmSync(workDir, { recursive: true, force: true });
});

test('content tuning is admin-only, validated, live, audited, resettable and persistent', async (t) => {
  await startServer();
  const player = await registerCharacter('player');
  const admin = await registerCharacter('warden');
  grantAdmin(admin.username);

  const playerMe = await api(player, '/api/me');
  assert.equal(playerMe.status, 200);
  assert.equal(playerMe.body.user.role, 'player');
  const adminMe = await api(admin, '/api/me');
  assert.equal(adminMe.status, 200);
  assert.equal(adminMe.body.user.role, 'admin');

  // The authority boundary is server-side, not just a hidden nav item.
  expectError(await api(player, '/api/admin/content'), 403, 'admin_required', 'player list');
  expectError(
    await api(player, '/api/admin/content/enemy/training-construct', { patch: { hp: 1 } }),
    403,
    'admin_required',
    'player update',
  );
  expectError(
    await api(player, '/api/admin/content/enemy/training-construct/reset', {}),
    403,
    'admin_required',
    'player reset',
  );
  expectError(await api(player, '/api/admin/content/enemy/training-construct'), 403, 'admin_required', 'player read');

  const before = await api(null, '/api/codex');
  assert.equal(before.status, 200);
  const baseEnemy = before.body.bestiary.find((enemy: any) => enemy.id === 'training-construct');
  const baseItem = before.body.items.find((item: any) => item.id === 'scrap-sword');
  const baseAbility = before.body.abilities.find((ability: any) => ability.id === 'iron-fist');
  assert.ok(baseEnemy && baseItem && baseAbility);

  const overview = await api(admin, '/api/admin/content');
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.equal(overview.body.revision, 0);
  assert.equal(overview.body.overrides, 0);
  const enemyEntry = overview.body.entries.find(
    (entry: any) => entry.kind === 'enemy' && entry.id === 'training-construct',
  );
  assert.ok(enemyEntry);
  const baseEnemyHp = enemyEntry.fields.find((field: any) => field.key === 'hp').base;
  assert.equal(baseEnemyHp, 120);
  assert.equal(enemyEntry.fields.find((field: any) => field.key === 'level').base, baseEnemy.level);
  const raidEntry = overview.body.entries.find((entry: any) => entry.kind === 'raid' && entry.id === 'sundered-spire');
  assert.ok(raidEntry.fields.some((field: any) => field.key === 'mechanics.spire-collapse.atHp'));

  // A bad field, an out-of-range value and a non-number are refused before any write.
  expectError(
    await api(admin, '/api/admin/content/enemy/training-construct', { patch: { nope: 1 } }),
    400,
    'unknown_content_field',
    'unknown field',
  );
  expectError(
    await api(admin, '/api/admin/content/enemy/training-construct', { patch: { hp: 0 } }),
    400,
    'content_value_out_of_range',
    'out of range',
  );
  expectError(
    await api(admin, '/api/admin/content/enemy/training-construct', { patch: { hp: 1.5 } }),
    400,
    'bad_content_value',
    'fractional integer',
  );
  expectError(
    await api(admin, '/api/admin/content/enemy/training-construct', { patch: { hp: 9000, attack: -1 } }),
    400,
    'content_value_out_of_range',
    'mixed valid and invalid patch',
  );
  expectError(
    await api(admin, '/api/admin/content/enemy/no-such-enemy', { patch: { hp: 1 } }),
    404,
    'content_not_found',
    'unknown content',
  );
  const afterRejected = await api(admin, '/api/admin/content/enemy/training-construct');
  assert.equal(afterRejected.status, 200);
  assert.equal(afterRejected.body.revision, 0, 'a mixed invalid patch does not bump the revision');
  assert.equal(
    afterRejected.body.entry.fields.find((field: any) => field.key === 'hp').value,
    baseEnemyHp,
    'the valid half of a mixed invalid patch is not written',
  );
  assert.equal(
    afterRejected.body.entry.fields.find((field: any) => field.key === 'hp').overridden,
    false,
    'a mixed invalid patch leaves no override row',
  );
  const unchanged = await api(admin, '/api/admin/content');
  const unchangedEnemy = unchanged.body.entries.find(
    (entry: any) => entry.kind === 'enemy' && entry.id === 'training-construct',
  );
  assert.equal(unchangedEnemy.fields.find((field: any) => field.key === 'hp').value, baseEnemyHp);
  assert.equal(unchangedEnemy.fields.find((field: any) => field.key === 'hp').overridden, false);

  // Enemy, item, ability and raid thresholds all change live.
  const enemyUpdate = await api(admin, '/api/admin/content/enemy/training-construct', {
    patch: { level: 9, hp: 4321 },
  });
  assert.equal(enemyUpdate.status, 200, JSON.stringify(enemyUpdate.body));
  assert.equal(enemyUpdate.body.revision, 1);
  assert.equal(enemyUpdate.body.entry.fields.find((field: any) => field.key === 'hp').value, 4321);
  assert.equal(enemyUpdate.body.entry.fields.find((field: any) => field.key === 'hp').overridden, true);
  const oneEntry = await api(admin, '/api/admin/content/enemy/training-construct');
  assert.equal(oneEntry.status, 200);
  assert.equal(oneEntry.body.entry.id, 'training-construct');
  assert.equal(oneEntry.body.entry.fields.find((field: any) => field.key === 'hp').value, 4321);
  expectError(await api(admin, '/api/admin/content/enemy/missing'), 404, 'content_not_found', 'missing entry');

  const itemUpdate = await api(admin, '/api/admin/content/item/scrap-sword', { patch: { tier: 7 } });
  assert.equal(itemUpdate.status, 200, JSON.stringify(itemUpdate.body));
  const abilityUpdate = await api(admin, '/api/admin/content/ability/iron-fist', {
    patch: { power: 987, cooldown: 2 },
  });
  assert.equal(abilityUpdate.status, 200, JSON.stringify(abilityUpdate.body));
  const raidUpdate = await api(admin, '/api/admin/content/raid/sundered-spire', {
    patch: { 'mechanics.spire-collapse.atHp': 0.71 },
  });
  assert.equal(raidUpdate.status, 200, JSON.stringify(raidUpdate.body));

  const live = await api(null, '/api/codex');
  assert.equal(live.body.bestiary.find((enemy: any) => enemy.id === 'training-construct').level, 9);
  assert.equal(live.body.items.find((item: any) => item.id === 'scrap-sword').tier, 7);
  assert.equal(ironFist(live.body).power, 987);
  assert.equal(ironFist(live.body).cooldown, 2);

  // The health override reaches a real wild encounter, not just a content view:
  // move the player to the Duel Ring where this enemy lives and start the fight.
  const setup = db();
  try {
    setup
      .prepare("UPDATE characters SET world_id = 'crossroads', location_id = 'duel-ring' WHERE id = ?")
      .run(player.charId);
  } finally {
    setup.close();
  }
  const encounter = await api(player, '/api/combat/start', { enemyId: 'training-construct' });
  assert.equal(encounter.status, 200, JSON.stringify(encounter.body));
  assert.equal(encounter.body.state.encounter.enemy.contentId, 'training-construct');
  assert.equal(encounter.body.state.encounter.enemy.level, 9);
  assert.equal(encounter.body.state.encounter.enemy.maxHp, 4321);
  assert.equal(encounter.body.state.encounter.enemy.hp, 4321);

  const state = await api(admin, '/api/state');
  assert.equal(state.status, 200);
  const raid = state.body.raids.find((entry: any) => entry.id === 'sundered-spire');
  assert.equal(raid.mechanics.find((mechanic: any) => mechanic.id === 'spire-collapse').atHp, 0.71);

  const audit = await api(admin, '/api/admin/audit?limit=10');
  assert.equal(audit.status, 200);
  assert.equal(audit.body.audit.length, 4);
  const enemyAudit = audit.body.audit.find(
    (entry: any) => entry.event === 'content_update' && entry.detail.contentId === 'training-construct',
  );
  assert.equal(enemyAudit.actor, admin.name);
  assert.deepEqual(enemyAudit.detail.changed, ['level', 'hp']);
  assert.equal(enemyAudit.detail.before.hp, baseEnemyHp);
  assert.equal(enemyAudit.detail.after.hp, 4321);

  // A restart reapplies the database overlay before content validation and serving.
  await stopServer();
  await startServer();
  const afterRestart = await api(admin, '/api/admin/content');
  assert.equal(afterRestart.status, 200);
  assert.equal(afterRestart.body.revision, 4);
  const restoredEnemy = afterRestart.body.entries.find(
    (entry: any) => entry.kind === 'enemy' && entry.id === 'training-construct',
  );
  assert.equal(restoredEnemy.fields.find((field: any) => field.key === 'hp').value, 4321);
  const codexAfterRestart = await api(null, '/api/codex');
  assert.equal(ironFist(codexAfterRestart.body).power, 987);

  // Reset removes every override on one entry and restores exactly the authored value.
  const reset = await api(admin, '/api/admin/content/ability/iron-fist/reset', {});
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal(reset.body.revision, 5);
  assert.equal(reset.body.entry.fields.find((field: any) => field.key === 'power').value, baseAbility.power);
  assert.equal(reset.body.entry.fields.find((field: any) => field.key === 'power').overridden, false);
  const codexReset = await api(null, '/api/codex');
  assert.equal(ironFist(codexReset.body).power, baseAbility.power);
  assert.equal(ironFist(codexReset.body).cooldown, baseAbility.cooldown);

  const auditAfterReset = await api(admin, '/api/admin/audit?limit=10');
  assert.equal(auditAfterReset.body.audit[0].event, 'content_reset');
  assert.deepEqual(auditAfterReset.body.audit[0].detail.fields.sort(), ['cooldown', 'power']);
  assert.equal(auditAfterReset.body.audit[0].actor, admin.name);

  const noOverrides = await api(admin, '/api/admin/content/ability/iron-fist/reset', {});
  assert.equal(noOverrides.status, 200);
  assert.equal(noOverrides.body.revision, 5, 'a reset with nothing to remove is a no-op');

  t.diagnostic(`content studio exercised on ${admin.name}; database ${DB_PATH}`);
});
