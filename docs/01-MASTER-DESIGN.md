# AGE OF THE MULTIVERSE — Master Design Document

Version 1.0 · Owner: lead architect · Status: living document

---

## 1. Pitch

A persistent, browser-based **text MMORPG with graphics**. The walls between realities
collapsed; every world now touches the Crossroads. Players begin as nobodies in a low-tier
realm and climb into godhood by mastering distinct power systems, hunting bosses with
other players, and building reputations that persist on the server.

**Design north star:** easy to enter, deep to master, impossible to fake. Every number that
matters is produced by the server.

## 2. Player fantasy ladder

| Tier | Fantasy | Example content |
|------|---------|-----------------|
| 1 | Survive a hostile frontier | bandits, beasts, militia work |
| 2 | Awaken a power system | chakra, ki, quirks, cursed energy |
| 3 | Become locally legendary | clan trials, city-wide villains |
| 4 | Fight reality-scale threats | cosmic entities, world bosses |
| 5 | Ascend | Throne of Eternity, prestige |

Each tier is a **world tier** (T1–T5) with recommended power ratings. A T1 character who
walks into a T5 world is warned, and then killed. That is intended.

## 3. Multiverse structure

```
Crossroads (hub, safe) ── portals ──┬─ T1 Verdant Frontier        (frontier fantasy)
                                    ├─ T1 Ashen Crown            (dark fantasy kingdom)
                                    ├─ T2 Chakra Vale            (ninja / chakra)
                                    ├─ T2 Aegis Metropolitan     (superhero city)
                                    ├─ T2 Ironhold Reach         (sci-fi frontier)
                                    ├─ T3 Ninefold Peaks         (cultivation)
                                    ├─ T3 Lantern Court          (spirit society)
                                    ├─ T3 Hollow Moon            (demon hunting)
                                    ├─ T4 Null Expanse           (cosmic horror)
                                    └─ T5 Throne of Eternity     (endgame)
```

Every world resource is a **data record**, not code. A world record declares: identity,
tier, lore, palette, locations (graph), enemies, bosses, resources, NPCs (trainers,
merchants, quest-givers), factions present, and hazards. Adding a world = adding a content
record. See `docs/03-DATABASE-AND-CONTENT-SCHEMA.md`.

### Dimensional travel
- `portal` links between worlds with an unlock condition (`level`, `power`, `item`,
  `quest`, `faction rank`).
- Locked portals render with their requirement, never hidden, so goals stay legible.
- In-world travel is a location graph with `travelCost` (stamina) and danger rolls.

## 4. Characters

Creation is server-resolved in one transaction:

1. **Identity** — name (unique, moderated by charset rules), pronouns-free text.
2. **Species** — 14 original species, each with attribute modifiers + 1 innate trait + a
   *power affinity* that discounts ability learning from one tree.
3. **Origin world** — where you wake up; sets starting location and a small origin perk.
4. **Background** — 8 options; grants +attributes, gold, one starting ability, one item.
5. **Attribute allocation** — 10 free points over a minimum of 5 per attribute.
6. **Alignment** — Order / Balance / Chaos; shifts faction reputation gains, never locks
   species or abilities.

**Rare rolls happen on the server**: `talent` (growth multiplier), `physique` (passive
bonus), `bloodline` (rare power unlock), `potential` (hidden XP curve modifier). The
client receives only what the character can perceive; hidden values are revealed through
in-world events (Oracle NPCs) — not in the creator.

## 5. Progression

- **Levels are uncapped**; the XP curve is `80 * level^1.7` and content is gated by
  *power rating*, not just level.
- Per level: +3 attribute points, +1 skill point, +max HP/energy/stamina.
- **Power rating** = level × 10 + Σattributes × 2 + gear score + mastery bonus. Used for
  world entry gates, PvP brackets, and leaderboards.
- **Mastery** — each ability has mastery 0–10 earned by use; mastery raises power,
  lowers cost, and unlocks the ability's upgrade branch.
