# Contributing

## Before You Start

Read `AGENTS.md`, `ARCHITECTURE.md`, `API.md`, and `DATABASE.md`. Confirm the requested environment and inspect `git status`; this repository may contain unrelated work in progress.

Never commit `.env` files, access tokens, database passwords, service-role keys, provider credentials, generated build output, or Wrangler local state.

## Local Setup

```bash
npm --prefix edge-api install
npm --prefix frontend install
cp .env.example .env.local
```

Populate only local/development values in ignored files. Do not copy production secrets into a new environment.

Run the API and frontend separately:

```bash
npm run dev:backend
npm run dev:frontend
```

The local API defaults to `http://127.0.0.1:8787`.

## Change Workflow

1. Define the user-visible behavior and failure cases.
2. Locate the source-of-truth module rather than patching generated output.
3. Make the smallest cohesive change.
4. Add focused tests, including authorization and failure behavior.
5. Run the relevant verification commands.
6. Update canonical documentation if the contract, schema, infrastructure, or operational procedure changed.
7. Review the diff for secrets, accidental generated files, and unrelated edits.

## Code Organization

- Keep HTTP matching declarative in `routeMatcher.js`.
- Keep handlers thin and move business logic into focused services.
- Access Supabase through the adapter/RPC boundary.
- Put shared domain constants in `edge-api/src/constants/` and frontend equivalents where required.
- Avoid adding new responsibilities to `applicationService.js` when a focused module exists.
- Preserve request IDs and structured operational events.

## Tests and Quality Gates

API/Worker:

```bash
npm --prefix edge-api test
npm --prefix edge-api run lint
npm run ops:staging-gate
npm run ops:staging-dry-run
```

Frontend:

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Database work also requires Staging migration parity and Supabase security/performance advisors.

Do not weaken or bypass a gate to make a deployment pass. Fix the configuration or record a deliberate, reviewable bootstrap procedure that remains fail-closed.

## API Changes

- Add matcher, handler, service behavior, and tests together.
- Enforce authentication and workspace authorization server-side.
- Validate body size, type, identifiers, and state transitions.
- Maintain backward compatibility or document a coordinated client migration.
- Update `API.md`.

## Database Changes

- Use a new ordered migration; do not rewrite applied history.
- Enable RLS for exposed tables and use least-privilege policies.
- Test both service-role success and public/unauthorized denial where relevant.
- Include indexes/constraints required for correctness or demonstrated performance.
- Update `DATABASE.md`.

## Deployment

GitHub Actions is the only authorized automated deployment path. Cloudflare Workers Builds Git integrations must remain disconnected for the Production and Staging API/frontend Workers; reconnecting one would create a parallel path that bypasses the repository safety gates. Use the protected `Staging Release Gate` and the explicitly approved `Deploy to Cloudflare Production` workflow instead.

Staging is the only normal deployment target during development. A first bootstrap deployment must use the isolated Staging bindings and `APP_ENABLED=false`. Install Staging-only secrets, run the remote gate, then smoke/load test before enabling the application.

Release blocking is based on reachable Runtime risk, not the raw count from a
workspace-wide development-tool audit. Any accepted non-reachable advisory must
be recorded in [`docs/SECURITY_EXCEPTIONS.md`](docs/SECURITY_EXCEPTIONS.md) with
evidence, compensating controls, review triggers, and a remediation path.

Browser journeys follow [`docs/E2E_TESTING.md`](docs/E2E_TESTING.md). The suite
must target the isolated Staging hostname and must never reuse Production user
credentials.

Run the manually dispatched `Staging Release Gate` for a complete Staging
release rehearsal. It owns migrations, seeding, locked deployment, temporary
enablement, browser tests, and mandatory relocking. The Playwright-only workflow
must not be treated as a deployment or kill-switch control.

After that gate succeeds, run the manually dispatched `Staging Load Gate`. It
keeps `APP_ENABLED=false`, measures direct and service-bound Worker health
latency, exercises isolated assignment batches and duplicate concurrency, runs
database advisors before and after, cleans its fixtures, and uploads sanitized
evidence. A successful load gate is Staging evidence only; it does not authorize
Production deployment.

Then run the manually dispatched `Staging Resource Recovery Gate`. It keeps
`APP_ENABLED=false`, validates the exact Staging bindings, exercises KV and R2
write/read/delete lifecycles, forces one Queue retry, verifies the recovered
consumer receipt, cleans every probe key/object, and confirms the application is
still locked. Its evidence contains resource status and approximate Queue
metrics only; it must never contain credentials or application data.

Run the `Staging Resilience Gate` after resource recovery. Its bounded soak
requires 100% successful health/database samples, enforces p95/p99 thresholds,
checks realtime Queue backlog, runs Supabase advisors before and after, and
verifies the application stayed locked. It is also scheduled every six hours;
failure opens or updates `[Alert] Staging SLO breach`, and a later successful
run closes the alert. Run `Staging Backup Restore Rehearsal` for a real logical
restore into the exact disposable Restore Lab. Never restore over the active
Staging project merely to satisfy this gate, and never upload its data archive
as a workflow artifact.

Production deployment or migration always requires separate explicit approval, current backups, a rollback decision, and successful Staging evidence.

Before requesting that approval, run `Production Readiness Gate` from `main`.
It requires successful Release, Load, Resource Recovery, Resilience, and Backup
Restore workflows on the exact candidate commit within the previous 24 hours.
The production deployment workflow enforces the same evidence again before it
accepts the explicit confirmation phrase. Readiness is evidence only; it never
authorizes or performs a Production deployment.

The Production workflow captures the single 100%-active API and frontend
Worker version IDs before deployment. If deployment or smoke verification
fails after the API deploy succeeds, it rolls both Workers back to those exact
versions and verifies the public endpoints again. Split-traffic state blocks
deployment because it does not provide one unambiguous rollback target. Every
attempt uploads a sanitized evidence artifact containing the candidate commit,
previous version IDs, and step outcomes; it never contains credentials.

Before an approved Production Worker deployment, run
`npm --prefix edge-api run observability:gate`. The gate keeps persisted,
privacy-safe structured HTTP logs enabled and prevents automatic invocation
logs or traces from persisting query-string credentials. Do not enable Workers
Traces until all `token`, `password`, and similar credentials have been removed
from request URLs and the affected credentials have been rotated.

Production and Staging must use their native `FILES_BUCKET` R2 bindings. Do not
restore `CLOUDFLARE_R2_TOKEN` as a required Worker secret. During the desktop
credential transition, Staging must reject legacy query credentials while
Production may accept them only behind `LEGACY_QUERY_CREDENTIALS_ENABLED=true`
and with value-free deprecation telemetry.

## Review Checklist

- No secret or personal data in the diff or logs.
- No Production identifier introduced into Staging.
- Authorization and rate limits remain enforced.
- Database writes are idempotent where retries are possible.
- Tests cover the changed behavior and important failures.
- Documentation matches the executable source.
- Operational rollback or kill-switch behavior is understood.
