import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8833;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-arena-capwin-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let log = '';

async function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), MULTIVERSE_DB: DB_PATH, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (chunk: Buffer) => { log += chunk.toString(); });
  server.stderr!.on('data', (chunk: Buffer) => { log += chunk.toString(); });
  const started = Date.now();
  while (Date.now() - started < 12_000) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`server did not become healthy\\n${log}`);
}

async function stopServer(): Promise<void> {
  if (!server) return;
  const dying = server;
  server = null;
  await new Promise<void>((done) => {
    dying.once('exit', () => done());
    dying.kill('SIGTERM');
    setTimeout(() => { dying.kill('SIGKILL'); done(); }, 3000).unref();
  });
}

async function api(client: { cookie: string } | null, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(client ? { Cookie: client.cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

async function registerCharacter(prefix: string): Promise<{ cookie: string; charId: string; name: string }> {
  const suffix = Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x');
  const name = `${prefix} ${suffix}`;
  const username = `${prefix.toLowerCase()}${suffix}`;
  const register = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'multiverse-123', ageConfirmed: true }),
  });
  assert.equal(register.status, 200);
  const cookie = (register.headers.getSetCookie?.() ?? []).find((e) => e.startsWith('mv_session='))!.split(';')[0]!;
  const created = await fetch(`${BASE}/api/characters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name, species: 'vaelin', origin: 'verdant-frontier', background: 'street-orphan', alignment: 'balance', attributes: { str: 4, vit: 6 } }),
  });
  const payload = (await created.json()) as any;
  assert.equal(created.status, 200);
  return { cookie, charId: payload.state.character.id, name };
}

function db(): DatabaseSync {
  const handle = new DatabaseSync(DB_PATH);
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}


test('a defender win beyond the daily cap is unrated', async (t) => {
  await startServer();
  t.after(async () => { await stopServer(); rmSync(workDir, { recursive: true, force: true }); });

  const challenger = await registerCharacter('Chal');
  const defender = await registerCharacter('Def');

  const defense = await api(defender, '/api/arena/defense', { tactics: 'balanced', refresh: true });
  assert.equal(defense.status, 200);

  const handle = db();
  const season = (handle.prepare("SELECT season FROM pvp_defense_teams WHERE char_id = ?").get(defender.charId) as { season: string }).season;
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    handle.prepare(
      `INSERT INTO pvp_matches (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating, seed, state_json, winner_char_id, rated, created_at, started_at, last_action_at, turn_deadline, finished_at)
       VALUES (?, ?, 'async', 'finished', ?, ?, 1000, 1000, 'seed', '{}', ?, 1, ?, ?, ?, ?, ?)`,
    ).run(`capwin-fixture-${i}`, season, challenger.charId, defender.charId, challenger.charId, now - 5000, now - 5000, now - 5000, now, now);
  }
  handle.close();

  const started = await api(challenger, '/api/arena/async', {});
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const matchId = started.body.match.id;

  // Challenger forfeits, so the defender wins.
  const forfeited = await api(challenger, '/api/arena/forfeit', { matchId });
  assert.equal(forfeited.status, 200, JSON.stringify(forfeited.body));
  assert.equal(forfeited.body.match.outcome, 'defeat');

  const logText = forfeited.body.match.log.map((e: any) => e.text).join(' ');
  assert.match(logText, /daily rated-defense/i, 'the result explains the cap');
  assert.equal(forfeited.body.match.ratingDelta, 0, 'the capped defense win moves no rating');
});
