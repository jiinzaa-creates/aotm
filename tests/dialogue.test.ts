/**
 * Dialogue: fourteen trees on one engine, one for every quest giver.
 *
 * Content rules: one tree per NPC, the Oracle's 7–9 nodes and the thirteen
 * chain givers at 5–7, every link resolving, the only cycles running back to a
 * root, and each giver naming their real quest chain in its real order.
 *
 * API rules: the client sends a choice and never a node, an out-of-turn choice
 * is refused, an NPC without a tree answers 404, and a second start resumes the
 * node the character was standing on. Persistence: visits are one row per node,
 * the conversation closes cleanly and the flags survive.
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
import { QUESTS as ALL_QUESTS } from '../server/content/quests.ts';
import { validateContent } from '../server/content/index.ts';
import type { DialogueDef } from '../server/core.ts';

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

const oracle = DIALOGUES.find((tree) => tree.id === 'oracle-first-talk')!;
const holt = DIALOGUES.find((tree) => tree.id === 'holt-first-talk')!;
const foreman = DIALOGUES.find((tree) => tree.id === 'foreman-first-talk')!;
const elder = DIALOGUES.find((tree) => tree.id === 'elder-first-talk')!;
const lu = DIALOGUES.find((tree) => tree.id === 'lu-first-talk')!;
const correspondent = DIALOGUES.find((tree) => tree.id === 'correspondent-first-talk')!;
const sella = DIALOGUES.find((tree) => tree.id === 'sella-first-talk')!;
const maelin = DIALOGUES.find((tree) => tree.id === 'maelin-first-talk')!;
const vale = DIALOGUES.find((tree) => tree.id === 'vale-first-talk')!;
const ren = DIALOGUES.find((tree) => tree.id === 'ren-first-talk')!;
const aoi = DIALOGUES.find((tree) => tree.id === 'aoi-first-talk')!;
const herald = DIALOGUES.find((tree) => tree.id === 'herald-first-talk')!;
const wick = DIALOGUES.find((tree) => tree.id === 'wick-first-talk')!;
const wren = DIALOGUES.find((tree) => tree.id === 'wren-first-talk')!;
const newcomers = [holt, foreman, elder, lu, correspondent, sella, maelin, vale, ren, aoi, herald, wick, wren];

function nodeMap(def: DialogueDef): Map<string, DialogueDef['nodes'][number]> {
  return new Map(def.nodes.map((node) => [node.id, node]));
}

/** The chain by prereq, which is the order the game actually unlocks it in. */
function chainFor(npcId: string) {
  const owned = ALL_QUESTS.filter((quest) => quest.giver === npcId);
  const chain = [owned.find((quest) => quest.prereq.length === 0)!];
  for (;;) {
    const last = chain[chain.length - 1]!;
    const next = owned.find((quest) => quest.prereq.includes(last.id));
    if (!next) break;
    chain.push(next);
  }
  return chain;
}

test('there are fourteen trees, one per quest giver, and each stands where its NPC does', () => {
  assert.deepEqual(
    DIALOGUES.map((tree) => tree.id).sort(),
    [
      'aoi-first-talk',
      'correspondent-first-talk',
      'elder-first-talk',
      'foreman-first-talk',
      'herald-first-talk',
      'holt-first-talk',
      'lu-first-talk',
      'maelin-first-talk',
      'oracle-first-talk',
      'ren-first-talk',
      'sella-first-talk',
      'vale-first-talk',
      'wick-first-talk',
      'wren-first-talk',
    ],
    'fourteen trees and no more',
  );
  assert.equal(DIALOGUE_BY_NPC.size, 14, 'one tree per NPC, never two');
  const posts: [DialogueDef, string, string][] = [
    [oracle, 'the-oracle', 'nexus-plaza'],
    [holt, 'captain-holt', 'uptown-precinct'],
    [foreman, 'foreman-ix', 'dustport'],
    [elder, 'peak-elder', 'outer-steps'],
    [lu, 'archivist-lu', 'paper-ward'],
    [correspondent, 'the-correspondent', 'event-horizon'],
    [sella, 'registrar-sella', 'mirror-harbour'],
    [maelin, 'warden-maelin', 'hedgegate'],
    [vale, 'sister-vale', 'cinderfall'],
    [ren, 'elder-ren', 'bamboo-crossing'],
    [aoi, 'shrine-maiden-aoi', 'wisteria-road'],
    [herald, 'the-herald', 'first-gate'],
    [wick, 'keeper-wick', 'lamp-of-hours'],
    [wren, 'wren-halloway', 'orchard-yard'],
  ];
  const givers = NPCS.filter((person) => person.role === 'quest');
  assert.equal(givers.length, 14, 'the game has fourteen quest givers');
  assert.deepEqual(
    givers.map((person) => person.id).sort(),
    DIALOGUES.map((tree) => tree.npcId).sort(),
    'every quest giver has a tree and no one else does',
  );
  for (const [def, npcId, locationId] of posts) {
    assert.equal(def.npcId, npcId);
    const npc = NPCS.find((person) => person.id === npcId);
    assert.ok(npc, `${npcId} exists`);
    assert.equal(npc!.locationId, locationId, `${npcId} stands at ${locationId}`);
    assert.ok(nodeMap(def).has(def.startNodeId), `${def.id} has a start node`);
  }
  assert.equal(validateContent().length, 0, `content errors:\n${validateContent().join('\n')}`);
});

