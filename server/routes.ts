/** HTTP API. Controllers validate shape, call domain services, return state. */
import { all, db, dbHealth, dbSizeBytes, one, run } from './db.ts';
import { HttpError, rateLimit, type Ctx, type RouteDef } from './http.ts';
import { config } from './config.ts';
import { metrics, metricsSnapshot } from './logger.ts';
import { migrationStatus } from './migrate.ts';
import { schema, validateBody } from './validate.ts';
import type { HealthResponse, MetricsResponse, ReadinessResponse } from '../shared/api.ts';
import {
  createSession,
  destroySession,
  findUserByName,
  createUser,
  readSession,
  setActiveCharacter,
  validPassword,
  validUsername,
  verifyPassword,
} from './auth.ts';
import { SESSION_COOKIE } from './http.ts';
import { assertContentValid, CONTENT_VERSION, validateContent } from './content/index.ts';
import { SPECIES, BACKGROUNDS, ORIGINS, TALENTS, PHYSIQUES, BLOODLINES } from './content/species.ts';
import { ABILITIES } from './content/abilities.ts';
import { ITEM_TEMPLATES, RARITIES, RECIPES } from './content/items.ts';
import { WORLDS, LOCATIONS, NPCS, PORTALS } from './content/worlds.ts';
import { ENEMIES, BOSSES, WORLD_BOSSES } from './content/enemies.ts';
import { QUESTS } from './content/quests.ts';
import { FACTIONS } from './content/factions.ts';
import { ATTR_KEYS, type Character } from './core.ts';
import { charactersForUser, loadCharacterByUser, refreshDerived, saveCharacter } from './game/character.ts';
import { createCharacter } from './game/creation.ts';
import { buildState } from './game/state.ts';
import { learnAbility, gather, rest, scout, travel } from './game/world.ts';
import {
  performAction,
  startLocationBoss,
  startWildEncounter,
  startWorldBossFight,
  type CombatActionKind,
} from './game/combat.ts';
import { acceptQuest, claimQuest } from './game/quests.ts';
import {
  buyFromMarket,
  cancelListing,
  craft,
  enhance,
  equip,
  listOnMarket,
  salvage,
  sell,
  unequip,
  useConsumableOutOfCombat,
  inventoryView,
} from './game/inventory.ts';
import { joinFaction, leaderboards, profileByName } from './game/social.ts';
import { buyFactionItem, factionWarState, supplyWar } from './game/factionwar.ts';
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
  openParties,
  partyForChar,
  respondToPartyInvite,
  setReady,
  transferLeadership,
  updateParty,
} from './game/party.ts';
import { LOOT_CHOICES, lootFor, voteOnRoll } from './game/lootroll.ts';
import {
  createGuild,
  disbandGuild,
  depositGoldToGuild,
  depositItemToGuild,
  guildForChar,
  guildInvitesFor,
  inviteToGuild,
  kickFromGuild,
  leaveGuild,
  purchaseGuildUpgrade,
  respondToGuildInvite,
  setGuildMotto,
  setGuildRank,
  transferGuildLeadership,
  withdrawItemFromGuild,
} from './game/guild.ts';
import { GUILD_MEMBER_RANKS } from './content/guilds.ts';
import {
  arenaHistory,
  arenaLadder,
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
import { friendsView, removeFriend, respondToFriendRequest, sendFriendRequest } from './game/friends.ts';
import { shopFor, buyFromMerchant } from './game/shop.ts';
import { bossStateFor, worldBossAtLocation } from './game/worldboss.ts';
import { announce, forceDisconnect, onlineCount, broadcastAll } from './hub.ts';
import { xpToNext } from './game/formulas.ts';

assertContentValid();

/* ------------------------------------------------------------ validation --- */

/* Only the shape is checked here; domain rules (name policy, allocation, world
 * gates) stay in the game modules so there is exactly one place they can fail. */
const credentialsSchema = schema.object({
  username: schema.string({ min: 1, max: 64 }),
  password: schema.string({ min: 1, max: 200, trim: false }),
});

const characterSchema = schema.object({
  name: schema.string({ min: 1, max: 64 }),
  species: schema.string({ min: 1, max: 64 }),
  origin: schema.string({ min: 1, max: 64 }),
  background: schema.string({ min: 1, max: 64 }),
  alignment: schema.string({ min: 1, max: 32 }).optional(),
  attributes: schema.record(schema.number({ min: 0, max: 99 })).optional(),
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

const partyInviteSchema = schema.object({
  name: schema.string({ min: 1, max: 32 }),
});

const partyInviteResponseSchema = schema.object({
  inviteId: schema.string({ min: 1, max: 64 }),
  accept: schema.boolean(),
});

const lootRollSchema = schema.object({
  rollId: schema.string({ min: 1, max: 64 }),
  choice: schema.enum(LOOT_CHOICES),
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

function migrationSummary(): HealthResponse['migrations'] {
  const status = migrationStatus(db);
  return { applied: status.applied.length, pending: status.pending.length, current: status.current };
}

function readiness(): ReadinessResponse {
  const contentErrors = validateContent();
  const status = migrationStatus(db);
  const checks: ReadinessResponse['checks'] = {
    database: { ok: dbHealth() },
    migrations: {
      ok: status.pending.length === 0,
      detail: status.pending.length === 0 ? 'up to date' : `${status.pending.length} pending`,
    },
    content: {
      ok: contentErrors.length === 0,
      detail: contentErrors.length === 0 ? `${CONTENT_VERSION} valid` : contentErrors[0],
    },
  };
  return {
    ready: Object.values(checks).every((check) => check.ok),
    checkedAt: Date.now(),
    checks,
    migrations: migrationSummary(),
  };
}

function str(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || value.trim().length === 0)
    throw new HttpError(400, `${field} is required.`, 'bad_input');
  const out = value.trim();
  if (out.length > max) throw new HttpError(400, `${field} is too long.`, 'bad_input');
  return out;
}

function activeChar(ctx: Ctx): Character {
  if (!ctx.session) throw new HttpError(401, 'Not signed in.', 'unauthenticated');
  const char = loadCharacterByUser(ctx.session.userId);
  if (!char) throw new HttpError(400, 'No active character.', 'no_character');
  return char;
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
      const ready = readiness();
      return {
        ok: true,
        db: dbHealth() ? 'ok' : 'error',
        ready: ready.ready,
        contentVersion: CONTENT_VERSION,
        uptimeMs: Date.now() - metrics.startedAt,
        online: onlineCount(),
        characters: one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')?.n ?? 0,
        migrations: migrationSummary(),
      };
    },
  },
  {
    method: 'GET',
    path: '/api/health/ready',
    public: true,
    handler: (ctx) => {
      const report = readiness();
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
        database: {
          bytes: dbSizeBytes(),
          characters: one<{ n: number }>('SELECT COUNT(*) AS n FROM characters')?.n ?? 0,
          users: one<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0,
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
      chunks: all<{ name: string }>("SELECT id AS name FROM sqlite_master WHERE type='table' ORDER BY name").length,
    }),
  },
  {
    method: 'GET',
    path: '/api/bootstrap',
    public: true,
    handler: () => ({
      contentVersion: CONTENT_VERSION,
      species: SPECIES,
      backgrounds: BACKGROUNDS,
      origins: ORIGINS,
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
      })),
      attributeKeys: ATTR_KEYS,
      rarities: RARITIES,
      trees: ['martial', 'ki', 'arcane', 'cursed', 'divine', 'tech'],
    }),
  },
  {
    method: 'GET',
    path: '/api/codex',
    public: true,
    handler: () => ({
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
      bestiary: [...ENEMIES, ...BOSSES].map((e) => ({
        id: e.id,
        name: e.name,
        level: e.level,
        archetype: e.archetype,
        lore: e.lore,
        icon: e.icon,
        isBoss: 'isBoss' in e,
        weak: e.weak,
        resist: e.resist,
      })),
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
      locations: LOCATIONS.map((l) => ({ id: l.id, name: l.name, worldId: l.worldId, kind: l.kind, danger: l.danger })),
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
      recipes: RECIPES,
      xpCurve: Array.from({ length: 12 }, (_, i) => ({ level: i + 1, xp: xpToNext(i + 1) })),
    }),
  },
  {
    method: 'POST',
    path: '/api/auth/register',
    public: true,
    handler: (ctx) => {
      rateLimit(`auth:${ctx.ip}`, config.limits.authAttempts.limit, config.limits.authAttempts.windowMs);
      const body = validateBody(credentialsSchema, ctx.body);
      const nameError = validUsername(body.username);
      if (nameError) throw new HttpError(400, nameError, 'bad_username');
      const passError = validPassword(body.password);
      if (passError) throw new HttpError(400, passError, 'bad_password');
      if (findUserByName(body.username)) throw new HttpError(409, 'That username is taken.', 'username_taken');
      const user = createUser(body.username, body.password);
      const token = createSession(user.id);
      ctx.cookie(SESSION_COOKIE, token, 14 * 24 * 3600);
      return { user: { id: user.id, username: user.username }, characters: [] };
    },
  },
  {
    method: 'POST',
    path: '/api/auth/login',
    public: true,
    handler: (ctx) => {
      rateLimit(`auth:${ctx.ip}`, config.limits.authAttempts.limit, config.limits.authAttempts.windowMs);
      const body = validateBody(credentialsSchema, ctx.body);
      const user = findUserByName(body.username);
      const password = body.password;
      if (!user || !verifyPassword(password, user.pass_hash)) {
        throw new HttpError(401, 'Wrong username or password.', 'bad_credentials');
      }
      const token = createSession(user.id);
      ctx.cookie(SESSION_COOKIE, token, 14 * 24 * 3600);
      const chars = charactersForUser(user.id).map(summariseCharacter);
      return {
        user: { id: user.id, username: user.username },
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
      if (char) forceDisconnect(char.id);
      return { ok: true };
    },
  },
  {
    method: 'GET',
    path: '/api/me',
    handler: (ctx) => {
      const user = one<{ id: string; username: string; active_char: string | null }>(
        'SELECT id, username, active_char FROM users WHERE id = ?',
        ctx.session!.userId,
      );
      const characters = charactersForUser(ctx.session!.userId);
      const active = user?.active_char && characters.some((c) => c.id === user.active_char) ? user.active_char : null;
      return {
        user: { id: user!.id, username: user!.username },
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
      });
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
      const row = one<{ id: string; user_id: string }>(
        'SELECT id, user_id FROM characters WHERE id = ?',
        ctx.params.id!,
      );
      if (!row || row.user_id !== ctx.session!.userId) throw new HttpError(404, 'Character not found.', 'no_character');
      run('DELETE FROM characters WHERE id = ?', row.id);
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
    path: '/api/world/rest',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const result = rest(char.id);
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* -------------------------------------------------------------- combat --- */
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
        announce(`${char.name} landed the final blow on a world boss.`);
      } else if (result.outcome === 'victory' && result.rewards) {
        announce(`${char.name} defeated ${result.view.enemy.name}.`);
      }
      const wb = worldBossAtLocation(char.locationId);
      if (wb) broadcastAll({ type: 'worldboss', boss: bossStateFor(wb.row) });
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
      const body = (ctx.body ?? {}) as { abilityId?: string };
      const result = learnAbility(char, str(body.abilityId, 'Ability', 64));
      saveCharacter(char);
      return { state: buildState(char.id), message: `Learned ${result.ability.name} for ${result.cost} gold.` };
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
      return {
        state: buildState(char.id),
        message: `Quest complete. +${result.xp} XP, +${result.gold} gold${result.ability ? `, learned ${result.ability}` : ''}.`,
        rewards: result,
      };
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
  {
    method: 'POST',
    path: '/api/inventory/use',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = useConsumableOutOfCombat(char.id, str(body.itemId, 'Item', 64));
      return { state: buildState(char.id), message: result.message };
    },
  },
  {
    method: 'POST',
    path: '/api/inventory/sell',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = (ctx.body ?? {}) as { itemId?: string };
      const result = sell(char.id, str(body.itemId, 'Item', 64));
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
      return { state: buildState(char.id), message: result.message };
    },
  },
  /* --------------------------------------------------------------- market --- */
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
  {
    method: 'GET',
    path: '/api/leaderboards',
    handler: () => leaderboards(),
  },
  {
    method: 'GET',
    path: '/api/profile/:name',
    handler: (ctx) => profileByName(ctx.params.name!),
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
      const channel = body.channel === 'local' ? 'local' : 'global';
      // eslint-disable-next-line no-control-regex -- deliberate: strip control characters players paste into chat
      const text = str(body.text, 'Message', 400).replace(/[\u0000-\u001f\u007f]/g, ' ');
      rateLimit(`chat:${char.id}`, 30, 60_000);
      run(
        'INSERT INTO chat (channel, world_id, author_char_id, author_name, text, at) VALUES (?, ?, ?, ?, ?, ?)',
        channel,
        char.worldId,
        char.id,
        char.name,
        text,
        Date.now(),
      );
      broadcastAll({ type: 'chat', channel, author: char.name, text, at: Date.now() });
      return { ok: true };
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
      return { party: partyForChar(char.id), invites: invitesFor(char.id), loot: lootFor(char) };
    },
  },
  {
    method: 'GET',
    path: '/api/party/open',
    handler: (ctx) => ({ parties: openParties(activeChar(ctx)) }),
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
    path: '/api/friends/remove',
    handler: (ctx) => {
      const char = activeChar(ctx);
      const body = validateBody(partyMemberSchema, ctx.body);
      const view = removeFriend(char, body.charId);
      return { ...view, message: 'Removed from your friends.' };
    },
  },
  /* ---------------------------------------------------------------- guilds --- */
  {
    method: 'GET',
    path: '/api/guild',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { guild: guildForChar(char.id), invites: guildInvitesFor(char.id) };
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
    handler: () => ({ ladder: arenaLadder() }),
  },
  {
    method: 'GET',
    path: '/api/arena/history',
    handler: (ctx) => {
      const char = activeChar(ctx);
      return { history: arenaHistory(char.id) };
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
];
