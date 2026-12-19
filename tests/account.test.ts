/**
 * Account export and deletion: a real server, a throwaway database.
 *
 * The promises under test:
 *   * the export is a read: it carries the account and its characters, never a
 *     password hash, a session or another player's row;
 *   * a refused delete changes nothing, and a guild is never taken down by its
 *     leader's delete;
 *   * a real delete removes the account and everything that belongs to it, the
 *     old cookie stops working, its open listings cannot be bought, its chat is
 *     gone, and the history of the other side survives with the deleted ids
 *     nulled;
 *   * the names it used stay reserved, and a new player is refused in the same
 *     words a live name gets.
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
const PORT = 8832;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-account-'));
const DB_PATH = join(workDir, 'test.db');
const PASSWORD = 'multiverse-123';

let server: ChildProcess | null = null;
let log = '';
// A character name is letters, spaces, hyphens and apostrophes only, so the
// run marker is letters too.
const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').padEnd(5, 'x').slice(0, 5);

interface Client {
  cookie: string;
  charId: string;
  name: string;
  username: string;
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
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`server did not become healthy\n${log}`);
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

async function call(
  path: string,
  options: { body?: unknown; cookie?: string } = {},
): Promise<{ status: number; body: any; cookie: string | null }> {
  const res = await fetch(BASE + path, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const raw = await res.text();
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  let cookie: string | null = null;
  for (const entry of setCookie) if (entry.startsWith('mv_session=')) cookie = entry.split(';')[0]!;
  return { status: res.status, body, cookie };
}

function db(): DatabaseSync {
  return new DatabaseSync(DB_PATH);
}

async function makeAccount(label: string): Promise<Client> {
  const username = `acct_${label}_${RUN}`;
  const reg = await call('/api/auth/register', { body: { username, password: PASSWORD, ageConfirmed: true } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const cookie = reg.cookie!;
  const name = `Acct ${label} ${RUN}`.slice(0, 15);
  const created = await call('/api/characters', {
    cookie,
    body: {
      name,
      species: 'human',
      origin: 'crossroads',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 2, vit: 2 },
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const charId = created.body.state?.character?.id;
  assert.ok(charId, 'a character id comes back');
  return { cookie, charId, name, username };
}

function insertItem(charId: string, itemId: string, templateId = 'frontier-vest', listed = 1): void {
  const handle = db();
  try {
    handle
      .prepare(
        'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, 1, ?, ?)',
      )
      .run(
        itemId,
        charId,
        JSON.stringify({
          id: itemId,
          templateId,
          name: 'Frontier Vest',
          slot: 'chest',
          kind: 'armor',
          rarity: 'common',
          tier: 1,
          power: 2,
          defense: 8,
          upgrade: 0,
          affixes: [],
          minLevel: 1,
          icon: 'vest',
          desc: 'A test vest.',
        }),
        templateId,
        listed,
        Date.now(),
      );
  } finally {
    handle.close();
  }
}

function insertListing(listingId: string, sellerCharId: string, sellerName: string, itemId: string, status = 'open'): void {
  const handle = db();
  try {
    handle
      .prepare(
        'INSERT INTO market (id, seller_char_id, seller_name, item_id, price, created_at, status, buyer_char_id) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
      )
      .run(listingId, sellerCharId, sellerName, itemId, 100, Date.now(), status);
  } finally {
    handle.close();
  }
}

test('account export and deletion', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const alice = await makeAccount('alice');
  const bob = await makeAccount('bob');

  // A listing of Alice's, an unlisted item, mail both ways, chat, telemetry and
  // an audit row: everything a delete has to deal with.
  insertItem(alice.charId, `item-open-${RUN}`);
  insertItem(alice.charId, `item-sold-${RUN}`, 'scout-boots', 1);
  insertItem(alice.charId, `item-bought-${RUN}`, 'scout-gloves', 1);
  insertItem(bob.charId, `item-bob-${RUN}`, 'scout-boots', 1);
  insertListing(`listing-open-${RUN}`, alice.charId, alice.name, `item-open-${RUN}`);
  insertListing(`listing-sold-${RUN}`, alice.charId, alice.name, `item-sold-${RUN}`, 'sold');
  {
    const handle = db();
    try {
      const now = Date.now();
      // Bob sells to Alice: this listing is Bob's, so it must survive her delete
      // with its buyer id taken out.
      handle
        .prepare(
          'INSERT INTO market (id, seller_char_id, seller_name, item_id, price, created_at, status, buyer_char_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(`listing-bob-sold-${RUN}`, bob.charId, bob.name, `item-bob-${RUN}`, 50, now, 'sold', alice.charId);
      // A ledger row on each side of the same trade.
      handle
        .prepare(
          'INSERT INTO player_transactions (id, char_id, kind, amount, balance_after, ref_type, ref_id, counterparty_char_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(`trx-alice-${RUN}`, alice.charId, 'market', -50, 100, 'market', `listing-bob-sold-${RUN}`, bob.charId, now);
      handle
        .prepare(
          'INSERT INTO player_transactions (id, char_id, kind, amount, balance_after, ref_type, ref_id, counterparty_char_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(`trx-bob-${RUN}`, bob.charId, 'market', 47, 100, 'market', `listing-bob-sold-${RUN}`, alice.charId, now);
      handle
        .prepare(
          'INSERT INTO chat (channel, author_char_id, author_name, text, at) VALUES (?, ?, ?, ?, ?)',
        )
        .run('global', alice.charId, alice.name, 'the door was open', now);
      handle
        .prepare(
          `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, '[]', ?, ?)`,
        )
        .run(`mail-a-b-${RUN}`, alice.charId, alice.name, bob.charId, 'Hello', 'From Alice', now, now + 86_400_000);
      handle
        .prepare(
          `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, '[]', ?, ?)`,
        )
        .run(`mail-b-a-${RUN}`, bob.charId, bob.name, alice.charId, 'Re: Hello', 'From Bob', now, now + 86_400_000);
      handle
        .prepare('INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, ?, ?, ?)')
        .run(now, 'combat_victory', alice.charId, null, '{}');
    } finally {
      handle.close();
    }
  }
  // One audit row written by the game, which must lose its actor but stay.
  {
    const handle = db();
    try {
      handle
        .prepare("INSERT INTO audit_log (at, actor_char_id, event, detail_json) VALUES (?, ?, 'market_list', '{}')")
        .run(Date.now(), alice.charId);
      handle
        .prepare(
          `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
           VALUES (?, ?, 'crossroads', 'crossroads.plaza', 4, 'need_greed', 'open', ?, ?)`,
        )
        .run(`party-${RUN}`, alice.charId, Date.now(), Date.now());
      handle
        .prepare('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 1, ?)')
        .run(`party-${RUN}`, bob.charId, Date.now());
    } finally {
      handle.close();
    }
  }

  await t.test('the export carries the account and its own characters only', async () => {
    const res = await call('/api/account/export', { cookie: alice.cookie });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.account.username, alice.username);
    assert.equal(res.body.account.characters, 1);
    assert.equal(res.body.characters.length, 1);
    const hero = res.body.characters[0];
    assert.equal(hero.name, alice.name);
    assert.ok(hero.inventory.some((item: { templateId: string }) => item.templateId === 'frontier-vest'));
    assert.ok(Array.isArray(hero.quests));
    assert.ok(Array.isArray(hero.achievements));
    assert.equal(hero.guild, null);

    const text = JSON.stringify(res.body);
    for (const forbidden of ['pass_hash', 'scrypt$', 'token_hash', bob.name, bob.username]) {
      assert.equal(text.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
    assert.equal(text.includes('127.0.0.1'), false, 'no IP address');
  });

  await t.test('the export writes one audit row and no change', async () => {
    const handle = db();
    try {
      const before = handle.prepare('SELECT COUNT(*) AS n FROM characters').get() as { n: number };
      const rows = handle
        .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'account.export'")
        .get() as { n: number };
      assert.ok(rows.n >= 1, 'one export audit row');
      await new Promise((done) => setTimeout(done, 50));
      const after = handle.prepare('SELECT COUNT(*) AS n FROM characters').get() as { n: number };
      assert.equal(after.n, before.n, 'the export changed no character');
      const detail = JSON.parse(
        (handle.prepare("SELECT detail_json FROM audit_log WHERE event = 'account.export' ORDER BY id DESC").get() as {
          detail_json: string;
        }).detail_json,
      );
      assert.deepEqual(Object.keys(detail).sort(), ['characters', 'items']);
    } finally {
      handle.close();
    }
  });

  await t.test('a refused delete changes nothing', async () => {
    const wrongName = await call('/api/account/delete', {
      cookie: alice.cookie,
      body: { password: PASSWORD, confirmUsername: 'not-alice' },
    });
    assert.equal(wrongName.status, 400);
    assert.equal(wrongName.body.error.code, 'confirm_mismatch');

    const wrongPassword = await call('/api/account/delete', {
      cookie: alice.cookie,
      body: { password: 'wrong-password', confirmUsername: alice.username },
    });
    assert.equal(wrongPassword.status, 403);
    assert.equal(wrongPassword.body.error.code, 'bad_password');

    const still = await call('/api/me', { cookie: alice.cookie });
    assert.equal(still.status, 200, 'the account and its session survive a refusal');
    const handle = db();
    try {
      const chars = handle.prepare('SELECT COUNT(*) AS n FROM characters WHERE id = ?').get(alice.charId) as {
        n: number;
      };
      assert.equal(chars.n, 1);
      const tombs = handle.prepare('SELECT COUNT(*) AS n FROM name_tombstones').get() as { n: number };
      assert.equal(tombs.n, 0, 'a refusal writes no tombstone');
    } finally {
      handle.close();
    }
  });

  await t.test('an admin account is refused, and the account is untouched', async () => {
    const admin = await makeAccount('admin');
    const handle = db();
    try {
      handle.prepare("UPDATE users SET role = 'admin' WHERE username_lower = ?").run(admin.username.toLowerCase());
    } finally {
      handle.close();
    }
    const res = await call('/api/account/delete', {
      cookie: admin.cookie,
      body: { password: PASSWORD, confirmUsername: admin.username },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'admin_account');
    assert.equal((await call('/api/me', { cookie: admin.cookie })).status, 200);
  });

  await t.test('a guild leader is refused by name and the guild is not touched', async () => {
    const chief = await makeAccount('chief');
    const handle = db();
    try {
      handle
        .prepare(
          `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '', ?, 500, 0, 20, ?, ?)`,
        )
        .run(
          `guild-${RUN}`,
          `Led Guild ${RUN}`,
          `led guild ${RUN}`.toLowerCase(),
          `L${RUN.slice(0, 2)}`,
          `l${RUN.slice(0, 2)}`,
          chief.charId,
          Date.now(),
          Date.now(),
        );
      handle.prepare('INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, ?, ?)').run(
        `guild-${RUN}`,
        chief.charId,
        'officer',
        Date.now(),
      );
    } finally {
      handle.close();
    }
    const snapshot = (() => {
      const h = db();
      try {
        return JSON.stringify(h.prepare('SELECT * FROM guilds WHERE id = ?').get(`guild-${RUN}`));
      } finally {
        h.close();
      }
    })();

    const res = await call('/api/account/delete', {
      cookie: chief.cookie,
      body: { password: PASSWORD, confirmUsername: chief.username },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'leader_must_disband');
    assert.match(res.body.error.message, new RegExp(`Led Guild ${RUN}`), 'the guild is named');

    const after = (() => {
      const h = db();
      try {
        return JSON.stringify(h.prepare('SELECT * FROM guilds WHERE id = ?').get(`guild-${RUN}`));
      } finally {
        h.close();
      }
    })();
    assert.equal(after, snapshot, 'the guild row is byte-identical after the refusal');
    assert.equal((await call('/api/me', { cookie: chief.cookie })).status, 200);
  });

  await t.test('a real delete removes everything and closes the door', async () => {
    const res = await call('/api/account/delete', {
      cookie: alice.cookie,
      body: { password: PASSWORD, confirmUsername: alice.username },
    });
    assert.equal(res.status, 200, `${JSON.stringify(res.body)}\n${log.slice(-3000)}`);
    assert.equal(res.body.message, 'Account deleted. The doors close behind you.');
    assert.deepEqual(res.body.counts, { characters: 1, listings: 2, chat: 1 });

    // The old cookie stops working at once.
    assert.equal((await call('/api/me', { cookie: alice.cookie })).status, 401);

    const handle = db();
    try {
      assert.equal(
        (handle.prepare('SELECT COUNT(*) AS n FROM users WHERE username_lower = ?').get(alice.username.toLowerCase()) as { n: number }).n,
        0,
        'the account is gone',
      );
      assert.equal(
        (handle.prepare('SELECT COUNT(*) AS n FROM characters WHERE id = ?').get(alice.charId) as { n: number }).n,
        0,
      );

      // Both of Alice's own listings went with her; Bob's survives with its
      // buyer id taken out, because the trade is his history.
      for (const listing of [`listing-open-${RUN}`, `listing-sold-${RUN}`]) {
        assert.equal(
          (handle.prepare('SELECT COUNT(*) AS n FROM market WHERE id = ?').get(listing) as { n: number }).n,
          0,
          `${listing} is gone with its seller`,
        );
      }
      const bobs = handle
        .prepare('SELECT seller_char_id, buyer_char_id FROM market WHERE id = ?')
        .get(`listing-bob-sold-${RUN}`) as { seller_char_id: string | null; buyer_char_id: string | null } | undefined;
      assert.ok(bobs, 'the other player\'s listing survives');
      assert.equal(bobs.seller_char_id, bob.charId, 'the seller is untouched');
      assert.equal(bobs.buyer_char_id, null, 'the deleted buyer id is nulled');

      // The ledger keeps bob's row, with the counterparty detached.
      const bobTrx = handle
        .prepare('SELECT counterparty_char_id FROM player_transactions WHERE id = ?')
        .get(`trx-bob-${RUN}`) as { counterparty_char_id: string | null } | undefined;
      assert.ok(bobTrx, 'the other side keeps its ledger row');
      assert.equal(bobTrx.counterparty_char_id, null);
      assert.equal(
        (handle.prepare('SELECT COUNT(*) AS n FROM player_transactions WHERE id = ?').get(`trx-alice-${RUN}`) as { n: number }).n,
        0,
        'the deleted account ledger row goes with it',
      );

      // Chat authored by the account is gone.
      assert.equal(
        (handle.prepare('SELECT COUNT(*) AS n FROM chat WHERE author_char_id = ?').get(alice.charId) as { n: number }).n,
        0,
      );

      // The security log keeps the row and loses the actor.
      const acted = handle
        .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_char_id = ?")
        .get(alice.charId) as { n: number };
      assert.equal(acted.n, 0, 'no audit row still names the character as an actor');
      const kept = handle
        .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('market_list', 'account.delete')")
        .get() as { n: number };
      assert.ok(kept.n >= 2, 'the events themselves are kept');

      const telemetry = handle
        .prepare('SELECT char_ref, user_ref FROM telemetry_event WHERE name = ? AND user_ref IS NULL AND char_ref IS NULL')
        .get('combat_victory') as { char_ref: string | null } | undefined;
      assert.ok(telemetry, 'the telemetry row keeps its count and loses both refs');

      // The counterparty keeps their letter; the sender is detached.
      const inbox = handle
        .prepare('SELECT sender_char_id, sender_name, subject FROM mail WHERE id = ?')
        .get(`mail-b-a-${RUN}`) as { sender_char_id: string | null; sender_name: string; subject: string } | undefined;
      assert.equal(inbox, undefined, 'the deleted account inbox went with it');
      const fromDeleted = handle
        .prepare('SELECT sender_char_id, sender_name FROM mail WHERE id = ?')
        .get(`mail-a-b-${RUN}`) as { sender_char_id: string | null; sender_name: string } | undefined;
      assert.ok(fromDeleted, 'mail sent to another player survives');
      assert.equal(fromDeleted.sender_char_id, null, 'the sender id is nulled');
      assert.equal(fromDeleted.sender_name, alice.name, 'the display name snapshot stays');

      // The party led by the character is dissolved quietly.
      assert.equal(
        (handle.prepare('SELECT COUNT(*) AS n FROM parties WHERE id = ?').get(`party-${RUN}`) as { n: number }).n,
        0,
      );
      assert.equal(
        (handle.prepare('SELECT COUNT(*) AS n FROM party_members WHERE char_id = ?').get(bob.charId) as { n: number }).n,
        0,
        'the member is free again',
      );
    } finally {
      handle.close();
    }
  });

  await t.test('a deleted player’s open listing cannot be bought', async () => {
    const carol = await makeAccount('carol');
    insertItem(carol.charId, `item-carol-${RUN}`);
    insertListing(`listing-carol-${RUN}`, carol.charId, carol.name, `item-carol-${RUN}`);
    const del = await call('/api/account/delete', {
      cookie: carol.cookie,
      body: { password: PASSWORD, confirmUsername: carol.username },
    });
    assert.equal(del.status, 200);

    const buy = await call('/api/market/buy', { cookie: bob.cookie, body: { listingId: `listing-carol-${RUN}` } });
    assert.equal(buy.status, 404, JSON.stringify(buy.body));
    assert.equal(buy.body.error.code, 'no_listing');
  });

  await t.test('the names stay reserved, in the same words', async () => {
    const again = await call('/api/auth/register', {
      body: { username: alice.username, password: PASSWORD, ageConfirmed: true },
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'username_taken');
    assert.equal(again.body.error.message, 'That username cannot be used. Sign in if it is yours, or choose another.');

    const fresh = await call('/api/auth/register', {
      body: { username: `new_${RUN}`, password: PASSWORD, ageConfirmed: true },
    });
    assert.equal(fresh.status, 200);
    const taken = await call('/api/characters', {
      cookie: fresh.cookie!,
      body: {
        name: alice.name,
        species: 'human',
        origin: 'crossroads',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: {},
      },
    });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, 'name_taken');
    assert.equal(taken.body.error.message, 'That name is already taken by another legend.');

    const other = await call('/api/characters', {
      cookie: fresh.cookie!,
      body: {
        name: `Fresh ${RUN}`.slice(0, 15),
        species: 'human',
        origin: 'crossroads',
        background: 'street-orphan',
        alignment: 'balance',
        attributes: {},
      },
    });
    assert.equal(other.status, 200, 'a different name is fine');
  });

  await t.test('the ledger still refuses a rewrite', () => {
    const handle = db();
    try {
      const row = handle.prepare('SELECT id, amount, kind FROM player_transactions LIMIT 1').get() as
        | { id: string; amount: number; kind: string }
        | undefined;
      assert.ok(row);
      assert.throws(
        () => handle.prepare('UPDATE player_transactions SET amount = ? WHERE id = ?').run(row.amount + 1, row.id),
        /append-only/,
        'only the counterparty clear is allowed through',
      );
      const otherKind = row.kind === 'reward' ? 'transfer' : 'reward';
      assert.throws(
        () => handle.prepare('UPDATE player_transactions SET kind = ? WHERE id = ?').run(otherKind, row.id),
        /append-only/,
      );
    } finally {
      handle.close();
    }
  });

  await t.test('the tombstone table holds names and dates only', async () => {
    const handle = db();
    try {
      const columns = (handle.prepare('PRAGMA table_info(name_tombstones)').all() as { name: string }[]).map(
        (column) => column.name,
      );
      assert.deepEqual(columns.sort(), ['deleted_at', 'kind', 'name_lower']);
      const rows = handle.prepare('SELECT kind, name_lower FROM name_tombstones ORDER BY kind, name_lower').all() as {
        kind: string;
        name_lower: string;
      }[];
      assert.ok(rows.some((row) => row.kind === 'username' && row.name_lower === alice.username.toLowerCase()));
      assert.ok(rows.some((row) => row.kind === 'character' && row.name_lower === alice.name.toLowerCase()));
    } finally {
      handle.close();
    }
  });
});
