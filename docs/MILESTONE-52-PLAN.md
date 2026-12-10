# Milestone 52 — Supabase + Cloudflare as the backend (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-52-REPORT.md](MILESTONE-52-REPORT.md).

## 1. Why

The backend was chosen for us: Supabase holds the data, Cloudflare runs the code. The previous plan
(Render) is no longer the target. What is needed is the configuration that expresses the real stack, and
an honest account of what still blocks it.

## 2. Target

- One Worker that forwards HTTP and WebSocket traffic to the game server in a container, with no game
  logic of its own.
- Exactly one container instance, because the world's hub, timers and sockets live in one process.
- Supabase Postgres reached over TLS with a connection string a person can copy.
- A check that runs without Docker, an account or a paid plan, so a future edit cannot silently break
  the configuration.
- Clear statements of the blockers: Cloudflare API access, the Workers Paid plan, and the database
  password.

## 3. Plan

1. `cloudflare/worker.mjs` with the `Container` subclass and a single Durable Object name `world`.
2. `wrangler.jsonc` with `max_instances: 1`, the Dockerfile image, the binding and the plain `vars`.
3. `wrangler` and `@cloudflare/containers` as dev dependencies; `deploy:cloudflare` and
   `cloudflare:check` scripts.
4. Read the Supabase project through the connected account to name the project, version and region.
5. A boot warning for a hosted database URL without `sslmode`, with a test.
6. Validate: bundle the Worker, resolve the container, prove `sslmode=require` turns TLS on, boot with
   the Worker's variable values.
