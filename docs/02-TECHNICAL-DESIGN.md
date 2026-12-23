# AGE OF THE MULTIVERSE — Technical Design Document

## 1. Stack (verified in this workspace)

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node.js 24.22 | native TS type-stripping, built-in SQLite, single binary |
| HTTP | `node:http` + tiny router (`server/http.ts`) | no framework tax, full control of cookies/CORS/limits |
| Realtime | `ws` (WebSocket) | the de-facto Node WS server, no vendor lock |
| Persistence | SQLite (`node:sqlite`, WAL) by default; Postgres 14+ via `pg` pools | real ACID transactions locally, a pooled primary and optional read replicas in production |
| Frontend | React 19 + Vite 7 + TypeScript | fast dev loop, tiny bundle, no SSR needed |
| Styling | hand-written CSS with custom properties | art-directed control, no utility-framework drift |
| Tests | `node:test` (built in) + HTTP/WS integration harness | runs anywhere, no extra deps |
| Hosting | single Node process serving API+WS+static build | simplest correct topology for a persistent world |

Ports: API/WS `8787`, Vite dev `3000` (proxies `/api` and `/ws`).
Production: `npm run build` → `web/dist`, served by the same Node process.

## 2. Process architecture

```
Browser (React SPA)
  │  fetch /api/*            (cookie session, JSON)
  │  WebSocket /ws?token=…   (presence, chat, world state push)
  ▼
Node server
  ├─ http.ts        routing, cookies, JSON body limits, rate limiting
  ├─ auth.ts        scrypt(16MB) password hashing, session tokens (SHA-256 at rest)
  ├─ routes/*.ts    thin controllers → game services
  ├─ game/*.ts      pure-ish domain logic (progression, combat, loot, quests, travel)
  ├─ content/*.ts   validated data packs (worlds, abilities, items, enemies, quests)
  ├─ content/index  registry + integrity validation at boot (fails fast)
  ├─ hub.ts         WebSocket hub: presence, channels, broadcast, world-boss ticks
  ├─ db.ts          repository facade: SQLite or Postgres, transactions, audit
  ├─ pg.ts          synchronous bridge over a worker-owned pg pool
  └─ pg-worker.mjs  primary/replica pools, transaction pinning, query execution
```

**Rule:** routes never compute game outcomes. They authenticate, validate shape, call a
domain function inside a transaction, and return a DTO. Domain functions never read the
request object. This keeps the combat/economy logic testable headlessly.

## 3. Authority model

The client is a renderer + input collector. It receives **derived, presentation-safe**
DTOs. It never receives: hidden potential values, enemy AI internals, loot roll seeds,
other players' exact stats, or any session secret.

Request flow for every mutating endpoint:
1. Authenticate session cookie → user id.
2. Load character **inside** a write transaction (`BEGIN IMMEDIATE` on SQLite; `BEGIN` with row locks on Postgres).
3. Validate the action is legal for the current stored state (no client-computed values).
4. Roll anything random on the server.
5. Persist, commit, then (outside the transaction) broadcast WS events.
6. Return the authoritative result.

## 4. Data flow: combat round

```
POST /api/combat/action {action, abilityId?, itemId?}
  ├─ load character + encounter (row-locked by transaction)
  ├─ if encounter expired/stale → 409 (client re-fetches state)
  ├─ resolve player action  (hit, crit, element, status, cost, cooldown)
  ├─ if enemy alive → enemy AI acts (archetype policy)
  ├─ tick statuses/cooldowns, check phase transitions, telegraphs
  ├─ if victory → xp, gold, loot roll, quest progress, boss contribution
  ├─ persist encounter (or delete on end) + character
  └─ return {logs, damageNumbers, self, enemy, state, rewards?}
```

Encounter state is a JSON blob (`encounters.state`) so new mechanics ship without
migrations. Character HP/energy live in columns (hot path, consistent under concurrency).

## 5. Damage and stat formulas (single source of truth: `game/formulas.ts`)

```
maxHp      = 60 + level*10 + vit*12 + armorHp
maxEnergy  = 24 + level*2  + wis*3
maxStamina = 40 + level*2  + end*4
attack     = weaponPower + str*1.6 + dex*0.6 + level*1.2 + setAttack
spellPower = focusPower  + int*1.7 + wis*0.8 + level*1.2 + setPower
defense    = armorDef + vit*0.9 + level*0.8 + setDefense
critChance = 0.04 + per*0.006 + gearCrit (cap 0.55)
evasion    = 0.03 + agi*0.005 (cap 0.40)
hitChance  = 0.93 + (dex - enemyAgi)*0.004    (plain; uncapped)
abilityHit = 0.92 + (dex - enemyAgi)*0.004    (damaging art; uncapped)
heavyHit   = 0.84 + (dex - enemyAgi)*0.004    (heavy; uncapped)
arenaHit   = 0.93 - defenderEvasion - evadeBonus   (arena attack and heavy; uncapped; evadeBonus 0.25)

raw        = ability.power * (1 + scalingStat*0.035) + (physical? attack : spellPower) * ability.coeff
afterDef   = raw * (100 / (100 + defense*1.6))
afterElem  = afterDef * (weak 1.5 | resist 0.55 | immune 0 | neutral 1)
afterCrit  = afterElem * (crit ? 1.75 : 1)
final      = round(afterCrit * rand(0.9, 1.1))
```

