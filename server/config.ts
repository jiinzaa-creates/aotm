/**
 * Environment configuration. One place reads process.env; everything else takes
 * a validated `Config`. Invalid values fail fast at boot with every problem
 * listed at once, so a typo never becomes a mysterious runtime error.
 */
import { resolve } from 'node:path';
import { LOG_LEVELS, type LogLevel } from './logger.ts';

export type NodeEnv = 'development' | 'test' | 'production';
export type HubMode = 'embedded' | 'remote';
/**
 * `lax` keeps the browser's own cross-site write protection. `none` is for a
 * client hosted on another site (for example GitHub Pages) and hands that job to
 * the server's origin allow-list, so it is opt-in and needs `CROSS_SITE_ORIGINS`.
 */
export type SameSiteMode = 'lax' | 'none';

export interface RateLimitConfig {
  limit: number;
  windowMs: number;
}

export interface Config {
  nodeEnv: NodeEnv;
  isProduction: boolean;
  isTest: boolean;
  port: number;
  host: string;
  dbPath: string;
  databaseUrl: string | null;
  databaseReplicaUrl: string | null;
  databasePoolMax: number;
  databaseStatementTimeoutMs: number;
  slowQueryMs: number;
  telemetryRetentionDays: number;
  metricsToken: string | null;
  backupMaxAgeHours: number;
  hubMode: HubMode;
  redisUrl: string | null;
  internalToken: string | null;
  gatewayPort: number;
  gatewayShard: number;
  gatewayShards: number;
  gameHttpUrl: string;
  distDir: string;
  allowedOrigins: string[];
  crossSiteOrigins: string[];
  cookieSameSite: SameSiteMode;
  logLevel: LogLevel;
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  maintenanceUntil: number | null;
  /** Stripe keys. Both empty means the store shows "payments not yet enabled". */
  stripeSecretKey: string | null;
  stripeWebhookSecret: string | null;
  /** Public base URL used for checkout return links. Falls back to the request host. */
  publicUrl: string | null;
  maxBodyBytes: number;
  sessionTtlHours: number;
  characterLimit: number;
  limits: {
    user: RateLimitConfig;
    ip: RateLimitConfig;
    authAttempts: RateLimitConfig;
  };
}

export class ConfigError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(`Invalid configuration:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

function raw(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : undefined;
}

function readInt(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
  problems: string[],
): number {
  const value = raw(env, key);
  if (value === undefined) return fallback;
  if (!/^-?\d+$/.test(value)) {
    problems.push(`${key} must be a whole number (received "${value}").`);
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    problems.push(`${key} must be between ${min} and ${max} (received ${parsed}).`);
    return fallback;
  }
  return parsed;
}

function readEnum<T extends string>(
  env: NodeJS.ProcessEnv,
  key: string,
  allowed: readonly T[],
  fallback: T,
  problems: string[],
): T {
  const value = raw(env, key)?.toLowerCase();
  if (value === undefined) return fallback;
  if (!(allowed as readonly string[]).includes(value)) {
    problems.push(`${key} must be one of: ${allowed.join(', ')} (received "${value}").`);
    return fallback;
  }
  return value as T;
}

/** Comma- or whitespace-separated list, de-duplicated, order preserved. */
export function parseList(value: string | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value.split(/[,\s]+/)) {
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

const HOSTNAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i;

function readDatabaseUrl(env: NodeJS.ProcessEnv, key: string, problems: string[]): string | null {
  const value = raw(env, key);
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
      problems.push(`${key} must use postgres:// or postgresql:// (received "${url.protocol}").`);
      return null;
    }
    if (!url.hostname) throw new Error('missing host');
    return value;
  } catch {
    problems.push(
      `${key} is not a valid Postgres URL. Check for quotes around the value, a # or a space in the password, and a stray character in host:port.`,
    );
    return null;
  }
}

function readRedisUrl(env: NodeJS.ProcessEnv, key: string, problems: string[]): string | null {
  const value = raw(env, key);
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
      problems.push(`${key} must use redis:// or rediss:// (received "${url.protocol}").`);
      return null;
    }
    if (!url.hostname) throw new Error('missing host');
    return value;
  } catch {
    problems.push(`${key} is not a valid Redis URL.`);
    return null;
  }
}

