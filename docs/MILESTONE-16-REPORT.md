# Milestone 31 — Cosmetics store (report)

Status: ✅ shipped. Account-wide ownership, a per-character look in four slots, gold prices
from a validated catalog, and no stat effect anywhere.

## 1. What shipped

| Part | Detail |
|---|---|
| Schema | `migrations/0015_cosmetics.sql` and `migrations/postgres/0015_cosmetics.sql`: `cosmetic_owned(user_id, cosmetic_id, acquired_at, price_paid)` keyed by account and item, and `cosmetic_equipped(character_id, slot, cosmetic_id, equipped_at)` keyed by character and slot. `slot` is checked to the four names; ownership cascades with the account, the look with the character |
| Catalog | `server/content/cosmetics.ts`: four slots (outfit, mount, aura, frame) and twelve items, each with a name, rarity, gold price, description and two-colour palette. `server/content/index.ts` refuses to boot on a duplicate id, an unknown slot, a non-positive or non-integer price, a non-hex colour or a slot with no items |
| Service | `server/game/cosmetics.ts`: `cosmeticsFor`, `buyCosmetic`, `equipCosmetic`, `unequipCosmetic`, `equippedCosmetics`. The price always comes from the catalog; gold is spent and the ownership row written in one transaction; `price_paid` is a snapshot; every action writes an audit row (`cosmetic.buy`, `cosmetic.equip`, `cosmetic.unequip`) |
| API | `GET /api/cosmetics`, `POST /api/cosmetics/buy`, `POST /api/cosmetics/equip`, `POST /api/cosmetics/unequip`. Buy is rate limited at 20/min and equip at 40/min per character; bodies are validated (`cosmeticId` 1–48 chars, `slot` from the four names) |
| State | `GameState.cosmetics.equipped` carries the worn items, so the character card renders the look without a second request |
| Client | A **Cosmetics** panel (nav entry, gold balance, four slot rows, catalog grouped by slot with rarity, price, Buy/Equip/Remove). The Character panel gains a **Look** strip with a Wardrobe button |
| Docs | This report, `MILESTONE-16-PLAN.md`, the roadmap row, QA traceability (`R171`–`R174`, `R43` moved to 🟡), the QA script step 26, the infrastructure §5.5, the schema doc 0015 section, the README endpoints and suite list, and the design doc's monetization note |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **214 pass, 0 fail** (75.6 s) |
| `npm run build` | exit 0 (418.07 kB JS / 118.93 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

New suite — **10 pass** (`tests/cosmetics.test.ts`): the catalog is valid and every slot has
items; a purchase deducts the catalog price and records ownership and audit; a second purchase
is refused with gold unchanged; an unaffordable purchase is refused and records nothing; an
unknown id is refused on buy and equip; equipping an unowned item is refused; a second outfit
replaces the first; unequip clears the slot and an empty slot is refused; a second character on
the same account owns the item but wears nothing; a full set leaves power, attack, defence and
max HP unchanged.

Schema suites updated for `0015`: the SQLite ledger and `schema_version` (`15`), the full
rollback list, and the Postgres baseline, rollback (now `0015`, with telemetry surviving) and
reapply (`0010`–`0015`).

Live drill on a test-mode server (port 8899, temporary SQLite file, character given 5,000 gold):

| Step | Observed |
|---|---|
| `GET /api/cosmetics` | `200`, 4 slots, 12 items, `gold: 5000` |
| `POST /api/cosmetics/buy` (`ashen-duelist`) | `200`, `gold: 4600`, "Bought Ashen Duelist Coat for 400 gold." |
| Buy the same item again | `400 already_owned` |
| `POST /api/cosmetics/equip` | `200`, "Ashen Duelist Coat equipped." |
| `GET /api/state` | `cosmetics.equipped` lists the outfit with its palette |
| `POST /api/cosmetics/unequip` (`outfit`) | `200`, "Cosmetic removed." |
| Unequip the empty slot again | `400 empty_slot` |
| Equip an unowned item | `400 not_owned` |

## 3. Deviations and limits (stated, not hidden)

1. **Gold, not real money.** No payment provider is configured, so the store sells appearance
   for in-game gold. `price_paid` is stored so a future purchase ledger can reuse the row.
2. **The panel was not viewed in a browser.** The endpoints and the state payload were
   exercised live; the Cosmetics panel and the Look strip were typechecked and built, not
   looked at. Layout and spacing are unverified.
3. **The catalog is a code change.** There is no admin screen to add or retire a cosmetic; the
   content studio's overlay covers numeric tuning, not entity creation. That matches items and
   abilities.
4. **No trading or gifting.** Cosmetics cannot move between accounts, and they do not drop.
5. **No cosmetics on other players.** The look is stored and returned for your own character;
   the `nearby` presence list does not carry other players' cosmetics yet.

## 4. Files

New: `migrations/0015_cosmetics.sql`, `migrations/postgres/0015_cosmetics.sql`,
`server/content/cosmetics.ts`, `server/game/cosmetics.ts`, `web/src/panels/Cosmetics.tsx`,
`tests/cosmetics.test.ts`, `docs/MILESTONE-16-PLAN.md`, `docs/MILESTONE-16-REPORT.md`.

Changed: `server/content/index.ts` (catalog validation), `server/game/state.ts`
(`cosmetics.equipped`), `server/routes.ts` (four routes, two schemas, rate limits), `web/src/types.ts`, `web/src/game-types.ts`, `web/src/screens/GameShell.tsx`,
`web/src/panels/Character.tsx`, `tests/schema.test.ts`, `tests/postgres.test.ts`,
`package.json` (test list), `README.md`, `docs/01`, `docs/03`, `docs/04`, `docs/05`, `docs/06`,
`docs/07`.

Also fixed in this pass: `docker-compose.yml` gives the gateway its own health check on
`8788/health`; without it the gateway inherited the image's game-port probe and would report
unhealthy.

## 5. Next

Planned after M31: the seasonal cosmetic pass (M32), player housing (M33), cross-server bosses
(M34) and the six-week world cadence (M35). The M28 external pentest and the first real deploy
(the container, the CI runner) remain outstanding from the launch milestones.
