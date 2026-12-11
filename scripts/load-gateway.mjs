#!/usr/bin/env node
/**
 * Gateway load test (M26).
 *
 * Seeds real accounts, characters and sessions, starts the real game process,
 * the real gateway and an in-process fake Redis, then opens a batch of sockets,
 * closes them, and checks that three things return to the baseline they had
 * with no sockets open:
 *
 *   - the gateway health counters (`clients`, `characters`, `subscriptions`),
 *   - the gateway process memory (VmRSS from /proc),
 *   - the Redis subscription counts (channels and total channel entries).
 *
 * Three cycles run by default. The memory result has two parts. The heap used
 * after each cycle must stay in a band (a retained client would push it up),
 * and the process RSS is reported as measured: V8 keeps the heap it grew and
 * does not hand it back to the OS, so RSS settles at a high-water mark instead
 * of returning to the number it started with.
 *
 *   npm run load:gateway                  # 200 sockets, three cycles
 *   LOAD_SOCKETS=50 npm run load:gateway  # smaller run
 *   LOAD_CYCLES=1 npm run load:gateway    # connect/close once
 *
 * The fake Redis is the same one `tests/helpers/fake-redis.ts` gives the
 * gateway suite: a real TCP RESP2 server, so SUBSCRIBE and UNSUBSCRIBE travel
 * the wire exactly as they would to a real Redis. No Redis server is needed.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { startFakeRedis } from '../tests/helpers/fake-redis.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOCKETS = Number(process.env.LOAD_SOCKETS ?? 200);
const WAVE = Number(process.env.LOAD_WAVE ?? 50);
const CYCLES = Number(process.env.LOAD_CYCLES ?? 3);
const GAME_PORT = Number(process.env.LOAD_GAME_PORT ?? 8842);
const GATEWAY_PORT = Number(process.env.LOAD_GATEWAY_PORT ?? 8843);
const GAME = `http://127.0.0.1:${GAME_PORT}`;
const GATEWAY = `http://127.0.0.1:${GATEWAY_PORT}`;
const TOKEN = 'load-test-internal-token';
const MiB = 1024 * 1024;
/** Heap used after a cycle must stay under this, and must not trend up. */
const HEAP_CEILING_BYTES = 96 * MiB;
const HEAP_TREND_BYTES = 32 * MiB;
/** RSS keeps V8's high-water heap; this only catches a gross leak. */
const RSS_TREND_BYTES = 160 * MiB;

if (!Number.isInteger(SOCKETS) || SOCKETS < 1 || SOCKETS > 1000) {
  console.error('LOAD_SOCKETS must be a whole number between 1 and 1000.');
  process.exit(1);
}
if (!Number.isInteger(CYCLES) || CYCLES < 1 || CYCLES > 5) {
  console.error('LOAD_CYCLES must be a whole number between 1 and 5.');
  process.exit(1);
}

const workDir = mkdtempSync(join(tmpdir(), 'aotm-load-'));
const redis = await startFakeRedis();
let game = null;
let gateway = null;
let log = '';
const sockets = [];
let peakRss = 0;
let sampler = null;

function record(chunk) {
  log += chunk.toString();
  if (log.length > 200_000) log = log.slice(-100_000);
}

function spawnProcess(args, env) {
  const child = spawn(process.execPath, ['--no-warnings', ...args], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  return child;
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function rssBytes(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const match = /VmRSS:\s+(\d+) kB/.exec(status);
    return match ? Number(match[1]) * 1024 : 0;
  } catch {
    return 0;
  }
}

async function json(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function waitFor(check, what, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await check();
      if (value) return value;
    } catch {
      /* not ready yet */
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}\n${log.slice(-4000)}`);
}

/** Redis state as comparable lists: channels sorted, total entries counted. */
function redisState() {
  return { channels: redis.channels().sort(), entries: redis.subscriptionCount() };
}

function openSocket(account) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${GATEWAY_PORT}/ws`, { headers: { Cookie: account.cookie } });
    ws.once('open', () => {
      ws.on('error', () => {
        /* a closing socket may still error */
      });
      resolve(ws);
    });
    ws.once('error', reject);
  });
}

function closeSocket(ws) {
  return new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once('close', () => resolve());
    ws.close(1000, 'load test done');
    setTimeout(() => ws.terminate(), 2000).unref();
  });
}

