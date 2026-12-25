/**
 * Minimal, dependency-free HTTP plumbing: routing, cookies, limits, error
 * mapping, request logging, metrics and static files.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readSession, SESSION_TTL_SECONDS, type SessionInfo } from './auth.ts';
import { now } from './core.ts';
import { config } from './config.ts';
import { maintenanceExempt, maintenanceState } from './maintenance.ts';
import { HttpError, RateLimitError, SESSION_ENDED_MESSAGE, errorPayload, isAppError } from './errors.ts';
import { isCrossSiteOrigin, requestOrigin, writeOriginAllowed } from './origins.ts';
import { logger, logError, recordRequest } from './logger.ts';

export { HttpError } from './errors.ts';

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  /** Exact request body text, for Stripe webhook signature verification. */
  rawBody: string;
  ip: string;
  token: string | null;
  session: SessionInfo | null;
  json: (status: number, payload: unknown) => void;
  cookie: (name: string, value: string, maxAgeSec?: number) => void;
  clearCookie: (name: string) => void;
  requestId: string;
}

export type Handler = (ctx: Ctx) => unknown | Promise<unknown>;

export interface RouteDef {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  handler: Handler;
  public?: boolean;
  /** Content-addressed validator for a public read; enables 304 responses. */
  etag?: () => string;
  /** Cache-Control for that read. Defaults to `no-store`. */
  cacheControl?: string;
  /** Read the body as text without JSON parsing (Stripe webhook). */
  rawBody?: boolean;
  /** Skip the browser-origin write check for a server-to-server callback. */
  skipOriginCheck?: boolean;
}

/** Headers every response carries. HSTS is added only in production. */
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  ...(config.isProduction ? { 'Strict-Transport-Security': 'max-age=15552000; includeSubDomains' } : {}),
};

/** gzip is worth its CPU only above this size. */
const COMPRESS_MIN_BYTES = 1024;

function acceptsGzip(req: IncomingMessage): boolean {
  const header = req.headers['accept-encoding'];
  const value = Array.isArray(header) ? header.join(',') : (header ?? '');
  return /\bgzip\b/.test(value) && !/\bgzip\s*;\s*q=0(?:\.0+)?\b/.test(value);
}

export const SESSION_COOKIE = 'mv_session';

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  const ip = raw?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  return ip;
}

/* ----------------------------------------------------------- rate limits --- */

interface Bucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const t = now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= t) {
    bucket = { count: 0, resetAt: t + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count++;
  if (bucket.count > limit) {
    const secs = Math.max(1, Math.ceil((bucket.resetAt - t) / 1000));
    throw new RateLimitError(`Too many requests. Try again in ${secs}s.`, secs);
  }
}

setInterval(() => {
  const t = now();
  for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k);
}, 60_000).unref?.();

/* --------------------------------------------------------------- router --- */

function compile(path: string): { parts: string[]; params: string[] } {
  const parts = path.split('/').filter(Boolean);
  const params = parts.filter((p) => p.startsWith(':')).map((p) => p.slice(1));
  return { parts, params };
}

function match(route: string, path: string): Record<string, string> | null {
  const a = compile(route);
  const b = path.split('/').filter(Boolean);
  if (a.parts.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < a.parts.length; i++) {
    const rp = a.parts[i]!;
    const bp = b[i]!;
    if (rp.startsWith(':')) {
      try {
        out[rp.slice(1)] = decodeURIComponent(bp);
      } catch {
        return null;
      }
    } else if (rp !== bp) return null;
  }
  return out;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const method = req.method ?? 'GET';
  if (method === 'GET' || method === 'DELETE') return '';
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > config.maxBodyBytes) throw new HttpError(413, 'Request body too large.', 'body_too_large');
    chunks.push(buf);
  }
  if (!size) return '';
  return Buffer.concat(chunks).toString('utf8');
}

function parseJsonBody(raw: string): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON body.', 'bad_json');
  }
}

/**
 * CSRF guard for writes. The browser tells us where the request came from; the
 * host headers tell us where it arrived. They must agree, or the origin must be
 * one the owner listed in CROSS_SITE_ORIGINS for a client on another site.
 * `server/origins.ts` holds the rule; this is only the refusal.
 */
function assertWriteOrigin(req: IncomingMessage): void {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  if (writeOriginAllowed(req)) return;
  logger.warn('csrf_rejected', {
    origin: requestOrigin(req),
    host: req.headers.host ?? null,
    forwardedHost: String(req.headers['x-forwarded-host'] ?? '') || null,
  });
  throw new HttpError(403, 'Cross-origin request rejected.', 'csrf');
}

