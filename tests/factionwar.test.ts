/**
 * End-to-end tests for milestone 22: faction wars and territory.
 *
 * Real accounts talk to a real server. The assertions are about what a player
 * can observe and what the database guarantees: a war window opens and closes
 * on the server, contribution comes from supplied gold and PvE kills, the
 * leading faction takes the world exactly once, its members get the territory
 * bonus and quartermaster discount, rank gates real stock, and all of it
 * survives a restart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8821;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-war-'));
const DB_PATH = join(workDir, 'test.db');
const VERDANT = 'verdant-frontier';
const ASHEN = 'ashen-crown';
const CHAKRA = 'chakra-vale';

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

async function war(client: Client): Promise<any> {
  const res = await api(client, '/api/faction/war');
  assert.equal(res.status, 200, `war ${client.name}: ${JSON.stringify(res.body)}`);
  return res.body.war;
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

function prepareCharacter(client: Client, gold = 10_000, rep = 0): void {
  const handle = db();
  handle
    .prepare('UPDATE characters SET level = 30, gold = ?, faction_rep = ? WHERE id = ?')
    .run(gold, rep, client.charId);
  handle.close();
}

function moveCharacter(client: Client, worldId: string, locationId: string): void {
  const handle = db();
  handle
    .prepare('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?')
    .run(worldId, locationId, client.charId);
  handle.close();
}

/** The walk uses level 30 characters; this keeps a level-25 world boss from flattening them. */
function boostHp(client: Client, hp = 5000): void {
  const handle = db();
  handle.prepare('UPDATE characters SET hp = ? WHERE id = ?').run(hp, client.charId);
  handle.close();
}

function sharedFightCount(partyId: string): number {
  const handle = db();
  const row = handle.prepare('SELECT COUNT(*) AS n FROM party_encounters WHERE party_id = ?').get(partyId) as {
    n: number;
  };
  handle.close();
  return Number(row.n);
}

/** Force the current cycle's wars open without touching the server's clock. */
function openCurrentWars(): void {
  const handle = db();
  const cycle = (handle.prepare('SELECT MAX(cycle) AS c FROM faction_wars').get() as { c: number }).c;
  const now = Date.now();
  handle
    .prepare(
      `UPDATE faction_wars SET starts_at = ?, ends_at = ?, status = 'active', winner_faction_id = NULL, settled_at = NULL
       WHERE cycle = ?`,
    )
    .run(now - 60_000, now + 3_600_000, cycle);
  handle.close();
}

function closeWar(worldId: string): void {
  const handle = db();
  handle
    .prepare(
      `UPDATE faction_wars SET ends_at = ?
       WHERE id = (SELECT id FROM faction_wars WHERE world_id = ? ORDER BY cycle DESC LIMIT 1)`,
    )
    .run(Date.now() - 1, worldId);
  handle.close();
}

function warRow(worldId: string): { id: string; status: string; winner_faction_id: string | null } {
  const handle = db();
  const row = handle
    .prepare('SELECT id, status, winner_faction_id FROM faction_wars WHERE world_id = ? ORDER BY cycle DESC LIMIT 1')
    .get(worldId) as { id: string; status: string; winner_faction_id: string | null };
  handle.close();
  return row;
}

