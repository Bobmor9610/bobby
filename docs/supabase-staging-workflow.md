# Supabase Staging Development Workflow

This branch is for developing and validating the Supabase-backed version without replacing the working production version.

## Branch Rules

- Keep production stable until an explicit deploy approval is given.
- Use this branch for Supabase, customer service, operations, reports, imports, and role work.
- Commit small, related changes with clear messages.
- Do not commit real `.env` files, database passwords, service role keys, JWT secrets, or Cloudflare secrets.

## Runtime Shape

```text
Frontend React/PWA
  -> frontend/src/repositories/*
  -> frontend/src/services/api.js
  -> edge-api Cloudflare Worker
  -> edge-api/src/db/supabaseAdapter.js
  -> Supabase PostgreSQL
```

The frontend should not call Supabase directly for operational data. Operational screens should go through repositories and the API gateway.

## Add A Feature

1. Add or update the UI in `frontend/src/pages` or `frontend/src/components`.
2. Put screen data loading and orchestration in `frontend/src/hooks`.
3. Add frontend data access in `frontend/src/repositories`.
4. Add or reuse an HTTP method in `frontend/src/services/api.js`.
5. Add the backend route in `edge-api/src/routeMatcher.js`.
6. Wire it in `edge-api/src/routeHandlers.js`.
7. Implement business logic in `edge-api/src/services`.
8. Add database access in `edge-api/src/db/supabaseAdapter.js`.
9. Add a Supabase migration when schema changes are needed.
10. Run lint, tests, and build before any deploy decision.

## Pre-Deploy Checks

```bash
npm --prefix edge-api run lint
npm --prefix edge-api test
npm --prefix frontend run lint
npm --prefix frontend run build
```

Also check secrets before sharing or pushing:

```bash
rg -n "sb_secret_|DATABASE_URL=postgresql://|service_role|JWT_SECRET=.*[^=]" .
```

## Current Cutover Policy

- No production deploy from this branch until approved by the project owner.
- Supabase migrations may be validated separately, but production traffic should stay on the old working version until smoke tests pass.
- A future staging URL or Cloudflare preview can be used for end-to-end testing before final cutover.

## Isolated Staging Environment Gate

The Worker has a fail-closed `[env.staging]` definition in
`edge-api/wrangler.toml`. It deliberately contains an invalid Supabase project
reference and an all-zero KV namespace ID. This prevents an accidental deploy
until every isolated resource exists.

Staging must have all of the following before deployment:

- a separate Supabase project and database;
- a separate `tarkeeb-import-jobs-staging` Queue;
- a separate KV namespace whose ID replaces the all-zero placeholder;
- separate `rentit-files-staging` R2 and Supabase Storage buckets;
- secrets stored specifically under the `staging` Wrangler environment;
- no production custom domain or route;
- `APP_ENABLED=false` for the first deployment.

Create the Cloudflare resources only after the project owner approves the
account-level mutations:

```bash
cd edge-api
npx wrangler queues create tarkeeb-import-jobs-staging
npx wrangler kv namespace create LICENSE_KV_STAGING
npx wrangler r2 bucket create rentit-files-staging
```

Create the Supabase Staging project separately from production, then replace
`STAGING_PROJECT_REF_REQUIRED` and the KV placeholder in `wrangler.toml`. Never
reuse production keys. Set each secret through the interactive Wrangler prompt:

```bash
cd edge-api
npx wrangler secret put SUPABASE_ANON_KEY --env staging
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env staging
npx wrangler secret put SUPABASE_PUBLISHABLE_KEY --env staging
npx wrangler secret put SUPABASE_SECRET_KEY --env staging
```

Run both safety checks before considering a deploy:

```bash
npm run ops:staging-gate
npm run ops:staging-gate:remote
```

The first validates separation in `wrangler.toml`. The second also confirms
that the declared Queue, KV namespace, R2 bucket, and all required Staging
secret names exist in Cloudflare. Any missing resource or production match
returns a non-zero exit code.

Apply migrations only to the explicit Staging connection:

```bash
npx supabase db push --db-url "$SUPABASE_STAGING_DB_URL" --dry-run
npx supabase db push --db-url "$SUPABASE_STAGING_DB_URL"
```

Run the assignment readiness gate against Staging only after both safety gates
pass. It creates uniquely tagged rows, validates batches of 50, 100, 250, and
500 plus concurrent duplicate assignment, and removes its fixtures:

```bash
PHASE3_DATABASE_URL="$SUPABASE_STAGING_DB_URL" \
PHASE3_ENVIRONMENT=staging \
PHASE3_ALLOW_REMOTE=true \
PHASE3_EXPECTED_DB_HOST="db.STAGING_PROJECT_REF.supabase.co" \
npm run ops:assignment-gate
```

Only after these checks pass should `APP_ENABLED` be changed to `true` and a
Staging deployment be considered. Production remains a separate, explicitly
approved action.
