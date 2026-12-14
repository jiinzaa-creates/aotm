# AGE OF THE MULTIVERSE — Database & Content Schema

SQLite (WAL) via `node:sqlite` by default, or Postgres 14+ when `DATABASE_URL` is set. All
identifiers are UUIDv4 strings generated server-side. All timestamps are Unix epoch milliseconds
(`INTEGER` on SQLite, `BIGINT` on Postgres). JSON columns hold domain objects that ship without
migrations (`TEXT` with JSON validity checks on Postgres). Schema is created/migrated at boot by
`server/db.ts` through the matching runner.

Both backends expose the same table and column contract. The Postgres schema starts from the single
baseline `migrations/postgres/0010_baseline.sql` (the final shape of SQLite `0001`–`0010`) and then
applies numbered files alongside the SQLite ones; `0011_live_events_and_player_ops.sql` exists in
both trees and brings `meta.schema_version` to `11`. The two trees stay in lockstep. The Postgres
runner uses the same checksum/tamper-evidence and transactional up/down rules as the SQLite runner.

## 1. Relational schema

```sql
users(id PK, username UNIQUE, username_lower UNIQUE, pass_hash, role, created_at,
      banned_at, banned_until, ban_reason, banned_by → users.id)
  -- scrypt hash format: scrypt$N$r$p$salt_b64$key_b64
  -- role: player | admin (default player); granted by scripts/admin.mjs or an admin in the panel
  -- banned_until NULL with banned_at set means permanent; expiry is evaluated on every session read

sessions(token_hash PK, user_id → users.id, created_at, expires_at)
  -- token_hash = sha256(raw token); raw token only lives in the HttpOnly cookie

characters(
  id PK, user_id → users.id, name, name_lower UNIQUE,
  species, origin, background, alignment,
  level, xp, gold, power,
  attr_json,            -- {str,dex,agi,vit,int,wis,per,cha,wil,end}
  hp, energy, stamina,  -- current values (maxima are derived)
  world_id, location_id,
  talent, physique, bloodline, potential,   -- server-side character rolls
  origin_perk,
  faction, faction_rank, faction_rep,
  prestige, ascension, skill_points, attribute_points,
  titles_json, profession_json,
  created_at, last_seen
)
INDEX characters(user_id), characters(power DESC)

inventory(
  id PK,                -- item instance UUID (duplication is detectable by construction)
  char_id → characters.id, item_json, slot, qty, listed, created_at
)
INDEX inventory(char_id, slot)
CHECK qty >= 1

abilities(id PK, char_id, ability_id, mastery, uses, learned_at)
UNIQUE(char_id, ability_id)

quests(id PK, char_id, quest_id, status, progress_json, accepted_at, completed_at)
UNIQUE(char_id, quest_id)         -- status: active | complete | claimed | failed

encounters(id PK, char_id UNIQUE, kind, state_json, created_at, updated_at)
  -- one live encounter per character; persisted every round

world_bosses(id PK, boss_id, world_id, location_id, hp, max_hp, phase, status,
             spawned_at, respawn_at)

boss_damage(boss_instance → world_bosses.id, char_id, damage, updated_at)
PRIMARY KEY(boss_instance, char_id)

market(id PK, seller_char_id, item_instance → inventory.id, price, created_at,
       status, buyer_char_id)
  -- status: open | sold | cancelled'; the item row is relisted atomically

The board is read a page at a time, sixty open listings per page, newest first.
A page cursor is `created_at` plus the listing id, because two listings can be
posted in the same millisecond: `ORDER BY m.created_at DESC, m.id DESC` makes
the order total, so no open listing is skipped and none appears on two pages. A
character state carries the newest page and `market.total`, the count of every
open listing, so the panel can say how much it has not read yet. The read is a
plain `SELECT`; buying, listing and cancelling are unchanged, and a cursor that
does not parse shows the newest page.

chat(id PK AUTOINCREMENT, channel, world_id, author_char_id, author_name, text, at)
INDEX chat(channel, at DESC)

audit_log(id PK AUTOINCREMENT, at, actor_char_id, event, detail_json)
  -- every gold/item mutation writes one row: economy forensics

meta(key PK, value)   -- schema_version, content_version, boss timers
```

