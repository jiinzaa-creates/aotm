/**
 * End-to-end API test. Boots a real server on a throwaway database, plays a
 * short slice of the game, restarts the process and proves state survived.
 * Nothing here mocks the server: every assertion is a real HTTP round trip.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, type RawData } from 'ws';
import { sellValue } from '../server/game/formulas.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8811;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-api-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let cookie = '';
let log = '';

function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      MULTIVERSE_DB: DB_PATH,
      NODE_ENV: 'test',
      METRICS_TOKEN: 'test-metrics-token-1234',
    },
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

async function api(path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const entry of setCookie) {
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

async function openSocket(session: string): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: session } });
  await new Promise<void>((resolveOpen, rejectOpen) => {
    ws.once('open', () => resolveOpen());
    ws.once('error', (err) => rejectOpen(err));
    setTimeout(() => rejectOpen(new Error('socket did not open in time')), 5000).unref();
  });
  return ws;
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

async function registerAndCreate(name: string): Promise<string> {
  const register = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: name.replace(/\s+/g, '_').toLowerCase(),
      password: 'multiverse-123',
      ageConfirmed: true,
    }),
  });
  assert.equal(register.status, 200, 'second account registers');
  const session = (register.headers.getSetCookie?.() ?? [])
    .find((entry) => entry.startsWith('mv_session='))!
    .split(';')[0]!;
  const created = await fetch(`${BASE}/api/characters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: session },
    body: JSON.stringify({
      name,
      species: 'vaelin',
      origin: 'verdant-frontier',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 5, vit: 5 },
    }),
  });
  assert.equal(created.status, 200, 'second character is created');
  return session;
}

test('the API is authoritative, persistent and rejects forged input', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  await t.test('health reports a working database', async () => {
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.db, 'ok');
  });

  await t.test('version, status and the scrape are available without a session', async () => {
    const version = await api('/api/version');
    assert.equal(version.status, 200);
    assert.equal(typeof version.body.version, 'string');
    assert.ok(['dev', 'manifest'].includes(version.body.source));
    assert.equal(version.body.contentVersion, (await api('/api/health')).body.contentVersion);

    const status = await api('/api/status');
    assert.equal(status.status, 200);
    assert.ok(['ok', 'degraded', 'down'].includes(status.body.status));
    assert.deepEqual(
      status.body.checks.map((check: any) => check.name),
      ['database', 'migrations', 'content', 'backup'],
    );
    assert.equal(status.body.checks[0].ok, true);
    assert.equal(typeof status.body.online, 'number');

    const scrape = await fetch(`${BASE}/metrics`);
    assert.equal(scrape.status, 401, 'a configured scrape requires the bearer token');
    const allowed = await fetch(`${BASE}/metrics`, {
      headers: { Authorization: 'Bearer test-metrics-token-1234' },
    });
    assert.equal(allowed.status, 200);
    assert.match(String(allowed.headers.get('content-type')), /text\/plain/);
    assert.match(await allowed.text(), /^aotm_up 1$/m);
  });

  await t.test('the status page is served as HTML without script', async () => {
    const page = await fetch(`${BASE}/status`);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(String(page.headers.get('content-type')), /text\/html/);
    assert.match(html, /Service status/);
    assert.equal(html.includes('<script'), false, 'the status page has no script');
  });

  await t.test('metrics profile queries and the bootstrap read revalidates', async () => {
    const probe = await fetch(`${BASE}/api/health`);
    assert.equal(probe.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
    assert.equal(probe.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(probe.headers.get('permissions-policy')), /camera=\(\)/);
    assert.equal(probe.headers.get('strict-transport-security'), null, 'HSTS is production only');

    const metrics = await api('/api/metrics');
    assert.equal(metrics.status, 200);
    assert.ok(metrics.body.queries.total > 0, 'queries were counted');
    assert.ok(metrics.body.queries.top.length > 0, 'the top statements are reported');
    assert.equal(typeof metrics.body.queries.thresholdMs, 'number');
    assert.equal(typeof metrics.body.queries.slowQueries, 'number');

    const bootstrap = await fetch(`${BASE}/api/bootstrap`);
    const etag = bootstrap.headers.get('etag');
    assert.ok(etag, 'a public content read carries a validator');
    assert.match(String(bootstrap.headers.get('cache-control')), /public/);
    assert.equal((await bootstrap.json()).contentVersion, (await api('/api/health')).body.contentVersion);

    const unchanged = await fetch(`${BASE}/api/bootstrap`, { headers: { 'If-None-Match': etag! } });
    assert.equal(unchanged.status, 304);
    assert.equal(await unchanged.text(), '');
  });

  await t.test('game state is refused without a session', async () => {
    const anonymous = await fetch(`${BASE}/api/state`);
    assert.equal(anonymous.status, 401);
  });

  let username = '';

  await t.test('a session cookie is HttpOnly and survives a re-read', async () => {
    username = `tester_${Math.random().toString(36).slice(2, 8)}`;
    const register = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'multiverse-123', ageConfirmed: true }),
    });
    assert.equal(register.status, 200);
    const cookieHeaders = register.headers.getSetCookie?.() ?? [];
    const session = cookieHeaders.find((entry) => entry.startsWith('mv_session='));
    assert.ok(session, 'a session cookie must be issued');
    assert.match(session!, /HttpOnly/i);
    cookie = session!.split(';')[0]!;

    const me = await api('/api/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, username);
    assert.equal(me.body.state, null, 'a fresh account has no active character');
  });

  let characterName = '';

  await t.test('character creation is server-rolled and starts at the hub', async () => {
    characterName = 'Tester Vale';
    const created = await api('/api/characters', {
      name: characterName,
      species: 'vaelin',
      origin: 'verdant-frontier',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 4, vit: 6 },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const state = created.body.state;
    assert.equal(state.character.name, characterName);
    assert.equal(state.character.level, 1);
    assert.equal(state.location.id, 'hedgegate');
    assert.ok(state.character.gold > 0);
    assert.ok(state.inventory.items.length > 0, 'starting kit exists');
    assert.ok(state.abilities.known.length > 0, 'starting art exists');
    assert.ok(state.character.bloodline?.name, 'fate was rolled by the server');
  });

  await t.test('the state payload stays under budget and is gzipped on the wire', async () => {
    const plain = await fetch(`${BASE}/api/state`, {
      headers: { Cookie: cookie, 'Accept-Encoding': 'identity' },
    });
    assert.equal(plain.status, 200);
    assert.equal(plain.headers.get('content-encoding'), null);
    const raw = await plain.text();
    // Batch 33 puts the active rotation rows in the live strip, so the ordinary
    // state carries two more small events. The budget moves from 24k to 25k.
    // Batch 55 adds the First Steps card (eight labelled steps with one-line
    // hints) and the ids of untouched-system hints, measured at 26,003 bytes,
    // so the ceiling moves to 27k rather than dropping fields the card renders
    // while random names and market rows move the exact size.
    // Faction-war history now loads through its own route instead of the state
    // payload, and Batch 99 deduplicated buyback/presence aliases. Measured
    // size was 25,868 bytes under the 27k ceiling. Fishing adds the fourth
    // profession view to the sheet (measured at 27,332 bytes), so the ceiling
    // moves to 28k rather than dropping a trade the Character sheet renders.
    assert.ok(Buffer.byteLength(raw) < 28_000, `state payload is ${Buffer.byteLength(raw)} bytes`);
    assert.equal(JSON.parse(raw).character.name, characterName);
    assert.match(String(plain.headers.get('vary')), /Accept-Encoding/i);

    const packed = await fetch(`${BASE}/api/state`, {
      headers: { Cookie: cookie, 'Accept-Encoding': 'gzip' },
    });
    assert.equal(packed.status, 200);
    assert.equal(packed.headers.get('content-encoding'), 'gzip');
    assert.equal(JSON.parse(await packed.text()).character.name, characterName);
  });

  await t.test('the client cannot invent currency or items', async () => {
    const forgedSale = await api('/api/inventory/sell', { itemId: 'invented-item', qty: 99 });
    assert.ok(forgedSale.status >= 400 && forgedSale.status < 500, String(forgedSale.status));

    const forgedBuy = await api('/api/merchant/buy', { npcId: 'trader-orsa', templateId: 'void-shard', qty: 1 });
    assert.ok(forgedBuy.status >= 400 && forgedBuy.status < 500, 'stock is not client-defined');

    const state = await api('/api/state');
    assert.ok(state.body.character.gold < 10_000, 'no free gold appeared');
  });

  await t.test('the season pass reports progress and refuses a locked claim', async () => {
    const view = await api('/api/pass');
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.match(view.body.season.id, /^s\d+$/);
    assert.equal(typeof view.body.points, 'number');
    assert.equal(view.body.tiers.length, 6, 'the whole track is reported');
    assert.equal(view.body.tiers[0].reached, false);
    assert.equal(view.body.tiers[0].claimed, false);

    const locked = await api('/api/pass/claim', { tier: 1 });
    assert.equal(locked.status, 400, 'a locked tier cannot be claimed');
    assert.equal(locked.body.error.code, 'tier_locked');

    const forged = await api('/api/pass/claim', { tier: 0 });
    assert.equal(forged.status, 400, 'the tier number is validated');
  });

  await t.test('a character starts with no house and a visit to nobody is refused', async () => {
    const house = await api('/api/house');
    assert.equal(house.status, 200, JSON.stringify(house.body));
    assert.equal(house.body.owned, false);
    assert.equal(house.body.types.length, 3);
    assert.equal(house.body.placed.length, 0);

    const visit = await api('/api/house/visit/nobody_at_all');
    assert.equal(visit.status, 404, 'an unknown name answers 404');

    const rename = await api('/api/house/name', { name: 'The Nook' });
    assert.equal(rename.status, 400, 'a character without a house cannot name one');
    assert.equal(rename.body.error.code, 'no_house');
    const longName = await api('/api/house/name', { name: 'x'.repeat(41) });
    assert.equal(longName.status, 400, 'the name length is validated');
    const sign = await api('/api/house/visit/nobody_at_all/guestbook', { note: 'Hello.' });
    assert.equal(sign.status, 404, 'a note needs a real owner');
    assert.equal(sign.body.error.code, 'no_character');
    const blank = await api('/api/house/visit/nobody_at_all/guestbook', { note: '' });
    assert.equal(blank.status, 400, 'the note cannot be empty');
  });

  await t.test('a cross-server boss is one pool with a door in another world', async () => {
    const board = await api('/api/crossboss');
    assert.equal(board.status, 200, JSON.stringify(board.body));
    assert.equal(board.body.bosses.length, 3);
    const ember = board.body.bosses.find((boss: { id: string }) => boss.id === 'xb-ember-crown');
    assert.ok(ember, 'the low-tier cross boss is on the board');
    assert.equal(ember.status, 'alive');
    assert.equal(ember.hp, ember.maxHp);
    assert.equal(ember.worlds.length, 0, 'nothing has struck it yet');
    assert.equal(ember.rendezvous.length, 3);
    assert.equal(ember.rendezvous.filter((door: { here: boolean }) => door.here).length, 0);

    const refused = await api('/api/combat/worldboss', {});
    assert.equal(refused.status, 400, 'there is no door at the hub');
    assert.equal(refused.body.error.code, 'no_world_boss');

    const travel = await api('/api/travel', { locationId: 'old-watchtower' });
    assert.equal(travel.status, 200, JSON.stringify(travel.body));
    const join = await api('/api/combat/worldboss', {});
    assert.equal(join.status, 200, JSON.stringify(join.body));
    assert.equal(join.body.state.encounter.kind, 'worldboss');
    assert.equal(join.body.boss.id, 'xb-ember-crown');
    assert.equal(join.body.boss.kind, 'cross');

    // Leave the fight for the next subtest and return to the hub, so the rest
    // of the API walk starts from the place it expects. Travel refuses during a
    // fight, so close the world-boss encounter directly as a defeat would.
    const clear = new DatabaseSync(DB_PATH);
    const selfRow = clear.prepare('SELECT id FROM characters WHERE name = ?').get(characterName) as { id: string };
    clear.prepare('DELETE FROM encounters WHERE char_id = ?').run(selfRow.id);
    clear.close();
    const left = await api('/api/travel', { locationId: 'hedgegate' });
    assert.equal(left.status, 200, JSON.stringify(left.body));
  });

  await t.test('the world calendar reports every window, and the new world waits', async () => {
    // Keep this check about the calendar UI, not the wall clock: place the two
    // newest windows ahead of now, then read the calendar the server serves.
    const seeded = await api('/api/cadence');
    assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
    const handle = new DatabaseSync(DB_PATH);
    handle.exec('PRAGMA busy_timeout = 5000');
    const glassOpensAt = Date.now() + 24 * 60 * 60 * 1000;
    handle.prepare("UPDATE world_windows SET opens_at = ? WHERE world_id = 'glass-coast'").run(glassOpensAt);
    handle
      .prepare("UPDATE world_windows SET opens_at = ? WHERE world_id = 'bell-orchard'")
      .run(glassOpensAt + 42 * 24 * 60 * 60 * 1000);
    handle.close();
    const cadence = await api('/api/cadence');
    assert.equal(cadence.status, 200, JSON.stringify(cadence.body));
    assert.equal(cadence.body.days, 42);
    assert.equal(cadence.body.total, cadence.body.windows.length);
    assert.ok(cadence.body.windows.length >= 13, 'every world has a window');
    const glass = cadence.body.windows.find((entry: { worldId: string }) => entry.worldId === 'glass-coast');
    const bells = cadence.body.windows.find((entry: { worldId: string }) => entry.worldId === 'bell-orchard');
    assert.ok(glass, 'the new world has a window');
    assert.ok(bells, 'the next release has a window');
    assert.equal(glass.onSchedule, true, 'the new world is on its schedule');
    assert.equal(bells.onSchedule, true, 'the next release is on its schedule');
    for (const entry of cadence.body.windows) {
      if (entry.worldId === 'glass-coast' || entry.worldId === 'bell-orchard') continue;
      assert.equal(entry.open, true, `${entry.worldId} opened on ${entry.opensOn}`);
      assert.equal(entry.onSchedule, true, `${entry.worldId} is on its schedule`);
    }
    assert.equal(bells.opensAt - glass.opensAt, 42 * 24 * 60 * 60 * 1000, 'six weeks between releases');
    assert.equal(glass.open, false, 'the new world opens on its window');
    assert.equal(bells.open, false, 'the next release waits for its window');
    assert.equal(cadence.body.nextRelease.worldId, 'glass-coast', 'the calendar names the next release');
    assert.ok(cadence.body.cadence.nextWindowAt > Date.now(), 'the next window is ahead');

    // The door stands in the plaza, so the refusal is the window and not the route.
    const plaza = await api('/api/travel', { locationId: 'nexus-plaza' });
    assert.equal(plaza.status, 200, JSON.stringify(plaza.body));
    const refused = await api('/api/travel', { locationId: 'mirror-harbour' });
    assert.equal(refused.status, 403, 'a world before its window refuses entry');
    assert.equal(refused.body.error.code, 'world_closed');
    const back = await api('/api/travel', { locationId: 'hedgegate' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
  });

  await t.test('combat resolves server-side and ignores forged damage fields', async () => {
    const travel = await api('/api/travel', { locationId: 'whispering-hedge' });
    assert.equal(travel.status, 200, JSON.stringify(travel.body));

    const start = await api('/api/combat/start', { enemyId: 'hedge-stalker' });
    assert.equal(start.status, 200);
    const enemyHp = start.body.state.encounter.enemy.hp;
    assert.ok(enemyHp > 0);

    let attack = await api('/api/combat/action', { action: 'attack', damage: 999_999, hp: 1 });
    assert.equal(attack.status, 200, JSON.stringify(attack.body));
    let resolved = attack.body.outcome;
    let hpAfter = attack.body.state.encounter ? attack.body.state.encounter.enemy.hp : 0;
    // A normal attack can miss; the assertion is about the server's roll, not
    // about every swing landing. Retry until one lands or the fight ends.
    for (let round = 0; round < 8 && hpAfter === enemyHp && resolved === 'ongoing'; round++) {
      attack = await api('/api/combat/action', { action: 'attack' });
      assert.equal(attack.status, 200, JSON.stringify(attack.body));
      resolved = attack.body.outcome;
      hpAfter = attack.body.state.encounter ? attack.body.state.encounter.enemy.hp : 0;
    }
    assert.ok(hpAfter > 0, 'a single forged blow must not delete the enemy');
    assert.ok(hpAfter < enemyHp || resolved !== 'ongoing', 'the server applied its own damage roll');

    for (let round = 0; round < 40 && resolved === 'ongoing'; round++) {
      const next = await api('/api/combat/action', { action: 'attack' });
      assert.equal(next.status, 200, JSON.stringify(next.body));
      resolved = next.body.outcome;
    }
    assert.ok(['victory', 'defeat', 'fled'].includes(resolved), `combat should resolve, saw ${resolved}`);
    if (resolved === 'victory') {
      assert.ok(attack.body.state.character !== undefined);
    }
  });

  await t.test('merchants charge exactly their listed price', async () => {
    await api('/api/travel', { locationId: 'hedgegate' });
    const shop = await api('/api/merchant/trader-orsa');
    assert.equal(shop.status, 200);
    const entry = shop.body.items.find((row: { templateId: string }) => row.templateId === 'minor-potion');
    assert.ok(entry, 'the trader stocks potions');

    const before = (await api('/api/state')).body.character.gold;
    const buy = await api('/api/merchant/buy', { npcId: 'trader-orsa', templateId: 'minor-potion', qty: 1 });
    assert.equal(buy.status, 200, JSON.stringify(buy.body));
    assert.equal(buy.body.state.character.gold, before - entry.price);
  });

  await t.test('charisma changes the deal and willpower changes the resolve', async () => {
    await api('/api/travel', { locationId: 'hedgegate' });
    const plainState = (await api('/api/state')).body.character;
    const plainEntry = (await api('/api/merchant/trader-orsa')).body.items.find(
      (row: { templateId: string }) => row.templateId === 'minor-potion',
    );
    assert.ok(plainEntry, 'the trader stocks potions');

    // Both attributes far past the old ceilings, written straight into the row.
    const handle = new DatabaseSync(DB_PATH);
    const row = handle.prepare('SELECT id, attr_json FROM characters WHERE name = ?').get(characterName) as {
      id: string;
      attr_json: string;
    };
    const attrs = { ...JSON.parse(row.attr_json), cha: 100, wil: 140 };
    handle.prepare('UPDATE characters SET attr_json = ? WHERE id = ?').run(JSON.stringify(attrs), row.id);
    handle.close();

    const silverTongue = (await api('/api/state')).body.character;
    assert.ok(silverTongue.energyRegen > plainState.energyRegen, 'willpower refills more energy each round');
    assert.equal(silverTongue.dotResist, 1, 'willpower past the old ceiling ignores damage over time');
    assert.equal(silverTongue.maxHp, plainState.maxHp, 'willpower did not borrow vitality health');

    const better = (await api('/api/merchant/trader-orsa')).body.items.find(
      (entry: { templateId: string }) => entry.templateId === 'minor-potion',
    );
    assert.ok(better.price < plainEntry.price, `charisma asks ${better.price} instead of ${plainEntry.price}`);

    const before = silverTongue.gold;
    const buy = await api('/api/merchant/buy', { npcId: 'trader-orsa', templateId: 'minor-potion', qty: 1 });
    assert.equal(buy.status, 200, JSON.stringify(buy.body));
    assert.equal(buy.body.state.character.gold, before - better.price, 'the discount is charged, not only listed');

    const potion = (await api('/api/inventory')).body.items.find(
      (item: { templateId: string }) => item.templateId === 'minor-potion',
    );
    assert.ok(potion, 'the bought potion is in the bag');
    assert.equal(
      potion.value,
      Math.min(Math.round(sellValue(potion) * 1.5), better.price),
      'the sale value shows the uncapped charisma bonus but never beats the asking price',
    );
    assert.ok(potion.value <= better.price, 'buying at the floor and selling back cannot profit');
    const goldBeforeSale = (await api('/api/state')).body.character.gold;
    const sale = await api('/api/inventory/sell', { itemId: potion.inventoryId });
    assert.equal(sale.status, 200, JSON.stringify(sale.body));
    assert.equal(
      (await api('/api/state')).body.character.gold,
      goldBeforeSale + potion.value * potion.qty,
      'the vendor pays the bonus on every unit of the stack',
    );
  });

  await t.test('two real clients see each other over the live socket', async () => {
    const socketA = await openSocket(cookie);
    t.after(() => socketA.close());
    await waitForEvent(socketA, (event) => event.type === 'presence', 5000);

    // Second account, second character, same starting world.
    const otherName = `Other ${Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x')}`;
    const otherCookie = await registerAndCreate(otherName);
    const socketB = await openSocket(otherCookie);
    t.after(() => socketB.close());

    const presence = await waitForEvent(
      socketA,
      (event) =>
        event.type === 'presence' &&
        Array.isArray(event.players) &&
        (event.players as { name: string }[]).some((player) => player.name === otherName),
      6000,
    );
    assert.ok(presence, 'the first client should be told about the second player');

    const state = await api('/api/state');
    const self = state.body.nearby.find((player: { name: string }) => player.name === characterName);
    assert.equal(self, undefined, 'the viewer is excluded from their own nearby list');
    assert.ok(
      state.body.nearby.some((player: { name: string }) => player.name === otherName),
      'the other real client is present in the same world',
    );
    assert.ok(
      (state.body.worldOnlineCount ?? 0) >= 2,
      'the world count includes both connected travellers',
    );
    assert.ok(
      (state.body.nearby as { name: string }[]).every((player) => player.name !== characterName),
      'counts and lists never include the viewer',
    );

    // Chat is relayed to the other real client, not just echoed locally.
    const chatPromise = waitForEvent(
      socketB,
      (event) => event.type === 'chat' && event.text === 'hello from the api test',
      5000,
    );
    socketA.send(JSON.stringify({ type: 'chat', channel: 'global', text: 'hello from the api test' }));
    const delivered = await chatPromise;
    assert.ok(delivered, 'chat must reach the other connected client');
  });

  await t.test('state survives a full server restart', async () => {
    const before = (await api('/api/state')).body;
    await stopServer();
    await startServer();
    const after = (await api('/api/state')).body;
    assert.equal(after.character.name, before.character.name);
    assert.equal(after.character.xp, before.character.xp, 'experience persisted');
    assert.equal(after.character.gold, before.character.gold, 'gold persisted');
    assert.equal(after.character.level, before.character.level);
    assert.equal(after.location.id, before.location.id, 'location persisted');
    assert.equal(after.inventory.items.length, before.inventory.items.length, 'inventory persisted');
  });

  await t.test('logout destroys the session', async () => {
    const logout = await api('/api/auth/logout', {});
    assert.equal(logout.status, 200);
    cookie = '';
    const refused = await fetch(`${BASE}/api/state`);
    assert.equal(refused.status, 401);
  });
});
