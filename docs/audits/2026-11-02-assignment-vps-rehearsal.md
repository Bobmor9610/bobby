# Isolated VPS-origin assignment rehearsal — 2026-11-02

Owner approved a separate temporary process on srv1835504, targeting synthetic Staging only. This does not authorize installing or restarting the production runner.

## Verified execution

The process ran on srv1835504 under Node v22.23.4. SSH launched `/usr/bin/node` with an external `env -i PATH=/usr/bin:/bin`. The existing Staging automation token travelled over SSH stdin into process memory; it was not stored remotely or passed as a command argument. A dedicated private `/tmp/rentit-assignment-stage6-*` directory held two dependency-free reviewed source files, a signed short-lived synthetic manifest and durable receipts. The process removed its own directory and emitted a verified removal receipt.

The endpoint was pinned to `https://api-staging.trkeebpro.app/api/internal/operations/orders/auto-assign`, Supabase ref `vujcasxqmzltfmstijwu`. With the exclusive writer/cron/Queue fence held, the authoritative SQL controller created 501 synthetic orders and two managers with 251 daily order/device caps. The VPS made two POST requests, both HTTP 200, and immediately continued from 500 to the final 1. SQL reconciliation verified both committed pages, all assignments, audit/notification/outbox links, exact ownership and loads 250/251 without duplication, loss or capacity overflow.

Source SHA256:

- `scripts/assignment-automation-client.mjs`: `a287d6aca0fe24090b3500df7a705b08c554e45d7d23c2ca9a6605251d3d4c7c`
- `scripts/run-staging-assignment-once.mjs`: `2184d6df5b925fcd8f9f2eb1667619f130651267d7957866ff8315317440878b`

The production service remained active with MainPID 713 before and after the test. No production service code, environment file, credentials, database, Zamil import or service lifecycle was changed. This proves the isolated client can execute from the VPS; it does not prove the installed production runner has this implementation.

## Client behavior and verification

The shared client rejects redirects, persists outgoing request IDs before networking, bounds pages/retries/deadlines and streamed response bytes, stops on ambiguous outcomes without blind resubmission, and retains audit identities for SQL reconciliation. The Staging CLI requires private ignored files and a fresh signed 501-order manifest. Independent review closed receipt fsync, response allocation and late-fence gaps. Local focused tests: 29/29 (19 client, 10 Excel harness). No Worker/runtime or frontend changes were made in this slice.

## Completion status

SQL eligibility was disabled and all three Staging flags were closed after reconciliation. The real Queue consumer completed all 501 outboxes as `no_recipients`; no synthetic account had a Web Push/FCM recipient. Exact owned cleanup passed and restored settings, disabled identity/write guard and the null coordinator. Global orders/policies/active users/auth users/import jobs returned to zero; the monotonic policy version is 26. Inactive actor 14 and immutable audit history were retained. The Queue was empty and its original unpaused delivery restored. Final receipt reports passed=true and cleanup.restored=true. This is the state verified on 2026-11-02, not a claim about later runtime state.

Private evidence: `.superpowers/stage6-excel-vps/live-vps/` (signed manifest, source hashes, SSH receipts, SQL ownership ledger, final result). No secrets belong in this audit.

Full Excel upload/confirmation/background consumption/storage cleanup, real handset receipt, operations approval of guide PR94, and scoped operational activation remain separate evidence requirements.
