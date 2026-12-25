/** HTTP API. Controllers validate shape, call domain services, return state. */
import { audit, dbHealth, dbKind, dbSizeBytes, dbStats, one, run, tableCount } from './db.ts';
import { HttpError, rateLimit, type Ctx, type RouteDef } from './http.ts';
import { config } from './config.ts';
import { metrics, metricsSnapshot } from './logger.ts';
import { queryStats } from './profiling.ts';
import { schema, validateBody } from './validate.ts';
import type { HealthResponse, MetricsResponse, StatusResponse, VersionResponse } from '../shared/api.ts';
import { releaseInfo } from './release.ts';
import { migrationSummary, readinessReport, statusReport } from './monitoring.ts';
import {
  banIsActive,
  confirmAge,
  createSession,
  destroySession,
  findUserByName,
  createUser,
  loginPasswordMatches,
  readSession,
  setActiveCharacter,
  SESSION_TTL_SECONDS,
  validPassword,
  validUsername,
  verifyPassword,
  type UserRow,
} from './auth.ts';
import { SESSION_ENDED_MESSAGE } from './errors.ts';
import { SESSION_COOKIE } from './http.ts';
import {
  changePassword,
  createRecoveryCodes,
  recoveryStatus,
  refusePasswordChange,
  resetPassword,
} from './accountsecurity.ts';
import { markNoticesRead, noticesFor } from './notices.ts';
import { markNotesSeen, notesFor } from './game/notes.ts';
import { CONTENT_VERSION } from './content/index.ts';
import {
  SPECIES,
  BACKGROUNDS,
  ORIGINS,
  TALENTS,
  PHYSIQUES,
  BLOODLINES,
  speciesPercentLine,
} from './content/species.ts';
import { ABILITIES, ABILITY_BY_ID } from './content/abilities.ts';
import { EQUIPMENT_KINDS, ITEM_BY_ID, ITEM_TEMPLATES, RARITIES, RECIPES } from './content/items.ts';
import {
  ALCHEMY_BONUS_TIER,
  GATHER_BONUS_TIER,
  TIER_THRESHOLDS,
  qualityChances,
  refundChance,
} from './content/professions.ts';
import { discoveryHint, learnedRecipeIds, professionViews, recipeLearned, recipeLock } from './game/professions.ts';
import { WORLDS, LOCATIONS, LOCATION_BY_ID, NPCS, PORTALS, WORLD_BY_ID } from './content/worlds.ts';
import { BESTIARY, BESTIARY_BOSSES, BESTIARY_IDS, WORLD_BOSSES } from './content/enemies.ts';
import { QUESTS } from './content/quests.ts';
import { FACTIONS } from './content/factions.ts';
import { ATTR_KEYS, type Character } from './core.ts';
import {
  charactersForUser,
  loadCharacter,
  loadCharacterByUser,
  refreshDerived,
  respec,
  saveCharacter,
  setDisplayedTitles,
} from './game/character.ts';
import { createCharacter } from './game/creation.ts';
import { deleteAccount, deleteCharacter, exportAccount } from './game/account.ts';
import { ledgerMap } from './game/ledger.ts';
import { nameIsTombstoned } from './game/tombstones.ts';
import { abandonConstraint, prestige, prestigePreview } from './game/prestige.ts';
import { buildState } from './game/state.ts';
import { maintenanceExempt, maintenanceState, setMaintenanceState } from './maintenance.ts';
import { equipmentBySlot, paperdollPreview } from './game/paperdoll.ts';
import { learnAbility, gather, rest, scout, travel } from './game/world.ts';
import { fish } from './game/fishing.ts';
import {
  enterDungeonRoom,
  performAction,
  startDungeonRun,
  startLocationBoss,
  startRaid,
  startWildEncounter,
  startWorldBossFight,
  type CombatActionKind,
} from './game/combat.ts';
import { RAID_BY_ID } from './content/raids.ts';
import { COSMETIC_SLOTS, type CosmeticSlot } from './content/cosmetics.ts';
import { buyCosmetic, cosmeticsFor, equipCosmetic, unequipCosmetic } from './game/cosmetics.ts';
import { claimPassTier, claimPremiumPassTier, passFor } from './game/pass.ts';
import {
  applyStripeEvent,
  buyBoost,
  buyGoldPack,
  buyShardCosmetic,
  gachaPull,
  purchaseStatus,
  rush,
  startCheckout,
  storeView,
} from './game/store.ts';
import { verifyStripeSignature } from './stripe.ts';
import { claimDaily, claimWelcomeBundle, dailyFor } from './game/daily.ts';
import { achievementsFor, syncAchievementRewards } from './game/achievements.ts';
import { clearWardrobeOverride, setWardrobeOverride } from './game/avatar.ts';
import { setCustomization } from './game/appearance.ts';
import { customizationCatalog } from './content/customization.ts';
import { goalsFor, pinGoal, unpinGoal } from './game/goals.ts';
import {
  buyFurniture,
  buyHouse,
  houseFor,
  placeFurniture,
  removeFurniture,
  renameHouse,
  upgradeHouse,
  signGuestbook,
  storeItem,
  takeItem,
  visitHouse,
} from './game/housing.ts';
import { MAX_GUESTBOOK_NOTE, MAX_HOUSE_NAME, MAX_HOUSE_SLOTS } from './content/housing.ts';
import { guestbookPage } from './game/guestbook.ts';
import { PASS_TIERS } from './content/pass.ts';
import {
  CONTENT_KINDS,
  contentEntries,
  contentEntry,
  contentRevision,
  isContentKind,
  recentContentAudit,
  recentContentAuditPage,
  resetContent,
  updateContent,
} from './game/contentadmin.ts';
import { raidViewsFor } from './game/raids.ts';
import {
  abandonDungeonRun,
  claimDungeonRun,
  dungeonViewFor,
} from './game/dungeons.ts';
import { chooseDialogue, startDialogue } from './game/dialogue.ts';
import { dismissFirstSteps, dismissPanelHint, showFirstSteps } from './game/firstSteps.ts';
import {
  acceptTrade,
  cancelTrade,
  cancelTradeBetween,
  confirmTrade,
  declineTrade,
  graceTradeOnLogout,
  inviteTrade,
  lockTrade,
  setTradeOffer,
  tradeViewFor,
  unlockTrade,
} from './game/trade.ts';
import { renameAvailability, renameCharacter, setFormerNameVisible } from './game/rename.ts';
import {
  activateCompanion,
  claimCompanion,
  companionRoster,
  feedCompanion,
  renameCompanion,
} from './game/companions.ts';
import {
  activateTravelCompanion,
  travelCompanionsFor,
  unlockTravelCompanion,
} from './game/travelcompanions.ts';
import {
  claimMentorshipMilestone,
  endMentorship,
  mentorshipHistoryPage,
  mentorshipView,
  requestMentorship,
  respondMentorship,
} from './game/mentorship.ts';
import {
  EVENT_KINDS,
  activeEventViews,
  createEvent,
  endEvent,
  eventAnnouncement,
  eventsOverview,
  eventsOverviewPage,
  eventsTotal,
  isEventKind,
  upcomingEventViews,
} from './game/events.ts';
import {
  adjustGold,
  banPlayer,
  grantAdminItem,
  grantAdminXp,
  customizationFor,
  listPlayers,
  listPlayersPage,
  playerDetail,
  recentAdminActivity,
  recentAdminActivityPage,
  setAbilityKnowledge,
  setPlayerRole,
  signOutPlayer,
  unbanPlayer,
  updateCharacterProfile,
} from './game/playermanagement.ts';
import { abandonQuest, acceptQuest, claimMessage, claimQuest, deliverQuestItems } from './game/quests.ts';
import {
  buyBack,
  buybackShelf,
  buyFromMarket,
  cancelListing,
  craft,
  enhance,
  equip,
  listOnMarket,
  marketPage,
  repair,
  salvage,
  sell,
  setKept,
  unequip,
  useConsumableOutOfCombat,
  inventoryView,
} from './game/inventory.ts';
import { applyLoadout, deleteLoadout, renameLoadout, saveLoadout } from './game/loadouts.ts';
import { joinFaction, leaderboards, normalizeLeaderboardTab, profileByName } from './game/social.ts';
import { searchPlayers, SEARCH_LIMIT_DEFAULT } from './game/playersearch.ts';
import {
  BUG_REPORT_MESSAGE_MAX,
  BUG_REPORT_SCREEN_MAX,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  bugReportsTotal,
  recentBugReportsPage,
  recentPlayerReports,
  recentPlayerReportsPage,
  recentPlayerReportsTotal,
  reportBug,
  reportPlayer,
  type ReportReason,
} from './game/reports.ts';
import { buyFactionItem, factionWarHistoryPage, factionWarState, supplyWar } from './game/factionwar.ts';
import {
  createParty,
  inviteToParty,
  invitesFor,
  joinParty,
  kickFromParty,
  leaveParty,
  LOOT_RULES,
  MAX_PARTY_SIZE,
  MIN_PARTY_SIZE,
  openPartyPage,
  partyForChar,
  respondToPartyInvite,
  setReady,
  transferLeadership,
  updateParty,
} from './game/party.ts';
import { LOOT_CHOICES, lootFor, spoilsFor, spoilsPage, spoilsTotal, voteOnRoll } from './game/lootroll.ts';
import {
  createGuild,
  disbandGuild,
  depositGoldToGuild,
  depositItemToGuild,
  guildBankLogPage,
  guildForChar,
  guildInvitesFor,
  inviteToGuild,
  kickFromGuild,
  leaveGuild,
  purchaseGuildUpgrade,
  respondToGuildInvite,
  setGuildAnnouncement,
  setGuildMotto,
  setGuildRank,
  transferGuildLeadership,
  withdrawItemFromGuild,
} from './game/guild.ts';
import { expeditionContributorsPage, expeditionHistoryContributorsPage, expeditionHistoryPage, expeditionView } from './game/expeditions.ts';
import { GUILD_MEMBER_RANKS } from './content/guilds.ts';
import {
  arenaHistoryPage,
  arenaLadderPage,
  arenaView,
  forfeitArenaMatch,
  joinQueue,
  leaveQueue,
  setDefense,
  startAsyncMatch,
  submitArenaAction,
  type ArenaAction,
} from './game/arena.ts';
import { ARENA_TACTICS_IDS } from './content/arena.ts';
import { friendsView, removeFriend, respondToFriendRequest, sendFriendRequest, withdrawFriendRequest } from './game/friends.ts';
import { blockPlayer, unblockPlayer } from './game/blocks.ts';
import { claimMail, deleteMail, mailInbox, mailPage, pingMailbox, readMail, sendMail } from './game/mail.ts';
import { bountyBoard, claimBounty } from './game/bounties.ts';
import { shopFor, buyFromMerchant } from './game/shop.ts';
import { bossStateFor, worldBossAtLocation } from './game/worldboss.ts';
import { bossBoardPage } from './game/bossboard.ts';
import { crossBossAtLocation, crossBossViews, crossBossWorldNames } from './game/crossboss.ts';
import { cadenceView, holdWorld, openWorldNow, resetWorldWindow } from './game/cadence.ts';
import { announce, broadcastPerChar, characterIdsInWorld, forceDisconnect, onlineCharacterIds, onlineCount, broadcastAll, sendToChar } from './hub.ts';
import { sendChatLine, chatHistoryPage, isChatChannel, type ChatDelivery } from './game/chat.ts';
import { applyPresenceUpdate, handleClientMessage } from './hub.ts';
import { requireInternal } from './internal.ts';
import { ALERT_RULES, clampWindow, securityAlerts } from './game/alerts.ts';
import { betaOverview, clampBetaDays } from './game/beta.ts';
import { track } from './game/telemetry.ts';
import { xpToNext } from './game/formulas.ts';

/* ------------------------------------------------------------ validation --- */

/* Only the shape is checked here; domain rules (name policy, allocation, world
 * gates) stay in the game modules so there is exactly one place they can fail. */
const credentialsSchema = schema.object({
  username: schema.string({ min: 1, max: 64 }),
  password: schema.string({ min: 1, max: 200, trim: false }),
});

/* Registration also carries the age attestation. It is a checkbox, not a date
 * of birth: the game stores the moment the box was ticked and nothing more. */
const registerSchema = schema.object({
  username: schema.string({ min: 1, max: 64 }),
  password: schema.string({ min: 1, max: 200, trim: false }),
  ageConfirmed: schema.boolean().optional(),
});

/* The legacy-account attestation uses the same checkbox, asked once. */
const ageConfirmSchema = schema.object({
  ageConfirmed: schema.boolean().optional(),
});

/* Account security: the current password proves the owner, the new one is
 * checked by the same rule as registration. Recovery codes and the reset carry
 * no username from the session: the reset is public and names its own account. */
const changePasswordSchema = schema.object({
  currentPassword: schema.string({ min: 1, max: 200, trim: false }),
  newPassword: schema.string({ min: 1, max: 200, trim: false }),
});

const recoveryCodesSchema = schema.object({
  currentPassword: schema.string({ min: 1, max: 200, trim: false }),
});

const resetPasswordSchema = schema.object({
  username: schema.string({ min: 1, max: 64 }),
  code: schema.string({ min: 1, max: 64 }),
  newPassword: schema.string({ min: 1, max: 200, trim: false }),
});

/* Notices: the client names the rows it has read, or says "all". No text, no
 * kind and no author is accepted, because only the server writes a notice. */
const tradeOfferSchema = schema.object({
  gold: schema.int({ min: 0, max: 5_000_000 }).default(0),
  itemIds: schema.array(schema.string({ min: 1, max: 64 }), { max: 8 }).default([]),
});

const tradeConfirmSchema = schema.object({
  version: schema.int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
});

/* A rename body is one name; the cooldown, the reservation and the audit are
 * the server's. The former-name switch is a boolean and nothing else. */
const characterRenameSchema = schema.object({
  name: schema.string({ min: 1, max: 32 }),
});

const characterFormerlySchema = schema.object({
  show: schema.boolean(),
});

const noticesReadSchema = schema.object({
  ids: schema.array(schema.string({ min: 1, max: 64 }), { max: 200 }).optional(),
  all: schema.boolean().optional(),
});

const notesSeenSchema = schema.object<{ entryId: string }>({
  entryId: schema.string({ min: 1, max: 64 }),
});

const goalKeySchema = schema.object({
  goalKey: schema.string({ min: 1, max: 64 }),
});

// The typed username is checked against the account, so a stolen cookie alone
// cannot close the door.
const accountDeleteSchema = schema.object({
  password: schema.string({ min: 1, max: 200, trim: false }),
  confirmUsername: schema.string({ min: 1, max: 64 }),
});

const characterSchema = schema.object({
  name: schema.string({ min: 1, max: 64 }),
  species: schema.string({ min: 1, max: 64 }),
  origin: schema.string({ min: 1, max: 64 }),
  background: schema.string({ min: 1, max: 64 }),
  alignment: schema.string({ min: 1, max: 32 }).optional(),
  attributes: schema.record(schema.number({ min: 0, max: 99 })).optional(),
  /** Option ids only. The server resolves the art; a path here is just an id it rejects. */
  appearance: schema.record(schema.string({ min: 1, max: 64 })).optional(),
});

/* Social bodies: ids are targets only. The actor always comes from the session. */
const partyCreateSchema = schema.object({
  maxSize: schema.int({ min: MIN_PARTY_SIZE, max: MAX_PARTY_SIZE }).optional(),
  lootRule: schema.enum(LOOT_RULES).optional(),
});

const partyJoinSchema = schema.object({
  partyId: schema.string({ min: 1, max: 64 }),
});

const partyMemberSchema = schema.object({
  charId: schema.string({ min: 1, max: 64 }),
});

const partyReadySchema = schema.object({
  ready: schema.boolean(),
});

const partySettingsSchema = schema.object({
  lootRule: schema.enum(LOOT_RULES).optional(),
  status: schema.enum(['open', 'closed'] as const).optional(),
});

const friendRequestSchema = schema.object({
  name: schema.string({ min: 1, max: 32 }),
});

