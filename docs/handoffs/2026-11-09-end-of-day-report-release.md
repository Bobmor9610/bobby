# End-of-day report release — 2026-11-09

Owner explicitly authorized Production publication in this session after reviewing the local repair.

The working tree includes unrelated changes. This release is an isolated patch of the downloaded active Production artifacts, not a deployment of the full worktree. The browser bundle is changed only at the OperationsDatePage function and operations repository getDailyReport method. The page replacement is compiled from the current reviewed source with an isolated lexical scope and explicit bindings to the existing React/router/report dependencies. All other browser bundle bytes and lazy chunks remain unchanged; the entry bundle receives a new content hash and the index/asset manifest point to it. Twelve public static files were hash-compared with Production and preserved. The original frontend Worker code is unchanged.

The API artifact changes only the dailyOperationsReportService module: stable technician ID aggregation and consistent finite nonnegative device counts. The resulting artifact's ten report tests passed. Bindings and runtime settings of both uploaded versions were compared with their active baselines; only frontend assets differ. No database migration, order mutation, operational-date change, policy activation, domain change or credential rotation is part of this release.

Source validation: 22 focused frontend tests, 1497 Worker tests, Worker/frontend lint, frontend Worker tests, local staging configuration gates, API staging dry run, frontend build and staging build verification passed. Full frontend suite has two unrelated module-resolution failures for react-router/dom in OrdersAttentionPanel and ZamilExportReconcilePanel. Local browser checks on the exact isolated artifact passed historical date selection and previous-day navigation on desktop/mobile with synthetic API responses. The version preview URL returns 403, so preview access is not reported as UI validation.

Rollback baselines (100% traffic):

- API: `a6302045-9d65-4aea-b36f-fed76e7dcdb6`.
- Frontend: `de0a6b9b-576f-4e02-937f-dc8425d8826f`.

Candidate versions:

- API: `35e56690-d6f0-4c72-ac22-e0fbfce301ba`.
- Frontend: `7ab69e4b-459d-4a42-9f39-eed192ae5552`.

Protected local artifact package: `backups/releases/end-of-day-report-20261109/` (includes exact original/candidate bundles, settings metadata, upload results, static parity and artifact hashes; do not commit raw metadata). Rollback deploys the corresponding baseline version at 100%, without force or database operations.

Deployment state and post-publication verification are appended below after activation.

## Activation, verification failure and rollback

Both candidate versions were activated through the Cloudflare deployments API. API health returned 200 and anonymous daily-report requests returned 401. However, the public hostname continued serving the previous asset manifest and returned 404 for the new entry bundle. The same historical-date UI flow therefore could not be verified against the public hostname. This is not a successful release.

A scoped ten-URL cache purge and a same-version Wrangler deployment did not resolve the mismatch. A full publication of the identical isolated frontend artifact created version `b090a2c9-9793-402d-a1ad-bc59231abb06`, but its custom-domain trigger synchronization returned HTTP 504 (Cloudflare Ray `a57dfae35d07e8e2-JED`). Reapplying the exact existing apex/www domain bindings through the domains API succeeded; the public asset mismatch persisted. No domain was moved to a different Worker and no domain was added.

Traffic was restored to the original frontend and API baselines at 100%. Frontend rollback deployment: `a220731b-04c8-44f2-abf6-8944394f460b`. Candidate versions remain uploaded for review but are not the intended final active versions. The report repair must not be described as available to users until a later publication matches served asset hashes and passes browser verification. No database changes were made.

Final rollback verification: all 13 original served assets matched their captured hashes; API health returned 200. API rollback deployment: `7d9cc940-87f7-49a9-a6af-0bbd8e54edec`. Cloudflare deployment history confirms both original versions at 100%.

## Owner-approved frontend retry — 2026-11-09

The owner explicitly approved the four-step retry after the longer diagnostic run proved overrides and uploaded assets work. The production frontend was rechecked on baseline only; candidate bindings/runtime match the baseline. `wrangler versions deploy` ran from a directory without Wrangler config, with explicit Worker name, and reported "No non-versioned settings to sync. Skipping...". No custom-domain operation, asset re-upload, database mutation or API deployment was performed in this retry.

Baseline 100% / candidate 0% deployment completed at 19:31:35 Asia/Riyadh (16:31:35 UTC). After more than 60 seconds, override validation passed 30 checks across apex and www: 12 JavaScript/CSS hashes and three page entry references per host. Browser testing of the real candidate bundle passed previous-day navigation, arbitrary historical date loading, the final issue cursor page, failure/retry recovery and 390px mobile layout without horizontal overflow. API responses in these browser checks were synthetic. A separate stored-token probe returned 401, so authenticated live report data was not validated; no customer records were saved.

After those checks, frontend candidate `7ab69e4b-459d-4a42-9f39-eed192ae5552` was promoted to 100% at 19:33:29 Asia/Riyadh (16:33:29 UTC). Post-promotion verification is recorded below when complete. API remains on baseline `a6302045-9d65-4aea-b36f-fed76e7dcdb6`; the separate technician/device aggregation engine changes have not been released in this frontend-only retry.

### Final successful frontend publication

Post-promotion verification completed at 19:34:51 Asia/Riyadh (16:34:51 UTC), more than 60 seconds after promotion. Without any version-override header, all 30 asset/page checks passed across `trkeebpro.app` and `www.trkeebpro.app`. Both public hosts reference and serve `/static/js/main.report-bf7f1eb49b4b.js`; SHA-256 `bf7f1eb49b4b25ad93ba5405e69b0ccfcca5fce019b848b4e8fc2e8cb57c9e99` (2,070,980 bytes). Browser runs on both public hosts, without override, passed historical-date selection, issue pagination, error recovery and desktop/mobile checks with synthetic API responses.

Cloudflare confirms frontend deployment `a11b0b17-5e46-4631-8011-c5ca970ef9f4` serves candidate `7ab69e4b-459d-4a42-9f39-eed192ae5552` at 100%. No rollback was needed. This final publication supersedes the failed initial attempt/rollback recorded above. The API baseline is unchanged. Authenticated production report data and the separate API aggregation improvements are not claimed as verified/deployed by this frontend release.

Evidence files in the protected artifact archive: `approved-release-state.json`, `approved-zero-percent.log`, `approved-promote.log`, `approved-override-assets.json`, `approved-public-assets.json`, `approved-override-browser.log`, and per-host `approved-*-browser.log`/screenshots. Both Wrangler commands explicitly reported no non-versioned settings to sync.
