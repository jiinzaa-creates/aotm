/**
 * Gateway scale-out test.
 *
 * The real game process runs with `HUB_MODE=remote`; the real gateway process
 * owns the sockets; a fake Redis server in this test relays pub/sub between
 * them. No game code is mocked: presence, chat, PMs, server pushes and kicks
 * all travel the production path (Redis for push, internal HTTP for callbacks).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket, type RawData } from 'ws';
import { shardForWorld } from '../server/shard.ts';
import { busChannel } from '../server/bus.ts';
import { startFakeRedis, type FakeRedis } from './helpers/fake-redis.ts';
import { parseRedisUrl } from '../server/redis.ts';
import { LOCATIONS, WORLDS } from '../server/content/worlds.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const GAME_PORT = 8832;
const GATEWAY_PORT = 8833;
const GAME = `http://127.0.0.1:${GAME_PORT}`;
const GATEWAY = `http://127.0.0.1:${GATEWAY_PORT}`;
const TOKEN = 'gateway-internal-token-123';
const SHARDS = 2;
const SHARD = shardForWorld('verdant-frontier', SHARDS);
const workDir = mkdtempSync(join(tmpdir(), 'aotm-gateway-'));
const DB_PATH = join(workDir, 'test.db');

let game: ChildProcess | null = null;
let gateway: ChildProcess | null = null;
let redis: FakeRedis | null = null;
let log = '';

interface Client {
  cookie: string;
  charId: string;
  name: string;
  username: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function db(): DatabaseSync {
  const handle = new DatabaseSync(DB_PATH);
  handle.exec('PRAGMA busy_timeout = 5000');
  return handle;
}

/* ---------------------------------------------------------- server helpers --- */

function baseEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    MULTIVERSE_DB: DB_PATH,
    NODE_ENV: 'test',
    HUB_MODE: 'remote',
    REDIS_URL: `redis://127.0.0.1:${redis!.port}`,
    INTERNAL_TOKEN: TOKEN,
  };
}

function spawnProcess(args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(process.execPath, ['--no-warnings', ...args], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  return child;
}

async function waitFor(url: string, timeoutMs = 15_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(120);
  }
  throw new Error(`${url} did not become ready in ${timeoutMs}ms\n${log}`);
}

async function startGame(): Promise<void> {
  game = spawnProcess(['server/index.ts'], { ...baseEnv(), PORT: String(GAME_PORT) });
  await waitFor(`${GAME}/api/health`);
}

async function startGatewayProcess(): Promise<void> {
  gateway = spawnProcess(['server/gateway.ts'], {
    ...baseEnv(),
    PORT: String(GAME_PORT),
    GATEWAY_PORT: String(GATEWAY_PORT),
    GATEWAY_SHARDS: String(SHARDS),
    GATEWAY_SHARD: String(SHARD),
    GAME_HTTP_URL: GAME,
  });
  await waitFor(`${GATEWAY}/health`);
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (!child) return;
  const dying = child;
  await new Promise<void>((done) => {
    dying.once('exit', () => done());
    dying.kill('SIGTERM');
    setTimeout(() => {
      dying.kill('SIGKILL');
      done();
    }, 3000).unref();
  });
}