async function cleanup() {
  if (sampler) clearInterval(sampler);
  await Promise.all(sockets.map((ws) => closeSocket(ws)));
  for (const child of [gateway, game]) {
    if (!child || child.exitCode !== null) continue;
    await new Promise((done) => {
      child.once('exit', () => done());
      child.kill('SIGTERM');
      setTimeout(() => {
        child.kill('SIGKILL');
        done();
      }, 3000).unref();
    });
  }
  await redis.close();
  rmSync(workDir, { recursive: true, force: true });
}

const watchdog = setTimeout(() => {
  console.error(`Load test did not finish in 240 s.\n${log.slice(-4000)}`);
  cleanup().finally(() => process.exit(1));
}, 240_000);
watchdog.unref();

try {
  process.env.NODE_ENV = 'test';
  process.env.MULTIVERSE_DB = join(workDir, 'load.db');
  process.env.HUB_MODE = 'remote';
  process.env.REDIS_URL = `redis://127.0.0.1:${redis.port}`;
  process.env.INTERNAL_TOKEN = TOKEN;

  /* ---------------------------------------------------------------- seed --- */
  const { createSession, createUser, setActiveCharacter } = await import('../server/auth.ts');
  const { createCharacter } = await import('../server/game/creation.ts');
  const { closeDb } = await import('../server/db.ts');

  // Character names take letters only, so code the index as three letters.
  const loaderName = (index) => {
    let left = index;
    let letters = '';
    for (let step = 0; step < 3; step++) {
      letters = String.fromCharCode(97 + (left % 26)) + letters;
      left = Math.floor(left / 26);
    }
    return `Load ${letters}`;
  };

  const seedStarted = Date.now();
  const accounts = [];
  for (let index = 1; index <= SOCKETS; index++) {
    const suffix = String(index).padStart(3, '0');
    // Load accounts attest the age gate too, so the column is never undefined.
    const user = createUser(`load${suffix}`, 'load-test-password', Date.now());
    const character = createCharacter(user.id, {
      name: loaderName(index),
      species: 'vaelin',
      origin: 'verdant-frontier',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 5, vit: 5 },
    });
    setActiveCharacter(user.id, character.id);
    accounts.push({ cookie: `mv_session=${createSession(user.id)}`, charId: character.id, name: loaderName(index) });
  }
  closeDb();
  const seedSeconds = (Date.now() - seedStarted) / 1000;

  /* --------------------------------------------------------------- boot --- */
  const baseEnv = {
    ...process.env,
    MULTIVERSE_DB: join(workDir, 'load.db'),
    HUB_MODE: 'remote',
    REDIS_URL: `redis://127.0.0.1:${redis.port}`,
    INTERNAL_TOKEN: TOKEN,
    // The gateway posts one presence message per socket; keep the per-IP
    // limiter out of the way so the run measures the hub, not the limiter.
    RATE_LIMIT_IP: '100000',
    RATE_LIMIT_USER: '100000',
    LOG_LEVEL: 'warn',
  };
  game = spawnProcess(['server/index.ts'], { ...baseEnv, PORT: String(GAME_PORT) });
  await waitFor(() => fetch(`${GAME}/api/health`).then((res) => res.ok), 'the game health endpoint');

  gateway = spawnProcess(['server/gateway.ts'], {
    ...baseEnv,
    PORT: String(GAME_PORT),
    GATEWAY_PORT: String(GATEWAY_PORT),
    GATEWAY_SHARDS: '1',
    GATEWAY_SHARD: '0',
    GAME_HTTP_URL: GAME,
  });
  await waitFor(() => fetch(`${GATEWAY}/health`).then((res) => res.ok), 'the gateway health endpoint');

  sampler = setInterval(() => {
    peakRss = Math.max(peakRss, rssBytes(gateway.pid));
  }, 100);
  sampler.unref?.();

  const baselineHealth = await json(`${GATEWAY}/health`);
  const baselineRedis = redisState();
  const baselineGameRss = rssBytes(game.pid);
  let peakGameRss = baselineGameRss;
  const gameSampler = setInterval(() => {
    peakGameRss = Math.max(peakGameRss, rssBytes(game.pid));
  }, 100);
  gameSampler.unref?.();

  console.log(
    `seed: ${SOCKETS} accounts in ${seedSeconds.toFixed(1)} s; ` +
      `baseline health clients=${baselineHealth.clients} characters=${baselineHealth.characters} ` +
      `subscriptions=${baselineHealth.subscriptions}; ` +
      `redis ${baselineRedis.entries} channel entries on ${baselineRedis.channels.length} channels; ` +
      `gateway RSS ${(rssBytes(gateway.pid) / MiB).toFixed(1)} MiB; game RSS ${(baselineGameRss / MiB).toFixed(1)} MiB`,
  );

  /* -------------------------------------------------------------- cycles --- */
  const run = [];
  for (let cycle = 1; cycle <= CYCLES; cycle++) {
    const beforeHealth = await json(`${GATEWAY}/health`);
    const before = {
      health: beforeHealth,
      redis: redisState(),
      rss: rssBytes(gateway.pid),
      heap: beforeHealth.memory.heapUsed,
    };
    peakRss = before.rss;

    const connectStarted = Date.now();
    for (let index = 0; index < accounts.length; index += WAVE) {
      const wave = accounts.slice(index, index + WAVE);
      sockets.push(...(await Promise.all(wave.map(openSocket))));
    }
    const fullHealth = await waitFor(async () => {
      const health = await json(`${GATEWAY}/health`);
      return health.characters === SOCKETS && health.clients === SOCKETS ? health : null;
    }, `${SOCKETS} gateway clients to register`);
    const connectSeconds = (Date.now() - connectStarted) / 1000;
    const peakHealth = await json(`${GATEWAY}/health`);
    const peakRedis = redisState();
    const gameOnline = (await json(`${GAME}/api/health`)).online;

    const closeStarted = Date.now();
    await Promise.all(sockets.splice(0).map(closeSocket));
    const finalHealth = await waitFor(async () => {
      const health = await json(`${GATEWAY}/health`);
      return health.clients === 0 && health.characters === 0 && health.subscriptions === baselineHealth.subscriptions
        ? health
        : null;
    }, 'the gateway to forget every client');
    const closeSeconds = (Date.now() - closeStarted) / 1000;
    const finalRedis = redisState();

    // Let the runtime collect, then take the lowest steady reading.
    await sleep(3000);
    let settled = Infinity;
    for (let sample = 0; sample < 6; sample++) {
      settled = Math.min(settled, rssBytes(gateway.pid));
      await sleep(400);
    }

    const afterMemory = (await json(`${GATEWAY}/health`)).memory;
    run.push({
      cycle,
      before,
      peakHealth,
      peakRedis,
      fullHealth,
      peakRss,
      gameOnline,
      finalHealth,
      finalRedis,
      afterRss: Math.min(settled, rssBytes(gateway.pid)),
      afterHeap: afterMemory.heapUsed,
      afterHeapTotal: afterMemory.heapTotal,
      connectSeconds,
      closeSeconds,
    });
  }
  if (sampler) clearInterval(sampler);
  clearInterval(gameSampler);

  const finalGameOnline = (await json(`${GAME}/api/health`)).online;
  const last = run[run.length - 1];

  /* ------------------------------------------------------------- report --- */
  const head = [
    'cycle',
    'connect',
    'close',
    'clients after',
    'characters after',
    'subs peak/after',
    'redis entries peak/after',
    'gateway RSS before/peak/after (MiB)',
    'gateway heap before/after (MiB)',
  ];
  const table = run.map((step) => [
    String(step.cycle),
    `${step.connectSeconds.toFixed(1)} s`,
    `${step.closeSeconds.toFixed(1)} s`,
    `${step.fullHealth.clients} -> ${step.finalHealth.clients}`,
    `${step.fullHealth.characters} -> ${step.finalHealth.characters}`,
    `${step.peakHealth.subscriptions} / ${step.finalHealth.subscriptions}`,
    `${step.peakRedis.entries} / ${step.finalRedis.entries}`,
    `${(step.before.rss / MiB).toFixed(1)} / ${(step.peakRss / MiB).toFixed(1)} / ${(step.afterRss / MiB).toFixed(1)}`,
    `${(step.before.heap / MiB).toFixed(1)} / ${(step.afterHeap / MiB).toFixed(1)}`,
  ]);
  const widths = head.map((title, column) => Math.max(title.length, ...table.map((row) => row[column].length)));
  const line = (cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join('  ');
  console.log(`\n${line(head)}`);
  console.log(widths.map((width) => '-'.repeat(width)).join('  '));
  for (const row of table) console.log(line(row));
  console.log(
    `\nbaseline with no sockets: subscriptions=${baselineHealth.subscriptions}, ` +
      `redis ${baselineRedis.entries} entries; game online 0, peak game Rss ${(peakGameRss / MiB).toFixed(1)} MiB, ` +
      `after ${finalGameOnline} online`,
  );

  /* -------------------------------------------------------------- check --- */
  const problems = [];
  const expect = (condition, message) => {
    if (!condition) problems.push(message);
  };

  for (const step of run) {
    expect(
      step.fullHealth.clients === SOCKETS,
      `cycle ${step.cycle}: peak clients ${step.fullHealth.clients}, want ${SOCKETS}`,
    );
    expect(
      step.fullHealth.subscriptions === baselineHealth.subscriptions + 2 * SOCKETS,
      `cycle ${step.cycle}: peak subscriptions ${step.fullHealth.subscriptions}, want ${baselineHealth.subscriptions + 2 * SOCKETS}`,
    );
    expect(step.gameOnline === SOCKETS, `cycle ${step.cycle}: game counted ${step.gameOnline} online, want ${SOCKETS}`);
    expect(
      step.finalHealth.clients === 0,
      `cycle ${step.cycle}: gateway still reports ${step.finalHealth.clients} clients`,
    );
    expect(
      step.finalHealth.characters === 0,
      `cycle ${step.cycle}: gateway still reports ${step.finalHealth.characters} characters`,
    );
    expect(
      step.finalHealth.subscriptions === baselineHealth.subscriptions,
      `cycle ${step.cycle}: gateway subscriptions ${step.finalHealth.subscriptions}, baseline ${baselineHealth.subscriptions}`,
    );
    expect(
      step.finalRedis.channels.join('|') === baselineRedis.channels.join('|'),
      `cycle ${step.cycle}: redis channels changed:\n  before ${baselineRedis.channels.join(', ')}\n  after  ${step.finalRedis.channels.join(', ')}`,
    );
    expect(
      step.finalRedis.entries === baselineRedis.entries,
      `cycle ${step.cycle}: redis has ${step.finalRedis.entries} channel entries, baseline ${baselineRedis.entries}`,
    );
  }
  expect(finalGameOnline === 0, `game still counts ${finalGameOnline} players online`);

  const stale = accounts.filter(
    (account) =>
      redis.subscribers(`aotm:char:${account.charId}`) > 0 || redis.subscribers(`aotm:kick:${account.charId}`) > 0,
  );
  expect(stale.length === 0, `${stale.length} characters still have a Redis subscription, e.g. ${stale[0]?.name}`);

  const first = run[0];
  const heapTrend = last.afterHeap - first.afterHeap;
  const rssTrend = last.afterRss - first.afterRss;
  expect(
    last.afterHeap <= HEAP_CEILING_BYTES,
    `gateway heap after the last cycle is ${(last.afterHeap / MiB).toFixed(1)} MiB (ceiling ${HEAP_CEILING_BYTES / MiB} MiB)`,
  );
  expect(
    heapTrend <= HEAP_TREND_BYTES,
    `gateway heap trended up by ${(heapTrend / MiB).toFixed(1)} MiB from cycle 1 to cycle ${CYCLES} (limit ${HEAP_TREND_BYTES / MiB} MiB)`,
  );
  expect(
    rssTrend <= RSS_TREND_BYTES,
    `gateway RSS trended up by ${(rssTrend / MiB).toFixed(1)} MiB from cycle 1 to cycle ${CYCLES} (limit ${RSS_TREND_BYTES / MiB} MiB)`,
  );

  if (problems.length) {
    console.error(`\nFAIL\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    await cleanup();
    process.exit(1);
  }

  console.log(
    `\nPASS: ${SOCKETS} sockets opened and closed ${CYCLES}x; health counters and Redis subscriptions returned to baseline every cycle; ` +
      `heap used after each cycle ${run.map((step) => (step.afterHeap / MiB).toFixed(1)).join(' / ')} MiB ` +
      `(ceiling ${HEAP_CEILING_BYTES / MiB}, trend limit ${HEAP_TREND_BYTES / MiB}); ` +
      `RSS after each cycle ${run.map((step) => (step.afterRss / MiB).toFixed(1)).join(' / ')} MiB ` +
      `(V8 keeps its high-water heap, so RSS does not fall back to ${(run[0].before.rss / MiB).toFixed(1)} MiB).`,
  );
  await cleanup();
  process.exit(0);
} catch (error) {
  console.error(`\nLoad test failed: ${error instanceof Error ? error.message : String(error)}`);
  await cleanup();
  process.exit(1);
}
