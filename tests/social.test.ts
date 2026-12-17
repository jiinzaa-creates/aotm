/**
 * End-to-end tests for parties and friend requests.
 *
 * Three real accounts talk to a real server over HTTP: no mocks, no direct
 * database access. Every rule under test — one party per character, leader-only
 * controls, addressee-only responses, one row per friend pair — is asserted from
 * the outside, which is the only place a client can actually see it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket, type RawData } from 'ws';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8813;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-social-'));
const DB_PATH = join(workDir, 'test.db');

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

/**
 * Arm the watcher before the request goes out: a pushed frame can reach the
 * socket before the HTTP reply does, so waiting afterwards would miss it.
 */
async function during<T>(
  feed: EventFeed,
  predicate: (event: any) => boolean,
  action: () => Promise<T>,
): Promise<{ result: T; event: any | null }> {
  const waiting = waitForEvent(feed.socket, predicate, 5000);
  const result = await action();
  return { result, event: await waiting };
}

/**
 * A joined socket that keeps every frame, so the absence of an event can be
 * asserted too. The collector is attached before the handshake completes:
 * `hello` can be delivered in the same tick as `open`, and a listener added
 * after the await would miss it.
 */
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
    'the socket must be joined to the hub before events are observed',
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

function memberName(party: any, charId: string): any {
  return party.members.find((member: any) => member.charId === charId);
}

/**
 * Test fixture: move a character to another world the way travel would. The
 * server reads characters from SQLite on every request, so this is enough to
 * exercise the cross-world party rule without a full travel progression.
 */
function moveToWorld(charId: string, worldId: string): void {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('UPDATE characters SET world_id = ? WHERE id = ?').run(worldId, charId);
  db.close();
}

function ageFriendRequest(requestId: string, ageMs: number): void {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('UPDATE friendships SET created_at = ? WHERE id = ?').run(Date.now() - ageMs, requestId);
  db.close();
}

/** Test fixture for a block, which no endpoint writes yet. */
function setFriendshipStatus(a: string, b: string, status: string): void {
  const [low, high] = a < b ? [a, b] : [b, a];
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('UPDATE friendships SET status = ? WHERE pair_low = ? AND pair_high = ?').run(status, low, high);
  db.close();
}

