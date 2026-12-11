/**
 * The Oracle's dialogue: the vertical slice of the dialogue system.
 *
 * Content rules: exactly one tree, the Oracle's, with 7–9 nodes, every link
 * resolving and the only cycles running back to the root. API rules: the client
 * sends a choice and never a node, an out-of-turn choice is refused, and a
 * second start resumes the node the character was standing on. Persistence:
 * visits are one row per node, the conversation closes cleanly and the flags
 * survive.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIALOGUES, DIALOGUE_BY_NPC, DIALOGUE_LABEL_LIMIT, DIALOGUE_TEXT_LIMIT } from '../server/content/dialogues.ts';
import { NPCS } from '../server/content/worlds.ts';
import { validateContent } from '../server/content/index.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8899;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-dialogue-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let log = '';
let cookie = '';
let charId = '';
let seq = 0;

/* ------------------------------------------------------------------ content --- */

const oracle = DIALOGUES[0]!;
const nodeById = new Map(oracle.nodes.map((node) => [node.id, node]));

test('there is exactly one dialogue and it belongs to the Oracle', () => {
  assert.equal(DIALOGUES.length, 1, 'one tree proves the engine');
  assert.equal(oracle.id, 'oracle-first-talk');
  assert.equal(oracle.npcId, 'the-oracle');
  assert.equal(oracle.startNodeId, 'oracle-root');
  assert.ok(
    NPCS.some((npc) => npc.id === oracle.npcId && npc.locationId === 'nexus-plaza'),
    'the Oracle stands at Nexus Plaza',
  );
  assert.equal(DIALOGUE_BY_NPC.size, 1, 'no other NPC has a tree yet');
  assert.equal(validateContent().length, 0, `content errors:\n${validateContent().join('\n')}`);
});

test('the Oracle tree has 7 to 9 nodes and every line fits the UI', () => {
  assert.ok(oracle.nodes.length >= 7 && oracle.nodes.length <= 9, `saw ${oracle.nodes.length} nodes`);
  const speech = new Set(oracle.nodes.map((node) => node.id)).size;
  assert.equal(speech, oracle.nodes.length, 'node ids are unique');
  for (const node of oracle.nodes) {
    assert.ok(node.text.length > 0 && node.text.length <= DIALOGUE_TEXT_LIMIT, `${node.id} text length`);
    assert.ok(node.choices.length >= 1, `${node.id} has a way out`);
    const ids = new Set<string>();
    for (const choice of node.choices) {
      assert.ok(choice.label.length > 0 && choice.label.length <= DIALOGUE_LABEL_LIMIT, `${node.id} label length`);
      assert.ok(!ids.has(choice.id), `${node.id} repeats choice ${choice.id}`);
      ids.add(choice.id);
      if (choice.nextNodeId !== null) assert.ok(nodeById.has(choice.nextNodeId), `${node.id} -> ${choice.nextNodeId}`);
    }
  }
});

test('every node is reachable and the only back edges return to the root', () => {
  const reached = new Set<string>();
  const stack = [oracle.startNodeId];
  while (stack.length) {
    const id = stack.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    for (const choice of nodeById.get(id)!.choices) {
      if (choice.nextNodeId !== null) stack.push(choice.nextNodeId);
    }
  }
  assert.deepEqual([...reached].sort(), oracle.nodes.map((node) => node.id).sort(), 'no dead node');

  // A depth-first walk that tolerates one thing only: a link back to the root.
  const onPath = new Set<string>();
  const explore = (id: string): void => {
    if (onPath.has(id)) assert.fail(`cycle through ${id} that does not pass the root`);
    onPath.add(id);
    for (const choice of nodeById.get(id)!.choices) {
      const next = choice.nextNodeId;
      if (next === null || next === oracle.startNodeId) {
        if (next === oracle.startNodeId) assert.equal(id === oracle.startNodeId, false, 'the root loops to itself');
        continue;
      }
      explore(next);
    }
    onPath.delete(id);
  };
  explore(oracle.startNodeId);
});

