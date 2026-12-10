/**
 * Where the client looks for the game server.
 *
 * One build serves two shapes:
 *   - the container (or `npm run dev`), where the server also serves the page,
 *     so relative `/api` and a socket on `location.host` both work;
 *   - GitHub Pages, where the page is static and the server lives elsewhere, so
 *     the deploy passes `VITE_API_BASE=https://…` and every call goes there.
 *
 * Keep every origin decision in this file. Nothing else should read the
 * environment or build a URL by hand.
 */

/** Vite replaces these at build time (see `define` in web/vite.config.ts). */
declare const __API_BASE__: string;
declare const __WS_URL__: string;

const base = (__API_BASE__ || '').trim().replace(/\/+$/, '');
const explicitSocket = (__WS_URL__ || '').trim();

/** True when the page and the game server are different origins. */
export const remoteServer = base.length > 0;

/** The server's origin, as shown to a player in a connection message. */
export const serverOrigin = remoteServer ? base : location.origin;

/** An absolute API URL for `path` (`/api/me`), or the same relative path. */
export function apiUrl(path: string): string {
  return `${base}${path}`;
}

/**
 * The socket address. An explicit `VITE_WS_URL` wins (a proxy or a separate
 * gateway), then the API origin, then this page's host.
 */
export function socketUrl(): string {
  if (explicitSocket) return explicitSocket;
  if (remoteServer) return `${base.replace(/^http/, 'ws')}/ws`;
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws`;
}