- **Transformations / breakthroughs / ascension** are *content*: they require a quest,
  a resource, and a boss kill. No transformation is bought with money.
- **Prestige** — at level 50 a character may reincarnate: level resets, keeps 20% of
  attribute points, gains a permanent `ascension` rank and access to T5 content.

## 6. Power systems

Six trees, each with distinct resource economy and counterplay:

| Tree | Resource | Identity | Counter |
|------|----------|----------|---------|
| Martial | stamina | reliability, no cost | anti-physical armor, evasion |
| Ki / Chakra | energy | burst, transformations | energy drain, silence |
| Arcane | energy | elemental control, AoE | elemental resistance |
| Cursed / Soul | energy + HP | risk/reward, self-damage | holy damage, cleanse |
| Divine / Cosmic | energy | healing + holy, expensive | shadow damage, void pierce |
| Tech | charges (regenerating) | gadgets, debuffs | EMP / corrosion |

Ability record fields: `id, name, tree, category, rarity, description, requirements,
cost {energy|stamina|charges}, cooldown, power, scaling {attr: weight}, element, range,
targeting, statusEffects[], upgradePath, masteryScaling, icon, vfx`.

**Combos**: abilities can declare `comboWith` (e.g. *Chakra Thread* → *Thousand Thread
Bind*: +60% power and applies `bound`). Combos reward reading your own kit.

## 7. Combat

Turn-based, server-authoritative, one action per side per round, resolved in ~10ms and
streamed back as structured log lines + damage numbers.

- Actions: basic attack, heavy attack (stamina, lower accuracy), guard, evade, ability,
  consumable, flee, and boss-specific interactions.
- Every roll happens on the server: hit chance, crit, status resist, loot, XP.
- Battle state is **persisted after each round** so a reload or a dropped connection
  resumes the same fight. Fleeing has a cost (stamina) and a chance to fail.
- Enemy archetypes: `brute` (high HP, telegraphs), `duelist` (counters, evasion),
  `caster` (statuses, elemental), `swarm` (multi-hit), `sentinel` (defense, shields),
  `trickster` (debuffs, steals energy).
- Bosses: 2–4 phases, HP thresholds, **telegraphed** heavy attacks (one round of warning
  that can be guarded/evaded), enrage timer, phase-specific adds, guaranteed unique loot.
- **World bosses** are shared server state: HP is global, damage contributions are
  tracked per character, and rewards split by contribution tier. Everyone fights the same
  monster at the same time.

Damage model (documented in `02-TECHNICAL-DESIGN.md`): attack scaling → element
multiplier → defense mitigation `100/(100+def*1.6)` → crit → variance ±10%.

## 8. Exploration

Location-first, not free-roam: each location has a description, art, exits, NPCs,
resources, a danger rating, and a random-encounter table. Actions: `scout` (discover
hidden exits/treasures), `gather`, `hunt`, `talk`, `rest`.

- Hidden locations are revealed by `scout` rolls weighted by Perception.
- Hazard zones apply persistent debuffs unless the player has the right resistance.
- Dungeons are locations flagged `dungeon` with a mini-boss and a locked exit requiring
  the mini-boss kill.

## 9. Quests

Data-driven objectives (`kill`, `gather`, `visit`, `boss`, `talk`, `equip`) with
prerequisites, branching `choice` outcomes, reputation deltas, and repeatability windows.
Rewards: XP, gold, items, abilities, titles, reputation. No quest is generated by an LLM
at runtime; all narrative is authored content, so tone stays consistent.

## 10. Multiplayer

- Persistent accounts, one session token per device, server-side presence.
- WebSocket hub: presence per world/location, `global` / `local` / `party` chat,
  live world-boss HP, kill feed, market notifications, private messages.
- Systems shipping in MVP: presence, chat, PMs, player profiles, leaderboards, market,
  shared world bosses, nearby-player interaction. Parties shipped with milestone 19 (lifecycle,
  invitations, friends, one shared encounter, rolled loot and party experience); guilds shipped
  with milestone 20 (ranks and permissions, invitations, a shared vault, missions and upgrades).
  PvP arenas, faction wars and four-player raids shipped in roadmap milestones 21–23.