test('the Oracle keeps her 7 to 9 nodes and her four flags', () => {
  assert.ok(oracle.nodes.length >= 7 && oracle.nodes.length <= 9, `saw ${oracle.nodes.length} nodes`);
  const flags = oracle.nodes.flatMap((node) =>
    node.choices.flatMap((choice) => (choice.setsFlag ? [choice.setsFlag] : [])),
  );
  assert.deepEqual(flags.sort(), ['asked-first-steps', 'asked-ledger', 'asked-number', 'asked-self']);
});

test('each new tree has 5 to 7 nodes and every line fits the UI', () => {
  for (const def of newcomers) {
    assert.ok(def.nodes.length >= 5 && def.nodes.length <= 7, `${def.id} saw ${def.nodes.length} nodes`);
    const ids = new Set(def.nodes.map((node) => node.id));
    assert.equal(ids.size, def.nodes.length, `${def.id} node ids are unique`);
    for (const node of def.nodes) {
      assert.ok(node.text.length > 0 && node.text.length <= DIALOGUE_TEXT_LIMIT, `${node.id} text length`);
      assert.ok(node.choices.length >= 1 && node.choices.length <= 3, `${node.id} has 1 to 3 choices`);
      const choiceIds = new Set<string>();
      for (const choice of node.choices) {
        assert.ok(
          choice.label.length > 0 && choice.label.length <= DIALOGUE_LABEL_LIMIT,
          `${node.id} choice ${choice.id} label length`,
        );
        assert.ok(!choiceIds.has(choice.id), `${node.id} repeats choice ${choice.id}`);
        choiceIds.add(choice.id);
        if (choice.nextNodeId !== null) assert.ok(ids.has(choice.nextNodeId), `${node.id} -> ${choice.nextNodeId}`);
      }
    }
  }
});

test('every node of every tree is reachable and the only back edges return to the root', () => {
  for (const def of DIALOGUES) {
    const nodes = nodeMap(def);
    const reached = new Set<string>();
    const stack = [def.startNodeId];
    while (stack.length) {
      const id = stack.pop()!;
      if (reached.has(id)) continue;
      reached.add(id);
      for (const choice of nodes.get(id)!.choices) {
        if (choice.nextNodeId !== null) stack.push(choice.nextNodeId);
      }
    }
    assert.deepEqual([...reached].sort(), def.nodes.map((node) => node.id).sort(), `${def.id} has no dead node`);

    // A depth-first walk that tolerates one thing only: a link back to the root.
    const onPath = new Set<string>();
    const explore = (id: string): void => {
      if (onPath.has(id)) assert.fail(`${def.id} cycles through ${id} without passing the root`);
      onPath.add(id);
      for (const choice of nodes.get(id)!.choices) {
        const next = choice.nextNodeId;
        if (next === null || next === def.startNodeId) {
          if (next === def.startNodeId) assert.notEqual(id, def.startNodeId, `${def.id} root loops to itself`);
          continue;
        }
        explore(next);
      }
      onPath.delete(id);
    };
    explore(def.startNodeId);
  }
});

