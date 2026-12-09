# Milestone 34 — Cross-server bosses (plan)

A cross-server boss is one enemy that players from several worlds fight together. It has one
health pool, one respawn timer and one damage board. A player meets it at a rendezvous in their
own world; every blow lands on the same instance.

## Model

**One instance, many doors.** Content lists each cross-server boss with two or three rendezvous
points. A rendezvous is a world and a location. The boss row is created once in `world_bosses`
under the cross boss id, so `worldBossAtLocation()` answers with the same row at every door.

**Damage is attributed to the world where it was struck.** Migration `0019` adds
`boss_damage.world_id`. The first blow from a character fixes their world for that instance, and
later damage from another world adds to the same row. This keeps the per-world totals stable: a
player who travels cannot move damage that another world already earned.

**The board is cross-world.** The service reports total damage, damage and share per world, the
top fighters with their world, and the reader's own damage. The panel and the side card read the
same state.

**The kill is global.** Payouts go to every contributor in every world, the kill is announced to
all sockets, and the respawn timer is shared. A cross boss has no owner and no territory effect.

## Rules

- The boss exists while its shared row is alive; a defeated row returns after its respawn time.
- A rendezvous is unique across world bosses and cross bosses: two bosses cannot share a door.
- Damage needs a live instance. A dead boss records nothing.
- The reward tier comes from the boss definition, weighted by the contributor's share, the same
  rule a world boss uses.
- A cross boss changes no character stat and grants no territory.
- This is one authoritative game process. "Cross-server" means cross-world and cross-gateway
  shard; it does not connect separate game databases.

## Sub-milestones

| Step | Work | Done when |
|---|---|---|
| M34.1 | Content `server/content/crossboss.ts`, boot validation, migration `0019` (both engines) | `validateContent()` passes; schema suites expect `0019` |
| M34.2 | Service `server/game/crossboss.ts`, world-boss integration, `tests/crossboss.test.ts` | One pool from several worlds, per-world board, global payout and respawn proven |
| M34.3 | `GET /api/crossboss`, join and kill announcement, API test | Live drill on a test-mode server |
| M34.4 | **Cross-server** panel: health, worlds, top fighters, rendezvous, Join | Panel built and viewed in the browser |
| M34.5 | Docs: report, roadmap, traceability, QA script, schema, README | Gate green |

## Acceptance criteria

- The catalog is valid: unique ids, a real boss, two or more worlds, real locations in the named
  world, no shared door, positive health and respawn, reward items that exist.
- Every rendezvous returns the same instance with the same health.
- Damage from two worlds reduces one pool and appears in both world shares.
- A kill pays every contributor once and restarts the shared timer after the respawn delay.
- `GET /api/crossboss` is authenticated and reports the board; a join at a non-rendezvous is
  refused.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`, `npm run build` pass.

## Out of scope

- Separate game databases or a real cross-realm service mesh; the game state stays in one process.
- A scheduled window: a cross boss is always available and uses a respawn timer.
- New combat mechanics, phases or a damage meter during the fight.
- Cross-server chat, parties or raids.