test('parties and friends are server-authoritative and own their data', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const alice = await registerCharacter('Sable');
  const brin = await registerCharacter('Ember');
  const cass = await registerCharacter('Rook');
  let requestId = '';

  await t.test('social endpoints reject anonymous callers', async () => {
    expectError(await api(null, '/api/party'), 401, 'unauthenticated', 'party list');
    expectError(await api(null, '/api/friends'), 401, 'unauthenticated', 'friend list');
    expectError(await api(null, '/api/friends/request', { name: 'Anyone' }), 401, 'unauthenticated', 'request');
    expectError(await api(null, '/api/party/create', {}), 401, 'unauthenticated', 'create');
  });

  await t.test('a character with no party sees none, and creating one makes them leader', async () => {
    const before = await api(alice, '/api/party');
    assert.equal(before.status, 200);
    assert.equal(before.body.party, null);

    const created = await api(alice, '/api/party/create', { maxSize: 3, lootRule: 'round_robin' });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const party = created.body.party;
    assert.equal(party.leaderCharId, alice.charId);
    assert.equal(party.maxSize, 3);
    assert.equal(party.lootRule, 'round_robin');
    assert.equal(party.status, 'open');
    assert.equal(party.members.length, 1);
    assert.deepEqual(
      { charId: party.members[0].charId, leader: party.members[0].leader, ready: party.members[0].ready },
      { charId: alice.charId, leader: true, ready: false },
    );
  });

  await t.test('one party per character, enforced on both create and join', async () => {
    expectError(await api(alice, '/api/party/create', {}), 409, 'already_in_party', 'second create');
    const own = await api(brin, '/api/party/create', {});
    assert.equal(own.status, 200);
    expectError(
      await api(brin, '/api/party/join', { partyId: (await api(alice, '/api/party')).body.party.id }),
      409,
      'already_in_party',
      'join while grouped',
    );

    const left = await api(brin, '/api/party/leave', {});
    assert.equal(left.status, 200);
    assert.equal(left.body.party, null, 'a leader leaving disbands their own party');
    assert.equal(left.body.message, 'You disbanded the party.');

    const joined = await api(brin, '/api/party/join', { partyId: (await api(alice, '/api/party')).body.party.id });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.equal(joined.body.party.members.length, 2);
    expectError(await api(brin, '/api/party/create', {}), 409, 'already_in_party', 'create while grouped');
  });

  await t.test('every social body is validated before it reaches a service', async () => {
    const tooBig = await api(alice, '/api/party/create', { maxSize: 99 });
    expectError(tooBig, 400, 'invalid_input', 'party size range');
    assert.ok(tooBig.body.error.details.issues.length > 0, 'the failing field is named');

    expectError(await api(cass, '/api/party/join', {}), 400, 'invalid_input', 'missing party id');
    expectError(await api(cass, '/api/party/join', { partyId: 42 }), 400, 'invalid_input', 'numeric party id');
    expectError(await api(cass, '/api/party/join', { partyId: 'no-such-party' }), 404, 'no_party', 'unknown party');
    expectError(
      await api(alice, '/api/party/settings', { lootRule: 'loot_everything' }),
      400,
      'invalid_input',
      'unknown loot rule',
    );
    expectError(
      await api(brin, '/api/friends/respond', { requestId: 'x', accept: 'yes' }),
      400,
      'invalid_input',
      'non-boolean accept',
    );
  });

  await t.test('only the leader can kick, promote or change settings', async () => {
    expectError(await api(brin, '/api/party/kick', { charId: alice.charId }), 403, 'not_leader', 'member kick');
    expectError(await api(brin, '/api/party/promote', { charId: alice.charId }), 403, 'not_leader', 'member promote');
    expectError(await api(brin, '/api/party/settings', { status: 'closed' }), 403, 'not_leader', 'member settings');

    const promoted = await api(alice, '/api/party/promote', { charId: brin.charId });
    assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
    assert.equal(promoted.body.party.leaderCharId, brin.charId);
    assert.equal(memberName(promoted.body.party, brin.charId).leader, true);
    assert.equal(memberName(promoted.body.party, alice.charId).leader, false);

    expectError(await api(alice, '/api/party/kick', { charId: brin.charId }), 403, 'not_leader', 'demoted leader');
    expectError(await api(brin, '/api/party/kick', { charId: brin.charId }), 400, 'bad_input', 'kick self');

    const ready = await api(alice, '/api/party/ready', { ready: true });
    assert.equal(ready.status, 200);
    assert.equal(memberName(ready.body.party, alice.charId).ready, true);

    const kicked = await api(brin, '/api/party/kick', { charId: alice.charId });
    assert.equal(kicked.status, 200);
    assert.equal(kicked.body.party.members.length, 1);
    assert.equal((await api(alice, '/api/party')).body.party, null, 'a kicked character is free again');

    const disbanded = await api(brin, '/api/party/leave', {});
    assert.equal(disbanded.status, 200);
    assert.equal(disbanded.body.party, null);
  });

  await t.test('a party fills to its cap and can close to new members', async () => {
    const created = await api(alice, '/api/party/create', { maxSize: 2 });
    assert.equal(created.status, 200);
    const partyId = created.body.party.id;

    const before = await api(cass, '/api/party/open');
    assert.equal(before.status, 200);
    const listed = before.body.parties.find((row: any) => row.id === partyId);
    assert.ok(listed, 'a party with a free slot is discoverable in this world');
    assert.equal(listed.members, 1);
    assert.equal(listed.maxSize, 2);
    assert.equal(listed.leaderName, alice.name);

    assert.equal((await api(cass, '/api/party/join', { partyId })).status, 200);
    expectError(await api(brin, '/api/party/join', { partyId }), 409, 'party_full', 'third member');

    const full = await api(brin, '/api/party/open');
    assert.equal(
      full.body.parties.some((row: any) => row.id === partyId),
      false,
      'no id is handed out for a party the caller cannot join',
    );

    assert.equal((await api(cass, '/api/party/leave', {})).status, 200);
    assert.equal((await api(brin, '/api/party/join', { partyId })).status, 200);
    const grouped = await api(brin, '/api/party/open');
    assert.deepEqual(grouped.body.parties, [], 'a grouped character is offered nothing to join');

    const closed = await api(alice, '/api/party/settings', { status: 'closed' });
    assert.equal(closed.status, 200);
    assert.equal(closed.body.party.status, 'closed');
    expectError(await api(cass, '/api/party/join', { partyId }), 409, 'party_closed', 'closed party');

    assert.equal((await api(alice, '/api/party/settings', { status: 'open' })).status, 200);
    expectError(await api(cass, '/api/party/join', { partyId }), 409, 'party_full', 'reopened but full');

    assert.equal((await api(alice, '/api/party/leave', {})).status, 200, 'leader disband');
    assert.equal((await api(brin, '/api/party')).body.party, null, 'the roster went with the party');
  });

  await t.test('a party only accepts members from its own world', async () => {
    const party = await api(alice, '/api/party/create', {});
    assert.equal(party.status, 200);
    moveToWorld(cass.charId, 'ashen-crown');
    try {
      expectError(
        await api(cass, '/api/party/join', { partyId: party.body.party.id }),
        409,
        'wrong_world',
        'cross-world join',
      );
    } finally {
      moveToWorld(cass.charId, 'verdant-frontier');
    }
    assert.equal((await api(cass, '/api/party/join', { partyId: party.body.party.id })).status, 200);
    assert.equal((await api(alice, '/api/party/leave', {})).status, 200);
  });

  await t.test('a friend request reveals nothing about the target', async () => {
    const ack = { ok: true, message: 'If that character exists, your friend request has been sent.' };

    const unknown = await api(alice, '/api/friends/request', { name: 'Nobody At All' });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, ack, 'an unknown name is acknowledged like any other');

    const existing = await api(alice, '/api/friends/request', { name: brin.name });
    assert.deepEqual(existing.body, ack, 'an existing character gets the same answer');

    // The request really was created — the addressee can see it.
    const inbox = await api(brin, '/api/friends');
    assert.equal(inbox.body.incoming.length, 1);
    assert.equal(inbox.body.incoming[0].charId, alice.charId);
    assert.equal(
      inbox.body.outgoing.length,
      0,
      'the addressee has no requests of their own waiting',
    );
    requestId = inbox.body.incoming[0].requestId;

    assert.deepEqual(
      (await api(alice, '/api/friends/request', { name: brin.name })).body,
      ack,
      'a duplicate request is not distinguishable',
    );
    assert.deepEqual(
      (await api(brin, '/api/friends/request', { name: alice.name })).body,
      ack,
      'a reverse request is not distinguishable',
    );
    assert.equal((await api(brin, '/api/friends')).body.incoming.length, 1, 'only one row exists for the pair');

    expectError(await api(alice, '/api/friends/request', { name: alice.name }), 400, 'self_friend', 'self request');

    const accepted = await api(brin, '/api/friends/respond', { requestId, accept: true });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.friends.length, 1);
    assert.equal(accepted.body.friends[0].charId, alice.charId);
    assert.equal(accepted.body.incoming.length, 0);
    assert.equal((await api(alice, '/api/friends')).body.friends[0].charId, brin.charId);

    assert.deepEqual(
      (await api(alice, '/api/friends/request', { name: brin.name })).body,
      ack,
      'an existing friendship is not revealed',
    );

    // A block would be written by a future block handler; flip the row directly.
    setFriendshipStatus(alice.charId, brin.charId, 'blocked');
    assert.deepEqual(
      (await api(alice, '/api/friends/request', { name: brin.name })).body,
      ack,
      'a blocked pair is not revealed',
    );
    setFriendshipStatus(alice.charId, brin.charId, 'accepted');

    expectError(
      await api(brin, '/api/friends/respond', { requestId, accept: false }),
      409,
      'request_answered',
      'answering twice',
    );
  });

  await t.test('a foreign request id is answered exactly like a missing one', async () => {
    const shape = (res: { status: number; body: any }) => ({
      status: res.status,
      code: res.body.error.code,
      message: res.body.error.message,
      details: res.body.error.details,
    });

    const foreign = await api(cass, '/api/friends/respond', { requestId, accept: true });
    const missing = await api(cass, '/api/friends/respond', {
      requestId: 'ffffffff-0000-4000-8000-000000000000',
      accept: true,
    });
    const requester = await api(alice, '/api/friends/respond', { requestId, accept: true });

    assert.equal(foreign.status, 404);
    assert.deepEqual(shape(foreign), shape(missing), "another player's id is indistinguishable from an unknown id");
    assert.deepEqual(shape(foreign), shape(requester), 'the requester cannot inspect their own request either');
    assert.deepEqual(shape(foreign), {
      status: 404,
      code: 'no_request',
      message: 'Friend request not found.',
      details: undefined,
    });
  });

  await t.test('either side can remove a friend, and only they can', async () => {
    expectError(
      await api(cass, '/api/friends/remove', { charId: alice.charId }),
      404,
      'not_friends',
      'outsider removing',
    );

    const removed = await api(brin, '/api/friends/remove', { charId: alice.charId });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.friends.length, 0, 'the addressee removed the friendship');
    assert.equal((await api(alice, '/api/friends')).body.friends.length, 0);

    const again = await api(alice, '/api/friends/request', { name: brin.name });
    assert.equal(again.status, 200, 'a removed friend can be asked again');
    requestId = (await api(brin, '/api/friends')).body.incoming[0].requestId;
    const accepted = await api(brin, '/api/friends/respond', { requestId, accept: true });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.friends.length, 1);
  });

  await t.test('parties and friendships survive a server restart', async () => {
    const party = await api(cass, '/api/party/create', { maxSize: 4 });
    assert.equal(party.status, 200);
    const joined = await api(alice, '/api/party/join', { partyId: party.body.party.id });
    assert.equal(joined.status, 200);

    await stopServer();
    await startServer();

    const partyAfter = await api(alice, '/api/party');
    assert.equal(partyAfter.body.party.members.length, 2, 'party membership persisted');
    assert.equal(partyAfter.body.party.leaderCharId, cass.charId);
    assert.equal((await api(cass, '/api/friends')).body.friends.length, 0);

    const friendsAfter = await api(brin, '/api/friends');
    assert.equal(friendsAfter.body.friends.length, 1, 'friendship persisted');
    assert.equal(friendsAfter.body.friends[0].charId, alice.charId);

    const left = await api(alice, '/api/party/leave', {});
    assert.equal(left.status, 200);
    assert.equal(left.body.party.members.length, 1);
    assert.equal((await api(alice, '/api/party/create', {})).status, 200, 'leaving frees the character');
  });

  await t.test('roster and friend changes are pushed to open panels', async () => {
    const feeds = {
      alice: await follow(alice.cookie),
      brin: await follow(brin.cookie),
      cass: await follow(cass.cookie),
    };
    t.after(() => {
      for (const feed of Object.values(feeds)) feed.close();
    });
    const partyEvents = (feed: EventFeed, from: number) => feed.since(from).filter((event) => event.type === 'party');
    const friendEvents = (feed: EventFeed, from: number) =>
      feed.since(from).filter((event) => event.type === 'friends');
    const isParty = (reason: string) => (event: any) => event.type === 'party' && event.reason === reason;
    const isFriends = (reason: string) => (event: any) => event.type === 'friends' && event.reason === reason;

    // Start solo, so the disband is exercised as an event of its own.
    assert.equal((await api(alice, '/api/party/leave', {})).status, 200);
    const solo = { alice: feeds.alice.events.length, brin: feeds.brin.events.length, cass: feeds.cass.events.length };

    // A solo character watching the panel must hear that the public listing
    // changed, or joining would still need a manual Refresh.
    const listingForCass = waitForEvent(feeds.cass.socket, (event) => event.type === 'parties', 5000);

    const created = await during(feeds.alice, isParty('created'), () =>
      api(alice, '/api/party/create', { maxSize: 4 }),
    );
    assert.equal(created.result.status, 200);
    const partyId = created.result.body.party.id;
    assert.ok(created.event, 'the leader is told their party exists');
    assert.equal(created.event.party.members.length, 1);
    assert.equal(created.event.actorCharId, alice.charId, 'an event names the character whose action caused it');

    const listingEvent = await listingForCass;
    assert.ok(listingEvent, 'a character outside the party is told the open listing changed');
    assert.equal(listingEvent.party, undefined, 'the listing event hands out no roster');

    const listingAfterJoin = waitForEvent(feeds.cass.socket, (event) => event.type === 'parties', 5000);

    const joined = await during(feeds.alice, isParty('joined'), () => api(brin, '/api/party/join', { partyId }));
    assert.equal(joined.result.status, 200);
    assert.ok(joined.event, 'a new member reaches the leader without a refresh');
    assert.equal(joined.event.party.members.length, 2, 'the pushed roster already holds both members');
    assert.ok(
      joined.event.party.members.some((member: any) => member.charId === brin.charId),
      'the pushed roster names the new member',
    );
    assert.ok(await listingAfterJoin, 'a member arriving changes the open listing too');
    assert.equal(joined.event.actorCharId, brin.charId, 'the joiner is named as the actor');

    const promoted = await during(feeds.brin, isParty('promoted'), () =>
      api(alice, '/api/party/promote', { charId: brin.charId }),
    );
    assert.equal(promoted.result.status, 200);
    assert.ok(promoted.event, 'the new leader is told leadership moved');
    assert.equal(promoted.event.party.leaderCharId, brin.charId);
    assert.equal(
      promoted.event.actorCharId,
      alice.charId,
      'the old leader is named, so the new leader can tell it was not them',
    );

    const ready = await during(feeds.brin, isParty('ready'), () => api(alice, '/api/party/ready', { ready: true }));
    assert.equal(ready.result.status, 200);
    assert.ok(ready.event, 'readiness reaches the other member');
    assert.equal(ready.event.party.members.find((member: any) => member.charId === alice.charId).ready, true);

    const leaderWaiting = waitForEvent(feeds.brin.socket, isParty('kicked'), 5000);
    const memberWaiting = waitForEvent(feeds.alice.socket, isParty('kicked'), 5000);
    assert.equal((await api(brin, '/api/party/kick', { charId: alice.charId })).status, 200);
    const leaderKickEvent = await leaderWaiting;
    const kickedEvent = await memberWaiting;
    assert.ok(leaderKickEvent, 'the leader keeps the trimmed roster');
    assert.equal(leaderKickEvent.party.members.length, 1);
    assert.ok(kickedEvent, 'a kicked member is told, so their panel can clear');
    assert.equal(kickedEvent.party, null, 'a removed member is not handed the roster back');
    assert.equal(leaderKickEvent.actorCharId, brin.charId, 'the leader sees their own kick attributed to them');
    assert.equal(kickedEvent.actorCharId, brin.charId, 'the removed member learns the act was not theirs');

    assert.deepEqual(partyEvents(feeds.cass, solo.cass), [], 'party events never reach a character outside the party');

    const removedForBrin = waitForEvent(feeds.brin.socket, isFriends('removed'), 5000);
    const removedForAlice = waitForEvent(feeds.alice.socket, isFriends('removed'), 5000);
    assert.equal((await api(alice, '/api/friends/remove', { charId: brin.charId })).status, 200);
    assert.ok(await removedForBrin, 'a removed friend is told');
    assert.ok(await removedForAlice, 'the remover is told as well');

    const ask = feeds.alice.events.length;
    const request = await during(feeds.cass, isFriends('request'), () =>
      api(alice, '/api/friends/request', { name: cass.name }),
    );
    assert.equal(request.result.status, 200);
    assert.ok(request.event, 'the addressee is told a request arrived');
    assert.equal(request.event.name, undefined, 'the event carries no name; the tab re-reads its own list');
    assert.deepEqual(friendEvents(feeds.alice, ask), [], 'the requester is told nothing about the outcome');

    const quiet = {
      alice: feeds.alice.events.length,
      brin: feeds.brin.events.length,
      cass: feeds.cass.events.length,
    };
    assert.deepEqual((await api(alice, '/api/friends/request', { name: 'Nobody At All' })).body, {
      ok: true,
      message: 'If that character exists, your friend request has been sent.',
    });
    await new Promise((done) => setTimeout(done, 300));
    for (const [who, feed] of [
      ['alice', feeds.alice],
      ['brin', feeds.brin],
      ['cass', feeds.cass],
    ] as const) {
      assert.deepEqual(friendEvents(feed, quiet[who]), [], `an unknown name pings nobody (${who})`);
    }

    const askedId = (await api(cass, '/api/friends')).body.incoming[0].requestId;
    const accepted = await during(feeds.alice, isFriends('accepted'), () =>
      api(cass, '/api/friends/respond', { requestId: askedId, accept: true }),
    );
    assert.equal(accepted.result.status, 200);
    assert.ok(accepted.event, 'an accepted request updates the requester as well');

    const declineMark = feeds.brin.events.length;
    const secondAsk = await during(feeds.cass, isFriends('request'), () =>
      api(brin, '/api/friends/request', { name: cass.name }),
    );
    assert.equal(secondAsk.result.status, 200);
    assert.ok(secondAsk.event, 'the second request arrives too');
    const declinedId = (await api(cass, '/api/friends')).body.incoming[0].requestId;
    const declined = await during(feeds.cass, isFriends('declined'), () =>
      api(cass, '/api/friends/respond', { requestId: declinedId, accept: false }),
    );
    assert.equal(declined.result.status, 200);
    assert.ok(declined.event, 'the addressee sees their inbox shrink');
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual(friendEvents(feeds.brin, declineMark), [], 'a decline is never announced to the requester');
  });

  await t.test('a friend request lapses after seven days, and only a lapse is shown to the sender', async () => {
    const sender = await registerCharacter('Lapsing');
    const answerer = await registerCharacter('Answers');
    const declinedSender = await registerCharacter('Declined');
    const decliner = await registerCharacter('Declines');

    // A manual decline stays private, exactly as before.
    assert.equal((await api(declinedSender, '/api/friends/request', { name: decliner.name })).status, 200);
    const declinedRequestId = (await api(decliner, '/api/friends')).body.incoming[0].requestId;
    assert.equal((await api(decliner, '/api/friends/respond', { requestId: declinedRequestId, accept: false })).status, 200);
    const declinedView = await api(declinedSender, '/api/friends');
    assert.equal(declinedView.body.outgoing.length, 0);
    assert.equal(declinedView.body.lapsed.length, 0, 'a manual decline is never shown as a lapse');

    assert.equal((await api(sender, '/api/friends/request', { name: answerer.name })).status, 200);
    const waiting = await api(answerer, '/api/friends');
    assert.equal(waiting.body.incoming.length, 1);
    const requestId = waiting.body.incoming[0].requestId;
    assert.equal((await api(sender, '/api/friends')).body.outgoing.length, 1);

    // Move the request past the seven-day window. The next read sweeps it.
    ageFriendRequest(requestId, 7 * 24 * 60 * 60 * 1000 + 60_000);

    const staleAnswer = await api(answerer, '/api/friends/respond', { requestId, accept: true });
    expectError(staleAnswer, 409, 'request_answered', 'answering a lapsed request');
    assert.match(staleAnswer.body.error.message, /lapsed/);

    const answererView = await api(answerer, '/api/friends');
    assert.equal(answererView.body.incoming.length, 0, 'the addressee no longer has a stale request');
    assert.equal(answererView.body.lapsed.length, 0, 'the addressee is not shown the sender\'s lapsed list');

    const senderView = await api(sender, '/api/friends');
    assert.equal(senderView.body.outgoing.length, 0);
    assert.equal(senderView.body.lapsed.length, 1);
    assert.equal(senderView.body.lapsed[0].name, answerer.name);
    assert.ok(senderView.body.lapsed[0].lapsedAt >= senderView.body.lapsed[0].createdAt);

    const noticeBoard = await api(answerer, '/api/notices');
    const requestNotice = noticeBoard.body.notices.find((notice: any) => notice.kind === 'friend_request');
    assert.ok(requestNotice, 'the old alert remains on the board as history');
    assert.equal(requestNotice.read, true, 'a lapsed request alert is no longer unread');

    // Asking again reuses the row as a fresh pending request and clears the lapse.
    assert.equal((await api(sender, '/api/friends/request', { name: answerer.name })).status, 200);
    const again = await api(sender, '/api/friends');
    assert.equal(again.body.lapsed.length, 0);
    assert.equal(again.body.outgoing.length, 1);
    assert.equal((await api(answerer, '/api/friends')).body.incoming.length, 1);
  });
});
