# Milestone 50 — A Pages client can hold a session (report)

Status: ✅ the server accepts a client hosted on another site, with credentials on the API and the
socket, and keeps the session cookie's protection. No server is deployed yet, so nothing is verifiably
playable.

## 1. What shipped

| Part | Where |
|---|---|
| One origin rule for API and socket | `server/origins.ts` |
| CORS with credentials, exact origin, `204` preflight, `Vary: Origin` | `server/http.ts` |
| `CROSS_SITE_ORIGINS` and `SESSION_COOKIE_SAMESITE`, validated at boot, with warnings | `server/config.ts` |
| Socket handshake refuses a stranger's origin | `server/hub.ts`, `server/gateway.ts` |
| Tests | `tests/cors.test.ts` (new), config cases in `tests/infra.test.ts` |
| Configuration docs | `.env.example`, `ENVIRONMENT_CONFIGURATION.md`, `BACKEND_HOSTING_PLAN.md` §6, `GITHUB_PAGES_SETUP.md` |

## 2. The protection question

`SameSite=Lax` is a browser guarantee: another site cannot make a visitor's browser post with their
cookie. A Pages client needs that cookie to travel, which means `SameSite=None`, which removes the
guarantee. The server replaces it rather than leaving a gap:

| Guard | Before | After |
|---|---|---|
| `HttpOnly` | yes | yes, unchanged |
| Browser `SameSite` on writes | `Lax` for every deployment | `Lax` by default; `None` only when the owner asks for it |
| Server origin rule on writes | host match, absent `Origin` trusted | host match **or** an allow-listed origin; with `SameSite=None` an absent `Origin` is refused |
| Socket handshake | no origin check | host match or allow-listed origin, else `403` |
| Misconfiguration | — | `SameSite=None` without `CROSS_SITE_ORIGINS` fails at boot; a list with a `Lax` cookie warns |

CORS never answers `*`: the response names the exact origin and says credentials are allowed, and it
varies by origin so a cache cannot mix two clients.

## 3. Tests

`tests/cors.test.ts` boots two real servers.

Server one, configured for a Pages client (`CROSS_SITE_ORIGINS=https://client.example`,
`SESSION_COOKIE_SAMESITE=none`):

- preflight answers `204` with the exact origin, credentials, methods and `Vary: Origin`;
- a stranger's preflight is `403` with no CORS headers;
- registration from the allowed origin sets `HttpOnly; SameSite=None; Secure`;
- a write from the allowed origin carries the session and gets the CORS answer;
- a write from a stranger is `403`;
- a write with no `Origin` is `403`, because the allow-list is now the guard;
- the socket accepts the allowed origin (`101`) and refuses a stranger (`403`).

Server two, with defaults:

- the cookie is `HttpOnly; SameSite=Lax` with no `Secure` off production;
- a preflight is `403`, because no origin is listed;
- a cross-site write is `403`, as before;
- a client that sends no `Origin` still works, as before.

Config cases: bare origins only (`https://client.example/app`, `client.example` and an `http` origin in
production are rejected), `SameSite=None` without a list is rejected, the default is `lax`, and both
warnings fire when they should.

Result: `npm test` → 271 pass, 0 fail. Typecheck, lint and Prettier clean.

## 4. Not verified

- A real browser exchanging cookies with a hosted server. The code is tested with real HTTP and a real
  WebSocket handshake, but no server is deployed.
- Safari and Chrome cookie policy against a real Pages origin.
- Session expiry, logout and a second tab across sites: covered by the same cookie path, not exercised
  here.

## 5. To finish the deployment

1. Host the server with HTTPS and a database (`BACKEND_HOSTING_PLAN.md` §4).
2. Set `CROSS_SITE_ORIGINS=https://jiinzaa-creates.github.io` and `SESSION_COOKIE_SAMESITE=none`.
3. Set the repository variable `VITE_API_BASE` to that origin; the next push rebuilds the page.
4. Register on the live URL and play one round; that is the check this milestone cannot make.
