# Render release guide

**Status: live at <https://aotm.onrender.com> on commit `2a9bf38` (verified via `/api/version` on 2026-12-17).** The service has been live since 2026-12-10; the older commit recorded in the verification table below is historical. The owner set
`DATABASE_URL` to the `aws-1` session pooler and the service came up. On the same day, from this
repository, I checked the running service: `/api/health/ready` answered `ready: true` with 12 migrations
applied and 0 pending, `npm run probe` exited 0, `npm run smoke` printed `ALL CHECKS PASSED`, and
`npm run release -- --verify` printed `Deploy check passed`. The raw results are in §3.

One **Render web service** runs this repository's server and serves the built client. Supabase is the
Postgres database. That is the whole production architecture, and it costs $0.

## Why one Render service

The project moved through three hosts before this one: GitHub Pages, then Firebase Hosting for the
client, then Cloudflare Containers for the server. Pages and Firebase could only serve files, so the game
needed a second host, a second set of credentials, cross-site cookies and CORS. Cloudflare could run the
server, but Containers need the Workers Paid plan, which costs money.

M55 removed Cloudflare and the two static hosts. One process now serves the page, the API and the socket
on one origin. That removes CORS, removes `SameSite=None`, and removes every token except the database
password.

## 1. What will run

```
player ──HTTPS──▶ aotm.onrender.com
                    │  /            the built client (dist/)
                    │  /api/*       the game server
                    │  /ws          the socket
                    └──TLS──▶ Supabase Postgres
```

`render.yaml` describes the service. Render reads it when you make a Blueprint.

## 2. The two things only the owner can do (done)

These steps need a person with the Render and Supabase dashboards: a tool cannot open a browser, sign in
to Render, or read a Supabase password. The owner did both on 2026-12-10. The steps stay here so a second
environment can repeat them.

### Step 1 — a database URL

1. Supabase → project `lmfadecrcxxgavdmjssx` → **Project Settings → Database**.
2. If a password was ever pasted into a chat, click **Reset database password** first and keep the new
   one. Use letters and digits only. A `#` in a password makes the URL invalid, and `%`, `@`, `/` and `:`
   must be percent-encoded.
3. Copy the **Session pooler** string: port `5432`. For this project the host is
   `aws-1-us-east-2.pooler.supabase.com` (checked on 2026-12-10: the `aws-0` name of the same region
   answers "tenant/user not found"). Copy the host the dashboard shows; the number in it can differ.
4. Add `?sslmode=require` to the end if it is missing. Supabase refuses a plain connection.

The direct host `db.<ref>.supabase.co` is IPv6-only. Render's free plan is IPv4 only, so a deploy that
uses it dies at boot with `getaddrinfo ENOTFOUND`. Use the pooler.

Check the string before you paste it into Render. The script masks the password, resolves the host over
IPv4, and asks the pooler whether it knows your project:

```bash
node scripts/check-database-url.mjs 'postgresql://postgres.lmfadecrcxxgavdmjssx:<password>@aws-1-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require'
```

`VERDICT  this value should work on Render` means paste it. Any `FAIL` line names the fault.

### Step 2 — deploy the Blueprint

1. Sign in at <https://dashboard.render.com> with GitHub. No card is needed for the free plan.
2. **New → Blueprint**.
3. Connect the repository `jiinzaa-creates/aotm`, branch `main`, Blueprint path `render.yaml`.
4. Render shows one web service, `aotm`, plan **free**, region **Ohio** (next to Supabase).
5. It asks for `DATABASE_URL`: paste the string from Step 1.
6. Click **Deploy Blueprint**.

The build runs `npm ci --include=dev` (vite and typescript are dev dependencies, and `NODE_ENV=production`
would otherwise drop them), builds the client, writes `dist/release.json`, then boots the server. The
first deploy takes 3–6 minutes. The build never reads `DATABASE_URL`, so a wrong secret fails at boot
with a named problem instead of failing the build.

## 3. What the live service shows

| Where                         | What the live service answered on 2026-12-10                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Render → the service → Logs   | `database.migrations_applied` `0010`–`0021`, `engine: postgres`, then `server_ready` with `db: ok`, `dbKind: postgres` |
| Render → the service → Events | **Live**                                                                                                               |
| `GET /api/health/ready`       | `{"ready":true,"checks":{"database":{"ok":true}},"migrations":{"applied":44,"pending":0,"current":"0053"}}`            |
| `GET /api/version`            | `0.2.0`, content `1.1.0`, commit `2a9bf382b48ad8a94aab431085d85915ef84f484`, `source: manifest`, Node `v24.24.0`       |

A fresh database applies all 44 Postgres migrations at boot (versions `0010` to `0053`) and lists them
in that first line. Three `config_warning` lines follow, and they are normal here: `ALLOWED_ORIGINS` is
empty, `DATABASE_REPLICA_URL` is unset, and `HUB_MODE` is embedded. They are advice, not errors.

The value to watch is `dbKind`. `postgres` means the server used `DATABASE_URL`. `sqlite` means it did
not, and the world would then live on a disk that Render wipes on every wake.

Then check it from this repository:

```bash
npm run probe -- https://aotm.onrender.com        # exit 0, "ok": true
npm run smoke -- https://aotm.onrender.com        # "ALL CHECKS PASSED"
npm run release -- --verify https://aotm.onrender.com   # "Deploy check passed"
```

I ran those three against <https://aotm.onrender.com> on 2026-12-10, after a local release build whose
manifest carried commit `d48519a`:

