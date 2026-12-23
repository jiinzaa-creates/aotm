/**
 * Patch notes: what changed, written for players.
 *
 * This is the one place the game tells a returning player what is new. Entries
 * are content, not rows: they ship in the same commit as the change they
 * describe, they are reviewed in the diff, and they cannot drift from what
 * actually deployed.
 *
 * Standing rule: every future batch that changes anything a player can see adds
 * its entry here, in the same commit. A batch with no entry is a review
 * failure, not a style choice.
 *
 * The rules an entry keeps:
 *   * `id` is a stable slug, never reused and never renumbered.
 *   * `date` is the UTC day the change went live, YYYY-MM-DD.
 *   * entries are ordered newest first; equal days keep the order written.
 *   * copy is player language: what changed, where to find it, anything to do.
 *     No internal batch numbers, commit hashes, migration numbers or formulas,
 *     and no promises about work that has not shipped.
 *   * editing an old entry is allowed only to fix a typo, never to change what
 *     it says. A system that changes materially gets a new entry.
 */

export const NOTE_TITLE_LIMIT = 60;
export const NOTE_BODY_LIMIT = 600;
export const NOTE_ID_LIMIT = 64;
export const NOTE_TAGS_LIMIT = 5;

export interface NoteEntry {
  id: string;
  /** UTC day, YYYY-MM-DD. */
  date: string;
  title: string;
  body: string;
  tags?: string[];
}

/**
 * Newest first. The two newest ids are read by the migration that seeds the
 * seen marker for existing accounts, so a new entry is always prepended.
 */
