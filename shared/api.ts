/**
 * Wire contracts shared verbatim by the game server and the browser client.
 * Keeping them in one module means a response shape cannot drift between the
 * two halves of the application without a type error.
 */

export interface ApiErrorBody {
  error: {
    message: string;
    code: string;
    details?: unknown;
    requestId?: string;
  };
}

export interface MigrationSummary {
  applied: number;
  pending: number;
  current: string | null;
}

export interface HealthResponse {
  ok: boolean;
  db: 'ok' | 'error';
  ready: boolean;
  contentVersion: string;
  uptimeMs: number;
  online: number;
  characters: number;
  migrations: MigrationSummary;
}

export interface ReadinessResponse {
  ready: boolean;
  checkedAt: number;
  checks: Record<string, { ok: boolean; detail?: string }>;
  migrations: MigrationSummary;
}

export interface VersionResponse {
  version: string;
  contentVersion: string;
  commit: string | null;
  builtAt: number | null;
  /** `manifest` after a release build, `dev` when no `dist/release.json` exists. */
  source: 'manifest' | 'dev';
  node: string;
  startedAt: number;
}

export interface StatusResponse {
  status: 'ok' | 'degraded' | 'down';
  checkedAt: number;
  uptimeMs: number;
  online: number;
  version: { version: string; contentVersion: string; commit: string | null; builtAt: number | null };
  checks: { name: 'database' | 'migrations' | 'content' | 'backup'; ok: boolean; detail: string }[];
  backup: { at: number | null; ageMs: number | null; file: string | null; ok: boolean };
  migrations: MigrationSummary;
}

export interface QueryStatView {
  sql: string;
  count: number;
  totalMs: number;
  maxMs: number;
  slow: number;
}

export interface QueryStatsView {
  thresholdMs: number;
  total: number;
  totalMs: number;
  avgMs: number;
  maxMs: number;
  slowQueries: number;
  slowMs: number;
  statements: number;
  truncated: number;
  top: QueryStatView[];
}

export interface VersionResponse {
  version: string;
  contentVersion: string;
  commit: string | null;
  builtAt: number | null;
  /** `manifest` after a release build, `dev` when no `dist/release.json` exists. */
  source: 'manifest' | 'dev';
  node: string;
  startedAt: number;
}

export interface MetricsResponse {
  service: string;
  node: string;
  pid: number;
  uptimeMs: number;
  startedAt: number;
  requests: number;
  responses: Record<string, number>;
  errors: number;
  lastErrorAt: number | null;
  sockets: { opened: number; closed: number; online: number };
  memory: { rssBytes: number; heapUsedBytes: number };
  queries: QueryStatsView;
  database: {
    bytes: number;
    characters: number;
    users: number;
    kind: 'sqlite' | 'postgres';
    pool: { max: number | null; total: number; idle: number; waiting: number } | null;
    replica: { max: number | null; total: number; idle: number; waiting: number } | null;
    reads: { primary: number; replica: number; fallbacks: number };
  };
  migrations: MigrationSummary;
  contentVersion: string;
}
