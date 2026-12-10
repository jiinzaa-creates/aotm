# Milestone 50 — A Pages client can hold a session (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-50-REPORT.md](MILESTONE-50-REPORT.md).

## 1. Why

The client is live on GitHub Pages, which is a different site from the game server. The server sends
no CORS headers, accepts writes from any host when `Origin` is absent, and checks no origin on the
socket handshake. A Pages client could not log in, and the socket was open to WebSocket hijacking from
any page.

## 2. Target

- A listed origin (`https://<owner>.github.io`) can call `/api` with cookies and open `/ws`.
- Nothing else can: no wildcard, no prefix match, no “any origin with a token”.
- The session cookie keeps `HttpOnly`, and its cross-site mode is a deliberate setting, not a default.
- When the browser's `SameSite` guard is given up, the server enforces the origin allow-list in its
  place, including refusing writes that carry no `Origin` at all.
- A misconfiguration fails at boot, not at a player's login.

## 3. Plan

1. `server/origins.ts`: one rule, used by the API guard, the CORS answer and the socket handshake.
2. `server/config.ts`: `CROSS_SITE_ORIGINS` (bare https origins, exact) and
   `SESSION_COOKIE_SAMESITE` (`lax` default, `none` opt-in). Errors and warnings at boot.
3. `server/http.ts`: exact-origin CORS with credentials, a `204` preflight, `Vary: Origin`, cookie
   flags from one function.
4. `server/hub.ts` and `server/gateway.ts`: refuse an upgrade from an origin that is not allowed.
5. `tests/cors.test.ts`: two real servers (Pages shape, default shape) plus config cases in
   `tests/infra.test.ts`.
