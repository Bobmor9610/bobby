# Guide PR94 and assignment HTTP preparation — 2026-11-02

## Guide

Owner chose to review and approve operational wording personally. This approval remains pending.

PR94 follow-up commit `659b903` was prepared on isolated detached checkout `.worktrees/guide-pr94-verification` from `47f8cac`. Only five guide files changed. The shared dirty checkout, including App.js and WorkspaceSidebar.jsx closure-monitor changes, was preserved. The shared local branch remains at the original commit; do not reset or pull over its dirty work to synchronize it.

Corrected content against the committed PR's legacy assignment UI: settings location, optional Excel matching, multiple technician managers covering a city, saving versus executing, technician manager versus regional manager, and external return acceptance versus physical receipt. New policy editor descriptions await their separate implementation landing.

Fixed mobile trigger placement (clearance from top navigation and technician bottom tabs), modal focus containment and opener restoration, and RTL/LTR keyboard tabs. Independent code review found no remaining actionable issue; final mobile placement additionally verified in Chromium.

Validation on isolated PR checkout: all108 suites/553 tests passed; focused guide47 tests passed; lint, frontend Worker tests, build, staging gate and staging build verification passed. Actual Chromium desktop1440x1000 and phone390x844 used synthetic local API fixtures, blocked nonlocal requests, and recorded zero API mutations. Arabic and English guide opened; Tab stayed inside modal; English ArrowRight selected next tab; Escape restored trigger; no horizontal document overflow. Captured screenshots and logs live under ignored `output/playwright/` and `.superpowers/stage5-and-guide/`. Phone is browser emulation, not physical-device testing. No deployment or merge performed.

## Assignment stage5

Owner selected synthetic Staging before real-manager activation. Added guarded driver `scripts/run-assignment-staging-http-pilot.mjs` and eight local tests in `scripts/test-assignment-staging-http-pilot.mjs`. Independent review caught and resolved authentication-header mismatch, discarded failure evidence, and continuation-fence semantics. Tests pass8/8. This is preparation only: controller fixture/fence/reconciliation/drain/Queue integration and real authenticated HTTP remain incomplete. No new route, migration or remote mutation occurred in this preparation.

Existing Staging VPS token is not present in known local config sources (presence checked without printing secrets). Worker secrets cannot be viewed after storage. Existing documentation's `/etc/tarkeeb-zamil-runner.env` belongs to production and must not be reused as a Staging credential. Owner asked where to obtain token; explained saved Staging runner config/password manager, otherwise separately approved Staging-only secret replacement. No secret was rotated. See `2026-11-02-assignment-controlled-activation.md` for activation/rollback constraints. Stage5 remains incomplete; no production authorization or readiness claim.

## Approved Staging-only VPS credential replacement

Owner approved replacing the unavailable Staging-only VPS token after being told its saved value was unrecoverable. On2026-11-02 a cryptographically random token was stored in ignored `.env.e2e.seed` as `STAGING_VPS_AUTOMATION_TOKEN` with0600 permissions, and deployed only as `VPS_AUTOMATION_TOKEN` on `tarkeeb-pro-edge-api-staging`. No token value was printed or committed. The remote Staging gate passed before the change. New active Worker version: `d06e9e90-f77f-4d6d-9e22-5751edaa74fa` (secret-only update); Supabase target remains `vujcasxqmzltfmstijwu`, all three application/policy flags remain false.

An initial Wrangler command combined an explicit suffixed name with `--env staging`; Wrangler appended another suffix and created `tarkeeb-pro-edge-api-staging-staging`. The mistake was disclosed. Its sole binding was verified to be the new VPS secret, and this newly created unintended Worker was deleted without force. Remote script inventory confirmed it absent. Corrected command used the explicit TOML config and Staging environment without a name override. No application code or production resource was deployed or changed.

Real GET probes to the pinned internal Staging path returned403 for missing and invalid tokens; the new token passed service authentication and received503 with `enabled:false` from the existing kill switch. This proves credential acceptance and continued closure, not assignment execution. Evidence: ignored `.superpowers/stage5-and-guide/staging-vps-secret-smoke.json`. The first Python probe received non-JSON and was inconclusive; successful Node probes provide the asserted evidence. Actual HTTP assignment pilot remains blocked on controller integration, not on credential availability. No external VPS runner was configured or restarted.
