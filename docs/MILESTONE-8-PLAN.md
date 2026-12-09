# Milestone 8 Plan — Raids & Dungeons v2

This plan covers roadmap milestone 23: four-player raids, weekly lockouts and scripted mechanics.
It builds on the party shared-encounter pool rather than introducing a second combat engine.

## 1. Player loop

1. A party of exactly four characters gathers at a raid entrance in the world that owns it.
2. Every member marks ready. The party leader opens the raid.
3. The group fights one raid boss with a shared health pool. The boss is sized for four
   (`partyEnemyHp(base, 4)`), so every member contributes to the same bar.
4. Health-threshold mechanics fire once each: a quake damages every raider, a lockdown hardens the
   boss, or a mend restores part of the boss's pool. They are resolved on the server and written to
   the shared log.
5. The killing blow pays all four through the party loot rolls. Every participant records the same
   weekly lockout, not just the finisher.
6. The raid is closed to those characters until the next Monday 00:00 UTC reset. The other raid
   remains available.

## 2. Content

Two raids ship, one at each end of the beta tier:

| Raid | World | Boss | Level / power | Mechanics |
|---|---|---|---|---|
| The Sundered Spire | Aegis Metro | The Spire Tyrant | 20 / 380 | Floor Collapse (80% quake), Signal Lockdown (50% fortify), Last Bell (20% quake) |
| The Drowned Cathedral | Hollow Moon | The Drowned Choir | 28 / 620 | Dirge (75% quake), Perfect Pitch (45% mend), Drowned Chorus (20% fortify) |

Each raid is a new `sanctum` location connected to an existing dungeon, with a lore keeper at the
door and a boss made only for the raid. Existing high-tier items are used for guaranteed loot; no
new item templates are required for this milestone.

## 3. Entry rules

All rules are server-side and are the same function (`entryIssueFor`) used by the panel and the
entry route:

- a party exists and the caller is its leader;
- exactly `raid.partySize` (four) members, all in the same party;
- every member is marked ready;
- every member is at the raid location;
- every member meets the level and derived power requirement;
- no member has a solo encounter or another shared fight;
- the party has no shared encounter already;
- none of the four is locked for this raid's current weekly period.

A failure returns `409 raid_unavailable` with a player-readable reason and changes nothing.

## 4. Mechanics

`RaidDef.mechanics` is content, not client input. Each entry has an id, health threshold, effect,
value and line. `applyRaidMechanics` reads the shared row's `mechanics_json`, fires only untriggered
scripts, and records them immediately. Supported effects:

- `quake` — damage every participant by a percentage of their maximum health (clamped at 1 hp);
- `fortify` — add or refresh a `fortify` status on the boss for four rounds;
- `mend` — restore part of the boss's maximum health without exceeding it.

Mechanics are checked after every player action while the boss is alive, so a guard or a missed
attack can cross a threshold just as a hit can.

## 5. Lockout model

`raid_lockouts` has the primary key `(char_id, raid_id, period_start)`. `period_start` is the Monday
00:00 UTC anchor (`RAID_PERIOD_ANCHOR = 2026-01-05`). `INSERT OR IGNORE` makes a repeated settlement
idempotent. A new week has no row, so the lockout clears without a sweeper or scheduled job.

## 6. Authority and API

- `GET /api/raids` returns the server's raid board and entry issue.
- `POST /api/raids/enter` validates and creates the shared raid encounter.
- `startRaid` uses the same `party_encounters` pool and `beginEncounter` state as a party boss; the
  row gains `raid_id` and `mechanics_json`.
- The client never sends health, points, lockout state or mechanic triggers.
- The Raids panel shows the two encounters, boss, thresholds, lockout and exact refusal reason.

## 7. Acceptance

- [x] Four ready characters create a shared raid boss; three members, an unready member, a
      non-leader, or a member away from the door are refused.
- [x] The shared pool is sized for four and visible to every participant.
- [x] Threshold mechanics fire once, affect the group, and appear in the shared log.
- [x] A clear locks every participant for the current week and refuses re-entry.
- [x] The lockout survives a server restart and clears on the next period boundary.
- [x] Raid loot goes through party rolls.
- [x] Content validation rejects a broken raid location, boss or mechanic.
- [x] `typecheck`, lint, format, build and the full test suite pass.

## 8. Out of scope

Multiple boss rooms per raid, trash packs, interruptible casts, positional mechanics, flexible raid
sizes, difficulty tiers, first-clear bonuses and cross-server raids. These are named in the
limitations of the milestone report rather than represented by dead UI.
