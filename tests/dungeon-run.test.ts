/**
 * Dungeon runs: persisted room sequences, locked exits, always-available
 * abandon, defeat ending a run, one-time completion payout, party sharing and
 * the 0057 migration.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8837;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-dungeon-'));
const DB_PATH = join(workDir, 'test.db');
const DUNGEON = 'old-watchtower';
const WORLD = 'verdant-frontier';
const LEAVE_TO = 'bandit-hollow';

let server: ChildProcess | null = null;
let log = '';

interface Client {
  cookie: string;
  charId: string;
  name: string;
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

async function waitForHealth(timeoutMs = 15_000): Promise<void> {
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

function db(): DatabaseSync {
  const handle = new DatabaseSync(DB_PATH);
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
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
  return { cookie, charId: payload.state.character.id, name };
}

function prepareDelver(client: Client): void {
  const handle = db();
  handle
    .prepare('UPDATE characters SET level = 40, attr_json = ?, hp = 2000, energy = 500, stamina = 500 WHERE id = ?')
    .run(
      JSON.stringify({ str: 80, dex: 60, agi: 5, vit: 90, int: 20, wis: 20, per: 20, cha: 10, wil: 20, end: 40 }),
      client.charId,
    );
  handle
    .prepare('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?')
    .run(WORLD, DUNGEON, client.charId);
  handle.close();
}

function storedRooms(runId: string): any[] {
  const handle = db();
  const row = handle.prepare('SELECT rooms_json FROM dungeon_runs WHERE id = ?').get(runId) as
    | { rooms_json: string }
    | undefined;
  handle.close();
  assert.ok(row, `run ${runId} is stored`);
  return JSON.parse(row!.rooms_json) as any[];
}

/** Make the current room enemy one hit from death, then attack. */
async function clearCurrentRoom(client: Client, shared: boolean): Promise<any> {
  const handle = db();
  if (shared) {
    handle.prepare('UPDATE party_encounters SET hp = 1').run();
  } else {
    const row = handle.prepare('SELECT state_json FROM encounters WHERE char_id = ?').get(client.charId) as
      | { state_json: string }
      | undefined;
    assert.ok(row, `${client.name} is in a room encounter`);
    const state = JSON.parse(row!.state_json);
    state.enemy.hp = 1;
    handle.prepare('UPDATE encounters SET state_json = ? WHERE char_id = ?').run(JSON.stringify(state), client.charId);
  }
  handle.close();
  const result = await api(client, '/api/combat/action', { action: 'attack' });
  assert.equal(result.status, 200, `${client.name} attacks room enemy: ${JSON.stringify(result.body)}`);
  assert.equal(result.body.outcome, 'victory', `${client.name} clears the room: ${JSON.stringify(result.body)}`);
  return result;
}

function partyOf(client: Client): Promise<any> {
  return api(client, '/api/party').then((res) => {
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.party;
  });
}

