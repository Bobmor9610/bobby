# Report release routing diagnosis — 2026-11-09

The report source fix and its deployment are separate concerns. An HTTP 504 during a custom-domain trigger update is observed evidence, but does not by itself establish why the public host continued serving old assets. Scoped purging and idempotently reapplying the existing domain binding did not resolve the mismatch.

## Controlled reproduction

Ordinary frontend traffic remained on baseline `de0a6b9b-576f-4e02-937f-dc8425d8826f` at 100%. Candidate `7ab69e4b-459d-4a42-9f39-eed192ae5552` was included at 0%. Requests with the documented `Cloudflare-Workers-Version-Overrides` dictionary header requested either baseline or candidate. Both returned old `/static/js/main.cfba68b1.js`, and the candidate `/static/js/main.report-bf7f1eb49b4b.js` returned 404.

To distinguish an old ASSETS binding from a request that never reaches candidate code, a second temporary diagnostic version `940fc8c9-7ab6-4636-95bd-b943c770dc63` added a single read-only marker endpoint `/__release-check/report-20261109`. Its response includes only a release marker and the public entry-bundle path returned by its own ASSETS binding; no API or database is accessed. At 0%, with an explicit version override, the public host returned ordinary HTML without the marker header. This test did not confirm execution of the diagnostic version. It is not evidence that the candidate ASSETS binding itself is wrong.

Example reproduction for Cloudflare investigation (requires inclusion of the diagnostic version at 0%; it has been removed from the active deployment after testing):

```bash
curl --fail-with-body \
  -H 'Accept: application/json' \
  -H 'Cache-Control: no-cache' \
  -H 'Cloudflare-Workers-Version-Overrides: tarkeeb-pro-frontend="940fc8c9-7ab6-4636-95bd-b943c770dc63"' \
  'https://trkeebpro.app/__release-check/report-20261109'
```

Expected: JSON with `release=report-diagnostic-20261109` and `X-Release-Probe` header. Observed: HTTP 200 text/html, without the marker. A version override can be ignored, so runtime execution must be established before attributing the failure to assets or cache.

## Other verified facts

- Zone `trkeebpro.app` is active. Its assigned and DNS-resolved authoritative nameservers are both `johnathan.ns.cloudflare.com` and `magali.ns.cloudflare.com`.
- Existing apex/www custom domains point to `tarkeeb-pro-frontend`, production environment. No zone Worker Routes override was listed.
- Version preview HTTP 403 contains an explicit account `Default-Deny` Access policy message. This is an access restriction, not proof that the candidate is broken. Access policy was not weakened or modified.
- Initial custom-domain synchronization timed out with HTTP 504, Ray `a57dfae35d07e8e2-JED`; a later update of the exact existing bindings reported success.
- All diagnostic deployments retained baseline normal traffic at 100%. The final deployment removes the diagnostic version and keeps only the baseline at 100%. API remains on baseline `a6302045-9d65-4aea-b36f-fed76e7dcdb6`.

## Resolution and acceptance

1. Establish runtime execution of one explicitly requested candidate version, using an authorized preview or a 0% version override and a response marker. Inspect provider routing/deployment state and request traces if the marker is absent. Do not bypass Access or change domain/DNS targets speculatively.
2. Once the marker confirms execution, inspect the candidate's own ASSETS manifest. If it is old, create a fresh asset upload session and attach its completion token to that Worker version, then repeat hash checks. This branch has not yet been established by the observed probes.
3. Verify the candidate entry bundle plus all lazy chunks are present; test selected dates, error recovery, export/date consistency and snapshots through authorized report access.
4. Shift normal traffic to the verified release, preserve current domains/bindings/secrets, and verify the same hashes and UI through both public hosts. Retain immediate rollback.
5. If an explicit candidate cannot be reached despite confirmed deployment metadata, submit the above reproduction, version/deployment IDs and Ray to Cloudflare support. This document is a prepared diagnostic packet; no support message has been sent.

Relevant official references:

- https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/
- https://developers.cloudflare.com/workers/static-assets/direct-upload/
- https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/

Source fix, rollback baseline and initial release evidence: `2026-11-09-end-of-day-report-release.md`.

## Repeat probe with longer observation — 2026-11-09 16:08–16:19 UTC

Owner approved one 0% diagnostic deployment of `940fc8c9-7ab6-4636-95bd-b943c770dc63` with baseline `de0a6b9b-576f-4e02-937f-dc8425d8826f` at 100%, followed by return to baseline only. It was deployed with `wrangler versions deploy` from a directory without Wrangler config, so no non-versioned settings were synced.

- Deployed 16:08:38. The first probe (16:08:46, 8 s) still returned ordinary HTML. From 16:09:08 onward, 27 of 29 override probes returned `application/json` with `X-Release-Probe: report-diagnostic-20261109` across MRS, ZRH, CDG, MXP and GIG; the other 2 rounds were client-side empty responses. No control request without the override ever returned the marker.
- The marker body reported `{"main":"/static/js/main.report-bf7f1eb49b4b.js"}`. With the override, `/static/js/main.report-bf7f1eb49b4b.js` returned 200 (2,070,980 bytes) and `/` referenced the new bundle.
- Baseline-only deployment restored at 16:19:31. After 45 s, override probes no longer returned the marker and `/` serves `main.cfba68b1.js`.

Conclusion: version overrides and the uploaded asset manifest work. The earlier negative probe was taken within the propagation window: the diagnostic version was active for only about 90 s, and the first override request arrived within seconds of deployment. The cause of the earlier 100% candidate mismatch is not proven by this run; the leading hypothesis is propagation lag during the same period as the 504 on the custom-domain API. Step 2 above (fresh asset upload session) is not needed for `940fc8c9`.

Next release attempt: include candidate `7ab69e4b-459d-4a42-9f39-eed192ae5552` at 0%, wait at least 60 s, verify served hashes and the report UI through the override, then shift traffic and re-verify through both public hosts with immediate rollback to `de0a6b9b`. Use `wrangler versions deploy` only, not `wrangler deploy`, so custom-domain triggers are not rewritten. Requires a fresh owner approval.

## Approved retry succeeded — 2026-11-09 19:31–19:35 Asia/Riyadh

The owner explicitly approved the four-step frontend release in chat. Candidate `7ab69e4b-459d-4a42-9f39-eed192ae5552` was included at 0%, then tested only after the minimum 60-second wait. Thirty override asset/page checks and desktop/mobile browser tests passed. After promotion to 100%, a further wait of more than 60 seconds preceded public verification: all 30 checks passed without overrides on both apex and www; browser tests also passed on both hosts using synthetic API responses. The release is now active. No new upload, custom-domain synchronization, API publication, or database operation was required. The successful run is consistent with the propagation-delay hypothesis; it does not independently identify the cause of the initial several-minute mismatch.

Final frontend deployment: `a11b0b17-5e46-4631-8011-c5ca970ef9f4`. Rollback remains baseline `de0a6b9b-576f-4e02-937f-dc8425d8826f`. See `2026-11-09-end-of-day-report-release.md` for exact artifacts, limits and final evidence.