// A report is a name, a fixed reason and an optional note. Nothing else is
// accepted, so a client cannot stuff state into the operator's list.
const playerReportSchema = schema.object({
  name: schema.string({ min: 1, max: 32 }),
  reason: schema.enum(REPORT_REASONS),
  note: schema.string({ max: REPORT_NOTE_MAX }).optional(),
  // One chat line the reporter could see, if the report is about a line.
  chatId: schema.int({ min: 1 }).optional(),
});

// A bug report is a short message plus the screen the player names. Context
// such as version and commit is captured server-side, so the client cannot
// forge or omit it.
const bugReportSchema = schema.object({
  screen: schema.string({ min: 1, max: BUG_REPORT_SCREEN_MAX }).optional(),
  message: schema.string({ min: 1, max: BUG_REPORT_MESSAGE_MAX }),
});

/** The HTTP path's view of live players; the socket hub passes its own. */
const routeChatDelivery: ChatDelivery = {
  online: () => [...onlineCharacterIds()],
  inWorld: (worldId) => characterIdsInWorld(worldId),
  send: (charId, payload) => sendToChar(charId, payload),
};

/* Mail bodies are validated here for shape and length; ownership and item
 * eligibility are decided in the game module, inside its transaction. */
const mailSendSchema = schema.object({
  toName: schema.string({ min: 1, max: 32 }),
  subject: schema.string({ min: 1, max: 80 }),
  body: schema.string({ min: 0, max: 4000 }),
  gold: schema.int({ min: 0, max: Number.MAX_SAFE_INTEGER }).default(0),
  items: schema
    .array(
      schema.object({
        inventoryId: schema.string({ min: 1, max: 64 }),
        qty: schema.int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
      }),
      { max: 20 },
    )
    .default([]),
});

const mailDeleteSchema = schema.object({
  discardAttachments: schema.boolean().default(false),
});

const partyInviteSchema = schema.object({
  name: schema.string({ min: 1, max: 32 }),
});

const partyInviteResponseSchema = schema.object({
  inviteId: schema.string({ min: 1, max: 64 }),
  accept: schema.boolean(),
});

const raidEnterSchema = schema.object({
  raidId: schema.string({ min: 1, max: 64 }),
});

const contentPatchSchema = schema.object({
  patch: schema.record(schema.number()),
});

/**
 * The upper bound for an operator value. There is no gameplay ceiling any more,
 * so the only limit is the largest integer JavaScript and the database columns
 * (BIGINT in Postgres, 64-bit INTEGER in SQLite) can hold exactly.
 */
const UNBOUNDED = Number.MAX_SAFE_INTEGER;

const adminGoldSchema = schema.object({
  amount: schema.int({ min: -UNBOUNDED, max: UNBOUNDED }),
});

const adminXpSchema = schema.object({
  amount: schema.int({ min: 1, max: UNBOUNDED }),
});

const adminItemSchema = schema.object({
  templateId: schema.string({ min: 1, max: 64 }),
  qty: schema.int({ min: 1, max: UNBOUNDED }).default(1),
  rarity: schema.string({ min: 1, max: 32 }).default('uncommon'),
});

const adminAttrsSchema = schema.object({
  str: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  dex: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  agi: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  vit: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  int: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  wis: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  per: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  cha: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  wil: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  end: schema.int({ min: 1, max: UNBOUNDED }).optional(),
});

const adminProfileSchema = schema.object({
  name: schema.string({ min: 3, max: 16 }).optional(),
  species: schema.string({ min: 1, max: 64 }).optional(),
  origin: schema.string({ min: 1, max: 64 }).optional(),
  background: schema.string({ min: 1, max: 64 }).optional(),
  alignment: schema.enum(['order', 'balance', 'chaos'] as const).optional(),
  talent: schema.string({ min: 1, max: 64 }).optional(),
  physique: schema.string({ min: 1, max: 64 }).optional(),
  bloodline: schema.string({ min: 1, max: 64 }).optional(),
  potential: schema.number({ min: 0.5 }).optional(),
  level: schema.int({ min: 1, max: UNBOUNDED }).optional(),
  xp: schema.int({ min: 0, max: UNBOUNDED }).optional(),
  attrs: adminAttrsSchema.optional(),
  skillPoints: schema.int({ min: 0, max: UNBOUNDED }).optional(),
  attributePoints: schema.int({ min: 0, max: UNBOUNDED }).optional(),
  prestige: schema.int({ min: 0, max: UNBOUNDED }).optional(),
  professions: schema
    .object({
      gathering: schema.int({ min: 0, max: UNBOUNDED }).optional(),
      fishing: schema.int({ min: 0, max: UNBOUNDED }).optional(),
      smithing: schema.int({ min: 0, max: UNBOUNDED }).optional(),
      alchemy: schema.int({ min: 0, max: UNBOUNDED }).optional(),
    })
    .optional(),
  titles: schema.array(schema.string({ max: 80 }), { max: 40 }).optional(),
  faction: schema.string({ max: 64 }).optional(),
  factionRank: schema.int({ min: 0, max: 4 }).optional(),
  factionRep: schema.int({ min: 0, max: UNBOUNDED }).optional(),
});

const adminAbilitySchema = schema.object({
  abilityId: schema.string({ min: 1, max: 64 }),
  action: schema.enum(['learn', 'forget'] as const).default('learn'),
  mastery: schema.int({ min: 0, max: UNBOUNDED }).optional(),
});

const adminRoleSchema = schema.object({
  role: schema.enum(['player', 'admin'] as const),
});

const adminBanSchema = schema.object({
  reason: schema.string({ min: 3, max: 160 }),
  hours: schema.int({ min: 1, max: UNBOUNDED }).optional(),
});

const adminMaintenanceSchema = schema.object({
  enabled: schema.boolean(),
  message: schema.string({ max: 280 }).optional(),
  until: schema.number({ min: 0 }).optional(),
});

const adminEventSchema = schema.object({
  kind: schema.string({ min: 1, max: 16 }),
  label: schema.string({ min: 3, max: 60 }),
  note: schema.string({ max: 200 }).optional(),
  multiplier: schema.number({ min: 1.1 }),
  worldId: schema.string({ min: 1, max: 64 }).optional(),
  durationMinutes: schema.int({ min: 5, max: UNBOUNDED }),
  startsInMinutes: schema.int({ min: 0, max: UNBOUNDED }).optional(),
});

const lootRollSchema = schema.object({
  rollId: schema.string({ min: 1, max: 64 }),
  choice: schema.enum(LOOT_CHOICES),
});

const cosmeticBuySchema = schema.object<{ cosmeticId: string }>({
  cosmeticId: schema.string({ min: 1, max: 48 }),
});
const cosmeticSlotSchema = schema.object<{ slot: CosmeticSlot }>({
  slot: schema.enum(COSMETIC_SLOTS.map((slot) => slot.id)),
});
const storeCheckoutSchema = schema.object<{ productId: string; ageAttested: boolean }>({
  productId: schema.string({ min: 1, max: 64 }),
  ageAttested: schema.boolean(),
});
const storeGachaSchema = schema.object<{ count: number }>({
  count: schema.int({ min: 1, max: 10 }),
});
const storeBoostSchema = schema.object<{ offerId: string }>({
  offerId: schema.string({ min: 1, max: 64 }),
});
const storeRushSchema = schema.object<{ kind: string; tier?: number }>({
  kind: schema.string({ min: 1, max: 64 }),
  tier: schema.int({ min: 1, max: 200 }).optional(),
});
const storeGoldPackSchema = schema.object<{ packId: string }>({
  packId: schema.string({ min: 1, max: 64 }),
});
const passClaimSchema = schema.object<{ tier: number }>({
  tier: schema.int({ min: 1, max: PASS_TIERS.length }),
});
const houseBuySchema = schema.object<{ houseType: string }>({
  houseType: schema.string({ min: 1, max: 32 }),
});
const furnitureBuySchema = schema.object<{ furnitureId: string }>({
  furnitureId: schema.string({ min: 1, max: 48 }),
});
const furniturePlaceSchema = schema.object<{ furnitureId: string; slot: number }>({
  furnitureId: schema.string({ min: 1, max: 48 }),
  slot: schema.int({ min: 1, max: MAX_HOUSE_SLOTS }),
});
const houseSlotSchema = schema.object<{ slot: number }>({
  slot: schema.int({ min: 1, max: MAX_HOUSE_SLOTS }),
});
const houseItemSchema = schema.object<{ inventoryId: string }>({
  inventoryId: schema.string({ min: 1, max: 64 }),
});
const houseNameSchema = schema.object<{ name: string }>({
  name: schema.string({ min: 1, max: MAX_HOUSE_NAME }),
});
const guestbookNoteSchema = schema.object<{ note: string }>({
  note: schema.string({ min: 1, max: MAX_GUESTBOOK_NOTE }),
});
const worldHoldSchema = schema.object<{ hours: number }>({
  hours: schema.int({ min: 1, max: UNBOUNDED }),
});

const guildCreateSchema = schema.object({
  name: schema.string({ min: 3, max: 32 }),
  tag: schema.string({ min: 2, max: 5 }),
  motto: schema.string({ max: 160 }).optional(),
});

const guildInviteSchema = schema.object({
  name: schema.string({ min: 1, max: 32 }),
});

const guildInviteResponseSchema = schema.object({
  inviteId: schema.string({ min: 1, max: 64 }),
  accept: schema.boolean(),
});

const guildRankSchema = schema.object({
  charId: schema.string({ min: 1, max: 64 }),
  rank: schema.enum(GUILD_MEMBER_RANKS),
});

const guildMottoSchema = schema.object({
  motto: schema.string({ max: 160 }),
});

const guildAnnouncementSchema = schema.object({
  text: schema.string({ max: 500 }),
});

const guildItemSchema = schema.object({
  inventoryId: schema.string({ min: 1, max: 64 }),
});

const guildBankItemSchema = schema.object({
  bankId: schema.string({ min: 1, max: 64 }),
});

const guildGoldSchema = schema.object({
  amount: schema.int({ min: 1, max: 1_000_000 }),
});

const guildUpgradeSchema = schema.object({
  upgrade: schema.string({ min: 1, max: 32 }),
});

const arenaDefenseSchema = schema.object({
  tactics: schema.enum(ARENA_TACTICS_IDS).optional(),
  refresh: schema.boolean().optional(),
});

const arenaActionSchema = schema.object({
  matchId: schema.string({ min: 1, max: 64 }),
  action: schema.enum(['attack', 'heavy', 'guard', 'evade', 'ability', 'item', 'forfeit'] as const),
  abilityId: schema.string({ min: 1, max: 64 }).optional(),
  itemId: schema.string({ min: 1, max: 64 }).optional(),
});

const arenaMatchSchema = schema.object({
  matchId: schema.string({ min: 1, max: 64 }),
});

const warSupplySchema = schema.object({
  worldId: schema.string({ min: 1, max: 64 }),
  gold: schema.int({ min: 50, max: 5000 }),
});

const factionVendorSchema = schema.object({
  factionId: schema.string({ min: 1, max: 64 }),
  templateId: schema.string({ min: 1, max: 64 }),
});

const friendRespondSchema = schema.object({
  requestId: schema.string({ min: 1, max: 64 }),
  accept: schema.boolean(),
});

/* --------------------------------------------------------------- helpers --- */

function str(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || value.trim().length === 0)
    throw new HttpError(400, `${field} is required.`, 'bad_input');
  const out = value.trim();
  if (out.length > max) throw new HttpError(400, `${field} is too long.`, 'bad_input');
  return out;
}