function readMaintenanceMode(env: NodeJS.ProcessEnv, problems: string[]): boolean {
  const value = raw(env, 'MAINTENANCE_MODE');
  if (value === undefined) return false;
  const normalized = value.toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  problems.push(`MAINTENANCE_MODE must be true or false (received "${value}").`);
  return false;
}

function readMaintenanceUntil(env: NodeJS.ProcessEnv, problems: string[]): number | null {
  const value = raw(env, 'MAINTENANCE_UNTIL');
  if (value === undefined) return null;
  const numeric = /^\d+$/.test(value) ? Number(value) : NaN;
  const parsed = Number.isFinite(numeric) ? numeric : Date.parse(value);
  if (!Number.isFinite(parsed)) {
    problems.push(`MAINTENANCE_UNTIL must be an ISO date or epoch milliseconds (received "${value}").`);
    return null;
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const nodeEnv = readEnum<NodeEnv>(env, 'NODE_ENV', ['development', 'test', 'production'], 'development', problems);
  const port = readInt(env, 'PORT', 8787, 1, 65535, problems);
  const host = raw(env, 'HOST') ?? '0.0.0.0';
  const dbPath = raw(env, 'MULTIVERSE_DB') ?? resolve(process.cwd(), 'data/multiverse.db');
  const databaseUrl = readDatabaseUrl(env, 'DATABASE_URL', problems);
  const databaseReplicaUrl = readDatabaseUrl(env, 'DATABASE_REPLICA_URL', problems);
  if (databaseReplicaUrl && !databaseUrl) {
    problems.push('DATABASE_REPLICA_URL requires DATABASE_URL; SQLite has no replica.');
  }
  const databasePoolMax = readInt(env, 'DATABASE_POOL_MAX', 10, 1, 50, problems);
  const databaseStatementTimeoutMs = readInt(env, 'DATABASE_STATEMENT_TIMEOUT_MS', 10_000, 1000, 60_000, problems);
  const slowQueryMs = readInt(env, 'SLOW_QUERY_MS', 100, 1, 60_000, problems);
  const telemetryRetentionDays = readInt(env, 'TELEMETRY_RETENTION_DAYS', 90, 1, 3650, problems);
  const metricsToken = raw(env, 'METRICS_TOKEN') ?? null;
  if (metricsToken && metricsToken.length < 16) {
    problems.push('METRICS_TOKEN must be at least 16 characters when set; a short scrape token is guessable.');
  }
  const backupMaxAgeHours = readInt(env, 'BACKUP_MAX_AGE_HOURS', 26, 1, 8760, problems);
  const hubMode = readEnum<HubMode>(env, 'HUB_MODE', ['embedded', 'remote'], 'embedded', problems);
  const redisUrl = readRedisUrl(env, 'REDIS_URL', problems);
  if (hubMode === 'remote' && !redisUrl) {
    problems.push('HUB_MODE=remote requires REDIS_URL; the game process and its gateways need a fan-out bus.');
  }
  const internalToken = raw(env, 'INTERNAL_TOKEN') ?? null;
  if (hubMode === 'remote' && (!internalToken || internalToken.length < 16)) {
    problems.push('HUB_MODE=remote requires INTERNAL_TOKEN of at least 16 characters.');
  }
  const gatewayPort = readInt(env, 'GATEWAY_PORT', 8788, 1, 65535, problems);
  const gatewayShards = readInt(env, 'GATEWAY_SHARDS', 1, 1, 64, problems);
  const gatewayShard = readInt(env, 'GATEWAY_SHARD', 0, 0, 63, problems);
  if (gatewayShard >= gatewayShards) {
    problems.push(`GATEWAY_SHARD must be below GATEWAY_SHARDS (received ${gatewayShard} of ${gatewayShards}).`);
  }
  const gameHttpUrl = raw(env, 'GAME_HTTP_URL') ?? `http://127.0.0.1:${port}`;
  try {
    new URL(gameHttpUrl);
  } catch {
    problems.push('GAME_HTTP_URL is not a valid URL.');
  }
  const distDir = raw(env, 'MULTIVERSE_DIST') ?? resolve(process.cwd(), 'dist');
  const logLevel = readEnum<LogLevel>(
    env,
    'LOG_LEVEL',
    LOG_LEVELS,
    nodeEnv === 'production' ? 'info' : 'debug',
    problems,
  );
  const stripeSecretKey = raw(env, 'STRIPE_SECRET_KEY') ?? null;
  const stripeWebhookSecret = raw(env, 'STRIPE_WEBHOOK_SECRET') ?? null;
  if (stripeSecretKey && !/^sk_(test|live)_/.test(stripeSecretKey)) {
    problems.push('STRIPE_SECRET_KEY must be a Stripe secret key (sk_test_ or sk_live_).');
  }
  if (stripeWebhookSecret && !stripeWebhookSecret.startsWith('whsec_')) {
    problems.push('STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret (whsec_...).');
  }
  if (Boolean(stripeSecretKey) !== Boolean(stripeWebhookSecret)) {
    problems.push('STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be set together; without both, payments stay disabled.');
  }
  const publicUrlRaw = raw(env, 'PUBLIC_URL') ?? null;
  if (publicUrlRaw) {
    try {
      const parsed = new URL(publicUrlRaw);
      if (parsed.protocol !== 'https:' && nodeEnv === 'production') {
        problems.push('PUBLIC_URL must use https in production.');
      }
    } catch {
      problems.push('PUBLIC_URL must be a full URL such as https://game.example.com.');
    }
  }
  const maxBodyBytes = readInt(env, 'MAX_BODY_BYTES', 128 * 1024, 1024, 8 * 1024 * 1024, problems);
  const sessionTtlHours = readInt(env, 'SESSION_TTL_HOURS', 14 * 24, 1, 24 * 365, problems);
  const characterLimit = readInt(env, 'CHARACTER_LIMIT', 4, 1, 24, problems);

  const maintenanceMode = readMaintenanceMode(env, problems);
  const maintenanceMessage = raw(env, 'MAINTENANCE_MESSAGE') ?? null;
  if (maintenanceMessage && maintenanceMessage.length > 280) {
    problems.push('MAINTENANCE_MESSAGE must be at most 280 characters.');
  }
  const maintenanceUntil = readMaintenanceUntil(env, problems);

  const allowedOrigins = parseList(raw(env, 'ALLOWED_ORIGINS'));
  for (const origin of allowedOrigins) {
    if (!HOSTNAME.test(origin)) {
      problems.push(`ALLOWED_ORIGINS entry "${origin}" is not a hostname[:port].`);
    }
  }

  // A client on another site: full origins only. `new URL` normalises, so an
  // entry that is not already its own origin (a path, a trailing slash, a user
  // name, a query) is a mistake worth stopping at boot.
  const crossSiteOrigins = parseList(raw(env, 'CROSS_SITE_ORIGINS'));
  for (const entry of crossSiteOrigins) {
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      problems.push(`CROSS_SITE_ORIGINS entry "${entry}" is not a URL such as https://game.example.com.`);
      continue;
    }
    if (parsed.origin !== entry) {
      problems.push(
        `CROSS_SITE_ORIGINS entry "${entry}" must be a bare origin such as https://game.example.com (no path, trailing slash, query or credentials).`,
      );
    }
    if (parsed.protocol !== 'https:' && nodeEnv === 'production') {
      problems.push(`CROSS_SITE_ORIGINS entry "${entry}" must use https in production.`);
    }
  }

  const cookieSameSite = readEnum<SameSiteMode>(env, 'SESSION_COOKIE_SAMESITE', ['lax', 'none'], 'lax', problems);
  // `SameSite=None` without an allow-list would drop the browser's CSRF guard
  // and replace it with nothing.
  if (cookieSameSite === 'none' && crossSiteOrigins.length === 0) {
    problems.push('SESSION_COOKIE_SAMESITE=none needs CROSS_SITE_ORIGINS, which is the guard that replaces it.');
  }

  const limits = {
    user: { limit: readInt(env, 'RATE_LIMIT_USER', 240, 1, 100_000, problems), windowMs: 60_000 },
    ip: { limit: readInt(env, 'RATE_LIMIT_IP', 600, 1, 100_000, problems), windowMs: 60_000 },
    authAttempts: {
      limit: readInt(env, 'RATE_LIMIT_AUTH', 10, 1, 10_000, problems),
      windowMs: 10 * 60_000,
    },
  };

  if (problems.length) throw new ConfigError(problems);

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    port,
    host,
    dbPath,
    databaseUrl,
    databaseReplicaUrl,
    databasePoolMax,
    databaseStatementTimeoutMs,
    slowQueryMs,
    telemetryRetentionDays,
    metricsToken,
    backupMaxAgeHours,
    hubMode,
    redisUrl,
    internalToken,
    gatewayPort,
    gatewayShard,
    gatewayShards,
    gameHttpUrl,
    distDir,
    allowedOrigins,
    crossSiteOrigins,
    cookieSameSite,
    logLevel,
    maintenanceMode,
    maintenanceMessage,
    maintenanceUntil,
    stripeSecretKey,
    stripeWebhookSecret,
    publicUrl: publicUrlRaw,
    maxBodyBytes,
    sessionTtlHours,
    characterLimit,
    limits,
  };
}