- `npm run probe` exited 0 with `ok: true`, `version 0.2.0`, `contentVersion 1.0.0`, commit `d48519a…`.
- `npm run smoke` printed `ALL CHECKS PASSED` (account, character, travel, combat, quests, merchant, market,
  leaderboards, codex, logout, and the refusal to allocate points that do not exist).
- `npm run release -- --verify` printed `Deploy check passed: the target serves this build.`

Before that, on the same day, the deploy of `ff5ec63` and `33bb357` failed: first at boot with
`getaddrinfo ENOTFOUND` (a host with no IPv4 record), then inside the build with a `DATABASE_URL` that
had a `#` in the password. Both are fixed. The first live commit, `b92f237`, changed how the client reaches the pooler:

## 3a. TLS to the pooler

Supabase's pooler presents a certificate chain that is not in the Node system CA store, so `sslmode=require`
stopped the boot with `SELF_SIGNED_CERT_IN_CHAIN` before authentication. `server/pg-worker.mjs` now reads
the URL, removes `sslmode`, and passes `ssl: { rejectUnauthorized: false }`: the connection stays
encrypted, but the chain is not verified against system CAs. That is the trade-off of the free pooler.
If Supabase later hands you its CA certificate, the safer form is `ssl: { ca: <pem>, rejectUnauthorized: true }`;
nothing does that yet, and no environment value changes it.

## 4. When something fails

| Symptom                                                 | Cause                                                                           | Fix                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `ConfigError: DATABASE_URL is not a valid Postgres URL` | quotes, a `#` or a space in the password, or a `psql '...'` wrapper             | paste the bare URL; percent-encode `#` and space, and drop the quotes                   |
| `Error [PostgresError]: getaddrinfo ENOTFOUND`          | the host in `DATABASE_URL` has no IPv4 record                                   | use the session-pooler host, never `db.<ref>.supabase.co`; run the checker              |
| `Error: self-signed certificate in certificate chain`   | `sslmode=require` against the pooler, whose chain is not in the system CA store | keep `server/pg-worker.mjs`, which drops `sslmode` and sets `rejectUnauthorized: false` |
| `database.migrations_applied` never appears, logs stop  | TLS or IPv6 problem                                                             | use the **session pooler** host and `?sslmode=require`                                  |
| Health check fails, `server_ready` never logs           | boot error                                                                      | read the last lines of the log; `server/config.ts` lists every problem at once          |
| `dbKind` says `sqlite`                                  | `DATABASE_URL` is missing or was not saved                                      | add it in Render → Environment, then redeploy                                           |
| `The doors are closed`                                  | the page came from another host, with no server                                 | open the `onrender.com` URL instead                                                     |
| The build fails at `npm ci`                             | `NODE_VERSION` is not applied                                                   | keep `NODE_VERSION: 24` in `render.yaml`; the server runs TypeScript directly           |

## 4a. Rollback and restore (verified behaviour)

- Roll back **code first**: redeploy the previous image or directory. The
  database is not rolled back automatically.
- `npm run db:rollback` undoes exactly one numbered migration, using its down
  section. Its down section may delete data (for example rows of an event
  channel), so roll back the schema only with a plan.
- When a migration must be reversed with its data, restore from a verified
  backup: `npm run restore -- <snapshot>` (SQLite) or the provider snapshot /
  PITR (Postgres). `scripts/backup.mjs` and `scripts/restore.mjs` refuse to
  touch a Postgres store.
- `GET /api/health/ready` reports `ready: false` while a migration is pending
  or the migration ledger disagrees with the files on disk, so a half-applied
  schema can never serve traffic.

## 5. What the free plan means for players

- The service **sleeps after 15 minutes without traffic** and takes about a minute to wake. A player
  who arrives after a quiet spell waits on a Render loading page, then lands in the game.
- A running fight keeps a WebSocket open, and socket messages count as traffic, so an active session
  does not sleep.
- The workspace gets **750 instance hours a month**. A month is at most 744 hours, so one always-on
  service just fits. Do not add a second free service to the same workspace.
- 512 MB of memory and 0.1 CPU. This server needs much less.
- The filesystem is wiped on every deploy and every wake. That is fine here: all state is in Postgres.
  Never let `DATABASE_URL` go missing, or the server falls back to SQLite and loses data.

## 6. After the first deploy

- Each push to `main` runs `ci.yml`, the full gate. Render redeploys from the Blueprint when the code
  changes.
- To redeploy by hand: Render → the service → **Manual Deploy → Deploy latest commit**.
- To confirm what is live: `npm run probe -- <url>` prints the version, the content version and the
  commit; `npm run release -- --verify <url>` compares that commit with a local build.
- A second Render service on the same repository, with its own database URL, is a staging environment.
  Nothing else needs to change.

## 7. Maintenance mode

- Set `MAINTENANCE_MODE=true` (with optional `MAINTENANCE_MESSAGE` and `MAINTENANCE_UNTIL`) in the
  environment and restart/redeploy the service. The default is off and the game behaves as before.
- Players see a maintenance screen; every mutation is refused with HTTP 503 and error code
  `maintenance`, including its message and expected return time. Reads such as `/api/health`,
  `/api/version` and `/api/status` stay available, and health readiness stays true so the platform
  does not restart the service.
- An admin can toggle the running process with `POST /api/admin/maintenance` (`{ enabled, message?, until? }`).
- Daily streak and reserve rules already absorb missed days, so a player who could not log in during
  maintenance is not punished for the operator's downtime.