async function formParty(leader: Client, member: Client): Promise<string> {
  const created = await api(leader, '/api/party/create', { maxSize: 4, lootRule: 'need_greed' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const partyId = created.body.party.id as string;
  const invite = await api(leader, '/api/party/invite', { name: member.name });
  assert.equal(invite.status, 200, JSON.stringify(invite.body));
  const inbox = await api(member, '/api/party');
  const inviteId = inbox.body.invites[0].id as string;
  const accepted = await api(member, '/api/party/invites/respond', { inviteId, accept: true });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  return partyId;
}

test('migration 0057 creates dungeon run tables and rolls back cleanly', () => {
  const mem = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  mem.exec('PRAGMA foreign_keys = ON');
  applyMigrations(mem);
  assert.equal(migrationStatus(mem).current, '0058');
  const tables = (
    mem.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  ).map((row) => row.name);
  for (const table of ['dungeon_runs', 'dungeon_run_participants', 'dungeon_run_claims']) {
    assert.ok(tables.includes(table), `missing ${table}`);
  }
  const indexes = (
    mem.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]
  ).map((row) => row.name);
  assert.ok(indexes.includes('idx_dungeon_run_participants_active'), 'one-active-run index exists');
  assert.equal(rollbackMigration(mem), '0058');
  assert.equal(migrationStatus(mem).current, '0057');
  assert.equal(rollbackMigration(mem), '0057');
  assert.equal(migrationStatus(mem).current, '0056');
  const after = (
    mem.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  ).map((row) => row.name);
  assert.equal(after.includes('dungeon_runs'), false, 'rollback removes the run table');
  mem.close();
});

test('dungeon runs: sequence, locked exit, abandon, defeat, clear payout and party sharing', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const alice = await registerCharacter('Alice');
  const bob = await registerCharacter('Bob');
  const carol = await registerCharacter('Carol');
  const dana = await registerCharacter('Dana');
  const evan = await registerCharacter('Evan');
  for (const client of [alice, bob, carol, dana, evan]) prepareDelver(client);

  /* ---------------------------------------------- solo start, lock, abandon -- */
  const started = await api(alice, '/api/dungeon/start', {});
  assert.equal(started.status, 200, JSON.stringify(started.body));
  let state = started.body.state;
  assert.ok(state.encounter, 'room 1 encounter starts with the run');
  assert.ok(state.dungeon, 'the dungeon view is present');
  assert.equal(state.dungeon.active, true);
  assert.equal(state.dungeon.run.status, 'active');
  assert.equal(state.dungeon.run.roomIndex, 0);
  assert.equal(state.dungeon.run.roomsCleared, 0);
  assert.equal(state.dungeon.run.paid, false);
  assert.ok(state.dungeon.clearReward.gold > 0 && state.dungeon.clearReward.xp > 0);
  const runId = state.dungeon.run.id as string;
  const rooms = storedRooms(runId);
  assert.equal(rooms.length, 3, 'Old Watchtower is a three-room run');
  assert.equal(rooms[rooms.length - 1].miniBoss, true, 'the stored run ends in a mini-boss');
  assert.deepEqual(
    state.dungeon.rooms.map((room: any) => room.name),
    rooms.map((room) => room.name),
    'the displayed room order matches the stored order',
  );
  assert.equal(state.dungeon.miniBoss.name, rooms[rooms.length - 1].name);
  assert.equal(state.encounter.enemy.name, rooms[0].name, 'room 1 enemy matches the stored room');
  assert.equal(state.encounter.enemy.level, rooms[0].level);
  assert.equal(state.dungeon.run.currentRoom.number, 1);

  const second = await api(alice, '/api/dungeon/start', {});
  expectError(second, 409, 'dungeon_active', 'a second active run is refused');
  assert.match(second.body.error.message, /already active/);
  assert.match(second.body.error.message, /Old Watchtower/);

  const lockedTravel = await api(alice, '/api/travel', { locationId: LEAVE_TO });
  expectError(lockedTravel, 409, 'dungeon_locked', 'travel is refused while the run is active');
  assert.match(lockedTravel.body.error.message, /cannot leave Old Watchtower/i);

  const cleared1 = await clearCurrentRoom(alice, false);
  state = cleared1.body.state;
  assert.equal(state.encounter, null, 'the room fight ends on victory');
  assert.equal(state.dungeon.run.status, 'active');
  assert.equal(state.dungeon.run.roomIndex, 1);
  assert.equal(state.dungeon.run.roomsCleared, 1);
  assert.equal(state.dungeon.run.currentRoom.number, 2);
  assert.equal(state.dungeon.run.currentRoom.name, rooms[1].name, 'the next room is the stored second room');

  const enter2 = await api(alice, '/api/dungeon/room', {});
  assert.equal(enter2.status, 200, JSON.stringify(enter2.body));
  assert.equal(enter2.body.state.encounter.enemy.name, rooms[1].name, 'room 2 fights the stored enemy');
  assert.equal(enter2.body.state.encounter.enemy.level, rooms[1].level);
  assert.equal(enter2.body.state.dungeon.run.roomIndex, 1);

  const abandonMidFight = await api(alice, '/api/dungeon/abandon', {});
  assert.equal(abandonMidFight.status, 200, JSON.stringify(abandonMidFight.body));
  assert.equal(abandonMidFight.body.state.encounter, null, 'abandon closes the active room fight');
  assert.equal(abandonMidFight.body.state.dungeon.run.status, 'abandoned');
  assert.equal(abandonMidFight.body.state.dungeon.active, false);

  // Abandon is also available between fights.
  const restart = await api(alice, '/api/dungeon/start', {});
  assert.equal(restart.status, 200, JSON.stringify(restart.body));
  await clearCurrentRoom(alice, false);
  const between = await api(alice, '/api/state');
  assert.equal(between.body.encounter, null);
  assert.equal(between.body.dungeon.run.roomIndex, 1);
  const abandonBetween = await api(alice, '/api/dungeon/abandon', {});
  assert.equal(abandonBetween.status, 200, JSON.stringify(abandonBetween.body));
  assert.equal(abandonBetween.body.state.dungeon.run.status, 'abandoned');
  assert.equal(abandonBetween.body.state.dungeon.active, false);

  const leave = await api(alice, '/api/travel', { locationId: LEAVE_TO });
  assert.equal(leave.status, 200, JSON.stringify(leave.body));
  assert.equal(leave.body.state.location.id, LEAVE_TO, 'travel works again after abandon');

  /* ----------------------------------------------------- defeat ends the run -- */
  const bobStart = await api(bob, '/api/dungeon/start', {});
  assert.equal(bobStart.status, 200, JSON.stringify(bobStart.body));
  const bobRunId = bobStart.body.state.dungeon.run.id as string;
  const hpHandle = db();
  hpHandle.prepare('UPDATE characters SET hp = 0 WHERE id = ?').run(bob.charId);
  hpHandle.close();
  const defeat = await api(bob, '/api/combat/action', { action: 'guard' });
  assert.equal(defeat.status, 200, JSON.stringify(defeat.body));
  assert.equal(defeat.body.outcome, 'defeat');
  assert.equal(defeat.body.state.encounter, null);
  const check = db();
  const bobRun = check.prepare('SELECT status, rooms_cleared FROM dungeon_runs WHERE id = ?').get(bobRunId) as any;
  const bobActive = check
    .prepare('SELECT active FROM dungeon_run_participants WHERE run_id = ? AND char_id = ?')
    .get(bobRunId, bob.charId) as any;
  check.close();
  assert.equal(bobRun.status, 'defeated', 'defeat ends the stored run');
  assert.equal(bobActive.active, 0, 'defeat releases the active-run guard');
  const bobState = await api(bob, '/api/state');
  assert.equal(bobState.body.location.id, 'hedgegate', 'existing defeat handling moves the fallen runner home');
  const bobTravel = await api(bob, '/api/travel', { locationId: LEAVE_TO });
  assert.equal(bobTravel.status, 200, 'a defeated runner can travel again');

  /* --------------------------------------------- mini-boss clear pays once -- */
  const carolStart = await api(carol, '/api/dungeon/start', {});
  assert.equal(carolStart.status, 200, JSON.stringify(carolStart.body));
  state = carolStart.body.state;
  const carolRunId = state.dungeon.run.id as string;
  const carolRooms = storedRooms(carolRunId);
  const carolReward = state.dungeon.clearReward as { gold: number; xp: number };
  for (let index = 0; index < carolRooms.length; index += 1) {
    if (index > 0) {
      const enter = await api(carol, '/api/dungeon/room', {});
      assert.equal(enter.status, 200, JSON.stringify(enter.body));
      state = enter.body.state;
    }
    assert.equal(state.dungeon.run.roomIndex, index);
    assert.equal(state.dungeon.run.roomsCleared, index);
    assert.equal(state.encounter.enemy.name, carolRooms[index].name, `room ${index + 1} uses stored order`);
    const isLast = index === carolRooms.length - 1;
    if (isLast) {
      const before = db();
      const claimsBefore = (before.prepare('SELECT COUNT(*) AS n FROM dungeon_run_claims WHERE run_id = ?').get(carolRunId) as any).n;
      before.close();
      assert.equal(claimsBefore, 0, 'no completion claim exists before the mini-boss falls');
    }
    const cleared = await clearCurrentRoom(carol, false);
    state = cleared.body.state;
    if (!isLast) {
      assert.equal(state.dungeon.run.status, 'active');
      assert.equal(state.dungeon.run.roomIndex, index + 1);
      assert.equal(state.dungeon.run.roomsCleared, index + 1);
    } else {
      assert.equal(state.dungeon.run.status, 'cleared');
      assert.equal(state.dungeon.run.roomsCleared, carolRooms.length);
      assert.equal(state.dungeon.run.roomIndex, carolRooms.length);
      assert.equal(state.dungeon.run.currentRoom, null);
      assert.equal(state.dungeon.run.paid, true);
      assert.equal(state.dungeon.active, false);
      assert.match((cleared.body.combat?.log ?? []).join('\n'), /Completion bonus/, 'the clear line names the bonus');
    }
  }
  const claimCheck = db();
  const claims = claimCheck
    .prepare('SELECT gold, xp FROM dungeon_run_claims WHERE run_id = ? AND char_id = ?')
    .all(carolRunId, carol.charId) as { gold: number; xp: number }[];
  const ledgerRows = claimCheck
    .prepare("SELECT COUNT(*) AS n FROM player_transactions WHERE char_id = ? AND ref_type = 'dungeon_clear' AND ref_id = ?")
    .get(carol.charId, carolRunId) as any;
  const goldBeforeClaim = (claimCheck.prepare('SELECT gold, xp FROM characters WHERE id = ?').get(carol.charId) as any).gold;
  const xpBeforeClaim = (claimCheck.prepare('SELECT gold, xp FROM characters WHERE id = ?').get(carol.charId) as any).xp;
  claimCheck.close();
  assert.equal(claims.length, 1, 'exactly one completion claim is stored');
  assert.equal(claims[0]!.gold, carolReward.gold, 'paid gold matches the listed bonus');
  assert.equal(claims[0]!.xp, carolReward.xp, 'paid experience matches the listed bonus');
  assert.ok(Number(ledgerRows.n) >= 2, 'gold and experience wrote ledger receipts');

  const reclaim = await api(carol, '/api/dungeon/claim', { runId: carolRunId });
  assert.equal(reclaim.status, 200, JSON.stringify(reclaim.body));
  assert.equal(reclaim.body.paid, false, 're-claiming a cleared run pays nothing');
  const reclaimAgain = await api(carol, '/api/dungeon/claim', {});
  assert.equal(reclaimAgain.status, 200, JSON.stringify(reclaimAgain.body));
  assert.equal(reclaimAgain.body.paid, false);
  const afterClaim = db();
  const afterGold = (afterClaim.prepare('SELECT gold, xp FROM characters WHERE id = ?').get(carol.charId) as any).gold;
  const afterXp = (afterClaim.prepare('SELECT gold, xp FROM characters WHERE id = ?').get(carol.charId) as any).xp;
  const claimCount = (afterClaim.prepare('SELECT COUNT(*) AS n FROM dungeon_run_claims WHERE run_id = ?').get(carolRunId) as any).n;
  afterClaim.close();
  assert.equal(afterGold, goldBeforeClaim, 're-claim does not add gold');
  assert.equal(afterXp, xpBeforeClaim, 're-claim does not add experience');
  assert.equal(claimCount, 1, 're-claim does not create another claim row');
  const carolDone = await api(carol, '/api/state');
  assert.equal(carolDone.body.dungeon.run.status, 'cleared');
  assert.equal(carolDone.body.dungeon.canStart, true, 'a cleared runner may start again');

  /* --------------------------------------------------------- party run share -- */
  const partyId = await formParty(dana, evan);
  assert.ok(partyId);
  const partyStart = await api(dana, '/api/dungeon/start', {});
  assert.equal(partyStart.status, 200, JSON.stringify(partyStart.body));
  state = partyStart.body.state;
  const partyRunId = state.dungeon.run.id as string;
  const partyRooms = storedRooms(partyRunId);
  assert.equal(state.dungeon.run.participants.length, 2, 'the party shares one run');
  assert.equal(state.dungeon.run.inRoom, true);
  const evanState = await api(evan, '/api/state');
  assert.equal(evanState.body.dungeon.run.id, partyRunId, 'the second member sees the same run');
  assert.equal(evanState.body.dungeon.run.roomIndex, 0);
  assert.ok(evanState.body.encounter, 'the second member is in the shared room fight');
  assert.equal(evanState.body.encounter.enemy.name, partyRooms[0].name);
  const sharedCheck = db();
  const sharedRow = sharedCheck.prepare("SELECT * FROM party_encounters WHERE party_id = ? AND location_id = ?").get(partyId, DUNGEON) as any;
  sharedCheck.close();
  assert.ok(sharedRow, 'the room is a shared party encounter on the existing pattern');

  const evanSecond = await api(evan, '/api/dungeon/start', {});
  expectError(evanSecond, 409, 'dungeon_active', 'a party member cannot start a second active run');
  const evanTravel = await api(evan, '/api/travel', { locationId: LEAVE_TO });
  expectError(evanTravel, 409, 'dungeon_locked', 'a party member is locked in the run');

  const partyKill = await clearCurrentRoom(evan, true);
  assert.equal(partyKill.body.state.dungeon.run.roomIndex, 1, 'the shared victory advances the run once');
  assert.equal(partyKill.body.state.dungeon.run.roomsCleared, 1);
  const danaAfter = await api(dana, '/api/state');
  assert.equal(danaAfter.body.dungeon.run.id, partyRunId);
  assert.equal(danaAfter.body.dungeon.run.roomIndex, 1, 'both participants see the same next room');
  assert.equal(danaAfter.body.dungeon.run.currentRoom.name, partyRooms[1].name);
  assert.equal(danaAfter.body.encounter, null);

  const evanEnter = await api(evan, '/api/dungeon/room', {});
  assert.equal(evanEnter.status, 200, JSON.stringify(evanEnter.body));
  assert.equal(evanEnter.body.state.encounter.enemy.name, partyRooms[1].name, 'the party fights the stored second room');
  const danaRoom = await api(dana, '/api/state');
  assert.ok(danaRoom.body.encounter, 'the leader also enters the shared second room');

  const partyAbandon = await api(dana, '/api/dungeon/abandon', {});
  assert.equal(partyAbandon.status, 200, JSON.stringify(partyAbandon.body));
  assert.equal(partyAbandon.body.state.dungeon.run.status, 'abandoned');
  const evanAfter = await api(evan, '/api/state');
  assert.equal(evanAfter.body.dungeon.active, false, 'abandon ends the run for the whole party');
  assert.equal(evanAfter.body.encounter, null, 'the shared fight is closed for the party');
  const evanLeave = await api(evan, '/api/travel', { locationId: LEAVE_TO });
  assert.equal(evanLeave.status, 200, 'the party member can travel again after abandon');
});

