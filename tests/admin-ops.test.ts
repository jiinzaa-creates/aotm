/**
 * End-to-end tests for the operator player manager and live events.
 *
 * One real server, a CLI-granted admin and a real player prove the second half
 * of the admin boundary: account search and detail, exact gold/XP/item grants,
 * role changes with the last-admin guard, account bans that end sessions, forced
 * sign-out, event creation/validation/world scoping, event expiry, and the live
 * effect of a boost on a real kill's rewards. Nothing here trusts the client for
 * a number.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { rollLootTable } from '../server/game/loot.ts';
import { QUEST_BY_ID } from '../server/content/quests.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8825;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-admin-ops-'));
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
    await sleep(150);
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

async function login(username: string): Promise<{ status: number; cookie: string | null; body: any }> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'multiverse-123' }),
  });
  const body = await res.json();
  const cookie = res.headers.getSetCookie?.().find((entry) => entry.startsWith('mv_session=')) ?? null;
  return { status: res.status, cookie: cookie ? cookie.split(';')[0]! : null, body };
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

function moveToDuelRing(charId: string): void {
  const handle = db();
  try {
    handle.prepare("UPDATE characters SET world_id = 'crossroads', location_id = 'duel-ring' WHERE id = ?").run(charId);
  } finally {
    handle.close();
  }
}

interface KillRewards {
  xp: number;
  gold: number;
  items: number;
}

async function killConstruct(client: Client): Promise<KillRewards> {
  const start = await api(client, '/api/combat/start', { enemyId: 'training-construct' });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  let last: any = null;
  for (let round = 0; round < 60; round++) {
    await sleep(120);
    const action = await api(client, '/api/combat/action', { action: 'attack' });
    assert.equal(action.status, 200, JSON.stringify(action.body));
    last = action.body;
    if (last.outcome !== 'ongoing') break;
  }
  assert.equal(last?.outcome, 'victory', `construct not defeated: ${JSON.stringify(last)}`);
  return {
    xp: Number(last.rewards?.xp ?? 0),
    gold: Number(last.rewards?.gold ?? 0),
    items: Array.isArray(last.rewards?.items) ? last.rewards.items.length : 0,
  };
}

test.after(async () => {
  await stopServer();
  rmSync(workDir, { recursive: true, force: true });
});

test('drop events scale loot chance deterministically', () => {
  const entries = [{ templateId: 'aether-dust', chance: 0.5 }];
  for (let i = 0; i < 25; i++) {
    assert.equal(rollLootTable(entries, 0, 2).length, 1, 'a doubled 50% roll becomes certain');
  }
  assert.equal(rollLootTable([{ templateId: 'aether-dust', chance: 0 }], 0, 5).length, 0);
});

test('operators can manage players and run live events', async (t) => {
  await startServer();
  const player = await registerCharacter('raider');
  const admin = await registerCharacter('warden');
  grantAdmin(admin.username);
  moveToDuelRing(player.charId);

  // The whole surface is server-gated, not just hidden in the nav.
  expectError(await api(player, '/api/admin/players'), 403, 'admin_required', 'player list');
  expectError(await api(player, '/api/admin/events'), 403, 'admin_required', 'player events');
  expectError(await api(player, '/api/admin/alerts'), 403, 'admin_required', 'player alerts');
  expectError(
    await api(player, `/api/admin/characters/${player.charId}/gold`, { amount: 100 }),
    403,
    'admin_required',
    'player gold grant',
  );
  expectError(
    await api(player, `/api/admin/characters/${player.charId}/customization`),
    403,
    'admin_required',
    'player sheet read',
  );
  expectError(
    await api(player, '/api/admin/events', { kind: 'xp', label: 'Nope', multiplier: 2, durationMinutes: 60 }),
    403,
    'admin_required',
    'player event create',
  );

  // Search finds the account by username and by character name.
  const listed = await api(admin, `/api/admin/players?query=${encodeURIComponent(player.username)}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const summary = listed.body.players.find((entry: any) => entry.username === player.username);
  assert.ok(summary, 'account is listed');
  assert.equal(summary.role, 'player');
  assert.equal(summary.characterCount, 1);
  assert.equal(summary.banned, false);
  const byCharName = await api(admin, `/api/admin/players?query=${encodeURIComponent(player.name)}`);
  assert.equal(
    byCharName.body.players.some((entry: any) => entry.username === player.username),
    true,
  );

  const detail = await api(admin, `/api/admin/players/${summary.userId}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.player.characters.length, 1);
  assert.equal(detail.body.player.characters[0].id, player.charId);
  assert.equal(detail.body.player.characters[0].online, false);
  const startGold = detail.body.player.characters[0].gold;
  const startXp = detail.body.player.characters[0].xp;

  // Gold grants are exact, audited, and clamp at zero.
  const granted = await api(admin, `/api/admin/characters/${player.charId}/gold`, { amount: 500 });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal(granted.body.result.after, startGold + 500);
  assert.equal(granted.body.result.delta, 500);
  const clamped = await api(admin, `/api/admin/characters/${player.charId}/gold`, { amount: -1_000_000 });
  assert.equal(clamped.status, 200, JSON.stringify(clamped.body));
  assert.equal(clamped.body.result.after, 0);
  assert.equal(clamped.body.result.delta, -(startGold + 500));
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/gold`, { amount: 0 }),
    400,
    'bad_gold_amount',
    'zero gold',
  );
  // There is no 1,000,000 ceiling on an operator adjustment any more.
  const bigGold = await api(admin, `/api/admin/characters/${player.charId}/gold`, { amount: 1_500_000 });
  assert.equal(bigGold.status, 200, JSON.stringify(bigGold.body));
  assert.equal(bigGold.body.result.delta, 1_500_000);
  assert.equal(bigGold.body.result.after, 1_500_000);

  // Experience is exact: the admin number is not touched by talents or events.
  const xpGrant = await api(admin, `/api/admin/characters/${player.charId}/xp`, { amount: 10 });
  assert.equal(xpGrant.status, 200, JSON.stringify(xpGrant.body));
  assert.equal(xpGrant.body.result.levelBefore, 1);
  const afterXp = await api(admin, `/api/admin/players/${summary.userId}`);
  assert.equal(afterXp.body.player.characters[0].xp, startXp + 10);
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/xp`, { amount: -5 }),
    400,
    'invalid_input',
    'negative xp',
  );

  // Items are generated server-side at the chosen rarity and land in the bag.
  const itemGrant = await api(admin, `/api/admin/characters/${player.charId}/items`, {
    templateId: 'frontier-cap',
    rarity: 'epic',
    qty: 1,
  });
  assert.equal(itemGrant.status, 200, JSON.stringify(itemGrant.body));
  assert.equal(itemGrant.body.result.rarity, 'epic');
  const playerState = await api(player, '/api/state');
  const cap = playerState.body.inventory.items.find((item: any) => item.templateId === 'frontier-cap');
  assert.ok(cap, 'granted item is in the inventory');
  assert.equal(cap.rarity, 'epic');
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/items`, {
      templateId: 'not-a-real-item',
      rarity: 'epic',
      qty: 1,
    }),
    404,
    'item_not_found',
    'unknown item',
  );
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/items`, {
      templateId: 'frontier-cap',
      rarity: 'impossible',
      qty: 1,
    }),
    400,
    'bad_rarity',
    'unknown rarity',
  );
  // A stackable grant is not capped at 99 units.
  const bigStack = await api(admin, `/api/admin/characters/${player.charId}/items`, {
    templateId: 'minor-potion',
    rarity: 'common',
    qty: 250,
  });
  assert.equal(bigStack.status, 200, JSON.stringify(bigStack.body));
  assert.equal(bigStack.body.result.qty, 250);
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/items`, {
      templateId: 'minor-potion',
      rarity: 'common',
      qty: 0,
    }),
    400,
    'invalid_input',
    'zero quantity',
  );

  // The character editor reads the sheet and the authored catalogs in one call.
  const sheet = await api(admin, `/api/admin/characters/${player.charId}/customization`);
  assert.equal(sheet.status, 200, JSON.stringify(sheet.body));
  assert.equal(sheet.body.customization.species, 'vaelin');
  assert.equal(sheet.body.customization.catalog.species.length >= 10, true);
  assert.equal(sheet.body.customization.catalog.talents.length, 5);
  assert.equal(sheet.body.customization.catalog.bloodlines.length >= 5, true);
  assert.equal(sheet.body.customization.abilities.length >= 30, true);
  assert.equal(sheet.body.customization.catalog.attributes.length, 10);

  // Fate is rolled at creation, so aim every fate field at a value this character
  // does not already have — otherwise the patch legitimately reports no change.
  const catalog = sheet.body.customization.catalog;
  const other = (current: string, options: { id: string }[]): string =>
    options.find((option) => option.id !== current)?.id ?? current;
  const targetTalent = other(sheet.body.customization.talent, catalog.talents);
  const targetPhysique = other(sheet.body.customization.physique, catalog.physiques);
  const targetBloodline = other(sheet.body.customization.bloodline, catalog.bloodlines);
  const targetPotential = sheet.body.customization.potential === 1.35 ? 1.4 : 1.35;
  const talentName = catalog.talents.find((entry: any) => entry.id === targetTalent)?.name;
  const bloodlineName = catalog.bloodlines.find((entry: any) => entry.id === targetBloodline)?.name;

  // Race, fate, level, every attribute and the social sheet are all editable.
  const renamed = `${player.name} Jr`;
  const shaped = await api(admin, `/api/admin/characters/${player.charId}/customization`, {
    name: renamed,
    species: 'sylvan',
    origin: 'chakra-vale',
    background: 'hunter-initiate',
    alignment: 'chaos',
    talent: targetTalent,
    physique: targetPhysique,
    bloodline: targetBloodline,
    potential: targetPotential,
    level: 12,
    xp: 0,
    attrs: { str: 9, dex: 30, agi: 22, vit: 12, int: 11, wis: 14, per: 35, cha: 8, wil: 16, end: 13 },
    skillPoints: 4,
    attributePoints: 7,
    prestige: 250,
    professions: { gathering: 12, smithing: 5, alchemy: 3 },
    titles: ['Operator Test'],
    faction: 'wardens-of-the-hedge',
    factionRep: 350,
  });
  assert.equal(shaped.status, 200, JSON.stringify(shaped.body));
  for (const field of [
    'name',
    'species',
    'origin',
    'background',
    'alignment',
    'talent',
    'physique',
    'bloodline',
    'potential',
    'level',
    'attributes',
    'skill points',
    'attribute points',
    'prestige',
    'professions',
    'titles',
    'faction',
    'faction standing',
  ]) {
    assert.ok(shaped.body.changes.includes(field), `missing change ${field}`);
  }
  assert.equal(shaped.body.customization.factionRank, 2, 'rank follows reputation');

  const customised = await api(player, '/api/state');
  assert.equal(customised.status, 200, JSON.stringify(customised.body));
  assert.equal(customised.body.character.name, renamed);
  assert.equal(customised.body.character.species, 'sylvan');
  assert.equal(customised.body.character.speciesName, 'Sylvan');
  assert.equal(customised.body.character.talent.name, talentName);
  assert.equal(customised.body.character.bloodline.name, bloodlineName);
  assert.equal(customised.body.character.level, 12);
  assert.equal(customised.body.character.xp, 0);
  assert.ok(customised.body.character.attrs.dex >= 30, 'attribute edit is live');
  assert.equal(customised.body.character.professions.gathering, 12);
  assert.equal(customised.body.character.prestige, 250);
  assert.equal(customised.body.character.titles.includes('Operator Test'), true);
  assert.ok(customised.body.character.power > 0, 'power is recomputed');

  // Anything outside the authored catalogs or the level curve is refused.
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/customization`, { species: 'not-a-race' }),
    400,
    'bad_species',
    'unknown species',
  );
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/customization`, { talent: 'not-a-talent' }),
    400,
    'bad_talent',
    'unknown talent',
  );
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/customization`, { level: 3, xp: 999_999 }),
    400,
    'xp_out_of_range',
    'xp above level',
  );
  // Attributes above 99 are written as sent; only the whole-number floor remains.
  const bigAttr = await api(admin, `/api/admin/characters/${player.charId}/customization`, { attrs: { str: 500 } });
  assert.equal(bigAttr.status, 200, JSON.stringify(bigAttr.body));
  assert.equal(bigAttr.body.customization.attrs.str, 500);
  assert.equal((await api(player, '/api/state')).body.character.attrs.str, 500);
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/customization`, { attrs: { str: 0 } }),
    400,
    'invalid_input',
    'attribute below one',
  );
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/customization`, { faction: 'not-a-faction' }),
    400,
    'bad_faction',
    'unknown faction',
  );

  // Arts can be granted, mastered and removed without spending skill points.
  const learned = await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
    abilityId: 'emberbolt',
    action: 'learn',
    mastery: 7,
  });
  assert.equal(learned.status, 200, JSON.stringify(learned.body));
  assert.equal(learned.body.result.learned, true);
  assert.equal(learned.body.result.mastery, 7);
  const known = await api(player, '/api/state');
  const emberbolt = known.body.abilities.known.find((entry: any) => entry.id === 'emberbolt');
  assert.ok(emberbolt, 'granted art is known');
  assert.equal(emberbolt.mastery, 7);

  const masteryReset = await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
    abilityId: 'emberbolt',
    action: 'learn',
    mastery: 2,
  });
  assert.equal(masteryReset.status, 200, JSON.stringify(masteryReset.body));
  assert.equal(masteryReset.body.result.mastery, 2);

  const forgotten = await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
    abilityId: 'emberbolt',
    action: 'forget',
  });
  assert.equal(forgotten.status, 200, JSON.stringify(forgotten.body));
  assert.equal(forgotten.body.result.learned, false);
  const without = await api(player, '/api/state');
  assert.equal(
    without.body.abilities.known.some((entry: any) => entry.id === 'emberbolt'),
    false,
    'forgotten art is gone',
  );
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
      abilityId: 'not-an-art',
      action: 'learn',
    }),
    404,
    'ability_not_found',
    'unknown art',
  );
  // Mastery has no ceiling; a negative value is still refused.
  const bigMastery = await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
    abilityId: 'emberbolt',
    action: 'learn',
    mastery: 25,
  });
  assert.equal(bigMastery.status, 200, JSON.stringify(bigMastery.body));
  assert.equal(bigMastery.body.result.mastery, 25);
  expectError(
    await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
      abilityId: 'emberbolt',
      action: 'learn',
      mastery: -1,
    }),
    400,
    'invalid_input',
    'negative mastery',
  );
  await api(admin, `/api/admin/characters/${player.charId}/abilities`, {
    abilityId: 'emberbolt',
    action: 'forget',
  });

  // The last admin cannot demote themselves; a second admin can be demoted.
  const adminSummary = (await api(admin, `/api/admin/players?query=${encodeURIComponent(admin.username)}`)).body
    .players[0];
  expectError(
    await api(admin, `/api/admin/players/${adminSummary.userId}/role`, { role: 'player' }),
    409,
    'last_admin',
    'last admin demotion',
  );
  const promoted = await api(admin, `/api/admin/players/${summary.userId}/role`, { role: 'admin' });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  assert.equal((await api(player, '/api/me')).body.user.role, 'admin');
  const demoted = await api(admin, `/api/admin/players/${summary.userId}/role`, { role: 'player' });
  assert.equal(demoted.status, 200);
  assert.equal((await api(player, '/api/me')).body.user.role, 'player');

  // Live events: validation, scheduling, world scope and the player banner.
  expectError(
    await api(admin, '/api/admin/events', {
      kind: 'xp',
      label: 'Too weak',
      multiplier: 1,
      durationMinutes: 60,
    }),
    400,
    'invalid_input',
    'multiplier below the floor',
  );
  // Neither the stored multiplier nor the window is capped at creation; only the
  // applied reward channel is capped (Batch 33, ×3). This one is scheduled far
  // ahead and ended at once, so it cannot touch a reward test.
  const bigEvent = await api(admin, '/api/admin/events', {
    kind: 'xp',
    label: 'Very strong boost',
    multiplier: 50,
    durationMinutes: 20_000,
    startsInMinutes: 20_000,
  });
  assert.equal(bigEvent.status, 200, JSON.stringify(bigEvent.body));
  assert.equal(bigEvent.body.event.multiplier, 50);
  assert.equal(bigEvent.body.event.status, 'scheduled');
  const endedBig = await api(admin, `/api/admin/events/${bigEvent.body.event.id}/end`, {});
  assert.equal(endedBig.status, 200, JSON.stringify(endedBig.body));
  expectError(
    await api(admin, '/api/admin/events', { kind: 'xp', label: 'Too short', multiplier: 2, durationMinutes: 1 }),
    400,
    'invalid_input',
    'out-of-range duration',
  );
  expectError(
    await api(admin, `/api/admin/players/${summary.userId}/ban`, { reason: 'ab' }),
    400,
    'invalid_input',
    'reason too short',
  );

  const scheduled = await api(admin, '/api/admin/events', {
    kind: 'gold',
    label: 'Later gold',
    multiplier: 2,
    durationMinutes: 60,
    startsInMinutes: 120,
  });
  assert.equal(scheduled.status, 200, JSON.stringify(scheduled.body));
  assert.equal(scheduled.body.event.status, 'scheduled');
  const scoped = await api(admin, '/api/admin/events', {
    kind: 'gold',
    label: 'Frontier gold',
    multiplier: 2,
    durationMinutes: 60,
    worldId: 'verdant-frontier',
  });
  assert.equal(scoped.status, 200, JSON.stringify(scoped.body));
  assert.equal(scoped.body.event.worldName, 'Verdant Frontier');
  const playerSeesScheduled = await api(player, '/api/state');
  assert.equal(
    playerSeesScheduled.body.events.filter((event: any) => event.source === 'operator').length,
    0,
    'scheduled and other-world operator events are not live for this player',
  );
  const endedScoped = await api(admin, `/api/admin/events/${scoped.body.event.id}/end`, {});
  assert.equal(endedScoped.status, 200, JSON.stringify(endedScoped.body));
  assert.equal(endedScoped.body.event.status, 'ended');

  // The published rotation can put a multiplier on this world today. End its
  // live windows through the operator API, which reloads the server's event
  // cache, so the operator events under test are the only multipliers on the
  // measurement.
  const overview = await api(admin, '/api/admin/events');
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  for (const event of overview.body.active as any[]) {
    if (event.source !== 'rotation') continue;
    const ended = await api(admin, `/api/admin/events/${event.id}/end`, {});
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
  }

  // Measure one clean kill, then double XP and gold and measure another.
  const plainKill = await killConstruct(player);
  assert.ok(plainKill.xp > 0 && plainKill.gold > 0, JSON.stringify(plainKill));
  const xpEvent = await api(admin, '/api/admin/events', {
    kind: 'xp',
    label: 'Double experience',
    multiplier: 2,
    durationMinutes: 30,
  });
  assert.equal(xpEvent.status, 200, JSON.stringify(xpEvent.body));
  assert.equal(xpEvent.body.event.status, 'active');
  const goldEvent = await api(admin, '/api/admin/events', {
    kind: 'gold',
    label: 'Double gold',
    multiplier: 2,
    durationMinutes: 30,
  });
  assert.equal(goldEvent.status, 200, JSON.stringify(goldEvent.body));

  const liveState = await api(player, '/api/state');
  const liveLabels = liveState.body.events
    .filter((event: any) => event.source === 'operator')
    .map((event: any) => event.label);
  assert.deepEqual(liveLabels.sort(), ['Double experience', 'Double gold']);
  assert.equal(
    liveState.body.events.every((event: any) => event.remainingMs > 0),
    true,
  );

  const boostedKill = await killConstruct(player);
  assert.equal(boostedKill.gold, plainKill.gold * 2, 'combat gold is doubled');
  assert.ok(
    Math.abs(boostedKill.xp - plainKill.xp * 2) <= 1,
    `experience is doubled (plain ${plainKill.xp}, boosted ${boostedKill.xp})`,
  );

  // Ending an event removes it from the banner and from the reward path.
  const endedXp = await api(admin, `/api/admin/events/${xpEvent.body.event.id}/end`, {});
  assert.equal(endedXp.status, 200);
  expectError(
    await api(admin, `/api/admin/events/${xpEvent.body.event.id}/end`, {}),
    400,
    'event_already_ended',
    'double end',
  );
  const afterEnd = await api(player, '/api/state');
  assert.deepEqual(
    afterEnd.body.events.filter((event: any) => event.source === 'operator').map((event: any) => event.label),
    ['Double gold'],
  );

  const adminEvents = await api(admin, '/api/admin/events');
  assert.equal(adminEvents.status, 200);
  assert.equal(adminEvents.body.events.length >= 4, true);
  assert.equal(adminEvents.body.active.filter((event: any) => event.source === 'operator').length, 1);
  assert.deepEqual(
    adminEvents.body.kinds.map((entry: any) => entry.kind),
    ['xp', 'gold', 'drops', 'war', 'quest'],
  );

  // Quest gold has its own channel. "Double gold" (combat) is still live here
  // and must not touch a turn-in; a quest event doubles the same reward.
  const seedCompleteQuest = (questId: string): void => {
    const handle = db();
    const def = QUEST_BY_ID.get(questId);
    const progress = Object.fromEntries((def?.objectives ?? []).map((objective) => [objective.id, objective.count]));
    handle
      .prepare(
        `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
         VALUES (?, ?, ?, 'complete', ?, ?, ?)`,
      )
      .run(
        `q-${questId}-${Math.random().toString(36).slice(2, 8)}`,
        player.charId,
        questId,
        JSON.stringify(progress),
        Date.now(),
        Date.now(),
      );
    handle.close();
  };

  seedCompleteQuest('hedge-patrol');
  const goldBeforeBareClaim = (await api(player, '/api/state')).body.character.gold;
  const bareClaim = await api(player, '/api/quests/claim', { questId: 'hedge-patrol' });
  assert.equal(bareClaim.status, 200, JSON.stringify(bareClaim.body));
  assert.equal(bareClaim.body.rewards.gold, 70, 'combat gold does not reach a quest payout');
  assert.equal(bareClaim.body.state.character.gold, goldBeforeBareClaim + 70);
  assert.match(bareClaim.body.message, /\+70 gold/);

  const questEvent = await api(admin, '/api/admin/events', {
    kind: 'quest',
    label: 'Double quest gold',
    multiplier: 2,
    durationMinutes: 30,
  });
  assert.equal(questEvent.status, 200, JSON.stringify(questEvent.body));
  const questBanner = await api(player, '/api/state');
  assert.ok(
    questBanner.body.events.some((event: any) => event.kind === 'quest' && event.multiplier === 2),
    'the quest event is visible to the player',
  );

  seedCompleteQuest('hollow-ledger');
  const goldBeforeBoostedClaim = questBanner.body.character.gold;
  const boostedClaim = await api(player, '/api/quests/claim', { questId: 'hollow-ledger' });
  assert.equal(boostedClaim.status, 200, JSON.stringify(boostedClaim.body));
  assert.equal(boostedClaim.body.rewards.gold, 280, '140 quest gold is doubled');
  assert.equal(boostedClaim.body.state.character.gold, goldBeforeBoostedClaim + 280);
  const endedQuest = await api(admin, `/api/admin/events/${questEvent.body.event.id}/end`, {});
  assert.equal(endedQuest.status, 200, JSON.stringify(endedQuest.body));

  // Every operator action so far is in the audit feed.
  const activity = await api(admin, '/api/admin/players');
  const events = activity.body.activity.map((entry: any) => entry.event);
  for (const expected of [
    'admin_player_gold',
    'admin_player_xp',
    'admin_player_item',
    'admin_player_role',
    'event_created',
    'event_ended',
  ]) {
    assert.ok(events.includes(expected), `missing audit event ${expected}`);
  }

  // The alert rules read the same trail. Normal operations stay below every
  // threshold, but the operator can see the rules and the window.
  const alertFeed = await api(admin, '/api/admin/alerts?window=60');
  assert.equal(alertFeed.status, 200, JSON.stringify(alertFeed.body));
  assert.equal(alertFeed.body.windowMinutes, 60);
  assert.ok(Array.isArray(alertFeed.body.alerts));
  assert.ok(alertFeed.body.rules.some((rule: any) => rule.rule === 'admin_role_changes'));
  assert.ok(alertFeed.body.rules.some((rule: any) => rule.event === 'auth_failed'));

  // The beta report shares the admin boundary and reports counts, not accounts.
  expectError(await api(player, '/api/admin/beta'), 403, 'admin_required', 'player beta report');
  const betaReport = await api(admin, '/api/admin/beta?days=0');
  assert.equal(betaReport.status, 200, JSON.stringify(betaReport.body));
  assert.equal(betaReport.body.windowDays, 1, 'the window clamps from below');
  assert.equal(betaReport.body.funnel.length, 7);
  assert.equal(betaReport.body.funnel[0].step, 'account_created');
  assert.ok(betaReport.body.funnel[0].users >= 2, 'the accounts made by this suite are counted');
  assert.equal(betaReport.body.balance.levels.length, 6);
  assert.equal(typeof betaReport.body.telemetry.events, 'number');

  // Sign-out ends the account's sessions without banning it.
  const freshLogin = await login(player.username);
  assert.equal(freshLogin.status, 200, JSON.stringify(freshLogin.body));
  const beforeSignOut = await api({ ...player, cookie: freshLogin.cookie! }, '/api/me');
  assert.equal(beforeSignOut.status, 200);
  const signOut = await api(admin, `/api/admin/players/${summary.userId}/signout`, {});
  assert.equal(signOut.status, 200, JSON.stringify(signOut.body));
  assert.ok(signOut.body.result.sessionsEnded >= 1);
  const afterSignOut = await api({ ...player, cookie: freshLogin.cookie! }, '/api/me');
  assert.equal(afterSignOut.status, 401);

  // Bans are account-wide: login is refused, existing cookies stop resolving.
  expectError(
    await api(admin, `/api/admin/players/${adminSummary.userId}/ban`, { reason: 'self test' }),
    409,
    'cannot_ban_self',
    'self ban',
  );
  const relogin = await login(player.username);
  assert.equal(relogin.status, 200);
  const banned = await api(admin, `/api/admin/players/${summary.userId}/ban`, {
    reason: 'exploit testing',
    hours: 48,
  });
  assert.equal(banned.status, 200, JSON.stringify(banned.body));
  assert.equal(banned.body.player.user.banned, true);
  assert.equal(banned.body.result.permanent, false);
  expectError(await api({ ...player, cookie: relogin.cookie! }, '/api/me'), 401, 'unauthenticated', 'banned cookie');
  const bannedLogin = await login(player.username);
  assert.equal(bannedLogin.status, 403);
  assert.equal(bannedLogin.body.error.code, 'account_banned');
  const bannedList = await api(admin, `/api/admin/players?query=${encodeURIComponent(player.username)}`);
  assert.equal(bannedList.body.players[0].banned, true);

  // A banned admin is refused only after demotion; nothing can lock every admin out.
  const promotedAgain = await api(admin, `/api/admin/players/${summary.userId}/role`, { role: 'admin' });
  assert.equal(promotedAgain.status, 200);
  expectError(
    await api(admin, `/api/admin/players/${summary.userId}/ban`, { reason: 'admin target' }),
    409,
    'cannot_ban_admin',
    'admin target',
  );
  await api(admin, `/api/admin/players/${summary.userId}/role`, { role: 'player' });

  const unbanned = await api(admin, `/api/admin/players/${summary.userId}/unban`, {});
  assert.equal(unbanned.status, 200, JSON.stringify(unbanned.body));
  assert.equal(unbanned.body.player.user.banned, false);
  const backIn = await login(player.username);
  assert.equal(backIn.status, 200, JSON.stringify(backIn.body));

  // A restart keeps the schedule, the bans and the audit trail.
  await stopServer();
  await startServer();
  const restarted = await api(admin, '/api/admin/events');
  assert.equal(restarted.status, 200);
  const gold = restarted.body.events.find((event: any) => event.label === 'Double gold');
  assert.ok(gold, 'running event survived the restart');
  assert.equal(gold.status, 'active');
  const restartedPlayer = await login(player.username);
  assert.equal(restartedPlayer.status, 200);
  const restartState = await api({ ...player, cookie: restartedPlayer.cookie! }, '/api/state');
  assert.equal(
    restartState.body.events.some((event: any) => event.label === 'Double gold'),
    true,
  );
  const restartActivity = await api(admin, '/api/admin/players');
  assert.ok(restartActivity.body.activity.some((entry: any) => entry.event === 'admin_player_ban'));
  assert.ok(restartActivity.body.activity.some((entry: any) => entry.event === 'admin_player_profile'));
  assert.ok(restartActivity.body.activity.some((entry: any) => entry.event === 'admin_player_ability'));
  const restartSheet = await api(admin, `/api/admin/characters/${player.charId}/customization`);
  assert.equal(restartSheet.status, 200, JSON.stringify(restartSheet.body));
  assert.equal(restartSheet.body.customization.species, 'sylvan');
  assert.equal(restartSheet.body.customization.talent, targetTalent);
  assert.equal(restartSheet.body.customization.level, 12);
  assert.equal(restartSheet.body.customization.attrs.per, 35);

  // The operator sheet keeps no numeric ceilings either: level above 100, point
  // pools above 9,999, profession ranks above 999, potential above 3 and
  // reputation above 100,000 all save exactly as typed.
  const bigSheet = await api(admin, `/api/admin/characters/${player.charId}/customization`, {
    level: 150,
    xp: 0,
    potential: 4.5,
    skillPoints: 20_000,
    attributePoints: 25_000,
    prestige: 2_000_000_000,
    professions: { gathering: 5_000 },
    faction: 'wardens-of-the-hedge',
    factionRep: 250_000,
  });
  assert.equal(bigSheet.status, 200, JSON.stringify(bigSheet.body));
  const big = bigSheet.body.customization;
  assert.equal(big.level, 150);
  assert.equal(big.potential, 4.5);
  assert.equal(big.skillPoints, 20_000);
  assert.equal(big.attributePoints, 25_000);
  assert.equal(big.prestige, 2_000_000_000);
  assert.equal(big.professions.gathering, 5_000);
  assert.equal(big.factionRep, 250_000);

  t.diagnostic(`operator tools exercised on ${player.name}; database ${DB_PATH}`);
});
