/**
 * End-to-end tests for milestone 20: guilds.
 *
 * Four real accounts talk to a real server over HTTP and sockets. The
 * assertions are about what a player can observe: founding costs gold and is
 * unique, an invitation reveals nothing it should not, ranks decide what a
 * request may do, the vault moves items only in the permitted direction, shared
 * missions pay the guild once, and upgrades change limits that the next request
 * actually feels.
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
const PORT = 8817;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-guild-'));
const DB_PATH = join(workDir, 'test.db');

const INVITE_ACK = 'If that adventurer is free to join a guild, the invitation is waiting.';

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

function setGold(charId: string, gold: number): void {
  const handle = db();
  handle.prepare('UPDATE characters SET gold = ? WHERE id = ?').run(gold, charId);
  handle.close();
}

function setGuildValues(guildId: string, values: { memberLimit?: number; treasury?: number }): void {
  const handle = db();
  if (values.memberLimit !== undefined) {
    handle.prepare('UPDATE guilds SET member_limit = ? WHERE id = ?').run(values.memberLimit, guildId);
  }
  if (values.treasury !== undefined) {
    handle.prepare('UPDATE guilds SET treasury = ? WHERE id = ?').run(values.treasury, guildId);
  }
  handle.close();
}

let itemSeq = 1;

/** Put a real item instance in a bag without walking the loot table. */
function giveItem(charId: string, name = 'Choir Blade'): string {
  const handle = db();
  const id = randomUUID();
  const item = {
    id,
    templateId: `test-guild-${itemSeq++}`,
    name,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'common',
    tier: 1,
    power: 4,
    defense: 0,
    upgrade: 0,
    affixes: [],
    minLevel: 1,
    icon: 'blade',
    desc: 'A plain blade used by the guild tests.',
  };
  handle
    .prepare(
      'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, 1, 0, ?)',
    )
    .run(id, charId, JSON.stringify(item), item.templateId, Date.now());
  handle.close();
  return id;
}

function ageGuildInvite(inviteId: string): void {
  const handle = db();
  handle
    .prepare('UPDATE guild_invites SET created_at = ?, expires_at = ? WHERE id = ?')
    .run(Date.now() - 10_000, Date.now() - 1000, inviteId);
  handle.close();
}

function moveTo(charId: string, worldId: string, locationId: string): void {
  const handle = db();
  handle.prepare('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?').run(worldId, locationId, charId);
  handle.close();
}

