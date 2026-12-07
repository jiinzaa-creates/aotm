# AGE OF THE MULTIVERSE — Database & Content Schema

SQLite (WAL) via `node:sqlite`. All identifiers are UUIDv4 strings generated server-side.
All timestamps are Unix epoch milliseconds (INTEGER). JSON columns hold domain objects that
ship without migrations. Schema is created/migrated at boot by `server/db.ts`.

## 1. Relational schema

```sql
users(id PK, username UNIQUE, username_lower UNIQUE, pass_hash, created_at)
  -- scrypt hash format: scrypt$N$r$p$salt_b64$key_b64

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

chat(id PK AUTOINCREMENT, channel, world_id, author_char_id, author_name, text, at)
INDEX chat(channel, at DESC)

audit_log(id PK AUTOINCREMENT, at, actor_char_id, event, detail_json)
  -- every gold/item mutation writes one row: economy forensics

meta(key PK, value)   -- schema_version, content_version, boss timers
```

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
           hidden?: {dc, reveals}, boss?: string, encounterRate }
Enemy  { id, name, archetype, level, hp, attack, defense, agility, xp, gold,
         elements: {weak[], resist[]}, abilities[], lootTable[], art, lore }
Boss   extends Enemy + { phases[{atHp, name, abilities[], telegraph}], enrage, guaranteedLoot[] }
Ability{ id, name, tree, category, rarity, description, power, coeff, element,
         cost{energy?,stamina?,charges?}, cooldown, scaling, status?, comboWith?,
         upgradeOf?, masteryScale, icon, learn: {trainer?, level?, quest?, item?} }
ItemTemplate { id, name, slot, kind, tier, basePower, baseDefense, affixes?, icon }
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

`scripts/backup.mjs` performs `VACUUM INTO data/backups/multiverse-<ts>.db`, keeping the
last 10. WAL mode + `synchronous=NORMAL` gives crash safety against process death; the
backup script covers disk corruption. Restore = stop server, copy file back, start.