Campaign hit chance has no floor or ceiling: a result at or above 1 always lands
and at or below 0 never lands (the same roll `chance()` gives).

A plain strike and a heavy blow use the equipped weapon's `element` (unarmed and
physical weapons stay physical); abilities use their own element. Enemies weak to
that element take 1.5×, resistant ones 0.55×. Gear sets add flat bonuses for
wearing enough equipped pieces of one family (2/4/5 for the five-slot sets,
2/3 for the Void Mantle); the tiers stack and fold into the fields above.

Status effects: `burn` (fire dot), `bleed` (physical dot), `shock` (energy dot + stun
chance), `poison`, `bound` (cannot evade, -25% evasion), `weaken` (-25% outgoing),
`shield` (flat absorb, decays), `regen`, `haste`/`slow` (turn economy), `silence`
(abilities locked), `fortify` (+40% defense), `mark` (+15% damage taken).

Guard: incoming × 0.45 this round, +20% energy regen. Evade: +50% evasion this round,
next attack against you checks twice. Heavy: 1.55× power, 84% base hit chance and
the same enemy-Agility term as a plain strike (9 percentage points less accurate),
12 stamina.

## 6. Progression math

```
xpToNext(level) = round(80 * level^1.7)
powerRating     = level*10 + Σattributes*2 + gearScore + masteryBonus
gearScore       = Σ(item.score) where score = tier*8 + upgrade*6 + affixCount*5
```
Level grants +3 attribute points, +1 skill point, full restore is *not* automatic
(resting and consumables matter). Content gates use `minPower` and `minLevel`.

## 7. Security checklist (implemented in MVP)

- Passwords: `scrypt` (N=16384, r=8, p=1) with 16-byte salt, constant-time compare.
- Sessions: 32-byte random token in an `HttpOnly; SameSite=Lax; Secure(prod)` cookie;
  only SHA-256 of the token is stored. 14-day sliding expiry, revocable.
- CSRF: all mutations require `SameSite=Lax` cookie + `Origin`/`Host` same-origin check.
- Rate limits: 10 auth attempts / 10 min / IP; 120 API calls / min / user; 6 combat
  actions / second; 30 chat messages / min.
- Input validation: hand-rolled validators per route, length + charset + enum checks.
- No SQL string interpolation anywhere — prepared statements only.
- Item/gold integrity: item rows are owned by exactly one holder (`char_id` xor
  `market_listing`), moves are transactional, quantities are clamped server-side.
- Anti-duplication: item UUID primary keys; `CHECK` constraints on qty ≥ 0; every trade,
  craft, salvage and enhancement writes an `audit_log` row.
- WebSocket: token-authenticated handshake, per-connection message rate limit, no
  client-authored state (chat text sanitized to a safe charset, max 400 chars).
- Secrets: no keys in code; `SESSION_PEPPER` may be supplied via env, otherwise a random
  per-boot value is used for signing but sessions remain DB-backed (so restarts are safe).

## 8. Performance envelope

- SQLite WAL + prepared statement cache, or a bounded Postgres pool; every hot query indexed
  (`characters.user_id`, `inventory.char_id`, `sessions.user_id`, `chat.channel_at`).
- Combat round: ≤ 12 queries, all by primary key.
- WebSocket hub keeps in-memory presence map (O(1) broadcast per channel); DB only on
  connect/disconnect and chat insert (batched).
- Payload budget: state DTO < 40 KB; combat response < 8 KB.
- Target: 60 ms p95 API latency with 200 concurrent sockets on one node.

## 9. Failure handling

- Combat state is persisted per round → crash/reload resumes mid-fight.
- All multi-write operations run in a transaction; a thrown error rolls back and returns
  500 with a request id, never partial state.
- Hub failures are isolated: a socket error cannot fail an HTTP request.
- Boot validates the content registry (unique ids, resolvable references, quest objective
  targets exist). Broken content refuses to boot rather than shipping a dead quest.

## 10. Observability

Structured JSON logs (`level, event, userId?, durationMs, requestId`), `/api/health` with
db check + uptime + online players, `/api/metrics/summary` (counts only). No PII in logs,
no passwords or tokens ever logged.

## 11. Migration path to scale

1. **Done in M25:** Postgres swap behind the repository facade, with a bounded primary pool and an
   optional replica pool. `DATABASE_URL` selects Postgres; unset keeps SQLite.
2. **Done in M26:** the hub runs in a separate gateway process, push frames fan out over Redis
   pub/sub, and each gateway serves one world shard. The game process remains the single
   authoritative writer; only sockets and their fan-out are sharded.
3. Static assets to CDN; images already lazy-loaded and content-addressed by id.
4. Read replicas currently serve the public leaderboard and arena ladder only. Market browse and
   other personal reads stay on the primary until their staleness policy is specified.

The synchronous service contract is preserved by running the real `pg` pools in a worker thread
and blocking the caller until the query completes. That keeps hundreds of domain functions
unchanged, but it also means one Node process still has one database-bound execution lane. The
worker boundary is the seam to replace with an async repository if write throughput becomes the
bottleneck.