test('each new tree sets only asked-* flags and no line needs a quest', () => {
  const wanted: Record<string, string[]> = {
    'holt-first-talk': ['asked-license', 'asked-skyline', 'asked-subway'],
    'foreman-first-talk': ['asked-cradle', 'asked-scrap', 'asked-star'],
    'elder-first-talk': ['asked-after', 'asked-echo', 'asked-steps'],
    'lu-first-talk': ['asked-cull', 'asked-keep', 'asked-warden'],
    'correspondent-first-talk': ['asked-choir', 'asked-letters', 'asked-name'],
    'sella-first-talk': ['asked-hook', 'asked-lights', 'asked-petyr'],
    'maelin-first-talk': ['asked-hedge', 'asked-ledger', 'asked-rootmother'],
    'vale-first-talk': ['asked-ember', 'asked-settle', 'asked-throne'],
    'ren-first-talk': ['asked-graduates', 'asked-mist', 'asked-shrine'],
    'aoi-first-talk': ['asked-blade', 'asked-crater', 'asked-fall'],
    'herald-first-talk': ['asked-names', 'asked-shards', 'asked-sovereign'],
    'wick-first-talk': ['asked-burn', 'asked-keep', 'asked-time'],
    'wren-first-talk': ['asked-mother', 'asked-rows', 'asked-taker'],
  };
  for (const def of newcomers) {
    const flags = def.nodes.flatMap((node) =>
      node.choices.flatMap((choice) => (choice.setsFlag ? [choice.setsFlag] : [])),
    );
    assert.deepEqual(flags.sort(), wanted[def.id], `${def.id} flags`);
    for (const flag of flags) assert.ok(flag.startsWith('asked-'), `${flag} is an asked flag`);
    for (const node of def.nodes) {
      for (const choice of node.choices) {
        assert.equal(choice.requiresQuest, undefined, `${def.id} has no quest-gated line`);
      }
    }
  }
});

