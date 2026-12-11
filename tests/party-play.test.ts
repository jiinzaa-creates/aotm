/**
 * End-to-end tests for the rest of milestone 19: party invitations, a fight that
 * one party shares, and rolled loot.
 *
 * Three real accounts talk to a real server over HTTP and sockets. Two of them
 * group up and fight one enemy together; the assertions are about what a client
 * can actually observe — one health pool, both characters paid, drops becoming
 * rolls instead of silently landing in an inventory, and the invitation that
 * cannot be used to discover who exists.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket, type RawData } from 'ws';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8815;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-party-play-'));
const DB_PATH = join(workDir, 'test.db');

const INVITE_ACK = 'If that adventurer is in this world and free to group, the invitation is waiting.';

let server: ChildProcess | null = null;
let log = '';

interface Client {
  cookie: string;
  charId: string;
  name: string;
}

function startServer(): Promise<void> {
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
  return waitForHealth();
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

function waitForEvent(ws: WebSocket, predicate: (event: any) => boolean, timeoutMs: number): Promise<any | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      done(null);
    }, timeoutMs);
    function onMessage(raw: RawData) {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (predicate(event)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        done(event);
      }
    }
    ws.on('message', onMessage);
  });
}

interface EventFeed {
  socket: WebSocket;
  events: any[];
  since: (index: number) => any[];
  close: () => void;
}

async function during<T>(
  feed: EventFeed,
  predicate: (event: any) => boolean,
  action: () => Promise<T>,
): Promise<{ result: T; event: any | null }> {
  const waiting = waitForEvent(feed.socket, predicate, 5000);
  const result = await action();
  return { result, event: await waiting };
}

async function follow(cookie: string): Promise<EventFeed> {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: cookie } });
  const events: any[] = [];
  socket.on('message', (raw: RawData) => {
    try {
      events.push(JSON.parse(raw.toString()));
    } catch {
      /* ignore malformed frames */
    }
  });
  await new Promise<void>((resolveOpen, rejectOpen) => {
    socket.once('open', () => resolveOpen());
    socket.once('error', (err) => rejectOpen(err));
    setTimeout(() => rejectOpen(new Error('socket did not open in time')), 5000).unref();
  });

  const started = Date.now();
  while (!events.some((event) => event.type === 'hello') && Date.now() - started < 5000) {
    await new Promise((done) => setTimeout(done, 25));
  }
  assert.ok(
    events.some((event) => event.type === 'hello'),
    'the socket must be joined before events are observed',
  );
  return { socket, events, since: (index) => events.slice(index), close: () => socket.close() };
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

async function registerCharacter(prefix: string): Promise<Client> {
  const suffix = Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x');
  const name = `${prefix} ${suffix}`;
  const register = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: `${prefix.toLowerCase()}${suffix}`,
      password: 'multiverse-123',
      ageConfirmed: true,
    }),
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