test('the dungeon panel and map explain an active run and disable locked exits', () => {
  const explore = readFileSync(new URL('../web/src/panels/Explore.tsx', import.meta.url), 'utf8');
  assert.ok(explore.includes('/api/dungeon/start'));
  assert.ok(explore.includes('/api/dungeon/room'));
  assert.ok(explore.includes('/api/dungeon/abandon'));
  assert.ok(explore.includes('dungeon.clearReward.gold'));
  assert.ok(explore.includes('dungeon.issue'));
  assert.ok(explore.includes('Exits are locked while the run is active.'));
  assert.ok(explore.includes("dungeonLocked ? ' · locked by dungeon run' : ''"));

  const map = readFileSync(new URL('../web/src/panels/WorldMap.tsx', import.meta.url), 'utf8');
  assert.ok(map.includes("const dungeonLocked = state.dungeon?.run?.status === 'active';"));
  assert.ok(map.includes('disabled={game.busy || tired || dungeonLocked}'), 'map exits disable during a run');
  assert.ok(
    map.includes('disabled={game.busy || Boolean(portal.locked) || short || tired || dungeonLocked}'),
    'map portals disable during a run',
  );
  assert.ok(map.includes('disabled={game.busy || dungeonLocked}'), 'location travel disables during a run');
  assert.ok(map.includes('Exits are locked while a dungeon run is active.'), 'the map says why travel is blocked');
});