test('guilds are server-authoritative', async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const alice = await registerCharacter('Alice');
  const brin = await registerCharacter('Brin');
  const cass = await registerCharacter('Cass');
  const dain = await registerCharacter('Dain');
  for (const client of [alice, brin, cass, dain]) setGold(client.charId, 5000);

  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: cass.cookie } });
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
  t.after(() => socket.close());

  let ironChoirId = '';

  await t.test('founding a guild costs gold, validates its name and is unique', async () => {
    setGold(alice.charId, 400);
    expectError(
      await api(alice, '/api/guild/create', { name: 'Iron Choir', tag: 'IRON' }),
      400,
      'insufficient_gold',
      'founding costs 500 gold',
    );
    setGold(alice.charId, 5000);

    assert.equal(
      (await api(alice, '/api/guild/create', { name: 'No', tag: 'IRON' })).status,
      400,
      'a guild name shorter than three characters is refused',
    );
    assert.equal(
      (await api(alice, '/api/guild/create', { name: 'Iron Choir', tag: 'TOOLONG' })).status,
      400,
      'a tag longer than five characters is refused',
    );

    const founded = await api(alice, '/api/guild/create', { name: 'Iron Choir', tag: 'IRON', motto: 'Sing low.' });
    assert.equal(founded.status, 200, JSON.stringify(founded.body));
    ironChoirId = founded.body.guild.id;
    assert.equal(founded.body.guild.rank, 'leader');
    assert.equal(founded.body.guild.treasury, 0);
    assert.equal(founded.body.guild.level, 1);
    assert.equal(founded.body.guild.memberCount, 1);
    assert.equal(founded.body.guild.memberLimit, 20);
    assert.equal(founded.body.guild.bankSlotLimit, 8);
    assert.equal(founded.body.guild.missions.length, 2, 'a new guild has two missions to work on');
    assert.equal(
      founded.body.guild.missions.every((mission: any) => mission.status === 'active'),
      true,
    );
    // 5000 - 500 for the charter, plus the 100 the Guilded record pays once.
    assert.equal((await api(alice, '/api/state')).body.character.gold, 4600, 'the founding price was charged');

    expectError(
      await api(brin, '/api/guild/create', { name: 'iron choir', tag: 'ASH' }),
      409,
      'guild_name_taken',
      'names are unique case-insensitively',
    );
    expectError(
      await api(brin, '/api/guild/create', { name: 'Ashen Ledger', tag: 'iron' }),
      409,
      'guild_tag_taken',
      'tags are unique case-insensitively',
    );
    const other = await api(brin, '/api/guild/create', { name: 'Ashen Ledger', tag: 'ASH' });
    assert.equal(other.status, 200);
    expectError(
      await api(alice, '/api/guild/create', { name: 'Third Banner', tag: 'TBR' }),
      409,
      'already_in_guild',
      'one guild per character',
    );
  });

  await t.test('invitations are private, lapse and join at the bottom rank', async () => {
    const unknown = await api(alice, '/api/guild/invite', { name: 'Nobody Here' });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, { message: INVITE_ACK }, 'an unknown name is answered like any delivery');

    const invited = await (async () => {
      const waiting = waitForEvent(socket, (event) => event.type === 'guild' && event.reason === 'invited', 4000);
      const result = await api(alice, '/api/guild/invite', { name: cass.name });
      return { result, event: await waiting };
    })();
    assert.deepEqual(invited.result.body, { message: INVITE_ACK }, 'a delivery reads the same as an unknown name');
    assert.ok(invited.event, 'the invitation reaches the invitee live');

    const inbox = (await api(cass, '/api/guild')).body;
    assert.equal(inbox.guild, null);
    assert.equal(inbox.invites.length, 1);
    assert.equal(inbox.invites[0].guildName, 'Iron Choir');
    assert.equal(inbox.invites[0].inviterName, alice.name);

    const joined = await api(cass, '/api/guild/invites/respond', { inviteId: inbox.invites[0].id, accept: true });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.equal(joined.body.guild.rank, 'recruit', 'a new member starts as a recruit');
    assert.equal(joined.body.guild.memberCount, 2);
    assert.equal(joined.body.guild.invites.length, 0, 'the invitation is consumed');
    assert.equal(
      (await api(alice, '/api/guild')).body.guild.invites.length,
      0,
      "an accepted invitation leaves the leader's pending list",
    );

    expectError(
      await api(cass, '/api/guild/invite', { name: dain.name }),
      403,
      'not_allowed',
      'a recruit cannot invite',
    );

    const declined = await api(alice, '/api/guild/invite', { name: dain.name });
    assert.equal(declined.status, 200);
    const dainInbox = (await api(dain, '/api/guild')).body;
    assert.equal(dainInbox.invites.length, 1);
    const refused = await api(dain, '/api/guild/invites/respond', {
      inviteId: dainInbox.invites[0].id,
      accept: false,
    });
    assert.equal(refused.status, 200);
    assert.equal((await api(dain, '/api/guild')).body.invites.length, 0, 'a declined invitation is gone');

    await api(alice, '/api/guild/invite', { name: dain.name });
    const stale = (await api(dain, '/api/guild')).body.invites[0];
    ageGuildInvite(stale.id);
    assert.equal((await api(dain, '/api/guild')).body.invites.length, 0, 'an old invitation lapses on read');
    assert.equal(
      (await api(alice, '/api/guild')).body.guild.invites.length,
      0,
      'a lapsed invitation is swept from the guild view too',
    );

    setGuildValues(ironChoirId, { memberLimit: 2 });
    expectError(
      await api(alice, '/api/guild/invite', { name: dain.name }),
      409,
      'guild_full',
      'a full guild cannot invite anyone else',
    );
    setGuildValues(ironChoirId, { memberLimit: 20 });
  });

  await t.test('ranks decide what a request may do', async () => {
    setGuildValues(ironChoirId, { memberLimit: 20 });
    await api(alice, '/api/guild/invite', { name: dain.name });
    const inviteId = (await api(dain, '/api/guild')).body.invites[0].id;
    assert.equal((await api(dain, '/api/guild/invites/respond', { inviteId, accept: true })).status, 200);

    expectError(
      await api(cass, '/api/guild/upgrade', { upgrade: 'vault' }),
      403,
      'not_allowed',
      'a recruit cannot spend the treasury',
    );
    expectError(
      await api(cass, '/api/guild/rank', { charId: dain.charId, rank: 'member' }),
      403,
      'not_allowed',
      'a recruit cannot change ranks',
    );

    const promoted = await api(alice, '/api/guild/rank', { charId: cass.charId, rank: 'member' });
    assert.equal(promoted.status, 200);
    assert.equal(promoted.body.guild.members.find((member: any) => member.charId === cass.charId).rank, 'member');

    assert.equal(
      (await api(alice, '/api/guild/rank', { charId: cass.charId, rank: 'officer' })).status,
      200,
      'the leader can make an officer',
    );
    assert.equal(
      (await api(cass, '/api/guild/settings', { motto: 'Sing lower.' })).status,
      200,
      'an officer may edit the motto',
    );
    assert.equal(
      (await api(cass, '/api/guild/rank', { charId: dain.charId, rank: 'member' })).status,
      200,
      'an officer may promote a recruit to member',
    );
    expectError(
      await api(cass, '/api/guild/rank', { charId: dain.charId, rank: 'officer' }),
      403,
      'not_allowed',
      'only the leader makes officers',
    );
    expectError(
      await api(dain, '/api/guild/kick', { charId: cass.charId }),
      403,
      'not_allowed',
      'a member cannot remove an officer',
    );
    expectError(
      await api(dain, '/api/guild/invite', { name: brin.name }),
      403,
      'not_allowed',
      'a member cannot invite',
    );

    const kicked = await api(cass, '/api/guild/kick', { charId: dain.charId });
    assert.equal(kicked.status, 200, 'an officer can remove a member below them');
    assert.equal(kicked.body.guild.memberCount, 2);
    assert.equal((await api(dain, '/api/guild')).body.guild, null, 'the removed member has no guild');
    assert.equal((await api(brin, '/api/guild')).body.guild.name, 'Ashen Ledger', 'an outsider keeps their own guild');
  });

  await t.test('the vault moves items only in the permitted direction', async () => {
    // Dain rejoins as a recruit to prove the deposit-only rank.
    await api(alice, '/api/guild/invite', { name: dain.name });
    const inviteId = (await api(dain, '/api/guild')).body.invites[0].id;
    assert.equal((await api(dain, '/api/guild/invites/respond', { inviteId, accept: true })).status, 200);

    const stash = giveItem(dain.charId, 'Recruit Blade');
    const deposited = await api(dain, '/api/guild/bank/item', { inventoryId: stash });
    assert.equal(deposited.status, 200, JSON.stringify(deposited.body));
    assert.equal(deposited.body.guild.bankSlotsUsed, 1);
    assert.equal(deposited.body.guild.bank[0].name, 'Recruit Blade');
    assert.equal(
      (await api(dain, '/api/state')).body.inventory.items.some((item: any) => item.name === 'Recruit Blade'),
      false,
      'the item left the bag',
    );
    expectError(
      await api(dain, '/api/guild/bank/withdraw', { bankId: deposited.body.guild.bank[0].id }),
      403,
      'not_allowed',
      'a recruit can deposit but not withdraw',
    );

    const memberBlade = giveItem(cass.charId, 'Officer Blade');
    const cassDeposit = await api(cass, '/api/guild/bank/item', { inventoryId: memberBlade });
    assert.equal(cassDeposit.status, 200);
    const withdrawn = await api(cass, '/api/guild/bank/withdraw', {
      bankId: cassDeposit.body.guild.bank.find((item: any) => item.name === 'Officer Blade').id,
    });
    assert.equal(withdrawn.status, 200, 'a member takes their item back');
    assert.equal(
      (await api(cass, '/api/state')).body.inventory.items.some((item: any) => item.name === 'Officer Blade'),
      true,
    );

    const banked = await api(dain, '/api/guild/bank/gold', { amount: 100 });
    assert.equal(banked.status, 200);
    assert.equal(banked.body.guild.treasury, 100);
    assert.equal(banked.body.guild.members.find((member: any) => member.charId === dain.charId).contributedGold, 100);
    assert.ok(banked.body.guild.log.some((entry: any) => entry.action === 'gold_deposit'));
    expectError(
      await api(dain, '/api/guild/bank/gold', { amount: 999_999 }),
      400,
      'insufficient_gold',
      'gold comes from the character, not from the request',
    );

    // One slot is taken; fill the rest of the eight, then prove the ninth is refused.
    for (let i = 0; i < 7; i++) {
      const id = giveItem(cass.charId, `Vault Filler ${i}`);
      const res = await api(cass, '/api/guild/bank/item', { inventoryId: id });
      assert.equal(res.status, 200, `filler ${i}: ${JSON.stringify(res.body)}`);
    }
    const ninth = giveItem(cass.charId, 'One Too Many');
    expectError(
      await api(cass, '/api/guild/bank/item', { inventoryId: ninth }),
      409,
      'vault_full',
      'the vault is finite',
    );
    assert.equal((await api(cass, '/api/guild')).body.guild.bankSlotsUsed, 8);
  });

  await t.test('shared missions advance from deposits and a kill and pay the guild once', async () => {
    const handle = db();
    handle.prepare('DELETE FROM guild_missions WHERE guild_id = ?').run(ironChoirId);
    handle
      .prepare(
        "INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at) VALUES (?, ?, 'war-chest', 0, 500, 'active', ?)",
      )
      .run(randomUUID(), ironChoirId, Date.now());
    handle
      .prepare(
        "INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at) VALUES (?, ?, 'stockpile', 0, 2, 'active', ?)",
      )
      .run(randomUUID(), ironChoirId, Date.now());
    handle.prepare('DELETE FROM guild_bank WHERE guild_id = ?').run(ironChoirId);
    handle.prepare('UPDATE guilds SET treasury = 0, xp = 0 WHERE id = ?').run(ironChoirId);
    handle.close();

    const banked = await api(alice, '/api/guild/bank/gold', { amount: 500 });
    assert.equal(banked.status, 200);
    const warChest = banked.body.guild.missions.find((mission: any) => mission.key === 'war-chest');
    assert.equal(warChest.status, 'complete', 'banking 500 gold finishes the War Chest');
    assert.equal(warChest.progress, 500);
    assert.equal(banked.body.guild.xp, 180, 'the mission paid guild experience');
    assert.ok(
      banked.body.guild.missions.some((mission: any) => mission.key === 'first-blood' && mission.status === 'active'),
      'completing a mission starts the next one',
    );

    const again = await api(alice, '/api/guild/bank/gold', { amount: 500 });
    assert.equal(again.body.guild.xp, 180, 'a finished mission never pays twice');

    for (const name of ['Stock One', 'Stock Two']) {
      const id = giveItem(cass.charId, name);
      const res = await api(cass, '/api/guild/bank/item', { inventoryId: id });
      assert.equal(res.status, 200);
    }
    const stockpile = (await api(alice, '/api/guild')).body.guild.missions.find(
      (mission: any) => mission.key === 'stockpile',
    );
    assert.equal(stockpile.status, 'complete');
    assert.equal((await api(alice, '/api/guild')).body.guild.xp, 340, 'both missions paid');

    // One kill must move the kill mission; a level-20 character makes the fight
    // short and independent of the starting stats.
    const dbh = db();
    dbh
      .prepare('UPDATE guild_missions SET target = 1, progress = 0 WHERE guild_id = ? AND mission_key = ?')
      .run(ironChoirId, 'first-blood');
    dbh.prepare('UPDATE characters SET level = 20, hp = 3000 WHERE id = ?').run(alice.charId);
    dbh.close();
    moveTo(alice.charId, 'crossroads', 'duel-ring');
    const started = await api(alice, '/api/combat/start', { enemyId: 'training-construct' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    let cleared = false;
    for (let round = 0; round < 40; round++) {
      const res = await api(alice, '/api/combat/action', { action: 'attack' });
      if (res.status === 409) break;
      if (res.status === 200 && res.body.outcome === 'victory') {
        cleared = true;
        break;
      }
    }
    assert.equal(cleared, true, 'the training construct was defeated');
    const afterKill = (await api(alice, '/api/guild')).body.guild;
    const firstBlood = afterKill.missions.find((mission: any) => mission.key === 'first-blood');
    assert.equal(firstBlood.status, 'complete', 'the kill counted for the guild');
    assert.equal(afterKill.xp, 560, 'the kill mission paid its experience');
  });

  await t.test('upgrades spend the treasury and raise limits the next request feels', async () => {
    setGuildValues(ironChoirId, { treasury: 900 });
    expectError(
      await api(cass, '/api/guild/upgrade', { upgrade: 'vault' }),
      403,
      'not_allowed',
      'an officer cannot buy upgrades',
    );
    const vault = await api(alice, '/api/guild/upgrade', { upgrade: 'vault' });
    assert.equal(vault.status, 200, JSON.stringify(vault.body));
    assert.equal(vault.body.guild.treasury, 200);
    assert.equal(vault.body.guild.bankSlotLimit, 12, 'the Deep Vault really adds slots');
    expectError(
      await api(alice, '/api/guild/upgrade', { upgrade: 'vault' }),
      400,
      'insufficient_treasury',
      'the next level costs more than the treasury holds',
    );

    const handle = db();
    handle.prepare("UPDATE guild_upgrades SET level = 3 WHERE guild_id = ? AND upgrade_key = 'vault'").run(ironChoirId);
    handle.close();
    expectError(
      await api(alice, '/api/guild/upgrade', { upgrade: 'vault' }),
      409,
      'max_level',
      'an upgrade stops at its highest level',
    );

    setGuildValues(ironChoirId, { treasury: 1000 });
    const hall = await api(alice, '/api/guild/upgrade', { upgrade: 'hall' });
    assert.equal(hall.status, 200);
    assert.equal(hall.body.guild.memberLimit, 24, 'the Great Hall raises the roster limit');
    expectError(
      await api(alice, '/api/guild/upgrade', { upgrade: 'castles' }),
      404,
      'no_upgrade',
      'an invented upgrade does not exist',
    );
  });

  await t.test('leaving, handing over and disbanding are permission-checked', async () => {
    expectError(
      await api(alice, '/api/guild/leave', {}),
      409,
      'leader_must_disband',
      'a leader cannot leave a guild standing without a leader',
    );
    const transfer = await api(alice, '/api/guild/transfer', { charId: cass.charId });
    assert.equal(transfer.status, 200, JSON.stringify(transfer.body));
    assert.equal(transfer.body.guild.leaderCharId, cass.charId);
    expectError(
      await api(alice, '/api/guild/disband', {}),
      403,
      'not_allowed',
      'the old leader cannot disband after handing over',
    );

    assert.equal((await api(dain, '/api/guild/leave', {})).status, 200, 'a member leaves');
    assert.equal((await api(dain, '/api/guild')).body.guild, null);
    assert.equal((await api(cass, '/api/guild')).body.guild.memberCount, 2);

    const disbanded = await api(cass, '/api/guild/disband', {});
    assert.equal(disbanded.status, 200);
    assert.equal(disbanded.body.guild, null);
    assert.equal((await api(cass, '/api/guild')).body.guild, null);
    assert.equal((await api(alice, '/api/guild')).body.guild, null, 'the roster is cleared with the guild');

    const handle = db();
    assert.equal(
      (handle.prepare('SELECT COUNT(*) AS n FROM guilds WHERE id = ?').get(ironChoirId) as { n: number }).n,
      0,
      'the guild row is gone',
    );
    for (const table of ['guild_members', 'guild_invites', 'guild_bank', 'guild_missions', 'guild_upgrades']) {
      assert.equal(
        (handle.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE guild_id = ?`).get(ironChoirId) as { n: number }).n,
        0,
        `${table} cascaded`,
      );
    }
    handle.close();
  });
});
