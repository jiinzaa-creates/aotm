# Render: the free interim host

**Status: not live.** This guide is prepared, not applied. Nothing here has run on Render.

The chosen backend is Cloudflare Containers with Supabase Postgres (`BACKEND_HOSTING_PLAN.md`). This
file describes an **interim** host: a Render free web service that runs the same server against the same
database, so a game can be played for $0 while Cloudflare stays unpaid. It is the shortest path from
this repository to a page a stranger can open and play, and it costs nothing.

## Why this file is back

`render.yaml` was deleted when we chose Cloudflare Containers and Supabase. This file brought it back,
and you should know the plain reason.

Cloudflare Containers do not run on the free plan. They need the Workers Paid plan, which is $5 a
month. You said no money. The game server also needs a place that keeps a Node process, a WebSocket and
a database connection alive. A Render free web service does that for $0. That is the only reason
`render.yaml` exists again.

This is **not** a change of backend. Supabase stays the database, and Cloudflare stays the chosen
server host. `wrangler.jsonc`, `cloudflare/worker.mjs` and `.github/workflows/cloudflare.yml` are
unchanged: the commit that added this file touched none of them. Nothing was removed from them.

If you confirm the paid plan, or pick another host, say so. I will delete `render.yaml`, this guide and
`tests/render-config.test.ts`, and write the steps for that host instead.

## 1. What will run

```
player ──HTTPS──▶ aotm.onrender.com
                    │  /            the built client (dist/)
                    │  /api/*       the game server
                    │  /ws          the socket
                    └──TLS──▶ Supabase Postgres
```

One process, one origin. The page and the server share a host, so the session cookie stays
`SameSite=Lax`, no CORS is needed, and `CROSS_SITE_ORIGINS` stays empty. `render.yaml` describes the
service; Render reads it when you make a Blueprint.

## 2. The two things only you can do

My tools cannot open a browser, sign in to Render, or read a Supabase password. These two steps are
yours. Everything else is already in the repository.

### Step 1 — a database URL

1. Supabase → project `lmfadecrcxxgavdmjssx` → **Project Settings → Database**.
2. If a password was ever pasted into a chat, click **Reset database password** first and keep the new
   one.
3. Copy the **Session pooler** string: port `5432`, and a host like `aws-0-us-east-2.pooler.supabase.com`. Copy the host the dashboard shows; the number in it can differ.
4. Add `?sslmode=require` to the end if it is missing. Supabase refuses a plain connection.

The direct host `db.<ref>.supabase.co` is IPv6-only and will time out. Use the pooler.

### Step 2 — deploy the Blueprint

1. Sign in at <https://dashboard.render.com> with GitHub. No card is needed for the free plan.
2. **New → Blueprint**.
3. Connect the repository `jiinzaa-creates/aotm`, branch `main`, Blueprint path `render.yaml`.
4. Render shows one web service, `aotm`, plan **free**, region **Ohio** (next to Supabase).
5. It asks for `DATABASE_URL`: paste the string from Step 1.
6. Click **Deploy Blueprint**.

The build runs `npm ci`, builds the client, writes `dist/release.json`, then boots the server. The
first deploy takes 3–6 minutes.

## 3. What you should see

| Where                              | Expected                                                                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render → the service → Logs        | one line with `"event":"database.migrations_applied"` and `"engine":"postgres"`, then `"event":"server_ready"` with `"db":"ok"` and `"dbKind":"postgres"` |
| Render → the service → Events      | **Live**                                                                                                                                                  |
| `https://aotm.onrender.com/`       | the game page, not "The doors are closed"                                                                                                                 |
| `https://aotm.onrender.com/status` | the status page with an online count                                                                                                                      |

A fresh database applies all 12 Postgres migrations at boot (versions `0010` to `0021`) and lists them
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

I ran these three against a production build (`NODE_ENV=production`, Node 24.22.1) on a throwaway
Postgres cluster started by the `embedded-postgres` dev dependency, from a git checkout. The outputs
above are what they printed, and the log line and the two `server_ready` fields are copied from that
run. Not tested: Supabase itself, TLS to a hosted database, and anything on Render. The first deploy is
where those get their first real test.

## 4. When something fails

| Symptom                                                 | Cause                                             | Fix                                                                            |
| ------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------ |
| `ConfigError: DATABASE_URL is not a valid Postgres URL` | the value has quotes, or a `psql '...'` wrapper   | paste the bare `postgresql://user:pass@host:5432/postgres?sslmode=require`     |
| `database.migrations_applied` never appears, logs stop  | TLS or IPv6 problem                               | use the **session pooler** host and `?sslmode=require`                         |
| Health check fails, `server_ready` never logs           | boot error                                        | read the last lines of the log; `server/config.ts` lists every problem at once |
| Page loads, every call answers 404                      | the page came from another host (Pages, Firebase) | open the `onrender.com` URL instead                                            |
| `The doors are closed`                                  | the client was built with a wrong `VITE_API_BASE` | on Render, do not set it: same origin needs no value                           |
| The build fails at `npm ci`                             | `NODE_VERSION` is not applied                     | keep `NODE_VERSION: 24` in `render.yaml`; the server runs TypeScript directly  |

## 5. What the free plan means for players

- The service **sleeps after 15 minutes without traffic** and takes about a minute to wake. A player
  who arrives after a quiet spell waits on a Render loading page, then lands in the game.
- A running fight keeps a WebSocket open, and socket messages count as traffic, so an active session
  does not sleep.
- The workspace gets **750 instance hours a month**. A month is at most 744 hours, so one always-on
  service just fits. Do not add a second free service to the same workspace.
- 512 MB of memory and 0.1 CPU. This server needs much less.
- The filesystem is wiped on every deploy and every wake. That is fine here: all state is in
  Postgres. Never let `DATABASE_URL` go missing, or the server falls back to SQLite and loses data.

## 6. After the first deploy

- Each push to `main` runs `ci.yml`. Render redeploys when `render.yaml` or the code changes; the
  service is on the Blueprint, so a push also rebuilds it.
- To redeploy by hand: Render → the service → **Manual Deploy → Deploy latest commit**.
- The older hosts are still in the repository and still idle: GitHub Pages (frozen) and Firebase
  Hosting (`deploy.yml`, needs three values nobody has set). Neither is needed for this host. Neither
  `deploy.yml` nor `cloudflare.yml` runs on a push: both wait for a manual run until their settings exist.
- `cloudflare.yml` needs the Workers Paid plan. When that plan is paid for, Cloudflare takes over from
  this interim host; delete `render.yaml`, this guide and `tests/render-config.test.ts` then.
