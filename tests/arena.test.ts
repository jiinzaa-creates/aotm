/**
 * End-to-end tests for milestone 21: PvP and arenas.
 *
 * Five real accounts talk to a real server over HTTP and sockets. The
 * assertions are about what a player can observe and what the database
 * guarantees: a defense team is a server snapshot, an asynchronous bout always
 * has an opponent, live actions stay hidden until both are in, timers resolve
 * or forfeit, repeat pairs stop paying, rewards are paid once, and ratings and
 * matches survive a restart.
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
const PORT = 8818;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-arena-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let log = '';

interface Client {
  cookie: string;
  charId: string;
  name: string;
  userId: string;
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

async function arena(client: Client): Promise<any> {
  const res = await api(client, '/api/arena');
  assert.equal(res.status, 200, `arena ${client.name}: ${JSON.stringify(res.body)}`);
  return res.body.arena;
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
  return { cookie, charId: payload.state.character.id, name, userId: payload.state.character.userId ?? '' };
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

function userId(charId: string): string {
  const handle = db();
  const row = handle.prepare('SELECT user_id FROM characters WHERE id = ?').get(charId) as { user_id: string };
  handle.close();
  return row.user_id;
}

function setDeadlinePast(matchId: string): void {
  const handle = db();
  handle.prepare('UPDATE pvp_matches SET turn_deadline = ? WHERE id = ?').run(Date.now() - 1, matchId);
  handle.close();
}

function pairCount(charA: string, charB: string): number {
  const [lo, hi] = charA < charB ? [charA, charB] : [charB, charA];
  const handle = db();
  const row = handle
    .prepare('SELECT rated_matches FROM pvp_pair_history WHERE char_lo = ? AND char_hi = ? ORDER BY last_match_at DESC')
    .get(lo, hi) as { rated_matches: number } | undefined;
  handle.close();
  return row?.rated_matches ?? 0;
}

async function poll<T>(fn: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 10_000): Promise<T | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (done(value)) return value;
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  return null;
}

/** Fight an async bout to its end with basic attacks (the AI answers each round). */
async function finishAsync(client: Client, matchId: string): Promise<any> {
  for (let round = 0; round < 60; round++) {
    const res = await api(client, '/api/arena/action', { matchId, action: 'attack' });
    if (res.status === 409 && res.body?.error?.code === 'no_match') {
      throw new Error(`async match vanished: ${JSON.stringify(res.body)}`);
    }
    assert.equal(res.status, 200, `async action: ${JSON.stringify(res.body)}`);
    if (res.body.match.status !== 'active') return res.body.match;
    await new Promise((pause) => setTimeout(pause, 90));
  }
  throw new Error('async match did not finish within 60 attacks');
}