function publicBaseUrl(ctx: Ctx): string {
  if (config.publicUrl) return config.publicUrl;
  const protoHeader = String(ctx.req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
  const socket = ctx.req.socket as { encrypted?: boolean };
  const proto = protoHeader || (socket.encrypted ? 'https' : 'http');
  const host = String(ctx.req.headers['x-forwarded-host'] ?? ctx.req.headers.host ?? 'localhost').split(',')[0]!.trim();
  return `${proto}://${host}`;
}

function activeChar(ctx: Ctx): Character {
  if (!ctx.session) throw new HttpError(401, SESSION_ENDED_MESSAGE, 'unauthenticated');
  const char = loadCharacterByUser(ctx.session.userId);
  if (!char) throw new HttpError(400, 'No active character.', 'no_character');
  return char;
}

/** Admin routes are a separate authority boundary: role first, then character. */
function adminChar(ctx: Ctx): Character {
  if (!ctx.session) throw new HttpError(401, SESSION_ENDED_MESSAGE, 'unauthenticated');
  if (ctx.session.role !== 'admin') throw new HttpError(403, 'Admin access required.', 'admin_required');
  return activeChar(ctx);
}

function stateFor(char: Character): ReturnType<typeof buildState> {
  return buildState(char.id);
}

function summariseCharacter(char: Character): Record<string, unknown> {
  return {
    id: char.id,
    name: char.name,
    level: char.level,
    power: char.power,
    species: char.species,
    worldId: char.worldId,
    locationId: char.locationId,
    createdAt: 0,
  };
}

/* ---------------------------------------------------------------- routes --- */

export const routes: RouteDef[] = [
  {
    method: 'GET',
    path: '/api/health',
    public: true,
    handler: (): HealthResponse => {
      const ready = readinessReport();
      return {
        ok: true,
        db: dbHealth() ? 'ok' : 'error',
        ready: ready.ready,
        contentVersion: CONTENT_VERSION,
        uptimeMs: Date.now() - metrics.startedAt,
        online: onlineCount(),
        characters: one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')?.n ?? 0,
        migrations: migrationSummary(),
        maintenance: maintenanceState(),
      };
    },
  },
  {
    method: 'GET',
    path: '/api/version',
    public: true,
    // What a deploy check compares against the local release manifest.
    handler: (): VersionResponse => ({
      ...releaseInfo(),
      node: process.version,
      startedAt: metrics.startedAt,
      maintenance: maintenanceState(),
    }),
  },
  {
    method: 'GET',
    path: '/api/status',
    public: true,
    // Public: checks, counts and versions only. The HTML page uses the same report.
    handler: (): StatusResponse => statusReport(onlineCount()),
  },
  {
    method: 'POST',
    path: '/api/internal/presence',
    public: true,
    handler: (ctx) => {
      requireInternal(ctx);
      const body = (ctx.body ?? {}) as Record<string, unknown>;
      const charId = str(body.charId, 'Character', 64);
      if (typeof body.online !== 'boolean') {
        throw new HttpError(400, 'Presence online must be a boolean.', 'invalid_input');
      }
      const number = (value: unknown): number | undefined =>
        typeof value === 'number' && Number.isFinite(value) ? value : undefined;
      return applyPresenceUpdate({
        charId,
        online: body.online,
        name: typeof body.name === 'string' ? body.name.slice(0, 40) : undefined,
        level: number(body.level),
        power: number(body.power),
        worldId: typeof body.worldId === 'string' ? body.worldId : undefined,
        locationId: typeof body.locationId === 'string' ? body.locationId : undefined,
      });
    },
  },
  {
    method: 'POST',
    path: '/api/internal/ws-message',
    public: true,
    handler: (ctx) => {
      requireInternal(ctx);
      const body = (ctx.body ?? {}) as Record<string, unknown>;
      const charId = str(body.charId, 'Character', 64);
      const char = loadCharacter(charId);
      if (!char) throw new HttpError(404, 'Unknown character.', 'no_character');
      const message = body.message;
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        throw new HttpError(400, 'Message must be an object.', 'invalid_input');
      }
      return { replies: handleClientMessage(charId, char.userId, message as Record<string, unknown>) };
    },
  },
  {
    method: 'GET',
    path: '/api/health/ready',
    public: true,
    handler: (ctx) => {
      const report = readinessReport();
      ctx.json(report.ready ? 200 : 503, report);
    },
  },
  {
    method: 'GET',
    path: '/api/metrics',
    public: true,
    handler: (): MetricsResponse => {
      const snapshot = metricsSnapshot();
      const memory = process.memoryUsage();
      const database = dbStats();
      return {
        service: 'age-of-the-multiverse',
        node: process.version,
        pid: process.pid,
        uptimeMs: snapshot.uptimeMs,
        startedAt: snapshot.startedAt,
        requests: snapshot.requests,
        responses: snapshot.responses,
        errors: snapshot.errors,
        lastErrorAt: snapshot.lastErrorAt,
        sockets: { opened: snapshot.wsOpened, closed: snapshot.wsClosed, online: onlineCount() },
        memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed },
        queries: queryStats(10),
        database: {
          bytes: dbSizeBytes(),
          characters: one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')?.n ?? 0,
          users: one<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0,
          kind: dbKind,
          pool: database.primary,
          replica: database.replica,
          reads: {
            primary: database.primaryQueries,
            replica: database.replicaQueries,
            fallbacks: database.replicaFallbacks,
          },
        },
        migrations: migrationSummary(),
        contentVersion: CONTENT_VERSION,
      };
    },
  },
  {
    method: 'GET',
    path: '/api/metrics/summary',
    public: true,
    handler: () => ({
      users: one<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0,
      characters: one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')?.n ?? 0,
      online: onlineCount(),
      fights: one<{ n: number }>('SELECT COUNT(*) AS n FROM encounters')?.n ?? 0,
      listings: one<{ n: number }>('SELECT COUNT(*) AS n FROM market WHERE status = ?', 'open')?.n ?? 0,
      chunks: tableCount(),
    }),
  },
  {
    method: 'GET',
    path: '/api/events',
    public: true,
    handler: () => ({ events: activeEventViews(), serverNow: Date.now() }),
  },
  {
    // The quiet tomorrow line is its own small read, so the main state payload
    // keeps its size budget. World-filtered and capped like the live strip.
    method: 'GET',
    path: '/api/events/upcoming',
    handler: (ctx) => {
      const now = Date.now();
      const at = new Date(now);
      const nextDay = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1);
      return {
        upcoming: upcomingEventViews(activeChar(ctx).worldId, nextDay, 86_400_000),
        serverNow: now,
      };
    }
  },
  /* ------------------------------------------------------------ companions --- */
  {
    // The roster is authenticated but static: all six cards, locked ones with
    // their printed condition. No id here is trusted as ownership.
    method: 'GET',
    path: '/api/companions',
    handler: (ctx) => companionRoster(activeChar(ctx).id),
  },
  {
    method: 'POST',
    path: '/api/companions/:id/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`companions:${char.id}`, 30, 60_000);
      return claimCompanion(char.id, String(ctx.params.id ?? ''));
    },
  },
  {
    method: 'POST',
    path: '/api/companions/:id/activate',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`companions:${char.id}`, 30, 60_000);
      return { roster: activateCompanion(char.id, String(ctx.params.id ?? '')), message: 'Companion switched.' };
    },
  },
  {
    method: 'POST',
    path: '/api/companions/:id/rename',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`companions:${char.id}`, 30, 60_000);
      const body = validateBody(schema.object({ name: schema.string({ max: 40 }) }), ctx.body);
      return renameCompanion(char.id, String(ctx.params.id ?? ''), body.name);
    },
  },
  {
    method: 'POST',
    path: '/api/companions/:id/feed',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`companions:${char.id}`, 30, 60_000);
      const body = validateBody(schema.object({ inventoryId: schema.string({ min: 1, max: 80 }) }), ctx.body);
      return feedCompanion(char.id, String(ctx.params.id ?? ''), body.inventoryId);
    },
  },
  /* ------------------------------------------------------- travel companions --- */
  {
    // The roster is authenticated: all cards, locked ones with their printed
    // condition. Ownership is per character, never per account.
    method: 'GET',
    path: '/api/travel-companions',
    handler: (ctx) => travelCompanionsFor(activeChar(ctx).id),
  },
  {
    method: 'POST',
    path: '/api/travel-companions/:id/unlock',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`travel-companions:${char.id}`, 30, 60_000);
      const result = unlockTravelCompanion(char.id, String(ctx.params.id ?? ''));
      return { state: buildState(char.id), message: result.message, travelCompanions: result.view };
    },
  },
  {
    method: 'POST',
    path: '/api/travel-companions/:id/activate',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`travel-companions:${char.id}`, 30, 60_000);
      const result = activateTravelCompanion(char.id, String(ctx.params.id ?? ''));
      return { state: buildState(char.id), message: result.message, travelCompanions: result.view };
    },
  },
  /* ------------------------------------------------------------ mentorship --- */
  {
    method: 'GET',
    path: '/api/mentorship',
    handler: (ctx) => mentorshipView(activeChar(ctx).id),
  },
  {
    method: 'GET',
    path: '/api/mentorship/history',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mentorship:${char.id}`, 60, 60_000);
      return mentorshipHistoryPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'POST',
    path: '/api/mentorship/request',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mentorship:${char.id}`, 20, 60_000);
      const body = validateBody(schema.object({ name: schema.string({ min: 1, max: 40 }) }), ctx.body);
      return requestMentorship(char, body.name);
    },
  },
  {
    method: 'POST',
    path: '/api/mentorship/accept',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mentorship:${char.id}`, 20, 60_000);
      const body = validateBody(schema.object({ id: schema.string({ min: 1, max: 80 }) }), ctx.body);
      return respondMentorship(char, body.id, true);
    },
  },
  {
    method: 'POST',
    path: '/api/mentorship/decline',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mentorship:${char.id}`, 20, 60_000);
      const body = validateBody(schema.object({ id: schema.string({ min: 1, max: 80 }) }), ctx.body);
      return respondMentorship(char, body.id, false);
    },
  },
  {
    method: 'POST',
    path: '/api/mentorship/end',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mentorship:${char.id}`, 20, 60_000);
      const body = validateBody(schema.object({ id: schema.string({ min: 1, max: 80 }) }), ctx.body);
      return endMentorship(char, body.id);
    },
  },
  {
    method: 'POST',
    path: '/api/mentorship/milestones/:id/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mentorship:${char.id}`, 20, 60_000);
      const body = validateBody(schema.object({ milestoneId: schema.string({ min: 1, max: 40 }) }), ctx.body);
      return claimMentorshipMilestone(char, String(ctx.params.id ?? ''), body.milestoneId);
    },
  },
  {
    method: 'GET',
    path: '/api/bootstrap',
    public: true,
    // Content only changes with a deploy, so it is cheap to reuse for five
    // minutes and every repeat read revalidates with a 304.
    cacheControl: 'public, max-age=300',
    etag: () => `"bootstrap-${CONTENT_VERSION}"`,
    handler: () => {
      const windows = new Map(cadenceView().windows.map((entry) => [entry.worldId, entry]));
      return {
        contentVersion: CONTENT_VERSION,
        // Born strength travels with the species card, plus the line the card
        // prints, so the client never formats a percentage itself.
        species: SPECIES.map((species) => ({
          ...species,
          percentText: speciesPercentLine(species.percentBonus),
        })),
        // Creation names what each choice actually grants; closed origins stay
        // listed with their opening date so the choice is honest before submit.
        backgrounds: BACKGROUNDS.map((background) => ({
          ...background,
          abilityName: ABILITY_BY_ID.get(background.ability)?.name ?? background.ability,
          itemName: ITEM_BY_ID.get(background.itemTemplate)?.name ?? background.itemTemplate,
        })),
        origins: ORIGINS.map((origin) => ({
          ...origin,
          open: windows.get(origin.id)?.open ?? true,
          opensOn: windows.get(origin.id)?.opensOn ?? '',
        })),
        talents: TALENTS.map(({ id, name, description }) => ({ id, name, description })),
        physiques: PHYSIQUES.map(({ id, name, description }) => ({ id, name, description })),
        bloodlines: BLOODLINES.map(({ id, name, description }) => ({ id, name, description })),
        worlds: WORLDS.map((w) => ({
          id: w.id,
          name: w.name,
          tier: w.tier,
          tagline: w.tagline,
          palette: w.palette,
          minPower: w.minPower,
          image: w.image,
          hubLocation: w.hubLocation,
          // Where the door from the Crossroads lands, which is the hub for every world but Ninefold.
          gateLocation:
            PORTALS.find(
              (p) => LOCATION_BY_ID.get(p.to)?.worldId === w.id && LOCATION_BY_ID.get(p.from)?.worldId !== w.id,
            )?.to ?? w.hubLocation,
        })),
        attributeKeys: ATTR_KEYS,
        rarities: RARITIES,
        trees: ['martial', 'ki', 'arcane', 'cursed', 'divine', 'tech'],
        // The creation step and the Mirror read the same catalog: option ids,
        // labels, art and tints, the species defaults and one base path per build.
        customization: customizationCatalog(),
      };
    },
  },
  {
    method: 'GET',
    path: '/api/codex',
    public: true,
    // A signed-in reader also gets their own discovery state and tiers. A guest
    // gets the catalogue with every recipe visible, because nothing here is a
    // secret: discovery only decides what this character may craft.
    handler: (ctx) => {
      const char = ctx.session ? loadCharacterByUser(ctx.session.userId) : null;
      const learned = char ? learnedRecipeIds(char.id) : new Set<string>();
      const ledger = char ? ledgerMap(char.id) : null;
      return {
        worlds: WORLDS.map((w) => ({
          id: w.id,
          name: w.name,
          tier: w.tier,
          tagline: w.tagline,
          lore: w.lore,
          minPower: w.minPower,
          hazards: w.hazards,
          palette: w.palette,
          image: w.image,
          locations: w.locations.map((l) => ({
            id: l.id,
            name: l.name,
            kind: l.kind,
            danger: l.danger,
            description: l.description,
          })),
        })),
        abilities: ABILITIES.map((a) => ({
          id: a.id,
          name: a.name,
          tree: a.tree,
          category: a.category,
          rarity: a.rarity,
          description: a.description,
          power: a.power,
          element: a.element,
          cost: a.cost,
          cooldown: a.cooldown,
          minLevel: a.minLevel,
          questOnly: Boolean(a.questOnly),
          icon: a.icon,
        })),
        bestiary: BESTIARY.map((e) => {
          const base = {
            id: e.id,
            name: e.name,
            level: e.level,
            archetype: e.archetype,
            lore: e.lore,
            icon: e.icon,
            isBoss: 'isBoss' in e,
            weak: e.weak,
            resist: e.resist,
          };
          if (!char || !ledger) return base;
          const row = ledger.get(e.id);
          return {
            ...base,
            faced: row?.faced ?? 0,
            felled: row?.felled ?? 0,
            firstFelledAt: row?.firstFelledAt ?? null,
          };
        }),
        items: ITEM_TEMPLATES.map((i) => ({
          id: i.id,
          name: i.name,
          kind: i.kind,
          slot: i.slot,
          tier: i.tier,
          icon: i.icon,
          minLevel: i.minLevel,
          desc: i.desc,
        })),
        rarities: RARITIES,
        factions: FACTIONS,
        quests: QUESTS.map((q) => ({
          id: q.id,
          name: q.name,
          world: q.world,
          minLevel: q.minLevel,
          giverName: q.giverName,
          text: q.text,
        })),
        locations: LOCATIONS.map((l) => ({
          id: l.id,
          name: l.name,
          worldId: l.worldId,
          kind: l.kind,
          danger: l.danger,
        })),
        npcs: NPCS.map((n) => ({
          id: n.id,
          name: n.name,
          title: n.title,
          role: n.role,
          locationId: n.locationId,
          greeting: n.greeting,
        })),
        portals: PORTALS.map((p) => ({
          id: p.id,
          from: p.from,
          to: p.to,
          name: p.name,
          requirement: p.requirement,
          toll: p.toll,
          flavor: p.flavor,
        })),
        worldBosses: WORLD_BOSSES.map((w) => ({
          id: w.id,
          bossId: w.bossId,
          worldId: w.worldId,
          locationId: w.locationId,
          maxHp: w.maxHp,
          respawnMinutes: w.respawnMinutes,
          callToArms: w.callToArms,
        })),
        recipes: RECIPES.map((recipe) => ({
          id: recipe.id,
          name: recipe.name,
          output: recipe.output,
          qty: recipe.qty,
          gold: recipe.gold,
          materials: recipe.materials,
          minLevel: recipe.minLevel,
          description: recipe.description,
          profession: recipe.profession,
          tier: recipe.tier,
          discovery: recipe.discovery,
          // Only gear rolls quality; a potion or a bar never does.
          rollsQuality: (EQUIPMENT_KINDS as readonly string[]).includes(ITEM_BY_ID.get(recipe.output)?.kind ?? ''),
          unlock: discoveryHint(recipe),
          learned: char ? recipeLearned(char, learned, recipe) : true,
          locked: char ? recipeLock(char, learned, recipe) : null,
        })),
        summary: char
          ? {
              distinctFaced: [...ledger!.values()].filter(
                (row) => (row.faced ?? 0) > 0 && BESTIARY_IDS.has(row.enemyId),
              ).length,
              distinctFelled: [...ledger!.values()].filter(
                (row) => (row.felled ?? 0) > 0 && BESTIARY_IDS.has(row.enemyId),
              ).length,
              total: BESTIARY.length,
              bossesFelled: BESTIARY_BOSSES.filter((b) => (ledger!.get(b.id)?.felled ?? 0) > 0).length,
              bossesTotal: BESTIARY_BOSSES.length,
            }
          : undefined,
        professions: char ? professionViews(char) : [],
        crafting: {
          tierThresholds: TIER_THRESHOLDS,
          quality: TIER_THRESHOLDS.map((_, index) => ({ tier: index + 1, chances: qualityChances(index + 1) })),
          refund: TIER_THRESHOLDS.map((_, index) => ({ tier: index + 1, chance: refundChance(index + 1) })),
          gatherBonusTier: GATHER_BONUS_TIER,
          alchemyBonusTier: ALCHEMY_BONUS_TIER,
        },
        xpCurve: Array.from({ length: 12 }, (_, i) => ({ level: i + 1, xp: xpToNext(i + 1) })),
      };
    },
  },
  {
    method: 'POST',
    path: '/api/auth/register',
    public: true,
    handler: (ctx) => {
      rateLimit(`auth:${ctx.ip}`, config.limits.authAttempts.limit, config.limits.authAttempts.windowMs);
      const body = validateBody(registerSchema, ctx.body);
      if (body.ageConfirmed !== true) {
        throw new HttpError(
          400,
          'You must confirm you are 13 or older to create an account.',
          'age_confirmation_required',
        );
      }
      const nameError = validUsername(body.username);
      if (nameError) throw new HttpError(400, nameError, 'bad_username');
      const passError = validPassword(body.password);
      if (passError) throw new HttpError(400, passError, 'bad_password');
      // A deleted account's name is refused exactly like a live one: the same
      // status and the same words, so nothing reveals which names once existed.
      if (findUserByName(body.username) || nameIsTombstoned('username', body.username)) {
        throw new HttpError(
          409,
          'That username cannot be used. Sign in if it is yours, or choose another.',
          'username_taken',
        );
      }
      const user = createUser(body.username, body.password, Date.now());
      track('account_created', { userId: user.id });
      const token = createSession(user.id);
      ctx.cookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS);
      return { user: { id: user.id, username: user.username, role: user.role }, characters: [] };
    },
  },
  {
    // Accounts made before the gate existed have no stamp. They are asked once,
    // on the next sign-in, and this is the call that records their answer. The
    // attestation is required in the body, so the call cannot pass without the
    // same checkbox the screen demands.
    method: 'POST',
    path: '/api/auth/confirm-age',
    handler: (ctx) => {
      rateLimit(`age:${ctx.ip}`, 20, 60_000);
      const body = validateBody(ageConfirmSchema, ctx.body);
      if (body.ageConfirmed !== true) {
        throw new HttpError(
          400,
          'You must confirm you are 13 or older to continue.',
          'age_confirmation_required',
        );
      }
      const userId = ctx.session!.userId;
      confirmAge(userId);
      audit(userId, 'auth.age_confirmed', {});
      return { ok: true, ageConfirmed: true };
    },
  },
  {
    method: 'POST',
    path: '/api/auth/login',
    public: true,
    handler: (ctx) => {
      rateLimit(`auth:${ctx.ip}`, config.limits.authAttempts.limit, config.limits.authAttempts.windowMs);
      const body = validateBody(credentialsSchema, ctx.body);
      // Key the name limiter with this connection's IP. A stranger on another IP
      // must not be able to spend the owner's attempts and lock the name out.
      rateLimit(
        `auth:user:${body.username.trim().toLowerCase()}:${ctx.ip}`,
        config.limits.authAttempts.limit,
        config.limits.authAttempts.windowMs,
      );
      const user = findUserByName(body.username);
      const passwordOk = loginPasswordMatches(user, body.password);
      if (!user || !passwordOk) {
        // Bounded by the auth rate limit and useful to the anomaly rules; the
        // attempted name is kept for the operator, never the password.
        audit(null, 'auth_failed', { username: body.username.slice(0, 64), ip: ctx.ip });
        throw new HttpError(401, 'Wrong username or password.', 'bad_credentials');
      }
      if (banIsActive(user)) {
        const until = user.banned_until
          ? ` until ${new Date(user.banned_until).toLocaleString()}`
          : ' until an operator lifts it';
        const reason = user.ban_reason ? ` Reason: ${user.ban_reason}.` : '';
        throw new HttpError(
          403,
          `This account is banned${until}.${reason} Questions or appeals: jiinzaa@gmail.com.`,
          'account_banned',
        );
      }
      const token = createSession(user.id);
      ctx.cookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS);
      const chars = charactersForUser(user.id).map(summariseCharacter);
      return {
        user: { id: user.id, username: user.username, role: user.role },
        characters: chars,
        active: user.active_char,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/auth/logout',
    handler: (ctx) => {
      const char = loadCharacterByUser(ctx.session!.userId);
      if (ctx.token) destroySession(ctx.token);
      ctx.clearCookie(SESSION_COOKIE);
      if (char) {
        // A live trade gets a short grace, then expires with nothing moved.
        graceTradeOnLogout(char.id);
        forceDisconnect(char.id);
      }
      return { ok: true };
    },
  },
  {
    // A new password ends every other session, keeps this one, and closes the
    // account's live sockets. A refused current password changes nothing.
    method: 'POST',
    path: '/api/auth/change-password',
    handler: (ctx) => {
      const userId = ctx.session!.userId;
      rateLimit(`pwchange:${userId}:${ctx.ip}`, 5, 900_000);
      const body = validateBody(changePasswordSchema, ctx.body);
      const user = one<UserRow>('SELECT * FROM users WHERE id = ?', userId);
      if (!user) throw new HttpError(401, 'Your session has ended. Sign in again.', 'no_session');
      const passError = validPassword(body.newPassword);
      if (passError) throw new HttpError(400, passError, 'bad_password');
      if (!verifyPassword(body.currentPassword, user.pass_hash)) refusePasswordChange(user, ctx.ip);
      if (verifyPassword(body.newPassword, user.pass_hash)) {
        throw new HttpError(400, 'The new password is the same as the current one.', 'password_unchanged');
      }
      return changePassword(user, ctx.token, body.newPassword, ctx.ip);
    },
  },
  {
    // A fresh set of eight codes, shown once in this response and never again.
    // The old set dies inside the same transaction.
    method: 'POST',
    path: '/api/auth/recovery-codes',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const userId = ctx.session!.userId;
      rateLimit(`recovery:${userId}:${ctx.ip}`, 5, 3_600_000);
      const body = validateBody(recoveryCodesSchema, ctx.body);
      const user = one<UserRow>('SELECT * FROM users WHERE id = ?', userId);
      if (!user) throw new HttpError(401, 'Your session has ended. Sign in again.', 'no_session');
      if (!verifyPassword(body.currentPassword, user.pass_hash)) refusePasswordChange(user, ctx.ip);
      const codes = createRecoveryCodes(user.id);
      return { codes, createdAt: recoveryStatus(user.id).createdAt };
    },
  },
  {
    // Counts and the date of the set. Never a code, never a hash.
    method: 'GET',
    path: '/api/auth/recovery-codes',
    cacheControl: 'no-store',
    handler: (ctx) => recoveryStatus(ctx.session!.userId),
  },
  {
    // The way back in without email. The cookie this request carried is not
    // replaced: every session of the account is gone, including that one.
    method: 'POST',
    path: '/api/auth/reset-password',
    public: true,
    handler: (ctx) => {
      const body = validateBody(resetPasswordSchema, ctx.body);
      const name = body.username.trim().toLowerCase().slice(0, 64);
      rateLimit(`reset:ip:${ctx.ip}`, 10, 900_000);
      rateLimit(`reset:user:${name}:${ctx.ip}`, 5, 900_000);
      const passError = validPassword(body.newPassword);
      if (passError) throw new HttpError(400, passError, 'bad_password');
      return { ok: true, ...resetPassword(body.username, body.code, body.newPassword, ctx.ip) };
    },
  },
  {
    // The board, newest first. The count of unread rows travels with it, so the
    // panel and the rail badge read one answer.
    method: 'GET',
    path: '/api/notices',
    cacheControl: 'no-store',
    handler: (ctx) => noticesFor(activeChar(ctx).id),
  },
  {
    // Idempotent by design: an id that is not this character's own changes
    // nothing, and a repeat read is the same answer.
    method: 'POST',
    path: '/api/notices/read',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`notices:${char.id}`, 120, 60_000);
      const body = validateBody(noticesReadSchema, ctx.body ?? {});
      return markNoticesRead(char.id, body);
    },
  },
  {
    // The feed, newest first, with this account's marker and unread count. The
    // notes are the same for everyone; only the marker is personal. `before`
    // reads the next page of older entries.
    method: 'GET',
    path: '/api/notes',
    cacheControl: 'no-store',
    handler: (ctx) => notesFor(ctx.session!.userId, { before: ctx.query.get('before') }),
  },
  {
    // Opening the panel advances the marker to the newest entry it names. An
    // unknown id is refused before any write, and an older id never moves the
    // marker backwards. Idempotent: reading the notes cannot grant anything.
    method: 'POST',
    path: '/api/notes/seen',
    handler: (ctx) => {
      const userId = ctx.session!.userId;
      rateLimit(`notes:${userId}`, 30, 60_000);
      const body = validateBody(notesSeenSchema, ctx.body);
      return markNotesSeen(userId, body.entryId);
    },
  },
  /* -------------------------------------------------------------- trade --- */
  {
    // The panel reads this on open and every few seconds while a trade is live.
    method: 'GET',
    path: '/api/trade',
    cacheControl: 'no-store',
    handler: (ctx) => ({ trade: tradeViewFor(activeChar(ctx)) }),
  },
  {
    // Every refusal here is the same refusal, whoever the target is.
    method: 'POST',
    path: '/api/trade/invite',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      const body = validateBody(friendRequestSchema, ctx.body);
      return { trade: inviteTrade(char, body.name), message: 'Invitation sent.' };
    },
  },
  {
    method: 'POST',
    path: '/api/trade/accept',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      return { trade: acceptTrade(char), message: 'Trade open. Build your offer.' };
    },
  },
  {
    // Silent by design: the inviter gets no mail, notice or chat line.
    method: 'POST',
    path: '/api/trade/decline',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      return { trade: null, ...declineTrade(char) };
    },
  },
  {
    method: 'POST',
    path: '/api/trade/cancel',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      return { trade: null, ...cancelTrade(char) };
    },
  },
  {
    // Any change clears both locks and both confirmations, and bumps the
    // version the confirmation must name.
    method: 'POST',
    path: '/api/trade/offer',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      const body = validateBody(tradeOfferSchema, ctx.body ?? {});
      return { trade: setTradeOffer(char, body.gold, body.itemIds), message: 'Offer saved. Both locks cleared.' };
    },
  },
  {
    method: 'POST',
    path: '/api/trade/lock',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      return { trade: lockTrade(char), message: 'Your side is locked.' };
    },
  },
  {
    method: 'POST',
    path: '/api/trade/unlock',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      return { trade: unlockTrade(char), message: 'Your side is unlocked.' };
    },
  },
  {
    // The version is what the player looked at. A stale one is refused before
    // any row is touched, and the client re-renders the current offer.
    method: 'POST',
    path: '/api/trade/confirm',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`trade:${char.id}`, 120, 60_000);
      const body = validateBody(tradeConfirmSchema, ctx.body);
      return confirmTrade(char, body.version);
    },
  },
  /* --------------------------------------------------------- first steps --- */
  {
    // Hide the card. Permanent for this character until the Oracle is asked
    // again; no badge, no reminder, no count on the nav.
    method: 'POST',
    path: '/api/firststeps/dismiss',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`firststeps:${char.id}`, 30, 60_000);
      const view = dismissFirstSteps(char);
      return { state: buildState(char.id), message: 'First Steps hidden.', firstSteps: view };
    },
  },
  {
    // The Oracle uses the same door. Exposed so a client can bring the card
    // back without pretending to complete a step.
    method: 'POST',
    path: '/api/firststeps/show',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`firststeps:${char.id}`, 30, 60_000);
      showFirstSteps(char.id);
      return { state: buildState(char.id), message: 'First Steps are back on the world view.' };
    },
  },
  {
    // One hint, gone for this character. An unknown id changes nothing.
    method: 'POST',
    path: '/api/firststeps/hint/dismiss',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`firststeps:${char.id}`, 30, 60_000);
      const body = (ctx.body ?? {}) as { id?: string };
      dismissPanelHint(char.id, str(body.id, 'Hint', 32));
      return { state: buildState(char.id) };
    },
  },
  {
    // Your data, in your hands. A read: one audit row with counts, nothing else.
    method: 'GET',
    path: '/api/account/export',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const userId = ctx.session!.userId;
      rateLimit(`account:export:${userId}`, 5, 3_600_000);
      const user = one<UserRow>('SELECT * FROM users WHERE id = ?', userId);
      if (!user) throw new HttpError(401, 'Your session has ended. Sign in again.', 'no_session');
      return exportAccount(user);
    },
  },
  {
    // Your door, closed. Refusals change nothing; a success removes the account,
    // its characters and every row that belongs to them, and clears the cookie.
    method: 'POST',
    path: '/api/account/delete',
    handler: (ctx) => {
      const userId = ctx.session!.userId;
      rateLimit(`account:delete:${userId}`, 5, 3_600_000);
      const body = validateBody(accountDeleteSchema, ctx.body);
      const user = one<UserRow>('SELECT * FROM users WHERE id = ?', userId);
      if (!user) throw new HttpError(401, 'Your session has ended. Sign in again.', 'no_session');
      const result = deleteAccount(user, body);
      // The session row is gone with the account; the cookie must go too, so a
      // reload lands on the sign-in card and not on a 401 loop.
      ctx.clearCookie(SESSION_COOKIE);
      return result;
    },
  },
  {
    method: 'GET',
    path: '/api/me',
    handler: (ctx) => {
      const user = one<{
        id: string;
        username: string;
        active_char: string | null;
        role: 'player' | 'admin';
        age_confirmed_at: number | null;
      }>('SELECT id, username, active_char, role, age_confirmed_at FROM users WHERE id = ?', ctx.session!.userId);
      const characters = charactersForUser(ctx.session!.userId);
      const active = user?.active_char && characters.some((c) => c.id === user.active_char) ? user.active_char : null;
      // Retroactive achievement extras settle here, so a record earned before the
      // rewards existed pays its new power on the first load after the update.
      if (active) syncAchievementRewards(active);
      return {
        user: {
          id: user!.id,
          username: user!.username,
          role: user!.role,
          ageConfirmed: user!.age_confirmed_at !== null,
        },
        characters: characters.map(summariseCharacter),
        active,
        state: active ? buildState(active) : null,
      };
    },
  },
  {
    method: 'GET',
    path: '/api/state',
    handler: (ctx) => buildState(activeChar(ctx).id),
  },
  {
    method: 'GET',
    path: '/api/admin/content',
    handler: (ctx) => {
      adminChar(ctx);
      const entries = contentEntries();
      const overrides = entries.reduce(
        (total, entry) => total + entry.fields.filter((field) => field.overridden).length,
        0,
      );
      return {
        revision: contentRevision(),
        kinds: CONTENT_KINDS,
        entries,
        overrides,
        audit: recentContentAudit(25),
      };
    },
  },
  {
    method: 'GET',
    path: '/api/admin/audit',
    cacheControl: 'no-store',
    handler: (ctx) => {
      adminChar(ctx);
      const raw = Number(ctx.query.get('limit') ?? 25);
      const limit = Number.isFinite(raw) ? raw : 25;
      const before = (ctx.query.get('before') ?? '').slice(0, 80);
      return recentContentAuditPage(limit, before || null);
    },
  },
  {
    method: 'GET',
    path: '/api/admin/alerts',
    handler: (ctx) => {
      adminChar(ctx);
      // The response reports the window the rules actually used.
      const windowMinutes = clampWindow(Number(ctx.query.get('window') ?? 60));
      return {
        generatedAt: Date.now(),
        windowMinutes,
        alerts: securityAlerts(windowMinutes),
        rules: ALERT_RULES,
      };
    },
  },
  {
    method: 'GET',
    path: '/api/admin/beta',
    handler: (ctx) => {
      adminChar(ctx);
      return betaOverview(clampBetaDays(Number(ctx.query.get('days') ?? 14)));
    },
  },
  /* ------------------------------------------------- operator: paperdoll ------ */
  {
    method: 'GET',
    path: '/api/admin/paperdoll',
    handler: (ctx) => {
      adminChar(ctx);
      const list = (key: string): string[] =>
        (ctx.query.get(key) ?? '')
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean);
      const picks: Record<string, string> = {};
      for (const [field, key] of [
        ['hairStyle', 'hair'],
        ['eyes', 'eyes'],
        ['smile', 'smile'],
        ['ears', 'ears'],
        ['skinTone', 'skin'],
      ] as const) {
        const value = ctx.query.get(key);
        if (value) picks[field] = value;
      }
      return paperdollPreview({
        species: ctx.query.get('species') ?? 'human',
        build: ctx.query.get('build') ?? 'athletic',
        presentation: ctx.query.get('presentation') ?? 'masculine',
        picks,
        equipment: list('equipment'),
        cosmetic: ctx.query.get('cosmetic'),
        hidden: list('hidden'),
      });
    },
  },
  {
    method: 'GET',
    path: '/api/admin/paperdoll/matrix',
    handler: (ctx) => {
      adminChar(ctx);
      return { bySlot: equipmentBySlot() };
    },
  },
  /* ------------------------------------------------- operator: world windows --- */
  {
    method: 'POST',
    path: '/api/admin/worlds/:worldId/open',
    handler: (ctx) => {
      const char = adminChar(ctx);
      rateLimit(`admin-worlds:${char.id}`, 30, 60_000);
      const worldId = String(ctx.params.worldId ?? '');
      const cadence = openWorldNow(worldId, char.id);
      return { cadence, message: `${WORLD_BY_ID.get(worldId)?.name ?? 'The world'} opens now.` };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/worlds/:worldId/hold',
    handler: (ctx) => {
      const char = adminChar(ctx);
      rateLimit(`admin-worlds:${char.id}`, 30, 60_000);
      const worldId = String(ctx.params.worldId ?? '');
      const body = validateBody(worldHoldSchema, ctx.body ?? {});
      const cadence = holdWorld(worldId, body.hours, char.id);
      return { cadence, message: `Held ${WORLD_BY_ID.get(worldId)?.name ?? 'the world'} for ${body.hours} hours.` };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/worlds/:worldId/reset',
    handler: (ctx) => {
      const char = adminChar(ctx);
      rateLimit(`admin-worlds:${char.id}`, 30, 60_000);
      const worldId = String(ctx.params.worldId ?? '');
      const cadence = resetWorldWindow(worldId, char.id);
      return { cadence, message: 'Back on the scheduled window.' };
    },
  },
  {
    method: 'GET',
    path: '/api/admin/content/:kind/:id',
    handler: (ctx) => {
      adminChar(ctx);
      const kind = String(ctx.params.kind ?? '');
      if (!isContentKind(kind)) throw new HttpError(404, 'Content entry not found.', 'content_not_found');
      const entry = contentEntry(kind, String(ctx.params.id ?? ''));
      if (!entry) throw new HttpError(404, 'Content entry not found.', 'content_not_found');
      return { revision: contentRevision(), entry };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/content/:kind/:id',
    handler: (ctx) => {
      const char = adminChar(ctx);
      rateLimit(`admin-content:${char.id}`, 30, 60_000);
      const kind = String(ctx.params.kind ?? '');
      if (!isContentKind(kind)) throw new HttpError(404, 'Content entry not found.', 'content_not_found');
      const body = validateBody(contentPatchSchema, ctx.body ?? {});
      const result = updateContent(kind, String(ctx.params.id ?? ''), body.patch, char.id, ctx.session!.userId);
      broadcastAll({
        type: 'content',
        revision: result.revision,
        kind,
        contentId: result.entry.id,
        reason: 'updated',
      });
      return result;
    },
  },
  {
    method: 'POST',
    path: '/api/admin/content/:kind/:id/reset',
    handler: (ctx) => {
      const char = adminChar(ctx);
      rateLimit(`admin-content:${char.id}`, 30, 60_000);
      const kind = String(ctx.params.kind ?? '');
      if (!isContentKind(kind)) throw new HttpError(404, 'Content entry not found.', 'content_not_found');
      const result = resetContent(kind, String(ctx.params.id ?? ''), char.id);
      broadcastAll({
        type: 'content',
        revision: result.revision,
        kind,
        contentId: result.entry.id,
        reason: 'reset',
      });
      return result;
    },
  },
  /* -------------------------------------------------- operator: players ----- */
  {
    method: 'GET',
    path: '/api/admin/players',
    handler: (ctx) => {
      adminChar(ctx);
      const query = (ctx.query.get('query') ?? '').slice(0, 64);
      const rawLimit = Number(ctx.query.get('limit') ?? 25);
      const limit = Number.isFinite(rawLimit) ? rawLimit : 25;
      const before = (ctx.query.get('before') ?? '').slice(0, 80);
      const accountPage = listPlayersPage(query, limit, before || null);
      const activityPage = recentAdminActivityPage(25);
      return {
        players: accountPage.players,
        total: accountPage.total,
        playersTotal: accountPage.total,
        pageSize: accountPage.pageSize,
        playersPageSize: accountPage.pageSize,
        activity: activityPage.activity,
        activityTotal: activityPage.total,
        activityPageSize: activityPage.pageSize,
      };
    },
  },
  {
    method: 'GET',
    path: '/api/admin/activity',
    cacheControl: 'no-store',
    handler: (ctx) => {
      adminChar(ctx);
      const raw = Number(ctx.query.get('limit') ?? 25);
      const limit = Number.isFinite(raw) ? raw : 25;
      const before = (ctx.query.get('before') ?? '').slice(0, 80);
      return recentAdminActivityPage(limit, before || null);
    },
  },
  {
    method: 'GET',
    path: '/api/admin/activities',
    cacheControl: 'no-store',
    handler: (ctx) => {
      adminChar(ctx);
      const raw = Number(ctx.query.get('limit') ?? 25);
      const limit = Number.isFinite(raw) ? raw : 25;
      const before = (ctx.query.get('before') ?? '').slice(0, 80);
      return recentAdminActivityPage(limit, before || null);
    },
  },
  {
    method: 'GET',
    path: '/api/admin/players/:id',
    handler: (ctx) => {
      adminChar(ctx);
      return { player: playerDetail(String(ctx.params.id ?? '')) };
    },
  },
  {
    // The other end of the report door. Admin only; the reporter is named here
    // and nowhere the reported player can read.
    method: 'GET',
    path: '/api/admin/reports',
    cacheControl: 'no-store',
    handler: (ctx) => {
      adminChar(ctx);
      const raw = Number(ctx.query.get('limit') ?? 50);
      const limit = Number.isFinite(raw) ? raw : 50;
      const before = (ctx.query.get('before') ?? '').slice(0, 80);
      return recentPlayerReportsPage(limit, before || null);
    },
  },
  {
    // Bug reports from players. Admin only; the reporter is named here and
    // nowhere another player can read.
    method: 'GET',
    path: '/api/admin/bug-reports',
    cacheControl: 'no-store',
    handler: (ctx) => {
      adminChar(ctx);
      const raw = Number(ctx.query.get('limit') ?? 50);
      const limit = Number.isFinite(raw) ? raw : 50;
      const before = (ctx.query.get('before') ?? '').slice(0, 80);
      return { reports: recentBugReportsPage(limit, before || null), total: bugReportsTotal(), pageSize: Math.max(1, Math.min(100, Math.floor(limit) || 50)) };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/players/:id/role',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const userId = String(ctx.params.id ?? '');
      const body = validateBody(adminRoleSchema, ctx.body);
      const player = setPlayerRole(admin.id, userId, body.role);
      return {
        player,
        message: `${player.user.username} is now ${body.role === 'admin' ? 'an admin' : 'a player'}.`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/players/:id/ban',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const userId = String(ctx.params.id ?? '');
      const body = validateBody(adminBanSchema, ctx.body);
      const result = banPlayer(admin.id, ctx.session!.userId, userId, body.reason, body.hours ?? null);
      return {
        player: playerDetail(userId),
        result,
        message: `${result.username} is banned ${result.permanent ? 'until unbanned' : `until ${new Date(result.bannedUntil!).toLocaleString()}`}.`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/players/:id/unban',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const userId = String(ctx.params.id ?? '');
      const player = unbanPlayer(admin.id, userId);
      return { player, message: `${player.user.username} can sign in again.` };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/players/:id/signout',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const userId = String(ctx.params.id ?? '');
      const result = signOutPlayer(admin.id, userId);
      return {
        player: playerDetail(userId),
        result,
        message: `${result.username} signed out (${result.sessionsEnded} session${result.sessionsEnded === 1 ? '' : 's'} ended).`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/characters/:id/gold',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const body = validateBody(adminGoldSchema, ctx.body);
      const result = adjustGold(admin.id, String(ctx.params.id ?? ''), body.amount);
      sendToChar(result.characterId, { type: 'player', reason: 'admin_gold', at: Date.now() });
      return {
        result,
        message: `${result.name}: ${result.delta >= 0 ? '+' : ''}${result.delta} gold (now ${result.after.toLocaleString()}).`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/characters/:id/xp',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const body = validateBody(adminXpSchema, ctx.body);
      const result = grantAdminXp(admin.id, String(ctx.params.id ?? ''), body.amount);
      sendToChar(result.characterId, { type: 'player', reason: 'admin_xp', at: Date.now() });
      return {
        result,
        message: `${result.name} gained ${result.amount.toLocaleString()} experience${
          result.levelUps > 0 ? ` and ${result.levelUps} level${result.levelUps === 1 ? '' : 's'}` : ''
        }.`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/characters/:id/items',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const body = validateBody(adminItemSchema, ctx.body);
      const result = grantAdminItem(admin.id, String(ctx.params.id ?? ''), body.templateId, body.rarity, body.qty);
      sendToChar(result.characterId, { type: 'player', reason: 'admin_item', at: Date.now() });
      return {
        result,
        message: `Delivered ${result.qty} × ${result.itemName} (${result.rarity}) to ${result.name}.`,
      };
    },
  },
  {
    method: 'GET',
    path: '/api/admin/characters/:id/customization',
    handler: (ctx) => {
      adminChar(ctx);
      return { customization: customizationFor(String(ctx.params.id ?? '')) };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/characters/:id/customization',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const body = validateBody(adminProfileSchema, ctx.body);
      const result = updateCharacterProfile(admin.id, String(ctx.params.id ?? ''), body);
      if (result.changes.length > 0) {
        sendToChar(result.customization.id, { type: 'player', reason: 'admin_profile', at: Date.now() });
      }
      return {
        customization: result.customization,
        changes: result.changes,
        message:
          result.changes.length > 0
            ? `${result.customization.name} updated: ${result.changes.join(', ')}.`
            : 'No changes to save.',
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/characters/:id/abilities',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-players:${admin.id}`, 60, 60_000);
      const body = validateBody(adminAbilitySchema, ctx.body);
      const result = setAbilityKnowledge(
        admin.id,
        String(ctx.params.id ?? ''),
        body.abilityId,
        body.action,
        body.mastery,
      );
      if (result.changed) {
        sendToChar(result.customization.id, { type: 'player', reason: 'admin_ability', at: Date.now() });
      }
      const entry = result.customization.abilities.find((ability) => ability.id === result.abilityId);
      const label = entry?.name ?? result.abilityId;
      return {
        customization: result.customization,
        result,
        message: result.learned
          ? result.changed
            ? `${label} granted at mastery ${result.mastery}.`
            : `${label} was already known at mastery ${result.mastery}.`
          : result.changed
            ? `${label} removed.`
            : `${label} was not known.`,
      };
    },
  },
  /* --------------------------------------------------- operator: events ----- */
  {
    method: 'GET',
    path: '/api/admin/events',
    handler: (ctx) => {
      adminChar(ctx);
      const rawLimit = Number(ctx.query.get('limit') ?? 50);
      const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
      const before = (ctx.query.get('before') ?? '').slice(0, 128);
      const page = eventsOverviewPage(limit, before || null);
      return {
        events: page.events,
        total: page.total,
        eventsTotal: page.total,
        pageSize: page.pageSize,
        eventsPageSize: page.pageSize,
        active: activeEventViews(),
        kinds: EVENT_KINDS,
      };
    },
  },
  {
    method: 'GET',
    path: '/api/admin/events/page',
    handler: (ctx) => {
      adminChar(ctx);
      const rawLimit = Number(ctx.query.get('limit') ?? 50);
      const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
      const before = (ctx.query.get('before') ?? '').slice(0, 128);
      const page = eventsOverviewPage(limit, before || null);
      return {
        events: page.events,
        total: page.total,
        eventsTotal: page.total,
        pageSize: page.pageSize,
        eventsPageSize: page.pageSize,
        active: activeEventViews(),
        kinds: EVENT_KINDS,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/events',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-events:${admin.id}`, 30, 60_000);
      const body = validateBody(adminEventSchema, ctx.body);
      if (!isEventKind(body.kind)) throw new HttpError(400, 'Unknown event kind.', 'bad_event_kind');
      const view = createEvent(
        {
          kind: body.kind,
          label: body.label,
          note: body.note,
          multiplier: body.multiplier,
          worldId: body.worldId ?? null,
          durationMinutes: body.durationMinutes,
          startsInMinutes: body.startsInMinutes,
        },
        admin.id,
        ctx.session!.userId,
      );
      broadcastAll({ type: 'event', reason: 'created', events: activeEventViews() });
      announce(eventAnnouncement(view, view.status === 'scheduled' ? 'scheduled' : 'started'));
      return {
        event: view,
        message:
          view.status === 'scheduled'
            ? `“${view.label}” is scheduled for ${new Date(view.startsAt).toLocaleString()}.`
            : `“${view.label}” is live: ×${view.multiplier} until ${new Date(view.endsAt).toLocaleString()}.`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/admin/events/:id/end',
    handler: (ctx) => {
      const admin = adminChar(ctx);
      rateLimit(`admin-events:${admin.id}`, 30, 60_000);
      const view = endEvent(String(ctx.params.id ?? ''), admin.id, ctx.session!.userId);
      broadcastAll({ type: 'event', reason: 'ended', events: activeEventViews() });
      announce(`[EVENT] ${view.label} has ended.`);
      return { event: view, message: `“${view.label}” has ended.` };
    },
  },
  {
    method: 'POST',
    path: '/api/characters',
    handler: (ctx) => {
      const body = validateBody(characterSchema, ctx.body);
      const existing = charactersForUser(ctx.session!.userId);
      if (existing.length >= config.characterLimit) {
        throw new HttpError(400, `You may have at most ${config.characterLimit} characters.`, 'too_many');
      }
      const created = createCharacter(ctx.session!.userId, {
        name: body.name,
        species: body.species,
        origin: body.origin,
        background: body.background,
        alignment: body.alignment ?? 'balance',
        attributes: body.attributes ?? {},
        appearance: body.appearance,
      });
      track('character_created', { charId: created.id, userId: created.userId, props: { species: created.species } });
      setActiveCharacter(ctx.session!.userId, created.id);
      return { state: buildState(created.id), message: `Welcome to the multiverse, ${created.name}.` };
    },
  },
  {
    method: 'POST',
    path: '/api/characters/:id/select',
    handler: (ctx) => {
      const row = one<{ id: string; user_id: string; name: string }>(
        'SELECT id, user_id, name FROM characters WHERE id = ?',
        ctx.params.id!,
      );
      if (!row || row.user_id !== ctx.session!.userId) throw new HttpError(404, 'Character not found.', 'no_character');
      setActiveCharacter(ctx.session!.userId, row.id);
      return { state: buildState(row.id), message: `You are now ${row.name}.` };
    },
  },
  {
    method: 'POST',
    path: '/api/characters/:id/delete',
    handler: (ctx) => {
      const row = one<{ id: string; user_id: string; name: string }>(
        'SELECT id, user_id, name FROM characters WHERE id = ?',
        ctx.params.id!,
      );
      if (!row || row.user_id !== ctx.session!.userId) throw new HttpError(404, 'Character not found.', 'no_character');
      const body = (ctx.body ?? {}) as Record<string, unknown>;
      const typed =
        body.confirmName ??
        body.confirm_name ??
        body.name ??
        body.characterName ??
        body.character_name ??
        body.confirm ??
        body.typedName ??
        body.typed_name;
      const user = one<UserRow>('SELECT * FROM users WHERE id = ?', ctx.session!.userId);
      if (!user) throw new HttpError(401, 'Your session has ended. Sign in again.', 'no_session');
      deleteCharacter(user, row.id, String(typed ?? ''));
      const remaining = charactersForUser(ctx.session!.userId);
      setActiveCharacter(ctx.session!.userId, remaining[0]?.id ?? null);
      forceDisconnect(row.id);
      return { characters: remaining.map(summariseCharacter), active: remaining[0]?.id ?? null };
    },
  },
  {
    method: 'POST',
    path: '/api/character/allocate',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { attr?: string; amount?: number };
      const attr = str(body.attr, 'Attribute', 12) as (typeof ATTR_KEYS)[number];
      if (!ATTR_KEYS.includes(attr)) throw new HttpError(400, 'Unknown attribute.', 'bad_attribute');
      const amount = Math.max(1, Math.min(10, Number(body.amount ?? 1)));
      if (char.attributePoints < amount) throw new HttpError(400, 'Not enough attribute points.', 'no_points');
      char.attrs[attr] += amount;
      char.attributePoints -= amount;
      refreshDerived(char);
      saveCharacter(char);
      return { state: stateFor(char), message: `${attr.toUpperCase()} increased by ${amount}.` };
    },
  },
  /* -------------------------------------------------------------- travel --- */
  {
    method: 'POST',
    path: '/api/travel',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { locationId?: string };
      const result = travel(char.id, str(body.locationId, 'Destination', 64));
      return {
        state: buildState(char.id),
        message: result.message,
        encountered: Boolean(result.encounter),
      };
    },
  },
  {
    method: 'POST',
    path: '/api/world/scout',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = scout(char.id);
      return { state: buildState(char.id), message: result.message, discovered: result.discovered ?? null };
    },
  },
  {
    method: 'POST',
    path: '/api/world/gather',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = gather(char.id, str(body.itemId, 'Resource', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/world/fish',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { spotId?: string };
      const result = fish(char.id, str(body.spotId, 'Fishing spot', 64));
      return { state: buildState(char.id), message: result.message, fishing: result };
    },
  },
  {
    method: 'POST',
    path: '/api/world/rest',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = rest(char.id);
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* -------------------------------------------------------------- combat --- */
  {
    method: 'GET',
    path: '/api/raids',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { raids: raidViewsFor(char, partyForChar(char.id)), serverNow: Date.now() };
    },
  },
  {
    method: 'POST',
    path: '/api/raids/enter',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`raid:${char.id}`, 12, 60_000);
      const body = validateBody(raidEnterSchema, ctx.body);
      startRaid(char.id, body.raidId);
      const raid = RAID_BY_ID.get(body.raidId);
      return { state: buildState(char.id), message: `${raid?.name ?? 'The raid'} opens. Hold the line.` };
    },
  },
  {
    method: 'GET',
    path: '/api/dungeon',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { dungeon: dungeonViewFor(char), serverNow: Date.now() };
    },
  },
  {
    method: 'POST',
    path: '/api/dungeon/start',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`dungeon:${char.id}`, 12, 60_000);
      const encounter = startDungeonRun(char.id);
      return {
        state: buildState(char.id),
        message: `${LOCATION_BY_ID.get(encounter.locationId)?.name ?? 'The dungeon'} run begins — room 1, ${encounter.enemy.name}.`,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/dungeon/room',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`dungeon:${char.id}`, 20, 60_000);
      const encounter = enterDungeonRoom(char.id);
      return { state: buildState(char.id), message: `You enter the room: ${encounter.enemy.name}.` };
    },
  },
  {
    method: 'POST',
    path: '/api/dungeon/abandon',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`dungeon:${char.id}`, 20, 60_000);
      const result = abandonDungeonRun(char.id);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/dungeon/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`dungeon:${char.id}`, 20, 60_000);
      const body = validateBody(schema.object({ runId: schema.string({ min: 1, max: 64 }).optional() }), ctx.body ?? {});
      const result = claimDungeonRun(char.id, body.runId);
      return {
        state: buildState(char.id),
        message: result.message,
        paid: result.paid,
        gold: result.gold,
        xp: result.xp,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/combat/start',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { enemyId?: string };
      const enemyId = str(body.enemyId, 'Enemy', 64);
      startWildEncounter(char.id, enemyId);
      return { state: buildState(char.id), message: 'Battle joined.' };
    },
  },
  {
    method: 'POST',
    path: '/api/combat/boss',
    handler: (ctx) => {
      const char = activeChar(ctx);
      startLocationBoss(char.id);
      return { state: buildState(char.id), message: 'You step into the boss chamber.' };
    },
  },
  {
    method: 'POST',
    path: '/api/combat/worldboss',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`wb:${char.id}`, 6, 60_000);
      const result = startWorldBossFight(char.id);
      return { state: buildState(char.id), boss: result.boss, message: 'You join the assault.' };
    },
  },
  {
    method: 'POST',
    path: '/api/combat/action',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`combat:${char.id}`, 10, 1000);
      const body = (ctx.body ?? {}) as { action?: string; abilityId?: string; itemId?: string };
      const action = str(body.action, 'Action', 16) as CombatActionKind;
      const result = performAction(char.id, {
        action,
        abilityId: body.abilityId ? String(body.abilityId) : undefined,
        itemId: body.itemId ? String(body.itemId) : undefined,
      });
      if (result.outcome === 'victory' && result.rewards?.bossDefeated) {
        const cross = crossBossAtLocation(char.locationId);
        if (cross) {
          const at = Date.now();
          broadcastPerChar((viewerId) => ({
            type: 'system',
            text: `${char.name} landed the final blow on ${cross.def.name}. ${crossBossWorldNames(cross.def.id, viewerId).join(', ')} brought it down.`,
            at,
          }));
        } else {
          announce(`${char.name} landed the final blow on a world boss.`);
        }
      } else if (result.outcome === 'victory' && result.rewards) {
        announce(`${char.name} defeated ${result.view.enemy.name}.`);
      }
      const wb = worldBossAtLocation(char.locationId);
      if (wb) {
        broadcastPerChar((viewerId) => {
          const boss = bossStateFor(wb.row, viewerId);
          // The live push never carried the reader's own row; keep that shape
          // while each viewer reads totals for the fighters they may see.
          return { type: 'worldboss', boss: { ...boss, standing: null } };
        });
      }
      return {
        state: buildState(char.id),
        outcome: result.outcome,
        rewards: result.rewards ?? null,
        combat: result.view,
        damage: result.damageNumbers,
      };
    },
  },
  /* ------------------------------------------------------------ abilities --- */
  {
    method: 'POST',
    path: '/api/abilities/learn',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { abilityId?: string; pay?: string };
      // Two prices, one art: gold as always, or one skill point from the pool a
      // level-up fills. A free learn held from an achievement is spent first.
      const result = learnAbility(char, str(body.abilityId, 'Ability', 64), body.pay === 'skill' ? 'skill' : 'gold');
      saveCharacter(char);
      const paid = result.free
        ? 'with a free learn'
        : result.payment === 'skill'
          ? 'for 1 skill point'
          : result.payment === 'form'
            ? 'after meeting its form requirement'
            : `for ${result.cost} gold`;
      return { state: buildState(char.id), message: `Learned ${result.ability.name} ${paid}.` };
    },
  },
  /* --------------------------------------------------------------- quests --- */
  {
    method: 'POST',
    path: '/api/quests/accept',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { questId?: string };
      const quest = acceptQuest(char, str(body.questId, 'Quest', 64));
      return { state: buildState(char.id), message: `Quest accepted: ${quest.name}.` };
    },
  },
  {
    method: 'POST',
    path: '/api/quests/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { questId?: string };
      const result = claimQuest(char, str(body.questId, 'Quest', 64));
      return { state: buildState(char.id), message: claimMessage(result), rewards: result };
    },
  },
  {
    method: 'POST',
    path: '/api/quests/deliver',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { questId?: string; objectiveId?: string };
      const result = deliverQuestItems(
        char,
        str(body.questId, 'Quest', 64),
        str(body.objectiveId, 'Objective', 64),
      );
      return {
        state: buildState(char.id),
        message: result.complete ? `${result.message} ${result.questName} is ready to turn in.` : result.message,
        delivered: result,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/quests/abandon',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { questId?: string };
      const result = abandonQuest(char, str(body.questId, 'Quest', 64));
      return {
        state: buildState(char.id),
        message: result.wasComplete
          ? `Set down ${result.name}. Its waiting rewards are forfeited.`
          : `Set down ${result.name}. Progress on it is lost.`,
      };
    },
  },
  /* ------------------------------------------------------------ dialogue --- */
  {
    method: 'POST',
    path: '/api/dialogue/start',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`dialogue:${char.id}`, 30, 60_000);
      const body = (ctx.body ?? {}) as { npcId?: string };
      return startDialogue(char, str(body.npcId, 'NPC', 64));
    },
  },
  {
    method: 'POST',
    path: '/api/dialogue/choose',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`dialogue:${char.id}`, 30, 60_000);
      const body = (ctx.body ?? {}) as { dialogueId?: string; nodeId?: string; choiceId?: string };
      return chooseDialogue(
        char,
        str(body.dialogueId, 'Dialogue', 64),
        str(body.nodeId, 'Node', 64),
        str(body.choiceId, 'Choice', 64),
      );
    },
  },
  /* ------------------------------------------------------------ inventory --- */
  {
    method: 'POST',
    path: '/api/inventory/equip',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = equip(char.id, str(body.itemId, 'Item', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/unequip',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = unequip(char.id, str(body.itemId, 'Item', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* -------------------------------------------------------------- loadouts --- */
  {
    // The client sends a position and a name. The equipped ids are read here,
    // never trusted from the request, so a loadout cannot name something the
    // character does not own.
    method: 'POST',
    path: '/api/loadouts/save',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`loadouts:${char.id}`, 30, 60_000);
      const body = validateBody(
        schema.object({
          position: schema.number({ min: 0, max: 3, integer: true }),
          name: schema.string({ min: 1, max: 24 }),
        }),
        ctx.body,
      );
      const result = saveLoadout(char.id, body.position, body.name);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/loadouts/:id/apply',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`loadouts:${char.id}`, 30, 60_000);
      const result = applyLoadout(char.id, str(ctx.params.id, 'Loadout', 80));
      return {
        state: buildState(char.id),
        message: result.message,
        applied: result.applied,
        skipped: result.skipped,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/loadouts/:id/rename',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`loadouts:${char.id}`, 30, 60_000);
      const body = validateBody(schema.object({ name: schema.string({ min: 1, max: 24 }) }), ctx.body);
      const result = renameLoadout(char.id, str(ctx.params.id, 'Loadout', 80), body.name);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/loadouts/:id/delete',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`loadouts:${char.id}`, 30, 60_000);
      const result = deleteLoadout(char.id, str(ctx.params.id, 'Loadout', 80));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/use',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`use:${char.id}`, 60, 60_000);
      const body = (ctx.body ?? {}) as { itemId?: string; qty?: number; stopAtFull?: boolean };
      let qty = 1;
      if (body.qty !== undefined) {
        const asked = Number(body.qty);
        if (!Number.isFinite(asked) || !Number.isInteger(asked) || asked < 1 || asked > 999) {
          throw new HttpError(400, 'Quantity must be a whole number from 1 to 999.', 'bad_qty');
        }
        qty = asked;
      }
      const result = useConsumableOutOfCombat(char.id, str(body.itemId, 'Item', 64), {
        qty,
        stopAtFull: body.stopAtFull !== false,
      });
      return {
        state: buildState(char.id),
        message: result.message,
        use: result.use,
      };
    },
  },
  {
    method: 'POST',
    path: '/api/character/respec',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`respec:${char.id}`, 6, 60_000);
      const body = (ctx.body ?? {}) as { expectedCost?: unknown; expected_cost?: unknown };
      const raw = body.expectedCost ?? body.expected_cost;
      const expectedCost =
        raw === undefined || raw === null || raw === '' ? undefined : typeof raw === 'number' ? raw : Number(raw);
      const result = respec(char.id, expectedCost);
      return {
        state: buildState(char.id),
        message: result.message,
        refund: result.refund,
        cost: result.cost,
        free: result.free,
      };
    },
  },
  /* ------------------------------------------------------- second journey --- */
  {
    method: 'GET',
    path: '/api/prestige/preview',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const preview = prestigePreview(char.id, {
        keepsake: ctx.query.get('keepsake') ?? undefined,
        detail: ctx.query.get('detail') ?? undefined,
        constraint: ctx.query.get('constraint') ?? undefined,
      });
      return { preview };
    },
  },
  {
    method: 'POST',
    path: '/api/prestige',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`prestige:${char.id}`, 6, 60_000);
      const body = (ctx.body ?? {}) as {
        expectedPrestige?: unknown;
        keepsake?: unknown;
        detail?: unknown;
        constraint?: unknown;
      };
      if (typeof body.keepsake !== 'string') {
        throw new HttpError(400, 'Choose a keepsake.', 'bad_keepsake');
      }
      const result = prestige(char.id, {
        expectedPrestige: Number(body.expectedPrestige),
        keepsake: body.keepsake,
        detail: typeof body.detail === 'string' ? body.detail : null,
        constraint: typeof body.constraint === 'string' ? body.constraint : null,
      });
      return {
        state: buildState(char.id),
        message: result.message,
        prestige: {
          journey: result.journey,
          keepsake: result.keepsake,
          detail: result.detail,
          constraint: result.constraint,
          unequipped: result.unequipped,
          skillPoints: result.skillPoints,
        },
      };
    },
  },
  {
    method: 'POST',
    path: '/api/prestige/abandon',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = abandonConstraint(char.id);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/sell',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string; confirm?: unknown; force?: unknown; confirmed?: unknown };
      const result = sell(char.id, str(body.itemId, 'Item', 64), (body.confirm ?? body.force ?? body.confirmed ?? false) as any);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/repair',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: unknown; expectedCost?: unknown };
      const itemId = body.itemId === undefined || body.itemId === null || body.itemId === '' ? undefined : str(body.itemId, 'Item', 64);
      const expectedCost =
        typeof body.expectedCost === 'number' && Number.isInteger(body.expectedCost) && body.expectedCost >= 0
          ? body.expectedCost
          : undefined;
      const result = repair(char.id, itemId, expectedCost);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/salvage',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = salvage(char.id, str(body.itemId, 'Item', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/buyback',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { buybackId?: string; buyback_id?: string; id?: string; itemId?: string; item_id?: string; buyback?: string };
      const id = str(
        body.buybackId ?? body.buyback_id ?? body.id ?? body.itemId ?? body.item_id ?? body.buyback,
        'Buyback',
        64,
      );
      const result = buyBack(char.id, id);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'GET',
    path: '/api/inventory/buyback',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { buyback: buybackShelf(char.id) };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/keep',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string; item_id?: string; kept?: unknown; keep?: unknown; state?: unknown };
      const itemId = str(body.itemId ?? body.item_id, 'Item', 64);
      let desired: boolean;
      if (body.kept !== undefined) desired = Boolean(body.kept);
      else if (body.keep !== undefined) desired = Boolean(body.keep);
      else if (body.state !== undefined) desired = Boolean(body.state);
      else desired = true;
      const result = setKept(char.id, itemId, desired);
      return { state: buildState(char.id), message: result.message, item: result.item };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/unkeep',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string; item_id?: string };
      const itemId = str(body.itemId ?? body.item_id, 'Item', 64);
      const result = setKept(char.id, itemId, false);
      return { state: buildState(char.id), message: result.message, item: result.item };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/kept',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string; item_id?: string; kept?: unknown; keep?: unknown; state?: unknown };
      const itemId = str(body.itemId ?? body.item_id, 'Item', 64);
      let desired: boolean;
      if (body.kept !== undefined) desired = Boolean(body.kept);
      else if (body.keep !== undefined) desired = Boolean(body.keep);
      else if (body.state !== undefined) desired = Boolean(body.state);
      else desired = true;
      const result = setKept(char.id, itemId, desired);
      return { state: buildState(char.id), message: result.message, item: result.item };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/enhance',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = enhance(char.id, str(body.itemId, 'Item', 64));
      return { state: buildState(char.id), message: result.message, success: result.success, upgrade: result.upgrade };
    },
  },
  {
    method: 'POST',
    path: '/api/craft',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { recipeId?: string };
      const result = craft(char.id, str(body.recipeId, 'Recipe', 64));
      return {
        state: buildState(char.id),
        message: result.message,
        quality: result.quality,
        qualityLabel: result.qualityLabel,
        refunded: result.refunded,
        professionPoints: result.professionPoints,
        tierUp: result.tierUp,
        learned: result.learned,
      };
    },
  },
  /* --------------------------------------------------------------- market --- */
  {
    // The whole board in pages, newest first, each page read with the cursor the
    // last row printed. Read-only: buying, listing and cancelling are unchanged,
    // and an id from an older page is refused exactly as before if it has closed.
    method: 'GET',
    path: '/api/market',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`market:read:${char.id}`, 120, 60_000);
      return marketPage(char.id, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'POST',
    path: '/api/market/list',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string; price?: number };
      const result = listOnMarket(char.id, str(body.itemId, 'Item', 64), Number(body.price ?? 0));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/market/buy',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { listingId?: string };
      const result = buyFromMarket(char.id, str(body.listingId, 'Listing', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/market/cancel',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { listingId?: string };
      const result = cancelListing(char.id, str(body.listingId, 'Listing', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* ---------------------------------------------------------------- social --- */
  {
    method: 'GET',
    path: '/api/merchant/:npcId',
    handler: (ctx) => shopFor(String(ctx.params.npcId), activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/merchant/buy',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { npcId?: string; templateId?: string; qty?: number };
      const result = buyFromMerchant(
        char.id,
        str(body.npcId, 'Merchant', 64),
        str(body.templateId, 'Item', 64),
        Number(body.qty ?? 1),
      );
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* ------------------------------------------------------------- cosmetics --- */
  {
    method: 'GET',
    path: '/api/cosmetics',
    handler: (ctx) => cosmeticsFor(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/cosmetics/buy',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`cosmetics:${char.id}`, 20, 60_000);
      const body = validateBody(cosmeticBuySchema, ctx.body);
      const result = buyCosmetic(char.id, body.cosmeticId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/cosmetics/equip',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`cosmetics:${char.id}`, 40, 60_000);
      const body = validateBody(cosmeticBuySchema, ctx.body);
      const result = equipCosmetic(char.id, body.cosmeticId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/cosmetics/unequip',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`cosmetics:${char.id}`, 40, 60_000);
      const body = validateBody(cosmeticSlotSchema, ctx.body);
      const result = unequipCosmetic(char.id, body.slot);
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* -------------------------------------------------------------- wardrobe --- */
  {
    // The look of a slot, kept apart from the stats of the item worn in it. The
    // server checks ownership, slot and art; nothing here touches a stat.
    method: 'POST',
    path: '/api/wardrobe/set',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`wardrobe:${char.id}`, 40, 60_000);
      const body = (ctx.body ?? {}) as { slot?: string; source?: string; sourceId?: string };
      const slot = str(body.slot, 'Slot', 20);
      const sourceId = str(body.sourceId, 'Source', 64);
      setWardrobeOverride(char.id, slot, String(body.source ?? ''), sourceId);
      return { state: buildState(char.id), message: 'Look changed.' };
    },
  },
  {
    method: 'POST',
    path: '/api/wardrobe/clear',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`wardrobe:${char.id}`, 40, 60_000);
      const body = (ctx.body ?? {}) as { slot?: string };
      clearWardrobeOverride(char.id, str(body.slot, 'Slot', 20));
      return { state: buildState(char.id), message: 'Look restored.' };
    },
  },
  /* ----------------------------------------------------------- displayed titles --- */
  {
    // Free: which of the titles a player has earned show on the sheet and card.
    // The server keeps only owned titles; nothing here grants or changes stats.
    method: 'POST',
    path: '/api/titles/display',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`titles:${char.id}`, 40, 60_000);
      const body = (ctx.body ?? {}) as { titles?: unknown };
      const applied = setDisplayedTitles(char.id, body.titles);
      return { state: buildState(char.id), titles: applied, message: 'Titles worn.' };
    },
  },
  /* ------------------------------------------------------------- appearance --- */
  {
    // The Mirror. Free, unlimited, no cooldown: a look is never bought. The
    // server checks every option id and the species anatomy, then stores the
    // pick. No stat is read or written, so this cannot change power or gold.
    method: 'POST',
    path: '/api/appearance',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`appearance:${char.id}`, 30, 60_000);
      const body = (ctx.body ?? {}) as { appearance?: unknown };
      const view = setCustomization(char.id, body.appearance);
      return { state: buildState(char.id), customization: view, message: 'Your look is set.' };
    },
  },
  /* ----------------------------------------------------------------- rename --- */
  {
    // The server owns the clock. The panel renders the date it is given and
    // never decides for itself whether a rename is available.
    method: 'GET',
    path: '/api/character/rename',
    cacheControl: 'no-store',
    handler: (ctx) => ({ rename: renameAvailability(activeChar(ctx).id) }),
  },
  {
    // Free, once every 30 days. Every attempt counts against the limit,
    // including a refused one, so guessing names stays slow.
    method: 'POST',
    path: '/api/character/rename',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`rename:${char.id}`, 8, 300_000);
      const body = validateBody(characterRenameSchema, ctx.body);
      const result = renameCharacter(char, body.name);
      return { state: buildState(char.id), rename: result.rename, message: result.message };
    },
  },
  {
    // Opt-in, off by default, stored on the server. No notice, no chat line and
    // no mail: a profile line is not news.
    method: 'POST',
    path: '/api/character/formerly',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`rename:${char.id}`, 8, 300_000);
      const body = validateBody(characterFormerlySchema, ctx.body);
      const rename = setFormerNameVisible(char.id, body.show);
      return {
        rename,
        message: body.show ? 'Your former name shows on your profile.' : 'Your former name is hidden.',
      };
    },
  },
  /* --------------------------------------------------------------- housing --- */
  {
    method: 'GET',
    path: '/api/house',
    handler: (ctx) => houseFor(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/house/name',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 10, 60_000);
      const body = validateBody(houseNameSchema, ctx.body);
      const result = renameHouse(char.id, body.name);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/house/buy',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 20, 60_000);
      const body = validateBody(houseBuySchema, ctx.body);
      const result = buyHouse(char.id, body.houseType);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    // Growing the home. The body names the target only: the server reads the
    // catalog order and the price already paid, so a client cannot set a charge.
    method: 'POST',
    path: '/api/house/upgrade',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 20, 60_000);
      const body = validateBody(houseBuySchema, ctx.body);
      const result = upgradeHouse(char.id, body.houseType);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/house/furniture/buy',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 40, 60_000);
      const body = validateBody(furnitureBuySchema, ctx.body);
      const result = buyFurniture(char.id, body.furnitureId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/house/furniture/place',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 60, 60_000);
      const body = validateBody(furniturePlaceSchema, ctx.body);
      const result = placeFurniture(char.id, body.furnitureId, body.slot);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/house/furniture/remove',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 60, 60_000);
      const body = validateBody(houseSlotSchema, ctx.body);
      const result = removeFurniture(char.id, body.slot);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/house/storage/deposit',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 40, 60_000);
      const body = validateBody(houseItemSchema, ctx.body);
      const result = storeItem(char.id, body.inventoryId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/house/storage/withdraw',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 40, 60_000);
      const body = validateBody(houseItemSchema, ctx.body);
      const result = takeItem(char.id, body.inventoryId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'GET',
    path: '/api/house/visit/:name',
    handler: (ctx) => {
      const char = ctx.session ? loadCharacterByUser(ctx.session.userId) : null;
      return visitHouse(ctx.params.name!, char?.id ?? null);
    },
  },
  {
    method: 'GET',
    path: '/api/house/visit/:name/guestbook',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = ctx.session ? loadCharacterByUser(ctx.session.userId) : null;
      return guestbookPage(ctx.params.name!, (ctx.query.get('before') ?? '').slice(0, 80), char?.id ?? null);
    },
  },
  {
    method: 'POST',
    path: '/api/house/visit/:name/guestbook',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`house:${char.id}`, 20, 60_000);
      const body = validateBody(guestbookNoteSchema, ctx.body);
      const result = signGuestbook(ctx.params.name!, char.id, body.note);
      return { state: buildState(char.id), view: result.view, message: result.message };
    },
  },
  /* ----------------------------------------------------------------- store --- */
  {
    method: 'GET',
    path: '/api/store',
    handler: (ctx) => storeView(activeChar(ctx)),
  },
  {
    method: 'GET',
    path: '/api/store/purchase-status',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const sessionId = ctx.query.get('session_id') ?? '';
      if (!sessionId) return { status: 'none', productId: null };
      return purchaseStatus(char.userId, sessionId) ?? { status: 'none', productId: null };
    },
  },
  {
    method: 'POST',
    path: '/api/store/checkout',
    handler: async (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`store:${char.userId}`, 20, 60_000);
      const body = validateBody(storeCheckoutSchema, ctx.body);
      const started = await startCheckout(char, body.productId, body.ageAttested, publicBaseUrl(ctx));
      return { url: started.url, productId: started.productId };
    },
  },
  {
    // Stripe calls this from its own servers: no session cookie, no browser
    // origin, and the raw body must be read exactly as sent for the signature.
    method: 'POST',
    path: '/api/store/webhook',
    public: true,
    rawBody: true,
    skipOriginCheck: true,
    handler: (ctx) => {
      const signature = String(ctx.req.headers['stripe-signature'] ?? '');
      const secret = config.stripeWebhookSecret ?? '';
      if (!secret || !verifyStripeSignature(ctx.rawBody, signature, secret)) {
        throw new HttpError(400, 'Invalid webhook signature.', 'bad_signature');
      }
      let event: unknown;
      try {
        event = JSON.parse(ctx.rawBody);
      } catch {
        throw new HttpError(400, 'Invalid JSON body.', 'bad_json');
      }
      if (!event || typeof event !== 'object') throw new HttpError(400, 'Invalid webhook body.', 'bad_webhook');
      applyStripeEvent(event as Parameters<typeof applyStripeEvent>[0]);
      return { received: true };
    },
  },
  {
    method: 'POST',
    path: '/api/store/gacha/pull',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`gacha:${char.id}`, 20, 60_000);
      const body = validateBody(storeGachaSchema, ctx.body);
      const result = gachaPull(char.id, body.count);
      return { state: buildState(char.id), ...result };
    },
  },
  {
    method: 'POST',
    path: '/api/store/boost',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`store:${char.userId}`, 20, 60_000);
      const body = validateBody(storeBoostSchema, ctx.body);
      const result = buyBoost(char.id, body.offerId);
      return { state: buildState(char.id), message: result.message, expiresAt: result.expiresAt };
    },
  },
  {
    method: 'POST',
    path: '/api/store/rush',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`store:${char.userId}`, 20, 60_000);
      const body = validateBody(storeRushSchema, ctx.body);
      const result = rush(char.id, body.kind, body.tier);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/store/buy-cosmetic',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`store:${char.userId}`, 20, 60_000);
      const body = validateBody(cosmeticBuySchema, ctx.body);
      const result = buyShardCosmetic(char.id, body.cosmeticId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/store/gold-pack',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`store:${char.userId}`, 20, 60_000);
      const body = validateBody(storeGoldPackSchema, ctx.body);
      const result = buyGoldPack(char.id, body.packId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* ----------------------------------------------------------- season pass --- */
  /* --------------------------------------------------------- cross-server --- */
  {
    method: 'GET',
    path: '/api/crossboss',
    cacheControl: 'no-store',
    handler: (ctx) => crossBossViews(activeChar(ctx)),
  },
  {
    method: 'GET',
    path: '/api/boss/board',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`boss:board:${char.id}`, 120, 60_000);
      return bossBoardPage(
        (ctx.query.get('instance') ?? '').slice(0, 80),
        char.id,
        (ctx.query.get('before') ?? '').slice(0, 80),
      );
    },
  },
  /* ---------------------------------------------------------- world cadence --- */
  {
    method: 'GET',
    path: '/api/cadence',
    handler: (ctx) => {
      activeChar(ctx);
      return cadenceView();
    },
  },
  /* ----------------------------------------------------------- season pass --- */
  {
    method: 'GET',
    path: '/api/pass',
    handler: (ctx) => passFor(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/pass/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`pass:${char.id}`, 30, 60_000);
      const body = validateBody(passClaimSchema, ctx.body);
      const result = claimPassTier(char.id, body.tier);
      return { state: buildState(char.id), message: result.message, rewards: { tier: body.tier } };
    },
  },
  {
    method: 'POST',
    path: '/api/pass/premium/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`pass:${char.id}`, 30, 60_000);
      const body = validateBody(passClaimSchema, ctx.body);
      const result = claimPremiumPassTier(char.id, body.tier);
      return { state: buildState(char.id), message: result.message, rewards: { tier: body.tier, premium: true } };
    },
  },
  /* ---------------------------------------------------------- daily reward --- */
  {
    method: 'GET',
    path: '/api/daily',
    handler: (ctx) => dailyFor(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/daily/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`daily:${char.id}`, 10, 60_000);
      const result = claimDaily(char.id);
      return { state: buildState(char.id), daily: result.view, message: result.message, rewards: result.reward };
    },
  },
  {
    method: 'POST',
    path: '/api/daily/welcome',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`daily:welcome:${char.id}`, 5, 60_000);
      const result = claimWelcomeBundle(char.id);
      return { state: buildState(char.id), daily: result.view, message: result.message, rewards: result.reward };
    },
  },
  /* ---------------------------------------------------------- achievements --- */
  {
    method: 'GET',
    path: '/api/achievements',
    handler: (ctx) => achievementsFor(activeChar(ctx)),
  },
  /* ------------------------------------------------------- ambition board --- */
  {
    method: 'GET',
    path: '/api/goals',
    handler: (ctx) => goalsFor(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/goals/pin',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`goals:${char.id}`, 30, 60_000);
      const body = validateBody(goalKeySchema, ctx.body);
      const result = pinGoal(char.id, body.goalKey);
      return { state: buildState(char.id), goals: result.view, message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/goals/unpin',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`goals:${char.id}`, 30, 60_000);
      const body = validateBody(goalKeySchema, ctx.body);
      const result = unpinGoal(char.id, body.goalKey);
      return { state: buildState(char.id), goals: result.view, message: result.message };
    },
  },
  {
    method: 'GET',
    path: '/api/leaderboards',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = ctx.session ? loadCharacterByUser(ctx.session.userId) : null;
      const tabRaw = ctx.query.get('tab') ?? ctx.query.get('board') ?? ctx.query.get('channel') ?? ctx.query.get('view');
      if (tabRaw !== null) {
        const tab = normalizeLeaderboardTab(tabRaw);
        if (!tab) throw new HttpError(400, 'Unknown leaderboard.', 'unknown_leaderboard');
        const before = (ctx.query.get('before') ?? ctx.query.get('cursor') ?? '').slice(0, 80);
        return leaderboards(tab, before, char?.id);
      }
      return leaderboards(char?.id);
    },
  },
  {
    method: 'GET',
    path: '/api/leaderboards/:tab',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = ctx.session ? loadCharacterByUser(ctx.session.userId) : null;
      const tab = normalizeLeaderboardTab(ctx.params.tab);
      if (!tab) throw new HttpError(400, 'Unknown leaderboard.', 'unknown_leaderboard');
      const before = (ctx.query.get('before') ?? ctx.query.get('cursor') ?? '').slice(0, 80);
      return leaderboards(tab, before, char?.id);
    },
  },
  {
    method: 'GET',
    path: '/api/profile/:name',
    handler: (ctx) => {
      const char = ctx.session ? loadCharacterByUser(ctx.session.userId) : null;
      return profileByName(char?.id, ctx.params.name!);
    },
  },
  {
    // A name fragment, never a wildcard: the service escapes LIKE itself.
    method: 'GET',
    path: '/api/players/search',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`players:search:${char.id}`, 30, 60_000);
      const rawLimit = Number(ctx.query.get('limit') ?? SEARCH_LIMIT_DEFAULT);
      const limit = Number.isFinite(rawLimit) ? rawLimit : SEARCH_LIMIT_DEFAULT;
      const beforeParam =
        ctx.query.get('offset') ??
        ctx.query.get('before') ??
        ctx.query.get('cursor') ??
        ctx.query.get('next') ??
        ctx.query.get('nextCursor') ??
        ctx.query.get('nextBefore') ??
        '0';
      let offset = Number(beforeParam);
      if (!Number.isFinite(offset)) offset = 0;
      const pageParam = ctx.query.get('page');
      if (pageParam !== null) {
        const p = Number(pageParam);
        if (Number.isFinite(p) && p > 1) offset = (Math.floor(p) - 1) * limit;
      }
      return searchPlayers(char.id, ctx.query.get('q') ?? '', limit, offset);
    },
  },
  {
    method: 'POST',
    path: '/api/players/report',
    handler: (ctx) => {
      const char = activeChar(ctx);
      // Five reports in ten minutes is plenty for one player and cheap for the
      // operator list. A report is not a punishment; it is a request to look.
      rateLimit(`players:report:${char.id}`, 5, 600_000);
      const body = validateBody(playerReportSchema, ctx.body);
      return reportPlayer(char, body.name, body.reason as ReportReason, body.note ?? '', body.chatId);
    },
  },
  {
    method: 'POST',
    path: '/api/players/report-bug',
    handler: (ctx) => {
      const char = activeChar(ctx);
      // Five reports in ten minutes is plenty for one player and cheap for the
      // operator list. A refused report applies zero times.
      rateLimit(`players:bug-report:${char.id}`, 5, 600_000);
      const body = validateBody(bugReportSchema, ctx.body);
      return reportBug(char, body.screen ?? 'unknown', body.message);
    },
  },
  {
    method: 'POST',
    path: '/api/faction/join',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { factionId?: string };
      const result = joinFaction(char, str(body.factionId, 'Faction', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'GET',
    path: '/api/faction/war',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { war: factionWarState(char) };
    },
  },
  {
    method: 'GET',
    path: '/api/faction/war/history',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return factionWarHistoryPage(char, (ctx.query.get('before') ?? '').slice(0, 120));
    },
  },
  {
    method: 'POST',
    path: '/api/faction/war/supply',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`faction:war:${char.id}`, 12, 60_000);
      const body = validateBody(warSupplySchema, ctx.body);
      const result = supplyWar(char.id, body.worldId, body.gold);
      return { war: result.war, state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/faction/vendor/buy',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`faction:vendor:${char.id}`, 20, 60_000);
      const body = validateBody(factionVendorSchema, ctx.body);
      const result = buyFactionItem(char.id, body.factionId, body.templateId);
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/chat/send',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { channel?: string; text?: string };
      // The channel is resolved from this character's own rows inside the shared
      // sender; a non-member is refused and never coerced to global.
      const text = str(body.text, 'Message', 400);
      sendChatLine({ charId: char.id, name: char.name, worldId: char.worldId }, body.channel, text, routeChatDelivery);
      return { ok: true };
    },
  },
  {
    // Older lines of one channel, read by cursor. The state payload still
    // carries the newest thirty; this reads the rest, newest first, and the
    // cursor is a line id the server checks against the caller's own scope.
    method: 'GET',
    path: '/api/chat',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`chat:read:${char.id}`, 120, 60_000);
      const channelRaw = ctx.query.get('channel');
      if (channelRaw !== null && !isChatChannel(channelRaw)) {
        throw new HttpError(400, 'Unknown chat channel.', 'unknown_channel');
      }
      const channel = channelRaw && isChatChannel(channelRaw) ? channelRaw : 'global';
      return chatHistoryPage(char, channel, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'GET',
    path: '/api/chat/history',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`chat:read:${char.id}`, 120, 60_000);
      const channelRaw = ctx.query.get('channel');
      if (channelRaw !== null && !isChatChannel(channelRaw)) {
        throw new HttpError(400, 'Unknown chat channel.', 'unknown_channel');
      }
      const channel = channelRaw && isChatChannel(channelRaw) ? channelRaw : 'global';
      return chatHistoryPage(char, channel, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'GET',
    path: '/api/inventory',
    handler: (ctx) => inventoryView(activeChar(ctx).id),
  },
  {
    method: 'GET',
    path: '/api/session/check',
    public: true,
    handler: (ctx) => {
      if (!ctx.token) return { signedIn: false };
      const session = readSession(ctx.token);
      return { signedIn: Boolean(session), username: session?.username ?? null };
    },
  },
  /* --------------------------------------------------------------- parties --- */
  {
    method: 'GET',
    path: '/api/party',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { party: partyForChar(char.id), invites: invitesFor(char.id), loot: lootFor(char), spoils: spoilsFor(char), spoilsTotal: spoilsTotal(char.id) };
    },
  },
  {
    method: 'GET',
    path: '/api/party/spoils',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`party:spoils:${char.id}`, 120, 60_000);
      const page = spoilsPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
      return { spoils: page.spoils, entries: page.entries, items: page.items, total: page.total, spoilsTotal: page.spoilsTotal, pageSize: page.pageSize };
    },
  },
  {
    // One page of the world's open parties. Older pages come from `before`, so
    // a party formed before the newest twenty is still reachable. A grouped
    // caller gets an empty page, as before; every join answer is unchanged.
    method: 'GET',
    path: '/api/party/open',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`party:open:${char.id}`, 120, 60_000);
      return openPartyPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'POST',
    path: '/api/party/create',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`party:${char.id}`, 30, 60_000);
      const body = validateBody(partyCreateSchema, ctx.body);
      const party = createParty(char, { maxSize: body.maxSize, lootRule: body.lootRule });
      return { party, message: `Party formed, up to ${party.maxSize} adventurers.` };
    },
  },
  {
    method: 'POST',
    path: '/api/party/join',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`party:${char.id}`, 30, 60_000);
      const body = validateBody(partyJoinSchema, ctx.body);
      const party = joinParty(char, body.partyId);
      return { party, message: `You joined ${party.members.find((m) => m.leader)?.name ?? 'the party'}'s party.` };
    },
  },
  {
    method: 'POST',
    path: '/api/party/leave',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = leaveParty(char);
      return {
        party: result.party,
        message: result.disbanded ? 'You disbanded the party.' : 'You left the party.',
      };
    },
  },
  {
    method: 'POST',
    path: '/api/party/kick',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyMemberSchema, ctx.body);
      const party = kickFromParty(char, body.charId);
      return { party, message: 'Removed from the party.' };
    },
  },
  {
    method: 'POST',
    path: '/api/party/promote',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyMemberSchema, ctx.body);
      const party = transferLeadership(char, body.charId);
      return { party, message: 'Leadership transferred.' };
    },
  },
  {
    method: 'POST',
    path: '/api/party/ready',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyReadySchema, ctx.body);
      const party = setReady(char, body.ready);
      return { party, message: body.ready ? 'Marked ready.' : 'No longer ready.' };
    },
  },
  {
    method: 'POST',
    path: '/api/party/settings',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partySettingsSchema, ctx.body);
      const party = updateParty(char, { lootRule: body.lootRule, status: body.status });
      return { party, message: 'Party updated.' };
    },
  },
  {
    method: 'POST',
    path: '/api/party/invite',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`party:${char.id}`, 30, 60_000);
      const body = validateBody(partyInviteSchema, ctx.body);
      return inviteToParty(char, body.name);
    },
  },
  {
    method: 'POST',
    path: '/api/party/invites/respond',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyInviteResponseSchema, ctx.body);
      return respondToPartyInvite(char, body.inviteId, body.accept);
    },
  },
  {
    method: 'POST',
    path: '/api/party/loot/roll',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(lootRollSchema, ctx.body);
      return voteOnRoll(char, body.rollId, body.choice);
    },
  },
  /* --------------------------------------------------------------- friends --- */
  {
    method: 'GET',
    path: '/api/friends',
    handler: (ctx) => friendsView(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/friends/request',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`friends:${char.id}`, 20, 60_000);
      const body = validateBody(friendRequestSchema, ctx.body);
      return sendFriendRequest(char, body.name);
    },
  },
  {
    method: 'POST',
    path: '/api/friends/respond',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(friendRespondSchema, ctx.body);
      const view = respondToFriendRequest(char, body.requestId, body.accept);
      return {
        ...view,
        message: body.accept ? 'Friend request accepted.' : 'Friend request declined.',
      };
    },
  },
  {
    method: 'POST',
    path: '/api/friends/withdraw',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { requestId?: string; request_id?: string; id?: string; charId?: string; char_id?: string; name?: string };
      const id =
        body.requestId ?? body.request_id ?? body.id ?? body.charId ?? body.char_id ?? body.name ?? '';
      const view = withdrawFriendRequest(char, String(id));
      return { ...view, message: 'Friend request withdrawn.' };
    },
  },
  {
    method: 'POST',
    path: '/api/friends/cancel',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { requestId?: string; request_id?: string; id?: string; charId?: string; char_id?: string; name?: string };
      const id =
        body.requestId ?? body.request_id ?? body.id ?? body.charId ?? body.char_id ?? body.name ?? '';
      const view = withdrawFriendRequest(char, String(id));
      return { ...view, message: 'Friend request withdrawn.' };
    },
  },
  {
    method: 'POST',
    path: '/api/friends/remove',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyMemberSchema, ctx.body);
      const view = removeFriend(char, body.charId);
      return { ...view, message: 'Removed from your friends.' };
    },
  },
  {
    method: 'POST',
    path: '/api/friends/block',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`friends:${char.id}`, 20, 60_000);
      const body = validateBody(friendRequestSchema, ctx.body);
      const result = blockPlayer(char.id, body.name);
      // A block ends a live trade between the two, with nothing moved.
      cancelTradeBetween(char.id, result.block.charId);
      return { ...friendsView(char), ...result };
    },
  },
  {
    method: 'POST',
    path: '/api/friends/unblock',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`friends:${char.id}`, 20, 60_000);
      const body = validateBody(friendRequestSchema, ctx.body);
      const result = unblockPlayer(char.id, body.name);
      return { ...friendsView(char), ...result };
    },
  },
  /* ------------------------------------------------------------------ mail --- */
  {
    // The whole mailbox in pages, newest first, each page read with the cursor
    // the last letter printed. Read-only: sending, claiming, deleting and the
    // expiry sweep keep their answers, and an old letter is refused exactly as
    // before if it has expired in the meantime.
    method: 'GET',
    path: '/api/mail',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mail:read:${char.id}`, 120, 60_000);
      return mailPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'POST',
    path: '/api/mail/send',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`mail:${char.id}`, 10, 60_000);
      const body = validateBody(mailSendSchema, ctx.body);
      const result = sendMail(char, body);
      pingMailbox(char.id);
      return result;
    },
  },
  {
    method: 'POST',
    path: '/api/mail/:id/read',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = readMail(char, String(ctx.params.id ?? ''));
      pingMailbox(char.id);
      return result;
    },
  },
  {
    method: 'POST',
    path: '/api/mail/:id/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = claimMail(char, String(ctx.params.id ?? ''));
      pingMailbox(char.id);
      return result;
    },
  },
  {
    method: 'POST',
    path: '/api/mail/:id/delete',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(mailDeleteSchema, ctx.body ?? {});
      const result = deleteMail(char, String(ctx.params.id ?? ''), body.discardAttachments);
      pingMailbox(char.id);
      return result;
    },
  },
  /* --------------------------------------------------------------- bounties --- */
  {
    method: 'GET',
    path: '/api/bounties',
    handler: (ctx) => bountyBoard(activeChar(ctx)),
  },
  {
    method: 'POST',
    path: '/api/bounties/:id/claim',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`bounties:${char.id}`, 30, 60_000);
      return claimBounty(char, String(ctx.params.id ?? ''));
    },
  },
  /* ---------------------------------------------------------------- guilds --- */
  {
    method: 'GET',
    path: '/api/guild',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { guild: guildForChar(char.id), invites: guildInvitesFor(char.id), serverNow: Date.now() };
    },
  },
  {
    method: 'GET',
    path: '/api/guild/log',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`guild:log:${char.id}`, 120, 60_000);
      return guildBankLogPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'GET',
    path: '/api/guild/expedition',
    handler: (ctx) => {
      const char = activeChar(ctx);
      // Reading the view is what rolls the week over and settles last week.
      rateLimit(`guild:expedition:${char.id}`, 60, 60_000);
      return { expedition: expeditionView(char.id) };
    },
  },
  {
    method: 'GET',
    path: '/api/guild/expedition/history',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`guild:expedition:${char.id}`, 60, 60_000);
      return expeditionHistoryPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
    },
  },
  {
    method: 'GET',
    path: '/api/guild/expedition/contributors',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`guild:expedition:${char.id}`, 60, 60_000);
      return expeditionContributorsPage(char.id, (ctx.query.get('before') ?? ctx.query.get('contributorBefore') ?? ctx.query.get('contributorCursor') ?? '').slice(0, 80));
    },
  },
  {
    method: 'GET',
    path: '/api/guild/expedition/history/contributors',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`guild:expedition:${char.id}`, 60, 60_000);
      const week =
        ctx.query.get('week') ??
        ctx.query.get('weekCursor') ??
        ctx.query.get('historyCursor') ??
        ctx.query.get('beforeWeek') ??
        ctx.query.get('before') ??
        '';
      const contributorBefore =
        ctx.query.get('contributorBefore') ??
        ctx.query.get('contributorCursor') ??
        ctx.query.get('contributor') ??
        '';
      return expeditionHistoryContributorsPage(char.id, week.slice(0, 80), contributorBefore.slice(0, 80));
    },
  },
  {
    method: 'POST',
    path: '/api/guild/create',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`guild:${char.id}`, 10, 60_000);
      const body = validateBody(guildCreateSchema, ctx.body);
      const guild = createGuild(char, { name: body.name, tag: body.tag, motto: body.motto });
      return {
        guild,
        message: `You founded ${guild.name} [${guild.tag}].`,
        state: buildState(char.id),
      };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/invite',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`guild:${char.id}`, 20, 60_000);
      const body = validateBody(guildInviteSchema, ctx.body);
      return inviteToGuild(char, body.name);
    },
  },
  {
    method: 'POST',
    path: '/api/guild/invites/respond',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildInviteResponseSchema, ctx.body);
      return respondToGuildInvite(char, body.inviteId, body.accept);
    },
  },
  {
    method: 'POST',
    path: '/api/guild/leave',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = leaveGuild(char);
      return { guild: result.guild, message: 'You left the guild.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/kick',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyMemberSchema, ctx.body);
      const guild = kickFromGuild(char, body.charId);
      return { guild, message: 'Member removed from the guild.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/rank',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildRankSchema, ctx.body);
      const guild = setGuildRank(char, body.charId, body.rank);
      return { guild, message: 'Rank changed.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/settings',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildMottoSchema, ctx.body);
      const guild = setGuildMotto(char, body.motto);
      return { guild, message: 'Motto updated.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/announcement',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildAnnouncementSchema, ctx.body);
      const guild = setGuildAnnouncement(char, body.text);
      return { guild, message: body.text.trim() === '' ? 'Announcement cleared.' : 'Announcement posted.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/transfer',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyMemberSchema, ctx.body);
      const guild = transferGuildLeadership(char, body.charId);
      return { guild, message: 'Leadership handed over.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/disband',
    handler: (ctx) => {
      const char = activeChar(ctx);
      disbandGuild(char);
      return { guild: null, message: 'The guild is disbanded.' };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/bank/item',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildItemSchema, ctx.body);
      const guild = depositItemToGuild(char, body.inventoryId);
      return { guild, message: 'Deposited into the guild vault.', state: buildState(char.id) };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/bank/withdraw',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildBankItemSchema, ctx.body);
      const guild = withdrawItemFromGuild(char, body.bankId);
      return { guild, message: 'Withdrawn from the guild vault.', state: buildState(char.id) };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/bank/gold',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildGoldSchema, ctx.body);
      const guild = depositGoldToGuild(char, body.amount);
      return { guild, message: `Banked ${body.amount} gold.`, state: buildState(char.id) };
    },
  },
  {
    method: 'POST',
    path: '/api/guild/upgrade',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(guildUpgradeSchema, ctx.body);
      const guild = purchaseGuildUpgrade(char, body.upgrade);
      return { guild, message: 'Upgrade purchased from the treasury.' };
    },
  },
  /* ---------------------------------------------------------------- arena --- */
  {
    method: 'GET',
    path: '/api/arena',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { arena: arenaView(char) };
    },
  },
  {
    method: 'GET',
    path: '/api/arena/ladder',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const page = arenaLadderPage((ctx.query.get('before') ?? '').slice(0, 80), undefined, char.id);
      return { ladder: page.entries, total: page.total, pageSize: page.pageSize };
    },
  },
  {
    method: 'GET',
    path: '/api/arena/history',
    cacheControl: 'no-store',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`arena:history:${char.id}`, 120, 60_000);
      const page = arenaHistoryPage(char, (ctx.query.get('before') ?? '').slice(0, 80));
      return { history: page.entries, total: page.total, pageSize: page.pageSize };
    },
  },
  {
    method: 'POST',
    path: '/api/arena/defense',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`arena:defense:${char.id}`, 20, 60_000);
      const body = validateBody(arenaDefenseSchema, ctx.body);
      const arena = setDefense(char, { tactics: body.tactics, refresh: body.refresh });
      return { arena, message: 'Defense team set.', state: buildState(char.id) };
    },
  },
  {
    method: 'POST',
    path: '/api/arena/async',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`arena:start:${char.id}`, 20, 60_000);
      const arena = arenaView(char);
      if (arena.activeMatch) throw new HttpError(409, 'You already have an arena match.', 'match_active');
      const match = startAsyncMatch(char);
      return { match, arena: arenaView(char), message: 'A defense team answers your challenge.' };
    },
  },
  {
    method: 'POST',
    path: '/api/arena/action',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`arena:action:${char.id}`, 20, 1000);
      const body = validateBody(arenaActionSchema, ctx.body);
      const match = submitArenaAction(char, body.matchId, {
        action: body.action as ArenaAction,
        abilityId: body.abilityId,
        itemId: body.itemId,
      });
      return { match, arena: arenaView(char), state: buildState(char.id) };
    },
  },
  {
    method: 'POST',
    path: '/api/arena/queue',
    handler: (ctx) => {
      const char = activeChar(ctx);
      rateLimit(`arena:queue:${char.id}`, 20, 60_000);
      return { arena: joinQueue(char), message: 'Looking for an opponent.' };
    },
  },
  {
    method: 'POST',
    path: '/api/arena/queue/leave',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { arena: leaveQueue(char), message: 'Left the queue.' };
    },
  },
  {
    method: 'POST',
    path: '/api/arena/forfeit',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(arenaMatchSchema, ctx.body);
      const match = forfeitArenaMatch(char, body.matchId);
      return { match, arena: arenaView(char), state: buildState(char.id), message: 'You concede the bout.' };
    },
  },
  /* ------------------------------------------------- operator: maintenance --- */
  {
    method: 'GET',
    path: '/api/admin/maintenance',
    handler: (ctx) => {
      adminChar(ctx);
      return maintenanceState();
    },
  },
  {
    method: 'POST',
    path: '/api/admin/maintenance',
    handler: (ctx) => {
      const char = adminChar(ctx);
      rateLimit(`admin-maintenance:${char.id}`, 30, 60_000);
      const body = validateBody(adminMaintenanceSchema, ctx.body ?? {});
      const current = maintenanceState();
      return setMaintenanceState({
        enabled: body.enabled,
        message: body.message === undefined ? current.message : body.message,
        until: body.until === undefined ? current.until : body.until,
      });
    },
  },
];
