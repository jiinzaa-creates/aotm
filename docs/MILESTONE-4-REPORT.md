# Milestone 4 — Parties & Group Play (roadmap M19)

Scope of this milestone was the rest of M19 on top of the shipped party lifecycle: **invitations, a
cooperative shared encounter, rolled loot and party experience**, plus the UI and events each needs.
Guilds (M20), PvP (M21), faction wars (M22) and raids (M23) are untouched.

## 1. What was implemented

### Migration

| File | Adds | Down section |
|---|---|---|
| `migrations/0005_party_group_play.sql` | `party_invites`, `party_encounters`, `party_encounter_participants`, `loot_rolls`, `loot_roll_eligible`, `loot_roll_votes`, six indexes | Drops all six tables in dependency order; restores `meta.schema_version = '4'` |

Rules the database enforces itself: one shared fight per party (`party_encounters.party_id` unique),
one fight per character across all parties (`party_encounter_participants.char_id` unique), one
pending invitation per party and character, an invitation cannot expire before it was made or name
its own inviter, an awarded roll must name its winner, a resolved roll must carry a timestamp, and a
vote is `need`, `greed` or `pass`. The applied migration was run against the populated developer
database; it was the only pending one and reported `applied: 0005`.

### Services

* **`server/game/partycombat.ts`** — the shared encounter. The row owns the enemy's hit points,
  statuses, phase, telegraph, ability cooldowns and log; a participant's own `encounters` row is a
  projection refreshed at the start of each action and written back at the end. `settleSharedVictory`
  pays every participant once, from one pool, and turns the drops into rolls. `detachFighter` and
  `clearSharedFight` clean up on leave, kick and disband.
* **`server/game/lootroll.ts`** — `enqueueRolls` (leader, round-robin, need/greed), `voteOnRoll`,
  `lootFor` and a five-minute lazy settlement so a roll never hangs. Items reach an inventory only
  through `award`.
* **`server/game/party.ts`** — `inviteToParty`, `invitesFor`, `respondToPartyInvite`, plus the
  leave/kick/disband cleanup hooks. Invitations use one constant acknowledgement for every outcome.
* **`server/game/formulas.ts`** — `partyShares(base, size)` (pool grows 25% per extra member, split
  evenly) and `partyEnemyHp(base, size)` (half again per extra member at fight start).
* **`server/game/combat.ts`** — starts a shared fight when a grouped character engages, projects and
  persists the shared enemy, routes damage into the shared pool, settles a party kill once, and
  notifies the other fighters after every exchange.

### API

| Endpoint | Purpose |
|---|---|
| `GET /api/party` | now returns `{ party, invites, loot }` |
| `POST /api/party/invite` | invite by name, addressee-only, constant answer |
| `POST /api/party/invites/respond` | accept or decline an invitation |
| `POST /api/party/loot/roll` | vote need, greed or pass on a drop |

Combat endpoints are unchanged: `/api/combat/start` and `/api/combat/boss` join the party's fight
automatically when the character is grouped.

### Client

* **Party panel** — incoming invitations with Accept/Decline, an invite form for grouped members,
  and a Loot to roll tray with Need/Greed/Pass; all three reload from the same `/api/party` call.
* **Combat panel** — a "fighting with your party" strip listing every fighter, their damage and a
  Leave party control (the rest of the rail is sealed during a fight), plus the fight's one shared log.
* **`useGame`** — handles `combat` and `loot` frames (state refresh), toasts `invited`,
  `invite_declined` and each settlement's text.

## 2. Tests

`npm test` → **88 tests, 88 pass, 0 fail** (was 73). New and extended:

* `tests/party-play.test.ts` (6 subtests, real server, three accounts, three sockets): invitation
  privacy, expiry, decline and full-party refusal; one shared fight with one health pool; both
  members paid; drops equal to awarded rolls; need/greed resolution; outsider votes refused; overdue
  rolls settled; leaver and disband cleanup; invitations and open rolls surviving two restarts.