test('each new tree names its real quest chain, in the order the game unlocks it', () => {
  const speakers: [DialogueDef, string, string][] = [
    [holt, 'holt-license', 'captain-holt'],
    [foreman, 'foreman-star', 'foreman-ix'],
    [elder, 'elder-steps', 'peak-elder'],
    [lu, 'lu-cull', 'archivist-lu'],
    [correspondent, 'correspondent-letters', 'the-correspondent'],
    [sella, 'sella-hook', 'registrar-sella'],
    [maelin, 'maelin-hedge', 'warden-maelin'],
    [vale, 'vale-throne', 'sister-vale'],
    [ren, 'ren-mist', 'elder-ren'],
    [aoi, 'aoi-fall', 'shrine-maiden-aoi'],
    [herald, 'herald-names', 'the-herald'],
    [wick, 'wick-burn', 'keeper-wick'],
    [wren, 'wren-rows', 'wren-halloway'],
  ];
  for (const [def, nodeId, npcId] of speakers) {
    const chain = chainFor(npcId);
    assert.ok(chain.length >= 2 && chain.length <= 6, `${npcId} owns two to six steps, saw ${chain.length}`);
    const text = nodeMap(def).get(nodeId)!.text;
    let at = -1;
    for (const quest of chain) {
      const found = text.indexOf(quest.name, at + 1);
      assert.ok(found > at, `${def.id} names ${quest.name} after the step before it`);
      at = found;
    }
    const npc = NPCS.find((person) => person.id === npcId)!;
    assert.deepEqual(
      [...(npc.quests ?? [])].sort(),
      chain.map((quest) => quest.id).sort(),
      `${npcId} offers those five`,
    );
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
      ageConfirmed: true,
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

/** The world gates want a power rating the test character does not have; stand them there instead. */
function standAt(id: string, locationId: string): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.prepare('UPDATE characters SET location_id = ? WHERE id = ?').run(locationId, id);
  } finally {
    db.close();
  }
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
      ['What should I do first?', 'What is my number?', 'What does the Ledger want?'],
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

  await t.test(
    'the API refuses an unknown NPC, a dialogue-less NPC, an unknown dialogue, node and choice',
    async () => {
      const noTree = await start('merchant-reyes');
      assert.equal(noTree.status, 404, 'a merchant has no tree');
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
    },
  );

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

test('the three new trees play over HTTP at their own posts', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
  });

  const player = await newPlayer();
  cookie = player.session;
  charId = player.id;

  await t.test('Holt answers at the precinct and ends cleanly', async () => {
    standAt(charId, 'uptown-precinct');
    const started = await start('captain-holt');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'holt-first-talk');
    assert.equal(started.body.node.id, 'holt-root');
    assert.deepEqual(
      started.body.node.choices.map((choice: any) => choice.label),
      ['What does licensed mean here?', "What's in the subway?", 'The skyline breach \u2014 what happened?'],
    );

    const license = await choose('holt-root', 'ask-license', 'holt-first-talk');
    assert.equal(license.body.node.id, 'holt-license');
    assert.deepEqual(license.body.flags, ['asked-license']);
    assert.ok(license.body.node.text.includes('Skyline Breach'));
    const exam = await choose('holt-license', 'ask-exam', 'holt-first-talk');
    assert.equal(exam.body.node.id, 'holt-exam');
    const back = await choose('holt-exam', 'again', 'holt-first-talk');
    assert.equal(back.body.node.id, 'holt-root', 'the back edge returns to the root');
    const skyline = await choose('holt-root', 'ask-skyline', 'holt-first-talk');
    assert.equal(skyline.body.node.id, 'holt-skyline');
    const ended = await choose('holt-skyline', 'leave', 'holt-first-talk');
    assert.equal(ended.body.ended, true);
  });

  await t.test('IX answers at the dock', async () => {
    standAt(charId, 'dustport');
    const started = await start('foreman-ix');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'foreman-first-talk');
    assert.equal(started.body.node.id, 'foreman-root');

    const cradle = await choose('foreman-root', 'ask-cradle', 'foreman-first-talk');
    assert.equal(cradle.body.node.id, 'foreman-cradle');
    assert.deepEqual(cradle.body.flags, ['asked-cradle']);
    const core = await choose('foreman-cradle', 'ask-core', 'foreman-first-talk');
    assert.equal(core.body.node.id, 'foreman-core');
    const again = await choose('foreman-core', 'again', 'foreman-first-talk');
    assert.equal(again.body.node.id, 'foreman-root');
    const star = await choose('foreman-root', 'ask-star', 'foreman-first-talk');
    assert.equal(star.body.node.id, 'foreman-star');
    const left = await choose('foreman-star', 'leave', 'foreman-first-talk');
    assert.equal(left.body.ended, true);
  });

  await t.test('Yun answers on the outer steps, not the terrace', async () => {
    standAt(charId, 'cloud-terrace');
    const refused = await start('peak-elder');
    assert.equal(refused.status, 400, 'the elder is not standing on the terrace');
    assert.equal(refused.body.error.code, 'wrong_location');

    standAt(charId, 'outer-steps');
    const started = await start('peak-elder');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'elder-first-talk');
    assert.equal(started.body.node.id, 'elder-root');

    const echo = await choose('elder-root', 'ask-echo', 'elder-first-talk');
    assert.equal(echo.body.node.id, 'elder-echo');
    assert.deepEqual(echo.body.flags, ['asked-echo']);
    const abbot = await choose('elder-echo', 'ask-abbot', 'elder-first-talk');
    assert.equal(abbot.body.node.id, 'elder-abbot');
    const ended = await choose('elder-abbot', 'leave', 'elder-first-talk');
    assert.equal(ended.body.ended, true);
  });

  await t.test('a merchant with no tree answers 404 and each tree keeps its own progress', async () => {
    standAt(charId, 'uptown-precinct');
    const reyes = await start('merchant-reyes');
    assert.equal(reyes.status, 404);
    assert.equal(reyes.body.error.code, 'no_dialogue');

    const holtAgain = await start('captain-holt');
    assert.equal(holtAgain.body.resumed, false, 'that conversation was closed, so it starts at the root');
    assert.equal(holtAgain.body.node.id, 'holt-root');
    assert.deepEqual(holtAgain.body.flags, ['asked-license', 'asked-skyline'], 'the flags outlive the close');
    assert.equal((await choose('holt-root', 'ask-skyline', 'holt-first-talk')).body.node.id, 'holt-skyline');
    assert.equal((await choose('holt-skyline', 'ask-dust', 'holt-first-talk')).body.node.id, 'holt-roof');
    const standing = await choose('holt-roof', 'again', 'holt-first-talk');
    assert.equal(standing.body.node.id, 'holt-root');
    const resumed = await start('captain-holt');
    assert.equal(resumed.body.resumed, true, 'the open conversation resumes');
    assert.deepEqual(resumed.body.flags, ['asked-license', 'asked-skyline']);
    assert.equal((await choose('holt-root', 'ask-subway', 'holt-first-talk')).body.node.id, 'holt-subway');
    assert.equal((await choose('holt-subway', 'leave', 'holt-first-talk')).body.ended, true);
  });
});

