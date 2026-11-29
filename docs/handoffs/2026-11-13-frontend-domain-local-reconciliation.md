# Frontend domain reconciliation — local only, 2026-11-13

The owner requested the next logical bounded phase after the site-issue Staging rollout. This phase reconciles local frontend routing with live Cloudflare configuration. No deployment, push, commit, database write, or request to the Production application or retired domain was performed.

## Current remote evidence (read-only Management API)

Account 507f6fe5b3957bfe68fcc7f91534c3c3:
- tarkeeb-pro-frontend has enabled custom domains trkeebpro.app and www.trkeebpro.app.
- EDGE_API service binding: tarkeeb-pro-edge-api, environment production.
- API_ORIGIN: https://edge-api.internal.
- API_FALLBACK_ORIGIN: https://api.trkeebpro.app.
- CANONICAL_ORIGIN: https://trkeebpro.app.
- EXCEL_UPLOAD_ORIGIN: empty; the explicit API_FALLBACK_ORIGIN supplies the upload origin.

Only selected nonsecret configuration fields were returned. No secret values were read.

## Local changes

- frontend/wrangler.toml: replace both retired domain routes, align the explicit API fallback, and declare the canonical origin as currently configured remotely. No service binding change. The complete env.staging object is unchanged, verified by parsing before/after TOML.
- frontend/cloudflare/worker.js: remove the hardcoded retired-domain upload fallback. Without either explicit upload/fallback origin, return the existing 503 excel_upload_gateway_unavailable without a network call. Do not substitute a Production default into an unconfigured environment.
- frontend/cloudflare/worker.test.mjs: add one mocked-network regression test for the unconfigured-origin case; existing configured Staging upload test also passes.
- ARCHITECTURE.md: document the verified domains and explicit-origin behavior.

## Verification

TOML parsed successfully; configured domains and fallback match the current remote fields; Staging configuration and API service binding are unchanged. Frontend Worker: 11 tests passed. React frontend: 703 tests in 138 suites passed. Frontend lint passed. Staging configuration gate passed. staging:build:verify completed successfully (including the optimized frontend build and bundle isolation scan). git diff --check passed. No deployment command was executed.

## Boundaries and remaining work

These changes are local and have not changed live behavior. Earlier Staging release versions remain the ones documented in 2026-11-12-site-issues-staging-release.md. Production is still gated. This does not reconcile all API-worker Production settings or change runtime footer data, which still needs a separate scoped review. Existing editor/skill, API/database docs, site-issue and school/import work was preserved. Android's initial commit was not created by this phase.