## 11. Items and economy

9 rarity tiers (Common → Unique) with affix counts 0/1/2/3/4/5/6. Items are generated
server-side from templates + rarity-weighted affixes; every item instance carries a UUID
so duplication is detectable by counting.

Economy sinks: repairs, enhancement (with failure and downgrade risk), crafting material
consumption, market tax (5%), trainer fees, portal tolls.

Anti-abuse: all mutations inside a write transaction (`BEGIN IMMEDIATE` on SQLite; row locks on
Postgres) with a compare-and-swap on gold and item ownership; no client-supplied prices, stats, or
rolls.

## 12. Factions and alignment

8 launch factions with ranks (0–5), reputation thresholds, exclusive trainers, exclusive
quests and a cosmetic tabard. Alignment shifts reputation *rates*, and rival factions
refuse service below a reputation floor.

## 13. Art direction

Anime-tinged, high-contrast, "cosmic archive" UI: deep ink backgrounds, cyan/violet
energy accents, gold for legendary, serif display headings over a legible sans body.
Art is **strategic, not decorative**: one illustration per world, one per boss, one per
ability icon family, generated SVG glyphs for items, CSS-driven combat FX (energy rings,
impact flashes, floating damage numbers). No sprite sheets, no downloads, mobile-first.

## 14. Monetization (post-launch, architecture only)

Cosmetics (outfits, mounts, VFX, profile frames, cosmetic slots) and a seasonal cosmetic
pass. No stat items, no loot boxes, no XP boosts sold. M31 ships the store: a validated
catalog, account-wide ownership and a per-character look, bought with gold. M32 adds the
seasonal pass: a free 28-day track of cosmetic rewards that counts the fights, quests, levels
and new worlds a player already logs, with one claim per tier and no stat effect. Real-money
purchase is still not implemented — no payment provider is configured — and the purchase
row keeps the price paid so a future ledger can reuse it.

## 15. Non-goals for MVP

Real-time twitch combat, player housing, voice chat, mobile app, auction bid wars,
cross-server sharding, LLM-generated content, pay-to-win. All are explicitly deferred.

## 16. Identity-critical decisions (tradeoffs recorded)

1. **Turn-based, not real-time.** Real-time combat in a browser needs prediction and
   reconciliation, which weakens the "server never trusts the client" guarantee and plays
   badly on mobile. Turn-based keeps the game honest, readable as text, and playable on a
   phone. Tradeoff: less spectacle; mitigated with FX, telegraphs, and boss phases.
2. **Original names, genre-faithful worlds.** Referencing licensed anime/comic properties
   directly is a legal dead end for a commercial title. Every world is an original
   archetype (a shinobi vale, a hero metropolis, a cultivation range) so the fantasy reads
   the same without the IP risk.
3. **SQLite locally, Postgres in production.** SQLite through `node:sqlite` gives real ACID
   transactions, zero infrastructure and instant local reproduction. Every query goes through the
   repository facade, so M25 added a bounded Postgres primary pool and optional read replicas
   without changing game rules. The synchronous contract is preserved by a worker-owned pool;
   tradeoff: one database-bound execution lane per Node process until M26–M27.
4. **Content as validated TypeScript data packs.** Compile-time checking beats a half-built
   CMS. Authoring tools (M21) will write the same records into the DB later.

## 17. Post-launch additions

Player housing (M33) is the first post-launch system from the M31–M35 plan: one house per
character, bought once for gold, three types that set decoration slots and chest size, ten
furniture pieces placed in numbered slots, and a chest that keeps whole item instances. A house
changes no stat, costs no rent and is not sold for real money. Visits are read-only and never show
the chest contents.

Cross-server bosses (M34) are the second post-launch system: one boss instance with doors in
several worlds, one health pool, damage attributed to the world that first struck it, a global
payout and a shared respawn. This is cross-world and cross-gateway-shard play, not cross-server
sharding: the game state remains one authoritative process.
