# Milestone 51 — One-click backend config (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-51-REPORT.md](MILESTONE-51-REPORT.md).

## 1. Why

The client is live on Pages, the server accepts it, and there is still nothing to connect to. Every
deployment so far named manual steps in prose. A host that reads a file from the repository turns those
steps into one button, and makes the remaining work a decision about money, not about configuration.

## 2. Target

- One file at the repository root that Render can apply without a person editing settings.
- One small web service and one small Postgres, HTTPS included.
- The environment variables that a Pages client needs, already set: exact origin, cross-site session
  cookie, and the service's own host name accepted behind the proxy.
- Migration and health check run by the platform and by the server itself, with no manual SQL.
- The file states clearly that it has not been deployed, and what the free plan would cost in
  behaviour.

## 3. Plan

1. `render.yaml`: web service from `Dockerfile`, health check `/api/health`, plan `starter`; Postgres 16
   on `0.1c-256mb`; `DATABASE_URL`, `ALLOWED_ORIGINS`, `GIT_COMMIT`, `CROSS_SITE_ORIGINS`,
   `SESSION_COOKIE_SAMESITE`, `METRICS_TOKEN`.
2. Read Render's Blueprint reference and correct any field name or plan name that would fail at apply
   time.
3. Boot the server with the blueprint's values locally and check health, the preflight answer, a
   refused stranger and the version stamp.
4. Document the after-click steps, the free-plan trade-offs and the Fly alternative.