### Milestone 3 additions (guilds, mail, events, achievements and boards are still foundation only;
parties and friendships have been served since milestone 19)

```
guilds(id PK, name, name_lower UNIQUE, tag, tag_lower UNIQUE, motto,
       leader_char_id UNIQUE → characters ON DELETE CASCADE, treasury, xp, member_limit, ...)
  -- leadership is stored only here; the roster has no leader flag
  TRIGGER guild_members_capacity: roster < member_limit

guild_members(guild_id → guilds CASCADE, char_id → characters CASCADE,
              rank officer|member|recruit, contributions, joined_at)
              PK(guild_id, char_id)  UNIQUE(char_id)

parties(id PK, leader_char_id UNIQUE CASCADE, world_id, location_id, max_size, loot_rule, status)
  TRIGGER party_members_capacity: roster < max_size
party_members(party_id CASCADE, char_id CASCADE, ready, joined_at)
              PK(party_id, char_id)  UNIQUE(char_id)

friendships(id PK, requester_char_id CASCADE, addressee_char_id CASCADE, status, note,
            created_at, responded_at, pair_low/pair_high GENERATED STORED)
            UNIQUE(pair_low, pair_high)  CHECK(requester <> addressee)

mail(id PK, sender_char_id → characters ON DELETE SET NULL, sender_name, recipient_char_id
     CASCADE, subject, body, gold, items_json, created_at, expires_at, read_at, claimed_at)
  -- items_json must be a JSON array; gold >= 0; expires_at > created_at

player_transactions(id PK, char_id CASCADE, kind, currency, amount, balance_after,
                    item_template_id, ref_type, ref_id, counterparty_char_id, at)
  -- append-only: BEFORE UPDATE trigger raises; corrections are new rows

world_events(id PK, event_key, world_id, kind, title, status, payload_json, starts_at, ends_at)
  UNIQUE(world_id) WHERE status='active'   -- payload_json must be a JSON object

achievements(id PK, char_id CASCADE, achievement_id, category, progress, target,
             unlocked_at, claimed_at)  UNIQUE(char_id, achievement_id)
  -- progress <= target; unlocked exactly at target; claim only after unlock

leaderboards(id PK, key, scope, world_id, season, period_start, period_end, computed_at)
             UNIQUE(key, scope, world_id, season, period_start)
  -- character boards only: scope global|world|season (guild ranking has its own table later)
leaderboard_entries(leaderboard_id CASCADE, char_id CASCADE, score, rank, detail_json)
             PK(leaderboard_id, char_id)  UNIQUE(leaderboard_id, rank)
```

### Milestone 19 additions (party group play)

```
party_invites(id PK, party_id → parties CASCADE, inviter_char_id CASCADE,
              invitee_char_id CASCADE, created_at, expires_at)
              UNIQUE(party_id, invitee_char_id)  CHECK(expires_at > created_at)
              CHECK(inviter_char_id <> invitee_char_id)

party_encounters(id PK, party_id UNIQUE → parties CASCADE, kind wild|boss, world_id,
                 location_id, enemy_id, hp, max_hp, phase, phase_name, telegraph,
                 statuses_json, ability_cooldowns_json, round, log_json,
                 raid_id NULL, mechanics_json DEFAULT '[]', ...)
  -- one shared fight per party; hp <= max_hp; JSON columns are validated
  -- raid_id marks a four-player raid; mechanics_json lists health scripts already fired

party_encounter_participants(encounter_id → party_encounters CASCADE, char_id CASCADE,
                             damage, joined_at)  PK(encounter_id, char_id)
                             UNIQUE(char_id)   -- one fight per character

loot_rolls(id PK, party_id CASCADE, encounter_id → party_encounters ON DELETE SET NULL,
           item_json, rule need_greed|round_robin|leader, status open|awarded|unclaimed,
           winner_char_id → characters ON DELETE SET NULL, created_at, resolved_at)
  -- awarded exactly when a winner is named; resolved rolls carry a timestamp
loot_roll_eligible(roll_id → loot_rolls CASCADE, char_id CASCADE, joined_at)
                   PK(roll_id, char_id)   -- frozen at the kill
loot_roll_votes(roll_id → loot_rolls CASCADE, char_id CASCADE, choice need|greed|pass,
                created_at)  PK(roll_id, char_id)
```