test('the arena is server-authoritative and seasonal', async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const alice = await registerCharacter('Alice');
  const brin = await registerCharacter('Brin');
  const cass = await registerCharacter('Cass');
  const dain = await registerCharacter('Dain');
  const eve = await registerCharacter('Eve');
  const fay = await registerCharacter('Fay');
  alice.userId = userId(alice.charId);
  brin.userId = userId(brin.charId);
  cass.userId = userId(cass.charId);
  dain.userId = userId(dain.charId);
  eve.userId = userId(eve.charId);

  await t.test('a defense team is a server snapshot, not a client number', async () => {
    const missing = await arena(alice);
    assert.equal(missing.defense, null);
    assert.equal(missing.rating, 1000);
    assert.equal(missing.bracket.id, 'silver', '1000 starts in Silver');
    assert.equal(missing.wins, 0);
    assert.equal(missing.activeMatch, null);

    const set = await api(brin, '/api/arena/defense', { tactics: 'aggressive', power: 999999 });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.ok(set.body.arena.defense.power > 0);
    assert.equal(set.body.arena.defense.tactics, 'aggressive');
    assert.notEqual(set.body.arena.defense.power, 999999, 'a client-supplied power is ignored');
    assert.equal(set.body.arena.defense.version, 1);

    const tactics = await api(brin, '/api/arena/defense', { tactics: 'balanced' });
    assert.equal(tactics.status, 200);
    assert.equal(tactics.body.arena.defense.tactics, 'balanced');
    assert.equal(tactics.body.arena.defense.version, 1, 'saving tactics without a refresh keeps the snapshot');

    expectError(
      await api(brin, '/api/arena/defense', { tactics: 'berserk' }),
      400,
      'invalid_input',
      'an invented tactic is refused',
    );
  });

  await t.test('an asynchronous challenge fights the stored defense', async () => {
    const started = await api(alice, '/api/arena/async', {});
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const match = started.body.match;
    assert.equal(match.mode, 'async');
    assert.equal(match.opponent.name, brin.name);
    assert.equal(match.status, 'active');
    assert.equal(match.round, 0);
    assert.equal(match.you.hp, match.you.maxHp);
    assert.ok(match.you.abilities.length >= 0);

    const second = await api(alice, '/api/arena/async', {});
    expectError(second, 409, 'match_active', 'one match at a time');

    const finished = await finishAsync(alice, match.id);
    assert.ok(finished.status === 'finished' || finished.status === 'forfeit');
    assert.ok(finished.ratingDelta !== 0, 'a rated bout moves the rating');
    assert.ok(finished.note);

    const aliceView = await arena(alice);
    assert.equal(aliceView.activeMatch, null);
    assert.equal(aliceView.history[0].id, match.id);
    assert.ok(aliceView.rank !== null);
    assert.notEqual(aliceView.rating, 1000);

    const brinView = await arena(brin);
    const mirrored = brinView.history.find((entry: any) => entry.id === match.id);
    assert.ok(mirrored, 'the defender sees the bout in their history');
    assert.equal(mirrored.result, finished.outcome === 'victory' ? 'loss' : 'win');
    assert.equal(mirrored.ratingDelta, -finished.ratingDelta);
  });

  await t.test('a potion at full health is refused without consuming it or the round', async () => {
    const gale = await registerCharacter('Gale');
    const hale = await registerCharacter('Hale');
    const defense = await api(hale, '/api/arena/defense', { tactics: 'balanced' });
    assert.equal(defense.status, 200, JSON.stringify(defense.body));
    const started = await api(gale, '/api/arena/async', {});
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const match = started.body.match;
    assert.equal(match.you.hp, match.you.maxHp, 'the challenger starts at full health');

    const view = (await api(gale, '/api/state')).body;
    const potion = view.inventory.items.find((item: any) => item.kind === 'consumable' && item.effect?.heal);
    assert.ok(potion, 'the starting kit carries a healing draught');
    const refused = await api(gale, '/api/arena/action', {
      matchId: match.id,
      action: 'item',
      itemId: potion.inventoryId,
    });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'no_effect', 'the full-health refusal is named');

    const after = (await api(gale, '/api/state')).body;
    const held = after.inventory.items.find((item: any) => item.inventoryId === potion.inventoryId);
    assert.equal(held?.qty, potion.qty, 'the draught was not consumed');
    const still = await arena(gale);
    assert.equal(still.activeMatch.round, match.round, 'the round did not advance');
    assert.equal(still.activeMatch.you.hp, still.activeMatch.you.maxHp, 'nothing was healed from a full pool');

    await api(gale, '/api/arena/forfeit', { matchId: match.id });

    // Remove the extra defense team so later bouts still pair against the
    // opponent the rest of the suite expects.
    const cleanup = db();
    cleanup.prepare('DELETE FROM pvp_defense_teams WHERE char_id = ?').run(hale.charId);
    cleanup
      .prepare('DELETE FROM pvp_matches WHERE attacker_char_id = ? OR defender_char_id = ?')
      .run(gale.charId, gale.charId);
    cleanup.close();
  });

  await t.test('repeated pairs lose value and the fifth bout pays nothing', async () => {
    for (let bout = 2; bout <= 4; bout++) {
      const started = await api(alice, '/api/arena/async', {});
      assert.equal(started.status, 200, JSON.stringify(started.body));
      const finished = await finishAsync(alice, started.body.match.id);
      assert.ok(finished.ratingDelta !== 0, `bout ${bout} is still rated`);
      if (bout >= 3) {
        assert.ok(Math.abs(finished.ratingDelta) <= 14, `bout ${bout} is partial value, got ${finished.ratingDelta}`);
      }
    }
    assert.equal(pairCount(alice.charId, brin.charId), 4, 'four pair encounters recorded');
    const fourth = (await arena(alice)).history[0];
    assert.equal(fourth.rated, true, 'the fourth encounter is still rated at partial value');

    const fifth = await api(alice, '/api/arena/async', {});
    assert.equal(fifth.status, 200, JSON.stringify(fifth.body));
    const before = (await api(alice, '/api/state')).body.character.gold;
    const finished = await finishAsync(alice, fifth.body.match.id);
    const after = (await api(alice, '/api/state')).body.character.gold;
    assert.equal(finished.ratingDelta, 0);
    assert.equal(after, before, 'the fifth bout in the window pays nothing');
    assert.equal((await arena(alice)).history[0].rated, false);
    assert.equal(pairCount(alice.charId, brin.charId), 4, 'an unrated bout does not count toward the pair limit');
  });

  await t.test('the daily rated-defense cap makes later defenses unrated', async () => {
    const view = await arena(brin);
    const season = view.season;
    const now = Date.now();
    const handle = db();
    handle.prepare('UPDATE characters SET level = 50, attr_json = ? WHERE id = ?').run(
      JSON.stringify({
        str: 120,
        dex: 120,
        agi: 120,
        vit: 120,
        int: 120,
        wis: 120,
        per: 120,
        cha: 120,
        wil: 120,
        end: 120,
      }),
      fay.charId,
    );
    // Four rated defenses already happened in the pair test; one more reaches
    // the cap, so the next defensive loss must be unrated.
    handle
      .prepare(
        `INSERT INTO pvp_matches
           (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating,
            seed, state_json, winner_char_id, rated, created_at, started_at, last_action_at, turn_deadline, finished_at)
         VALUES ('cap-fixture', ?, 'async', 'finished', ?, ?, 1000, 1000, 'seed', '{}', ?, 1, ?, ?, ?, ?, ?)`,
      )
      .run(season, cass.charId, brin.charId, cass.charId, now - 5000, now - 5000, now - 5000, now, now);
    handle.close();
    assert.ok((await arena(brin)).defensesToday >= 5);

    const started = await api(fay, '/api/arena/async', {});
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const finished = await finishAsync(fay, started.body.match.id);
    assert.equal(finished.outcome, 'victory', 'the prepared challenger wins');
    assert.equal(finished.ratingDelta, 0, 'the capped defense is unrated');
    assert.match(
      finished.log.map((entry: any) => entry.text).join(' '),
      /daily rated-defense/i,
      'the result explains why it was unrated',
    );
    assert.equal((await arena(fay)).history[0].rated, false);
  });

  await t.test('live actions stay hidden until both fighters are in', async () => {
    await api(dain, '/api/arena/queue', {});
    const joined = await api(eve, '/api/arena/queue', {});
    assert.equal(joined.status, 200);

    const found = await poll(
      async () => ({ dain: await arena(dain), eve: await arena(eve) }),
      (value) => Boolean(value.dain.activeMatch || value.eve.activeMatch),
      8000,
    );
    assert.ok(found, 'the queue paired both fighters');
    const matchDain = found!.dain.activeMatch ?? found!.eve.activeMatch;
    const matchEve = found!.eve.activeMatch ?? found!.dain.activeMatch;
    assert.equal(matchDain.id, matchEve.id);
    assert.equal(matchDain.mode, 'live');

    const first = await api(dain, '/api/arena/action', { matchId: matchDain.id, action: 'attack' });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.match.waiting, true, 'the first action waits for the opponent');
    assert.equal(first.body.match.round, 0);
    assert.equal(JSON.stringify(first.body.match.log).includes('strikes'), false, 'no strike resolved yet');

    const firstView = await arena(eve);
    assert.equal(firstView.activeMatch.round, 0, 'the waiting action is not visible as a round result');

    const second = await api(eve, '/api/arena/action', { matchId: matchEve.id, action: 'attack' });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.match.round, 1, 'both actions resolved the first round');
    assert.equal(second.body.match.status, 'active');
    assert.equal(
      second.body.match.log.some((entry: any) => entry.text.includes('Round 1')),
      true,
    );

    const conceded = await api(eve, '/api/arena/forfeit', { matchId: matchEve.id });
    assert.equal(conceded.status, 200, JSON.stringify(conceded.body));
    const after = await arena(dain);
    assert.equal(after.activeMatch, null);
    assert.equal(after.history[0].id, matchDain.id);

    const result = after.history[0];
    assert.equal(result.opponentName, eve.name);
    assert.equal(result.result, 'win', 'the opponent who conceded loses');
    assert.notEqual(result.ratingDelta, 0);
  });

  await t.test('a live bout times out into guards and then a forfeit', async () => {
    await api(dain, '/api/arena/queue', {});
    await api(eve, '/api/arena/queue', {});
    const found = await poll(
      async () => ({ dain: await arena(dain), eve: await arena(eve) }),
      (value) => Boolean(value.dain.activeMatch || value.eve.activeMatch),
      8000,
    );
    assert.ok(found);
    const match = found!.dain.activeMatch ?? found!.eve.activeMatch;
    assert.equal(match.mode, 'live');

    await api(dain, '/api/arena/action', { matchId: match.id, action: 'attack' });
    setDeadlinePast(match.id);

    const afterFirst = await poll(
      async () => arena(dain),
      (value) => value.activeMatch?.round === 1,
      10_000,
    );
    assert.ok(afterFirst, 'the sweeper auto-guarded the missing fighter');
    assert.equal(afterFirst!.activeMatch.opponent.missedTurns, 1);

    await api(dain, '/api/arena/action', { matchId: match.id, action: 'attack' });
    setDeadlinePast(match.id);
    const ended = await poll(
      async () => arena(dain),
      (value) => value.activeMatch === null,
      10_000,
    );
    assert.ok(ended, 'the second missed turn ended the bout');
    assert.equal(ended!.history[0].id, match.id);
    assert.equal(ended!.history[0].result, 'win');
    assert.equal(ended!.history[0].opponentName, eve.name);
  });

  await t.test('unauthenticated, foreign-origin and not-your-match requests are refused', async () => {
    expectError(await api(null, '/api/arena'), 401, 'unauthenticated', 'arena needs a session');

    const foreign = await fetch(`${BASE}/api/arena/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', Cookie: alice.cookie },
      body: '{}',
    });
    assert.equal(foreign.status, 403, 'a foreign origin is rejected before the service');

    expectError(
      await api(cass, '/api/arena/action', { matchId: 'not-a-match', action: 'attack' }),
      409,
      'no_match',
      'an unknown match is not a 500',
    );

    expectError(
      await api(alice, '/api/arena/action', { matchId: 'not-a-match', action: 'teleport' }),
      400,
      'invalid_input',
      'the action vocabulary is fixed',
    );
  });

  await t.test('season one has no finished season behind it, so it pays no rollover', async () => {
    // Batch 20 re-anchored the arena epoch to 7 December 2026, so this day is the
    // first season of the new calendar. There is no ended season to settle, and a
    // legacy season key is history: it must never be paid through the live view.
    const current = (await arena(dain)).season;
    assert.equal(current, 's1');
    const handle = db();
    handle
      .prepare(
        `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
         VALUES (?, 'o13', 1600, 1600, 6, 0, 6, 6, ?)`,
      )
      .run(dain.charId, Date.now());
    handle.close();

    const before = (await api(dain, '/api/state')).body.character.gold;
    const view = await arena(dain);
    assert.equal(view.seasonPayout, null, 'a season still running pays nothing yet');
    assert.equal((await api(dain, '/api/state')).body.character.gold, before, 'no gold moves');

    const again = await arena(dain);
    assert.equal(again.seasonPayout, null);
    assert.equal((await api(dain, '/api/state')).body.character.gold, before, 'still nothing on a second read');

    // The legacy row did not leak into the live ladder either.
    const handleAfter = db();
    const live = handleAfter
      .prepare('SELECT COUNT(*) AS n FROM pvp_ratings WHERE char_id = ? AND season = ?')
      .get(dain.charId, current) as { n: number };
    handleAfter.close();
    assert.equal(live.n, 1, 'one live rating row, not a legacy one');
  });

  await t.test('ratings, history and defense teams survive a restart', async () => {
    const before = await arena(alice);
    const historyBefore = before.history.length;
    await stopServer();
    await startServer();
    const after = await arena(alice);
    assert.equal(after.rating, before.rating);
    assert.equal(after.peak, before.peak);
    assert.equal(after.wins, before.wins);
    assert.equal(after.losses, before.losses);
    assert.equal(after.history.length, historyBefore);
    assert.equal(after.history[0].id, before.history[0].id);
    const brinAfter = await arena(brin);
    assert.ok(brinAfter.defense, 'the defense team is still set');
  });

  await t.test('an account cannot challenge its own defense team', async () => {
    const name = `Alt ${Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x')}`;
    const created = await fetch(`${BASE}/api/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        name,
        species: 'vaelin',
        origin: 'verdant-frontier',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: { str: 4, vit: 6 },
      }),
    });
    const alt = (await created.json()) as any;
    assert.equal(created.status, 200, JSON.stringify(alt));
    const altId = alt.state.character.id;

    const defense = await api(alice, '/api/arena/defense', { tactics: 'balanced', refresh: true });
    assert.equal(defense.status, 200, JSON.stringify(defense.body));
    const handle = db();
    handle.prepare('DELETE FROM pvp_defense_teams WHERE char_id <> ?').run(altId);
    handle.close();

    expectError(
      await api(alice, '/api/arena/async', {}),
      409,
      'no_opponent',
      "the only defense team is the challenger's own character",
    );
  });
});