async function api(
  client: Client | null,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: any; cookie: string | null }> {
  const res = await fetch(GAME + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(client ? { Cookie: client.cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.().find((entry) => entry.startsWith('mv_session='));
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, cookie: setCookie ? setCookie.split(';')[0]! : null };
}

async function registerCharacter(prefix: string): Promise<Client> {
  const suffix = Math.random().toString(36).slice(2, 7).replace(/[0-9]/g, 'x');
  const name = `${prefix} ${suffix}`;
  const username = `${prefix.toLowerCase()}${suffix}`;
  const register = await fetch(`${GAME}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'multiverse-123', ageConfirmed: true }),
  });
  assert.equal(register.status, 200, `register ${prefix}`);
  const cookie = (register.headers.getSetCookie?.() ?? [])
    .find((entry) => entry.startsWith('mv_session='))!
    .split(';')[0]!;
  const created = await fetch(`${GAME}/api/characters`, {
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

interface GatewayHealth {
  service: string;
  shard: number;
  clients: number;
  characters: number;
  subscriptions: number;
}

async function gatewayHealth(): Promise<GatewayHealth> {
  return (await fetch(`${GATEWAY}/health`).then((res) => res.json())) as GatewayHealth;
}

async function waitForHealth(
  predicate: (health: GatewayHealth) => boolean,
  label: string,
  timeoutMs = 8000,
): Promise<GatewayHealth> {
  const started = Date.now();
  let last = await gatewayHealth();
  while (Date.now() - started < timeoutMs) {
    last = await gatewayHealth();
    if (predicate(last)) return last;
    await sleep(75);
  }
  throw new Error(`gateway health never showed ${label}: ${JSON.stringify(last)}`);
}

async function waitForSubscribers(channel: string, expected: number, timeoutMs = 8000): Promise<number> {
  const started = Date.now();
  let count = redis!.subscribers(channel);
  while (Date.now() - started < timeoutMs) {
    count = redis!.subscribers(channel);
    if (count === expected) return count;
    await sleep(75);
  }
  return count;
}

function openSocket(cookie: string, port = GATEWAY_PORT): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: cookie } });
}

function waitForEvent(ws: WebSocket, predicate: (event: any) => boolean, timeoutMs: number): Promise<any | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      done(null);
    }, timeoutMs);
    function onMessage(raw: RawData) {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (predicate(event)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        done(event);
      }
    }
    ws.on('message', onMessage);
  });
}

function waitForClose(ws: WebSocket, timeoutMs: number): Promise<{ code: number; reason: string } | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), timeoutMs);
    ws.once('close', (code: number, reason: Buffer) => {
      clearTimeout(timer);
      done({ code, reason: reason.toString() });
    });
  });
}

test.after(async () => {
  await stop(gateway);
  await stop(game);
  await redis?.close();
  rmSync(workDir, { recursive: true, force: true });
});

test(
  'a separate gateway fans out presence, chat, PMs and pushes over Redis, and enforces world shards',
  { timeout: 120_000 },
  async (t) => {
    await t.test('shard and Redis URL helpers are deterministic', () => {
      assert.equal(shardForWorld('verdant-frontier', 1), 0);
      const first = shardForWorld('verdant-frontier', 2);
      assert.ok(first === 0 || first === 1);
      assert.equal(shardForWorld('verdant-frontier', 2), first, 'same world, same shard');
      assert.deepEqual(parseRedisUrl('redis://user:pass@example.test:6380/3'), {
        host: 'example.test',
        port: 6380,
        username: 'user',
        password: 'pass',
        db: 3,
        tls: false,
      });
      assert.equal(parseRedisUrl('rediss://example.test').tls, true);
    });

    redis = await startFakeRedis();
    await startGame();
    await startGatewayProcess();

    const alice = await registerCharacter('Alice');
    const bob = await registerCharacter('Bob');
    const aliceState = await api(alice, '/api/state');
    assert.equal(aliceState.status, 200, JSON.stringify(aliceState.body));
    const aliceUserId = (await api(alice, '/api/me')).body.user.id as string;
    const bobUserId = (await api(bob, '/api/me')).body.user.id as string;

    const socketA = openSocket(alice.cookie);
    const socketB = openSocket(bob.cookie);
    t.after(() => {
      socketA.close();
      socketB.close();
    });

    await t.test('the gateway owns the socket and sends hello', async () => {
      const helloA = await waitForEvent(socketA, (event) => event.type === 'hello', 8000);
      assert.ok(helloA, `no hello: ${log}`);
      assert.equal(helloA.character, alice.name);
      assert.equal(helloA.worldId, 'verdant-frontier');
      const helloB = await waitForEvent(socketB, (event) => event.type === 'hello', 8000);
      assert.ok(helloB);
      assert.equal(helloB.shard, SHARD);
    });

    await t.test('presence reaches both clients and the game process state', async () => {
      const presence = await waitForEvent(
        socketA,
        (event) =>
          event.type === 'presence' &&
          Array.isArray(event.players) &&
          event.players.some((p: { name: string }) => p.name === bob.name),
        8000,
      );
      assert.ok(presence, 'alice must see bob online');

      const nearby = (await api(alice, '/api/state')).body.nearby as { name: string }[];
      assert.ok(
        nearby.some((p) => p.name === bob.name),
        `game-state presence misses bob: ${JSON.stringify(nearby)}`,
      );
      const health = await api(null, '/api/health');
      assert.equal(health.body.online, 2, 'the game process counts both gateway clients');
    });

    await t.test('chat is written once and relayed by the game process', async () => {
      const delivered = waitForEvent(
        socketB,
        (event) => event.type === 'chat' && event.text === 'hello through the gateway',
        8000,
      );
      socketA.send(JSON.stringify({ type: 'chat', channel: 'global', text: 'hello through the gateway' }));
      assert.ok(await delivered, 'bob receives chat over the gateway');
      const handle = db();
      try {
        const row = handle.prepare("SELECT author_name FROM chat WHERE text = 'hello through the gateway'").get() as
          { author_name: string } | undefined;
        assert.equal(row?.author_name, alice.name);
      } finally {
        handle.close();
      }
    });

    await t.test('private messages travel between gateway clients', async () => {
      const incoming = waitForEvent(socketA, (event) => event.type === 'pm' && event.text === 'psst', 8000);
      const selfCopy = waitForEvent(socketB, (event) => event.type === 'pm' && event.self === true, 8000);
      socketB.send(JSON.stringify({ type: 'pm', to: alice.name, text: 'psst' }));
      const got = await incoming;
      assert.ok(got, 'alice receives the private message');
      assert.equal(got.from, bob.name);
      assert.ok(await selfCopy, 'bob gets his own copy');
    });

    await t.test('a game-process push reaches the gateway client', async () => {
      const handle = db();
      try {
        handle.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(aliceUserId);
      } finally {
        handle.close();
      }
      const pushed = waitForEvent(socketB, (event) => event.type === 'event' && event.reason === 'created', 8000);
      const created = await api(alice, '/api/admin/events', {
        kind: 'xp',
        label: 'Gateway fan-out test',
        multiplier: 2,
        durationMinutes: 30,
      });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      assert.ok(await pushed, 'broadcastAll crossed Redis to the gateway');
    });

    await t.test('a character on another shard is refused with 4003', async () => {
      const otherWorld = WORLDS.find((world) => shardForWorld(world.id, SHARDS) !== SHARD);
      assert.ok(otherWorld, 'two shards must split the worlds');
      const location = LOCATIONS.find((entry) => entry.worldId === otherWorld.id);
      assert.ok(location);
      const stranger = await registerCharacter('Stranger');
      const handle = db();
      try {
        handle
          .prepare('UPDATE characters SET world_id = ?, location_id = ? WHERE id = ?')
          .run(otherWorld.id, location.id, stranger.charId);
      } finally {
        handle.close();
      }
      const rejected = openSocket(stranger.cookie);
      const closed = await waitForClose(rejected, 8000);
      assert.ok(closed, 'the socket must close');
      assert.equal(closed.code, 4003);
      assert.match(closed.reason, /wrong shard/);
    });

    await t.test('the game process no longer accepts /ws', async () => {
      const refused = openSocket(alice.cookie, GAME_PORT);
      const failed = await new Promise<boolean>((done) => {
        refused.once('error', () => done(true));
        refused.once('open', () => done(false));
        setTimeout(() => done(false), 4000).unref();
      });
      assert.equal(failed, true, 'the game port must not upgrade a socket');
    });

    await t.test('an operator sign-out kicks the gateway socket', async () => {
      const closing = waitForClose(socketB, 8000);
      const signedOut = await api(alice, `/api/admin/players/${bobUserId}/signout`, {});
      assert.equal(signedOut.status, 200, JSON.stringify(signedOut.body));
      const closed = await closing;
      assert.ok(closed, 'bob must be disconnected');
      assert.equal(closed.code, 4002);
    });

    await t.test('the last socket close drops the character and its Redis channels', async () => {
      // Baseline: global channel + this shard's worlds + alice's two channels.
      const shardWorlds = WORLDS.filter((world) => shardForWorld(world.id, SHARDS) === SHARD).length;
      const baseSubs = shardWorlds + 3;
      await waitForHealth(
        (h) => h.characters === 1 && h.clients === 1 && h.subscriptions === baseSubs,
        'one live character and no stale channels',
      );
      assert.equal(await waitForSubscribers(busChannel.char(alice.charId), 1), 1, 'alice is subscribed');

      const carol = await registerCharacter('Carol');
      const charChannel = busChannel.char(carol.charId);
      const kickChannel = busChannel.kick(carol.charId);
      const first = openSocket(carol.cookie);
      assert.ok(await waitForEvent(first, (event) => event.type === 'hello', 8000), `no carol hello: ${log}`);
      assert.equal(await waitForSubscribers(charChannel, 1), 1, 'carol gets a push channel');
      assert.equal(await waitForSubscribers(kickChannel, 1), 1, 'carol gets a kick channel');
      await waitForHealth(
        (h) => h.characters === 2 && h.subscriptions === baseSubs + 2,
        'two characters and two more channels',
      );

      // A second socket for the same character must not add channels.
      const second = openSocket(carol.cookie);
      assert.ok(await waitForEvent(second, (event) => event.type === 'hello', 8000));
      await sleep(400);
      const doubled = await gatewayHealth();
      assert.equal(doubled.clients, 3, 'three sockets are open');
      assert.equal(doubled.characters, 2, 'but only two characters');
      assert.equal(doubled.subscriptions, baseSubs + 2, 'a second socket adds no Redis channel');
      assert.equal(redis!.subscribers(charChannel), 1);

      // One of two sockets closes: the character keeps its channels.
      const firstClosed = waitForClose(first, 8000);
      first.close();
      assert.ok(await firstClosed);
      await waitForHealth((h) => h.clients === 2 && h.characters === 2, 'carol still connected');
      assert.equal(redis!.subscribers(charChannel), 1, 'the live socket still needs the channel');

      // The last socket closes: the character and its channels are dropped.
      const secondClosed = waitForClose(second, 8000);
      second.close();
      assert.ok(await secondClosed);
      await waitForHealth(
        (h) => h.clients === 1 && h.characters === 1 && h.subscriptions === baseSubs,
        'carol cleaned up',
      );
      assert.equal(await waitForSubscribers(charChannel, 0), 0, "carol's push channel is gone");
      assert.equal(await waitForSubscribers(kickChannel, 0), 0, "carol's kick channel is gone");
      assert.equal(redis!.subscribers(busChannel.char(alice.charId)), 1, 'alice is untouched');

      // A reconnect subscribes again and still receives its pushes.
      const again = openSocket(carol.cookie);
      assert.ok(await waitForEvent(again, (event) => event.type === 'hello', 8000), 'carol reconnects');
      assert.equal(await waitForSubscribers(charChannel, 1), 1, 'the reconnect resubscribes');
      const incoming = waitForEvent(again, (event) => event.type === 'pm' && event.text === 'after reconnect', 8000);
      socketA.send(JSON.stringify({ type: 'pm', to: carol.name, text: 'after reconnect' }));
      assert.ok(await incoming, 'a push crosses Redis after the resubscribe');

      const againClosed = waitForClose(again, 8000);
      again.close();
      assert.ok(await againClosed);
      await waitForHealth((h) => h.subscriptions === baseSubs, 'back to the baseline channels');
      assert.equal(await waitForSubscribers(charChannel, 0), 0);
    });

    const health = await fetch(`${GATEWAY}/health`).then((res) => res.json());
    assert.equal(health.service, 'gateway');
    assert.equal(health.shard, SHARD);
    t.diagnostic(`gateway shard ${SHARD}/${SHARDS}; fake redis ${redis.port}`);
  },
);