### Milestone 23 additions (raids)

```
raid_lockouts(char_id → characters CASCADE, raid_id, boss_id, period_start, cleared_at)
             PK(char_id, raid_id, period_start)  CHECK(cleared_at >= period_start)
  -- one clear per character per raid per Monday-to-Monday weekly period
```

The two raid content rows (`sundered-spire`, `drowned-cathedral`) live in
`server/content/raids.ts`; the database stores only lockout facts. The shared encounter's
`raid_id` and `mechanics_json` are added by `0009_raids.sql`, so a repeated action cannot fire a
health-threshold script twice.

### Milestone 24 additions (content management)

```
content_tuning(kind enemy|item|ability|raid, content_id, field, value_json (valid JSON),
               updated_by → users ON DELETE SET NULL, updated_at)
               PK(kind, content_id, field)
  -- one validated numeric override per content field; structural pack data stays in code
```

`users.role` is added by `0010_content_management.sql`. The overlay is applied at boot before
content validation and immediately after each admin update. `audit_log` records `content_update`
and `content_reset` rows with the changed fields and before/after values; the acting character is
snapshotted by name when the audit trail is read. `scripts/admin.mjs` grants or revokes the role
out-of-band and refuses to remove the last admin; the Players tab applies the same refusal.

### Operator additions (0011, 0012, 0013)

```
live_events(id PK, kind xp|gold|drops|war|quest, label, note, multiplier ≥ 1.1, world_id NULL,
            starts_at, ends_at, created_by → users ON DELETE SET NULL, created_at,
            ended_at NULL, ended_by → users ON DELETE SET NULL)
            CHECK(ends_at > starts_at)
  -- schedule of operator reward windows; scheduled/active/ended is derived from the clock

users.banned_at, users.banned_until, users.ban_reason, users.banned_by
  -- account-wide ban state; banned_until NULL with banned_at set is permanent
```

`0012_war_event_channel.sql` widens the channel list to include `war` (faction war contribution).
`0013_quest_gold_event_channel.sql` widens it again for `quest`, which boosts the gold paid at a
quest turn-in and leaves combat gold alone. SQLite rebuilds `live_events` because a CHECK cannot be
altered in place; Postgres replaces `live_events_kind_check`. Both copies preserve every row, and
rollback deletes rows of the channel being removed (`war` for 0012, `quest` for 0013) before
restoring the previous check and version.

Two indexes cover the event schedule (`(starts_at, ends_at)` and `(ended_at, ends_at)`). A ban is not
a character flag: `readSession` joins `users`, so every cookie stops resolving the moment the ban is
written, and the login route refuses before a session is created. Operator actions (grants, role
changes, bans, sign-outs, event creation and early end) are `audit_log` rows with the actor's
character; `GET /api/admin/players` returns the newest of them as the activity feed.

### Beta telemetry (0014)

```
telemetry_event(id PK, at, name 1–32 chars, char_ref NULL, user_ref NULL, props_json ≤512 chars)
  -- append-only milestone rows; no foreign keys, so a deleted account keeps its counts
  -- indexes: (name, at), (user_ref, at), (at)
```

One row per milestone: account created, character created, first fight, win, defeat, level up, quest
turned in and a new world entered. `char_ref` and `user_ref` are opaque ids, and the property bag is
bounded by the writer and by a CHECK constraint. There is no name, e-mail, IP or chat text. Rows
older than `TELEMETRY_RETENTION_DAYS` are deleted by a six-hour sweep. `server/game/beta.ts` reads the
rows into a funnel and a balance sweep; nothing else writes to the table.

### Cosmetics store (0015)

```
cosmetic_owned(user_id → users CASCADE, cosmetic_id 1–48 chars,
               acquired_at, price_paid >= 0)
               PK(user_id, cosmetic_id)  -- account-wide ownership

cosmetic_equipped(character_id → characters CASCADE, slot outfit|mount|vfx|frame,
                  cosmetic_id 1–48 chars, equipped_at)
                  PK(character_id, slot)  -- one cosmetic per slot, per character
```

