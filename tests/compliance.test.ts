/**
 * Compliance guards for the legal baseline: the age gate, the two legal pages,
 * and the three things the game must stay free of.
 *
 * The file guards fail the build if a later batch loads a third-party font, adds
 * an analytics or session-replay vendor, or drops a required disclosure from the
 * Privacy Policy. The API tests boot a real server on a throwaway database and
 * prove the register route refuses a missing age confirmation and that an old
 * account is asked once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8841;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-compliance-'));
const DB_PATH = join(workDir, 'test.db');

/* ------------------------------------------------------------ file guards -- */

const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.html', '.js', '.mjs', '.json']);

/** Every readable source file under one directory, skipping node_modules. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    const info = statSync(path);
    if (info.isDirectory()) sourceFiles(path, out);
    else if (TEXT_EXTENSIONS.has(extname(entry))) out.push(path);
  }
  return out;
}

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

test('no page loads a third-party font', () => {
  const files = sourceFiles(join(ROOT, 'web'));
  assert.ok(files.length > 20, `expected the web sources, found ${files.length}`);
  for (const file of files) {
    const text = read(file);
    assert.ok(!text.includes('fonts.googleapis.com'), `${file} loads Google Fonts`);
    assert.ok(!text.includes('fonts.gstatic.com'), `${file} loads a gstatic font`);
    // A remote @import is the other way a font gets in.
    assert.doesNotMatch(text, /@import\s+(url\()?\s*['"]?https?:/i, `${file} imports a remote stylesheet`);
  }
});

test('the client declares no analytics or session-replay vendor', () => {
  const pattern = /posthog|mixpanel|hotjar|fullstory|logrocket|gtag\(|google-analytics|clarity\.ms|segment\.io/i;
  for (const dir of [join(ROOT, 'server'), join(ROOT, 'web', 'src')]) {
    for (const file of sourceFiles(dir)) {
      assert.doesNotMatch(read(file), pattern, `${file} names a tracking vendor`);
    }
  }
});

test('the privacy policy states what the game collects', () => {
  const text = read(join(ROOT, 'web', 'src', 'panels', 'Legal.tsx'));
  for (const phrase of [
    'username',
    'password hash',
    'session cookie',
    'IP address',
    'rate limiting',
    'telemetry',
    '14 days',
  ]) {
    assert.ok(text.toLowerCase().includes(phrase.toLowerCase()), `privacy policy never mentions ${phrase}`);
  }
});

test('the privacy policy states what the game does not collect', () => {
  const text = read(join(ROOT, 'web', 'src', 'panels', 'Legal.tsx')).toLowerCase();
  for (const phrase of ['no email', 'no date of birth', 'no card or bank data', 'no location', 'no third-party analytics']) {
    assert.ok(text.includes(phrase), `privacy policy never says ${phrase}`);
  }
  assert.ok(text.includes('never sold'), 'privacy policy never rules out selling data');
});

test('both legal pages carry the contact details the game answers on', () => {
  const text = read(join(ROOT, 'web', 'src', 'panels', 'Legal.tsx'));
  assert.ok(text.includes('jiinzaa@gmail.com'), 'the legal pages name no contact address');
  assert.match(text, /takedown/i, 'the legal pages say nothing about takedown notices');
  assert.match(text, /13 years of age or older/i, 'the terms never state the age floor');
  assert.match(text, /18 or older, or have a parent or guardian/i, 'the terms state the purchase age gate');
});

test('the legal pages disclose paid power, gacha odds, refunds and Stripe', () => {
  const text = read(join(ROOT, 'web', 'src', 'panels', 'Legal.tsx'));
  assert.doesNotMatch(text, /takes no money|nothing in the game is sold for real money|no premium currency/i, 'legal no longer claims the game takes no money');
  for (const phrase of [
    'power is sold here',
    'Randomized items',
    'legendary 1%, epic 9%, rare 30%, common 60%',
    'within 30 pulls',
    'within 90 pulls',
    '14 days of purchase for unused items',
    'chargeback',
    'Stripe',
    'never sold to advertisers',
    'cleared to NULL',
    'No trading accounts, gold or items for real money',
  ]) {
    assert.ok(text.toLowerCase().includes(phrase.toLowerCase()), `legal never states ${phrase}`);
  }
});

test('store-shaped panels name gold and disclose the premium store plainly', () => {
  const flat = (path: string) => read(join(ROOT, path)).replace(/\s+/g, ' ');
  const cosmetics = flat('web/src/panels/Cosmetics.tsx');
  assert.match(cosmetics, /paid for with gold earned in play or claimed free from the season pass/i);
  assert.match(cosmetics, /Premium Store/i);
  assert.match(cosmetics, /nothing here changes a stat/i);
  assert.doesNotMatch(cosmetics, /The store is closed\./, 'a failed load names the wardrobe, not a store closing');
  assert.doesNotMatch(cosmetics, /label: 'For sale'|counts\.store\} for sale/, 'the filter names gold, not a vague sale');

  const store = flat('web/src/panels/Store.tsx');
  assert.match(store, /These items grant power\./i);
  assert.match(store, /Payments are not enabled yet/i);
  assert.match(store, /Stripe/i);
  assert.match(store, /18 or older, or I have a parent or guardian’s consent/i);
  assert.match(store, /Refund policy/i);

  const daily = flat('web/src/panels/Daily.tsx');
  assert.match(daily, /cheapest cosmetic sold for gold/i);
  assert.match(daily, /free pass track costs nothing/i);
  assert.doesNotMatch(daily, /cheapest store item/i, 'daily does not imply a paid store');

  const character = flat('web/src/panels/Character.tsx');
  assert.match(
    character,
    /buy them with gold, earn them free from the season pass, or buy premium looks with Aether Shards in the Premium Store/i,
  );
});

test('ceiling copy names where effort stops paying', () => {
  const flat = (path: string) => read(join(ROOT, path)).replace(/\s+/g, ' ');
  const character = flat('web/src/panels/Character.tsx');
  assert.doesNotMatch(character, /— no cap/, 'attribute lines no longer imply endless effect');
  assert.match(
    character,
    /critical chance, gathering luck, evasion and damage-over-time cut stop at 100%/,
    'the sheet names where rolls cap',
  );
  assert.match(character, /escape at 100% always gets away/);
  assert.match(character, /merchant prices stop at 1 gold, and a sale never pays more than the merchant asks/);
  assert.match(character, /Top tier\. \$\{trade\.title\} earned\. Further points add nothing\./);
  assert.match(character, /Highest rank achieved\. Further reputation adds nothing\./);

  const guild = flat('web/src/panels/Guild.tsx');
  assert.match(guild, /Guild experience earned past this adds nothing\./);
});

test('Stripe is the only payment provider and card data never enters the source', () => {
  const otherProvider = /paypal|paddle|braintree|lemonsqueezy|patreon|ko-fi|buymeacoffee|shopify/i;
  const cardFields = /\b(card_number|cardnumber|cvv|cvc|pan|iban)\b/i;
  for (const dir of ['server', 'web/src', 'shared']) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      const text = read(file);
      assert.doesNotMatch(text, otherProvider, `${file} names a second payment provider`);
      assert.doesNotMatch(text, cardFields, `${file} carries a card-data field`);
      // The secret key belongs in the environment only, never hardcoded.
      assert.doesNotMatch(text, /sk_(test|live)_[A-Za-z0-9]{10,}/, `${file} hardcodes a Stripe secret key`);
      assert.doesNotMatch(text, /whsec_[A-Za-z0-9]{10,}/, `${file} hardcodes a webhook secret`);
    }
  }
  assert.doesNotMatch(read(join(ROOT, 'package.json')), otherProvider, 'package.json adds a second payment provider');
});

/* ------------------------------------------------------------------- API --- */