export const NOTES: readonly NoteEntry[] = [
  {
    id: '2026-12-23-fishing-fourth-profession',
    date: '2026-12-23',
    title: 'Fishing joins as a fourth profession',
    body: 'Fishing is a fourth profession. Cast at Dustport Docks, Mirror Harbour Shallows or Drowned Cathedral Tidepool; each cast costs 6 stamina and requires standing at that spot. Each spot prints its exact catch odds, and one server roll picks it. A catch enters your bag and pays 1 fishing point (2 for tier 3+ catches); an empty cast still costs 6 stamina and pays nothing. No bait, rods or paid boosts exist. Catches feed new alchemy and smithing recipes and sell like other materials. Existing characters keep points and start fishing at 0; rank and title are under Character; recipes are in the Codex.',
    tags: ['play', 'professions', 'world'],
  },
  {
    id: '2026-12-23-heavy-attacks-respect-agility',
    date: '2026-12-23',
    title: 'Heavy attacks now respect enemy agility',
    body: 'A heavy attack now uses the same enemy agility as a plain strike, so the button\'s "less accurate" note stays true against fast enemies. A heavy attack stays 9 percentage points harder to land than a plain strike against the same target. No other attack, ability or arena rule changed.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-23-travel-companions-ease-the-road',
    date: '2026-12-23',
    title: 'Travel companions ease the road',
    body: 'Travel companions ease travel stamina only — never combat, experience, gold, loot, encounters or tolls. Earn free: Mossback 25% (finish The Rootmother Rite); Soot Pacer 30% (defeat The Ashen King); Mist Elk 35% (finish What the Shrine Keeps); Rail Hound 40% (defeat The Skyline Harbinger); Lantern Heron 50% (finish Paper Cull). Base danger cost; Wayfarer halves it, rounded down, minimum 1; then the active companion cuts that price by its printed percentage, rounded down, minimum 1. Per character, never uses the cosmetic mount slot; free to unlock or switch on your sheet while travel is allowed.',
    tags: ['play', 'travel', 'world'],
  },
  {
    id: '2026-12-22-transformation-forms-earned-exclusive-visible',
    date: '2026-12-22',
    title: 'Transformation forms: earned, exclusive, visible',
    body: 'Surge Art: Redline, Blood Sacrifice and Ascendant Form are now true forms. Each unlock needs its quest, a boss kill and a resource consumed once at the trainer; no gold, gem or skill-point shortcut. Existing owners keep their forms. Only one form can be active; starting another ends the old one with a clear log line, while haste, fortify, flow, clones and focus still stack. Your sheet and combat show the active form with rounds left and exact effects; arena opponents see it in statuses. Forms drain no health or energy per round. Appearance never affects form stats, unlocks or rewards.',
    tags: ['play', 'combat', 'abilities'],
  },
  {
    id: '2026-12-22-wards-hold-their-stated-strength',
    date: '2026-12-22',
    title: 'Wards hold their stated strength',
    body: 'Arena Ward arts now absorb damage up to the ward\'s full strength before health drops, and a depleted ward falls away. The Cinder Knight\'s Ash Bulwark now wards the knight instead of you. Reapplying an active ward renews its strength without stacking or claiming to deepen.',
    tags: ['play', 'combat', 'arena'],
  },
  {
    id: '2026-12-22-quests-that-craft-talk-deliver',
    date: '2026-12-22',
    title: 'Quests can now ask you to craft, talk and deliver',
    body: 'Quest objectives now include crafting, finishing a conversation, and handing items to an NPC. A new three-quest chain from Cantor Elyn in the Hall of Instructors teaches all three. The quest panel names who and where to find for talk and hand-in steps, says plainly when a recipe or world is not ready, and asks before taking the exact items a hand-in requires.',
    tags: ['play', 'quests', 'items', 'world'],
  },
  {
    id: '2026-12-22-healing-labels-match-the-mend',
    date: '2026-12-22',
    title: 'Healing labels now match the mend',
    body: 'Hollow Regeneration now states that it restores 25% of your maximum health. In the arena, a healing art tooltip no longer shows a raw decimal and now says that each point of spell power increases the healing by 1%. The mastery rules now say they apply in combat, which is where mastery raises damage and healing.',
    tags: ['play', 'abilities', 'arena'],
  },
  {
    id: '2026-12-22-party-loot-lands',
    date: '2026-12-22',
    title: 'Party loot lands',
    body: 'A party or raid kill that drops loot now creates its loot rolls instead of failing after the shared fight row closes. Drops still follow the party loot rule you set.',
    tags: ['play', 'items'],
  },
  {
    id: '2026-12-22-dungeon-runs',
    date: '2026-12-22',
    title: 'Dungeons are runs now',
    body: 'Each dungeon location now offers a dungeon run of three to five rooms drawn from the enemies already there, ending in a named mini-boss. Start it from the dungeon panel. Normal exits are locked while a run is active: clear the mini-boss, abandon the run at any time, or fall to end it. Clearing pays the listed gold and experience bonus once per run, with no entry fee and no cooldown. Party members at the dungeon share the run; ordinary exploration and fights remain for players not in a run.',
    tags: ['play', 'combat', 'world'],
  },
  {
    id: '2026-12-22-the-world-moves-on-its-own',
    date: '2026-12-22',
    title: 'The world moves on its own',
    body: 'A daily world event now runs on the server clock: one world gets a bonus each UTC day, and some weekends add a global bonus for every world. Everyone on the same day sees the same event, with its real start and end shown above the game. Missing an event costs no progress, streak or access; the rotation returns it. An operator event still works as before and stacks with a daily event on the same channel, up to ×3 in total. An admin can end any event early.',
    tags: ['world', 'events'],
  },
  {
    id: '2026-12-22-repair-and-durability',
    date: '2026-12-22',
    title: 'Gear shows its wear',
    body: 'Equipped gear now has durability. It wears a little when you take damage in a fight and more when you fall, and never wears from travel or a new look. At zero it is broken: it stays equipped and is never lost, but its stats stop counting. Repair one equipped item or all of them with gold from the Item details panel. Repairs are gold only, charged once, and listed or traded items are left alone.',
    tags: ['play', 'items'],
  },
  {
    id: '2026-12-21-strong-against-what',
    date: '2026-12-21',
    title: 'Strong against what',
    body: 'A damage-over-time effect of an element an enemy resists or is weak to now respects that resistance or weakness, matching direct hits.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-21-marked-means-marked',
    date: '2026-12-21',
    title: 'Marked means marked',
    body: 'A mark that stacks now increases the damage a marked target takes by the stated amount per stack. A single mark keeps its stated effect.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-21-mending-honestly',
    date: '2026-12-21',
    title: 'Mending, honestly',
    body: 'Regeneration now scales when it stacks, and it no longer revives a fighter who has already fallen. Healing and regen ticks stop at full health with no hidden conversion.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-21-stronger-weaker-honestly',
    date: '2026-12-21',
    title: 'Stronger, weaker, honestly',
    body: 'Overclock now improves evasion as it says. Slowed, Bound and Staggered now reduce evasion or defence as their descriptions say. A modifier that was applied but did nothing no longer looks active.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-21-ward-means-ward',
    date: '2026-12-21',
    title: 'A ward wards',
    body: 'A ward, barrier or shell now absorbs damage up to its stated strength before it breaks, for you and your enemies alike. A hit that breaks through deals only the remainder, and a depleted ward falls away instead of staying up.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-21-amount-means-amount',
    date: '2026-12-21',
    title: 'The amount you type is the amount that moves',
    body: 'A bank deposit, a market price and a mail attachment now use the exact number in the field instead of quietly rounding or clamping it. Out-of-range amounts are refused rather than charged at a different value.',
    tags: ['play', 'inventory', 'guild', 'mail'],
  },
  {
    id: '2026-12-21-recovery-means-recovery',
    date: '2026-12-21',
    title: 'Recovery and travel wait for the fight',
    body: 'A healing art used in an arena bout now restores the share of health its description promises, scaled by your spell power, instead of rounding down to nothing. Resting, travel, boss challenges and new fights also wait until the fight is over, so none can be slipped in mid-bout.',
    tags: ['play', 'arena', 'world'],
  },
  {
    id: '2026-12-21-gone-means-gone',
    date: '2026-12-21',
    title: 'A destroyed item now leaves your bag for certain',
    body: 'Salvaging re-checks the item at the moment it is destroyed, so an equipped, kept, listed or moved piece is refused instead of being taken apart. The item you chose is the one that leaves, once.',
    tags: ['play', 'inventory'],
  },
  {
    id: '2026-12-21-deposit-means-stored',
    date: '2026-12-21',
    title: 'A full bag now stops a chest withdrawal',
    body: 'Taking an item from your house chest into a full bag is refused, so nothing is lost or duplicated. Clear a slot first, then take it.',
    tags: ['play', 'housing'],
  },
  {
    id: '2026-12-21-trade-means-traded',
    date: '2026-12-21',
    title: 'A trade now shows the agreed quantity',
    body: 'While a trade is open, both sides see the quantity that was offered, even if the item changes before the swap fails. The swap still moves only what was confirmed.',
    tags: ['play', 'social'],
  },
  {
    id: '2026-12-21-buy-means-bought',
    date: '2026-12-21',
    title: 'A merchant purchase now counts its quantity safely',
    body: 'Choosing a quantity to buy from a merchant now charges and delivers for exactly that many units, even if the request is mistyped or empty. The price shown is the price charged.',
    tags: ['play', 'inventory'],
  },
  {
    id: '2026-12-21-sell-means-sold',
    date: '2026-12-21',
    title: 'A sale now respects an open trade',
    body: 'Selling or listing an item that is currently on a trade table is refused instead of removing it from under the other side. The trade still resolves or cancels as agreed, and every other sale works as before.',
    tags: ['play', 'inventory'],
  },
  {
    id: '2026-12-21-dismantle-means-taken-apart',
    date: '2026-12-21',
    title: 'Salvage now pays for the whole stack',
    body: 'Salvaging a stack now returns Aether Dust and gold for every unit in it, instead of one unit\'s worth while the whole stack disappears. Single items are unchanged.',
    tags: ['play', 'gear'],
  },
  {
    id: '2026-12-21-upgrade-means-improved',
    date: '2026-12-21',
    title: 'Enhancement now waits for its materials',
    body: 'An enhancement button is disabled when you lack the gold or unkept Aether Dust it needs, instead of letting you click into a refused charge. The stated cost, chance and downgrade risk stay the same.',
    tags: ['play', 'gear'],
  },
  {
    id: '2026-12-21-craft-means-created',
    date: '2026-12-21',
    title: 'The bench now respects kept materials',
    body: 'A recipe that looks craftable because enough material is owned, but some of it is marked kept, now shows as not ready and refuses before spending anything. The usable count is shown on each material chip.',
    tags: ['play', 'crafting'],
  },
  {
    id: '2026-12-21-used-means-consumed',
    date: '2026-12-21',
    title: 'A draught now says when it cannot be used',
    body: 'A healing or curing item that would do nothing now stays disabled in the bag, in a fight and in the arena, instead of letting you spend it for no effect. Level-gated draughts are also refused honestly wherever they are used.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-21-equipped-means-worn',
    date: '2026-12-21',
    title: 'Equipped gear shows its own look',
    body: 'A slot you just equipped or unequipped now shows that item\'s look in the bag and on the sheet, instead of keeping the previous piece\'s thumbnail. The stats, the loadout and the item itself are unchanged.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-claim-button-says-where-it-goes',
    date: '2026-12-21',
    title: 'Claim buttons say where they lead',
    body: 'A pinned quest that is ready to claim now says "Open quests to claim" instead of "Claim it," because tapping it opens the quests tab rather than granting the reward on the spot.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-progress-bar-states-its-floor',
    date: '2026-12-21',
    title: 'Progress bars state their floor',
    body: 'A progress bar now reports its minimum as well as its value and maximum, so assistive technology reads the full range.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-focus-stays-visible-in-key-help',
    date: '2026-12-21',
    title: 'Focus stays visible in the key help',
    body: 'The keyboard-shortcut panel no longer hides its focus ring, so a keyboard user can always see where focus landed.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-overflow-carries-its-own-signal',
    date: '2026-12-21',
    title: 'Overflow carries its own signal',
    body: 'The tab row now shows its scrollbar when it overflows, so a hidden tab is discoverable instead of silent.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-slot-names-use-one-case',
    date: '2026-12-21',
    title: 'Slot names use one case everywhere',
    body: 'Equipment slot names now keep the same capitalisation on a profile as they do in the bag, so a slot no longer changes voice depending on where you read it.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-advance-stays-on-the-same-side',
    date: '2026-12-21',
    title: 'The main button stays on the same side',
    body: 'The delete confirmation now puts the destructive button on the same side as every other confirmation in the game, so the eye learns one place to look for the action that changes things.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-same-dot-means-same-thing',
    date: '2026-12-21',
    title: 'The side dot says which kind of news',
    body: 'The activity dot on the World tab is now gold, while the unread dot on the Chat tab stays red, so the same small mark no longer means two different things. Each colour names one kind of news.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-on-top-means-something',
    date: '2026-12-21',
    title: 'Connection status steps aside for dialogs',
    body: 'The connection status banner now sits below confirmation dialogs, so a dialog\'s buttons stay reachable while the connection is being restored. Status still shows whenever no dialog is open.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-gradient-points-the-same-way',
    date: '2026-12-21',
    title: 'Swatch gradients point the same way',
    body: 'Companion swatches now use the same diagonal gradient direction as item, furniture, pass and rift swatches, so a companion no longer reads as a different kind of piece. All other gradients keep their existing direction.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-blur-means-one-thing',
    date: '2026-12-21',
    title: 'Frosted glass and scrims agree',
    body: 'Pop-up dialogs and legal pages now use the same frosted blur, so a legal page no longer looks like a different kind of veil. The combat controls bar uses the same frosted blur as other glass bars instead of the dialog scrim blur. Players who prefer reduced transparency get solid backgrounds with no blur on these surfaces.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-21-dialogs-sit-above-toasts',
    date: '2026-12-21',
    title: 'Dialogs sit above toasts',
    body: 'Pop-up dialogs and legal pages now share one top layer above notifications, so a toast can no longer cover a dialog or legal page button on small screens. The legal page sheet now uses the same shadow depth as other dialogs. In character creation, the alignment, origin, species and background buttons now tell screen readers which choice is selected.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-21-danger-edges-use-one-red',
    date: '2026-12-21',
    title: 'Danger edges now use one red',
    body: 'The account danger zone border and the appearance preview error now use the shared danger red instead of one-off shades. Focus outlines, selection rings and rarity borders stay separate: keyboard focus is drawn outside the control, selection uses its own ring or fill, and rarity keeps its rarity colour.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-21-market-level-tags-say-buy-or-use',
    date: '2026-12-21',
    title: 'Market level tags now say buy or use',
    body: 'Player market listings now say "use at level" instead of "needs level", because you can still buy them and only use them once you reach that level. The listing details say the same. Merchant stock still says "needs level", where the level really does block the purchase. Level-lock tags now use the shared danger colour, and faction discount tags use the shared good and gold colours.',
    tags: ['play', 'ui', 'market'],
  },
  {
    id: '2026-12-21-empty-loadout-slots-say-what-they-do',
    date: '2026-12-21',
    title: 'Empty loadout slots now say what they do',
    body: 'Empty slots in a saved loadout no longer look faded like disabled controls. Each slot keeps its full-strength label, and the Loadouts panel now says that an empty slot takes that piece off when you apply the loadout. The slot tooltip names the same action. Applying a loadout works as before: a slot with a missing, listed or out-levelled piece is still reported and left off.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-21-patterns-keep-one-meaning',
    date: '2026-12-21',
    title: 'Patterns now keep one meaning',
    body: 'Undiscovered crafting recipes now use the same dimmed row as every other locked entry instead of a dashed outline that also marks empty slots, placeholders and optional pickers. Locked rows still name their unlock condition and say Locked. In the World side panel, each nearby player row now says in words whether they are here or names their place, so the glowing dot is no longer the only clue to where someone stands.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-21-shape-marks-say-what-they-mean',
    date: '2026-12-21',
    title: 'Shape marks now say what they mean',
    body: 'Pips beside a name now say in words how many vows they include, and a vow pip has clear square corners so it no longer reads as a near-circle. The appearance picker now explains its circle and diamond marks. The Codex rarity list now shows the same rarity dot as item chips elsewhere. Pips and picker marks are appearance only; they grant no stat, gold or experience.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-21-size-switches-fit-their-rows',
    date: '2026-12-21',
    title: 'Icon sizes now fit their rows on every screen',
    body: 'Cosmetic previews, furniture and housing slots, season pass rewards and rift emblems now draw their colour switch at a full, steady size instead of a tiny dot. The ability icon uses the same shared sigil as the rest of the game. Achievement and Ambition icons stay inside their own column on narrow screens. Size still never stands for power, rarity or rank: those always have a label or number beside them.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-orders-match-their-labels',
    date: '2026-12-21',
    title: 'Lists now follow the order their labels promise',
    body: 'Completed quests now list the newest turn-in first. Active quests say that they are grouped by world and keep ready-to-claim quests on top. The Inventory Newest sort and the Explore bag strip follow true pickup order, worn gear included, and Craftable first puts craftable recipes at the top of the crafting bench. Rifts with a door in your world come first and say so. Guild expedition contributors and your own market listings keep a steady order when two rows share a point count or a moment.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-21-colours-match-meaning',
    date: '2026-12-21',
    title: 'Colours now mean the same thing on every screen',
    body: 'Quest reward item chips no longer claim the epic purple; they use the neutral accent colour instead. Rift health and boss chips now use the same red as enemy health bars, and world gate states use the same green and amber as raids. Locked, closed, pending and cleared labels share one neutral colour that stays readable in High contrast. Chip outlines now follow their chip colour correctly.',
    tags: ['play', 'ui', 'access'],
  },
  {
    id: '2026-12-20-motion-matches-events',
    date: '2026-12-20',
    title: 'Combat numbers stay honest and readable',
    body: 'A healing art used at full health no longer shows a zero heal number or a heal flash. With Reduce motion turned on in Settings, damage and heal numbers now stay on screen as still text for a moment instead of fading out instantly.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-20-cues-match-outcomes',
    date: '2026-12-20',
    title: 'Sound cues now match what happened',
    body: 'A collapsed enhancement and an abandoned quest now play the warning tone instead of a positive one. Claiming a bounty or pass tier plays the reward cue. A level gained from a daily reward or a consumable plays the level-up cue. Rejected actions still play no success cue.',
    tags: ['play'],
  },
  {
    id: '2026-12-20-icon-marks-match-labels',
    date: '2026-12-20',
    title: 'Marks and labels now line up',
    body: 'The gold counter in the header now uses the same coin mark as the market. The daily ladder now writes "done" and "+ cosmetic" in words instead of a symbol alone. Screen readers now hear whether each First Steps step is done. Several shield, aura, mask, eye and creature icons now draw their intended mark instead of the generic rune.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-20-bounty-meter-fill',
    date: '2026-12-20',
    title: 'Bounty progress no longer looks full too early',
    body: 'A bounty progress bar now fills in proportion to the kills counted and only reaches full when the target is met. The kills figure beside it is unchanged.',
    tags: ['play'],
  },
  {
    id: '2026-12-19-crash-recovery',
    date: '2026-12-19',
    title: 'A crash no longer takes the whole game with it',
    body: 'If one part of the page hits an unexpected error, the rest of the game stays usable and a Reload button is offered. Your progress stays saved on the server.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-19-print-friendly-pages',
    date: '2026-12-19',
    title: 'Pages now print cleanly',
    body: 'Printing or saving a page as PDF now gives a light, readable document: dark backgrounds and shadows are removed, navigation and action buttons are hidden, and cards and headings avoid breaking across pages.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-19-times-use-server-clock',
    date: '2026-12-19',
    title: '"X ago" now uses the server clock',
    body: 'Relative timestamps such as "5m ago" now follow the game server clock instead of your device clock, so a device set to the wrong time no longer makes messages or events look newer or older than they are.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-19-motion-respects-your-setting',
    date: '2026-12-19',
    title: 'Motion now respects your reduced-motion setting',
    body: 'Every remaining animation and transition, including orbit rings, pulsing trackers, floating damage numbers and avatar effects, now stops when your device asks for reduced motion. Information and actions are unchanged.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-19-overlays-close-cleanly',
    date: '2026-12-19',
    title: 'Dialogs and sheets close cleanly',
    body: 'Dialogs and legal sheets now lock the page behind them so it does not scroll, keep keyboard focus inside and return it when closed, name themselves to screen readers, and close one at a time when stacked. Back and Escape close only the topmost dialog.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-19-copy-says-what-it-does',
    date: '2026-12-19',
    title: 'Copy and share say what really happened',
    body: 'A copied rift link now shows its full text you can copy by hand when copying is not available, and the recovery-code copy message is announced to screen readers. Success is only reported once the text is actually on the clipboard.',
    tags: ['play', 'access'],
  },
  {
    id: '2026-12-19-back-button-closes-dialogs',
    date: '2026-12-19',
    title: 'Back now closes dialogs and legal sheets',
    body: 'Pressing the browser Back button while a dialog or legal sheet is open closes that dialog or sheet instead of leaving the page. Closing it from its own button still works as before.',
    tags: ['play', 'navigation'],
  },
  {
    id: '2026-12-19-missing-item-pictures-show-their-sigil',
    date: '2026-12-19',
    title: 'Missing item pictures show their sigil',
    body: 'When an inventory item picture cannot be loaded, the item now shows its own sigil instead of an empty box.',
    tags: ['play', 'ui'],
  },
  {
    id: '2026-12-19-loot-table-tells-the-truth',
    date: '2026-12-19',
    title: 'The loot table tells the truth',
    body: 'A drop that rolled rare or better can no longer fall to a lower quality because of the luck that earned it. World bosses also pay out once per defeat, even if two fighters land the final blow together. Your earned drops, rolls and rewards are unchanged.',
    tags: ['play', 'loot'],
  },
  {
    id: '2026-12-19-guild-vault-keeps-what-is-yours',
    date: '2026-12-19',
    title: 'The guild vault keeps season rewards and kept items',
    body: 'A season reward can no longer be moved into or out of a guild vault by anyone but the account that earned it, and a kept item must be unmarked before it can be deposited. Deposits that lose the race for the item now roll back instead of leaving a copy in both places, and a withdrawal records exactly the quantity that left. Nothing else about the vault, treasury or guild ranks changed.',
    tags: ['guild', 'play'],
  },
  {
    id: '2026-12-19-arena-defense-ratings-hold-at-five',
    date: '2026-12-19',
    title: 'Defense ratings now hold at five rated bouts a day',
    body: 'A defense team moves rating in at most five rated defenses per UTC day, win or lose; later defenses still fight for their rewards but move no rating. Bouts that lapse for time no longer count toward that daily limit.',
    tags: ['play', 'arena'],
  },
  {
    id: '2026-12-19-guild-history-remembers-the-roster',
    date: '2026-12-19',
    title: 'Guild history now shows membership changes',
    body: 'The guild history panel now keeps roster changes beside vault and treasury movements: who founded the guild, who joined as a recruit, who left, who was removed, who changed rank, and who received leadership. Every guild member can read the same history, actors cannot edit or delete their own entries, and entries stay until the guild is disbanded.',
    tags: ['guild', 'play'],
  },
  {
    id: '2026-12-19-one-owner-per-name',
    date: '2026-12-19',
    title: 'Lookalike names and name races stay honest',
    body: 'Guild names now collapse extra spaces and treat curly and straight apostrophes as the same letter, so two guilds that look alike cannot both be founded. Guild names and tags now refuse the same reserved words as character names: admin, system, gm, moderator and npc. When two players ask for the same character name, username, guild name or guild tag at the same moment, exactly one gets it; the other is told the name or tag is taken and pays no guild fee.',
    tags: ['play', 'reliability'],
  },
  {
    id: '2026-12-19-shelf-prices-stay-honest',
    date: '2026-12-19',
    title: 'Shelves charge what they show',
    body: 'A merchant stall now reads its prices again if your charisma changes while it is open, so the shelf shows what the next click will charge. Goods sold only by a faction quartermaster now sell back for no more than that quartermaster’s lowest price, so high charisma cannot buy from a quartermaster and sell straight back for profit. Selling one item or buying one held buyback from two tabs at once now moves the item and the gold once; the second tab is told the item or sale is gone. Cancelling a market listing that has just sold is refused as closed.',
    tags: ['play', 'reliability'],
  },
  {
    id: '2026-12-19-rewards-stay-saved',
    date: '2026-12-19',
    title: 'World boss rewards now stay saved',
    body: 'Experience from a world boss victory is now kept on every contributor’s character instead of disappearing after the next reload. Arena season payouts are written in one step, so a dropped connection or failed save cannot leave a payout half-recorded; the next read finishes it or pays it once. Character gold, experience, level and similar saved values now reject impossible negative writes at the database.',
    tags: ['play', 'reliability'],
  },
  {
    id: '2026-12-19-recovery-doors-stay-open',
    date: '2026-12-19',
    title: 'Failed guesses cannot hold your door shut',
    body: 'Failed sign-in and recovery-code attempts from one connection can no longer use up the attempts for your username everywhere. The stated wait is real, and a correct password or recovery code works once it ends. A kept-active session now renews its browser cookie with the server, so the 14-day sliding sign-in really slides. If a session ends, the message tells you to reload the page to sign in again. A taken username now says to sign in if it is yours or choose another.',
    tags: ['account', 'security'],
  },
  {
    id: '2026-12-unsaved-work-stays',
    date: '2026-12-19',
    title: 'Unsent words get a second chance',
    body: 'Closing a letter, new name, Mirror look or report with unsaved input asks first and names what will be lost. Changing screens or closing the tab warns before unsent mail, whispers, guild text, a trade offer, chat, a guestbook note, settings entries or new recovery codes are dropped. Trade and guild drafts stay put when another tab or your partner changes the shared version, with a notice that saving replaces it. Character creation keeps your choices in this browser for 24 hours, tied to your account, across a refresh or a taken name. Dialog boxes keep focus in the box you are typing in.',
    tags: ['play', 'reliability'],
  },
  {
    id: '2026-12-settings-stay-set',
    date: '2026-12-18',
    title: 'Your settings stay set',
    body: 'Reduce motion, compact density, text size and high contrast now apply on every screen from the moment the game opens, instead of waiting until you visit Settings. Old or damaged browser values are repaired to a safe choice without losing your valid settings. Sound and single-key choices get the same repair, and the key list now tells you to use Close when single-key shortcuts are off.',
    tags: ['play', 'settings', 'access'],
  },
  {
    id: '2026-12-failed-actions-say-so',
    date: '2026-12-18',
    title: 'Failed actions say what happened',
    body: 'When a change times out, the game now says plainly that it may already have happened and asks you to check before trying again. A refusal from the server keeps its own reason, and an unreachable server says to check your connection. Failed character creation, login, rename, mirror, settings, report and mentorship actions no longer claim a refusal they did not receive. A failed mentorship request and a failed character deletion keep your typed text so you can retry.',
    tags: ['play', 'reliability'],
  },
  {
    id: '2026-12-words-that-hold',
    date: '2026-12-17',
    title: 'Words hold their shape',
    body: 'Names, chat, mail, guestbook notes and reports now treat your text the same way on every surface: invisible characters are removed, lettering is kept as you typed it, and a length limit counts the same in the box as on the server. Nothing about what you can write changed.',
    tags: ['play', 'text'],
  },
  {
    id: '2026-12-round-cooldowns-count-full',
    date: '2026-12-17',
    title: 'Stated cooldowns last their full count',
    body: 'An ability whose card says it recovers in three rounds now recovers in three rounds for enemies and arena fighters too, instead of one round early. Your own arts already worked this way. Nothing else about combat changed.',
    tags: ['play', 'combat'],
  },
  {
    id: '2026-12-earned-marks-unlock-when-earned',
    date: '2026-12-17',
    title: 'Earned marks unlock when you earn them',
    body: 'Records that depend on a journey, a discovery or a prestige now unlock on the spot instead of waiting for another action. Your progress and rewards were always recorded; the mark now appears when the deed happens. Nothing about thresholds or rewards changed.',
    tags: ['play', 'marks'],
  },
  {
    id: '2026-12-endgame-caps-say-so',
    date: '2026-12-17',
    title: 'The top of a track says so',
    body: 'A faction at its highest rank now says plainly that further reputation adds nothing, and the season pass says the same once every tier is reached. Nothing about the ranks, tiers or rewards changed.',
    tags: ['play', 'endgame'],
  },
  {
    id: '2026-12-data-export-telemetry',
    date: '2026-12-17',
    title: 'Your export now includes your milestones',
    body: 'The account data download now carries your own gameplay milestones alongside your characters, items and progress. The game keeps only bounded counts and milestone labels, with no chat text, names or identifiers beyond your own opaque account reference.',
    tags: ['account'],
  },
  {
    id: '2026-12-rules-and-enforcement',
    date: '2026-12-17',
    title: 'The rules and bans are easier to find',
    body: 'The Terms now say plainly that a ban can be temporary or permanent, that it is recorded with a reason and a duration, and how to write if you think a ban is a mistake. The player report window can open the rules without losing your report. Nothing about the rules or penalties changed.',
    tags: ['play', 'rules'],
  },
  {
    id: '2026-12-report-a-problem',
    date: '2026-12-17',
    title: 'You can report a problem from Settings',
    body: 'Settings now has a Report a problem panel. Send a short note about a bug, a stuck screen or anything confusing. Your character name, the screen you are on, the game version and the time are included; passwords and session tokens are not. Replies are not guaranteed; fixes and changes are announced here.',
    tags: ['play', 'support'],
  },
  {
    id: '2026-12-time-basis-stated',
    date: '2026-12-17',
    title: 'Timers now name their day',
    body: 'Trade invitations now say they expire in five minutes, and a companion\'s daily meal and kill caps now say they reset on the UTC day. Nothing about the caps or expiry changed.',
    tags: ['play', 'time'],
  },
  {
    id: '2026-12-guild-disband-settles-first',
    date: '2026-12-17',
    title: 'Disbanding a guild settles first',
    body: 'The guild disband confirmation now says plainly that any expedition in progress is settled and its rewards paid before the roster, vault, treasury and missions are removed. Disbanding still cannot be undone. Nothing else about guilds changed.',
    tags: ['guild', 'play'],
  },
  {
    id: '2026-12-spoils-roll-rules-stated',
    date: '2026-12-17',
    title: 'Spoils now state the roll rules',
    body: 'The Party window\'s spoils panel now says plainly how a party drop is decided: need beats greed and greed beats silence, and when more than one contender stands in the winning tier each rolls 1 to 100 on the server, ties re-roll until the values are distinct, and the highest value wins. The five-minute settlement for an untaken drop still applies. Nothing about resolution or eligibility changed.',
    tags: ['play', 'party'],
  },
  {
    id: '2026-12-quests-keep-their-story',
    date: '2026-12-17',
    title: 'Quests keep their story',
    body: 'The Quests panel now has a Completed section, so every turned-in quest keeps its story text and completion text to re-read. Locked offers no longer show the story or objectives behind the lock before you finish the prerequisite; they still show the name, giver, level, rewards and the requirement. Codex quests now name worlds in full instead of their internal ids, and Nexus Plaza now says twelve roads meet there, matching its twelve world doors.',
    tags: ['quests', 'codex', 'play'],
  },
  {
    id: '2026-12-bestiary-tells-the-truth',
    date: '2026-12-17',
    title: 'The bestiary counts only what you can meet',
    body: 'The Codex bestiary now lists and counts only creatures placed in a real encounter. The Costumed Brute had no location, raid, world boss or bounty that could spawn it, so it is no longer shown or counted. Your record now shows 39 creatures and 14 bosses, not 40 and 14. The whole-host title and the bestiary record use the same list.',
    tags: ['play', 'codex'],
  },
  {
    id: '2026-12-social-doors-tell-the-truth',
    date: '2026-12-17',
    title: 'Social doors tell the truth',
    body: 'Rankings now leave out anyone you have blocked or who has blocked you, from rows, ranks and totals, in both directions. A house guestbook hides notes from such a pair for every visitor, not only the owner. Unanswered friend requests lapse after seven days, and the sender sees a Lapsed requests list with an Ask again button. The People panel says invitations answer or lapse instead of waiting forever. A manual decline still stays private.',
    tags: ['social'],
  },
  {
    id: '2026-12-long-climb-tells-the-truth',
    date: '2026-12-17',
    title: 'The long climb tells the truth',
    body: 'Daily stops promising a cosmetic when every gold-sold piece is owned. Top-tier companions refuse meals; kills add nothing. Faction wars show the 500-point window limit; excess kills or supply add nothing until the next window. Ambition goals count pass points without opening the pass; Best arena rating is your highest peak across seasons. The Character sheet names where attributes stop paying. Top-tier trades, faction ranks and guilds say further points add nothing. The Second Journey warns when a trade is already top tier or every trainer art is known.',
    tags: ['play', 'endgame'],
  },
  {
    id: '2026-12-shops-say-what-they-take',
    date: '2026-12-17',
    title: 'Every shop says what it takes',
    body: 'Terms now says plainly that nothing in the game is sold for real money instead of claiming nothing is for sale: the in-game shops sell goods for gold earned in play. Cosmetics now says every piece costs gold earned in play or comes free from the season pass, that no real money is accepted, and that nothing there changes a stat. Daily now calls the day-seven cosmetic the cheapest piece sold for gold the account does not own and says the pass is free. The Character sheet’s empty wardrobe line now names gold and free season rewards. Nothing else changed.',
    tags: ['play'],
  },
  {
    id: '2026-12-short-sessions-tell-the-truth',
    date: '2026-12-16',
    title: 'A short session tells the truth',
    body: 'Daily now warns before you claim today’s reward that claiming the day first closes a waiting welcome bundle, and it says what happens after a longer gap: one freeze holds one gap of any length, and without grace or freeze the streak starts again at day one while claimed rewards stay yours. It also says seven days away or more offers a welcome bundle of three rewards. The Pass now says season points start again at zero when the next season opens. Nothing else changed.',
    tags: ['daily', 'play'],
  },
  {
    id: '2026-12-solo-road-is-marked',
    date: '2026-12-16',
    title: 'The solo road is marked',
    body: 'The Ambitions board now marks guild goals with a needs a guild chip and says how many of the 28 goals can be finished alone: 24. The Achievements panel now marks records that need another player: Guilded needs a guild and Known by Name needs a friend. It also says how many of the 22 records can be earned alone: 20. Counts and goal rows come from the server.',
    tags: ['solo', 'play'],
  },
  {
    id: '2026-12-long-road-tells-the-truth',
    date: '2026-12-16',
    title: 'The long road tells the truth',
    body: 'The Achievements panel now counts the live catalog instead of saying twenty. An item at +10 shows Maximum +10 and cannot be offered for another enhancement. The Arena now states its repeat-bout limits: the first two rated bouts against the same opponent pair in a rolling 24 hours pay in full, the next two pay 25% of rating and rewards, and later bouts pay nothing and move no rating until the window clears. A guildmate bout halves base match gold and experience and moves rating 75% as far.',
    tags: ['endgame', 'play'],
  },
  {
    id: '2026-12-daily-loop-tells-the-truth',
    date: '2026-12-16',
    title: 'The daily loop tells the truth',
    body: 'Daily now names the exact rung a claim pays even when the grace day pauses your streak, and says plainly that a grace day does not bank. The welcome bundle button shows both gold and XP and says it pays three daily rewards. A bounty claim now announces any level reached and the points earned. The Pass panel says the daily cap resets at midnight UTC and that points past the cap are not banked. The Arena now explains the seasonal soft reset and rank payouts, and payout ranks count only fighters who played a rated bout. Raids, bounties and faction wars now name their UTC reset times.',
    tags: ['daily', 'play'],
  },
  {
    id: '2026-12-first-hour-tells-the-truth',
    date: '2026-12-16',
    title: 'The first hour tells the truth',
    body: 'Character creation now marks closed worlds with the day they open, and shows what each choice gives; Verdant Frontier now says it adds two extra Minor Healing Draughts. First Steps now names the Return Door and the Hall of Instructors where needed, and a finished list shows a card naming the First Door title. Quest turn-ins now name every reward paid, including items, titles, reputation and a level gained; daily rewards do too. Global and local chat lines can be reported from the chat room, and power rating is explained on the World screen and Character sheet.',
    tags: ['new player', 'play', 'social'],
  },
  {
    id: '2026-12-return-is-honest',
    date: '2026-12-16',
    title: 'The return is honest',
    body: 'After seven days away, the welcome bundle is now offered again on your next long return; before, it was paid only once per character. The Pass panel now says plainly that an unclaimed reward does not carry into the next season, and a live arena bout now warns that missing two rounds in a row forfeits the bout. Streaks, rewards and every other rule work as before.',
    tags: ['daily', 'play'],
  },
  {
    id: '2026-12-no-accidental-ruin',
    date: '2026-12-16',
    title: 'No accidental ruin',
    body: 'Costly or lasting actions now ask first and name what is at stake. Salvaging an item, ending a mentorship, leaving a party mid-fight, buying a house or a cosmetic, and enhancing gear at +5 or above all show the item, the gold or the person before it happens. Respec refuses a stale screen instead of charging a different price, and a paid respec shows your gold before and after. Cancel is the safe default in every confirm. Nothing else changed.',
    tags: ['play'],
  },
  {
    id: '2026-12-signal-drops',
    date: '2026-12-15',
    title: 'The signal drops, nothing is lost',
    body: 'A slow or sleeping server is now given time to wake before a request gives up, and a tab left in the background is re-read from the server when you return, so stale gold, items or quest progress never drive an action. A request that times out or fails on the server re-checks your world before you try again, and a chat line is only cleared once it has actually left. Your progress, rewards and items are unchanged.',
    tags: ['play'],
  },
  {
    id: '2026-12-everyone-can-play',
    date: '2026-12-15',
    title: 'Everyone can play it',
    body: 'Dialogs now keep keyboard focus inside while open and return it on close, and reduced-motion settings stop the non-essential animation. Nothing else in the game changed.',
    tags: ['play'],
  },
  {
    id: '2026-12-panels-say-what-happened',
    date: '2026-12-15',
    title: 'Panels say what happened',
    body: 'A surface that fails to load now tells you plainly and offers a way back, instead of reading as empty. The bounty board is the first of these; its hunts and pay are unchanged.',
    tags: ['play'],
  },
  {
    id: '2026-12-every-word-tells-the-truth',
    date: '2026-12-15',
    title: 'Every word tells the truth',
    body: 'A closing sweep of every guild and party surface, and the roads walked beside another player. A mentorship that ended because of a block no longer leaves the other name in your history, on either side, and the same quiet rule now holds wherever a name, a count or a shared total could still name someone you have refused or who has refused you. Nothing is added, nothing is taken away; what you are shown is what the world actually holds.',
    tags: ['social', 'mentorship'],
  },
  {
    id: '2026-12-hall-roster-tells-the-truth',
    date: '2026-12-15',
    title: 'The hall roster tells the truth',
    body: 'Guild and party invitations you receive no longer count or show a member you have blocked, or who has blocked you, in either direction. An invitation whose guild or party holds such a member is withdrawn from your list the same way an unjoinable one is, and the member count on a visible invitation matches the people you can actually see. Rosters, ranks, permissions, treasury, vault, missions, expeditions and every other rule work as before, and lifting the block brings the invitation back. Nobody is told a block was the reason.',
    tags: ['social', 'guild', 'party'],
  },
  {
    id: '2026-12-presence-tells-the-truth',
    date: '2026-12-15',
    title: 'Presence tells the truth',
    body: 'When you arrive in a world, the nearby list and the online count no longer include anyone you have blocked or who has blocked you, from the first moment. Blocked pairs leave no name or residue in rosters, chat, guestbooks or presence. Your connections, progress and earned rewards are unchanged.',
    tags: ['social', 'presence'],
  },
  {
    id: '2026-12-ledger-tells-the-truth',
    date: '2026-12-15',
    title: 'The ledger tells the truth',
    body: 'A trade now shows the true size of a stacked offer instead of one unit, so what you see on the table is what arrives. A market purchase and a cancelled listing now refuse cleanly when your bag is full, before any gold moves. Your balances, items and earned progress are unchanged.',
    tags: ['inventory', 'social'],
  },
  {
    id: '2026-12-fights-tell-the-truth',
    date: '2026-12-15',
    title: 'Fights tell the truth',
    body: 'A fight now credits what the log says: a world boss pays its experience and gold to every contributor, not only the last blow, and a full bag skips a drop with an honest line instead of promising it. A party drop whose winner has no room stays unclaimed instead of failing. Leaving a fight mid-resolution no longer pays twice. Your earned rewards, progress and items are unchanged.',
    tags: ['play'],
  },
  {
    id: '2026-12-pack-tells-the-truth',
    date: '2026-12-15',
    title: 'The pack tells the truth',
    body: 'A full bag now refuses a pickup or purchase before it happens, instead of letting items pile past the space shown. Gear you show through a wardrobe override keeps the stats of what you actually wear, and a look whose source item is gone falls back to the real item. Your rewards, stats and earned items are unchanged.',
    tags: ['inventory'],
  },
  {
    id: '2026-12-quest-tells-the-truth',
    date: '2026-12-15',
    title: 'Quests tell the truth',
    body: 'A shared boss kill now marks the quest for every contributor, not only the one who struck last. Turn-ins, abandon, re-accept and mid-quest progress keep the same state the server holds. Your rewards, progress and earned items are unchanged.',
    tags: ['quests'],
  },
  {
    id: '2026-12-return-tells-the-truth',
    date: '2026-12-15',
    title: 'Return counts tell the truth',
    body: 'After time away, unread counts for mail and notices no longer include letters and notices that have expired, and an expired notice no longer counts in the badge before the board is opened. Blocked pairs leave no name, count or residue on any return surface. Your streak, rewards, progress and earned items are unchanged.',
    tags: ['daily', 'social'],
  },
  {
    id: '2026-12-first-steps-tell-the-truth',
    date: '2026-12-15',
    title: 'First Steps tell the truth',
    body: 'A new character\'s First Steps no longer start with Learn a skill or Step into a second world already checked. Those steps now wait for a skill point spent in Abilities and a real trip to a different world, as their hints say. Say hello to someone can now also be done by sending a message in chat, so a solo player is never stuck. Existing characters keep every step they had already checked. Rewards, the First Door title and all game systems work as before.',
    tags: ['play', 'social'],
  },
  {
    id: '2026-12-no-name-in-search-or-war-line',
    date: '2026-12-15',
    title: 'No name in search or the war line',
    body: 'A player you have blocked, or who has blocked you, no longer appears in People search results in either direction, including the one you blocked; your own block list still names them. In the result line for a shared world boss, a blocked contributor is left out of your war contribution line as if they never struck, while their rewards and war points are recorded normally. Lifting the block restores both views, and nobody is told a block was the reason.',
    tags: ['social'],
  },
  {
    id: '2026-12-no-mentor-name-of-the-refused',
    date: '2026-12-15',
    title: 'No mentor name of the refused',
    body: 'A player you have blocked, or who has blocked you, no longer shows as the mentor or mentee on another player\'s profile, in either direction. The profile reads as if that player had no active mentorship: no name, no role, no empty chip. The owner\'s other public facts read as before, and a directly blocked pair still hides world and location. A viewer with no block against the mentor or mentee sees the same chip as before. Pairing, requests, milestones, points, gold and history work as before, and lifting the block restores the chip. Nobody is told a block was the reason.',
    tags: ['social', 'mentorship'],
  },
  {
    id: '2026-12-no-arena-name-of-the-refused',
    date: '2026-12-15',
    title: 'No arena name of the refused',
    body: 'A player you have blocked, or who has blocked you, no longer appears on your arena ladder: their name, portrait, rating, record and place are left out of newest ranks, older pages, totals and your place. Counts and ranks agree with the rows you see. A bout against them keeps your result, rating change, mode and time, and their name reads as Someone, like an unnamed opponent; every bout stays in your history and count. Ratings, matchmaking, active bouts, season payout and settlement work as before, and lifting the block restores the full ladder and names. Nobody is told a block was the reason.',
    tags: ['social', 'compete'],
  },
  {
    id: '2026-12-no-vault-ledger-of-the-refused',
    date: '2026-12-15',
    title: 'No vault ledger of the refused',
    body: 'A player you have blocked, or who has blocked you, no longer appears in your guild\'s vault history, in either direction: their deposits, withdrawals and treasury purchases are left out of the newest movements, older pages, movement counts and page links. Counts and pages agree with the movements you can see, and your own movements, an unblocked member\'s view and third parties read as before. Deposits, withdrawals, upgrades, treasury, vault contents, ranks and permissions work as before, and lifting the block restores the full history. Nobody is told a block was the reason.',
    tags: ['social', 'guild'],
  },
  {
    id: '2026-12-no-totals-beside-the-refused',
    date: '2026-12-15',
    title: 'No totals beside the refused',
    body: 'The fighter count, total damage and damage-by-world list beside a shared boss board now leave out a player you have blocked, or who has blocked you, in either direction. They match the board you can read and agree with each other. Your own damage and place, the boss health and status, striking the boss, rewards and every unblocked view work as before; lifting the block restores the full totals and world list, and nobody is told a block was the reason.',
    tags: ['social', 'compete'],
  },
  {
    id: '2026-12-no-visit-from-the-refused',
    date: '2026-12-15',
    title: 'No visit from the refused',
    body: 'A player you have blocked, or who has blocked you, can no longer open your house or page through its guestbook, in either direction; they get the same answer a character without a house gives. Your own house view, unblocked visitors and third parties read the same room, furniture, chest size, notes and counts as before. Buying, decorating, storage, naming, signing and retention work as before. Lifting the block restores the ordinary visit and book, and nobody is told a block was the reason.',
    tags: ['social', 'housing'],
  },
  {
    id: '2026-12-no-news-of-the-refused',
    date: '2026-12-15',
    title: 'No news of the refused',
    body: 'Notices that name a player you have blocked, or who has blocked you, no longer show on your notice board or count in its badge while the block stands. New notices about a blocked pair are not written. Other notices, the cap, expiry, read-marking and every other board rule work as before, and neither side is told a block was the reason.',
    tags: ['social', 'notices'],
  },
  {
    id: '2026-12-no-letters-from-the-refused',
    date: '2026-12-14',
    title: 'No letters from the refused',
    body: 'A player you have blocked, or who has blocked you, can no longer read, count, claim or delete a letter they sent you while the block stands; the letter and everything it carries stay safe and return when the block is lifted. A letter that expires comes back without quoting what was written, for everyone. Sending, caps, lifetimes and every other mail rule work as before, and nobody is told a block was the reason.',
    tags: ['social', 'mail'],
  },
  {
    id: '2026-12-no-points-beside-the-refused',
    date: '2026-12-14',
    title: 'No points beside the refused',
    body: 'A player you have blocked, or who has blocked you, no longer reads your name, points or place on a guild expedition\'s contributor list, this week or in settled history, in either direction. Your own points, payout, the guild\'s progress, stages and settlement work as before, and lifting the block brings the full roster back. Nobody is told a block was the reason.',
    tags: ['social', 'guild'],
  },
  {
    id: '2026-12-no-ledger-of-the-refused',
    date: '2026-12-14',
    title: 'No ledger of the refused',
    body: 'A player you have blocked, or who has blocked you, no longer reads your name, choice or roll on a shared spoil, in either direction, live or in the thirty-day record. The visible count, choice groups and roll list leave them out consistently, so they cannot be found by counting or by elimination. Your own choice, outcome and win or loss truth stay the same, the item and thirty-day retention work as before, and lifting the block brings the full ledger back. Nobody is told a block was the reason.',
    tags: ['social', 'play'],
  },
  {
    id: '2026-12-the-block-holds-at-the-boss-door',
    date: '2026-12-14',
    title: 'The block holds at the boss door',
    body: 'A player you have blocked, or who has blocked you, no longer shows their damage or place on a shared boss\'s fighter board, in either direction. The board\'s count and your own place stay honest, and lifting the block brings the row back. Striking the boss, the shared health bar, the world shares and the rewards work as before, and nobody is told a block was the reason.',
    tags: ['social', 'compete'],
  },
  {
    id: '2026-12-no-rivalry-with-the-refused',
    date: '2026-12-14',
    title: 'No rivalry with the refused',
    body: 'Blocking someone now removes them as the named rival beside your place on the power, level and boss-damage boards: the game no longer urges you to pass a refused name. Your rank stays truthful, and unblocking brings the ordinary board back. The boards themselves stay public for everyone, and nothing else about rankings changes.',
    tags: ['social'],
  },
  {
    id: '2026-12-no-roster-with-the-refused',
    date: '2026-12-14',
    title: 'No roster with the refused',
    body: 'Blocking someone now hides each of you from the other\'s guild roster: neither sees the other\'s name, level, rank or contribution line; counts match what you see. Officers cannot kick, change the rank of, or hand leadership to someone in a blocked pair. A guild invitation that would seat a blocked pair is refused like any other unavailable invitation, and guild notices that name a blocked member no longer reach the other side. Membership, treasury, upgrades, missions and expedition progress are unchanged; unblocking restores the ordinary view. Nobody is told a block was the reason.',
    tags: ['social', 'guild'],
  },
  {
    id: '2026-12-no-party-with-the-refused',
    date: '2026-12-14',
    title: 'No party with the refused',
    body: 'Blocking someone now ends any party you share with them: you leave, and leadership or the disband follows the ordinary rules. Nothing is said to either side about why. Loot and experience already earned stay earned, and an in-progress fight follows the ordinary leave rules. Joining or accepting an invitation into a party that holds someone in a blocked pair is refused like any other unavailable party. Unblocking does not rejoin the party, but either of you may party together again afterwards, exactly as after any ordinary leave.',
    tags: ['social', 'play'],
  },
  {
    id: '2026-12-the-block-holds-on-the-road-together',
    date: '2026-12-14',
    title: 'The block holds on the road together',
    body: 'Blocking someone now ends any mentorship request or active pair between you, the same way it ends a pending invitation: the request can no longer be accepted, and an active pair stops. Nothing is said to either side about why. Claimed milestones, earned honour points and titles stay as they were, and the ended pair appears in your settled history like any other ended pair. Unblocking does not bring a pair back, but either of you may ask again afterwards. Everything else about mentorship, including caps and graduation, works as before.',
    tags: ['social', 'play'],
  },
  {
    id: '2026-12-the-finder-keeps-its-distance',
    date: '2026-12-14',
    title: 'The finder keeps its distance',
    body: 'A player you have blocked, or who has blocked you, no longer appears among the open parties you can join, and you can no longer join a party that holds someone in a blocked pair with you. Lifting the block brings those parties back and makes them joinable again. Forming, leading, readiness, kicking, invitations, loot rules, chat and everything else about parties work as before, and neither side is told that a block was the reason.',
    tags: ['social', 'play'],
  },
  {
    id: '2026-12-no-map-to-the-refused',
    date: '2026-12-14',
    title: 'No map to the refused',
    body: 'A player you have blocked, or who has blocked you, no longer shows where they are standing on their profile. Their name, species, level, titles, guild and gear still read as before, and the rest of the profile works as before. Nobody is told that a block was the reason.',
    tags: ['social', 'play'],
  },
  {
    id: '2026-12-no-trade-with-the-refused',
    date: '2026-12-14',
    title: 'No trade with the refused',
    body: 'A blocked player can no longer buy your market listings, and you can no longer buy theirs; a listing from someone you have blocked, or who has blocked you, no longer shows on your board. Lifting the block brings those listings back and makes them buyable again. Listing, pricing, the market tax, self-buy refusal and buying from everyone else work as before, and neither side is told a block was the reason.',
    tags: ['social', 'play'],
  },
  {
    id: '2026-12-the-door-keeps-its-own-counsel',
    date: '2026-12-14',
    title: 'A door that keeps its own counsel',
    body: 'A blocked player can no longer leave a note in your guestbook, and notes left by someone you have blocked, or who has blocked you, no longer show on your door or in your guestbook. Lifting the block brings those older notes back. Visiting a house, its furniture, storage and the rest work as before, and neither side is told that a block was the reason.',
    tags: ['social', 'housing'],
  },
  {
    id: '2026-12-the-block-holds-in-the-arena',
    date: '2026-12-14',
    title: 'The block holds in the arena',
    body: 'A blocked player can no longer be matched against you in the arena, in an async challenge or the live queue, in either direction. A challenge that finds no reachable opponent reports the same result as any other empty search. Ratings, windows, anti-farm rules, caps, settlement, payouts and rewards work as before for everyone else.',
    tags: ['arena'],
  },
  {
    id: '2026-12-every-name-on-the-roster',
    date: '2026-12-14',
    title: 'Every name on the roster',
    body: 'A guild expedition now lists every contributor, not only the first twelve this week or the first five on a settled week. A Show more contributors button brings back the rest, a page at a time, in a fixed order by points, with ties held in a steady place. A contributor who finished below the cap is still named, and your own points, gold and items still come from the server record. Contribution, daily caps, settlement, payouts and rollover work as before. Only your own guild\'s rosters are reachable.',
    tags: ['guild'],
  },
  {
    id: '2026-12-every-match-in-the-book',
    date: '2026-12-14',
    title: 'Every match in the book',
    body: 'People search no longer stops at the first twelve names. A Show more button brings back the rest, a page at a time, in a fixed order, so a low-power character whose name shares a common fragment is still reachable. The count stays honest: a character who blocked you is absent from both the rows and the total. Your profile, friend request, block and report doors work on every page, and relationship flags are correct throughout.',
    tags: ['social'],
  },
  {
    id: '2026-12-celestial-faces-blank-bases',
    date: '2026-12-14',
    title: 'Faces land where they should',
    body: 'Celestial faces now sit on their own measured heads, so eyes, smile and hair land in place instead of on a blank base. Every species base now ships blank, so your chosen features are the only face you see. Equipment that fails to warp now shows its plain file instead of vanishing.',
    tags: ['character'],
  },
  {
    id: '2026-12-every-name-you-carried',
    date: '2026-12-14',
    title: 'Every name you carried',
    body: 'You can now see every name you have ever carried, in the rename window: each one with the day you left it and whether you left it or an operator did. The list is yours alone. Your public profile still shows at most one chosen former name, and the rename rules — free, one change every 30 days, and names that stay reserved to you — are unchanged.',
    tags: ['character'],
  },
  {
    id: '2026-12-every-line-counted',
    date: '2026-12-14',
    title: 'Every line counted',
    body: 'The combat log now tells the truth about long fights: when a fight runs past the lines the panel can show, the header says how many lines the fight produced and how many you are looking at, instead of pretending the surviving tail is the whole fight. The same honest count appears in solo, party and arena fights, and short fights read exactly as before. Fighting, rewards, cooldowns and round flow are unchanged.',
    tags: ['play'],
  },
  {
    id: '2026-12-news-of-your-return',
    date: '2026-12-14',
    title: 'News of your return',
    body: 'The welcome-back summary now lists every world you opened since your last claim, in the order you opened them, instead of stopping at four. A short absence still shows the worlds you found, and a long one no longer hides any of them behind a silent cut-off. Your streak, the welcome bundle and its one-time claim are unchanged.',
    tags: ['daily'],
  },
  {
    id: '2026-12-pips-beside-your-name',
    date: '2026-12-14',
    title: 'The pips beside your name',
    body: 'The pips beside a name now keep the active vow in view even for a veteran of many journeys: the journey count still carries the full number, and a vow you are keeping is never the one that drops off. The same pips now show on ladders, guild rosters and arena cards as on your own sheet, so what another player sees matches what you see. Pips are appearance only: they grant no stat, gold or experience, and customisation stays free.',
    tags: ['character'],
  },
  {
    id: '2026-12-titles-you-wear',
    date: '2026-12-14',
    title: 'The titles you wear',
    body: 'You can now choose up to three of your earned titles to wear on your sheet and your public card, in the order you want. Your full list of titles stays in the Titles section, with the worn ones marked. A title that is later removed no longer lingers as a ghost. With no choice made, your card keeps showing the first three titles you earned, exactly as before.',
    tags: ['character'],
  },
  {
    id: '2026-12-quiet-line-keeps-time',
    date: '2026-12-14',
    title: 'The quiet line keeps time',
    body: 'The tomorrow events line now stays current in a long session: it refreshes at the UTC day boundary and when an event starts, and a failed refresh keeps the last good line. Displayed multipliers no longer overstate what overlapping events of the same kind will pay, because they show the combined applied value. The fetched list is now exactly tomorrow\'s events, so nothing is fetched and then discarded.',
    tags: ['events'],
  },
  {
    id: '2026-12-counted-where-they-stand',
    date: '2026-12-14',
    title: 'Counted where they stand',
    body: 'The People and Explore screens now separate travellers online in the whole world, in your world and in your place, with truthful labels for each. Blocked and hidden players no longer leak through a count, you are no longer counted in your own nearby list, and players in your place are listed first in a fixed order. An empty plaza or nearby list now reads honestly instead of being masked by your own presence or a larger world count.',
    tags: ['social'],
  },
  {
    id: '2026-12-settlements-honestly',
    date: '2026-12-14',
    title: 'The settlements, counted honestly',
    body: 'The Faction war history no longer stops at the newest eight settlements: a Show more button brings back the rest, a page at a time, in a fixed order, and the panel now says how many settlements the server keeps in all. A war that ended with no faction claiming it now appears in the record instead of vanishing, and your own faction\'s points and place in each past war are shown beside the winner. Wars that settled in the same moment keep a fixed order between reads. Fighting, supplying, territory and the quartermaster work as before.',
    tags: ['factions'],
  },
  {
    id: '2026-12-every-door-closes',
    date: '2026-12-14',
    title: 'Every door closes',
    body: 'Blocking someone now closes every door at once: party and guild invitations no longer reach them, and any invitation already waiting between you is withdrawn and cannot be accepted afterwards. You also no longer see a blocked player in your nearby list, and the count of travellers in your world no longer includes them. Nobody is told they were blocked; the closed doors simply stop opening.',
    tags: ['social'],
  },
  {
    id: '2026-12-the-other-side-of-asking',
    date: '2026-12-14',
    title: 'The other side of asking',
    body: 'Requests you have sent now have their own list in the Social panel: who you asked, their level, and how long ago you asked, newest first. You can withdraw a request you sent, and withdrawing clears it so you may ask again later. The list shows only your own requests, and a block removes a pending request from it the same way a decline does. Searching a player still says "Request sent" until you withdraw, after which "Add friend" returns.',
    tags: ['social'],
  },
  {
    id: '2026-12-the-shelf-speaks-plainly',
    date: '2026-12-14',
    title: 'The shelf speaks plainly',
    body: 'The merchant\'s shelf now warns you before a sale pushes an older held sale off: the item that would leave is named, and nothing is sold or pruned until you confirm. The remaining time on each held sale now reads in days, hours and minutes instead of one big minute count, so a fresh sale and one about to expire no longer look the same. Cancelling sells nothing. The shelf still holds your newest twelve sales for a week and buys back at the price paid.',
    tags: ['inventory'],
  },
  {
    id: '2026-12-beyond-the-first-twenty',
    date: '2026-12-14',
    title: 'Beyond the first twenty',
    body: 'The Rankings ladders no longer stop at the first twenty names. A Show more button on each board brings back the rest, a page at a time, in a fixed order, so you can find the fighter just above you or anyone between you and the top. Your own place, the neighbours ahead and behind, boss-damage shares and totals, avatars and profiles work as before. The order stays power first by power and level, level first by journeys, and boss damage by damage; equal values keep a fixed place.',
    tags: ['social'],
  },
  {
    id: '2026-12-older-words-in-chat',
    date: '2026-12-14',
    title: 'Older words in chat',
    body: 'The chat room now keeps the older lines of each channel reachable, not only the newest thirty: a Show older button brings back the rest, a page at a time, in a fixed order. Blocked authors no longer thin the history you see, and guild, party and local channels still show only what you may read. The newest thirty still arrive as before, and sending, rate limits, retention and reports work as before.',
    tags: ['social'],
  },
  {
    id: '2026-12-every-faction-counted',
    date: '2026-12-14',
    title: 'Every faction counted in the war',
    body: 'A faction war card no longer stops at the first five factions. Your own faction now shows its rank and points on the card even when it stands below fifth, and the line that said how many more factions were fighting is now a button that reveals every one of them. A world with no contribution still reads honestly, and a character with no faction or none in that world sees no invented rank. The order stays points first, then name. Fighting, supplying, territory and the quartermaster work as before.',
    tags: ['factions'],
  },
  {
    id: '2026-12-the-whole-sheet-before-the-step',
    date: '2026-12-14',
    title: 'The whole sheet before the step',
    body: 'The confirmation before a Second Journey now shows every row that resets and every row that stays yours, not only the first four of each. Equipment that must leave its slot for the bag is named there too, with its count when nothing moves. Empty cases read honestly: no equipment above level one, no guild, no house. The journey itself, the keepsake, the vow and everything else work as before.',
    tags: ['character'],
  },
  {
    id: '2026-12-mentorship-record-honestly',
    date: '2026-12-14',
    title: 'The road keeps every pair',
    body: 'The People window now keeps the full road of your ended, graduated and expired mentorships, not only the first five: a Show older roads button brings back the rest, a page at a time, in a fixed order. The panel now says how many pairs you have settled in all. Pairing, graduation, expiry, milestone claiming, honour points and titles work as before, and only your own pairs are shown.',
    tags: ['social'],
  },
  {
    id: '2026-12-your-points-counted',
    date: '2026-12-14',
    title: 'Your points, counted',
    body: 'A guild expedition now counts your points even when you finished outside the first five on a settled week or the first twelve this week: your points, gold and items come from the server record, not from the short list on screen. Settled weeks past the newest four are reachable too, a page at a time, in a fixed order. The short lists still show the leaders; they now say how many contributed in all. Contribution, settlement, payouts and rollover work as before.',
    tags: ['guild'],
  },
  {
    id: '2026-12-spoils-record-honestly',
    date: '2026-12-14',
    title: 'The spoils record keeps every drop',
    body: 'The Party window now pages the Recent spoils record instead of stopping at the newest twenty: a settled drop you could roll on that is older than the first page is still reachable, a page at a time, in a fixed resolved order. The panel now says how many settled drops you can see in all, and an unclaimed drop is never hidden by the short list. A character who was not eligible still sees no drop, and resolution and eligibility work as before.',
    tags: ['social'],
  },
  {
    id: '2026-12-every-note-on-the-door',
    date: '2026-12-14',
    title: 'Every note on the door',
    body: 'A guestbook that fills past its first twenty-five notes no longer stops there. A Show older notes button brings the rest onto the door, a page at a time, and the notes stay in the order they were signed, with ties held in a fixed place. Signing still takes one note per visitor, a new note still replaces your last one, and the owner and any visitor read the same book as before. Notes stay public as before.',
    tags: ['social'],
  },
  {
    id: '2026-12-the-blows-that-counted',
    date: '2026-12-14',
    title: 'The blows that counted',
    body: 'The top fighters board on a rift now says how many fighters have struck the boss, not only the ten it lists first. A Show lower fighters button brings the rest onto the board, a page at a time, and your own row stays on show with your place even when you sit below the ten. Damage decides the order; equal damage keeps a fixed place, so nobody moves between reads. Striking the boss, the shared health bar, the world shares and the rewards work as before.',
    tags: ['compete'],
  },
  {
    id: '2026-12-your-place-in-the-season',
    date: '2026-12-14',
    title: 'Your place in the season',
    body: 'The Arena season ladder now shows your own row even when you rank below the names on view, and it says how many fighters are ranked, not only the top fifty it loads first. A Show lower ranks button brings the rest onto the list, a page at a time. Your bouts work the same way: the history says how many finished bouts you have, and a Show older bouts button brings back everything past the newest twenty. Ratings decide both orders; an equal rating goes to the higher peak, and the last tie keeps a fixed place. Fighting, ratings, rewards and refusals work as before.',
    tags: ['social'],
  },
  {
    id: '2026-12-the-whole-vault-history',
    date: '2026-12-14',
    title: 'The whole vault history is reachable',
    body: 'The guild Vault history now says how many movements the guild has logged, not only the newest twelve it loads first. A Show older movements button brings the rest onto the list, a page at a time, so a leader auditing deposits, withdrawals and treasury spending can read back to the first entry. The order is fixed: newest first, and two movements in the same moment can no longer hide one another or appear twice. Only guild members see this history, as before. Depositing, withdrawing and buying upgrades work exactly as they did.',
    tags: ['social'],
  },
  {
    id: '2026-12-every-open-party',
    date: '2026-12-14',
    title: 'Every open party is reachable',
    body: 'The Party window now says how many parties are open in your world with a free slot, not only the newest twenty it loads first. A Show older parties button brings the rest onto the list, so a party formed before the newest twenty can still take you in. The order is fixed: newest first, and two parties formed in the same moment can no longer hide one another or appear twice. The counts, the filters and the sort cover only the parties you have loaded, and the panel says so. Forming, joining, leaving, inviting and every refusal work as before.',
    tags: ['social'],
  },
  {
    id: '2026-12-every-letter',
    date: '2026-12-14',
    title: 'Every letter is reachable',
    body: 'The People window now says how many letters your mailbox holds, not only the newest fifty it loads first. A Show older letters button brings the rest onto the list, a page at a time. The unread count covers the whole mailbox, and an older letter can still be opened and claimed, with its gold and items, until its thirty days are gone. The order is fixed: newest first, and two letters written in the same moment can no longer hide one another or appear twice. Sending, claiming, returning and the thirty-day expiry work as before.',
    tags: ['social'],
  },
  {
    id: '2026-12-the-whole-market',
    date: '2026-12-14',
    title: 'The market shows all of it',
    body: 'The Market window now says how many listings are open in all, not only the newest sixty it loads first. A Show older listings button brings the rest onto the board, a page at a time. The order is fixed: the newest listing first, and a listing posted in the same moment as another can no longer hide one or appear on two pages. The counts, the filters and the sort cover only the listings you have loaded, and the panel says so. Buying, listing and cancelling work as before.',
    tags: ['play'],
  },
  {
    id: '2026-12-recent-spoils',
    date: '2026-12-14',
    title: 'The spoils record',
    body: 'The Party window now keeps a Recent spoils panel. After a party fight settles, it names the drop, the winner or that no one claimed it, who chose need, greed, pass or did not answer, the roll each contender made, and how long ago it settled. Only characters who could roll on a drop can see its record, and the record keeps the 20 newest for 30 days. With round robin, it also names who takes the next drop.',
    tags: ['play'],
  },
  {
    id: '2026-12-search-shows-the-rest',
    date: '2026-12-14',
    title: 'Search says when there is more',
    body: 'When more names match than the People search can show, the line under the box now tells you how many you are looking at out of how many matched, and asks you to add a letter to narrow it. The order is fixed: an exact name first, then the strongest matches, then alphabetical, so a repeated search never shuffles the rows. A search the server has to refuse now says why instead of going quiet.',
    tags: ['social'],
  },
  {
    id: '2026-12-exact-name-first',
    date: '2026-12-14',
    title: 'Exact names rise to the top',
    body: 'When you search the People tab, a character whose name is exactly what you typed now appears first, ahead of names that merely contain it. Names with underscores and other symbols are handled the same way, so an exact match is never buried under a partial one.',
    tags: ['social'],
  },
  {
    id: '2026-12-facial-anchors',
    date: '2026-12-14',
    title: 'Faces sit right on every body',
    body: 'Faces you equip now line up with the head of every species, build and presentation, not just the human one. Celestial, demonborn, seraphim and the rest each carry their own measured anchor, so eyes, smile and hair land where they should. A rig with no measurement falls back to the human anchor honestly, and the preview says so.',
    tags: ['character'],
  },
  {
    id: '2026-12-blocked-door',
    date: '2026-12-14',
    title: 'A blocked door stays closed',
    body: 'A player you have blocked, or who has blocked you, no longer appears in People search results, and their profile cannot be opened. Your block list is in the Social panel. The search also keeps to public facts only, so a blocked name never leaks through a partial match.',
    tags: ['social'],
  },
  {
    id: '2026-12-comfort-and-access',
    date: '2026-12-14',
    title: 'Read it your way',
    body: 'Settings now lets you reduce motion, tighten density, enlarge text to large or extra large, and switch to high contrast. Each choice saves in this browser and applies everywhere. Single-key shortcuts can be turned off for speech or switch devices; every action still works by click or touch. Your search, filters, sort and open groups come back as you left them.',
    tags: ['settings'],
  },
  {
    id: '2026-12-letting-a-quest-go',
    date: '2026-12-14',
    title: 'Letting a quest go',
    body: 'You can abandon a quest you no longer want. Open the quest in the Quests panel and choose Set this quest down. Progress on it is lost, and a finished but unclaimed quest forfeits its rewards. You can take the same quest again from its giver. The game asks you to confirm first.',
    tags: ['play'],
  },
  {
    id: '2026-12-guild-announcement',
    date: '2026-12-14',
    title: 'The notice on the hall door',
    body: 'A guild officer can pin one announcement of up to 500 characters to the guild hall. It shows to every member on the Guild panel, with who posted it and when. Officers can replace it or clear it. A pinned notice stays put until someone changes it.',
    tags: ['guild'],
  },
  {
    id: '2026-12-where-you-stand',
    date: '2026-12-14',
    title: 'Where you stand',
    body: 'Rankings now shows your own position on every ladder, not just the top rows: your rank, your value, and how far you are from the fighter just ahead and just behind. You can filter a board by species or by name, and open any name’s profile from the ladder. Boss damage ranks by contribution across world boss fights.',
    tags: ['compete'],
  },
  {
    id: '2026-12-buyback',
    date: '2026-12-14',
    title: 'Buy back a sale',
    body: 'Sold something by mistake? The merchant keeps your last twelve sales for a week. Open Inventory and use the Sold recently panel to buy an item back at the price you sold it for. You need the gold and a free bag slot. Kept items cannot be sold, so they never need buying back.',
    tags: ['items'],
  },
  {
    id: '2026-12-encounter-ledger',
    date: '2026-12-14',
    title: 'The encounter ledger',
    body: 'The Codex now keeps a ledger of what you have faced: every creature, how many times, and how many you felled, with the date of your first victory. Open the Codex, Bestiary tab, to read it. Your record starts the day the ledger opens; nothing you faced before is written there.',
    tags: ['play'],
  },
  {
    id: '2026-12-character-deletion',
    date: '2026-12-14',
    title: 'Safer character deletion',
    body: 'Deleting a character now needs you to type its name, and a guild leader must disband or hand over the guild first. The deletion runs in one step on the server: gear, quests, abilities and market listings go with the character. The server keeps an audit trail. Account deletion asks for your username the same way.',
    tags: ['account'],
  },
  {
    id: '2026-12-kept-on-purpose',
    date: '2026-12-14',
    title: 'Keep an item on purpose',
    body: 'You can mark any item as Kept. A kept item cannot be sold, salvaged or listed on the market until you unmark it, so a favourite piece is safe from a misclick. The Inventory shows a Kept badge and a filter for kept items only. Marking costs nothing.',
    tags: ['items'],
  },
  {
    id: '2026-12-sound',
    date: '2026-12-14',
    title: 'The multiverse, heard',
    body: 'The game now plays short sound effects for combat, rewards and alerts. Open Settings to turn sound on or off, set the volume, and choose which kinds play: combat, rewards, interface and alerts. Effects are made in your browser, nothing is downloaded, and nothing is stored on the server. A test button lets you try them.',
    tags: ['play'],
  },
  {
    id: '2026-12-connection-status',
    date: '2026-12-14',
    title: 'Say what happened to the connection',
    body: 'When the connection drops, the game now tells you what happened instead of going quiet: a banner names the problem and what it is doing about it. It retries on its own and shows when it is back. Your last state is kept, so nothing you did is lost while it reconnects.',
    tags: ['play'],
  },
  {
    id: '2026-12-keys-that-tell-the-truth',
    date: '2026-12-14',
    title: 'Keys that tell the truth',
    body: 'The key help now matches the game exactly: every shortcut listed does what its button does, and nothing a click could not. Press ? or use Settings to open it. Single-key shortcuts can be turned off for speech or switch devices. Esc and the arrow keys keep working either way, and every action still works by touch.',
    tags: ['play'],
  },
  {
    id: '2026-12-one-clock',
    date: '2026-12-14',
    title: 'One clock, your time',
    body: 'Every timer, cooldown, renewal and world opening now uses one shared clock, so the game agrees with itself. The World Map shows which worlds are open, which open next and the day each opens. Times are shown in your own time zone, and a strip above the map names tomorrow so you can plan a trip.',
    tags: ['world'],
  },
  {
    id: '2026-12-whats-new',
    date: '2026-12-14',
    title: 'What changed while you were gone',
    body: 'A What’s New panel now lists every change in player language, newest first, twenty per page. A badge on the System tab shows how many you have not read yet. Reading or marking a note grants nothing. Existing accounts see one new entry the first time; new accounts start with no backlog.',
    tags: ['play'],
  },

  {
    id: '2026-12-guild-and-party-chat',
    date: '2026-12-14',
    title: 'Guild chat and party chat',
    body: 'The chat room now has four channels. Global talks to everyone, local talks only to players in the same place, and Guild and Party talk to your own people. A Guild or Party tab appears only while you belong to one. Every line shows a small tag so you always know which channel you are reading. You can report a guild or party line the same way you report any other.',
    tags: ['social'],
  },
  {
    id: '2026-12-character-rename',
    date: '2026-12-13',
    title: 'Change your character name',
    body: 'You can rename a character for free. Open Settings to see whether a rename is ready. Your old name stays retired: nobody else can take it, so nobody can speak with your reputation. You can also choose to show "formerly ..." on your public profile. There is a short wait between renames.',
    tags: ['character'],
  },
  {
    id: '2026-12-direct-trade',
    date: '2026-12-13',
    title: 'Trade hand to hand',
    body: 'You can trade gold and items directly with another player. Open Direct Trade, invite someone by name, build your offer, and both sides lock and confirm before anything moves. If either side changes the offer, both locks drop. A trade that expires or is cancelled moves nothing.',
    tags: ['trade'],
  },
  {
    id: '2026-12-first-steps',
    date: '2026-12-13',
    title: 'First Steps for new characters',
    body: 'A new character now gets a short list of First Steps: meet the Oracle, win a fight, take a quest, learn a skill, and a few more. Each step is a suggestion, not a gate. Finish them all and one title is yours. You can hide the card whenever you like from the World screen.',
    tags: ['new player'],
  },
  {
    id: '2026-12-notice-board',
    date: '2026-12-13',
    title: 'The notice board',
    body: 'The People tab now has a board of short notices about things that already happened to you: an invitation, a sale, a trade tier, a closed war. The badge counts only notices that still need you, and an invitation stops counting once it is answered or gone.',
    tags: ['social'],
  },
  {
    id: '2026-12-account-security',
    date: '2026-12-13',
    title: 'Better account safety',
    body: 'You can now change your password from Settings, and you can make one-time recovery codes for the day you forget it. If you lose the password and the codes, the reset form can still help. Keep the codes somewhere private: they are shown once and never again.',
    tags: ['account'],
  },
  {
    id: '2026-12-player-search',
    date: '2026-12-13',
    title: 'Find players by name',
    body: 'The People tab now searches characters by name. A result shows the public facts only: species, level, power, journeys, guild tag and portrait. Open a card to read a profile, see what they wear, and check their boss damage.',
    tags: ['social'],
  },
  {
    id: '2026-12-faction-ranks',
    date: '2026-12-13',
    title: 'Every rank keeps its word',
    body: 'Faction ranks now pay exactly what they promise: a merchant discount or one clear perk, shown on the faction screen. A rank you already earned pays on your next visit, and a new title arrives with the top ranks. The requisition counter shows the price you will actually pay.',
    tags: ['factions'],
  },
  {
    id: '2026-12-account-export',
    date: '2026-12-12',
    title: 'Your data, in your hands',
    body: 'Settings can now download a copy of your account data: your characters, items, gold, quests and progress. The download is yours and changes nothing in the game. Account deletion also lives there, behind a typed confirmation, and it removes the account and every character for good.',
    tags: ['account'],
  },
  {
    id: '2026-12-loadouts',
    date: '2026-12-12',
    title: 'Four gear arrangements',
    body: 'You can save four arrangements of the gear you already own and swap between them in one press. A loadout remembers each slot by name and shows what it cannot wear right now, so nothing disappears silently. Gear that is listed, equipped elsewhere or too high a level stays in your bag.',
    tags: ['items'],
  },
  {
    id: '2026-12-companions',
    date: '2026-12-12',
    title: 'Companions walk beside you',
    body: 'Each world has companions to meet and befriend. Feed one its favourite food and it grows a bond, which gives you one small bonus while it walks with you. Higher bonds unlock a pose and a title. Companions grant no gear and no gold, only company and a modest edge.',
    tags: ['character'],
  },
  {
    id: '2026-12-house-upgrade',
    date: '2026-12-12',
    title: 'Let a home grow',
    body: 'A house can now grow into a larger one. The bigger rooms hold more furniture and more storage. The upgrade keeps everything you already own and have placed, and the housing screen shows the price and the new limits before you pay.',
    tags: ['housing'],
  },
  {
    id: '2026-12-species-strength',
    date: '2026-12-12',
    title: 'Born to a build',
    body: 'Species now grant a small percentage of your finished numbers rather than a flat number at the start. The character sheet and the creation cards show the same line, so a choice made at the start still means something at the end.',
    tags: ['character'],
  },
  {
    id: '2026-12-world-rotation',
    date: '2026-12-12',
    title: 'The world calendar',
    body: 'Worlds now open and close on a published calendar. The World Map shows which worlds are open, which are next, and the day each one opens. A world that is not open yet cannot be travelled to. The strip above the map names tomorrow, so you can plan a trip.',
    tags: ['world'],
  },
  {
    id: '2026-12-guild-expeditions',
    date: '2026-12-12',
    title: 'Guild expeditions',
    body: 'Your guild now shares one weekly job: a pool of points, three stages and a payout. Fight, gather and craft in the named world to add points. When the week settles, the guild banks gold and its members receive items and guild experience.',
    tags: ['guild'],
  },
  {
    id: '2026-12-bounty-board',
    date: '2026-12-12',
    title: 'The bounty board',
    body: 'The Bounties tab offers short hunts on a daily and a weekly slate. Each bounty names a beast, a place and a count. Finish it and the reward waits for one press. The board renews on its own clock, and a finished hunt shows as a quiet count, not a pop-up.',
    tags: ['play'],
  },
  {
    id: '2026-12-mail',
    date: '2026-12-12',
    title: 'Letters',
    body: 'You can send another player a letter with gold or plain materials inside. The People tab shows unread letters and their count. A letter waits for thirty days; if nobody claims it, it comes back to you once. Only plain stacks can travel, so enhanced and affixed gear stays in the bag.',
    tags: ['social'],
  },
  {
    id: '2026-12-crafting',
    date: '2026-12-12',
    title: 'Crafting trades',
    body: 'Smithing and alchemy now have tiers, recipes and discovery. Gather or salvage to find recipes you did not know, then craft at the bench. Higher tiers can roll a better rarity, and a bad roll can refund some material. The Codex lists every recipe and what unlocks it.',
    tags: ['items'],
  },
  {
    id: '2026-12-prestige',
    date: '2026-12-12',
    title: 'The Second Journey',
    body: 'At the gate level you may begin a Second Journey: your character returns to level one and keeps a keepsake of your choice, plus a vow that shapes the next run. Each journey is remembered on your sheet and beside your name. Nothing is lost that the keepsake does not name.',
    tags: ['character'],
  },
  {
    id: '2026-12-mentorship',
    date: '2026-12-12',
    title: 'Mentorship',
    body: 'An experienced player can take a newer one under wing. A mentor and a mentee share milestones as the mentee levels, and both earn small rewards along the way. A pair ends when the mentee graduates, and a mentor may hold only a few pairs at once.',
    tags: ['social'],
  },
  {
    id: '2026-12-ambitions',
    date: '2026-12-11',
    title: 'Ambitions',
    body: 'The Ambitions board lets you pin a goal: a quest chain, a trade tier, a world count, a journey. Pick a horizon and the game tracks it for you. When it settles, the gold is yours and the title, if it has one, is added to your sheet.',
    tags: ['goals'],
  },
  {
    id: '2026-12-achievements',
    date: '2026-12-11',
    title: 'Achievements',
    body: 'Achievements are now recorded and paid as they happen: first blood, quest chains, arena streaks, journeys and more. Each one pays a little gold and some carry a title. The board lists what is done and what still waits, and a retrospective reward is granted the next time you open the game.',
    tags: ['character'],
  },
  {
    id: '2026-12-housing',
    date: '2026-12-09',
    title: 'A room of your own',
    body: 'You can buy a house, place furniture, and keep storage there. Each house type has its own room, slots and storage. Visitors can leave one note on your door; you can name the house, and your own guestbook is yours to read.',
    tags: ['housing'],
  },
  {
    id: '2026-12-arena',
    date: '2026-12-08',
    title: 'The Arena',
    body: 'The Arena pits your character against another player. You can fight a stored defence on your own turn, or wait for a live opponent. Each bout moves your rating, and the ladder shows where you stand. A bout that times out counts as no winner.',
    tags: ['compete'],
  },
];

