# Milestone 36 — Release rehearsal (plan)

The roadmap ends with one item the code cannot do alone: the first real deploy. It needs a host, a
domain, TLS and provider credentials. Everything up to that line can be rehearsed on one machine,
so this milestone runs the production path end to end and fixes what breaks. It does not pretend
to deploy.

## Model

**One command, the whole path.** `npm run rehearse` builds the client, writes `dist/release.json`,
starts the server with `NODE_ENV=production` on a throwaway database and a free port, and runs the
same checks an operator would run by hand:

1. the build and the manifest;
2. the server answering `/healthz` in production mode;
3. the deploy gate `release -- --verify <url>` against the running build;
4. `/api/version` reporting the manifest commit;
5. `/status` and `/api/status`, including the migration set;
6. `/metrics` refusing an anonymous scrape and serving a token one;
7. `scripts/smoke.mjs`, the end-to-end player path;
8. one config gate: a short `METRICS_TOKEN` refuses to boot;
9. a backup, its restore and the migration status;
10. a clean exit code, or a list of what failed.

**Throwaway by construction.** The database, the backup directory and the build output live in a
temporary directory that is removed at the end. The rehearsal never touches `data/`, `backups/` or a
real deployment.

**A rehearsal is not a deploy.** It proves the artifact, the config gates and the operator commands
on one machine. A public deploy still needs a host, a domain, TLS, the provider secrets and a
reverse proxy. The report states this as the remaining step, not as completed work.

## Rules

- The rehearsal exits non-zero on the first failed check, after printing every check it ran.
- It uses a non-default port (`REHEARSE_PORT`, default 8899) so it can run next to a dev server.
- It never calls a provider, never writes outside the temporary directory and never changes the
  working tree.
- The smoke suite is the player path, not a new test: the rehearsal runs it against the production
  process, not a development one.

## Sub-milestones

| Step | Work | Done when |
|---|---|---|
| M36.1 | `scripts/rehearse.mjs` and the `rehearse` npm script | `npm run rehearse` runs the whole path and prints one line per check |
| M36.2 | Fix what the rehearsal finds | the smoke suite and every check pass against a production build |
| M36.3 | Documentation: this plan, the report, the roadmap row, traceability and a QA step | the milestone is traceable |
| M36.4 | Gate: typecheck, lint, Prettier, the full suite and the build | all green |

## Acceptance criteria

- `npm run rehearse` passes every check on a clean workspace, with no server already running.
- The deploy gate accepts the build the rehearsal just made and rejects a different commit.
- Backup and restore round-trip the throwaway database.
- The migration set is current (`0021`) with nothing pending after the restore.
- The report names the public-deploy steps that remain and why they were not run here.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test` and `npm run build` pass.

## Out of scope

- A public deployment, a domain, TLS, DNS or a provider account.
- A container build or a CI run: no Docker daemon and no runner are available here.
- Load, soak or multi-host testing beyond the existing gateway load test.
- The M28 external pentest, which still needs an independent reviewer.