test('the second roll-out trees play over HTTP at their own posts', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
  });

  const player = await newPlayer();
  cookie = player.session;
  charId = player.id;

  await t.test('Lu answers in the Paper Ward', async () => {
    standAt(charId, 'paper-ward');
    const started = await start('archivist-lu');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'lu-first-talk');
    assert.equal(started.body.node.id, 'lu-root');
    assert.deepEqual(
      started.body.node.choices.map((choice: any) => choice.label),
      ['What is a paper cull?', 'Who is the Warden?', 'What does the Court keep?'],
    );

    const cull = await choose('lu-root', 'ask-cull', 'lu-first-talk');
    assert.equal(cull.body.node.id, 'lu-cull');
    assert.deepEqual(cull.body.flags, ['asked-cull']);
    assert.ok(cull.body.node.text.includes('Notes, Not Voices'), 'the branch names the real middle entries');
    const medium = await choose('lu-cull', 'ask-medium', 'lu-first-talk');
    assert.equal(medium.body.node.id, 'lu-medium');
    assert.equal((await choose('lu-medium', 'again', 'lu-first-talk')).body.node.id, 'lu-root');
    assert.equal((await choose('lu-root', 'ask-keep', 'lu-first-talk')).body.node.id, 'lu-keep');
    const ended = await choose('lu-keep', 'leave', 'lu-first-talk');
    assert.equal(ended.body.ended, true);
    assert.deepEqual(ended.body.flags, ['asked-cull', 'asked-keep']);
  });

  await t.test('the Correspondent answers at the horizon', async () => {
    standAt(charId, 'event-horizon');
    const started = await start('the-correspondent');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'correspondent-first-talk');
    assert.equal(started.body.node.id, 'correspondent-root');

    const name = await choose('correspondent-root', 'ask-name', 'correspondent-first-talk');
    assert.equal(name.body.node.id, 'correspondent-name');
    assert.deepEqual(name.body.flags, ['asked-name']);
    const attend = await choose('correspondent-name', 'ask-attend', 'correspondent-first-talk');
    assert.equal(attend.body.node.id, 'correspondent-attend');
    const ended = await choose('correspondent-attend', 'leave', 'correspondent-first-talk');
    assert.equal(ended.body.ended, true);
  });

  await t.test('Sella answers at Mirror Harbour', async () => {
    standAt(charId, 'mirror-harbour');
    const started = await start('registrar-sella');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'sella-first-talk');
    assert.equal(started.body.node.id, 'sella-root');

    const hook = await choose('sella-root', 'ask-hook', 'sella-first-talk');
    assert.equal(hook.body.node.id, 'sella-hook');
    assert.deepEqual(hook.body.flags, ['asked-hook']);
    assert.ok(hook.body.node.text.includes('An Ember for the Lamp'), 'the branch names the real chain');
    const trench = await choose('sella-hook', 'ask-trench', 'sella-first-talk');
    assert.equal(trench.body.node.id, 'sella-trench');
    const ended = await choose('sella-trench', 'leave', 'sella-first-talk');
    assert.equal(ended.body.ended, true);
  });

  await t.test('a trainer with no tree answers 404', async () => {
    const trainer = await start('instructor-martial');
    assert.equal(trainer.status, 404);
    assert.equal(trainer.body.error.code, 'no_dialogue');
  });
});

