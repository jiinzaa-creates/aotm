/**
 * End-to-end item behaviour against a real server and a throwaway database.
 *
 * Items had no suite of their own: R25/R27 pointed at "T-items" that did not
 * exist. This covers the paths a player actually uses — equip and unequip,
 * drinking a draught, an experience tonic, crafting, salvage and the market —
 * plus the two defects that made items look broken: a full-health draught was
 * consumed for nothing, and a multi-unit equipment grant became one stack that
 * equipped and traded as a single row.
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
const PORT = 8831;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-items-'));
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

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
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
    await sleep(150);
  }
  throw new Error(`server did not become healthy in ${timeoutMs}ms\n${log}`);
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
    body: JSON.stringify({ username, password: 'multiverse-123' }),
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
      attributes: { str: 6, vit: 4 },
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

function setHp(charId: string, hp: number): void {
  const handle = db();
  try {
    handle.prepare('UPDATE characters SET hp = ? WHERE id = ?').run(hp, charId);
  } finally {
    handle.close();
  }
}

async function stateFor(client: Client): Promise<any> {
  const res = await api(client, '/api/state');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

function potionCount(state: any): number {
  return state.inventory.items
    .filter((item: any) => item.templateId === 'minor-potion')
    .reduce((sum: number, item: any) => sum + item.qty, 0);
}

test.after(async () => {
  await stopServer();
  rmSync(workDir, { recursive: true, force: true });
});

test('items equip, consume, stack, craft and trade as their own instances', async (t) => {
  await startServer();
  const alice = await registerCharacter('alice');
  const bob = await registerCharacter('bob');
  grantAdmin(bob.username);

  // ---------------------------------------------------------------- equip ---
  let state = await stateFor(alice);
  const attackBefore = state.character.attack;
  const powerBefore = state.character.power;
  const weapon = state.inventory.items.find((item: any) => item.slot === 'weapon');
  assert.ok(weapon, 'the starting kit contains a weapon');

  const equipped = await api(alice, '/api/inventory/equip', { itemId: weapon.inventoryId });
  assert.equal(equipped.status, 200, JSON.stringify(equipped.body));
  assert.ok(equipped.body.state.character.attack > attackBefore, 'a weapon raises attack');
  assert.ok(equipped.body.state.character.power > powerBefore, 'a weapon raises power');
  assert.equal(equipped.body.state.inventory.equipped.weapon.inventoryId, weapon.inventoryId);

  const unequipped = await api(alice, '/api/inventory/unequip', { itemId: weapon.inventoryId });
  assert.equal(unequipped.status, 200, JSON.stringify(unequipped.body));
  assert.equal(unequipped.body.state.character.attack, attackBefore, 'unequipping restores attack');
  assert.equal(unequipped.body.state.character.power, powerBefore, 'unequipping restores power');

  // ------------------------------------------------------------ consumables ---
  state = await stateFor(alice);
  const potionsBefore = potionCount(state);
  assert.ok(potionsBefore >= 1, 'the starting kit contains draughts');
  const potion = state.inventory.items.find((item: any) => item.templateId === 'minor-potion');

  const wasted = await api(alice, '/api/inventory/use', { itemId: potion.inventoryId });
  expectError(wasted, 400, 'no_effect', 'draught at full health');
  assert.equal(potionCount(await stateFor(alice)), potionsBefore, 'a refused draught is not consumed');

  setHp(alice.charId, 5);
  state = await stateFor(alice);
  const hurtPotion = state.inventory.items.find((item: any) => item.templateId === 'minor-potion');
  const healed = await api(alice, '/api/inventory/use', { itemId: hurtPotion.inventoryId });
  assert.equal(healed.status, 200, JSON.stringify(healed.body));
  assert.equal(healed.body.state.character.hp, 95, 'the minor draught restores its full 90 health from 5');
  assert.equal(potionCount(healed.body.state), potionsBefore - 1);

  // The combat path must not waste a draught either.
  const maxHp = (await stateFor(alice)).character.maxHp;
  setHp(alice.charId, maxHp);
  const travel = await api(alice, '/api/travel', { locationId: 'whispering-hedge' });
  assert.equal(travel.status, 200, JSON.stringify(travel.body));
  const fight = await api(alice, '/api/combat/start', { enemyId: 'hedge-stalker' });
  assert.equal(fight.status, 200, JSON.stringify(fight.body));
  state = await stateFor(alice);
  const combatPotion = state.inventory.items.find((item: any) => item.templateId === 'minor-potion');
  const combatPotions = potionCount(state);
  const combatWaste = await api(alice, '/api/combat/action', {
    action: 'item',
    itemId: combatPotion.inventoryId,
  });
  expectError(combatWaste, 400, 'no_effect', 'draught at full health in combat');
  assert.equal(potionCount(await stateFor(alice)), combatPotions, 'combat refuses without consuming');
  const encounterDb = db();
  encounterDb.prepare('DELETE FROM encounters WHERE char_id = ?').run(alice.charId);
  encounterDb.close();

  // An experience tonic must grant experience, not vanish silently.
  const grantTonic = await api(bob, `/api/admin/characters/${alice.charId}/items`, {
    templateId: 'insight-tonic',
    rarity: 'common',
    qty: 1,
  });
  assert.equal(grantTonic.status, 200, JSON.stringify(grantTonic.body));
  state = await stateFor(alice);
  const tonic = state.inventory.items.find((item: any) => item.templateId === 'insight-tonic');
  assert.ok(tonic, 'tonic was granted');
  const levelBefore = state.character.level;
  const xpBefore = state.character.xp;
  const used = await api(alice, '/api/inventory/use', { itemId: tonic.inventoryId });
  assert.equal(used.status, 200, JSON.stringify(used.body));
  assert.ok(
    used.body.state.character.level > levelBefore || used.body.state.character.xp > xpBefore,
    'the insight tonic grants experience',
  );
  assert.equal(
    used.body.state.inventory.items.some((item: any) => item.templateId === 'insight-tonic'),
    false,
    'the tonic is consumed',
  );

  // ------------------------------------------------------ equipment grants ---
  state = await stateFor(alice);
  const swordsBefore = state.inventory.items.filter(
    (item: any) => item.templateId === 'scrap-sword' && !item.equipped,
  ).length;

  const grantSwords = await api(bob, `/api/admin/characters/${alice.charId}/items`, {
    templateId: 'scrap-sword',
    rarity: 'epic',
    qty: 3,
  });
  assert.equal(grantSwords.status, 200, JSON.stringify(grantSwords.body));
  state = await stateFor(alice);
  const swordRows = state.inventory.items.filter((item: any) => item.templateId === 'scrap-sword' && !item.equipped);
  assert.equal(swordRows.length, swordsBefore + 3, 'three granted swords are three rows');
  assert.ok(
    swordRows.every((item: any) => item.qty === 1),
    'equipment never becomes a stack',
  );
  assert.equal(new Set(swordRows.map((item: any) => item.id)).size, swordRows.length, 'each sword has its own id');

  const powerBeforeSword = state.character.power;
  const oneSword = swordRows[swordRows.length - 1];
  const equippedSword = await api(alice, '/api/inventory/equip', { itemId: oneSword.inventoryId });
  assert.equal(equippedSword.status, 200, JSON.stringify(equippedSword.body));
  assert.ok(equippedSword.body.state.character.power > powerBeforeSword, 'one epic sword raises power');
  assert.equal(
    equippedSword.body.state.inventory.items.filter((item: any) => item.templateId === 'scrap-sword' && item.equipped)
      .length,
    1,
    'exactly one sword is equipped',
  );

  // ---------------------------------------------------------------- crafting ---
  await api(bob, `/api/admin/characters/${alice.charId}/items`, {
    templateId: 'aether-dust',
    rarity: 'common',
    qty: 2,
  });
  state = await stateFor(alice);
  const goldBefore = state.character.gold;
  const potionsBeforeCraft = potionCount(state);
  const alchemyBeforeCraft = state.character.professions.alchemy ?? 0;
  const smithingBeforeBrew = state.character.professions.smithing ?? 0;
  const craft = await api(alice, '/api/craft', { recipeId: 'brew-minor' });
  assert.equal(craft.status, 200, JSON.stringify(craft.body));
  assert.equal(craft.body.state.character.gold, goldBefore - 10, 'the recipe costs 10 gold');
  assert.equal(potionCount(craft.body.state), potionsBeforeCraft + 2, 'the recipe yields two draughts');
  assert.equal(
    craft.body.state.inventory.items
      .filter((item: any) => item.templateId === 'aether-dust')
      .reduce((sum: number, item: any) => sum + item.qty, 0),
    0,
    'the dust was consumed',
  );
  assert.equal(craft.body.state.character.professions.alchemy, alchemyBeforeCraft + 1, 'brewing advances alchemy');
  assert.equal(
    craft.body.state.character.professions.smithing ?? 0,
    smithingBeforeBrew,
    'brewing does not advance smithing',
  );

  // ---------------------------------------------------------------- salvage ---
  state = await stateFor(alice);
  const salvageTarget = state.inventory.items.find((item: any) => item.templateId === 'scrap-sword' && !item.equipped);
  const swordsBeforeSalvage = state.inventory.items.filter(
    (item: any) => item.templateId === 'scrap-sword' && !item.equipped,
  ).length;
  const salvage = await api(alice, '/api/inventory/salvage', { itemId: salvageTarget.inventoryId });
  assert.equal(salvage.status, 200, JSON.stringify(salvage.body));
  assert.ok(
    salvage.body.state.inventory.items.some((item: any) => item.templateId === 'aether-dust'),
    'salvage returns dust',
  );
  assert.equal(
    salvage.body.state.inventory.items.filter((item: any) => item.templateId === 'scrap-sword' && !item.equipped)
      .length,
    swordsBeforeSalvage - 1,
    'only the salvaged sword leaves the bag',
  );

  // ----------------------------------------------------------------- market ---
  await api(bob, `/api/admin/characters/${bob.charId}/gold`, { amount: 500 });
  state = await stateFor(alice);
  const stack = state.inventory.items.find((item: any) => item.templateId === 'minor-potion');
  const stackQty = stack.qty;
  const list = await api(alice, '/api/market/list', { itemId: stack.inventoryId, price: 100 });
  assert.equal(list.status, 200, JSON.stringify(list.body));

  const listings = (await stateFor(bob)).market.listings;
  const listing = listings.find((entry: any) => entry.sellerName === alice.name);
  assert.ok(listing, 'the listing is visible to another player');

  const aliceGold = (await stateFor(alice)).character.gold;
  const bobGold = (await stateFor(bob)).character.gold;
  const bought = await api(bob, '/api/market/buy', { listingId: listing.id });
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
  assert.equal(bought.body.state.character.gold, bobGold - 100, 'the buyer pays the asking price');
  const received = bought.body.state.inventory.items.find((item: any) => item.inventoryId === stack.inventoryId);
  assert.ok(received, 'the exact inventory row moved to the buyer');
  assert.equal(received.qty, stackQty, 'the whole stack arrived');
  assert.equal((await stateFor(alice)).character.gold, aliceGold + 95, 'the seller receives the price minus 5% tax');
  assert.equal(
    (await stateFor(alice)).inventory.items.some((item: any) => item.inventoryId === stack.inventoryId),
    false,
    'the seller no longer holds the item',
  );
  assert.equal(
    (await stateFor(bob)).market.listings.some((entry: any) => entry.id === listing.id),
    false,
    'the listing is closed',
  );

  // ------------------------------------------------- weapon elements ---
  await t.test("an equipped weapon's element decides what a strike is made of", async () => {
    const granted = await api(bob, `/api/admin/characters/${alice.charId}/items`, {
      templateId: 'pulse-pistol',
      rarity: 'common',
      qty: 1,
    });
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
    const view = await stateFor(alice);
    const pistol = view.inventory.items.find((item: any) => item.templateId === 'pulse-pistol');
    const equipped = await api(alice, '/api/inventory/equip', { itemId: pistol.inventoryId });
    assert.equal(equipped.status, 200, JSON.stringify(equipped.body));
    assert.equal(equipped.body.state.inventory.equipped.weapon.element, 'tech', 'the pistol is a tech weapon');

    // The duel ring's construct is the low-level enemy weak to tech.
    const handle = db();
    handle
      .prepare("UPDATE characters SET world_id = 'crossroads', location_id = 'duel-ring' WHERE id = ?")
      .run(alice.charId);
    handle.close();
    const started = await api(alice, '/api/combat/start', { enemyId: 'training-construct' });
    assert.equal(started.status, 200, JSON.stringify(started.body));

    let weaknessNamed = false;
    for (let round = 0; round < 5 && !weaknessNamed; round++) {
      const acted = await api(alice, '/api/combat/action', { action: 'attack' });
      // The construct can fall in a single blow; there is nothing left to hit.
      if (acted.status === 409) break;
      assert.equal(acted.status, 200, JSON.stringify(acted.body));
      weaknessNamed = acted.body.combat.log.some((line: unknown) => /weak to tech/.test(String(line)));
      if (acted.body.outcome !== 'ongoing') break;
    }
    assert.ok(weaknessNamed, 'the strike rolls against the weapon element, so the construct is weak to it');

    const cleanup = db();
    cleanup.prepare('DELETE FROM encounters WHERE char_id = ?').run(alice.charId);
    cleanup.close();
  });

  // ---------------------------------------------------- gear set bonuses ---
  await t.test('wearing a gear set unlocks tiered bonuses', async () => {
    let view = await stateFor(alice);
    for (const item of Object.values(view.inventory.equipped) as any[]) {
      if (!item) continue;
      const off = await api(alice, '/api/inventory/unequip', { itemId: item.inventoryId });
      assert.equal(off.status, 200, JSON.stringify(off.body));
    }
    const bare = await stateFor(alice);

    for (const templateId of ['frontier-vest', 'frontier-cap', 'frontier-greaves', 'frontier-gloves']) {
      const granted = await api(bob, `/api/admin/characters/${alice.charId}/items`, {
        templateId,
        rarity: 'common',
        qty: 1,
      });
      assert.equal(granted.status, 200, JSON.stringify(granted.body));
    }
    view = await stateFor(alice);
    const piece = (templateId: string) =>
      view.inventory.items.find((item: any) => item.templateId === templateId && !item.equipped);

    const vest = await api(alice, '/api/inventory/equip', { itemId: piece('frontier-vest').inventoryId });
    assert.equal(vest.status, 200, JSON.stringify(vest.body));
    assert.equal(
      vest.body.state.character.defense,
      bare.character.defense + 6,
      'one piece adds only its own 6 defense',
    );

    const cap = await api(alice, '/api/inventory/equip', { itemId: piece('frontier-cap').inventoryId });
    assert.equal(cap.status, 200, JSON.stringify(cap.body));
    assert.equal(
      cap.body.state.character.defense,
      vest.body.state.character.defense + 4 + 6,
      'the second piece adds its 4 defense and the two-piece set bonus of 6',
    );

    const greaves = await api(alice, '/api/inventory/equip', { itemId: piece('frontier-greaves').inventoryId });
    assert.equal(greaves.status, 200, JSON.stringify(greaves.body));
    assert.equal(
      greaves.body.state.character.maxHp,
      cap.body.state.character.maxHp,
      'three pieces have not reached the four-piece tier',
    );
    assert.equal(
      greaves.body.state.character.defense,
      cap.body.state.character.defense + 5,
      'the third piece adds its 5 defense and no extra tier',
    );

    const gloves = await api(alice, '/api/inventory/equip', { itemId: piece('frontier-gloves').inventoryId });
    assert.equal(gloves.status, 200, JSON.stringify(gloves.body));
    assert.equal(
      gloves.body.state.character.maxHp,
      greaves.body.state.character.maxHp + 40,
      'the fourth piece unlocks the four-piece health bonus',
    );
    assert.equal(
      gloves.body.state.character.defense,
      greaves.body.state.character.defense + 3,
      'the fourth piece adds its own 3 defense',
    );
  });

  // ----------------------------------------------------------- smithing ---
  await t.test('forging equipment advances smithing, not alchemy', async () => {
    const before = await stateFor(alice);
    const smithingBefore = before.character.professions.smithing ?? 0;
    const alchemyBefore = before.character.professions.alchemy ?? 0;

    for (const [templateId, qty] of [
      ['star-metal', 1],
      ['aether-dust', 2],
    ] as [string, number][]) {
      const granted = await api(bob, `/api/admin/characters/${alice.charId}/items`, {
        templateId,
        rarity: 'common',
        qty,
      });
      assert.equal(granted.status, 200, JSON.stringify(granted.body));
    }
    const levelled = await api(bob, `/api/admin/characters/${alice.charId}/xp`, { amount: 20_000 });
    assert.equal(levelled.status, 200, JSON.stringify(levelled.body));

    const crafted = await api(alice, '/api/craft', { recipeId: 'forge-pendant' });
    assert.equal(crafted.status, 200, JSON.stringify(crafted.body));
    assert.equal(crafted.body.state.character.professions.smithing, smithingBefore + 1, 'smithing advanced');
    assert.equal(crafted.body.state.character.professions.alchemy, alchemyBefore, 'alchemy did not move');
    assert.ok(
      crafted.body.state.inventory.items.some((item: any) => item.templateId === 'aether-pendant'),
      'the forged pendant is in the bag',
    );
  });

  t.diagnostic(`item flows exercised for ${alice.name}; database ${DB_PATH}`);
});
