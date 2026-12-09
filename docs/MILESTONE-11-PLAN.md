# Milestone 11 Plan — Hub Scale-Out

**Roadmap:** M26 · **Theme:** move live sockets out of the game process, fan out push frames over Redis,
and split worlds across gateway shards without changing game rules.

**Status:** ✅ implemented. See `docs/MILESTONE-11-REPORT.md` for evidence and limitations.

## Goal

The game process stays the single authoritative writer, but it no longer owns WebSockets. A gateway
process owns them, a Redis bus carries every push frame, and each gateway serves one shard of worlds.

Acceptance targets:

1. `HUB_MODE=embedded` keeps today's single-process behaviour with no Redis.
2. `HUB_MODE=remote` makes the game process publish instead of sending, and refuses `/ws`.
3. A separate gateway authenticates sessions from the shared database and sends `hello`.
4. Presence, chat, PMs, broadcast announcements and per-character pushes cross the bus.
5. A character whose world belongs to another shard is refused with close code 4003.
6. Presence survives without shared memory: the gateway reports it over an internal, token-guarded
   HTTP API, and stale reports expire.
7. Admin sign-out (and any `forceDisconnect`) closes the gateway socket.
8. `typecheck`, `lint`, `format:check`, `npm test` and `build` pass.

## Architecture

```
 browser ── /ws ──▶ gateway (N processes, one shard of worlds each)
                        │  ▲
              SUBSCRIBE │  │ PUBLISH (client frames go over internal HTTP)
                        ▼  │
                 Redis pub/sub  aotm:world:<id> · aotm:char:<id> · aotm:all · aotm:kick:<id>
                        ▲  │
              PUBLISH   │  │ SUBSCRIBE none (gateway posts callbacks)
                        │  ▼
                 game process  ── internal API ──▶ presence cache, chat writes, PM routing
                        │
                    SQLite / Postgres
```

- The game process declares one Redis publisher and a presence cache.
- Each gateway declares one Redis subscriber, one socket server and the shared database session read.
- Client-originated frames travel gateway → `POST /api/internal/ws-message` → game process, so chat
  rate limits, chat rows and PM routing stay in one authority.
- Presence travels gateway → `POST /api/internal/presence` → game cache → world channel → all
  gateways. `nearby`, `/api/health.online` and admin online flags read that cache.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `HUB_MODE` | `embedded` | `remote` moves sockets to the gateway |
| `REDIS_URL` | unset | `redis://` or `rediss://`; required for `remote` |
| `INTERNAL_TOKEN` | unset | Shared secret for gateway → game calls; ≥16 chars, required for `remote` |
| `GATEWAY_PORT` | `8788` | Gateway listen port |
| `GATEWAY_SHARDS` | `1` | Total world shards |
| `GATEWAY_SHARD` | `0` | This gateway's shard, below `GATEWAY_SHARDS` |
| `GAME_HTTP_URL` | `http://127.0.0.1:$PORT` | Where the gateway reaches the game API |

Invalid values fail boot with every problem listed. A replica-style world hash (`fnv1a`) assigns each
world to a shard in every process, so no coordination is needed to agree on ownership.

## Delivery semantics

- Redis pub/sub is at-most-once fan-out: a gateway that is reconnecting can miss a frame. Presence is
  re-sent on the next change and every state-changing HTTP response already returns full state, so the
  client converges on its next read or `refresh`.
- Presence entries are renewed by a 30-second gateway heartbeat. A game-process sweeper expires any
  entry silent for 90 seconds, so a crashed gateway cannot leave ghosts online.
- The bus carries JSON only. No chat text or session tokens are published; the gateway authenticates
  with the same database session read as the embedded hub.

## Testing

`tests/gateway.test.ts` runs the real game process (`HUB_MODE=remote`), the real gateway process and a
fake Redis server that implements RESP2 `AUTH`, `SELECT`, `PING`, `SUBSCRIBE`, `PUBLISH` and
`UNSUBSCRIBE`. It asserts:

- shard hashing and Redis URL parsing are deterministic;
- `hello` arrives from the gateway, with the shard number;
- presence reaches both clients and the game process `/api/state` and `/api/health`;
- global chat is written once and relayed;
- PMs cross the gateway and deliver a self copy;
- an operator-created event pushed with `broadcastAll` reaches a gateway client;
- a character on another shard is closed with 4003 and a `wrong shard` reason;
- the game process no longer upgrades `/ws`;
- an operator sign-out closes the socket with 4002.

## Out of scope (stated, not hidden)

- Game state sharding. One game process remains authoritative; running two would diverge. M26 shards
  sockets and world fan-out, not the database or domain state.
- Presence/leaderboard caching beyond the in-memory presence cache.
- Redis Cluster, Sentinel and ACL users; the client speaks single-node RESP2 with optional password
  and database selection.