function expectError(res: { status: number; body: any }, status: number, code: string, label: string): void {
  assert.equal(res.status, status, `${label}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.error?.code, code, `${label}: code ${res.body?.error?.code}`);
}

function db(): DatabaseSync {
  const handle = new DatabaseSync(DB_PATH);
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}

/** Move a character the way travel would, without walking the whole progression. */
function moveTo(charId: string, worldId: string, locationId: string): void {
  const handle = db();
  handle.prepare('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?').run(worldId, locationId, charId);
  handle.close();
}

function sharedRowCount(partyId: string): number {
  const handle = db();
  const row = handle.prepare('SELECT COUNT(*) AS n FROM party_encounters WHERE party_id = ?').get(partyId) as {
    n: number;
  };
  handle.close();
  return Number(row.n);
}

function participantCount(partyId: string): number {
  const handle = db();
  const row = handle
    .prepare(
      `SELECT COUNT(*) AS n FROM party_encounter_participants p
         JOIN party_encounters e ON e.id = p.encounter_id
        WHERE e.party_id = ?`,
    )
    .get(partyId) as { n: number };
  handle.close();
  return Number(row.n);
}

function sharedRow(partyId: string): { hp: number; max_hp: number; enemy_id: string } | undefined {
  const handle = db();
  const row = handle.prepare('SELECT hp, max_hp, enemy_id FROM party_encounters WHERE party_id = ?').get(partyId) as
    { hp: number; max_hp: number; enemy_id: string } | undefined;
  handle.close();
  return row;
}

function expireInvite(inviteId: string): void {
  const handle = db();
  // The table refuses an expiry before its creation, so age both ends.
  handle
    .prepare('UPDATE party_invites SET created_at = ?, expires_at = ? WHERE id = ?')
    .run(Date.now() - 10_000, Date.now() - 1000, inviteId);
  handle.close();
}

function rollStatus(rollId: string): string | undefined {
  const handle = db();
  const row = handle.prepare('SELECT status FROM loot_rolls WHERE id = ?').get(rollId) as
    { status: string } | undefined;
  handle.close();
  return row?.status;
}

function awardedRollCount(partyId: string): number {
  const handle = db();
  const row = handle
    .prepare("SELECT COUNT(*) AS n FROM loot_rolls WHERE party_id = ? AND status = 'awarded'")
    .get(partyId) as { n: number };
  handle.close();
  return Number(row.n);
}

/** Insert a roll directly: a kill cannot be made to drop a specific item. */
function seedRoll(
  partyId: string,
  candidates: string[],
  rule: string,
  itemName: string,
  createdAt = Date.now(),
): string {
  const id = randomUUID();
  const item = {
    id: `item-${id}`,
    templateId: `fixture-${id}`,
    name: itemName,
    slot: 'mainhand',
    kind: 'weapon',
    rarity: 'rare',
    tier: 1,
    power: 12,
    defense: 0,
    upgrade: 0,
    affixes: [],
    element: 'physical',
    minLevel: 1,
    icon: 'blade',
    desc: 'test fixture',
  };
  const handle = db();
  handle
    .prepare(
      `INSERT INTO loot_rolls (id, party_id, encounter_id, item_json, rule, status, winner_char_id, created_at, resolved_at)
       VALUES (?, ?, NULL, ?, ?, 'open', NULL, ?, NULL)`,
    )
    .run(id, partyId, JSON.stringify(item), rule, createdAt);
  const insertEligible = handle.prepare(
    'INSERT INTO loot_roll_eligible (roll_id, char_id, joined_at) VALUES (?, ?, ?)',
  );
  for (const charId of candidates) insertEligible.run(id, charId, createdAt);
  handle.close();
  return id;
}

function inventoryNames(state: any): string[] {
  return (state.inventory.items as { name: string }[]).map((item) => item.name);
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('party group play is server-authoritative', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const alice = await registerCharacter('Vale');
  const brin = await registerCharacter('Thorn');
  const cass = await registerCharacter('Wren');
  const dane = await registerCharacter('Roan');
  const feeds = {
    alice: await follow(alice.cookie),
    brin: await follow(brin.cookie),
    cass: await follow(cass.cookie),
  };
  t.after(() => {
    for (const feed of Object.values(feeds)) feed.close();
  });

  const created = await api(alice, '/api/party/create', { maxSize: 2 });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const partyId: string = created.body.party.id;

  await t.test('invitations answer the same for every outcome and only reach the addressee', async () => {
    const unknown = await api(alice, '/api/party/invite', { name: 'Nobody At All' });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, { message: INVITE_ACK }, 'an unknown name is not distinguishable');

    expectError(
      await api(cass, '/api/party/invite', { name: brin.name }),
      400,
      'no_party',
      'only a grouped character can invite',
    );

    const invited = await during(
      feeds.brin,
      (event) => event.type === 'party' && event.reason === 'invited',
      () => api(alice, '/api/party/invite', { name: brin.name }),
    );
    assert.equal(invited.result.status, 200);
    assert.deepEqual(invited.result.body, { message: INVITE_ACK }, 'a delivered invitation answers like a missed one');
    assert.ok(invited.event, 'the invitee is told without refreshing');
    assert.equal(invited.event.actorName, alice.name, 'the event names the inviter for the toast');
    assert.equal(invited.event.party, undefined, 'an invitation event hands out no roster');

    const inbox = await api(brin, '/api/party');
    assert.equal(inbox.body.invites.length, 1);
    assert.equal(inbox.body.invites[0].inviterName, alice.name);
    assert.equal(inbox.body.invites[0].members, 1);
    assert.equal(inbox.body.invites[0].maxSize, 2);

    assert.equal((await api(cass, '/api/party')).body.invites.length, 0, 'an outsider sees no invitation');
    assert.deepEqual(
      feeds.cass.events.filter((event) => event.reason === 'invited'),
      [],
      'an outsider is never pinged',
    );

    await api(alice, '/api/party/invite', { name: brin.name });
    assert.equal((await api(brin, '/api/party')).body.invites.length, 1, 're-inviting refreshes, never stacks');

    // Expiry: the row is swept on read, so the acceptance finds nothing.
    await api(alice, '/api/party/invite', { name: cass.name });
    const expiring = (await api(cass, '/api/party')).body.invites[0].id;
    expireInvite(expiring);
    expectError(
      await api(cass, '/api/party/invites/respond', { inviteId: expiring, accept: true }),
      404,
      'no_invite',
      'an expired invitation cannot be accepted',
    );

    await api(alice, '/api/party/invite', { name: cass.name });
    const decliningId = (await api(cass, '/api/party')).body.invites[0].id;
    const declined = await during(
      feeds.alice,
      (event) => event.type === 'party' && event.reason === 'invite_declined',
      () => api(cass, '/api/party/invites/respond', { inviteId: decliningId, accept: false }),
    );
    assert.equal(declined.result.status, 200);
    assert.equal(declined.result.body.party, null, 'a decline does not group the invitee');
    assert.ok(declined.event, 'the inviter is told the invitation was declined');
    assert.equal(declined.event.actorName, cass.name);
    assert.equal((await api(cass, '/api/party')).body.invites.length, 0, 'the declined invitation is gone');

    const acceptingId = (await api(brin, '/api/party')).body.invites[0].id;
    const accepted = await during(
      feeds.alice,
      (event) => event.type === 'party' && event.reason === 'joined',
      () => api(brin, '/api/party/invites/respond', { inviteId: acceptingId, accept: true }),
    );
    assert.equal(accepted.result.status, 200);
    assert.equal(accepted.result.body.party.members.length, 2, 'accepting joins the party');
    assert.equal(accepted.result.body.invites.length, 0, 'the invitation is consumed');
    assert.ok(accepted.event, 'the rest of the party sees the new member');
    assert.equal((await api(brin, '/api/party')).body.party.members.length, 2);

    expectError(
      await api(alice, '/api/party/invite', { name: cass.name }),
      409,
      'party_full',
      'a full party refuses new invitations',
    );
    assert.deepEqual(
      (await api(alice, '/api/party/invite', { name: brin.name })).body,
      { message: INVITE_ACK },
      'inviting an already-grouped character answers like any other invitation',
    );
    assert.equal((await api(cass, '/api/party')).body.invites.length, 0);
    expectError(
      await api(cass, '/api/party/invites/respond', {
        inviteId: '00000000-0000-0000-0000-000000000000',
        accept: true,
      }),
      404,
      'no_invite',
      'a foreign invitation id is not distinguishable from a missing one',
    );
  });

  await t.test('one party fights one shared enemy and both members are paid', async () => {
    moveTo(alice.charId, 'crossroads', 'duel-ring');
    moveTo(brin.charId, 'crossroads', 'duel-ring');

    const started = await api(alice, '/api/combat/start', { enemyId: 'training-construct' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const joined = await api(brin, '/api/combat/start', { enemyId: 'training-construct' });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));

    assert.equal(sharedRowCount(partyId), 1, 'the party has exactly one fight');
    const shared = sharedRow(partyId)!;
    assert.equal(shared.enemy_id, 'training-construct');
    assert.equal(shared.max_hp, 180, 'a two-player enemy is sized for two players (120 * 1.5)');
    assert.equal(shared.hp, 180);

    const brinSees = await api(brin, '/api/state');
    assert.equal(brinSees.body.encounter.enemy.hp, 180, 'both participants see the shared pool');

    const before = {
      alice: (await api(alice, '/api/state')).body,
      brin: (await api(brin, '/api/state')).body,
    };

    const observed = await during(
      feeds.brin,
      (event) => event.type === 'combat',
      () => api(alice, '/api/combat/action', { action: 'attack' }),
    );
    assert.equal(observed.result.status, 200, JSON.stringify(observed.result.body));
    assert.ok(observed.event, 'the other fighter is told the shared enemy moved');
    let wounded = (await api(brin, '/api/state')).body.encounter.enemy.hp;
    // A swing can miss; keep swinging until one lands so this tests the shared
    // pool rather than the hit roll.
    for (let tries = 0; tries < 8 && wounded === 180; tries++) {
      const result = await api(alice, '/api/combat/action', { action: 'attack' });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      wounded = (await api(brin, '/api/state')).body.encounter.enemy.hp;
    }
    assert.ok(wounded < 180, "one member's damage lands on the other's health bar");

    const brinLog = (await api(brin, '/api/state')).body.encounter.log as string[];
    assert.ok(
      brinLog.some((line) => line.includes(`${alice.name} strikes`)),
      "the other member's blow is in the shared log under their own name",
    );
    assert.ok(
      !brinLog.some((line) => /you strike/i.test(line)),
      "another member's blow never reads as the viewer's own",
    );
    assert.ok(brinLog.includes(`\u2014 ${alice.name} \u2014`), "the other member's exchange is filed under their name");
    assert.ok(
      !brinLog.some((line) => /^\u2014\s*Round \d+\s*\u2014$/.test(line)),
      'a shared log carries no per-member round separators',
    );

    for (let round = 0; round < 40 && sharedRowCount(partyId) > 0; round++) {
      const who = round % 2 === 0 ? alice : brin;
      await api(who, '/api/combat/action', { action: 'attack' });
      await sleep(80);
    }
    assert.equal(sharedRowCount(partyId), 0, 'the shared fight ends when the enemy does');

    let inventoryDelta = 0;
    for (const client of [alice, brin]) {
      const after = (await api(client, '/api/state')).body;
      const beforeChar = client === alice ? before.alice.character : before.brin.character;
      assert.ok(
        after.character.level > beforeChar.level || after.character.xp > beforeChar.xp,
        `${client.name} was paid experience for the group kill`,
      );
      assert.ok(after.character.gold > beforeChar.gold, `${client.name} was paid gold`);
      assert.equal(after.encounter, null, 'the encounter is cleared for every participant');
      const beforeItems = client === alice ? before.alice.inventory.items : before.brin.inventory.items;
      inventoryDelta += after.inventory.items.length - (beforeItems as unknown[]).length;
    }
    assert.equal(
      inventoryDelta,
      awardedRollCount(partyId),
      'a group drop never skips the roll table: items enter an inventory only through an awarded roll',
    );

    assert.ok(
      feeds.alice.events.some((event) => event.type === 'loot' && typeof event.lootText === 'string'),
      'every participant is told the fight is over',
    );
    assert.ok(feeds.brin.events.some((event) => event.type === 'loot'));
  });

  await t.test('rolled loot resolves on the server and only for those eligible', async () => {
    const contested = seedRoll(partyId, [alice.charId, brin.charId], 'need_greed', 'Contested Blade');
    const first = await api(alice, '/api/party/loot/roll', { rollId: contested, choice: 'need' });
    assert.equal(first.status, 200);
    // Keyed by this roll: an earlier kill may have dropped something that is
    // still open, and that must not change what this vote did.
    const stillOpen = first.body.loot.find((roll: any) => roll.id === contested);
    assert.ok(stillOpen, 'the roll is still open after one vote');
    assert.equal(stillOpen.myChoice, 'need');

    const second = await api(brin, '/api/party/loot/roll', { rollId: contested, choice: 'pass' });
    assert.equal(second.status, 200);
    assert.ok(
      second.body.loot.every((roll: any) => roll.id !== contested),
      'the last vote settles the roll',
    );
    const aliceState = (await api(alice, '/api/state')).body;
    assert.ok(inventoryNames(aliceState).includes('Contested Blade'), 'the need beat the pass');
    assert.equal(rollStatus(contested), 'awarded');

    expectError(
      await api(cass, '/api/party/loot/roll', { rollId: contested, choice: 'need' }),
      404,
      'no_roll',
      'a character outside the party cannot vote on its loot',
    );

    const passed = seedRoll(partyId, [alice.charId, brin.charId], 'need_greed', 'Unwanted Blade');
    await api(alice, '/api/party/loot/roll', { rollId: passed, choice: 'pass' });
    await api(brin, '/api/party/loot/roll', { rollId: passed, choice: 'pass' });
    assert.equal(rollStatus(passed), 'unclaimed', 'everyone passing leaves the drop unclaimed');

    const stale = seedRoll(
      partyId,
      [alice.charId, brin.charId],
      'need_greed',
      'Forgotten Blade',
      Date.now() - 6 * 60_000,
    );
    const afterRead = await api(alice, '/api/party');
    assert.ok(
      afterRead.body.loot.every((roll: any) => roll.id !== stale),
      'an overdue roll is settled by the next read instead of hanging forever',
    );
    assert.equal(rollStatus(stale), 'unclaimed', 'silence counts as a pass');
  });

  await t.test('leaving or disbanding ends the leaver’s part in a shared fight', async () => {
    // A fresh fight, still running, to leave mid-combat.
    await api(alice, '/api/combat/start', { enemyId: 'training-construct' });
    await api(brin, '/api/combat/start', { enemyId: 'training-construct' });
    assert.equal(participantCount(partyId), 2, 'both members are in the fight');

    assert.equal((await api(brin, '/api/party/leave', {})).status, 200);
    assert.equal((await api(brin, '/api/state')).body.encounter, null, 'a leaver stops fighting');
    assert.equal(participantCount(partyId), 1, 'the fight continues without them');
    assert.equal(sharedRowCount(partyId), 1, 'the rest of the party keeps its enemy');

    assert.equal((await api(alice, '/api/party/leave', {})).status, 200);
    assert.equal(sharedRowCount(partyId), 0, 'a disbanded party leaves no shared fight behind');
    assert.equal((await api(alice, '/api/state')).body.encounter, null);
  });

  await t.test('invitations and open rolls survive a restart', async () => {
    // The first party disbanded above, so this one is fresh.
    const cassParty = await api(cass, '/api/party/create', { maxSize: 4 });
    assert.equal(cassParty.status, 200, JSON.stringify(cassParty.body));
    const cassPartyId: string = cassParty.body.party.id;
    assert.equal((await api(cass, '/api/party/invite', { name: dane.name })).status, 200);
    const pending = seedRoll(cassPartyId, [cass.charId, dane.charId], 'need_greed', 'Patient Blade');

    await stopServer();
    await startServer();

    const listing = await api(cass, '/api/party');
    assert.equal(listing.status, 200);
    assert.ok(
      listing.body.loot.some((roll: any) => roll.id === pending),
      'an open roll is still waiting after a restart',
    );
    const voted = await api(cass, '/api/party/loot/roll', { rollId: pending, choice: 'need' });
    assert.equal(voted.status, 200);
    assert.equal(rollStatus(pending), 'open', 'the restored roll can still be voted on');

    await stopServer();
    await startServer();
    assert.equal((await api(dane, '/api/party')).body.invites.length, 1, 'an invitation outlives a restart');
  });
});