/** Non-fatal advice surfaced at boot. */
export function configWarnings(config: Config): string[] {
  const warnings: string[] = [];
  if (config.crossSiteOrigins.length > 0 && config.cookieSameSite === 'lax') {
    warnings.push(
      'CROSS_SITE_ORIGINS is set but the session cookie is SameSite=Lax: a browser on another site will not send it. Set SESSION_COOKIE_SAMESITE=none to serve a client from that origin.',
    );
  }
  if (config.cookieSameSite === 'none' && !config.isProduction) {
    warnings.push(
      'SESSION_COOKIE_SAMESITE=none needs a Secure cookie; Secure is only added in production, so a browser over http will drop this cookie.',
    );
  }
  if (config.isProduction && config.allowedOrigins.length === 0) {
    warnings.push(
      'ALLOWED_ORIGINS is empty; cross-origin POSTs are only accepted from the request Host. Set it when a reverse proxy rewrites Host.',
    );
  }
  if (
    config.isProduction &&
    !config.databaseUrl &&
    config.dbPath.startsWith(process.cwd()) &&
    !process.env.MULTIVERSE_DB
  ) {
    warnings.push(`MULTIVERSE_DB is unset; using the default path inside the working directory (${config.dbPath}).`);
  }
  // A managed Postgres (Supabase, Neon) refuses an unencrypted connection,
  // and the pooler in front of it may too. Saying so at boot beats a timeout.
  if (config.databaseUrl) {
    const host = (() => {
      try {
        return new URL(config.databaseUrl).hostname;
      } catch {
        return '';
      }
    })();
    const managed = /(^|\.)(supabase\.co|supabase\.com|neon\.tech)$/i.test(host);
    if (managed && !/[?&]sslmode=/.test(config.databaseUrl)) {
      warnings.push(
        `DATABASE_URL points at ${host} without sslmode; a hosted Postgres usually requires TLS. Add ?sslmode=require to the connection string.`,
      );
    }
  }
  if (config.isProduction && !config.databaseUrl) {
    warnings.push('DATABASE_URL is unset; SQLite is a single-node development backend, not a production HA store.');
  }
  if (config.databaseUrl && !config.databaseReplicaUrl) {
    warnings.push('DATABASE_REPLICA_URL is unset; replica-safe reads will use the primary.');
  }
  if (config.isProduction && config.hubMode === 'embedded') {
    warnings.push(
      'HUB_MODE is embedded; /ws is served by this process. Set HUB_MODE=remote, REDIS_URL and INTERNAL_TOKEN to run the gateway.',
    );
  }
  if (!config.stripeSecretKey || !config.stripeWebhookSecret) {
    warnings.push('Stripe keys are not set; the store shows payments not yet enabled and refuses every checkout.');
  }
  if (config.host === '0.0.0.0' && config.isProduction) {
    warnings.push('HOST is 0.0.0.0; keep the database port closed at the firewall and expose only the proxy.');
  }
  return warnings;
}

export const config: Config = loadConfig();