test('the tree sets three flags and nothing else', () => {
  const flags = oracle.nodes.flatMap((node) =>
    node.choices.flatMap((choice) => (choice.setsFlag ? [choice.setsFlag] : [])),
  );
  assert.deepEqual(flags.sort(), ['asked-ledger', 'asked-number', 'asked-self']);
  for (const node of oracle.nodes) {
    for (const choice of node.choices) {
      assert.equal(choice.requiresQuest, undefined, 'this slice has no quest-gated lines');
    }
  }
});

/* ---------------------------------------------------------------------- http --- */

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

/** Registers a fresh account and returns its session cookie plus character id. */
async function newPlayer(): Promise<{ session: string; id: string }> {
  seq += 1;
  const letters = Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join(
    '',
  );
  const name = `Oracle ${letters}`;
  const register = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: `oracle_${seq}_${Math.random().toString(36).slice(2, 8)}`,
      password: 'multiverse-123',
    }),
  });
  assert.equal(register.status, 200, 'the account registers');
  const session = (register.headers.getSetCookie?.() ?? [])
    .find((entry) => entry.startsWith('mv_session='))!
    .split(';')[0]!;
  const created = await fetch(`${BASE}/api/characters`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: session },
    body: JSON.stringify({
      name,
      species: 'vaelin',
      origin: 'crossroads',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 5, vit: 5 },
    }),
  });
  assert.equal(created.status, 200, `character is created: ${JSON.stringify(await created.clone().json())}`);
  const body = (await created.json()) as { state: { character: { id: string } } };
  return { session, id: body.state.character.id };
}

async function start(npcId = 'the-oracle') {
  return api('/api/dialogue/start', { npcId });
}

async function choose(nodeId: string, choiceId: string, dialogueId = 'oracle-first-talk') {
  return api('/api/dialogue/choose', { dialogueId, nodeId, choiceId });
}

test('the Oracle answers over HTTP and the client never sends a node', { timeout: 90_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
  });

  await t.test('an unauthenticated call is refused like a quest call', async () => {
    const saved = cookie;
    cookie = '';
    const started = await start();
    assert.equal(started.status, 401);
    assert.equal(started.body.error.code, 'unauthenticated');
    cookie = saved;
  });

  await t.test('start opens the root node and records the visit', async () => {
    const player = await newPlayer();
    cookie = player.session;
    charId = player.id;

    const started = await start();
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'oracle-first-talk');
    assert.equal(started.body.resumed, false);
    assert.equal(started.body.node.id, 'oracle-root');
    assert.equal(started.body.node.speaker, 'oracle');
    assert.deepEqual(
      started.body.node.choices.map((choice: any) => choice.label),
      ['What is my number?', 'What does the Ledger want?', 'What am I?'],
    );
    assert.deepEqual(started.body.flags, []);
  });

  await t.test('a branch plays to an end and the flags stick', async () => {
    const number = await choose('oracle-root', 'ask-number');
    assert.equal(number.status, 200, JSON.stringify(number.body));
    assert.equal(number.body.node.id, 'oracle-number');
    assert.deepEqual(number.body.flags, ['asked-number']);
    assert.ok(!number.body.node.text.includes('oracle'), 'the server sends a node view, not the tree');

    const doors = await choose('oracle-number', 'go-doors');
    assert.equal(doors.status, 200);
    assert.equal(doors.body.node.id, 'oracle-doors');
    assert.ok(doors.body.node.text.includes('Number Nine Thousand'), 'the branch names the real first door');
    assert.ok(doors.body.node.text.includes('Farmland With Teeth'), 'and the door with teeth');

    const ended = await choose('oracle-doors', 'leave');
    assert.equal(ended.status, 200);
    assert.equal(ended.body.ended, true);
    assert.equal(ended.body.node, null);
  });

  await t.test('the API refuses an unknown NPC, dialogue, node and choice', async () => {
    const noTree = await start('instructor-martial');
    assert.equal(noTree.status, 404, 'an NPC without a dialogue has no start');
    assert.equal(noTree.body.error.code, 'no_dialogue');

    const noNpc = await start('nobody-at-all');
    assert.equal(noNpc.status, 404);
    assert.equal(noNpc.body.error.code, 'no_npc');

    const reopened = await start();
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.node.id, 'oracle-root', 'a closed conversation starts at the root again');

    const noDialogue = await choose('oracle-root', 'ask-number', 'no-such-dialogue');
    assert.equal(noDialogue.status, 400);
    assert.equal(noDialogue.body.error.code, 'no_dialogue');

    const wrongNode = await choose('oracle-number', 'ask-number');
    assert.equal(wrongNode.status, 400, 'a node the character is not standing on is refused');
    assert.equal(wrongNode.body.error.code, 'not_current');

    const missingNode = await choose('oracle-root', 'no-such-choice');
    assert.equal(missingNode.status, 400);
    assert.equal(missingNode.body.error.code, 'no_choice');
  });

  await t.test('a second start resumes the current node instead of the root', async () => {
    const moved = await choose('oracle-root', 'ask-ledger');
    assert.equal(moved.status, 200);
    assert.equal(moved.body.node.id, 'oracle-ledger');

    const resumed = await start();
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.resumed, true);
    assert.equal(resumed.body.node.id, 'oracle-ledger', 'start resumes, it does not reset');
    assert.deepEqual(resumed.body.flags, ['asked-number', 'asked-ledger']);

    const again = await choose('oracle-ledger', 'ask-debt');
    assert.equal(again.body.node.id, 'oracle-debt');
    const ended = await choose('oracle-debt', 'leave');
    assert.equal(ended.body.ended, true);
  });

  await t.test('visits are one row per node and the flags are stored', async () => {
    const db = new DatabaseSync(DB_PATH);
    try {
      const rows = db
        .prepare('SELECT node_id FROM character_dialogue_visits WHERE character_id = ? ORDER BY node_id')
        .all(charId) as { node_id: string }[];
      assert.deepEqual(
        rows.map((row) => row.node_id),
        ['oracle-debt', 'oracle-doors', 'oracle-ledger', 'oracle-number', 'oracle-root'],
        'five distinct nodes, one row each, no duplicates',
      );
      const state = db
        .prepare('SELECT current_node_id, flags_json FROM character_dialogue_state WHERE character_id = ?')
        .get(charId) as { current_node_id: string; flags_json: string };
      assert.equal(state.current_node_id, '', 'leaving closes the conversation');
      assert.deepEqual(JSON.parse(state.flags_json), ['asked-number', 'asked-ledger']);
    } finally {
      db.close();
    }
  });
});