The catalog is code (`server/content/cosmetics.ts`), not a table: boot validation rejects a
duplicate id, an unknown slot, a non-positive price or a non-hex colour. `price_paid` is a
snapshot of what a player actually spent, so a later price change does not rewrite history.
There is no stat column; `server/game/cosmetics.ts` is the only writer and every buy, equip
and unequip writes an `audit_log` row.

### Seasonal cosmetic pass (0016)

```
season_progress(user_id → users CASCADE, season_id 1–8 chars,
                points >= 0, last_event_id >= 0, updated_at)
                PK(user_id, season_id)  -- a ledger per account and season

season_claim(user_id → users CASCADE, season_id 1–8 chars, tier >= 1,
             cosmetic_id 1–48 chars, claimed_at)
             PK(user_id, season_id, tier)  -- a tier is claimed once
```

`season_progress` is a ledger, not a cache: `points` holds the season points already counted and
`last_event_id` the highest `telemetry_event` row counted. Migration `0017` adds `day_start` and
`day_points`, the UTC day the ledger last counted and the points granted that day; the service
stops at `PASS_DAILY_CAP` (400) and forfeits the rest of the day's rows. A read adds only rows above that id
that fall inside the season window, so an event is worth points once and counted points survive
retention pruning. The season id (`s13`, …) and its 28-day window are derived from the clock in
`server/content/pass.ts`, never stored. A claim inserts into `cosmetic_owned` with
`price_paid = 0`, so a reward is owned exactly like a purchase, and writes a `pass.claim` audit row.

### Player housing (0018)

```
houses(char_id → characters CASCADE, house_type 1–32 chars,
       name <= 40 chars default '', price_paid >= 0, purchased_at,
       updated_at)  PK(char_id)

house_furniture_owned(char_id → characters CASCADE, furniture_id 1–48 chars,
                      qty >= 1)  PK(char_id, furniture_id)

house_furniture_placed(char_id → characters CASCADE, slot 1–12,
                       furniture_id 1–48 chars, placed_at)  PK(char_id, slot)

house_storage(char_id → characters CASCADE, inventory_id, item_json,
              template_id, qty >= 1, stored_at)  PK(char_id, inventory_id)

house_guestbook(id PK, house_char_id → characters CASCADE,
                visitor_char_id → characters CASCADE, visitor_name,
                note 1–160 chars, visited_at)
                UNIQUE(house_char_id, visitor_char_id)

idx_house_guestbook_house ON house_guestbook(house_char_id, visited_at)
```

One house per character. The type lives in content (`server/content/housing.ts`) and sets the
slot count and the chest size; the schema caps slots at 12 and the service at the type. Slots are
generic, so any piece fits any free slot. `house_storage` keeps an inventory row by its own id and
its full item JSON, so a withdrawn item is the same instance. Nothing here has a stat column.
`houses.name` is optional: an empty string means the house shows its type name. The guestbook keeps
one row per visitor per house, so a second note replaces the first; both foreign keys cascade, so a
deleted visitor or owner takes their rows with them.

### Cross-server bosses (0019)

```
boss_damage(boss_instance, char_id, damage >= 0, world_id default '',
            updated_at)  PK(boss_instance, char_id)

idx_boss_damage_world ON boss_damage(boss_instance, world_id)
```

A cross-server boss reuses the `world_bosses` instance row under its own content id, so one health
pool, one respawn timer and one damage table serve every door. `world_id` records the world where a
character first struck that instance; later damage adds to the same row and does not move the
world share. The column defaults to an empty string for rows written before this migration and for
single-world bosses. Content validation keeps each rendezvous off a world-boss or location-boss
door.

### World cadence (0021)

```
world_windows(world_id PK, opens_at, scheduled_at, changed_at default 0,
              changed_by, reason default '' CHECK length <= 80)

idx_world_windows_opens ON world_windows(opens_at)
```

One row per world. `scheduled_at` is the window from content and `opens_at` is when the world
really opens; they are equal until an operator opens the world early or holds it, and `changed_at`
records that an operator change is in force. A row is seeded on first read, and a deploy that moves
a content window moves `scheduled_at` and moves `opens_at` only while the world is still on its
schedule. The table holds no character data and no stat.

### Milestone 20 additions (guilds)

