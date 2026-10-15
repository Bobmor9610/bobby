# Repository Agent Guide

This file defines the operating rules for humans and coding agents working in this repository.

## Project Goal

RentIT is an internal operations and service-order platform. The supported runtime is:

- React frontend on Cloudflare.
- Cloudflare Worker API in `edge-api/`.
- Supabase Postgres as the operational database.
- Supabase Storage or Cloudflare R2 for controlled file storage.
- Cloudflare KV, Queues, Rate Limiting, logs, and traces for edge operations.

Read `ARCHITECTURE.md`, `API.md`, and `DATABASE.md` before changing system boundaries, routes, or persistence.

## Source-of-Truth Files

- Worker routes: `edge-api/src/routeMatcher.js`
- Route behavior: `edge-api/src/routeHandlers.js` and `edge-api/src/services/`
- Worker configuration: `edge-api/wrangler.toml`
- Database history: `supabase/migrations/`
- Frontend API clients: `frontend/src/services/` and `frontend/src/repositories/`
- Operational scripts: root `scripts/` and `edge-api/scripts/`

Documentation must describe these files; it must not become an alternative specification that silently diverges from code.

## Safety Boundaries

### Production

- Never deploy, migrate, seed, reset, delete, or rotate production resources without explicit owner approval for that exact action.
- Production Supabase ref is `ebpdlfweiojtqwrragzc`. Treat any command targeting it as production work.
- Never copy production data into a developer machine or Staging unless the owner explicitly approves a sanitized export.
- Preserve rollback paths and take a verified backup before an approved production database mutation.

### Staging

- Staging Supabase ref is `dfxmvsydcjabmlkzmsru` (persistent preview branch `staging`).
- Staging Worker is `tarkeeb-pro-edge-api-staging`.
- Staging frontend Worker is `tarkeeb-pro-frontend-staging` on `staging.trkeebpro.app` and must bind only to the Staging API Worker.
- Staging KV, Queue, R2, Storage, domains, and secrets must remain distinct from production.
- Keep `APP_ENABLED=false` for bootstrap deployments. Enable it only after remote safety, smoke, and load checks pass.
- Run `npm run ops:staging-gate:remote` before a normal Staging deployment.

If a command resolves to a production identifier while the task is about Staging, stop immediately.

## Secrets and Sensitive Data

- Never print, commit, paste into documentation, or place secrets in command arguments.
- Never read `.env` files wholesale. Inspect variable names or presence only.
- Browser code may receive only publishable values. Supabase secret keys, legacy service-role keys, S3, Firebase, WhatsApp, JWT, and internal gateway credentials are backend-only.
- Use Supabase publishable/secret API keys for new environments; do not provision legacy `anon`/`service_role` keys into new deployments.
- Use Cloudflare secrets and provider dashboards for deployed secrets.
- Use ignored `.env.*` or `.dev.vars.*` files for local-only values.
- If a credential appears in terminal output, chat, Git history, or a tracked file, treat it as compromised and rotate it.

## Database Rules

- Create schema changes as ordered files in `supabase/migrations/`.
- All tables in exposed schemas must have RLS enabled. Add narrowly scoped policies only for verified direct-client flows.
- The Worker normally accesses Postgres through a backend secret/service role; do not expose that key to React or mobile code.
- Use `timestamptz` for instants, `date` for calendar dates, `jsonb` for queried JSON, and explicit foreign keys where lifecycle ownership is known.
- Add indexes from measured query patterns, not speculation.
- After a Staging schema change, verify migration history and run Supabase security and performance advisors.

## API and Worker Rules

- Add or change routes through `routeMatcher.js`, route handlers, and focused service modules.
- Maintain authentication, workspace-role authorization, request size limits, rate limiting, audit logging, and request IDs.
- Do not bypass `securityGateway` to fix an authorization failure.
- Do not use module-global mutable state for request data.
- Await required work; place non-critical background work in the Worker execution context.
- Queue handlers must be idempotent and must acknowledge or retry messages deliberately.

## Required Verification

For domain, routing, deployment, or public-origin changes:

```bash
npm run ops:domain-gate
```

For Worker changes:

```bash
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```

For frontend changes:

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

For Staging database changes, additionally run migration parity and Supabase advisors against the Staging ref. Production checks do not authorize production mutation.

## Change Discipline

- The worktree may contain unrelated user changes. Do not overwrite, revert, reformat, or commit them.
- Keep changes focused and explain any migration, public contract, or operational risk.
- Update the canonical root documentation when behavior, routes, infrastructure, or schema ownership changes.
- Do not claim scalability or readiness from unit tests alone; require Staging smoke, concurrency, and load evidence.

## Definition of Done

A change is done only when implementation, tests, security checks, documentation, deployment state, and remaining operational risks all agree. A successful upload is not by itself a successful release.