let server: ChildProcess | null = null;
let log = '';
let cookie = '';

async function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      MULTIVERSE_DB: DB_PATH,
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  server.stderr!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  const started = Date.now();
  while (Date.now() - started < 20_000) {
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
  const dying = server;
  server = null;
  if (!dying || dying.exitCode !== null) return;
  await new Promise<void>((done) => {
    dying.once('exit', () => done());
    dying.kill('SIGTERM');
    setTimeout(() => {
      dying.kill('SIGKILL');
      done();
    }, 4000).unref();
  });
}

async function api(path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const entry of res.headers.getSetCookie?.() ?? []) {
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

function db(): DatabaseSync {
  const handle = new DatabaseSync(DB_PATH);
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}

test('the age gate and the legal pages', { timeout: 90_000 }, async (t) => {
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });
  await startServer();

  await t.test('register is refused without the age confirmation', async () => {
    const refused = await api('/api/auth/register', {
      username: `nogate_${Date.now() % 100000}`,
      password: 'multiverse-123',
    });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'age_confirmation_required');
    assert.match(refused.body.error.message, /13/);
  });

  await t.test('register is refused when the confirmation is false', async () => {
    const refused = await api('/api/auth/register', {
      username: `nogate2_${Date.now() % 100000}`,
      password: 'multiverse-123',
      ageConfirmed: false,
    });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'age_confirmation_required');
  });

  const username = `age_${Math.random().toString(36).slice(2, 8)}`;

  await t.test('register succeeds with the confirmation and stores the timestamp', async () => {
    const ok = await api('/api/auth/register', { username, password: 'multiverse-123', ageConfirmed: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(cookie, 'registration sets a session cookie');

    const handle = db();
    const row = handle.prepare('SELECT age_confirmed_at FROM users WHERE username_lower = ?').get(username) as
      { age_confirmed_at: number | null } | undefined;
    handle.close();
    assert.ok(row, 'the account exists');
    assert.ok(Number(row!.age_confirmed_at) > 0, 'the attestation is stored as a timestamp');
  });

  await t.test('a confirmed account is not asked again', async () => {
    const me = await api('/api/me');
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.user.ageConfirmed, true);
  });

  await t.test('an old account is asked once and the answer is idempotent', async () => {
    // An account made before the gate: its column is still NULL.
    const handle = db();
    handle.prepare('UPDATE users SET age_confirmed_at = NULL WHERE username_lower = ?').run(username);
    handle.close();

    const before = await api('/api/me');
    assert.equal(before.body.user.ageConfirmed, false, 'an unconfirmed account is flagged');

    const first = await api('/api/auth/confirm-age', { ageConfirmed: true });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.ageConfirmed, true);

    const after = await api('/api/me');
    assert.equal(after.body.user.ageConfirmed, true);

    const stamp = db();
    const firstStamp = (
      stamp.prepare('SELECT age_confirmed_at FROM users WHERE username_lower = ?').get(username) as {
        age_confirmed_at: number;
      }
    ).age_confirmed_at;
    stamp.close();

    const second = await api('/api/auth/confirm-age', { ageConfirmed: true });
    assert.equal(second.status, 200);

    const again = db();
    const secondStamp = (
      again.prepare('SELECT age_confirmed_at FROM users WHERE username_lower = ?').get(username) as {
        age_confirmed_at: number;
      }
    ).age_confirmed_at;
    again.close();
    assert.equal(secondStamp, firstStamp, 'a second answer does not rewrite when the player agreed');
  });

  await t.test('the legacy attestation cannot be bypassed without the checkbox', async () => {
    const refused = await api('/api/auth/confirm-age', {});
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'age_confirmation_required');

    const falseAnswer = await api('/api/auth/confirm-age', { ageConfirmed: false });
    assert.equal(falseAnswer.status, 400, JSON.stringify(falseAnswer.body));
    assert.equal(falseAnswer.body.error.code, 'age_confirmation_required');
  });

  await t.test('the age prompt is not a way to read a date of birth', async () => {
    // Nothing on the account or in the answer carries a birth date.
    const handle = db();
    const columns = (handle.prepare("SELECT name FROM pragma_table_info('users')").all() as { name: string }[]).map(
      (row) => row.name,
    );
    handle.close();
    for (const banned of ['birth', 'dob', 'email', 'birthday']) {
      assert.ok(!columns.some((name) => name.toLowerCase().includes(banned)), `users table gained a ${banned} column`);
    }
  });
});
