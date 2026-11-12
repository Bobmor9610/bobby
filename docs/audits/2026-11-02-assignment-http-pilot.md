# Assignment HTTP pilot — 2026-11-02

Status: synthetic Staging HTTP/SQL/Queue verification and cleanup completed; operational activation remains separate.

Owner authorized an exclusive synthetic Staging window; production is excluded. The target is `vujcasxqmzltfmstijwu` and Worker `tarkeeb-pro-edge-api-staging`. The new Staging-only VPS token remains private in ignored local configuration and the Worker secret. No migration is required for this work.

## Defects found and corrected

The existing outbox service and SQL functions existed but were not connected to the supported runtime. The Supabase operations adapter lacked pending-list, enqueue-record, claim and finish methods. The Queue handler did not recognize `assignmentPushOutbox`, allowing messages to fall through to the empty import-job acknowledgement. The scheduled replay helper also had no caller despite documentation describing replay. The fix maps the existing backend-only RPC contracts, routes outbox messages before imports, retries setup failures, rejects malformed pending-list responses, and registers bounded replay in the scheduled execution context for Supabase/Postgres. No new cron schedule is created.

The synthetic controller also required corrections before remote execution: date aliases, HTTP manager versus SQL technician field normalization, settings write-intent recovery after rollback/lost acknowledgment, cleanup acknowledgment recovery, and exact no-recipient verification for both Web Push and FCM. Capacity reconciliation uses live orders and the canonical snapshot. The migration-time shadow ledger intentionally remains unready and unchanged.

## First attempt and owned recovery

The first attempt persisted one500-order page and retained500 outboxes. It did not prove full HTTP completion. A session interruption occurred while cleanup awaited provider verification; this attempt has no complete HTTP receipt set and is not counted as a successful load result. The old consumer acknowledged the initially queued messages without processing their outboxes. Database delivery intent remained available.

After the focused runtime fix passed review and1350 Worker tests, lint, local gate/dry run and the remote gate, the closed Staging Worker was deployed as `e989e410-d9bb-47a5-95e3-0da45d90d94a`. Exactly500 owned pending outbox IDs were re-enqueued through the provider API for recovery. The real corrected Staging consumer completed all500 as `no_recipients`. No terminal delivery/failure statuses or real recipients were accepted as success. The controller then deleted only owned fixtures and restored baseline settings/guard/delegation; the inactive nonlogin actor and immutable history remain. All operational fixture counts returned to zero and original Queue delivery was restored before the next window.

## Fresh deployed HTTP run

Evidence is private under `.superpowers/stage5-and-guide/live2/`. It contains a new owned501-order fixture, one city, two managers, daily area/global caps251 orders and251 devices per manager, one device per order, balanced strategy and Excel disabled. Synthetic accounts have no Auth identity or notification recipient devices. All eligible candidates must equal the owned fixture because the scheduler is global; the endpoint has no city/order/limit override.

Ten real authenticated concurrent HTTP POST requests produced one committed500-order page and nine200 `RUN_BUSY` responses. One sequential follow-up committed the final order. All eleven requests returned200; committed HTTP durations were13182ms and7690ms, busy responses2254–2739ms. These are two successful page samples, not production capacity or statistically meaningful p95/p99. Outbox enqueue bookkeeping for the first page was independently read as500/500 before continuation. Every attempt now retains its outgoing request UUID before transport and writes a private receipt immediately, including on transport failure.

The authoritative controller verifies one run, unique pages500/1, all501 decisions and assignments, exact manager ownership, per-order/global audits, notifications and outboxes, live city/day capacity250/251 and all four cap comparisons, unchanged shadow ledger, no foreign writes, and final Queue consumption. Queue insertion or HTTP200 alone does not prove device delivery. Final consumption, cleanup and deployment identifiers are recorded below.


## Verified completion and final state

The authoritative batched verifier completed successfully against all eleven saved HTTP receipts and the same fixture/run (`66366cf5-8805-4b65-a2e3-0454c3ea651c`). The previous read-only verifier was stopped because it performed501 sequential remote link queries; no HTTP request was resent. Its replacement reads the same501 links in one query, retains exact per-assignment order/notification/outbox checks, passed independent review, and passed real-schema local integration before reconciliation resumed.

The new run's501 outboxes were all enqueued by the actual HTTP path with501 enqueue timestamps; no manual replay was needed for this successful run. The actual Staging Queue consumer completed all501 as `no_recipients`, with zero Web Push subscriptions and zero enabled FCM recipient records for synthetic users. The Queue was re-paused and peeked empty before dependent fixture deletion. The controller then restored settings, disabled/unconfigured automation identity, restored the false write guard and null coordinator, and removed owned orders, policies, pages, previews, runs, managers, notifications and outboxes. Inactive nonlogin actor11 and immutable policy/identity/audit history remain deliberately. All global operational fixture counts returned to zero; version23 preserves monotonic history. The pre-Queue verification object's `queueCleanupSafe:false` records its earlier phase; the later ownership ledger records `queueSafe:true`,501 terminal no-recipient rows, and successful cleanup. It must not be read as a failed final Queue proof.

The final scheduled-replay wiring passed independent review and all mandatory Worker checks:1350 top-level tests (with eight asserted child runtime regressions), lint, staging gate, dry run and remote gate. Final closed Staging Worker deployment: `40c06518-0ade-4b68-bfe2-160e45ddb5f0`. No application migration or production change was made. No commit or merge was created for this engine work; existing unrelated dirty work was preserved. The frontend was not deployed by this work.

Final remote read at2026-11-02T18:00:38Z: approved Supabase target, all three APP/HTTP/write flags false, no cron schedules, original Queue delivery restored (unpaused), empty Queue peek, correct isolated bindings. Final DB reads confirmed original settings restored, guard false, identity disabled/unconfigured and zero fixture rows. Health returned200; service-token smoke rejected missing/invalid tokens403 and accepted the current Staging token only as far as the closed kill switch503. That GET smoke did not execute assignment. The owned local rehearsal container and its temporary password metadata were removed.

Private evidence: `live2/receipts.json`, `live2/verified.json`, `live2/result.json`, its ownership ledger, `live2-queue-progress.log`, final DB/auth/remote snapshots and Worker check/deployment logs under `.superpowers/stage5-and-guide/`. Receipt persistence is immediate via an optional driver callback so an interrupted controller cannot lose completed transport evidence.

## Remaining operational evidence

This completes the owner-selected synthetic Staging HTTP pilot, not real operational activation. The scheduled replay registration was tested through the actual Worker entry with substituted transport and deployed closed; no live cron was installed or triggered. Running the deployed VPS service itself, a complete actual Excel-upload workflow, and provider/device delivery to an approved real handset remain separate evidence. No-recipient completion cannot prove handset receipt. Real managers/areas, limits and recipient devices must be selected by the owner before an operational pilot. Production still requires approval for its exact actions and resources. The guide PR94 is separate and its operational wording remains for owner review.
