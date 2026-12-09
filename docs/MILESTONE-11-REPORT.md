# Milestone 11 Report — Hub Scale-Out (M26)

**Status:** ✅ implemented and gated. Live sockets now run in a separate gateway process, push frames
fan out over Redis pub/sub, and each gateway serves one shard of worlds. The game process stays the
single authoritative writer; only sockets and their fan-out are sharded.

## 1. What shipped

| Area | Implementation |
|---|---|
| Gateway process | `server/gateway.ts` (`npm run gateway`) owns `WebSocketServer`, reads the same database session, sends `hello`, handles `ping`/`refresh` locally and forwards `chat`/`pm` to the game process. |
| Redis fan-out | `server/redis.ts` is a dependency-free RESP2 client (AUTH, SELECT, PUBLISH, SUBSCRIBE) with capped-backoff reconnect and subscription restore; `server/bus.ts` names the channels `aotm:world:<id>`, `aotm:char:<id>`, `aotm:all`, `aotm:kick:<id>`. |
| Dual-mode hub | `server/hub.ts` keeps the embedded behaviour and adds a remote mode: `sendToChar`, `broadcastToWorld`, `broadcastAll`, `announce` and `forceDisconnect` publish instead of writing sockets; chat/PM/presence logic is one `handleClientMessage` used by both paths. |
| Presence | The gateway reports connect, move and disconnect over `POST /api/internal/presence`; `applyPresenceUpdate` feeds `nearby`, `/api/health.online` and admin online flags, and broadcasts a presence frame. A 30 s heartbeat plus a 90 s `sweepStalePresence` removes a crashed gateway's entries. |
| Subscription lifecycle | The gateway subscribes to `aotm:char:<id>` and `aotm:kick:<id>` when a character's first socket opens and unsubscribes on the last close, dropping both the socket map and the per-character entry; `/health` reports `characters`, `subscriptions` and a `memory` block (`rss`, `heapUsed`, `heapTotal`, `external`) so an operator can see them fall back. |
| Shards | `server/shard.ts` hashes a world id (`fnv1a`) to a shard; a gateway refuses a character from another shard with close code 4003 and the reason `wrong shard for world …`, and re-checks after `refresh`. |
| Internal API | `POST /api/internal/presence` and `POST /api/internal/ws-message`, guarded by a bearer `INTERNAL_TOKEN` with a constant-time compare; without a token they return `503 internal_disabled`. |
| Configuration | `HUB_MODE`, `REDIS_URL`, `INTERNAL_TOKEN`, `GATEWAY_PORT`, `GATEWAY_SHARDS`, `GATEWAY_SHARD`, `GAME_HTTP_URL`; remote mode without Redis or with a short token fails boot with the problem listed. |
| Game process | With `HUB_MODE=remote` the game process starts the publisher, skips `attachHub` and logs `hub_remote`; `/ws` no longer upgrades. |

## 2. Verification

Full gate, run after the final edits:

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **164 pass, 0 fail** (49.0 s) |
| `npm run build` | exit 0 (client bundle 411.22 kB / 117.14 kB gzip; unchanged, server-only change) |

New suite `tests/gateway.test.ts` — **11 pass**: shard/URL helpers, hello from the gateway, presence
in both clients and game state/health, global chat written once and relayed, PMs with a self copy, an
operator `broadcastAll` reaching a gateway client, a 4003 wrong-shard refusal, the game port refusing
`/ws`, an operator sign-out closing the socket with 4002, and the last-socket cleanup: one character
with two sockets keeps one subscription, the second socket sends nothing stale, the last close removes
both channels and the map entry, another character is untouched, and a reconnect subscribes again and
still receives a private message. It starts the real game process, the
real gateway and a fake RESP2 Redis that implements `AUTH`, `SELECT`, `PING`, `SUBSCRIBE`,
`UNSUBSCRIBE` and `PUBLISH`.

The pre-existing 153 tests pass unchanged, including the embedded hub test in `tests/api.test.ts`.

`npm run load:gateway` seeds 200 accounts, starts the real game, the real gateway and the fake
Redis, then opens and closes 200 sockets three times. Result: clients, characters and gateway
subscriptions peak at 200, 200 and 412 and return to 0, 0 and 12 every cycle; the Redis entries peak
at 412 on 412 channels and return to 12 on 12; the game counts 200 online and then 0. Heap used after
each cycle was 21.9 / 20.7 / 19.4 MiB, so it does not trend up. RSS rose to 176 / 210 / 210 MiB and
stayed there: V8 keeps the heap it grew and does not give the pages back to the OS, so RSS settles at
a high-water mark rather than returning to its 102.7 MiB start. The script fails if a counter, a
channel or the heap leaves its band.

## 3. Delivery semantics

- Redis pub/sub is at-most-once. A gateway that is reconnecting can miss a frame; presence is re-sent
  on the next change and every state-changing HTTP response returns full state, so clients converge
  on the next read.
- The bus carries JSON frames only, never chat persistence or session data. Chat rows are written by
  the game process, so rate limits and history stay authoritative.
- The gateway's `refresh` re-reads the character, so a travel that crosses shards closes the socket
  with 4003 instead of silently delivering the wrong world's frames.

## 4. Limitations (stated, not hidden)

1. **Game state is not sharded.** One game process remains authoritative. Running two game processes
   against one database would diverge, so M26 shards sockets and world fan-out only.
2. **Fake Redis in tests.** The suite exercises pub/sub semantics over a real TCP connection, but not
   Redis Cluster, Sentinel, ACL users or persistence. The client supports single-node RESP2, optional
   password/DATABASE and `rediss://` TLS.
3. **At-most-once frames.** A reconnect can drop a frame; there is no stream/replay. Clients recover
   by the next state read, not by replaying missed chat or presence frames.
4. **Internal HTTP is a shared-secret channel.** `INTERNAL_TOKEN` must travel on a private network or
   behind TLS; it is compared in constant time and never logged.
5. **Presence is second-hand.** The game process trusts gateway reports; a gateway that lies about
   presence can hide or invent a nearby player. The heartbeat/expiry removes crashes, not malice.
6. **Live events remain one-process.** The event cache still lives in the game process, so event
   editing from a second game process remains unsupported.

## 5. Files

New: `server/gateway.ts`, `server/redis.ts`, `server/bus.ts`, `server/shard.ts`, `server/internal.ts`,
`tests/gateway.test.ts`, `docs/MILESTONE-11-PLAN.md`, `docs/MILESTONE-11-REPORT.md`.

Changed: `server/hub.ts`, `server/config.ts`, `server/routes.ts`, `server/index.ts`, `package.json`,
`.env.example`, `README.md`, `docs/02`, `docs/04`, `docs/05`, `docs/06`, `docs/07`, `docs/OPERATOR-TOOLS.md`.

## 6. Next

M27 — performance pass: query profiling, payload trimming, cache headers and a 200-socket load test,
using the gateway and its Redis fan-out as the measured path.
