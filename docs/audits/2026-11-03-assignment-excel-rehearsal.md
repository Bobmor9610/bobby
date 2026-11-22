# Full synthetic Excel assignment rehearsal — 2026-11-03

The approved exclusive Staging window completed successfully. Production was not deployed, migrated, seeded or changed. No new migration, commit or PR merge was made. The final successful run was 11:58–12:02 Asia/Riyadh.

## Actual HTTP, Queue, SQL and storage evidence

The test used the real Staging frontend gateway, browser-only login with an HttpOnly session cookie, exact frontend Origin and admin workspace role. It uploaded a genuine generated three-row XLSX through multipart `POST /api/operations/excel-import/preview-upload`, confirmed the returned server preview token through `POST /api/operations/orders/import-jobs`, and polled the normal job endpoint. Confirmation returned 201 with backgroundQueued=true. The ordinary import filename remained owned by the deployed Worker Queue consumer; no manual process endpoint or Zamil/VPS import fallback was used.

The real Queue completed the job: total/processed/imported/created=3 and no skipped/updated/archive/restore rows. SQL reconciliation found exactly the three owned SO/WO identities with the expected city, date, quantity and source. A balanced area policy selected two explicitly covered synthetic managers, each capped at one daily order and one device for both area and overall capacity. Two orders were assigned to different managers. The third remained unassigned with persisted review reasons NO_ELIGIBLE_MANAGER, DAILY_ORDER_LIMIT and DAILY_DEVICE_LIMIT. Actual assignment audit metadata links the saved policy previews; the review audit links the source filename, job ID and original import index.

The authoritative preview input was saved privately before confirmation because processed SQL import chunks intentionally clear their input and row_count. Verification used the stored preview, actual job counters, consumed chunk state and persisted order/audit facts; it did not invent provenance from expected fixture rows.

The actual storage provider was the Staging R2 binding, not Supabase S3. The exact uploaded object in rentit-files-staging was read through the configured Staging account, reparsed with the real Worker parser and hashed. Cleanup rechecked that exact hash, deleted only that object and verified its absence together with fresh authenticated bucket/account existence. No prefix purge was used.

Both assignment outboxes were consumed by the real Queue and finished no_recipients. No synthetic account had a Web Push or FCM recipient. This does not prove delivery to a physical handset.

Private result: `.superpowers/stage6-excel-vps/live-excel4/result.json` reports passed=true, orders=3, assigned=2, review=1, jobStatus=completed and cleanup.cleaned=true.

## Product defects discovered and fixed

1. `applicationService.js` converted a native PostgREST JSONB array to String before parsing, producing an empty preview and rejecting confirmation with 400. Native arrays now remain arrays; legacy JSON and compressed text handling remain supported. Four focused handler integration regressions cover the three supported representations and invalid input.
2. The Supabase order point-read omitted control_version, causing every persisted intake order to enter ORDER_VERSION_MISSING review. That one read projection now includes the stored version. The shared and derived writable column lists remain unchanged. An actual adapter-to-workflow regression verifies stored version17 reaches expectedOrderVersion17, attempted version999 writes are omitted, and a genuinely missing version still requires review.

The two earlier live attempts exposed these defects without completing the desired assignment proof. Their exact owned previews/objects/auth/profile/manager/policy/order records were cleaned before the next attempt. A separate preparation SQL alias error was also corrected; its account was revoked and the rolled-back baseline verified. No POST with an ambiguous outcome was blindly replayed.

## Verification and final state

All 1355 Worker tests pass, plus lint, staging:gate, staging:dry-run and the remote Staging gate. The 34 focused client/Excel preparation tests pass. Independent reviews accepted both product fixes and the operational ownership corrections. No frontend source was changed in this slice.

Both fixes were deployed to the Staging Worker. The final closed Worker version is `0af9927d-4f96-4045-9faf-a1198a9c165b` (source deployment before temporary flag settings: `0ee66050-8b83-42f2-b085-11b275f609a3`). Final remote inspection confirmed all three APP/policy flags=false, no cron, and the original Queue settings restored: unpaused, delay0, retention86400, empty.

Cleanup restored the exact assignment settings value/timestamp and disabled write guard. Global owned runtime counts returned to zero: orders, area policies, active users, Auth users, import jobs and outboxes. Immutable audit anchors remain inactive and unlinked from Auth; the successful run retained actor24. Policy version advanced monotonically to35. All four local private temporary-account records were scrubbed of passwords after revocation. No operational user was contacted.

The remaining independent requirements are a real handset receipt, owner approval of guide PR94 wording and a concrete operational activation scope with managers/caps and exact owner approval. The installed production VPS runner is unchanged; the previous isolated VPS rehearsal is separate evidence.