```
guild_invites(id PK, guild_id → guilds CASCADE, inviter_char_id CASCADE,
              invitee_char_id CASCADE, created_at, expires_at)
              UNIQUE(guild_id, invitee_char_id)  CHECK(expires_at > created_at)

guild_bank(id PK, guild_id → guilds CASCADE, item_json (valid JSON), qty > 0,
           deposited_by → characters ON DELETE SET NULL, deposited_at)

guild_bank_log(id PK, guild_id CASCADE, char_id → characters ON DELETE SET NULL,
               char_name (snapshot), action deposit|withdraw|gold_deposit|gold_spend,
               detail, amount >= 0, at)

guild_missions(id PK, guild_id CASCADE, mission_key, progress >= 0, target > 0,
               status active|complete, started_at, completed_at)
               UNIQUE(guild_id, mission_key)  CHECK(complete ⇒ completed_at)

guild_upgrades(guild_id → guilds CASCADE, upgrade_key, level > 0, purchased_at)
               PK(guild_id, upgrade_key)
```

`guilds` and `guild_members` are unchanged from milestone 3: the level is derived from `guilds.xp`,
and `guilds.member_limit` is kept current by the service when a level or the Great Hall upgrade
raises it. Full column reference, cascade matrix and the invariants each constraint protects:
`docs/08-DATA-MODEL-SOCIAL-AND-WORLD.md`.

### Milestone 21 additions (PvP arena)

```
pvp_ratings(char_id → characters CASCADE, season, rating >= 100, peak >= 100,
            wins, losses, streak, rated_matches, updated_at)  PK(char_id, season)

pvp_defense_teams(char_id PK → characters CASCADE, season, snapshot_json (object),
                  power >= 0, tactics aggressive|balanced|defensive, version, updated_at)

pvp_matches(id PK, season, mode async|live, status active|finished|forfeit|expired,
            attacker_char_id CASCADE, defender_char_id CASCADE,
            attacker_rating, defender_rating, seed, state_json (object),
            winner_char_id SET NULL, attacker_delta, defender_delta, rated 0|1,
            created_at, started_at, last_action_at, turn_deadline, finished_at)
            CHECK(attacker ≠ defender)
            -- partial unique indexes: one active match per character, either side

pvp_actions(match_id → pvp_matches CASCADE, char_id CASCADE, round >= 1,
            action_json (object), submitted_at)  PK(match_id, char_id, round)

pvp_pair_history(season, char_lo CASCADE, char_hi CASCADE, rated_matches,
                 last_match_at)  PK(season, char_lo, char_hi)  CHECK(char_lo < char_hi)

pvp_payouts(match_id (match id or season:<id>), char_id CASCADE,
            kind match|defense|season, gold >= 0, xp >= 0, paid_at)
            PK(match_id, char_id, kind)
```

The composite rating key keeps every season's rating and peak readable after a soft reset.
`pvp_payouts` is the single idempotency guard for match, defense and season payments: the row is
inserted in the same transaction that credits gold or XP. Deleting a character cascades their
ratings, defenses, actions, pair history and payouts, and deletes or nulls their matches.

### Milestone 22 additions (faction wars and territory)

```
faction_wars(id PK, world_id, cycle >= 0, starts_at, ends_at, status scheduled|active|settled,
             winner_faction_id, settled_at, created_at)
             UNIQUE(world_id, cycle)  CHECK(ends_at > starts_at)
             CHECK((status = 'settled') = (settled_at IS NOT NULL))
             CHECK(winner_faction_id IS NULL OR status = 'settled')

faction_territories(world_id PK, faction_id, control_since, updated_at)

faction_war_contributions(war_id → faction_wars CASCADE, char_id → characters CASCADE,
                          faction_id, points >= 0, updated_at)
                          PK(war_id, char_id)

faction_war_ledger(id PK, war_id CASCADE, char_id CASCADE, faction_id,
                   source kill|supply, points > 0, gold >= 0, at)
                   CHECK(source = 'supply' OR gold = 0)
```

A war row is one world and one daily cycle: the unique key and insert-or-ignore make midnight
idempotent, and the settled/settled-at checks make a settlement impossible to record halfway.
Contribution is aggregated per character but the upsert keeps the row on their current faction;
the append-only ledger keeps every kill and supply run auditable. Deleting a war cascades its
contributions and ledger, and deleting a character removes both. Content for the eight fronts,
the six-hour window, the 20-point claim threshold, the 500-point per-window cap and every
quartermaster's stock lives in `server/content/war.ts`.

