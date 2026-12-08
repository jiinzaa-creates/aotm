# QA Script — Milestone 1

Two layers: automated checks that must pass in CI, and a short manual pass for things only a human eye can judge. Every automated check below was run for this milestone; results are in `docs/MILESTONE-1-REPORT.md`.

## 1. Commands

```bash
npm ci                     # or npm install
npm run typecheck          # server + client + tests, no emit
npm test                   # 28 node:test assertions (formulas, content, live API)
node --no-warnings scripts/smoke.mjs   # 32-check end-to-end HTTP suite (needs the API on :8787)
npm run build              # production bundle -> dist/
```

Expected:

- `typecheck` exits 0.
- `npm test` prints `pass 28 / fail 0`.
- `npm test` boots its own server on port 8811 with a temporary database (`MULTIVERSE_DB`) and removes it afterwards, so it never touches `data/multiverse.db`.
- `scripts/smoke.mjs` prints `ALL CHECKS PASSED` against a running server.

## 2. What the automated suite proves

### formulas.test.ts

| Check | Why it matters |
| --- | --- |
| XP curve strictly increasing | progression cannot stall or invert |
| Item bonuses do not mutate base attributes | derived stats are pure |
| Mitigation decreases with defence, never zero | armour cannot make a character invulnerable |
| Element multipliers 1.5 / 0.55 / 1 | weakness and resistance rules match the design doc |
| Upgrade and sale values monotonic with a floor | no negative or free value loops |
| 4,000 rarity rolls: only real rarities, common band > 35% | loot tables are not accidentally inverted |
| Generated items: unique ids, affix count equals rarity, no duplicate affix stats | no dupe ids, no over-rolled gear |

### content.test.ts

| Check | Why it matters |
| --- | --- |
| `validateContent()` returns zero errors | boot-time content gate is green |
| 11 worlds, ≥35 locations, ≥14 species, ≥30 enemies, ≥30 arts, ≥45 items, ≥15 quests, 8 factions, ≥15 portals | content volume matches the brief |
| every world hub belongs to its world; every exit resolves | no unreachable or cross-linked locations |
| power gates never decrease with tier | world progression is ordered |
| ids unique across every content kind | no shadowing in registries |
| every location has enemies, resources, NPCs, a boss or a portal | no dead rooms |
| trainers teach real arts; merchants stock real items with positive, stable prices | no decorative NPCs |
| quests point at real givers, worlds, items and abilities | no dangling rewards |

### api.test.ts (real server, real HTTP, real WebSocket)

| Check | Why it matters |
| --- | --- |
| health reports `db: ok` | persistence layer boots |
| `/api/state` is 401 without a session | no anonymous state |
| session cookie is `HttpOnly` and re-readable | session handling is safe |
| character creation returns server-rolled fate, starting kit, starting art | creation is not client-authored |
| forged `inventory/sell` and `merchant/buy` are rejected | client cannot invent items or currency |
| forged `damage: 999999` in a combat action does not delete the enemy | combat is server-authoritative |
| combat reaches a terminal outcome | encounter loop terminates |
| merchant purchase debits exactly the listed price | economy is server-priced |
| two real socket clients see each other's presence | multiplayer works between two sessions |
| chat from one client is delivered to the other | live relay works, not just a local echo |
| state identical before/after a process restart | persistence survives restarts, not just requests |
| logout invalidates the session | session teardown works |

The same file restarts the server process mid-test (`SIGTERM`, spawn again on the same DB) and re-reads state with the *same* cookie — this is the reload/session persistence check the brief demands.

### scripts/smoke.mjs (running server on :8787)

32 checks covering: health, bootstrap shape, anonymous rejection, register, character creation, start location, starting kit/art/gold, allocation guard, travel, wild encounter, a full fight to resolution, XP/location persistence, encounter cleanup, gathering, scouting, quest accept, merchant stock and purchase (gold and bag both move), merchant-without-stock refusal, locked ability refusal, market list / self-buy refusal / cancel, leaderboards, profile, public codex, logout.