test('every branch and every end of the Oracle tree is reachable', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const player = await newPlayer();
  cookie = player.session;
  charId = player.id;

  const startOnce = await start();
  assert.equal(startOnce.status, 200, JSON.stringify(startOnce.body));

  // A: number -> doors -> end.
  assert.equal((await choose('oracle-root', 'ask-number')).body.node.id, 'oracle-number');
  assert.equal((await choose('oracle-number', 'go-doors')).body.node.id, 'oracle-doors');
  assert.equal(
    (await choose('oracle-doors', 'again')).body.node.id,
    'oracle-root',
    'ask something else returns to the root',
  );
  // B: ledger -> debt -> end.
  assert.equal((await choose('oracle-root', 'ask-ledger')).body.node.id, 'oracle-ledger');
  assert.equal((await choose('oracle-ledger', 'ask-debt')).body.node.id, 'oracle-debt');
  assert.equal((await choose('oracle-debt', 'again')).body.node.id, 'oracle-root');
  // C: self -> teeth -> end.
  assert.equal((await choose('oracle-root', 'ask-self')).body.node.id, 'oracle-self');
  assert.equal((await choose('oracle-self', 'ask-teeth')).body.node.id, 'oracle-teeth');
  const closed = await choose('oracle-teeth', 'leave');
  assert.equal(closed.body.ended, true);

  const db = new DatabaseSync(DB_PATH);
  try {
    const seen = db.prepare('SELECT node_id FROM character_dialogue_visits WHERE character_id = ?').all(charId) as {
      node_id: string;
    }[];
    assert.deepEqual(
      seen.map((row) => row.node_id).sort(),
      oracle.nodes.map((node) => node.id).sort(),
      'a full walk touches every node once',
    );
    const flags = JSON.parse(
      (
        db.prepare('SELECT flags_json FROM character_dialogue_state WHERE character_id = ?').get(charId) as {
          flags_json: string;
        }
      ).flags_json,
    ) as string[];
    assert.deepEqual(flags.sort(), ['asked-ledger', 'asked-number', 'asked-self']);
  } finally {
    db.close();
  }
});
