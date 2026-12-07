# Milestone 5 — Guilds (roadmap M20)

Scope of this milestone was the guild half of the Beta roadmap: **creation, ranks and permissions,
a shared bank, guild missions and upgrades**, plus the panel and live events each needs. PvP (M21),
faction wars (M22) and raids (M23) are untouched.

## 1. What was implemented

### Migration

| File | Adds | Down section |
|---|---|---|
| `migrations/0006_guilds.sql` | `guild_invites`, `guild_bank`, `guild_bank_log`, `guild_missions`, `guild_upgrades`, four indexes | Drops all five tables in dependency order; restores `meta.schema_version = '5'` |

`guilds` and `guild_members` were not altered: leadership stays on the guild row, the roster keeps
the three below-leader ranks, and the existing capacity trigger still refuses an insert past
`member_limit`. The service keeps `member_limit` current when a level or the Great Hall raises it.

### Content

`server/content/guilds.ts` is the single source for the guild rules:

* **Ranks** — leader (everything), officer (invite, kick, promote, motto, vault), member (vault in
  and out), recruit (deposit only), with an explicit permission list per rank.
* **Costs** — founding costs 500 gold; the name is 3–32 letters/numbers/spaces/apostrophes and the
  tag 2–5 letters, both unique case-insensitively.
* **Levels** — six levels from 0 to 14,000 guild experience; each raises vault slots and the roster
  limit.
* **Upgrades** — Deep Vault (+4 vault slots) and Great Hall (+4 roster slots), each three levels
  with a rising price paid from the treasury.
* **Missions** — a five-mission campaign (bank gold, fill the vault, two kill counts, a deeper
  vault), two active at a time; completing one pays guild experience (and sometimes gold) and
  starts the next.

### Service and API

`server/game/guild.ts` owns every rule. The caller's character is the only actor, every id in a
request is a target, and permissions are read from the roster. Gold and items move in the same
transaction as the roster or mission change they belong to.

* Founding, invitations (one acknowledgement for every outcome, ten-minute expiry, capacity
  checked), accept/decline, leaving, kicking, rank changes, handover, disbanding.
* A role hierarchy — nobody changes or removes someone at or above their own rank, only the leader
  makes officers, and a leader must hand over or disband rather than leave.
* Vault deposits and withdrawals by permission, a finite slot count (level plus Deep Vault), gold
  deposits with contribution totals, and a bank log with a snapshotted name.
* Shared mission progress from gold banked, items deposited and kills landed, paying exactly once.
* Upgrades bought from the treasury, applying their effects to the next request.