## 3. Manual pass (10 minutes, one browser)

Run `npm run dev`, open the client, then:

1. **Auth** — register, sign out, sign in again. The hero art fills the left panel; the world dot list shows 11 worlds.
2. **Character gate** — create a character: spend all 10 points (the enter button stays disabled until 0 remain), pick a species and origin, confirm the summary line updates.
3. **World** — location hero shows art, hazard chips, power rating and three vitals. Scout, gather, rest all produce a toast and change numbers.
4. **Combat** — engage an enemy: attack, heavy, guard, evade, an art and a potion each respond; floating damage numbers appear; telegraph shows when the enemy winds up; the fight ends with a victory/defeat modal listing XP, gold and loot. Try keys 1–4. While in combat the nav rail is disabled with a "Finish the fight first" tooltip.
5. **Inventory** — equip/unequip, use a potion, enhance an item (cost and chance shown), salvage, sell, and list an item on the market.
6. **Market** — buy another player's listing (create a second account to make one), cancel your own listing, browse a merchant's stock and buy from it.
7. **Quests** — accept at the giver, watch objective progress after kills, claim when complete.
8. **Map** — travel by exit, by portal (locked portals explain why), and by clicking a charted location; world cards show power gates.
9. **People / Rankings / Codex** — open a profile, send a whisper to a second signed-in browser, confirm both appear in each other's presence list; search the codex.
10. **Party & friends** — with two accounts in the same world: form a party, confirm the second account sees it under Open parties and can join; ready up and watch the chip flip; as leader promote and kick; as leader disband. Ask a friend by name from one account, accept on the other, and confirm both lists update. Remove the friend and confirm both lists empty, then ask again — a removed friend can be re-added. With both Party panels already open, every change — a newly formed party appearing in the other account's Open parties list, join, promote, ready, kick, request, accept — should appear without pressing Refresh. Declining removes the request without a friendship. Then stand on the World panel on both accounts and have the other player promote, kick and disband: a toast should announce each change you did not make, and your own action should not be announced back at you beyond its normal answer. Confirm no party or friend action appears that the server would refuse with 501 or that is unimplemented. Then, with the same two accounts still grouped: invite a third character by name from the Party window (or invent a name) and confirm the answer is identical either way and the invitation appears in the third account's Party window with Accept/Decline — decline it and confirm it disappears. Invite again, accept from the waiting account, and confirm the roster grows. Walk both members to the same wild location, attack the same enemy from each account, and confirm one enemy health bar: a hit from one account lowers what the other sees, and the Combat window lists both fighters with their damage. Fight it down on both accounts: both should gain experience and gold, the fight should clear for both, and any drop should land in the Loot to roll tray rather than an inventory. Vote Need on one account and Pass on the other and confirm the winner is decided by the server and the item is in the winner's inventory. Set the party loot rule to leader and round robin and confirm the next kills award accordingly. Both Combat windows should also read the same log, with the other member's exchange filed under their name. Finally, leave the party mid-fight from the **Leave party** control in the Combat window (the rest of the rail is sealed during a fight) and confirm the other account keeps fighting with the fighter count down by one; then, as leader, use the same control to disband and confirm the fight closes on the remaining account.
11. **Guild** — with a character holding 500 gold, open the Guild window and found a guild (a name and a 2–5 letter tag); confirm the gold is deducted, you are the leader and the roster is one. Try a duplicate name and tag from another account (both refused) and confirm a character in a guild cannot found another. Invite a second account by name; as the invitee open the Guild window, accept, and confirm you joined as a **recruit**. Confirm a recruit sees no Invite form, no rank control and a Withdraw-free vault (Deposit is offered). Have the leader promote the recruit to member, then to officer, and confirm the officer can invite and edit the motto but cannot make another officer or buy an upgrade. Bank an item from the bag and confirm it appears in the vault and leaves the bag; withdraw it on a member and confirm it returns. Bank 500 gold and watch the War Chest mission complete, the guild gain experience and the next mission appear; bank the same again and confirm the mission does not pay twice. Kill one enemy as a member and confirm the kill mission moves. Buy the Deep Vault upgrade with the treasury and confirm the slot count rises; try it with an empty treasury and confirm the refusal. Finally, hand leadership to another member: confirm the old leader cannot disband and the new leader can; disband and confirm the window, roster and vault clear for everyone. On the World panel of a second account, confirm an invitation and a disband arrive as toasts without a refresh.
12. **Arena** — on the first account open Arena, set a defense team (Balanced) and confirm the snapshot power and version appear; open the second account, challenge a defense and fight several rounds with Attack / Heavy / Guard / an art / a potion; confirm the log, health bars and round counter move and the bout ends with a rating change and history entry. On the first account, join the live queue with both accounts and confirm the match appears on both without refreshing; submit an action on one account and confirm it says it is waiting, then submit on the other and confirm the same round resolves for both. Let a turn timer expire once and confirm the missing fighter auto-guards; forfeit and confirm the opponent sees the win in their history. Check the season ladder, the defense cap counter and that an unrated repeat pair shows no rating change.
13. **Faction war** — join two characters to rival factions (Wardens and Ashen Covenant) and open Factions on each. Confirm eight fronts show, the window countdown is the same on both, and an unsworn character sees no quartermaster. Supply 100 gold to Verdant Frontier from each side and confirm the gold drops, the character and faction standings move, and the buttons disable while busy. Supply until one side leads, then close the window (or wait for the six-hour boundary) and reload: the leading faction should hold the world, the card should say so, and a recent settlement should appear. Move a member of the holder to a different location in that world and confirm the quartermaster is still reachable because their faction controls the ground, the −10% discount appears, and a rank-gated item stays locked until the required reputation. Buy an unlocked item and confirm the gold and bag both change. Check that a non-holder at the vendor's own hub must travel, that a rival cannot buy from another faction's quartermaster, and that the supply route refuses a closed window, a neutral world and more than 500 contribution in one window. Then, with two characters in one party in a faction world while its window is open, kill a shared enemy: both members' Factions panels should show the same points added, and the shared combat log should name the contribution. Finally, gather contributors at a living world boss in an open faction world and kill it: every contributor with a damage share should gain war points in the boss's world, not wherever they happen to be standing.
14. **Settings** — toggle reduce motion and compact; confirm the layout responds; sign out.