* `tests/party-loot.test.ts` (6): leader-takes, round-robin rotation across kills, need-beats-greed,
  outsider and missing rolls answering identically, and the timed settlement.
* `tests/formulas.test.ts` (+2): the reward split and the group enemy sizing, including the caps.
* `tests/schema.test.ts` (17, +1 test and updated rollback): six new tables, their indexes, the new
  constraint classes and cascades, and a five-step rollback with rows in every new table.

## 3. Results

| Check | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| `npm run lint` | 0 problems |
| `npm run format:check` | clean |
| `npm run build` | success, 336 kB JS / 43 kB CSS |
| `npm test` | 88/88 |
| `npm run db:migrate` on the dev database | applied `0005`, up to date |

## 4. Playtest (two browser clients)

After the automated checks passed, the milestone's flows were walked in the browser with two separate
sessions — two cookie jars, two accounts, both connected over the socket — against the developer
database:

* **Invitations.** Alpha formed a party and invited Beta by name from the Party panel. Beta saw the
  invitation (and the same party in the open listing), joined from the invitation, and both rosters
  updated without a refresh.
* **Shared encounter.** Both walked into Whispering Hedge and engaged the same Hedge Stalker. The
  enemy read 143/143 on both clients; one blow from Alpha dropped **both** bars to 103/143 without
  Beta acting. The strip listed both fighters and their damage, and each member read the other's blow
  in the fight's single log.
* **Loot roll.** A kill dropped a Hunter Knife. Both trays read 0/2; Alpha's Need moved both to 1/2
  with "Alpha Warden rolled need for Hunter Knife."; Beta's Need resolved it and the knife appeared
  only in Beta's inventory. A later Aether Dust roll (Alpha need, Beta greed) behaved the same, with
  no duplicate winner toast for the voter.
* **Leave and disband mid-fight.** Beta left from the Combat strip: her fight closed, her Party panel
  read "not grouped", and Alpha kept the same enemy with one fighter left. Alpha then used the same
  control as leader, which disbanded the party and cleared the fight.

Six defects came out of the pass, all fixed:

| Symptom | Cause | Fix |
|---|---|---|
| The other member's tray stayed at "0/2" | a vote emitted no event to the rest of the roster | `voteOnRoll` pushes a `loot` frame to the others |
| The winner toast appeared twice for the voter | `notifyVoters` included the character whose own request produced the answer | `resolveRoll` takes an `exceptCharId` |
| No way to leave a party during a fight | the rail is sealed in combat, so the Party panel was unreachable | Leave party control in the combat strip, then a state re-read |
| Being disbanded on left the fight on screen | `party` events reloaded panels but not the state | `useGame` re-reads `/api/state` on party frames |
| A party kill's card said "Loot is already in your bag" | the copy predates the loot tray | `CombatRewards.partyRolls` and tray-aware copy |
| A joining member left the others' strip stale, and the shared log showed only your own exchanges | entering a running fight sent no event; the view used the member's own log | join notification; the group log is the shared one, labelled with the exchange's actor, without per-member round markers |

## 5. Limitations

* Shared encounters are cooperative but **not simultaneous**: each member resolves their own
  exchange with the group's enemy, and the enemy retaliates against the acting member. There is no
  turn queue, aggro table or mid-fight join prompt.
* Party experience and gold go only to characters in the shared encounter, with a 25% pool bonus and
  an even split. A member standing in the same location but not in the fight is paid nothing.
* Rolls are settled lazily: a need/greed roll nobody finishes is resolved by the next read after five
  minutes, treating silence as a pass. There is no notification job and no unclaimed-item tray.
* Invitations are world-scoped, lapse after ten minutes, and cannot be listed or cancelled by the
  inviter. A full party refuses new invitations rather than queueing them.
* Loot roll events carry a summary string and a re-read signal, not the item or the winner name in a
  typed payload; the authoritative answer is always the next `/api/party`.

## 6. Next

Roadmap M20 — guilds: creation, ranks and permissions, guild bank, missions and upgrades, built on
the `guilds`/`guild_members` tables that have been waiting since milestone 3.