### Integrity rules enforced in SQL + code
1. An item either belongs to a character (`char_id` set, `listed = 0`) or is listed on the
   market (`listed = 1`) — never both. Transfers happen inside `BEGIN IMMEDIATE`.
2. Gold is mutated only with `UPDATE ... SET gold = gold - ? WHERE id = ? AND gold >= ?`
   and the row-count check decides success.
3. Deleting a character cascades inventory, abilities, quests, encounters, listings.
4. Chat text is stored sanitized (printable subset, ≤ 400 chars).

## 2. Content record schemas (TypeScript data packs, `server/content/`)

Content is compiled TypeScript so `tsc` catches broken references. Boot runs
`validateContent()`: unique ids, every referenced world/location/enemy/ability/item exists,
every quest objective resolves, every trainer ability is learnable, every portal
requirement is reachable.

```ts
World  { id, name, tier, tagline, lore, palette, minPower, locations[], portals[],
         image, hazards[], factions[] }
Location { id, worldId, name, kind: 'hub'|'wild'|'city'|'dungeon'|'boss'|'sanctum',
           art, description, danger, exits[], enemies[], resources[], npcs[],
           hidden?: {dc, reveals}, boss?: string, raid?: string, encounterRate }
Raid   { id, name, worldId, locationId, bossId, minLevel, minPower, partySize: 4,
         description, lore, mechanics[{ id, name, atHp, effect, value, line }] }
Enemy  { id, name, archetype, level, hp, attack, defense, agility, xp, gold,
         elements: {weak[], resist[]}, abilities[], lootTable[], art, lore }
Boss   extends Enemy + { phases[{atHp, name, abilities[], telegraph}], enrage, guaranteedLoot[] }
Ability{ id, name, tree, category, rarity, description, power, coeff, element,
         cost{energy?,stamina?,charges?}, cooldown, scaling, status?, comboWith?,
         upgradeOf?, masteryScale, icon, learn: {trainer?, level?, quest?, item?} }
ItemTemplate { id, name, slot, kind, tier, basePower, baseDefense, affixes?, icon,
               element?, setId? }
ItemSet { id, name, pieceCount, bonuses[{pieces, label, attack?, power?, defense?,
          hp?, energy?, crit?, evasion?}] }   // tiers stack; equipped pieces only
Affix  { id, name, stat, min, max, weight }         // rarity-weighted rolls
Rarity { id, name, color, affixCount, multiplier, weight }
Quest  { id, name, world, giver, minLevel, objectives[], rewards, prereq[], repeat,
         branches?[{id,label,reputation}], text, completionText }
Species{ id, name, description, modifiers, trait{name,description,effect}, affinity }
Faction{ id, name, alignment, description, ranks[{name,rep,perk}], rivals[] }
```

## 3. Derived vs stored

Stored: level, xp, allocated attributes, current hp/energy/stamina, gold, inventory,
abilities+mastery, quest progress, world/location, rolls (talent/physique/bloodline),
faction rep, prestige.

Derived per request (`game/derive.ts`): max HP/energy/stamina, attack, spell power,
defense, crit, evasion, gear score, power rating, ability display stats (mastery-adjusted).
Nothing derived is ever accepted from the client.

## 4. Content versioning

`meta.content_version` records the pack version. On boot, if the pack version changed,
idempotent migration hooks run (e.g. re-grant a renamed ability). Character rows never
reference content by index, only by stable string id.

## 5. Backups & recovery

For SQLite, `scripts/backup.mjs` performs `VACUUM INTO data/backups/multiverse-<ts>.db`, keeping the
last 10. WAL mode + `synchronous=NORMAL` gives crash safety against process death; the backup script
covers disk corruption. Restore = stop server, copy file back, start.

For Postgres, use the provider's snapshot/PITR or `pg_dump`/`pg_basebackup`; `scripts/backup.mjs`
refuses to run when `DATABASE_URL` is set rather than taking a misleading SQLite snapshot. Restore
is provider-specific; verify the schema version with `npm run db:status` after recovery.