## 4. Running behind a proxy or tunnel

The CSRF guard compares the browser's `Origin` with the `Host`/`X-Forwarded-Host` the request arrived on. A tunnel that terminates TLS and forwards internally can rewrite `Host` to a private address, which would reject every POST. In that case start the API with the public hostname allowlisted:

```bash
ALLOWED_ORIGINS=my-preview.example.com node --no-warnings server/index.ts
```

Vite needs the same hostname in its own allowlist (hostnames change per machine, so they are passed in, never committed):

```bash
VITE_ALLOWED_HOSTS="my-preview.example.com" npx vite --config web/vite.config.ts
```

Both are comma- or space-separated. Keep them to the exact hostnames in use; `ALLOWED_ORIGINS` is not a wildcard and `allowedHosts: true` is never used.

## 5. Known gaps to state honestly

- Raids and territory wars are **not** in this build. PvP arenas, guilds and parties are implemented and covered by the suites above. Unbuilt features are named as beta work instead of shipping dead buttons.
- Email, password reset and account recovery are not implemented; accounts are username + password only.
- The client is a single-page app with a hand-rolled router (tabs), not URL-addressable routes; refresh returns to the last section only.
- Art is generated concept art, not final production assets.
- Balance is tuned by formula and spot checks, not by telemetry from real players.