export const NOTE_BY_ID = new Map<string, NoteEntry>(NOTES.map((entry) => [entry.id, entry]));

export const NEWEST_NOTE_ID: string = NOTES[0]?.id ?? '';
/** The seed for accounts that existed before this screen: they see one badge. */
export const SECOND_NEWEST_NOTE_ID: string = NOTES[1]?.id ?? NEWEST_NOTE_ID;
/** UTC day of the newest player-visible change this batch ships; the freshness guard fails if the newest note is older. */
export const NEWEST_PLAYER_VISIBLE_CHANGE_DATE: string = '2026-12-23';

export function isNoteId(value: unknown): value is string {
  return typeof value === 'string' && NOTE_BY_ID.has(value);
}

/** Position in the list, or -1. Lower is newer. */
export function noteIndex(entryId: string | null): number {
  if (!entryId) return -1;
  return NOTES.findIndex((entry) => entry.id === entryId);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Everything that would make a notes feed dishonest or unreadable. A typo, a
 * reused id or an entry filed under the wrong day fails the boot, exactly as
 * broken item or quest content does.
 */
export function noteContentErrors(entries: readonly NoteEntry[] = NOTES): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  let lastDate = '9999-99-99';
  entries.forEach((entry) => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(entry.id) || entry.id.length > NOTE_ID_LIMIT) {
      errors.push(`Note ${entry.id} needs a lowercase slug id of at most ${NOTE_ID_LIMIT} characters`);
    }
    if (seen.has(entry.id)) errors.push(`Note id ${entry.id} is used twice`);
    seen.add(entry.id);
    if (!isRealDate(entry.date)) {
      errors.push(`Note ${entry.id} has an invalid UTC date ${entry.date}`);
    } else if (entry.date > lastDate) {
      errors.push(`Note ${entry.id} is newer than the entry above it; notes must be newest first`);
    }
    lastDate = entry.date;
    if (entry.title.trim().length === 0 || entry.title.length > NOTE_TITLE_LIMIT) {
      errors.push(`Note ${entry.id} needs a title of 1 to ${NOTE_TITLE_LIMIT} characters`);
    }
    if (entry.body.trim().length === 0 || entry.body.length > NOTE_BODY_LIMIT) {
      errors.push(`Note ${entry.id} needs a body of 1 to ${NOTE_BODY_LIMIT} characters`);
    }
    if (entry.tags && entry.tags.length > NOTE_TAGS_LIMIT) {
      errors.push(`Note ${entry.id} has more than ${NOTE_TAGS_LIMIT} tags`);
    }
  });
  if (entries.length === 0) errors.push('The notes feed needs at least one entry');
  return errors;
}