test('faction wars, territory and quartermasters', async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const ivy = await registerCharacter('Ivy');
  const rook = await registerCharacter('Rook');
  prepareCharacter(ivy, 10_000, 300);
  prepareCharacter(rook, 10_000, 0);

  await t.test('the war view starts with twelve contested worlds and no owner', async () => {
    const view = await war(ivy);
    assert.equal(view.worlds.length, 12);
    assert.ok(view.worlds.some((world: any) => world.id === VERDANT));
    assert.ok(view.worlds.some((world: any) => world.id === ASHEN));
    assert.ok(view.worlds.every((world: any) => world.owner === null));
    assert.equal(view.me, null, 'an unsworn character has no war side');
    assert.equal(view.vendor, null, 'there is no quartermaster before the oath');
  });

  await t.test('supply requires an oath, a joined faction and an open window', async () => {
    expectError(
      await api(ivy, '/api/faction/war/supply', { worldId: VERDANT, gold: 100 }),
      400,
      'no_faction',
      'unsworn supply',
    );

    await api(ivy, '/api/faction/join', { factionId: 'wardens-of-the-hedge' });
    await api(rook, '/api/faction/join', { factionId: 'ashen-covenant' });
    const joined = await war(ivy);
    assert.equal(joined.me.id, 'wardens-of-the-hedge');

    closeWar(VERDANT);
    expectError(
      await api(ivy, '/api/faction/war/supply', { worldId: VERDANT, gold: 100 }),
      409,
      'war_closed',
      'supply after the window closed',
    );
    openCurrentWars();
  });

  await t.test('supplied gold becomes contribution, is spent once and is audited', async () => {
    const before = await war(ivy);
    const world = before.worlds.find((entry: any) => entry.id === VERDANT);
    assert.equal(world.open, true);

    const goldBefore = (await api(ivy, '/api/state')).body?.character?.gold ?? 10_000;
    const supplied = await api(ivy, '/api/faction/war/supply', { worldId: VERDANT, gold: 500 });
    assert.equal(supplied.status, 200, JSON.stringify(supplied.body));
    assert.match(supplied.body.message, /50 war contribution/);
    const after = supplied.body.state;
    assert.equal(after.character.gold, goldBefore - 500);

    const standing = after.factionWar.worlds
      .find((entry: any) => entry.id === VERDANT)
      .standings.find((entry: any) => entry.id === 'wardens-of-the-hedge');
    assert.equal(standing.points, 50);
    assert.equal(after.factionWar.worlds.find((entry: any) => entry.id === VERDANT).myPoints, 50);

    const handle = db();
    const ledger = handle
      .prepare('SELECT source, points, gold FROM faction_war_ledger WHERE char_id = ? ORDER BY at DESC LIMIT 1')
      .get(ivy.charId) as { source: string; points: number; gold: number };
    handle.close();
    assert.deepEqual({ ...ledger }, { source: 'supply', points: 50, gold: 500 });
  });

  await t.test('one character cannot exceed the per-window contribution cap', async () => {
    const capped = await api(ivy, '/api/faction/war/supply', { worldId: ASHEN, gold: 5000 });
    assert.equal(capped.status, 200, JSON.stringify(capped.body));
    assert.equal(capped.body.state.factionWar.maxPointsPerWar, 500, 'the view exposes the cap');
    const ashen = capped.body.state.factionWar.worlds.find((entry: any) => entry.id === ASHEN);
    assert.equal(ashen.myPoints, 500, 'the capped points are on the card');
    assert.equal(ashen.open, true);
    expectError(
      await api(ivy, '/api/faction/war/supply', { worldId: ASHEN, gold: 50 }),
      400,
      'war_capped',
      'a second supply after reaching 500 points',
    );
    const panel = readFileSync(join(ROOT, 'web', 'src', 'panels', 'Factions.tsx'), 'utf8').replace(/\s+/g, ' ');
    assert.match(panel, /Each character can add at most/);
    assert.match(panel, /\{war\.maxPointsPerWar\} contribution per world in one window/);
    assert.match(panel, /kills and supply past it add nothing until the next window/);
    assert.match(panel, /Window limit reached/);
    assert.match(panel, /world\.myPoints\}\/\$\{war\.maxPointsPerWar\}/);
  });

  await t.test('the leading faction takes the world when the window closes', async () => {
    await api(rook, '/api/faction/war/supply', { worldId: VERDANT, gold: 400 });
    closeWar(VERDANT);

    const settled = await war(ivy);
    const verdant = settled.worlds.find((entry: any) => entry.id === VERDANT);
    assert.equal(verdant.owner.id, 'wardens-of-the-hedge');
    assert.equal(verdant.status, 'settled');
    assert.equal(settled.history[0].worldId, VERDANT);
    assert.equal(settled.history[0].winner.id, 'wardens-of-the-hedge');
    assert.equal(warRow(VERDANT).winner_faction_id, 'wardens-of-the-hedge');
    assert.equal(warRow(VERDANT).status, 'settled');

    const repeat = await war(ivy);
    assert.equal(repeat.history.filter((entry: any) => entry.worldId === VERDANT).length, 1, 'settled once');
  });

  await t.test('the controlling faction gets the territory bonus and remote quartermaster access', async () => {
    const owned = await war(ivy);
    assert.equal(owned.worlds.find((entry: any) => entry.id === VERDANT).owner.id, 'wardens-of-the-hedge');

    moveCharacter(ivy, VERDANT, 'whispering-hedge');
    const remote = await war(ivy);
    assert.equal(remote.vendor.accessible, true);
    assert.match(remote.vendor.reason, /controls this world/);
    assert.equal(remote.vendor.discount, true);
    const vest = remote.vendor.items.find((entry: any) => entry.templateId === 'frontier-vest');
    assert.ok(vest.price < vest.basePrice, 'territory discount lowers the price');

    // Importing the service against the same database proves the combat bonus
    // directly; the HTTP view only exposes the ownership that causes it.
    process.env.MULTIVERSE_DB = DB_PATH;
    const service = await import('../server/game/factionwar.ts');
    const characters = await import('../server/game/character.ts');
    const char = characters.loadCharacterOrThrow(ivy.charId);
    assert.equal(service.territoryXpMultiplier(char), 0.1);
  });

  await t.test('a PvE kill contributes points in an open faction world', async () => {
    process.env.MULTIVERSE_DB = DB_PATH;
    const service = await import('../server/game/factionwar.ts');
    const characters = await import('../server/game/character.ts');
    moveCharacter(rook, 'chakra-vale', 'bamboo-crossing');
    const char = characters.loadCharacterOrThrow(rook.charId);
    assert.equal(service.recordFactionKill(char, 5), 3, 'base 2 plus level 5 / 5');
    const view = await war(rook);
    const chakra = view.worlds.find((entry: any) => entry.id === 'chakra-vale');
    assert.equal(chakra.myPoints, 3);
    assert.equal(chakra.standings.find((entry: any) => entry.id === 'ashen-covenant').points, 3);
  });

  await t.test('a doubled war event doubles kill contribution', async () => {
    const handle = db();
    const user = handle.prepare('SELECT user_id FROM characters WHERE id = ?').get(rook.charId) as {
      user_id: string;
    };
    handle.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.user_id);
    handle.close();

    // The channel is offered to operators, then a real event is scheduled in the
    // world where the next solo kill happens.
    const overview = await api(rook, '/api/admin/events');
    assert.equal(overview.status, 200, JSON.stringify(overview.body));
    assert.ok(
      overview.body.kinds.some((entry: any) => entry.kind === 'war'),
      'the war channel is listed for the event form',
    );
    const created = await api(rook, '/api/admin/events', {
      kind: 'war',
      label: 'Double war contribution',
      multiplier: 2,
      durationMinutes: 30,
      worldId: 'chakra-vale',
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));

    // The event is live on the server; the same database is read in-process so
    // the kill can be measured without spending the combat rate limit.
    const service = await import('../server/game/factionwar.ts');
    const characters = await import('../server/game/character.ts');
    const events = await import('../server/game/events.ts');
    events.loadEventCache();
    moveCharacter(rook, 'chakra-vale', 'mistfall-gorge');
    const before = (await war(rook)).worlds.find((entry: any) => entry.id === 'chakra-vale').myPoints;
    const char = characters.loadCharacterOrThrow(rook.charId);
    assert.equal(service.recordFactionKill(char, 5), 6, 'a level-5 kill pays 3 points, doubled to 6');

    const after = (await war(rook)).worlds.find((entry: any) => entry.id === 'chakra-vale');
    assert.equal(after.myPoints, before + 6, 'the doubled award is on the board');
    const ledger = db();
    const latest = ledger
      .prepare("SELECT points FROM faction_war_ledger WHERE char_id = ? AND source = 'kill' ORDER BY at DESC LIMIT 1")
      .get(rook.charId) as { points: number };
    ledger.close();
    assert.equal(latest.points, 6, 'the ledger stores the boosted award');

    const ended = await api(rook, `/api/admin/events/${created.body.event.id}/end`, {});
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
    const restore = db();
    restore.prepare("UPDATE users SET role = 'player' WHERE id = ?").run(user.user_id);
    restore.close();
  });

  await t.test('the quartermaster gates stock by oath, rank, location and gold', async () => {
    moveCharacter(rook, 'verdant-frontier', 'hedgegate');
    const ashenAtHedgegate = await war(rook);
    assert.equal(ashenAtHedgegate.vendor.accessible, false, 'the Ashen quartermaster is not in Hedgegate');

    moveCharacter(rook, ASHEN, 'cinderfall');
    const ashen = await war(rook);
    assert.equal(ashen.vendor.accessible, true);
    assert.equal(ashen.vendor.discount, false, 'the Covenant does not hold Cinderfall');
    const heart = ashen.vendor.items.find((entry: any) => entry.templateId === 'ashen-heart');
    assert.equal(heart.unlocked, false, '300 rep is required for the epic');
    expectError(
      await api(rook, '/api/faction/vendor/buy', {
        factionId: 'ashen-covenant',
        templateId: 'ashen-heart',
      }),
      403,
      'low_rep',
      'buying the rank-gated item at 0 rep',
    );

    const potion = ashen.vendor.items.find((entry: any) => entry.templateId === 'greater-potion');
    assert.equal(potion.unlocked, true);
    const bought = await api(rook, '/api/faction/vendor/buy', {
      factionId: 'ashen-covenant',
      templateId: 'greater-potion',
    });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
    assert.ok(bought.body.state.character.gold < 10_000);
    assert.ok(
      bought.body.state.inventory.items.some((entry: any) => entry.templateId === 'greater-potion'),
      'the potion is in the bag',
    );

    expectError(
      await api(ivy, '/api/faction/vendor/buy', {
        factionId: 'ashen-covenant',
        templateId: 'greater-potion',
      }),
      403,
      'wrong_faction',
      'a Warden buying from the Covenant',
    );
    expectError(
      await api(rook, '/api/faction/vendor/buy', {
        factionId: 'ashen-covenant',
        templateId: 'not-a-real-item',
      }),
      404,
      'no_stock',
      'unknown stock',
    );
  });

  await t.test('the four new quartermasters answer the oath and keep their counters', async () => {
    const { FACTION_WAR } = await import('../server/content/war.ts');
    const { priceFor } = await import('../server/game/shop.ts');
    const marked = (templateId: string): number => Math.round(priceFor(templateId) * FACTION_WAR.vendorMarkup);

    const clerk = await registerCharacter('Ivo');
    const keeper = await registerCharacter('Maud');
    prepareCharacter(clerk, 10_000, 0);
    prepareCharacter(keeper, 10_000, 0);
    const lightOath = await api(clerk, '/api/faction/join', { factionId: 'light-ledger' });
    assert.equal(lightOath.status, 200, JSON.stringify(lightOath.body));
    const rowOath = await api(keeper, '/api/faction/join', { factionId: 'row-keepers' });
    assert.equal(rowOath.status, 200, JSON.stringify(rowOath.body));
    moveCharacter(clerk, 'glass-coast', 'mirror-harbour');
    moveCharacter(keeper, 'bell-orchard', 'orchard-yard');

    const light = await war(clerk);
    const lightVendor = light.vendor;
    assert.ok(lightVendor, 'a sworn Ledger member has a counter');
    assert.equal(lightVendor.npcName, 'Clerk Ivo');
    assert.equal(lightVendor.title, 'Harbour Ledger Stores');
    assert.match(lightVendor.greeting, /recorded twice/);
    assert.equal(lightVendor.factionName, 'The Ledger of Lights');
    assert.match(lightVendor.location.worldName, /Glass Coast/);
    assert.equal(lightVendor.location.locationId, 'mirror-harbour');
    assert.equal(lightVendor.accessible, true);
    assert.equal(lightVendor.items.length, 3);

    const lockedLantern = lightVendor.items.find((entry: any) => entry.templateId === 'ledger-lantern');
    assert.equal(lockedLantern.unlocked, false, '300 rep is required for the lantern');
    assert.equal(lockedLantern.rankName, 'Lightwarden');
    expectError(
      await api(clerk, '/api/faction/vendor/buy', { factionId: 'light-ledger', templateId: 'ledger-lantern' }),
      403,
      'low_rep',
      'the lantern before the rank',
    );

    const pendant = lightVendor.items.find((entry: any) => entry.templateId === 'aether-pendant');
    assert.equal(pendant.price, marked('aether-pendant'), 'the markup is exactly 1.4');
    assert.equal(pendant.basePrice, marked('aether-pendant'), 'no territory discount is marked');
    const goldBefore = (await api(clerk, '/api/state')).body.character.gold as number;
    const bought = await api(clerk, '/api/faction/vendor/buy', {
      factionId: 'light-ledger',
      templateId: 'aether-pendant',
    });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
    const pendantItem = bought.body.state.inventory.items.find((entry: any) => entry.templateId === 'aether-pendant');
    assert.equal(pendantItem.rarity, 'uncommon', 'the declared rarity is the rolled rarity');
    assert.equal(goldBefore - (bought.body.state.character.gold as number), pendant.price, 'the full marked price is paid');
    assert.equal(
      pendant.price,
      Math.round(priceFor('aether-pendant') * FACTION_WAR.vendorMarkup),
      'the rank-two 5% perk is not silently applied',
    );

    const handle = db();
    const entry = handle
      .prepare(
        "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'faction_vendor_buy' ORDER BY rowid DESC LIMIT 1",
      )
      .get(clerk.charId) as { detail_json: string };
    handle.close();
    const detail = JSON.parse(entry.detail_json) as { factionId: string; templateId: string; price: number };
    assert.deepEqual(detail, {
      factionId: 'light-ledger',
      templateId: 'aether-pendant',
      price: pendant.price,
      discount: false,
      rankDiscount: false,
    } as any);

    expectError(
      await api(keeper, '/api/faction/vendor/buy', { factionId: 'light-ledger', templateId: 'aether-pendant' }),
      403,
      'wrong_faction',
      'a Row-Keeper buying from the Ledger',
    );

    const unlock = db();
    unlock.prepare('UPDATE characters SET faction_rep = 300 WHERE id = ?').run(clerk.charId);
    unlock.close();
    const unlocked = await war(clerk);
    assert.equal(unlocked.vendor.items.find((item: any) => item.templateId === 'ledger-lantern').unlocked, true);
    const epic = await api(clerk, '/api/faction/vendor/buy', { factionId: 'light-ledger', templateId: 'ledger-lantern' });
    assert.equal(epic.status, 200, JSON.stringify(epic.body));
    assert.equal(
      epic.body.state.inventory.items.find((item: any) => item.templateId === 'ledger-lantern').rarity,
      'epic',
      'the signature is epic',
    );

    const territory = db();
    territory
      .prepare(
        `INSERT INTO faction_territories (world_id, faction_id, control_since, updated_at)
         VALUES ('glass-coast', 'light-ledger', ?, ?)
         ON CONFLICT(world_id) DO UPDATE SET faction_id = excluded.faction_id, updated_at = excluded.updated_at`,
      )
      .run(Date.now(), Date.now());
    territory.close();
    const held = await war(clerk);
    assert.equal(held.vendor.discount, true, 'holding the coast marks the shelf down');
    const tonic = held.vendor.items.find((entry: any) => entry.templateId === 'insight-tonic');
    assert.equal(held.vendor.rankDiscount, true, '300 rep carries the Tallykeeper perk');
    assert.equal(
      tonic.price,
      Math.max(1, Math.round(Math.max(1, Math.round(marked('insight-tonic') * (1 - FACTION_WAR.vendorDiscount))) * 0.95)),
      'territory and rank stack multiplicatively',
    );
    assert.ok(tonic.price <= tonic.basePrice, 'the held-world price never beats the marked price');
    const discounted = await api(clerk, '/api/faction/vendor/buy', {
      factionId: 'light-ledger',
      templateId: 'insight-tonic',
    });
    assert.equal(discounted.status, 200, JSON.stringify(discounted.body));
    assert.match(discounted.body.message, /territory discount/);

    const keepers = await war(keeper);
    assert.equal(keepers.vendor.npcName, 'Grafter Maud');
    assert.equal(keepers.vendor.accessible, true);
    assert.equal(keepers.vendor.items.length, 3);
    const lancet = keepers.vendor.items.find((entry: any) => entry.templateId === 'grafting-lancet');
    assert.equal(lancet.unlocked, false);
    assert.equal(lancet.rankName, 'Bell-Taker');
    const spear = keepers.vendor.items.find((entry: any) => entry.templateId === 'bamboo-spear');
    assert.equal(spear.price, marked('bamboo-spear'));
  });

  await t.test('the sworn rank honours its five percent at the counter', async () => {
    const { FACTION_WAR } = await import('../server/content/war.ts');
    const { priceFor } = await import('../server/game/shop.ts');
    const { priceForFaction } = await import('../server/game/factionwar.ts');
    const marked = (templateId: string): number => Math.round(priceFor(templateId) * FACTION_WAR.vendorMarkup);

    // The four combinations, then the same table on a one-gold base.
    assert.equal(priceForFaction(100, false), 140, 'no discount');
    assert.equal(priceForFaction(100, true), 126, 'territory only');
    assert.equal(priceForFaction(100, false, 0.05), 133, 'rank only');
    assert.equal(priceForFaction(100, true, 0.05), 120, 'both, applied in order');
    assert.notEqual(priceForFaction(100, true, 0.05), Math.round(140 * (1 - 0.15)), 'not added as fifteen percent');
    assert.equal(priceForFaction(1, false, 0.05), 1);
    assert.equal(priceForFaction(1, true, 0.05), 1, 'the one-gold floor holds under both');

    const deputy = await registerCharacter('Deputy');
    prepareCharacter(deputy, 10_000, 99);
    assert.equal((await api(deputy, '/api/faction/join', { factionId: 'wardens-of-the-hedge' })).status, 200);
    moveCharacter(deputy, VERDANT, 'hedgegate');
    const below = await war(deputy);
    assert.equal(below.vendor.rankDiscount, false, '99 rep keeps the old price');
    assert.equal(below.vendor.discount, true, 'the Wardens hold the Verdant Frontier, so the territory discount is live here');
    const vestBelow = below.vendor.items.find((entry: any) => entry.templateId === 'frontier-vest');
    assert.equal(
      vestBelow.price,
      priceForFaction(priceFor('frontier-vest'), below.vendor.discount),
      'below the rank the pre-batch formula is byte-identical',
    );
    assert.equal(vestBelow.price, Math.max(1, Math.round(marked('frontier-vest') * 0.9)));

    const rep = db();
    rep.prepare('UPDATE characters SET faction_rep = 100 WHERE id = ?').run(deputy.charId);
    rep.close();
    const at = await war(deputy);
    assert.equal(at.vendor.rankDiscount, true, '100 rep is the Deputy');
    const vestPrice = priceForFaction(priceFor('frontier-vest'), at.vendor.discount, 0.05);
    const vest = at.vendor.items.find((entry: any) => entry.templateId === 'frontier-vest');
    assert.equal(vest.price, vestPrice);
    assert.ok(vestPrice < marked('frontier-vest'), 'the rank price is lower than the marked price');
    assert.equal(vest.affordable, true);

    const exact = db();
    exact.prepare('UPDATE characters SET gold = ? WHERE id = ?').run(vestPrice, deputy.charId);
    exact.close();
    assert.equal(
      (await war(deputy)).vendor.items.find((entry: any) => entry.templateId === 'frontier-vest').affordable,
      true,
      'the purse is measured against the discounted price',
    );
    const short = db();
    short.prepare('UPDATE characters SET gold = ? WHERE id = ?').run(vestPrice - 1, deputy.charId);
    short.close();
    assert.equal(
      (await war(deputy)).vendor.items.find((entry: any) => entry.templateId === 'frontier-vest').affordable,
      false,
      'one gold short of the discounted price is not affordable',
    );

    const wallet = db();
    wallet.prepare('UPDATE characters SET gold = 10000 WHERE id = ?').run(deputy.charId);
    wallet.close();
    const bought = await api(deputy, '/api/faction/vendor/buy', {
      factionId: 'wardens-of-the-hedge',
      templateId: 'frontier-vest',
    });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
    assert.equal(10_000 - (bought.body.state.character.gold as number), vestPrice, 'the rank price is debited once');
    assert.match(bought.body.message, /\(territory discount \+ rank perk\)\.$/, 'the receipt names both perks');
    const auditRead = db();
    const auditRow = auditRead
      .prepare("SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'faction_vendor_buy' ORDER BY rowid DESC LIMIT 1")
      .get(deputy.charId) as { detail_json: string };
    auditRead.close();
    assert.deepEqual(JSON.parse(auditRow.detail_json), {
      factionId: 'wardens-of-the-hedge',
      templateId: 'frontier-vest',
      price: vestPrice,
      discount: true,
      rankDiscount: true,
    });

    const novice = await registerCharacter('Novice');
    prepareCharacter(novice, 2000, 0);
    await api(novice, '/api/faction/join', { factionId: 'ashen-covenant' });
    moveCharacter(novice, ASHEN, 'cinderfall');
    const plainView = await war(novice);
    assert.equal(plainView.vendor.rankDiscount, false);
    assert.equal(plainView.vendor.discount, false, 'the Covenant does not hold Cinderfall');
    const plain = await api(novice, '/api/faction/vendor/buy', {
      factionId: 'ashen-covenant',
      templateId: 'greater-potion',
    });
    assert.equal(plain.status, 200, JSON.stringify(plain.body));
    assert.doesNotMatch(plain.body.message, /\(/, 'a volunteer pays with no note');
    assert.equal(plain.body.state.character.gold, 2000 - marked('greater-potion'));

    const ember = await registerCharacter('Ember');
    prepareCharacter(ember, 5000, 299);
    await api(ember, '/api/faction/join', { factionId: 'ashen-covenant' });
    moveCharacter(ember, ASHEN, 'cinderfall');
    assert.equal((await war(ember)).vendor.rankDiscount, false, '299 rep is below the Pyre');
    const pyre = db();
    pyre.prepare('UPDATE characters SET faction_rep = 300 WHERE id = ?').run(ember.charId);
    pyre.close();
    const ashenAt = await war(ember);
    assert.equal(ashenAt.vendor.rankDiscount, true, '300 rep is the Pyre');
    assert.equal(ashenAt.vendor.discount, false);
    const gauntletPrice = priceForFaction(priceFor('iron-gauntlet'), false, 0.05);
    const gauntlets = ashenAt.vendor.items.find((entry: any) => entry.templateId === 'iron-gauntlet');
    assert.equal(gauntlets.price, gauntletPrice, 'rank only, no territory');
    const emberGold = (await api(ember, '/api/state')).body.character.gold as number;
    const emberBuy = await api(ember, '/api/faction/vendor/buy', {
      factionId: 'ashen-covenant',
      templateId: 'iron-gauntlet',
    });
    assert.equal(emberBuy.status, 200, JSON.stringify(emberBuy.body));
    assert.match(emberBuy.body.message, /\(rank perk\)\.$/, 'the rank-only receipt');
    assert.equal(emberGold - (emberBuy.body.state.character.gold as number), gauntletPrice);

    const moth = await registerCharacter('Moth');
    prepareCharacter(moth, 5000, 149);
    await api(moth, '/api/faction/join', { factionId: 'moonfall-shrine' });
    moveCharacter(moth, 'hollow-moon', 'wisteria-road');
    assert.equal((await war(moth)).vendor.rankDiscount, false, '149 rep is below the Water-Bearer');
    const water = db();
    water.prepare('UPDATE characters SET faction_rep = 150 WHERE id = ?').run(moth.charId);
    water.close();
    assert.equal((await war(moth)).vendor.rankDiscount, true, '150 rep is the Water-Bearer');

    const top = db();
    top.prepare('UPDATE characters SET faction_rep = 2000 WHERE id = ?').run(deputy.charId);
    top.close();
    const higher = await war(deputy);
    assert.equal(higher.vendor.rankDiscount, true);
    assert.equal(
      higher.vendor.items.find((entry: any) => entry.templateId === 'frontier-vest').price,
      vestPrice,
      'a higher rank keeps the five percent and does not double it',
    );

    const territory = db();
    territory
      .prepare(
        `INSERT INTO faction_territories (world_id, faction_id, control_since, updated_at)
         VALUES (?, 'wardens-of-the-hedge', ?, ?)
         ON CONFLICT(world_id) DO UPDATE SET faction_id = excluded.faction_id, updated_at = excluded.updated_at`,
      )
      .run(VERDANT, Date.now(), Date.now());
    territory.close();
    const held = await war(deputy);
    assert.equal(held.vendor.discount, true);
    assert.equal(held.vendor.rankDiscount, true);
    const bothPrice = priceForFaction(priceFor('greater-potion'), true, 0.05);
    const goldBefore = (await api(deputy, '/api/state')).body.character.gold as number;
    const both = await api(deputy, '/api/faction/vendor/buy', {
      factionId: 'wardens-of-the-hedge',
      templateId: 'greater-potion',
    });
    assert.equal(both.status, 200, JSON.stringify(both.body));
    assert.match(both.body.message, /\(territory discount \+ rank perk\)\.$/);
    assert.equal(goldBefore - (both.body.state.character.gold as number), bothPrice);
  });

  await t.test('every party member earns war contribution for one shared kill', async () => {
    moveCharacter(ivy, 'chakra-vale', 'mistfall-gorge');
    moveCharacter(rook, 'chakra-vale', 'mistfall-gorge');
    boostHp(ivy);
    boostHp(rook);
    const beforeIvy = (await war(ivy)).worlds.find((entry: any) => entry.id === 'chakra-vale').myPoints;
    const beforeRook = (await war(rook)).worlds.find((entry: any) => entry.id === 'chakra-vale').myPoints;

    const created = await api(ivy, '/api/party/create', { maxSize: 2, lootRule: 'need_greed' });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const partyId = created.body.party.id as string;
    const invite = await api(ivy, '/api/party/invite', { name: rook.name });
    assert.equal(invite.status, 200, JSON.stringify(invite.body));
    const inbox = await api(rook, '/api/party');
    const inviteId = inbox.body.invites[0].id as string;
    const accepted = await api(rook, '/api/party/invites/respond', { inviteId, accept: true });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

    const started = await api(ivy, '/api/combat/start', { enemyId: 'mist-shinobi' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const joined = await api(rook, '/api/combat/start', { enemyId: 'mist-shinobi' });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.equal(sharedFightCount(partyId), 1, 'the party shares one enemy');

    for (let round = 0; round < 40 && sharedFightCount(partyId) > 0; round++) {
      const who = round % 2 === 0 ? ivy : rook;
      const acted = await api(who, '/api/combat/action', { action: 'attack' });
      assert.equal(acted.status, 200, `${who.name} ${JSON.stringify(acted.body)}`);
      // `/api/combat/action` is capped at 10 per second per character; pace the
      // loop so a long fight cannot leave the bucket full for the next test.
      await new Promise((done) => setTimeout(done, 120));
    }
    assert.equal(sharedFightCount(partyId), 0, 'the shared enemy is dead');

    const afterIvy = (await war(ivy)).worlds.find((entry: any) => entry.id === 'chakra-vale');
    const afterRook = (await war(rook)).worlds.find((entry: any) => entry.id === 'chakra-vale');
    assert.equal(afterIvy.myPoints, beforeIvy + 3, 'the Warden was credited for the group kill');
    assert.equal(afterRook.myPoints, beforeRook + 3, 'the Covenant member was credited too');
    assert.ok(
      afterIvy.standings.some((entry: any) => entry.id === 'wardens-of-the-hedge' && entry.points >= 3),
      'the Warden faction is on the board',
    );
    assert.ok(
      afterRook.standings.some((entry: any) => entry.id === 'ashen-covenant' && entry.points >= 6),
      'the Covenant already had a solo kill and gained another',
    );

    const handle = db();
    const ledger = handle
      .prepare(
        "SELECT COUNT(*) AS n FROM faction_war_ledger WHERE char_id IN (?, ?) AND source = 'kill' AND points = 3",
      )
      .get(ivy.charId, rook.charId) as { n: number };
    handle.close();
    assert.ok(ledger.n >= 2, 'both participants have a kill ledger row');

    await api(ivy, '/api/party/leave', {});
  });

  await t.test('every world-boss contributor earns contribution in the boss world', async () => {
    moveCharacter(ivy, 'ninefold-peaks', 'peak-nine-echoes');
    moveCharacter(rook, 'ninefold-peaks', 'peak-nine-echoes');
    boostHp(ivy, 8000);
    boostHp(rook, 8000);
    const beforeIvy = (await war(ivy)).worlds.find((entry: any) => entry.id === 'ninefold-peaks').myPoints;
    const beforeRook = (await war(rook)).worlds.find((entry: any) => entry.id === 'ninefold-peaks').myPoints;

    const first = await api(ivy, '/api/combat/worldboss', {});
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const second = await api(rook, '/api/combat/worldboss', {});
    assert.equal(second.status, 200, JSON.stringify(second.body));

    // A strike can miss (the hit chance bottoms out at 0.65), and a miss records
    // no damage, so a contributor has to land before the finisher is run.
    const bossDamage = (charId: string): number => {
      const handle = db();
      const row = handle
        .prepare("SELECT damage FROM boss_damage WHERE char_id = ? AND boss_instance = 'wb-abbot'")
        .get(charId) as { damage: number } | undefined;
      handle.close();
      return row?.damage ?? 0;
    };
    for (const who of [ivy, rook]) {
      for (let swing = 0; swing < 8 && bossDamage(who.charId) === 0; swing++) {
        const hit = await api(who, '/api/combat/action', { action: 'attack' });
        assert.equal(hit.status, 200, `${who.name} ${JSON.stringify(hit.body)}`);
      }
      assert.ok(bossDamage(who.charId) > 0, `${who.name} landed at least one hit on the Abbot`);
    }

    const handle = db();
    handle.prepare("UPDATE world_bosses SET hp = 1 WHERE id = 'wb-abbot'").run();
    handle.close();
    let closed = false;
    for (let attempt = 0; attempt < 4 && !closed; attempt++) {
      const finishing = await api(ivy, '/api/combat/action', { action: 'attack' });
      assert.equal(finishing.status, 200, JSON.stringify(finishing.body));
      closed = (await api(ivy, '/api/state')).body.encounter === null;
      if (!closed) boostHp(ivy, 500);
    }
    const victory = (await api(ivy, '/api/state')).body;
    assert.equal(victory.encounter, null, 'the world boss fight is closed');

    const afterIvy = (await war(ivy)).worlds.find((entry: any) => entry.id === 'ninefold-peaks');
    const afterRook = (await war(rook)).worlds.find((entry: any) => entry.id === 'ninefold-peaks');
    assert.equal(afterIvy.myPoints, beforeIvy + 7, 'the Abbot is level 25, so 7 points');
    assert.equal(afterRook.myPoints, beforeRook + 7, 'every contributor is credited');
    const standings = new Map<string, number>(
      afterIvy.standings.map((entry: any) => [entry.id as string, entry.points as number]),
    );
    assert.ok((standings.get('wardens-of-the-hedge') ?? 0) >= 7);
    assert.ok((standings.get('ashen-covenant') ?? 0) >= 7);
  });

  await t.test('territory, contributions and purchases survive a restart', async () => {
    const before = await war(ivy);
    await stopServer();
    await startServer();
    const after = await war(ivy);
    assert.equal(
      after.worlds.find((entry: any) => entry.id === VERDANT).owner.id,
      before.worlds.find((entry: any) => entry.id === VERDANT).owner.id,
    );
    assert.equal(
      after.worlds.find((entry: any) => entry.id === VERDANT).myPoints,
      before.worlds.find((entry: any) => entry.id === VERDANT).myPoints,
    );
    assert.equal(after.history[0].winner.id, 'wardens-of-the-hedge');
    const inventory = (await api(rook, '/api/state')).body?.inventory?.items ?? [];
    assert.ok(inventory.some((entry: any) => entry.templateId === 'greater-potion'));
  });

  await t.test('invalid wars and supplies are refused without side effects', async () => {
    expectError(
      await api(ivy, '/api/faction/war/supply', { worldId: 'crossroads', gold: 100 }),
      404,
      'no_war_world',
      'a neutral world is not a front',
    );
    expectError(
      await api(ivy, '/api/faction/war/supply', { worldId: CHAKRA, gold: 10 }),
      400,
      'invalid_input',
      'supply below the minimum',
    );
    const unauthenticated = await api(null, '/api/faction/war');
    assert.equal(unauthenticated.status, 401);
  });
});
