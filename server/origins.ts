/**
 * Which browser origins may reach the API and the socket from another site.
 *
 * A client hosted on GitHub Pages is a different site from the game server, so
 * three things have to agree: the CORS answer, the CSRF rule on writes, and the
 * socket handshake. All three read this file, so there is one list to get right.
 *
 * Same-origin traffic is untouched: the page's own host, and the host names a
 * reverse proxy is allowed to forward, keep working exactly as before.
 */
import type { IncomingMessage } from 'node:http';
import { config } from './config.ts';

/** The browser's claim about the page that sent the request, if it made one. */
export function requestOrigin(req: IncomingMessage): string | null {
  const raw = req.headers.origin;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : null;
}

/** Exact match against `CROSS_SITE_ORIGINS`. No wildcards, no prefix match. */
export function isCrossSiteOrigin(origin: string | null): boolean {
  return origin !== null && config.crossSiteOrigins.includes(origin);
}

/**
 * Host names a same-origin request may claim: the Host it arrived on, the
 * forwarded host a proxy rewrote it to, and the configured proxy host names.
 *
 * Browsers cannot forge X-Forwarded-* on a cross-site request, and the session
 * cookie's SameSite flag backs this up in the default deployment.
 */
function sameOriginHosts(req: IncomingMessage): string[] {
  const forwarded = String(req.headers['x-forwarded-host'] ?? '')
    .split(',')[0]
    .trim();
  return [req.headers.host, forwarded, ...config.allowedOrigins].filter((value): value is string => Boolean(value));
}

/** True when `origin` names one of the hosts this request legitimately came from. */
export function matchesRequestHost(req: IncomingMessage, origin: string): boolean {
  const originHost = (() => {
    try {
      return new URL(origin).host;
    } catch {
      return null;
    }
  })();
  if (!originHost) return false;
  return sameOriginHosts(req).some(
    (candidate) => candidate === originHost || candidate.split(':')[0] === originHost.split(':')[0],
  );
}

/**
 * The CSRF rule for writes.
 *
 * A browser sends `Origin` on every cross-site POST, so a write must come either
 * from a host of this deployment or from an origin the owner listed. When the
 * session cookie is `SameSite=None` the browser no longer holds that guarantee,
 * so a write without an `Origin` header is refused instead of trusted.
 */
export function writeOriginAllowed(req: IncomingMessage): boolean {
  const origin = requestOrigin(req);
  if (origin === null) return config.cookieSameSite !== 'none';
  return isCrossSiteOrigin(origin) || matchesRequestHost(req, origin);
}

/**
 * The socket handshake rule. A browser always sends `Origin` here; a script or a
 * test may not, and that is allowed because only a browser can be tricked into
 * opening a socket with a victim's cookie.
 */
export function socketOriginAllowed(req: IncomingMessage): boolean {
  const origin = requestOrigin(req);
  if (origin === null) return true;
  return isCrossSiteOrigin(origin) || matchesRequestHost(req, origin);
}