/**
 * The cookie's protection, in one place.
 *
 * The default is `SameSite=Lax`, which stops another site from using a player's
 * cookie to post on their behalf. `SameSite=None` is only for a client hosted on
 * another site: it is opt-in, needs an origin allow-list, and always carries
 * `Secure`. `HttpOnly` never changes — script cannot read the token either way.
 */
function sessionCookie(name: string, value: string, maxAgeSec?: number): string {
  const crossSite = config.cookieSameSite === 'none';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${crossSite ? 'None' : 'Lax'}`,
  ];
  if (maxAgeSec !== undefined) parts.push(`Max-Age=${maxAgeSec}`);
  if (config.isProduction || crossSite) parts.push('Secure');
  return parts.join('; ');
}

export function makeRouter(routes: RouteDef[]) {
  const compiled = routes.map((r) => ({ ...r, ...compile(r.path) }));

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (!url.pathname.startsWith('/api/')) return false;

    const startedAt = performance.now();
    const requestId = Math.random().toString(36).slice(2, 10);
    const method = (req.method ?? 'GET') as RouteDef['method'];
    const ip = clientIp(req);
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE] ?? null;

    const found = compiled.find((r) => r.method === method && match(r.path, url.pathname) !== null);
    // A client on another site gets an exact answer, never `*`: credentials are
    // allowed, so the origin must be spelled out and the response varies by it.
    const corsOrigin = isCrossSiteOrigin(requestOrigin(req)) ? requestOrigin(req) : null;
    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'X-Request-Id': requestId,
      Vary: 'Accept-Encoding, Origin',
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin, 'Access-Control-Allow-Credentials': 'true' } : {}),
    };

    let statusSent = 0;
    const send = (status: number, payload: unknown) => {
      if (res.writableEnded) return;
      statusSent = status;
      recordRequest(status);
      if (payload === null || payload === undefined) {
        res.writeHead(status, headers);
        res.end();
        return;
      }
      const body = Buffer.from(JSON.stringify(payload));
      if (body.length >= COMPRESS_MIN_BYTES && acceptsGzip(req)) {
        res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip' });
        res.end(gzipSync(body));
        return;
      }
      res.writeHead(status, headers);
      res.end(body);
    };

    const logRequest = (userId: string | null) => {
      logger.debug('request', {
        requestId,
        method,
        path: url.pathname,
        status: statusSent || 0,
        ms: Math.round(performance.now() - startedAt),
        userId,
      });
    };

    // Preflight. Only an allowed origin gets an answer, and only the methods and
    // headers the client actually sends are offered.
    if ((req.method ?? 'GET').toUpperCase() === 'OPTIONS') {
      if (!corsOrigin) {
        send(403, { error: { message: 'Cross-origin request rejected.', code: 'csrf' } });
        logRequest(null);
        return true;
      }
      headers['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Content-Type';
      headers['Access-Control-Max-Age'] = '600';
      send(204, null);
      logRequest(null);
      return true;
    }

    if (!found) {
      send(404, { error: { message: 'Unknown endpoint.', code: 'not_found' } });
      logRequest(null);
      return true;
    }

    const ctx: Ctx = {
      req,
      res,
      url,
      query: url.searchParams,
      params: match(found.path, url.pathname)!,
      body: null,
      rawBody: '',
      ip,
      token,
      session: token ? readSession(token) : null,
      requestId,
      json: send,
      cookie: (name, value, maxAgeSec) => {
        const prev = res.getHeader('Set-Cookie');
        const list = prev ? (Array.isArray(prev) ? prev : [String(prev)]) : [];
        res.setHeader('Set-Cookie', [...list, sessionCookie(name, value, maxAgeSec)]);
      },
      clearCookie: (name) => {
        res.setHeader('Set-Cookie', sessionCookie(name, '', 0));
      },
    };
    // A sliding session must slide its cookie too, or the browser drops it at
    // the old expiry while the server row is still alive. Auth endpoints that
    // set or clear their own cookie are left alone.
    const managesOwnCookie =
      url.pathname === '/api/auth/register' ||
      url.pathname === '/api/auth/login' ||
      url.pathname === '/api/auth/reset-password' ||
      url.pathname === '/api/auth/logout';
    if (ctx.session?.renewed && ctx.token && !managesOwnCookie) {
      ctx.cookie(SESSION_COOKIE, ctx.token, SESSION_TTL_SECONDS);
    }

    try {
      if (method !== 'GET' && maintenanceState().enabled && !maintenanceExempt(url.pathname)) {
        const state = maintenanceState();
        const err = new HttpError(
          503,
          state.message ?? 'The game is in maintenance mode.',
          'maintenance',
          { maintenance: { enabled: state.enabled, message: state.message, until: state.until } },
        );
        err.expose = true;
        throw err;
      }
      if (!found.skipOriginCheck) assertWriteOrigin(req);
      ctx.rawBody = await readBody(req);
      if (method === 'GET' || method === 'DELETE') ctx.body = null;
      else if (found.rawBody) ctx.body = null;
      else ctx.body = parseJsonBody(ctx.rawBody);
      if (!found.public) {
        if (!ctx.session) throw new HttpError(401, SESSION_ENDED_MESSAGE, 'unauthenticated');
        rateLimit(`user:${ctx.session.userId}`, config.limits.user.limit, config.limits.user.windowMs);
      }
      rateLimit(`ip:${ip}`, config.limits.ip.limit, config.limits.ip.windowMs);
      // A public read with a content validator can answer 304 without building
      // the payload. The handler is skipped; auth and rate limits already ran.
      if (found.etag && method === 'GET') {
        const tag = found.etag();
        headers.ETag = tag;
        if (found.cacheControl) headers['Cache-Control'] = found.cacheControl;
        const candidates = String(req.headers['if-none-match'] ?? '')
          .split(',')
          .map((value) => value.trim());
        if (candidates.includes(tag)) {
          statusSent = 304;
          recordRequest(304);
          res.writeHead(304, headers);
          res.end();
          logRequest(ctx.session?.userId ?? null);
          return true;
        }
      }
      const result = await found.handler(ctx);
      if (result !== undefined) send(200, result);
      else if (!res.writableEnded) send(204, null);
    } catch (err) {
      if (isAppError(err)) {
        if (err.status >= 500) logError('request_failed', err, { requestId, path: url.pathname, method });
        if (err instanceof RateLimitError) headers['Retry-After'] = String(err.retryAfterSec);
        send(err.status, errorPayload(err, requestId));
      } else {
        logError('request_crashed', err, { requestId, path: url.pathname, method });
        send(500, errorPayload(err, requestId));
      }
    }
    logRequest(ctx.session?.userId ?? null);
    return true;
  };
}

/* --------------------------------------------------------- static files --- */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

/** Compressed asset bodies, keyed by path and validator, so a rebuild replaces them. */
const compressedAssets = new Map<string, Buffer>();
const COMPRESSED_ASSETS_MAX = 64;

// `frame-ancestors *` is deliberate: preview and tunnel panels embed the game in
// an iframe on another host. A deployment that is never embedded can narrow it.
const CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors *";

export async function serveStatic(req: IncomingMessage, res: ServerResponse, distDir: string): Promise<boolean> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return false;

  let rawPath: string;
  try {
    rawPath = decodeURIComponent(url.pathname);
  } catch {
    return false;
  }
  const safe = normalize(rawPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(distDir, safe);
  if (rawPath === '/' || !extname(safe)) filePath = join(distDir, 'index.html');

  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    const ext = extname(filePath);
    const mime = MIME[ext] ?? 'application/octet-stream';
    const immutable = ext !== '.html' && filePath.includes('assets');
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      'Content-Type': mime,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag,
      'Content-Security-Policy': CSP,
      Vary: 'Accept-Encoding',
    };

    const candidates = String(req.headers['if-none-match'] ?? '')
      .split(',')
      .map((value) => value.trim());
    if (candidates.includes(etag)) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }

    if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      res.end();
      return true;
    }

    const data = await readFile(filePath);
    const compressible = /^(text\/|application\/(json|javascript|xml)|image\/svg\+xml)/.test(mime);
    if (compressible && data.length >= COMPRESS_MIN_BYTES && acceptsGzip(req)) {
      const key = `${filePath}:${etag}`;
      let packed = compressedAssets.get(key);
      if (!packed) {
        packed = gzipSync(data);
        if (compressedAssets.size >= COMPRESSED_ASSETS_MAX) {
          const oldest = compressedAssets.keys().next().value;
          if (oldest) compressedAssets.delete(oldest);
        }
        compressedAssets.set(key, packed);
      }
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' });
      res.end(packed);
      return true;
    }

    res.writeHead(200, headers);
    res.end(data);
    return true;
  } catch {
    return false;
  }
}