test('the third roll-out trees play over HTTP at their own posts', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
  });

  const player = await newPlayer();
  cookie = player.session;
  charId = player.id;

  await t.test('Maelin answers at Hedgegate', async () => {
    standAt(charId, 'hedgegate');
    const started = await start('warden-maelin');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'maelin-first-talk');
    assert.equal(started.body.node.id, 'maelin-root');
    assert.deepEqual(
      started.body.node.choices.map((choice: any) => choice.label),
      ['What is the hedge pushing at?', 'Who is the Rootmother?', 'What did the ledger find?'],
    );

    const hedge = await choose('maelin-root', 'ask-hedge', 'maelin-first-talk');
    assert.equal(hedge.body.node.id, 'maelin-hedge');
    assert.deepEqual(hedge.body.flags, ['asked-hedge']);
    assert.ok(hedge.body.node.text.includes('What the Silence Is For'), 'the branch names the real middle steps');
    assert.equal((await choose('maelin-hedge', 'ask-weather', 'maelin-first-talk')).body.node.id, 'maelin-weather');
    assert.equal((await choose('maelin-weather', 'again', 'maelin-first-talk')).body.node.id, 'maelin-root');
    assert.equal((await choose('maelin-root', 'ask-ledger', 'maelin-first-talk')).body.node.id, 'maelin-ledger');
    const ended = await choose('maelin-ledger', 'leave', 'maelin-first-talk');
    assert.equal(ended.body.ended, true);
    assert.deepEqual(ended.body.flags, ['asked-hedge', 'asked-ledger']);
  });

  await t.test('Vale answers at Cinderfall', async () => {
    standAt(charId, 'cinderfall');
    const started = await start('sister-vale');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'vale-first-talk');
    assert.equal(started.body.node.id, 'vale-root');

    const throne = await choose('vale-root', 'ask-throne', 'vale-first-talk');
    assert.equal(throne.body.node.id, 'vale-throne');
    assert.deepEqual(throne.body.flags, ['asked-throne']);
    assert.equal((await choose('vale-throne', 'ask-worth', 'vale-first-talk')).body.node.id, 'vale-worth');
    assert.equal((await choose('vale-worth', 'again', 'vale-first-talk')).body.node.id, 'vale-root');
    assert.equal((await choose('vale-root', 'ask-ember', 'vale-first-talk')).body.node.id, 'vale-ember');
    assert.equal((await choose('vale-ember', 'leave', 'vale-first-talk')).body.ended, true);
  });

  await t.test('Ren answers at the Bamboo Crossing', async () => {
    standAt(charId, 'bamboo-crossing');
    const started = await start('elder-ren');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'ren-first-talk');
    assert.equal(started.body.node.id, 'ren-root');

    const shrine = await choose('ren-root', 'ask-shrine', 'ren-first-talk');
    assert.equal(shrine.body.node.id, 'ren-shrine');
    assert.deepEqual(shrine.body.flags, ['asked-shrine']);
    assert.equal((await choose('ren-shrine', 'ask-echo', 'ren-first-talk')).body.node.id, 'ren-echo');
    assert.equal((await choose('ren-echo', 'again', 'ren-first-talk')).body.node.id, 'ren-root');
    assert.equal((await choose('ren-root', 'ask-graduates', 'ren-first-talk')).body.node.id, 'ren-graduates');
    assert.equal((await choose('ren-graduates', 'leave', 'ren-first-talk')).body.ended, true);
  });

  await t.test('a merchant with no tree answers 404', async () => {
    const sable = await start('merchant-sable');
    assert.equal(sable.status, 404);
    assert.equal(sable.body.error.code, 'no_dialogue');
  });
});

