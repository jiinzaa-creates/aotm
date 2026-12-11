/**
 * End-to-end tests for milestone 23: four-player raids, scripted mechanics and
 * weekly lockouts.
 *
 * Four real accounts form a party at the Sundered Spire, prove that entry needs
 * four ready characters, trigger two health-threshold mechanics, clear the boss,
 * and observe that every participant receives the same weekly lockout. The
 * lockout is then re-read after a full server restart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { RAID_WEEK_MS, mendBossHealth, raidPeriodStart, raidResetAt } from '../server/content/raids.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8823;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-raid-'));
const DB_PATH = join(workDir, 'test.db');
const RAID = 'sundered-spire';
const WORLD = 'aegis-metro';
const LOCATION = 'sundered-spire';
const MEND_RAID = 'drowned-cathedral';
const MEND_WORLD = 'hollow-moon';
const MEND_LOCATION = 'drowned-cathedral';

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

function prepareRaider(client: Client): void {
  const handle = db();
  handle
    .prepare('UPDATE characters SET level = 40, attr_json = ?, hp = 2000 WHERE id = ?')
    .run(
      JSON.stringify({ str: 70, dex: 50, agi: 45, vit: 90, int: 30, wis: 30, per: 30, cha: 20, wil: 30, end: 60 }),
      client.charId,
    );
  handle
    .prepare('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?')
    .run(WORLD, LOCATION, client.charId);
  handle.close();
}

async function partyOf(client: Client): Promise<any> {
  const res = await api(client, '/api/party');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.party;
}

async function formParty(leader: Client, members: Client[]): Promise<string> {
  const created = await api(leader, '/api/party/create', { maxSize: 4, lootRule: 'need_greed' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const partyId = created.body.party.id as string;
  for (const member of members) {
    const invite = await api(leader, '/api/party/invite', { name: member.name });
    assert.equal(invite.status, 200, JSON.stringify(invite.body));
    const inbox = await api(member, '/api/party');
    const inviteId = inbox.body.invites[0].id as string;
    const accepted = await api(member, '/api/party/invites/respond', { inviteId, accept: true });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  }
  return partyId;
}

function raidRow(raidId = RAID): any {
  const handle = db();
  const row = handle.prepare('SELECT * FROM party_encounters WHERE raid_id = ?').get(raidId);
  handle.close();
  return row;
}

function setRaidHp(hp: number, raidId = RAID): void {
  const handle = db();
  handle.prepare('UPDATE party_encounters SET hp = ? WHERE raid_id = ?').run(hp, raidId);
  handle.close();
}

function raidMechanics(raidId = RAID): string[] {
  const row = raidRow(raidId);
  return row ? (JSON.parse(row.mechanics_json) as string[]) : [];
}

function charHp(charId: string): number {
  const handle = db();
  const row = handle.prepare('SELECT hp FROM characters WHERE id = ?').get(charId) as { hp: number };
  handle.close();
  return row.hp;
}

test('raid mend heals the shared pool and is clamped at maximum health', () => {
  assert.equal(mendBossHealth(44_000, 75_000, 0.12), 53_000, 'mend restores 12% of the pool');
  assert.equal(mendBossHealth(74_500, 75_000, 0.12), 75_000, 'mend cannot exceed maximum health');
  assert.equal(mendBossHealth(75_000, 75_000, 0.12), 75_000, 'a full pool stays full');
});

test('raid lockouts use Monday-to-Monday weekly periods', () => {
  const monday = Date.UTC(2026, 0, 5);
  assert.equal(raidPeriodStart(monday), monday);
  assert.equal(raidPeriodStart(monday + RAID_WEEK_MS - 1), monday);
  assert.equal(raidPeriodStart(monday + RAID_WEEK_MS), monday + RAID_WEEK_MS);
  assert.equal(raidResetAt(monday + 1000), monday + RAID_WEEK_MS);
});

test('a four-player raid runs scripted mechanics and locks every participant', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const anonymous = await api(null, '/api/raids');
  expectError(anonymous, 401, 'unauthenticated', 'raids require a session');

  const aria = await registerCharacter('Aria');
  const bram = await registerCharacter('Bram');
  const cass = await registerCharacter('Cass');
  const dane = await registerCharacter('Dane');
  for (const client of [aria, bram, cass, dane]) prepareRaider(client);

  const partyId = await formParty(aria, [bram, cass]);
  const beforeReady = await api(aria, '/api/raids/enter', { raidId: RAID });
  expectError(beforeReady, 409, 'raid_unavailable', 'a raid needs four members');
  assert.match(beforeReady.body.error.message, /exactly 4/);

  const fourthInvite = await api(aria, '/api/party/invite', { name: dane.name });
  assert.equal(fourthInvite.status, 200, JSON.stringify(fourthInvite.body));
  const daneInbox = await api(dane, '/api/party');
  const daneAccepted = await api(dane, '/api/party/invites/respond', {
    inviteId: daneInbox.body.invites[0].id,
    accept: true,
  });
  assert.equal(daneAccepted.status, 200, JSON.stringify(daneAccepted.body));
  assert.equal((await partyOf(aria)).members.length, 4);

  const notReady = await api(aria, '/api/raids/enter', { raidId: RAID });
  expectError(notReady, 409, 'raid_unavailable', 'a raid needs every member ready');
  assert.match(notReady.body.error.message, /ready/);

  for (const client of [aria, bram, cass, dane]) {
    const ready = await api(client, '/api/party/ready', { ready: true });
    assert.equal(ready.status, 200, `${client.name} ready: ${JSON.stringify(ready.body)}`);
  }

  const away = db();
  away.prepare('UPDATE characters SET location_id = ? WHERE id = ?').run('uptown-precinct', dane.charId);
  away.close();
  const awayAttempt = await api(aria, '/api/raids/enter', { raidId: RAID });
  expectError(awayAttempt, 409, 'raid_unavailable', 'a member away from the entrance is refused');
  assert.match(awayAttempt.body.error.message, /not at the raid entrance/);
  prepareRaider(dane);

  const lowLevel = db();
  lowLevel.prepare('UPDATE characters SET level = 19 WHERE id = ?').run(bram.charId);
  lowLevel.close();
  const lowLevelAttempt = await api(aria, '/api/raids/enter', { raidId: RAID });
  expectError(lowLevelAttempt, 409, 'raid_unavailable', 'a below-level member is refused');
  assert.match(lowLevelAttempt.body.error.message, /must reach level 20/);
  prepareRaider(bram);

  const lowPower = db();
  lowPower
    .prepare('UPDATE characters SET level = 20, attr_json = ? WHERE id = ?')
    .run(
      JSON.stringify({ str: 1, dex: 1, agi: 1, vit: 1, int: 1, wis: 1, per: 1, cha: 1, wil: 1, end: 1 }),
      cass.charId,
    );
  lowPower.close();
  const lowPowerAttempt = await api(aria, '/api/raids/enter', { raidId: RAID });
  expectError(lowPowerAttempt, 409, 'raid_unavailable', 'a below-power member is refused');
  assert.match(lowPowerAttempt.body.error.message, /needs power 380/);
  prepareRaider(cass);

  assert.equal(
    (await partyOf(aria)).members.every((member: any) => member.ready),
    true,
  );

  const unknown = await api(aria, '/api/raids/enter', { raidId: 'invented-raid' });
  expectError(unknown, 404, 'no_raid', 'an unknown raid is refused');

  const view = await api(aria, '/api/raids');
  assert.equal(view.status, 200, JSON.stringify(view.body));
  const raidView = view.body.raids.find((raid: any) => raid.id === RAID);
  assert.equal(raidView.canEnter, true, JSON.stringify(raidView));
  assert.equal(raidView.locked, false);
  assert.equal(raidView.mechanics.length, 3);

  const outsider = await api(cass, '/api/raids/enter', { raidId: RAID });
  expectError(outsider, 409, 'raid_unavailable', 'only the leader opens the raid');
  assert.match(outsider.body.error.message, /leader/);

  const entered = await api(aria, '/api/raids/enter', { raidId: RAID });
  assert.equal(entered.status, 200, JSON.stringify(entered.body));
  assert.ok(entered.body.state.encounter, 'the leader is in the raid encounter');
  const row = raidRow();
  assert.ok(row, 'the shared raid row exists');
  assert.equal(row.kind, 'boss');
  assert.equal(row.enemy_id, 'spire-tyrant');
  assert.equal(row.max_hp, 11_000, 'four-player raid health is sized for the party');

  for (const client of [aria, bram, cass, dane]) {
    const state = await api(client, '/api/state');
    assert.ok(state.body.encounter, `${client.name} is in the raid`);
    assert.equal(state.body.encounter.raid.id, RAID);
    assert.equal(state.body.encounter.shared.length, 4);
  }

  const hpBefore = new Map([aria, bram, cass, dane].map((client) => [client.charId, charHp(client.charId)]));
  setRaidHp(Math.floor(row.max_hp * 0.7));
  const quake = await api(bram, '/api/combat/action', { action: 'guard' });
  assert.equal(quake.status, 200, JSON.stringify(quake.body));
  assert.ok(raidMechanics().includes('spire-collapse'), 'the 80% mechanic fired');
  assert.match(quake.body.combat.log.join('\n'), /\[RAID\] Floor Collapse/);
  for (const client of [aria, bram, cass, dane]) {
    assert.ok(charHp(client.charId) < hpBefore.get(client.charId)!, `${client.name} took raid damage`);
  }

  const beforeRetrigger = raidMechanics().length;
  const secondGuard = await api(bram, '/api/combat/action', { action: 'guard' });
  assert.equal(secondGuard.status, 200, JSON.stringify(secondGuard.body));
  assert.equal(raidMechanics().length, beforeRetrigger, 'a mechanic fires only once');

  setRaidHp(Math.floor(row.max_hp * 0.45));
  const fortify = await api(cass, '/api/combat/action', { action: 'guard' });
  assert.equal(fortify.status, 200, JSON.stringify(fortify.body));
  const fortified = db();
  const statuses = JSON.parse(
    (fortified.prepare('SELECT statuses_json FROM party_encounters WHERE raid_id = ?').get(RAID) as any).statuses_json,
  );
  fortified.close();
  assert.ok(
    statuses.some((status: any) => status.id === 'fortify'),
    'the 50% mechanic fortifies the boss',
  );

  const fortifyRounds = [bram, dane];
  for (const client of fortifyRounds) {
    const acted = await api(client, '/api/combat/action', { action: 'guard' });
    assert.equal(acted.status, 200, JSON.stringify(acted.body));
    const current = raidRow();
    const active = (JSON.parse(current.statuses_json) as any[]).some((status) => status.id === 'fortify');
    assert.equal(active, true, 'fortify still has rounds left');
  }
  const expires = await api(aria, '/api/combat/action', { action: 'guard' });
  assert.equal(expires.status, 200, JSON.stringify(expires.body));
  const expired = JSON.parse(raidRow().statuses_json) as any[];
  assert.equal(
    expired.some((status) => status.id === 'fortify'),
    false,
    'fortify expires after its four-round window',
  );

  setRaidHp(1);
  for (const client of [aria, bram, cass, dane]) {
    const hp = db();
    hp.prepare('UPDATE characters SET hp = 2000 WHERE id = ?').run(client.charId);
    hp.close();
  }
  for (let round = 0; round < 12 && raidRow(); round++) {
    const client = [aria, bram, cass, dane][round % 4]!;
    const acted = await api(client, '/api/combat/action', { action: 'attack' });
    assert.equal(acted.status, 200, `${client.name}: ${JSON.stringify(acted.body)}`);
    if (acted.body.outcome === 'victory') break;
    const hp = db();
    hp.prepare('UPDATE characters SET hp = 2000 WHERE id = ?').run(client.charId);
    hp.close();
  }
  assert.equal(raidRow(), undefined, 'the raid boss is dead');

  const lockouts = db();
  const rows = lockouts
    .prepare('SELECT char_id FROM raid_lockouts WHERE raid_id = ? AND period_start = ?')
    .all(RAID, raidPeriodStart()) as { char_id: string }[];
  const rolls = lockouts.prepare('SELECT COUNT(*) AS n FROM loot_rolls WHERE party_id = ?').get(partyId) as {
    n: number;
  };
  lockouts.close();
  assert.equal(rows.length, 4, 'every participant receives a lockout');
  assert.ok(rolls.n >= 1, 'raid drops become loot rolls');

  for (const client of [aria, bram, cass, dane]) {
    const state = await api(client, '/api/state');
    const cleared = state.body.raids.find((raid: any) => raid.id === RAID);
    assert.equal(cleared.locked, true, `${client.name} is locked out`);
    assert.equal(cleared.canEnter, false);
  }
  const repeat = await api(aria, '/api/raids/enter', { raidId: RAID });
  expectError(repeat, 409, 'raid_unavailable', 'a cleared raid refuses re-entry');

  const relocate = db();
  for (const client of [aria, bram, cass, dane]) {
    relocate
      .prepare('UPDATE characters SET world_id = ?, location_id = ?, hp = 2000 WHERE id = ?')
      .run(MEND_WORLD, MEND_LOCATION, client.charId);
  }
  relocate.close();
  for (const client of [aria, bram, cass, dane]) {
    const ready = await api(client, '/api/party/ready', { ready: true });
    assert.equal(ready.status, 200, `${client.name} ready for the cathedral: ${JSON.stringify(ready.body)}`);
  }

  const mendView = await api(aria, '/api/raids');
  const mendRaid = mendView.body.raids.find((raid: any) => raid.id === MEND_RAID);
  assert.equal(mendRaid.canEnter, true, JSON.stringify(mendRaid));
  const mendEntry = await api(aria, '/api/raids/enter', { raidId: MEND_RAID });
  assert.equal(mendEntry.status, 200, JSON.stringify(mendEntry.body));
  const mendRow = raidRow(MEND_RAID);
  assert.ok(mendRow, 'the cathedral shared row exists');
  assert.equal(mendRow.enemy_id, 'drowned-choir');
  assert.equal(mendRow.max_hp, 12_500, 'the cathedral is sized for four players');

  setRaidHp(Math.floor(mendRow.max_hp * 0.74), MEND_RAID);
  const dirge = await api(bram, '/api/combat/action', { action: 'guard' });
  assert.equal(dirge.status, 200, JSON.stringify(dirge.body));
  assert.ok(raidMechanics(MEND_RAID).includes('choir-dirge'), 'the cathedral dirge fired');

  setRaidHp(Math.floor(mendRow.max_hp * 0.44), MEND_RAID);
  const beforeMend = raidRow(MEND_RAID).hp as number;
  const mend = await api(cass, '/api/combat/action', { action: 'guard' });
  assert.equal(mend.status, 200, JSON.stringify(mend.body));
  assert.match(mend.body.combat.log.join('\n'), /\[RAID\] Perfect Pitch/);
  const afterMend = raidRow(MEND_RAID).hp as number;
  assert.equal(afterMend - beforeMend, Math.round(mendRow.max_hp * 0.12), 'Perfect Pitch heals 12% of the pool');
  const otherView = await api(aria, '/api/state');
  assert.equal(otherView.body.encounter.enemy.hp, afterMend, 'every raider sees the healed shared pool');
  assert.ok(afterMend <= mendRow.max_hp, 'Perfect Pitch cannot exceed maximum health');
  assert.ok(raidMechanics(MEND_RAID).includes('choir-mend'), 'the cathedral mend fired');

  const mendMechanicCount = raidMechanics(MEND_RAID).filter((id) => id === 'choir-mend').length;
  const again = await api(dane, '/api/combat/action', { action: 'guard' });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(
    raidMechanics(MEND_RAID).filter((id) => id === 'choir-mend').length,
    mendMechanicCount,
    'the cathedral mend fires only once',
  );

  await stopServer();
  await startServer();
  const afterRestart = await api(aria, '/api/state');
  const lockedAfterRestart = afterRestart.body.raids.find((raid: any) => raid.id === RAID);
  assert.equal(lockedAfterRestart.locked, true, 'the lockout survives a restart');
  assert.ok(lockedAfterRestart.clearedAt > 0);
});
