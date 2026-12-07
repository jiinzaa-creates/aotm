# Contributing to Age of the Multiverse

## Before you start

- Read [docs/02-TECHNICAL-DESIGN.md](docs/02-TECHNICAL-DESIGN.md) and the milestone you are working on
  in [docs/04-ROADMAP-AND-MVP.md](docs/04-ROADMAP-AND-MVP.md).
- Inspect the actual code before assuming a feature exists. Documentation describes intent; the
  repository describes reality.
- Work one milestone at a time. A blocking prerequisite fix is fine; an unrelated refactor is not.

## Setup

```bash
npm ci                 # Node 24+; the lockfile is authoritative
npm run dev            # API :8787 + client :3000
npm run verify         # typecheck + lint + tests, the same gate CI should run
```

Do not upgrade dependencies casually. If a dependency must move, change the lockfile in the same
commit and say why.

## Conventions

**Server authority.** The browser is untrusted. Anything valuable — HP, damage, gold, loot, XP,
position, cooldowns — is computed and persisted on the server. A handler may read an intent (which
ability, which item) but never an outcome (how much damage, how much gold).

**Shape at the edge, rules in the domain.** Request bodies are validated for _shape_ with
`server/validate.ts`; game rules (level gates, costs, ownership) stay in `server/game/*` and throw
`HttpError`. This keeps a single place where each rule can fail.

**Errors.** Throw `HttpError` (or a subclass from `server/errors.ts`) with a stable `code`. Never
return a stack trace, SQL text or internal path to the client; 5xx messages are replaced by a
generic message automatically and the detail goes to the log.

**Persistence.** All SQLite access goes through `server/db.ts` (`one`, `all`, `run`, `tx`). Mutations
that touch more than one row or table use `tx()`. Schema changes are new migration files — never
edit an applied migration.

**Content.** Worlds, enemies, abilities, items, quests and factions are data packs in
`server/content/`. Adding content must not require touching combat, routing or the schema. New
content must pass `assertContentValid()` at boot; model it on the existing entries.

**Logging.** Use `logger` from `server/logger.ts`. Log events, not prose. Never log passwords,
session tokens, cookies or full request bodies.

## Tests

Every behavioural change lands with a test:

- Pure math → `tests/formulas.test.ts`
- Content integrity → `tests/content.test.ts`
- Infrastructure (config, validation, errors, migrations) → `tests/infra.test.ts`
- New endpoints and authority rules → extend `tests/api.test.ts` (it runs a real server)

Negative paths matter more than happy paths: forged damage, duplicate purchases, replayed claims,
foreign ownership. A test that only proves the happy path has not proved the boundary.

Run a single suite while iterating:

```bash
node --test tests/infra.test.ts
```

## Migrations

```bash
# add migrations/0002_what_it_does.sql with -- +migrate up and (if possible) -- +migrate down
npm run db:migrate
npm run db:status
```

- Forward-only in production; `down` exists so local and test databases can be rebuilt.
- One logical change per migration.
- Add indexes for the queries the change introduces; do not drop data to make a migration simpler.

## Seeds and fixtures

Development seed data lives in `scripts/seed.mjs` and is created through the public API, so it obeys
the same validation as a player. It refuses to run when `NODE_ENV=production` without `--force`.
Production data is never seeded from this script.

## Commits

- One concern per commit; the message says _why_, not just _what_.
- Keep the working tree buildable: `npm run verify` before committing.
- Never commit `.env`, database files, logs, backups or generated build output (already ignored).
- Record the exact commands and results you ran in the milestone report — "it works" is not
  evidence.

## Secrets and configuration

- Configuration comes from the environment, read once in `server/config.ts` and validated.
- Never hardcode hostnames, ports, credentials or machine-specific paths. Local preview hosts are
  passed at launch (`VITE_ALLOWED_HOSTS`, `ALLOWED_ORIGINS`), not committed.
- If a value would be dangerous in a log, assume it is dangerous in a commit too.

## Reporting a milestone

Use the required structure: status, implementation, verification, results, repository, next
milestone. Distinguish what was verified from what was not, and list known limitations rather than
leaving them implied.