test('the last four trees play over HTTP at their own posts', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
  });

  const player = await newPlayer();
  cookie = player.session;
  charId = player.id;

  await t.test('Aoi answers on Wisteria Road', async () => {
    standAt(charId, 'wisteria-road');
    const started = await start('shrine-maiden-aoi');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'aoi-first-talk');
    assert.equal(started.body.node.id, 'aoi-root');
    assert.deepEqual(
      started.body.node.choices.map((choice: any) => choice.label),
      ['What fell on the Hollow Moon?', 'What is the echo blade?', 'What waits in the crater?'],
    );

    const fall = await choose('aoi-root', 'ask-fall', 'aoi-first-talk');
    assert.equal(fall.body.node.id, 'aoi-fall');
    assert.deepEqual(fall.body.flags, ['asked-fall']);
    assert.ok(fall.body.node.text.includes('Good Manners for Oni'), 'the branch names the real middle steps');
    assert.equal((await choose('aoi-fall', 'ask-third', 'aoi-first-talk')).body.node.id, 'aoi-third-bell');
    assert.equal((await choose('aoi-third-bell', 'again', 'aoi-first-talk')).body.node.id, 'aoi-root');
    assert.equal((await choose('aoi-root', 'ask-crater', 'aoi-first-talk')).body.node.id, 'aoi-crater');
    const ended = await choose('aoi-crater', 'leave', 'aoi-first-talk');
    assert.equal(ended.body.ended, true);
    assert.deepEqual(ended.body.flags, ['asked-fall', 'asked-crater']);
  });

  await t.test('the Herald answers at the First Gate', async () => {
    standAt(charId, 'first-gate');
    const started = await start('the-herald');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'herald-first-talk');
    assert.equal(started.body.node.id, 'herald-root');

    const names = await choose('herald-root', 'ask-names', 'herald-first-talk');
    assert.equal(names.body.node.id, 'herald-names');
    assert.deepEqual(names.body.flags, ['asked-names']);
    assert.equal((await choose('herald-names', 'ask-gallery', 'herald-first-talk')).body.node.id, 'herald-gallery');
    assert.equal((await choose('herald-gallery', 'again', 'herald-first-talk')).body.node.id, 'herald-root');
    assert.equal((await choose('herald-root', 'ask-sovereign', 'herald-first-talk')).body.node.id, 'herald-sovereign');
    assert.equal((await choose('herald-sovereign', 'leave', 'herald-first-talk')).body.ended, true);
  });

  await t.test('Wick answers at the Lamp of Hours', async () => {
    standAt(charId, 'lamp-of-hours');
    const started = await start('keeper-wick');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'wick-first-talk');
    assert.equal(started.body.node.id, 'wick-root');

    const burn = await choose('wick-root', 'ask-burn', 'wick-first-talk');
    assert.equal(burn.body.node.id, 'wick-burn');
    assert.deepEqual(burn.body.flags, ['asked-burn']);
    assert.ok(burn.body.node.text.includes('Lights for the Ledger'), 'the branch names the real chain');
    assert.equal((await choose('wick-burn', 'ask-year', 'wick-first-talk')).body.node.id, 'wick-year');
    assert.equal((await choose('wick-year', 'again', 'wick-first-talk')).body.node.id, 'wick-root');
    assert.equal((await choose('wick-root', 'ask-keep', 'wick-first-talk')).body.node.id, 'wick-keep');
    assert.equal((await choose('wick-keep', 'leave', 'wick-first-talk')).body.ended, true);
  });

  await t.test('Wren answers in the Orchard Yard', async () => {
    standAt(charId, 'orchard-yard');
    const started = await start('wren-halloway');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.dialogueId, 'wren-first-talk');
    assert.equal(started.body.node.id, 'wren-root');

    const rows = await choose('wren-root', 'ask-rows', 'wren-first-talk');
    assert.equal(rows.body.node.id, 'wren-rows');
    assert.deepEqual(rows.body.flags, ['asked-rows']);
    assert.equal((await choose('wren-rows', 'ask-note', 'wren-first-talk')).body.node.id, 'wren-note');
    assert.equal((await choose('wren-note', 'again', 'wren-first-talk')).body.node.id, 'wren-root');
    assert.equal((await choose('wren-root', 'ask-taker', 'wren-first-talk')).body.node.id, 'wren-taker');
    assert.equal((await choose('wren-taker', 'leave', 'wren-first-talk')).body.ended, true);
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
  // C: first steps -> back to the root.
  assert.equal((await choose('oracle-root', 'ask-first-steps')).body.node.id, 'oracle-first-steps');
  assert.equal((await choose('oracle-first-steps', 'again')).body.node.id, 'oracle-root');
  // D: number -> doors -> self -> teeth -> end.
  assert.equal((await choose('oracle-root', 'ask-number')).body.node.id, 'oracle-number');
  assert.equal((await choose('oracle-number', 'go-doors')).body.node.id, 'oracle-doors');
  assert.equal((await choose('oracle-doors', 'ask-self')).body.node.id, 'oracle-self');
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
    assert.deepEqual(flags.sort(), ['asked-first-steps', 'asked-ledger', 'asked-number', 'asked-self']);
  } finally {
    db.close();
  }
});
