# Milestone 33 — Player housing (report)

Status: ✅ shipped. One house per character, three types, ten pieces of furniture, numbered
slots, a storage chest and read-only visits. Gold only, no stat, no rent.

## 1. What shipped

| Part | Detail |
|---|---|
| Content | `server/content/housing.ts`: three house types — Lodging Room (1,200 gold, 3 slots, 10 chest stacks), Townhouse (4,500, 5, 20), Estate (12,000, 6, 30) — and ten furniture pieces in six categories (light, seat, table, garden, wall, trophy) at 150–2,400 gold. `server/content/index.ts` rejects a duplicate id, a non-positive price, a slot count outside 1–6, a chest outside 1–30, an unknown category or a non-hex colour |
| Schema | `migrations/0018_housing.sql` and `migrations/postgres/0018_housing.sql`: `houses` (one row per character, type and price paid), `house_furniture_owned` (count per piece), `house_furniture_placed` (one piece per numbered slot) and `house_storage` (whole inventory instances by their own id). Every table cascades with the character |
| Service | `server/game/housing.ts`: `houseFor`, `buyHouse`, `buyFurniture`, `placeFurniture`, `removeFurniture`, `storeItem`, `takeItem`, `visitHouse`. The price always comes from the catalog; gold leaves in the same transaction that records the purchase; each action writes an audit row (`house.buy`, `house.furniture.buy`, `house.place`, `house.remove`, `house.store`, `house.take`) |
| Rules | One house per character; a second purchase is refused with no gold moved. Placement needs an owned, unplaced piece and a free slot inside the type's count. The chest refuses an equipped item, a listed item, a full chest and another character's item, and returns the same instance it took |
| API | `GET /api/house`; `POST /api/house/buy`, `/furniture/buy`, `/furniture/place`, `/furniture/remove`, `/storage/deposit`, `/storage/withdraw`; `GET /api/house/visit/:name`. Bodies are validated (`houseType` 1–32 chars, `furnitureId` 1–48, `slot` 1–6, `inventoryId` 1–64); actions are rate limited per character at 20–60 per minute |
| Client | A **Housing** panel: three buy cards with price, slots and chest size; the room as numbered slot rows with the placed piece and Remove; the owned furniture with "Place in N"; the furniture shop; the chest with Take and a deposit list from the bag; a visit box that shows another player's room and chest size |
| Docs | This report, `MILESTONE-18-PLAN.md`, the roadmap row, traceability (`R179`–`R183`), the schema doc 0018 section, the infrastructure §5.7, the QA script step 28, the README section and suite list, and the design doc's post-launch note |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **238 pass, 0 fail** (77.9 s) |
| `npm run build` | exit 0 (427.78 kB JS / 120.80 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

New suite — **11 pass** (`tests/housing.test.ts`): the catalog is valid; every action is refused
without a house; a house costs its price and is bought once; furniture is bought, placed in a free
slot, removed and replaced; two copies stand in two slots and a third is refused; the chest
returns the same instance; an equipped or listed item cannot be stowed; the chest stops at the
type's limit; another character cannot reach the chest or the bag; a visitor sees the room and the
chest size but not the contents; a house and its furniture change no derived stat.

The API suite gained one subtest (**17 pass** in `tests/api.test.ts`): a new character has no house,
three types are offered, and a visit to an unknown name answers `404`. The schema suites expect
`0018` and `schema_version` 18; the Postgres rollback now removes the housing tables while the
season tables, their cap columns, the cosmetics and the telemetry survive.

Live drill on a test-mode server (port 8787, temporary SQLite file, character given 20,000 gold):

| Step | Observed |
|---|---|
| `GET /api/house` | `200`, `owned: false`, gold 20,000, three types with prices and sizes |
| `POST /api/house/buy` (`lodging`) | `200`, "Lodging Room bought for 1200 gold.", gold 18,800 |
| `POST /api/house/furniture/buy` (`tallow-lamp`) | `200`, "Bought Tallow Lamp for 150 gold.", gold 18,650 |
| `POST /api/house/furniture/place` (slot 1) | `200`, "Tallow Lamp placed in slot 1." |
| Place the same piece in slot 1 again | `400 slot_taken` |
| Deposit the Scrap Sword | `200`, "Stored in your chest." |
| Withdraw it | `200`, "Taken from your chest." (same instance id) |
| Withdraw it again | `404 no_storage_item` |
| `GET /api/house/visit/Wren` | `200`, Lodging Room, 3 slots, the lamp in slot 1, chest 0 of 10 |
| `GET /api/house/visit/Nobody` | `404 no_character` |
| Buy a second house | `400 already_owned` |

Browser check on the preview host: the **Housing** panel renders the room (`1 of 3 slots used ·
chest 0 of 10`), the lamp with Remove, the empty slots, the owned furniture, the shop with prices,
the chest and deposit list, and the visit box. Visiting "Wren" showed the room and the chest size.
Screenshots: `docs/assets/m33-housing-panel.png`, `docs/assets/m33-housing-chest.png` and
`docs/assets/m33-housing-visit.png`.

## 3. Deviations and limits (stated, not hidden)

1. **One room, one house.** A character cannot own a second house, rename it, or open a
   second floor. The type decides the number of slots; slots are generic, not typed.
2. **No furniture refunds or trading.** Bought furniture counts forever and cannot be sold; a
   removed piece returns to the store, it does not leave the account.
3. **The chest is a row list, not stacks of the same template.** Two identical swords take two
   rows, and the limit counts rows. This keeps each instance intact and is honest about the size.
4. **No gold sink after purchase.** There is no rent or upkeep. Housing is a one-time purchase by
   design.
5. **The panel was viewed at desktop width only.** A phone layout and a house with all six slots
   filled were not checked.

## 4. Files

New: `server/content/housing.ts`, `server/game/housing.ts`, `web/src/panels/Housing.tsx`,
`migrations/0018_housing.sql`, `migrations/postgres/0018_housing.sql`, `tests/housing.test.ts`,
`docs/MILESTONE-18-PLAN.md`, `docs/MILESTONE-18-REPORT.md`, three screenshots under `docs/assets`.

Changed: `server/content/index.ts` (housing validation), `server/routes.ts` (eight routes, five
schemas, rate limits), `web/src/game-types.ts` (`TabId`), `web/src/screens/GameShell.tsx` (nav and
panel), `tests/api.test.ts`, `tests/schema.test.ts`, `tests/postgres.test.ts`, `package.json`,
`README.md`, `docs/01`, `docs/03`, `docs/04`, `docs/05`, `docs/06`, `docs/07`.

## 5. Next

M34 is cross-server bosses; M35 is the six-week world cadence. Outstanding from the launch
milestones: the M28 external pentest and the first real deploy (a container and a CI runner are
defined but unverified here).