Routes: `GET /api/guild`, `/api/guild/create`, `/invite`, `/invites/respond`, `/leave`, `/kick`,
`/rank`, `/settings`, `/transfer`, `/disband`, `/bank/item`, `/bank/withdraw`, `/bank/gold`,
`/upgrade`. Each mutating route validates its body in `routes.ts` and answers with the new guild
view (plus the character's state where gold or inventory moved).

Every committed change sends a `guild` frame (`reason`, `actorCharId`, `actorName`) to the roster
that should re-read, including the member who was removed. Kills are counted inside the combat
transaction by `recordGuildKill`, so a party kill counts once for the guild.

### Client

* `web/src/panels/Guild.tsx` — founding form and invitation inbox for a character with no guild; for
  a guild: level bar, roster with rank controls, invite form and pending invitations, motto,
  leave/disband, the vault (deposit gold, deposit bag items, withdraw, history), missions with
  progress, and upgrades with their real costs.
* `Guild` nav entry, guild types, and `guild` handling in `useGame` (toast for a kick, a disband, an
  invitation or a rank change made by someone else; every frame re-reads the character state so
  gold and inventory stay true).

## 2. Files

| Area | Files |
|---|---|
| Schema | `migrations/0006_guilds.sql` |
| Content | `server/content/guilds.ts` |
| Service | `server/game/guild.ts` |
| API | `server/routes.ts` |
| Combat hook | `server/game/combat.ts` (`recordGuildKill` on victory) |
| Client | `web/src/panels/Guild.tsx`, `screens/GameShell.tsx`, `game-types.ts`, `types.ts`, `useGame.ts` |
| Tests | `tests/guild.test.ts` (new), `tests/schema.test.ts` (0006, five tables, cascades, rollback) |
| Docs | this report, `03`, `04`, `05`, `06`, `08`, `README` |

## 3. Results

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run format:check` | all files match |
| `npm test` | 97 tests pass, 0 fail (9 suites) |
| `npm run db:migrate` on the development database | applied `0006`, up to date |
| `/api/health` after the dev boot | `migrations: { applied: 6, pending: 0, current: "0006" }` |
| `GET /api/guild` without a session | `401` |
| Preview | dev server on port 3000, shown in the Browser panel |
| Two-account preview flow | founding → invite → accept as recruit → promote → bank item and gold → War Chest → Deep Vault → handover → disband, then invite/accept again after the fixes; every step behaved as designed |

`tests/guild.test.ts` runs four real accounts against a real server:

1. founding costs gold, validates name/tag, refuses case-insensitive duplicates and a second guild;
2. invitations answer the same for an unknown name, reach the invitee live, lapse, and refuse a full
   guild;
3. ranks decide what a request may do — recruit, member, officer and leader each tried against the
   action they should not be allowed;
4. the vault moves items in the permitted direction, refuses the ninth stack, and draws gold from
   the character;
5. missions advance from banked gold, deposited items and one real kill, and never pay twice;
6. upgrades spend the treasury, raise the slot and roster limits, cap at the third level and refuse
   an invented key;
7. a leader cannot leave, handover moves the badge, a member leaves, and disbanding cascades the
   roster, invitations, vault, missions and upgrades.

The schema suite proves the five new tables' uniqueness, JSON, positivity and completion rules,
their cascades and a six-step rollback that restores `meta.schema_version = '5'`.

## 4. Playtest — two accounts in the preview

Two accounts were made through the real registration and character screens (`guildivy` / Ivy Warden
and `guildrook` / Rook Warden) and walked the whole flow with the Guild panel's own controls in the
Browser preview. Both were topped up to 3,000 gold in the development database first: a fresh
character starts with roughly 55–70 gold, so a 500-gold founding needs saving up (recorded below).

| Step | What happened |
|---|---|
| Found | Ivy Choir [IVY] founded for 500 gold; level 1, 1/20 members, two missions, leader badge, no treasury |
| Invite | The invite showed in Rook's window; joining made the roster 2/20 with Rook as a **recruit** and only deposit rights |
| Promote | The leader's rank select moved Rook to **member**; Rook's window flipped to MEMBER and toasted "Ivy Warden changed your guild rank." |
| Bank | Rook deposited a Minor Healing Draught x5 (vault 1/8, Stockpile 5/10) and banked 1,000 gold (treasury 1,000, War Chest complete, 180 guild xp, First Blood started) |
| Upgrade | Ivy bought Deep Vault for 700 from the treasury (300 left) and the vault limit really rose 8 → 12 |
| Handover | Rook became leader, Ivy an officer: leader-only controls moved between the two windows |
| Disband | Rook disbanded; both windows returned to "unguilded", the officer toasted "Your guild was disbanded.", the vault and missions were gone |

Two defects were found and fixed during the walk:

1. **An accepted invitation stayed in the leader's pending list.** The service inserted the member
   but never deleted the invitation; the invitee's own list looked empty only because a recruit may
   not read it. Accepting now consumes every invitation to that character, and the guild view
   filters and sweeps invitations that have lapsed or whose invitee already joined. `tests/guild`
   asserts both the leader's and the invitee's view after accepting and after expiry.
2. **A pending invitation read "lapses just now".** `timeAgo` was being used on a future timestamp.
   It now reads "lapses in 10m", and a second live pass (Second Choir, founded, invited, accepted)
   confirmed the wording and that the pending row disappears without a refresh.

## 5. Limitations recorded at this milestone

- Guilds are joined by invitation only: no directory, name search or cross-world listing, and a
  guild is not anchored to the world it was founded in.
- Ranks are the fixed leader/officer/member/recruit set. Permissions are content, not configurable
  per guild.
- The mission campaign is five fixed missions with no weekly reset or choice. Kill progress is
  committed in the combat transaction and appears on the next read; roster, vault, mission and
  upgrade changes are pushed live.
- The vault stores one row per deposited stack — identical items do not merge — and capacity is a
  count of rows, not of item quantity.
- Treasury gold is spent only on upgrades: there is no leader withdrawal, guild vendor or payout.
- Founding costs 500 gold while a fresh character starts with roughly 55–70, so the first guild is
  a savings goal (sell loot, run missions). The playtest topped both accounts up in the development
  database to exercise the flow; no in-game grant exists.
- No guild chat channel, guild leaderboard scope or guild-versus-guild content; those belong to
  M21/M22.

## 6. Next

Roadmap M21 — PvP and arenas: brackets by power rating, a ladder, seasonal rewards and
anti-win-trading checks, built on the same server-authoritative pattern.
