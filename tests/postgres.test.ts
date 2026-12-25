/**
 * Real-Postgres integration suite.
 *
 * Starts an embedded PostgreSQL cluster, boots the real server against it and
 * exercises the repository swap: schema, auth, character creation, transactions,
 * combat, admin tuning, replica reads, pooling, restart persistence and the
 * migration CLI. No mock database is involved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const workDir = mkdtempSync(join(tmpdir(), 'aotm-pg-test-'));
const pgData = join(workDir, 'pgdata');
const database = 'aotm_postgres_test';

let databasePort = 0;
let serverPort = 0;
let embedded: EmbeddedPostgres | null = null;
let server: ChildProcess | null = null;
let serverLog = '';
let databaseUrl = '';
let cookie = '';

async function freePort(): Promise<number> {
  return await new Promise((done, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

function client(databaseName = database): pg.Client {
  const url = new URL(databaseUrl);
  url.pathname = `/${databaseName}`;
  return new pg.Client({ connectionString: url.toString() });
}

async function startDatabase(): Promise<void> {
  databasePort = await freePort();
  embedded = new EmbeddedPostgres({
    databaseDir: pgData,
    user: 'postgres',
    password: 'postgres',
    port: databasePort,
    persistent: false,
    autoRehydrateSymlinks: true,
    onLog: () => {},
    onError: () => {},
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase(database);
  databaseUrl = `postgres://postgres:postgres@127.0.0.1:${databasePort}/${database}`;
}

async function startServer(replicaUrl = databaseUrl): Promise<void> {
  serverPort = await freePort();
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(serverPort),
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      DATABASE_REPLICA_URL: replicaUrl,
      DATABASE_POOL_MAX: '6',
      DATABASE_STATEMENT_TIMEOUT_MS: '8000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (chunk: Buffer) => {
    serverLog += chunk.toString();
  });
  server.stderr!.on('data', (chunk: Buffer) => {
    serverLog += chunk.toString();
  });
  await waitForHealth();
}

async function waitForHealth(timeoutMs = 20_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${serverPort}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Postgres server did not become healthy in ${timeoutMs}ms\n${serverLog}`);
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

async function api(path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`http://127.0.0.1:${serverPort}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const entry of res.headers.getSetCookie?.() ?? []) {
    if (entry.startsWith('mv_session=')) cookie = entry.split(';')[0]!;
  }
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

test(
  'the game runs on Postgres with a pooled primary, replicas and the same schema',
  { timeout: 120_000 },
  async (t) => {
    t.after(async () => {
      await stopServer();
      await embedded?.stop().catch(() => {});
      rmSync(workDir, { recursive: true, force: true });
    });

    await startDatabase();
    await startServer();

    let charId = '';

    await t.test('health reports Postgres, migration 0035 and a bounded pool', async () => {
      const health = await api('/api/health');
      assert.equal(health.status, 200, JSON.stringify(health.body));
      assert.equal(health.body.db, 'ok');
      assert.equal(health.body.ready, true);
      assert.equal(health.body.migrations.current, '0059');
      assert.equal(health.body.migrations.pending, 0);
      const metrics = await api('/api/metrics');
      assert.equal(metrics.body.database.kind, 'postgres');
      assert.equal(metrics.body.database.pool.max, 6);
      assert.equal(metrics.body.database.replica.max, 6);
      assert.ok(metrics.body.database.reads.primary > 0);
    });

    await t.test('the baseline created the full schema, constraints and triggers', async () => {
      const db = client();
      await db.connect();
      try {
        const tables = await db.query<{ table_name: string }>(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
        );
        const names = tables.rows.map((row) => row.table_name);
        for (const expected of [
          'users',
          'characters',
          'inventory',
          'guilds',
          'party_encounters',
          'content_tuning',
          'live_events',
          'raid_lockouts',
          'telemetry_event',
          'schema_migrations',
        ]) {
          assert.ok(names.includes(expected), `missing table ${expected}`);
        }
        const triggers = await db.query<{ tgname: string }>('SELECT tgname FROM pg_trigger WHERE NOT tgisinternal');
        const triggerNames = triggers.rows.map((row) => row.tgname);
        for (const expected of [
          'trg_guild_members_capacity',
          'trg_party_members_capacity',
          'trg_player_transactions_append_only',
          'trg_characters_state_guard',
        ]) {
          assert.ok(triggerNames.includes(expected), `missing trigger ${expected}`);
        }
        const role = await db.query<{ column_default: string }>(
          "SELECT column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'role'",
        );
        assert.match(role.rows[0]!.column_default, /'player'/);
        const version = await db.query<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
        assert.equal(version.rows[0]!.value, '59');
        const keepsakes = await db.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_keepsakes'",
        );
        assert.equal(Number(keepsakes.rows[0]!.n), 1, 'the keepsake table exists');
        const windows = await db.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'world_windows'",
        );
        assert.equal(Number(windows.rows[0]!.n), 1, 'the world calendar table exists');
        await assert.rejects(
          () =>
            db.query(
              "INSERT INTO content_tuning (kind, content_id, field, value_json, updated_at) VALUES ('enemy', 'x', 'hp', 'not-json', 1)",
            ),
          /invalid input syntax|json/i,
        );
      } finally {
        await db.end();
      }
    });

    await t.test('registration, character creation and state work through bound Postgres queries', async () => {
      const register = await api('/api/auth/register', {
        username: 'pg_tester',
        password: 'multiverse-123',
        ageConfirmed: true,
      });
      assert.equal(register.status, 200, JSON.stringify(register.body));
      assert.equal(register.body.user.username, 'pg_tester');
      const created = await api('/api/characters', {
        name: 'Postgres Tester',
        species: 'vaelin',
        origin: 'verdant-frontier',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: { str: 4, vit: 6 },
      });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      charId = created.body.state.character.id;
      assert.equal(created.body.state.location.id, 'hedgegate');
      assert.ok(created.body.state.inventory.items.length > 0);
      const me = await api('/api/me');
      assert.equal(me.status, 200);
      assert.equal(me.body.state.character.name, 'Postgres Tester');
    });

    await t.test('a player is refused admin content and a role change takes effect', async () => {
      const denied = await api('/api/admin/content');
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error.code, 'admin_required');

      const db = client();
      await db.connect();
      try {
        await db.query("UPDATE users SET role = 'admin' WHERE username_lower = 'pg_tester'");
      } finally {
        await db.end();
      }
      const allowed = await api('/api/admin/content');
      assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
      assert.ok(allowed.body.entries.length > 100);
    });

    await t.test('a tuning transaction reaches a real encounter and a mixed patch writes nothing', async () => {
      const patched = await api('/api/admin/content/enemy/training-construct', { patch: { level: 9, hp: 4321 } });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      assert.equal(patched.body.entry.fields.find((field: any) => field.key === 'hp').value, 4321);

      const db = client();
      await db.connect();
      try {
        await db.query("UPDATE characters SET world_id = 'crossroads', location_id = 'duel-ring' WHERE id = $1", [
          charId,
        ]);
      } finally {
        await db.end();
      }

      const started = await api('/api/combat/start', { enemyId: 'training-construct' });
      assert.equal(started.status, 200, JSON.stringify(started.body));
      assert.equal(started.body.state.encounter.enemy.level, 9);
      assert.equal(started.body.state.encounter.enemy.hp, 4321);
      assert.equal(started.body.state.encounter.enemy.maxHp, 4321);

      const mixed = await api('/api/admin/content/enemy/training-construct', { patch: { hp: 9000, attack: -1 } });
      assert.equal(mixed.status, 400);
      const after = await api('/api/admin/content/enemy/training-construct');
      assert.equal(after.body.entry.fields.find((field: any) => field.key === 'hp').value, 4321);
      const count = await client();
      await count.connect();
      try {
        const rows = await count.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM content_tuning WHERE kind = 'enemy' AND content_id = 'training-construct' AND field = 'attack'",
        );
        assert.equal(Number(rows.rows[0]!.n), 0);
      } finally {
        await count.end();
      }
    });

    await t.test('public leaderboard reads use the replica pool, writes stay primary', async () => {
      const before = (await api('/api/metrics')).body.database.reads;
      const ladder = await api('/api/leaderboards');
      assert.equal(ladder.status, 200);
      const after = (await api('/api/metrics')).body.database.reads;
      assert.ok(after.replica > before.replica, `replica reads did not grow: ${JSON.stringify({ before, after })}`);
      assert.ok(after.primary > 0);
    });

    await t.test('an unreachable replica does not block boot and reads fall back to the primary', async () => {
      await stopServer();
      await startServer(`postgres://postgres:postgres@127.0.0.1:1/${database}`);
      const before = (await api('/api/metrics')).body.database.reads;
      const ladder = await api('/api/leaderboards');
      assert.equal(ladder.status, 200, JSON.stringify(ladder.body));
      const after = (await api('/api/metrics')).body.database.reads;
      assert.equal(after.replica, before.replica, 'no replica query succeeded');
      assert.ok(after.fallbacks > before.fallbacks, 'the read fell back to the primary');
      await stopServer();
      await startServer();
    });

    await t.test('state survives a server restart on the same Postgres database', async () => {
      const before = (await api('/api/state')).body;
      await stopServer();
      await startServer();
      const after = (await api('/api/me')).body;
      assert.equal(after.user.username, 'pg_tester');
      assert.equal(after.state.character.name, before.character.name);
      assert.equal(after.state.character.gold, before.character.gold);
      assert.equal(after.state.location.id, before.location.id);
    });

    await t.test('two tabs claiming the same buyback or listing leave exactly one winner', async () => {
      const db1 = client();
      const db2 = client();
      await db1.connect();
      await db2.connect();
      try {
        const stamp = Date.now();
        const buybackId = `bb-race-${stamp}`;
        await db1.query(
          'INSERT INTO buyback (id, char_id, item_json, qty, price_paid, sold_at) VALUES ($1, $2, $3, 1, 10, $4)',
          [buybackId, charId, '{}', stamp],
        );
        const claimBuyback = 'DELETE FROM buyback WHERE id = $1 AND char_id = $2 AND sold_at >= $3';
        const buybackRaces = await Promise.all([
          db1.query(claimBuyback, [buybackId, charId, 0]),
          db2.query(claimBuyback, [buybackId, charId, 0]),
        ]);
        assert.equal(
          buybackRaces.reduce((sum, result) => sum + (result.rowCount ?? 0), 0),
          1,
          'only one tab claims a held sale',
        );

        const itemId = `i-race-${stamp}`;
        const listingId = `m-race-${stamp}`;
        await db1.query(
          `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at)
           VALUES ($1, $2, $3, 'scrap-sword', NULL, 1, 1, $4)`,
          [itemId, charId, '{}', stamp],
        );
        await db1.query(
          `INSERT INTO market (id, seller_char_id, seller_name, item_id, price, created_at, status)
           VALUES ($1, $2, 'Postgres Tester', $3, 100, $4, 'open')`,
          [listingId, charId, itemId, stamp],
        );
        const claimListing = 'UPDATE market SET status = $2 WHERE id = $1 AND status = $3';
        const listingRaces = await Promise.all([
          db1.query(claimListing, [listingId, 'sold', 'open']),
          db2.query(claimListing, [listingId, 'cancelled', 'open']),
        ]);
        assert.equal(
          listingRaces.reduce((sum, result) => sum + (result.rowCount ?? 0), 0),
          1,
          'only one tab closes a market listing',
        );
        const finalListing = await db1.query<{ status: string }>('SELECT status FROM market WHERE id = $1', [listingId]);
        assert.ok(['sold', 'cancelled'].includes(finalListing.rows[0]!.status), 'the winner owns the closed status');
      } finally {
        await db1.end();
        await db2.end();
      }
    });

    await t.test('the migration CLI reports, rolls back and reapplies the Postgres baseline', async () => {
      await stopServer();
      const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: databaseUrl };
      const status = spawnSync(process.execPath, ['--no-warnings', 'scripts/db.mjs', 'status'], {
        cwd: ROOT,
        env,
        encoding: 'utf8',
      });
      assert.equal(status.status, 0, status.stderr);
      assert.match(status.stdout, /"current": "0059"/);
      assert.match(status.stdout, /"engine": "postgres"/);

      // Batch 59 added 0047, so the newest rollback removes the notes marker table.
      const rollback = spawnSync(process.execPath, ['--no-warnings', 'scripts/db.mjs', 'rollback'], {
        cwd: ROOT,
        env,
        encoding: 'utf8',
      });
      assert.equal(rollback.status, 0, rollback.stderr);
      assert.match(rollback.stdout, /rolled back 0059/);

      // Rolling back 0047 removes the notes marker and nothing else. The
      // trade tables (0044), the tombstone table (0041), the loadout table
      // (0040), the mentorship table and its two character columns
      // (0039), the companion table and its active pointer (0038), the rotation
      // columns (0037), the bounty table (0036) and every earlier table stay.
      const afterQuestRollback = client();
      await afterQuestRollback.connect();
      try {
        const windows = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'world_windows'",
        );
        assert.equal(Number(windows.rows[0]!.n), 1, '0021 survives a 0023 rollback');
        const guestbook = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'house_guestbook'",
        );
        assert.equal(Number(guestbook.rows[0]!.n), 1, '0020 survives a 0023 rollback');
        const houseName = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'houses' AND column_name = 'name'",
        );
        assert.equal(Number(houseName.rows[0]!.n), 1, 'the house-name column survives a 0023 rollback');
        const crossWorld = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'boss_damage' AND column_name = 'world_id'",
        );
        assert.equal(Number(crossWorld.rows[0]!.n), 1, '0019 survives a 0023 rollback');
        const housing = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('houses', 'house_furniture_owned', 'house_furniture_placed', 'house_storage')",
        );
        assert.equal(Number(housing.rows[0]!.n), 4, '0018 survives a 0023 rollback');
        const cap = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'season_progress' AND column_name IN ('day_start', 'day_points')",
        );
        assert.equal(Number(cap.rows[0]!.n), 2, '0017 survives a 0018 rollback');
        const season = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('season_progress', 'season_claim')",
        );
        assert.equal(Number(season.rows[0]!.n), 2, '0016 survives a 0017 rollback');
        const cosmetics = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('cosmetic_owned', 'cosmetic_equipped')",
        );
        assert.equal(Number(cosmetics.rows[0]!.n), 2, '0015 survives a 0016 rollback');
        const telemetry = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'telemetry_event'",
        );
        assert.equal(Number(telemetry.rows[0]!.n), 1, '0014 survives a 0016 rollback');
        const events = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'live_events'",
        );
        assert.equal(Number(events.rows[0]!.n), 1);
        const rotationColumns = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'live_events' AND column_name IN ('source', 'dedupe_key')",
        );
        assert.equal(Number(rotationColumns.rows[0]!.n), 2, 'the rotation columns survive a 0038 rollback');
        const companionTable = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_companions'",
        );
        assert.equal(Number(companionTable.rows[0]!.n), 1, 'the companion table survives a 0039 rollback');
        const activeCompanion = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name = 'active_companion_id'",
        );
        assert.equal(Number(activeCompanion.rows[0]!.n), 1, 'the active pointer survives a 0039 rollback');
        const loadoutTable = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_loadouts'",
        );
        assert.equal(Number(loadoutTable.rows[0]!.n), 1, 'the loadout table survives a 0044 rollback');
        const tradeTables = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('trades', 'trade_items', 'trade_members')",
        );
        assert.equal(Number(tradeTables.rows[0]!.n), 3, 'the trade tables survive a 0045 rollback');
        const renameTables = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('character_name_history', 'character_rename_state')",
        );
        assert.equal(Number(renameTables.rows[0]!.n), 2, 'the rename tables survive a 0046 rollback');
        const chatScope = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'chat' AND column_name = 'scope_id'",
        );
        assert.equal(Number(chatScope.rows[0]!.n), 1, 'the chat scope column survives a 0047 rollback');
        const displayedTitles = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name = 'displayed_titles_json'",
        );
        assert.equal(Number(displayedTitles.rows[0]!.n), 1, 'the displayed titles column survives a 0055 rollback');
        const guardTrigger = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM pg_trigger WHERE tgname = 'trg_characters_state_guard' AND NOT tgisinternal",
        );
        assert.equal(Number(guardTrigger.rows[0]!.n), 1, 'the character state guard survives a 0055 rollback');
        const noticeTable = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'notices'",
        );
        assert.equal(Number(noticeTable.rows[0]!.n), 1, 'the notice table survives a 0044 rollback');
        const recoveryTable = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'recovery_codes'",
        );
        assert.equal(Number(recoveryTable.rows[0]!.n), 1, 'the recovery table survives a 0044 rollback');
        const tombstones = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'name_tombstones'",
        );
        assert.equal(Number(tombstones.rows[0]!.n), 1, 'the tombstone table survives a 0044 rollback');
        const mentorshipTable = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'mentorships'",
        );
        assert.equal(Number(mentorshipTable.rows[0]!.n), 1, 'the mentorship table survives a 0040 rollback');
        const mentorColumns = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name IN ('mentor_points', 'mentorship_graduated')",
        );
        assert.equal(Number(mentorColumns.rows[0]!.n), 2, 'the mentor columns survive a 0040 rollback');
        const bountyTable = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bounty_progress'",
        );
        assert.equal(Number(bountyTable.rows[0]!.n), 1, 'the bounty table survives a 0037 rollback');
        await afterQuestRollback.query(
          "INSERT INTO live_events (id, kind, label, multiplier, starts_at, ends_at, created_at) VALUES ('ev-war-rollback', 'war', 'Double war contribution', 2, 1, 2, 1)",
        );
        await afterQuestRollback.query(
          "INSERT INTO live_events (id, kind, label, multiplier, starts_at, ends_at, created_at) VALUES ('ev-big-rollback', 'xp', 'Big boost', 11, 1, 2, 1)",
        );
        const respec = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name = 'respec_used'",
        );
        assert.equal(Number(respec.rows[0]!.n), 1, 'the respec flag survives a 0033 rollback');
        const dialogue = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('character_dialogue_visits', 'character_dialogue_state')",
        );
        assert.equal(Number(dialogue.rows[0]!.n), 2, '0024 survives a 0033 rollback');
        const rewards = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('character_daily', 'character_achievements', 'character_goals', 'character_reward_grant', 'character_access')",
        );
        assert.equal(Number(rewards.rows[0]!.n), 5, 'the reward and goal tables survive a 0033 rollback');
        const bounties = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bounty_progress'",
        );
        assert.equal(Number(bounties.rows[0]!.n), 1, 'the bounty table survives a 0037 rollback');
        const keepsakes = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_keepsakes'",
        );
        assert.equal(Number(keepsakes.rows[0]!.n), 1, 'the keepsake table survives a 0036 rollback');
        const journeyColumns = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quests' AND column_name IN ('journey', 'claimed_journey')",
        );
        assert.equal(Number(journeyColumns.rows[0]!.n), 2, 'the journey stamps survive a 0036 rollback');
        const vowColumn = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name = 'prestige_constraint'",
        );
        assert.equal(Number(vowColumn.rows[0]!.n), 1, 'the vow column survives a 0036 rollback');
        const recipes = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_recipes'",
        );
        assert.equal(Number(recipes.rows[0]!.n), 1, 'the recipe table survives a 0035 rollback');
        const expeditions = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'guild_expedition%'",
        );
        assert.equal(Number(expeditions.rows[0]!.n), 4, '0033 survives a 0034 rollback');
        const customization = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_customization'",
        );
        assert.equal(Number(customization.rows[0]!.n), 1, '0032 survives a 0033 rollback');
        const wardrobe = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'wardrobe_override'",
        );
        assert.equal(Number(wardrobe.rows[0]!.n), 1, 'the wardrobe table survives a 0033 rollback');
        const streak = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'character_daily' AND column_name IN ('grace_used_day', 'freezes', 'banked', 'welcome_bundle_day')",
        );
        assert.equal(Number(streak.rows[0]!.n), 4, 'the streak columns survive a 0033 rollback');
        const age = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'age_confirmed_at'",
        );
        assert.equal(Number(age.rows[0]!.n), 1, 'the age stamp survives a 0033 rollback');
        const storeTables = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('purchase_ledger', 'shard_account', 'gacha_pity', 'premium_pass_claim')",
        );
        assert.equal(Number(storeTables.rows[0]!.n), 0, 'the 0059 store tables are gone after rollback');
        const version = await afterQuestRollback.query<{ value: string }>(
          "SELECT value FROM meta WHERE key = 'schema_version'",
        );
        assert.equal(version.rows[0]!.value, '58', 'the schema version moves back with the rollback');
        // 0013 is still applied, so the quest channel survives a 0014 rollback.
        await afterQuestRollback.query(
          "INSERT INTO live_events (id, kind, label, multiplier, starts_at, ends_at, created_at) VALUES ('ev-quest-rollback', 'quest', 'Double quest gold', 2, 1, 2, 1)",
        );
        const users = await afterQuestRollback.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'",
        );
        assert.equal(Number(users.rows[0]!.n), 1);
      } finally {
        await afterQuestRollback.end();
      }

      // The CLI cannot roll back two versions in two invocations: importing the
      // repository applies pending migrations first, so every rollback undoes the
      // newest one. The baseline's own down section is exercised by the SQLite
      // schema suite; here the newest migration's down and reapply are the point.
      const migrate = spawnSync(process.execPath, ['--no-warnings', 'scripts/db.mjs', 'migrate'], {
        cwd: ROOT,
        env,
        encoding: 'utf8',
      });
      assert.equal(migrate.status, 0, migrate.stderr);
      const reapplied = client();
      await reapplied.connect();
      try {
        const result = await reapplied.query<{ version: string }>('SELECT version FROM schema_migrations');
        assert.deepEqual(
          result.rows.map((row) => row.version),
          [
            '0010',
            '0011',
            '0012',
            '0013',
            '0014',
            '0015',
            '0016',
            '0017',
            '0018',
            '0019',
            '0020',
            '0021',
            '0022',
            '0023',
            '0024',
            '0025',
            '0026',
            '0027',
            '0028',
            '0029',
            '0030',
            '0031',
            '0032',
            '0033',
            '0034',
            '0035',
            '0036',
            '0037',
            '0038',
            '0039',
            '0040',
            '0041',
            '0042',
            '0043',
            '0044',
            '0045',
            '0046',
            '0047',
            '0048',
            '0049',
            '0050',
            '0051',
            '0052',
            '0053',
            '0054',
            '0055',
            '0056',
            '0057',
            '0058',
            '0059',
          ],
        );
        const storeTablesBack = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('purchase_ledger', 'shard_account', 'gacha_pity', 'premium_pass_claim')",
        );
        assert.equal(Number(storeTablesBack.rows[0]!.n), 4, 'the 0059 store tables are back after migrate');
        const chatScopeBack = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'chat' AND column_name = 'scope_id'",
        );
        assert.equal(Number(chatScopeBack.rows[0]!.n), 1, 'the chat scope column is back after migrate');
        const displayedTitlesBack = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name = 'displayed_titles_json'",
        );
        assert.equal(Number(displayedTitlesBack.rows[0]!.n), 1, 'the displayed titles column is back after migrate');
        const guardBack = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM pg_trigger WHERE tgname = 'trg_characters_state_guard' AND NOT tgisinternal",
        );
        assert.equal(Number(guardBack.rows[0]!.n), 1, 'the character state guard is back after migrate');
        const renameTables = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('character_name_history', 'character_rename_state')",
        );
        assert.equal(Number(renameTables.rows[0]!.n), 2, 'the rename tables are back after migrate');
        const trades = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('trades', 'trade_items', 'trade_members')",
        );
        assert.equal(Number(trades.rows[0]!.n), 3, 'the trade tables are back after migrate');
        const notices = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'notices'",
        );
        assert.equal(Number(notices.rows[0]!.n), 1, 'the notice table is back after migrate');
        const recovery = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'recovery_codes'",
        );
        assert.equal(Number(recovery.rows[0]!.n), 1, 'the recovery table is back after migrate');
        const cosmetics = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('cosmetic_owned', 'cosmetic_equipped')",
        );
        assert.equal(Number(cosmetics.rows[0]!.n), 2, 'the cosmetics tables are back after migrate');
        const mentorship = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'mentorships'",
        );
        assert.equal(Number(mentorship.rows[0]!.n), 1, 'the mentorship table is back after migrate');
        const loadouts = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_loadouts'",
        );
        assert.equal(Number(loadouts.rows[0]!.n), 1, 'the loadout table is back after migrate');
        const mentorColumns = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'characters' AND column_name IN ('mentor_points', 'mentorship_graduated')",
        );
        assert.equal(Number(mentorColumns.rows[0]!.n), 2, 'the mentor columns are back after migrate');
        const season = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('season_progress', 'season_claim')",
        );
        assert.equal(Number(season.rows[0]!.n), 2, 'the season tables are back after migrate');
        const cap = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'season_progress' AND column_name IN ('day_start', 'day_points')",
        );
        assert.equal(Number(cap.rows[0]!.n), 2, 'the daily-cap columns are back after migrate');
        const housing = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('houses', 'house_furniture_owned', 'house_furniture_placed', 'house_storage')",
        );
        assert.equal(Number(housing.rows[0]!.n), 4, 'the housing tables are back after migrate');
        const crossWorld = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'boss_damage' AND column_name = 'world_id'",
        );
        assert.equal(Number(crossWorld.rows[0]!.n), 1, 'the world column is back after migrate');
        const guestbook = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'house_guestbook'",
        );
        assert.equal(Number(guestbook.rows[0]!.n), 1, 'the guestbook is back after migrate');
        const goals = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_goals'",
        );
        assert.equal(Number(goals.rows[0]!.n), 1, 'the ambition board is back after migrate');
        const wardrobe = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('character_reward_grant', 'character_access', 'wardrobe_override')",
        );
        assert.equal(Number(wardrobe.rows[0]!.n), 3, 'the reward ledger and the wardrobe are back after migrate');
        const customization = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'character_customization'",
        );
        assert.equal(Number(customization.rows[0]!.n), 1, 'the customization table is back after migrate');
        const age = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'age_confirmed_at'",
        );
        assert.equal(Number(age.rows[0]!.n), 1, 'the age stamp is back after migrate');
        const houseName = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'houses' AND column_name = 'name'",
        );
        assert.equal(Number(houseName.rows[0]!.n), 1, 'the house-name column is back after migrate');
        const telemetry = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'telemetry_event'",
        );
        assert.equal(Number(telemetry.rows[0]!.n), 1, 'the telemetry table is back after migrate');
        const events = await reapplied.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'live_events'",
        );
        assert.equal(Number(events.rows[0]!.n), 1, 'the operator table is back after migrate');
        await reapplied.query(
          "INSERT INTO live_events (id, kind, label, multiplier, starts_at, ends_at, created_at) VALUES ('ev-quest-reapplied', 'quest', 'Double quest gold', 2, 1, 2, 1)",
        );
        // 0022 is back: a multiplier above the old ceiling is stored again.
        await reapplied.query(
          "INSERT INTO live_events (id, kind, label, multiplier, starts_at, ends_at, created_at) VALUES ('ev-big-reapplied', 'xp', 'Big boost', 11, 1, 2, 1)",
        );
      } finally {
        await reapplied.end();
      }
    });
  },
);
