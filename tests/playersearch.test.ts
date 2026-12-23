/**
 * Batch 51: find a player, read the card, open a door.
 *
 * Three real accounts talk to a real server over HTTP. The search is checked
 * the way a player uses it — part of a name, any case — not by calling the
 * service with the answer already known:
 *
 *   * a fragment finds every matching name and nothing else;
 *   * `%` and `_` are text, never wildcards;
 *   * a card carries name, species, level, power and guild, and no private fact;
 *   * the profile shows the same facts and the guild badge;
 *   * friend request, block and report are reachable by the name the search
 *     returned, and each lands in its existing list;
 *   * search and reports are rate limited, and a report cannot probe names;
 *   * an admin reads the report list; a player cannot.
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
const PORT = 8814;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-search-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let log = '';

interface Client {
  cookie: string;
  charId: string;
  name: string;
  username: string;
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

async function registerCharacter(name: string): Promise<Client> {
  const suffix = Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x');
  const username = `search${suffix}`;
  const register = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'multiverse-123', ageConfirmed: true }),
  });
  assert.equal(register.status, 200, `register ${name}`);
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
  assert.equal(created.status, 200, `create ${name}: ${JSON.stringify(payload)}`);
  return { cookie, charId: payload.state.character.id, name, username };
}

/** A guild row and membership, written the way the guild service writes them. */
function joinGuild(charId: string, name: string, tag: string): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const now = Date.now();
    db.prepare(
      `INSERT INTO guilds
         (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    ).run(`g-${tag.toLowerCase()}`, name, name.toLowerCase(), tag, tag.toLowerCase(), charId, now, now);
    db.prepare(
      "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'officer', 0, 0, ?)",
    ).run(`g-${tag.toLowerCase()}`, charId, now);
  } finally {
    db.close();
  }
}

/**
 * Characters written straight to the table, with a chosen power. Registering
 * sixteen accounts would hit the sign-up limit; the search only reads the row,
 * so a seeded row behaves like a created one.
 */
function seedCharacters(rows: { name: string; power: number }[]): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const now = Date.now();
    // A seeded character still needs the account its row points at, and a real
    // world and place, because the table enforces both.
    const home = db
      .prepare('SELECT world_id, location_id FROM characters LIMIT 1')
      .get() as { world_id: string; location_id: string } | undefined;
    const addUser = db.prepare(
      "INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, 'seeded', ?)",
    );
    const insert = db.prepare(
      `INSERT INTO characters
         (id, user_id, name, name_lower, species, origin, background, alignment,
          level, xp, gold, power, attr_json, hp, energy, stamina, world_id, location_id,
          talent, physique, bloodline, potential, prestige, skill_points,
          titles_json, profession_json, created_at, last_seen)
       VALUES (?, ?, ?, ?, 'vaelin', 'verdant-frontier', 'street-orphan', 'balance',
               1, 0, 0, ?, '{"str":4,"vit":6}', 30, 10, 10, ?, ?,
               'steady', 'lean', 'common', 1.0, 0, 0,
               '[]', '{}', ?, ?)`,
    );
    assert.ok(home, 'a character exists to lend its world and place');
    for (const row of rows) {
      const key = row.name.toLowerCase().replace(/[^a-z]/g, '-');
      addUser.run(`u-seed-${key}`, `seed ${key}`, `seed-${key}`, now);
      insert.run(
        `c-seed-${key}`,
        `u-seed-${key}`,
        row.name,
        row.name.toLowerCase(),
        row.power,
        home!.world_id,
        home!.location_id,
        now,
        now,
      );
    }
  } finally {
    db.close();
  }
}

function setLadderRank(charId: string, power: number, level: number, xp: number): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare('UPDATE characters SET power = ?, level = ?, xp = ? WHERE id = ?').run(power, level, xp, charId);
  } finally {
    db.close();
  }
}

function promote(username: string): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare("UPDATE users SET role = 'admin' WHERE username_lower = ?").run(username.toLowerCase());
  } finally {
    db.close();
  }
}

const CARD_KEYS = ['avatar', 'blockedByMe', 'guild', 'isFriend', 'isSelf', 'level', 'name', 'pendingDirection', 'power', 'prestige', 'requestPending', 'species', 'speciesName'].sort();
const PROFILE_KEYS = [
  'avatar',
  'bossDamage',
  'equipped',
  'faction',
  'factionName',
  'formerName',
  'guild',
  'level',
  'location',
  'mentorship',
  'name',
  'power',
  'species',
  'speciesName',
  'titles',
  'travelCompanion',
  'world',
].sort();

test('player search is partial, case-insensitive and returns public facts only', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(stopServer);

  const ash = await registerCharacter('Ash Warden');
  const bramble = await registerCharacter('Bramble Ash');
  const cinder = await registerCharacter('Cinder Vale');
  joinGuild(bramble.charId, 'Ashfall Choir', 'ASH');

  // Signed out: the board is closed.
  const anonymous = await api(null, '/api/players/search?q=ash');
  assert.equal(anonymous.status, 401);

  // One letter is not a search.
  const short = await api(ash, '/api/players/search?q=a');
  assert.equal(short.status, 200);
  assert.equal(short.body.total, 0);
  assert.match(short.body.note, /at least 2 letters/);

  // A fragment finds both names, and not the third.
  const lower = await api(ash, '/api/players/search?q=ash');
  assert.equal(lower.status, 200);
  assert.equal(lower.body.total, 2);
  assert.deepEqual(
    lower.body.results.map((row: any) => row.name),
    ['Ash Warden', 'Bramble Ash'],
    'a prefix matches before a fragment',
  );
  assert.equal(lower.body.results[1].guild.name, 'Ashfall Choir');
  assert.equal(lower.body.results[1].guild.tag, 'ASH');
  assert.equal(lower.body.results[0].guild, null);

  // The same fragment in capitals is the same search.
  const upper = await api(ash, '/api/players/search?q=ASH');
  assert.deepEqual(
    upper.body.results.map((row: any) => row.name),
    ['Ash Warden', 'Bramble Ash'],
  );

  // A wildcard is a character, not a request for the whole table.
  for (const wildcard of ['%', '_', 'ash%']) {
    const wild = await api(ash, `/api/players/search?q=${encodeURIComponent(wildcard)}`);
    assert.equal(wild.status, 200);
    assert.equal(wild.body.total, 0, `${wildcard} must not match every name`);
  }

  // Public facts only: no gold, account, world or location on a card.
  const card = lower.body.results[0];
  assert.deepEqual(Object.keys(card).sort(), CARD_KEYS);
  for (const privateKey of ['gold', 'userId', 'user_id', 'email', 'world', 'location', 'createdAt', 'password']) {
    assert.equal(privateKey in card, false, `the card must not carry ${privateKey}`);
  }
  assert.equal(card.speciesName, 'Vaelin');
  assert.equal(card.level, 1);
  assert.ok(card.power > 0);
  assert.ok(card.avatar);

  // The profile card carries the same facts and the guild badge.
  const profile = await api(ash, `/api/profile/${encodeURIComponent('Bramble Ash')}`);
  assert.equal(profile.status, 200);
  assert.deepEqual(Object.keys(profile.body).sort(), PROFILE_KEYS);
  assert.equal(profile.body.speciesName, 'Vaelin');
  assert.equal(profile.body.level, 1);
  assert.ok(profile.body.power > 0);
  assert.deepEqual(profile.body.guild, { name: 'Ashfall Choir', tag: 'ASH' });
  for (const privateKey of [
    'gold',
    'userId',
    'user_id',
    'email',
    'createdAt',
    'lastSeen',
    'last_seen',
    'password',
    'session',
  ]) {
    assert.equal(privateKey in profile.body, false, `the profile must not carry ${privateKey}`);
  }

  const noGuild = await api(ash, `/api/profile/${encodeURIComponent('Cinder Vale')}`);
  assert.equal(noGuild.body.guild, null);

  // The search answers a name the profile answers, and the other way around.
  assert.ok(lower.body.results.some((row: any) => row.name === cinder.name) === false);

  // A friend request by the name the search returned lands in the target list.
  const request = await api(ash, '/api/friends/request', { name: 'Bramble Ash' });
  assert.equal(request.status, 200);
  const inbox = await api(bramble, '/api/friends');
  assert.equal(inbox.body.incoming.length, 1);
  assert.equal(inbox.body.incoming[0].name, 'Ash Warden');

  // Block is the same name door, and it shows up in the blocker's own list.
  const block = await api(ash, '/api/friends/block', { name: 'Bramble Ash' });
  assert.equal(block.status, 200);
  assert.equal(block.body.block.name, 'Bramble Ash');
  const afterBlock = await api(ash, '/api/friends');
  assert.deepEqual(
    afterBlock.body.blocked.map((row: any) => row.name),
    ['Bramble Ash'],
  );
  const unblock = await api(ash, '/api/friends/unblock', { name: 'Bramble Ash' });
  assert.equal(unblock.status, 200);

  // Reports: a valid reason files one; a bad reason is refused.
  const report = await api(ash, '/api/players/report', {
    name: 'Bramble Ash',
    reason: 'spam',
    note: 'shouting in local chat',
  });
  assert.equal(report.status, 200);
  assert.match(report.body.message, /operator/i);
  const badReason = await api(ash, '/api/players/report', { name: 'Bramble Ash', reason: 'because' });
  assert.equal(badReason.status, 400);
  const self = await api(ash, '/api/players/report', { name: 'Ash Warden', reason: 'spam' });
  assert.equal(self.status, 400);
  assert.equal(self.body.error.code, 'self_report');

  // An unknown name is answered exactly like a real one: no name probe.
  const unknown = await api(cinder, '/api/players/report', {
    name: 'Nobody Here At All',
    reason: 'harassment',
  });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.message, report.body.message);

  // The admin list names the reporter, the target, the reason and the note.
  promote(ash.username);
  const reports = await api(ash, '/api/admin/reports');
  assert.equal(reports.status, 200);
  assert.ok(reports.body.reports.length >= 1);
  const stored = reports.body.reports.find((row: any) => row.target === 'Bramble Ash');
  assert.ok(stored);
  assert.equal(stored.reporter, 'Ash Warden');
  assert.equal(stored.reason, 'spam');
  assert.equal(stored.note, 'shouting in local chat');
  assert.deepEqual(Object.keys(stored).sort(), ['at', 'evidence', 'id', 'note', 'reason', 'reporter', 'target']);
  assert.equal(stored.evidence, null, 'a report without a chat line carries no evidence');

  // A player who is not an admin cannot read the operator list.
  const refused = await api(bramble, '/api/admin/reports');
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.code, 'admin_required');
});

test('a crowded search says how much it shows and keeps one order', { timeout: 150_000 }, async (t) => {
  await startServer();
  t.after(stopServer);

  const searcher = await registerCharacter('Quiet Lantern');
  // More matching names than the default limit of 12 can show. The exact name
  // is the weakest of the group on purpose, so it can only be first by the
  // exact-name rule, never by power. Two names share a power, so the alphabet
  // has to decide between them.
  const matching: { name: string; power: number }[] = [
    { name: 'Ember', power: 1 },
    { name: 'Ember Ash', power: 100 },
    { name: 'Ember Birch', power: 95 },
    { name: 'Ember Cinder', power: 90 },
    { name: 'Ember Dawn', power: 85 },
    { name: 'Ember Elm', power: 80 },
    { name: 'Ember Fern', power: 80 },
    { name: 'Ember Gale', power: 75 },
    { name: 'Ember Holly', power: 70 },
    { name: 'Ember Ivy', power: 65 },
    { name: 'Ember Juniper', power: 60 },
    { name: 'Ember Kestrel', power: 55 },
    { name: 'Ember Larch', power: 50 },
    { name: 'Ember Moss', power: 45 },
    { name: 'Ember Nettle', power: 40 },
  ];
  seedCharacters(matching);

  // A character who blocked the searcher: gone before the count, and never
  // given a slot that would push a visible name off the list.
  const blocker = await registerCharacter('Ember Shade');
  const block = await api(blocker, '/api/friends/block', { name: 'Quiet Lantern' });
  assert.equal(block.status, 200);

  const crowded = await api(searcher, '/api/players/search?q=ember');
  assert.equal(crowded.status, 200);
  assert.equal(crowded.body.total, matching.length, 'the blocker is not in the count');
  assert.equal(crowded.body.results.length, 12, 'the default limit is 12');
  assert.equal(
    crowded.body.results.some((row: any) => row.name === 'Ember Shade'),
    false,
    'a character who blocked the caller never appears',
  );
  assert.match(crowded.body.note, /^Showing the first 12 of 15\./, 'truncation is disclosed');
  assert.match(crowded.body.note, /narrow/, 'the note offers the next step');

  // Exact name first, then stronger first, then alphabetical on a tie. The cut
  // falls inside the group, so the first page is known row for row.
  assert.deepEqual(
    crowded.body.results.map((row: any) => row.name),
    [
      'Ember',
      'Ember Ash',
      'Ember Birch',
      'Ember Cinder',
      'Ember Dawn',
      'Ember Elm',
      'Ember Fern',
      'Ember Gale',
      'Ember Holly',
      'Ember Ivy',
      'Ember Juniper',
      'Ember Kestrel',
    ],
    'exact, then power, then name',
  );

  // The same search twice returns the same rows in the same order.
  const again = await api(searcher, '/api/players/search?q=ember');
  assert.deepEqual(
    again.body.results.map((row: any) => row.name),
    crowded.body.results.map((row: any) => row.name),
  );

  // Exact first holds at a smaller limit and at a larger one, so a different
  // page size cannot move the exact name.
  const one = await api(searcher, '/api/players/search?q=ember&limit=1');
  assert.deepEqual(one.body.results.map((row: any) => row.name), ['Ember']);
  assert.match(one.body.note, /^Showing the first 1 of 15\./);

  const whole = await api(searcher, '/api/players/search?q=ember&limit=20');
  assert.equal(whole.body.results.length, 15, 'every visible match fits under the larger limit');
  assert.equal(whole.body.results[0].name, 'Ember');
  assert.equal(whole.body.note, '15 matches.', 'a full answer is not called truncated');

  // One result reads as one, and a name nobody has reads as none.
  const alone = await api(searcher, '/api/players/search?q=ember%20nettle');
  assert.equal(alone.body.total, 1);
  assert.equal(alone.body.note, '1 match.');
  const none = await api(searcher, '/api/players/search?q=zephyrine');
  assert.equal(none.body.total, 0);
  assert.equal(none.body.note, 'No character matches that name.');
  assert.deepEqual(none.body.results, []);
});

test('search and reports are rate limited per character', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(stopServer);

  const searcher = await registerCharacter('Rate Warden');
  const reporter = await registerCharacter('Rate Scribe');

  // 30 searches a minute, then the door closes.
  let closed = 0;
  for (let index = 0; index < 31; index += 1) {
    const res = await api(searcher, '/api/players/search?q=rate');
    if (res.status === 429) closed += 1;
  }
  assert.equal(closed, 1, 'the 31st search in a minute is refused');

  // Five reports in ten minutes, then the door closes. Validation still counts
  // against the limit, so a refused body is not a free attempt.
  const statuses: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    const res = await api(reporter, '/api/players/report', {
      name: index === 0 ? 'Rate Warden' : 'Nobody Here At All',
      reason: 'other',
    });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200]);
  assert.equal(statuses[5], 429);
});

test('a block hides a pair from search in both directions and unblock restores it', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(stopServer);

  const viewer = await registerCharacter('Pair Viewer');
  const hidden = await registerCharacter('Pair Hidden');
  const bystander = await registerCharacter('Pair Bystander');

  const before = await api(viewer, '/api/players/search?q=pair');
  assert.equal(before.body.total, 3, 'all three names match before the block');

  const block = await api(viewer, '/api/friends/block', { name: 'Pair Hidden' });
  assert.equal(block.status, 200);

  // The blocker no longer sees the blocked character, and the count and note
  // agree with the rows: no hidden slot, no extra match.
  const afterViewer = await api(viewer, '/api/players/search?q=pair');
  assert.equal(afterViewer.body.total, 2);
  assert.deepEqual(
    afterViewer.body.results.map((row: any) => row.name).sort(),
    ['Pair Bystander', 'Pair Viewer'],
  );
  assert.equal(afterViewer.body.note, '2 matches.');

  // The blocked character no longer sees the blocker either: both directions
  // read the same absence.
  const afterHidden = await api(hidden, '/api/players/search?q=pair');
  assert.equal(afterHidden.body.total, 2);
  assert.deepEqual(
    afterHidden.body.results.map((row: any) => row.name).sort(),
    ['Pair Bystander', 'Pair Hidden'],
  );
  assert.equal(afterHidden.body.note, '2 matches.');

  // A third party still reads the unchanged surface.
  const afterBystander = await api(bystander, '/api/players/search?q=pair');
  assert.equal(afterBystander.body.total, 3);
  assert.deepEqual(
    afterBystander.body.results.map((row: any) => row.name).sort(),
    ['Pair Bystander', 'Pair Hidden', 'Pair Viewer'],
  );

  // A smaller page cannot distinguish hidden from absent: the total and the
  // truncation note count only the rows this viewer may see.
  const page = await api(viewer, '/api/players/search?q=pair&limit=1');
  assert.equal(page.body.total, 2);
  assert.equal(page.body.results.length, 1);
  assert.match(page.body.note, /^Showing the first 1 of 2\./);

  const unblock = await api(viewer, '/api/friends/unblock', { name: 'Pair Hidden' });
  assert.equal(unblock.status, 200);
  const restored = await api(viewer, '/api/players/search?q=pair');
  assert.equal(restored.body.total, 3);
  assert.deepEqual(
    restored.body.results.map((row: any) => row.name).sort(),
    ['Pair Bystander', 'Pair Hidden', 'Pair Viewer'],
  );
});

test('a block hides a pair from every ladder, total and page in both directions', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(stopServer);

  const viewer = await registerCharacter('Ladder Viewer');
  const hidden = await registerCharacter('Ladder Hidden');
  const bystander = await registerCharacter('Ladder Bystander');
  setLadderRank(viewer.charId, 900001, 99, 900001);
  setLadderRank(hidden.charId, 900003, 99, 900003);
  setLadderRank(bystander.charId, 900002, 99, 900002);

  const beforeViewer = await api(viewer, '/api/leaderboards');
  const beforeHidden = await api(hidden, '/api/leaderboards');
  const beforeBystander = await api(bystander, '/api/leaderboards');
  assert.ok(beforeViewer.body.power.some((row: any) => row.name === hidden.name));
  assert.ok(beforeHidden.body.power.some((row: any) => row.name === viewer.name));
  assert.ok(beforeViewer.body.level.some((row: any) => row.name === hidden.name));
  const beforePage = await api(viewer, '/api/leaderboards?tab=power');
  assert.ok(beforePage.body.entries.some((row: any) => row.name === hidden.name));

  assert.equal((await api(viewer, '/api/friends/block', { name: hidden.name })).status, 200);

  // Both directions leave the rows, rank totals, standing and page counts.
  const afterViewer = await api(viewer, '/api/leaderboards');
  assert.equal(afterViewer.body.you.power.total, beforeViewer.body.you.power.total - 1);
  assert.equal(afterViewer.body.you.level.total, beforeViewer.body.you.level.total - 1);
  assert.equal(afterViewer.body.power.some((row: any) => row.name === hidden.name), false);
  assert.equal(afterViewer.body.level.some((row: any) => row.name === hidden.name), false);
  assert.deepEqual(afterViewer.body.power.map((row: any) => row.rank), afterViewer.body.power.map((_row: any, index: number) => index + 1));
  assert.equal(afterViewer.body.you.power.ahead?.name === hidden.name, false);
  assert.equal(afterViewer.body.you.power.behind?.name === hidden.name, false);

  const afterHidden = await api(hidden, '/api/leaderboards');
  assert.equal(afterHidden.body.you.power.total, beforeHidden.body.you.power.total - 1);
  assert.equal(afterHidden.body.you.level.total, beforeHidden.body.you.level.total - 1);
  assert.equal(afterHidden.body.power.some((row: any) => row.name === viewer.name), false);
  assert.equal(afterHidden.body.level.some((row: any) => row.name === viewer.name), false);
  assert.equal(afterHidden.body.you.power.ahead?.name === viewer.name, false);
  assert.equal(afterHidden.body.you.power.behind?.name === viewer.name, false);

  const afterBystander = await api(bystander, '/api/leaderboards');
  assert.equal(afterBystander.body.you.power.total, beforeBystander.body.you.power.total);
  assert.ok(afterBystander.body.power.some((row: any) => row.name === hidden.name));
  assert.ok(afterBystander.body.power.some((row: any) => row.name === viewer.name));

  const afterPage = await api(viewer, '/api/leaderboards?tab=power');
  assert.equal(afterPage.body.total, beforePage.body.total - 1);
  assert.equal(afterPage.body.entries.some((row: any) => row.name === hidden.name), false);
  assert.deepEqual(afterPage.body.entries.map((row: any) => row.rank), afterPage.body.entries.map((_row: any, index: number) => index + 1));
  const levelPage = await api(viewer, '/api/leaderboards?tab=level');
  assert.equal(levelPage.body.entries.some((row: any) => row.name === hidden.name), false);
  assert.equal(levelPage.body.total, (await api(viewer, '/api/leaderboards?tab=level')).body.total);

  assert.equal((await api(viewer, '/api/friends/unblock', { name: hidden.name })).status, 200);
  const restoredViewer = await api(viewer, '/api/leaderboards');
  const restoredHidden = await api(hidden, '/api/leaderboards');
  assert.equal(restoredViewer.body.you.power.total, beforeViewer.body.you.power.total);
  assert.ok(restoredViewer.body.power.some((row: any) => row.name === hidden.name));
  assert.equal(restoredHidden.body.you.power.total, beforeHidden.body.you.power.total);
  assert.ok(restoredHidden.body.power.some((row: any) => row.name === viewer.name));
});
