# Daftra client sync D1 — implementation plan

> For agentic workers: executed inline (superpowers:executing-plans). Steps use checkbox syntax.

**Goal:** Mirror Daftra's clients into RentIT, match them to customer accounts with the rules of the spec, and give
the accountant a screen to confirm, reject, unlink, or create an account from a Daftra company. Read-only towards Daftra.

**Architecture:** A Worker job reads Daftra's `GET /api2/clients.json` page by page with the `apikey` header and hands
normalised identity fields to service-role SQL (`daftra_ingest_clients`, `daftra_finish_pull`, `daftra_apply_matching`).
Accountant routes `financeDaftra*` call SECURITY INVOKER SQL with `aw_require_actor`. A new runtime area `daftra` is
gated by AW, finance and `DAFTRA_SYNC_ENABLED`, all absent from wrangler.toml for the new switch.

**Tech stack:** Supabase Postgres (plpgsql), Cloudflare Worker (node:test), React (Jest/RTL).

**Spec:** `docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md` (owner-approved 2026-12-17).

## Global constraints

- No write to Daftra in D1. The Worker only issues `GET`.
- `DAFTRA_SYNC_ENABLED`, `DAFTRA_API_KEY`, `DAFTRA_SUBDOMAIN` are absent from wrangler.toml; `DAFTRA_API_KEY` is a
  Worker secret set by the owner. Staging gets no key (stub only).
- Matching never links by name alone; M1/M2 auto-link, M3 needs review, M4 suggestion, M5 nothing.
- A link is one-to-one among `linked` rows (partial unique indexes).
- Individuals (Daftra type 2) are mirrored, never matched or turned into accounts in D1.
- The mirror keeps identity fields only (no email, phone, balances).
- Reads: accountant and admin. Commands: accountant. Account creation reuses `fin_save_customer_account`.
- Logs carry counts and SQLSTATEs only; never names, VAT numbers or the key.
- Every migration is added to `supabase/tests/run_aw_finance_checks.sh` MIGRATIONS.

---

### Task 1: Schema, ingestion and matching (SQL)

**Files:** Create `supabase/migrations/20261217100000_daftra_client_sync.sql`,
`supabase/tests/daftra_client_sync.sql`; modify `supabase/tests/run_aw_finance_checks.sh`.

- Tables `daftra_clients` (mirror), `daftra_client_links`, `daftra_sync_runs` (one row per pull),
  `daftra_sync_events` (append-only link history). RLS on, no policies, service_role grants only.
- `daftra_norm_name(text)` immutable; `daftra_ingest_clients(p_run_id, p_rows jsonb)`;
  `daftra_start_pull()`, `daftra_finish_pull(p_run_id, p_complete, p_error_code)`;
  `daftra_apply_matching()` returns counts.
- Tests: ingestion upsert and fingerprint change; finish marks unseen rows `missing_in_daftra` only on a
  complete run; M1, M2 (CR missing, uniqueness both sides), M3 VAT group, M4 Arabic/Latin name variants,
  M5; individuals ignored; matching idempotent; rejected suggestions not re-suggested; linked rows unique.

### Task 2: Accountant reads and commands (SQL)

Same migration file.

- `daftra_read_status(actor)`: last run, counts per list.
- `daftra_read_queue(actor, list, after_id, limit)` with lists `suggested`, `needs_review`, `unmatched`, `linked`,
  `missing`.
- `daftra_confirm_link(link_id, expected_version, actor)`, `daftra_reject_link(link_id, expected_version, reason, actor)`,
  `daftra_unlink(link_id, expected_version, reason, actor)`.
- `daftra_create_account(daftra_client_id, payload, idempotency_key, fingerprint, actor, worker_request_id)`:
  calls `fin_save_customer_account(null, …)` then records a `manual` link; replay-safe.
- Tests: role checks (technician refused, admin reads only), version conflicts, confirming a suggestion while
  another link for the same client or account is linked is refused, replay of create returns the same account
  and one link.

### Task 3: Worker Daftra reader and the pull job

**Files:** Create `edge-api/src/integrations/daftraClients.js`, `edge-api/src/services/daftraClientSync.js`,
tests `edge-api/test/daftraClients.test.js`, `edge-api/test/daftraClientSync.test.js`; modify
`edge-api/src/db/awFinanceRpc.js` (DAFTRA_RPC), `edge-api/src/db/supabaseAdapter.js` (`daftra` store),
`edge-api/src/services/applicationService.js` (schedule), `edge-api/test/awFinanceAdapterContract.test.js`.

- `normalizeDaftraClient(raw)`: VAT only if it matches `^3[0-9]{13}3$`, CR only if `^[0-9]{10}$`, trimmed
  identity fields, `modifiedAt`.
- `fetchClientsPage({ env, page, limit, fetchImpl })`: GET only, `apikey` header, 15 s timeout, 429 → typed error.
- `runDaftraClientPull(env, { getDatabase, fetchImpl, logger })`: start run, pages of 100 up to 50 pages,
  ingest each, finish (complete only when the last page was reached), then apply matching.
- Scheduling: on the alert cron, when `DAFTRA_SYNC_ENABLED === "true"` and a key is present, once in each
  6-hour window (first firing after 00:00, 06:00, 12:00, 18:00 Riyadh).

### Task 4: Routes

**Files:** Create `edge-api/src/services/daftraRoutes.js`, `edge-api/test/daftraRoutes.test.js`; modify
`awV2Common.js` (area `daftra`, `flagState.daftraSync`, status codes), `awV2Service.js`, `routeMatcher.js`,
`routeHandlers.js`, `API.md`.

- `GET /api/finance/daftra/status`, `GET /api/finance/daftra/matches?list=&cursor=&limit=`,
  `POST /api/finance/daftra/matches/:id/confirm|reject|unlink`,
  `POST /api/finance/daftra/clients/:id/account`, `POST /api/finance/daftra/pull` (accountant, at most one run
  in 5 minutes, runs in `waitUntil`).

### Task 5: Accountant screen

**Files:** Create `frontend/src/repositories/daftraClientsRepository.js`, `frontend/src/pages/DaftraClients.jsx`,
tests; modify `App.js` route `/accountant/daftra-clients`, `useAwStatus` (`daftraSync`), accountant navigation.

- Tabs: اقتراحات، تحتاج مراجعة، شركات بلا حساب، مرتبطة، محذوفة في دفترة. Confirm/reject/unlink with reason,
  «إنشاء حساب» prefilled from the Daftra record (the accountant completes the address), «جلب الآن», last pull time.

### Task 6: Docs and verification

- DATABASE.md, ARCHITECTURE.md, API.md sections; flags test asserts the three Daftra names are absent from
  wrangler.toml.
- Run the Worker and frontend verification lists from AGENTS.md and the SQL checks.
