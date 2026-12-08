# Additional Works Accounting, Phase 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the November additional-works flow (technician edits prices and types the collected amount) with the owner's 3 December model: catalog-priced lines, discount and custom-price decisions by the accountant, exact-to-the-halala collection after the decision, cancellation and refund, quantity changes, contractor custody/payable/payout settlement, bank reconciliation, and external invoice references that gate financial closure. RentIT issues **no tax document** in this phase.

**Architecture:** New `aw_*` / `finance_*` / `contractor_*` tables in Supabase Postgres hold every request, money movement and settlement as append-only events or guarded state rows; all writes are `SECURITY INVOKER` RPCs executable only by `service_role`, each re-checking the actor, locking rows, enforcing idempotency and writing `audit_logs` in the same transaction. The Cloudflare Worker validates shape/size/role, converts money strings to BigInt halalas for validation only, and forwards to the RPCs behind four flags that stay `"false"` in Production. React screens (technician next-action card, accountant queues and reconciliation, system-owner company settings) consume string amounts and never do floating-point arithmetic. The November tables become read-only once `AW_V2_WRITES_ENABLED` is switched on.

**Tech Stack:** Supabase Postgres 17 (plpgsql, RLS), Cloudflare Workers (`edge-api/`, `node:test`, jsPDF, existing XLSX builder), React 18 + react-router (CRA, Jest), Playwright against `https://staging.trkeebpro.app` only.

**Spec:** `docs/superpowers/plans/2026-12-03-additional-works-pricing.md` (owner spec, Arabic) and `docs/superpowers/plans/2026-12-08-additional-works-accounting-technical-plan.md` (technical plan). Section **«12أ. قرارات المالك المعتمدة»** of the technical plan overrides everything else in both documents; executors read it first.

**Base:** `origin/main` at `7e37421d`. Every `file:line` reference below is to that commit.

## Global Constraints

Every task's requirements implicitly include this section.

- **Phase boundary (12أ, decision 15).** No ZATCA work of any kind: no tax-document tables, no XML/UBL, no QR, no ICV/PIH counters, no provider or Fatoora integration, no `TAX_DOCUMENTS_*` or `EINVOICE_*` flags. Invoices and credit notes are issued by the external billing system; RentIT stores an **external invoice reference** per request or payment: number, issue date, gross amount including VAT, kind (`invoice` | `credit_note`), and who recorded it. A request cannot be financially closed (`closed`) until its references are recorded and reconcile. RentIT documents never use the word «فاتورة» for themselves.
- **Money in Postgres:** `numeric(12,2)`, every column `check (x >= 0)` (or `> 0` for movements) and computed only in SQL. **Money in the Worker:** BigInt halalas (`awMoney.js`), never JS `Number` arithmetic. **Money in the API:** JSON strings matching `^(0|[1-9]\d{0,9})\.\d{2}$` (exactly two decimals, e.g. `"103.50"`); a JSON number for money is rejected with `400 AW_MONEY_FORMAT_INVALID`. Quantities: `numeric(10,2)` in SQL, strings matching `^(0|[1-9]\d{0,7})(\.\d{1,2})?$` in the API.
- **Rounding rules (SQL is the source of truth; `awMoney.js` mirrors them for fixtures):** `line_net = round(quantity * unit_price, 2) - discount_approved`; `line_vat = round(line_net * vat_rate, 2)`; `line_gross = line_net + line_vat`; proportional share `share = round(total * part / whole, 2)` and `remainder = total - share` (Postgres `round` is half away from zero; `awMoney.roundDiv` matches). VAT rate is snapshotted from `additional_work_catalog_state.vat_rate` (`numeric(5,4)`, default `0.15`).
- **Contractor payable rule:** `rule = 'net_of_vat_v1'` stored on every `contractor_payables` row: payable = amount collected from the customer **excluding VAT** (the sum of retained `line_net`), with `basis_gross` and `basis_vat` stored beside it. Contractor = the top-level team manager of the order's technician (`aw_contractor_for_technician`).
- **Time:** `timestamptz` for instants (`received_at`, `recorded_at`, `verified_at`), `date` for `value_date`, `supply_date`, `invoice_due_date`, `issue_date`; day boundaries and request-number years use `Asia/Riyadh`. Late-recording flag: `recorded_at - received_at > finance_settings.late_collection_minutes` (default `30`, decision 10).
- **Database security:** every new table `enable row level security` with no policies; `revoke all ... from public, anon, authenticated, service_role`; then explicit minimal grants to `service_role` only. Event, movement, allocation, file and log tables are `select, insert` only with a `before update or delete` trigger that raises `<table> is append-only`. State tables get `select, insert, update` (never `delete`) and a guard trigger that allows only defined transitions and `version = old.version + 1`. Every function `language plpgsql|sql security invoker set search_path = ''`, write commands `set lock_timeout = '3s'`; execute revoked from `public, anon, authenticated` and granted to `service_role`. No `security definer`.
- **Errors:** stable codes raised as the exception message: prefixes `AW_` (requests) and `FIN_` (money). Deterministic business conflicts use `errcode = 'PT409'` (never `40001`, see `supabase/migrations/20261116093000_project_business_conflicts_nonretryable.sql:1-11`); validation failures use `errcode = 'P0001'`. The Worker maps codes to HTTP; an unknown failure is `503 AW_V2_UNAVAILABLE` so the client retries with the same key.
- **Idempotency:** every `POST`/`PUT` requires an `Idempotency-Key` header (UUID v1-5); the Worker sends `p_idempotency_key` and `p_fingerprint` = SHA-256 hex of the canonical JSON `{command, params}`; the RPC calls `aw_idempotency_begin` (advisory lock + replay) and `aw_idempotency_finish` (stores the result in append-only `aw_command_log`). Same key + same fingerprint replays the stored result with `replayed: true`; same key + different fingerprint is `409 AW_IDEMPOTENCY_KEY_REUSED`. State changes also carry `expectedVersion` (`409 AW_VERSION_CONFLICT`).
- **Audit:** every command appends one `aw_request_events` or `finance_events` row **and** one `audit_logs` row (via `aw_audit`) in the same transaction, with actor, role, before/after snapshot and `workerRequestId`.
- **Request size limits:** JSON bodies ≤ 16 KiB (`AW_PAYLOAD_TOO_LARGE`, 413), at most 20 lines per request; proof uploads ≤ 10 MiB, `image/jpeg|image/png|image/webp|application/pdf` with a magic-byte check (`photoBytesMatchMimeType` pattern, `edge-api/src/services/additionalWorksService.js:256`); list reads ≤ 100 rows with keyset cursors; XLSX exports ≤ 5000 rows.
- **Rate limits:** `/api/technician/...` stays under the `technician` policy (`edge-api/src/modules/securityGateway.js:28`); every new XLSX export path is added to `EXCEL_RATE_LIMIT_PATHS` (`securityGateway.js:16-19`).
- **Roles:** `technician` (own orders; a top-level team manager also acts for direct members, `additional_work_actor_technician_ids`) submits, confirms customer price, collects, reports execution, requests cancellation, uploads refund proof. `accountant` performs every accounting write. `admin` is **read-only** except full cancellation (`aw_cancel_request`). `operations_manager` reads only a per-order summary. System owner (`admin` + active `system_authority_grants` row) maintains the company profile and finance settings. Role lists are matched exactly in the Worker because `requireRoles` lets `admin` through `operations_manager` routes (`edge-api/src/middleware/authRequest.js:133-146`).
- **Flags (all four `"false"` in `[vars]` and `[env.staging.vars]` until an owner approval):** `AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED`, `FINANCE_HTTP_ENABLED`, `FINANCE_WRITES_ENABLED`. Disabled responses: `503 AW_V2_DISABLED`, `503 AW_V2_WRITES_DISABLED`, `503 FINANCE_DISABLED`, `503 FINANCE_WRITES_DISABLED`. The Staging gate fails if any of them is `"true"` in Production `[vars]`.
- **Company identity:** «شركة التركيب المحترف السريع / Altarkib Almuharif Alsarie Company» is entered by the system owner on `/admin/finance-settings` into `finance_supplier_profiles`; **never seeded** in a migration. The 15 catalog items are entered on the existing catalog screen; **never seeded** (a single `[E2E]` catalog item exists only in the Staging E2E seed).
- **Migrations:** placeholders `20261209…` below; the quality plan reserved `20261208090000`–`20261208102000`. At each PR, restamp the files to sort after the newest migration on `origin/main` (keep their relative order) and update the static tests that name them.
- **UI:** tokens only (`frontend/src/styles/tokens.css`); every finance screen sits under `data-section="finance"` (accent `--sec-finance`, `tokens.css:58,141,178,218,234`); no font size under 13 px (`var(--text-xs)`); `frontend/src/styles/visualGuard.test.js` passes with **no new allowlist entries**; amounts use Latin digits, `font-variant-numeric: tabular-nums` and «ر.س»; status uses `--ok-*`, `--warn-*`, `--bad-*`, `--info-*` with explicit text.
- **Operations:** no Production deploy, migration, flag change or database write without the owner's explicit approval for that exact action. Staging remote steps (migrations, flags, deploy) also need owner approval at the time. Never read `.env` files; Staging requests use `curl -H @/home/bob/.config/rentit/staging-smoke-window.header`.
- **Tooling (npm/npx are not on PATH):** Worker tests `cd edge-api && node --test test/*.test.js`; Worker lint `cd edge-api && node_modules/.bin/eslint "src/**/*.js" "scripts/**/*.mjs"`; Staging gate `cd edge-api && node ./scripts/validate-staging-config.mjs`; Worker dry-run `cd edge-api && node ./scripts/validate-staging-config.mjs && node_modules/.bin/wrangler deploy --config wrangler.toml --dry-run --env staging`. Frontend tests `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2`; frontend lint `cd frontend && node_modules/.bin/eslint "src/**/*.{js,jsx}"`; frontend Worker tests `cd frontend && node --test cloudflare/*.test.mjs`; frontend build `cd frontend && node ../scripts/generate-excel-import-asset.mjs && node scripts/prepare-pdf-assets.mjs && NODE_OPTIONS=--max-old-space-size=3072 GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false node_modules/.bin/react-scripts build && node scripts/harden-build.mjs`; frontend Staging gate `cd frontend && node scripts/validate-staging-config.mjs`; Staging build verify `cd frontend && node ../scripts/generate-excel-import-asset.mjs && node scripts/prepare-pdf-assets.mjs && REACT_APP_SUPABASE_URL=https://vujcasxqmzltfmstijwu.supabase.co REACT_APP_LICENSE_API_ORIGIN= NODE_OPTIONS=--max-old-space-size=3072 GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false node_modules/.bin/react-scripts build && node scripts/harden-build.mjs && node scripts/validate-staging-build.mjs`. SQL checks run only against the local stack through `supabase/tests/run_aw_finance_checks.sh` (refuses any container other than `supabase_db_rentit`).
- **Commits:** explicit paths only (never `git add -A`); every message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work in a worktree from `origin/main`; never commit the owner's uncommitted files in `/home/bob/rentit`.

---

## Rulings on spec/plan conflicts (made while writing this plan)

1. **Allocation target.** The technical plan allocates bank money to `tax_documents`; 12أ removes tax documents. Allocations, credit balances and «paid» status target `aw_external_invoices` rows (kind `invoice`), and external credit notes act as allocation sources.
2. **Financial close.** 12أ blocks close until the external reference exists. «Closed» is defined as: one external invoice recorded; invoices minus credit notes equal the request's final gross to the halala; individual receipt verified and every refund executed; company invoice fully allocated. Contractor payout is **not** a close prerequisite (spec: payout timing is the accountant's decision).
3. **Line and partial-quantity cancellation** are recorded through the execution report (executed quantity + shortfall reason) and settled in the accountant's execution review; the refund amount is computed in SQL and approved in that review, and executed separately (spec: approval separate from execution).
4. **Post-invoice quantity correction** (spec «تخفيض قيمة فاتورة شركة») applies to company requests only; RentIT computes the correction (`aw_quantity_corrections`) and the accountant records the external credit note against it.
5. **Customer delivery of documents (decision 13 vs. 12أ scope).** 12أ adopts decision 13 (WhatsApp template with a short-lived link to the receipt) but its phase-1 scope list («أثر ذلك على ترتيب التنفيذ») does not include delivery, and the template needs Meta approval outside the codebase. Ruling: phase 1 ships the downloadable «إيصال استلام» PDF for v2 requests (stating «الفاتورة الضريبية تصدر من نظام الفوترة المعتمد») that the technician can share; the templated WhatsApp link is an operational follow-up once Meta approves the template text. Company invoice delivery stays in the external system; RentIT stores the account's default channel/recipient and a per-invoice `delivered_to`.
6. **Accountant alerts.** Decision 18 says accounting owns the next `create_operational_notification` body; PR 6 adds `accountant` to its role list behind a body-fingerprint guard, so the quality plan builds on it.
7. **Payout second confirmation (decision 12).** With two or more active accountants the confirmer must differ from the creator; with one, batches whose transfer exceeds `finance_settings.payout_owner_threshold` (default `0.00`, so every batch until the owner raises it) need the system owner's confirmation. This is the only accounting write an `admin` may perform besides full cancellation, and only as system owner.
8. **Catalog writes after cut-over.** The catalog is reused by v2, so `PUT /api/accounting/additional-works/catalog` stays writable when either `ADDITIONAL_WORKS_WRITES_ENABLED` or `AW_V2_WRITES_ENABLED` is `"true"`; every other November write is refused with `409 ADDITIONAL_WORKS_LEGACY_READ_ONLY` once `AW_V2_WRITES_ENABLED` is `"true"`.
9. **Idempotency storage.** Instead of per-table `(actor, key)` columns, one append-only `aw_command_log` serves every command (same semantics, one tested code path).
10. **Issuance-deadline alerts.** The spec's statutory issuance deadline (15th of the following month) governs the external system's invoice. RentIT alerts the accountant once when a request enters «بانتظار فاتورة خارجية» (Task 37) instead of running a deadline clock for a document it does not issue.
11. **Monthly VAT summary and tax-document invariants** (technical plan 9.5) are excluded: VAT returns come from the external billing system, and the ICV/PIH invariants have no tables in phase 1. The remaining invariants (custody, allocations, refunds, payable basis, closed references) run as a report and nightly in the cron sweep (Task 38).
12. **Buyer snapshot on the invoice** (spec, buyer section) belongs to the external invoice; RentIT keeps the buyer on the request (`customer_account_id`, `branch_id`) and the execution site snapshot (`execution_site`).

## Operational follow-ups (not tasks)

- The CR and VAT PDFs on `trkeebpro.app` (`frontend/public/documents/CR-HASHIM.pdf`, `VAT-HASHIM.PDF`) carry the old name; the owner must supply current certificates before they are replaced. Confirm the taxpayer name in the ZATCA record.
- The owner or chartered accountant enters the company profile (`/admin/finance-settings`) and the 15 catalog items before any Production enablement.
- Read-only inventory of November requests since 2026-11-22 and their external invoice references (separate approval).
- Meta-approved WhatsApp template for sending the v2 receipt link (ruling 5).
- Retention period under article 66 and R2 retention lock for proof files (decision 14).

---

## File Structure

### Database (`supabase/`)

| File | Responsibility |
|---|---|
| `migrations/20261209090000_aw_finance_parties.sql` | Company profile versions, finance settings, customer accounts/branches/events, proof files, command log, finance events |
| `migrations/20261209091000_aw_requests.sql` | `aw_requests`, lines, pricing decisions, company approvals, execution reports, quantity corrections, external invoices, request events, guards |
| `migrations/20261209092000_aw_finance_ledger.sql` | Bank transactions, receipts, allocations, refunds, custody, remittances, payables (+ adjustments), payout batches/items, receivables/offsets |
| `migrations/20261209093000_aw_helpers.sql` | Money parsing, line math, share, contractor lookup, idempotency, audit, event, snapshot helpers |
| `migrations/20261209093500_fin_party_commands.sql` | Company profile, settings, customer accounts/branches, proof file metadata |
| `migrations/20261209094000_aw_pricing_commands.sql` | Submit (incl. increase), customer confirmation, pricing decision |
| `migrations/20261209094500_aw_buyer_commands.sql` | Buyer assignment, company approval, technician cancellation request |
| `migrations/20261209095000_fin_collection_commands.sql` | Contractor collection, bank transactions, direct transfer, remittance match |
| `migrations/20261209095500_fin_settlement_commands.sql` | Reduction settlement helper, full cancellation, refund proof/verify/execute |
| `migrations/20261209100000_aw_execution_commands.sql` | Execution report and review |
| `migrations/20261209100500_aw_billing_commands.sql` | External invoices, allocations, credit-balance refunds, quantity corrections, close |
| `migrations/20261209101000_fin_payout_commands.sql` | Payout batches, transfer confirmation, cancellation, installation offsets |
| `migrations/20261209101500_aw_finance_reads.sql` | Queues, request detail, statements, reconciliation, invariants, summaries |
| `migrations/20261209110000_aw_accountant_alerts.sql` | `accountant` in `create_operational_notification`, `finance_alert_claims`, alert claim RPC |
| `tests/run_aw_finance_checks.sh` | Local-only runner: applies the new migrations in one rolled-back transaction |
| `tests/aw_finance_schema.sql`, `tests/aw_finance_commands.sql` | Behavioural checks (guards, commands, spec acceptance tables R1–R3) |
| `tests/aw_finance_concurrency.sh`, `tests/aw_finance_concurrency_setup.sql` | Two real sessions against the local container for race checks |
| `tests/aw_finance_alerts.sql` | Accountant alert claims and the notification role change |

### Worker (`edge-api/`)

| File | Responsibility |
|---|---|
| `src/services/awMoney.js` | BigInt halala parsing/formatting and the SQL rounding mirror |
| `src/services/awV2Common.js` | Errors, code→HTTP map, flag/role access, bounded JSON, validators, fingerprint |
| `src/services/awV2TechnicianRoutes.js` | Technician routes |
| `src/services/awV2AccountingRoutes.js` | Accountant/admin/OM routes on `aw_requests` |
| `src/services/financeRoutes.js` | Customers, bank, allocations, refunds, payouts, receivables, files, supplier settings |
| `src/services/awFinanceReports.js` | Statement/reconciliation reads and XLSX |
| `src/services/awV2Receipt.js` | «إيصال استلام» PDF from a stored request snapshot |
| `src/services/awV2Service.js` | Composes the route modules into one dependency |
| `src/services/awV2Normalizers.js` | Request-body normalizers shared by the route modules |
| `src/services/awFinanceAlerts.js` | Cron sweep: accountant alert claims and nightly invariants |
| `src/db/awFinanceRpc.js` | Adapter method → RPC name and named arguments |
| `src/db/supabaseAdapter.js` | `awV2` and `finance` RPC boundaries |
| `test/fixtures/aw-finance-scenarios.json` | Spec acceptance tables as data |
| `test/awMoney.test.js`, `test/awFinanceScenarios.test.js`, `test/awV2*.test.js`, `test/financeRoutes.test.js`, `test/awFinanceMigrations.test.js`, `test/awV2Flags.test.js` | Unit/contract tests |

### Frontend (`frontend/src/`)

| File | Responsibility |
|---|---|
| `repositories/awV2Repository.js`, `repositories/financeRepository.js` | API clients (Idempotency-Key per call) |
| `utils/awMoneyText.js` | String/BigInt money helpers for display and sums |
| `utils/awV2.js` | Status, next-action and error texts (ar/en) |
| `hooks/useAwStatus.js` | Reads `/api/aw/status` once per session |
| `components/awV2/AwRequestForm.jsx`, `AwNextActionCard.jsx`, `AwRequestDetail.jsx`, `AwCustodyPanel.jsx`, `AwV2.css` | Technician screens |
| `pages/FinanceWorkspace.jsx` | Accountant/admin shell with views |
| `components/awFinance/AwQueues.jsx`, `AwRequestFile.jsx`, `CustomerAccounts.jsx`, `BankReconciliation.jsx`, `ContractorSettlement.jsx`, `FinanceReports.jsx`, `AwFinance.css` | Accountant screens |
| `pages/FinanceSettingsPage.jsx` | System-owner company profile and settings |
| `components/awFinance/AwOrderFinanceSummary.jsx` | Operations-manager read-only chip on the order page |

### Staging E2E

| File | Responsibility |
|---|---|
| `scripts/seed-staging-e2e.mjs` | `[E2E]` accountant account, AW order, catalog item, company account |
| `tests/staging-aw-v2-readonly.spec.js` | Read-only checks |
| `tests/staging-aw-v2-individual.spec.js`, `tests/staging-aw-v2-discount.spec.js`, `tests/staging-aw-v2-company.spec.js`, `tests/staging-aw-v2-cancel-after-payout.spec.js` | Mutating flows on `[E2E]` data only |
| `tests/aw-v2-e2e-helpers.js` | Sign-in, API, fixture lookup and BigInt share helpers for the specs |

---

## PR map

| PR | Title | Tasks | Releasable to Staging as |
|---|---|---|---|
| 1 | Accounting schema | 1–4 (4) | Migrations only; no caller |
| 2 | Accounting commands and reads | 5–15 (11) | Migrations only; RPCs unused until PR 3 |
| 3 | Worker routes behind flags | 16–25 (10) | Worker deploy with all four flags `"false"` |
| 4 | Technician screens | 26–29 (4) | Frontend deploy; v2 UI hidden while `/api/aw/status` reports off |
| 5 | Accountant, admin, owner and operations screens | 30–36 (7) | Frontend deploy; fixes `/admin/accounting` |
| 6 | Accountant alerts | 37–39 (3) | Migration + Worker cron; inert while flags off |
| 7 | Staging E2E, enablement and cut-over readiness | 40–42 (3) | Seed + Playwright; Staging flags on with owner approval |

Order inside every PR: migrations, then Worker, then frontend. PR *n+1* starts from `origin/main` after PR *n* is merged.

---
## PR 1 — Accounting schema

Branch `feat/aw-finance-schema`. Tables, constraints, guards and grants only. No function in this PR is callable by the Worker.

### Task 1: Parties, settings, proof files and command log

**Files:**
- Create: `supabase/migrations/20261209090000_aw_finance_parties.sql`
- Create: `edge-api/test/awFinanceMigrations.test.js`

**Interfaces:**
- Consumes: `public.users(id)`, `public.audit_logs` (`supabase/migrations/20260612000000_audit_logs.sql:3-20`).
- Produces tables: `finance_supplier_profiles`, `finance_settings` (singleton row `id = true`), `customer_accounts`, `customer_account_branches`, `customer_account_events`, `finance_files`, `aw_command_log`, `finance_events`; trigger function `public.guard_aw_finance_append_only()`.

- [ ] **Step 1: Write the failing static test**

```js
// edge-api/test/awFinanceMigrations.test.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
export const PARTIES = "20261209090000_aw_finance_parties.sql";

const PARTY_TABLES = [
  "finance_supplier_profiles", "finance_settings", "customer_accounts", "customer_account_branches",
  "customer_account_events", "finance_files", "aw_command_log", "finance_events",
];

test("parties: RLS on, no browser grants, no security definer, no seed of the company", async () => {
  const sql = await migration(PARTIES);
  for (const table of PARTY_TABLES) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"), table);
  }
  assert.match(sql, /from public, anon, authenticated, service_role;/i);
  assert.doesNotMatch(sql, /to (anon|authenticated)\b/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.doesNotMatch(sql, /insert into public\.finance_supplier_profiles/i, "company identity is entered by the system owner");
  assert.doesNotMatch(sql, /التركيب المحترف|Altarkib/i);
  assert.ok(sql.includes("vat_number text not null check (vat_number ~ '^3[0-9]{13}3$')"), "company VAT number format");
});

test("parties: append-only tables have no update/delete grant and a guard trigger", async () => {
  const sql = await migration(PARTIES);
  for (const table of ["finance_supplier_profiles", "customer_account_events", "finance_files", "aw_command_log", "finance_events"]) {
    assert.match(sql, new RegExp(`grant select, insert on public\\.${table} to service_role`), table);
    assert.match(sql, new RegExp(`before update or delete on public\\.${table}`), table);
  }
  assert.match(sql, /unique \(actor_user_id, idempotency_key\)/);
  assert.match(sql, /payout_owner_threshold numeric\(12,2\) not null default 0/);
  assert.match(sql, /late_collection_minutes integer not null default 30/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js`
Expected: FAIL with `ENOENT ... 20261209090000_aw_finance_parties.sql`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209090000_aw_finance_parties.sql
-- Additional works accounting, phase 1 (docs/superpowers/plans/2026-12-09-accounting-phase1-implementation.md, Task 1).
-- Company profile versions, finance settings, customer accounts, proof files, idempotency log
-- and finance events. No tax documents (owner decision 15). The company identity is entered by
-- the system owner from /admin/finance-settings; nothing is seeded here.

create or replace function public.guard_aw_finance_append_only()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'P0001';
end;
$$;

-- Company (seller) profile: every change is a new version; the latest version is current.
create table public.finance_supplier_profiles (
  id bigint generated always as identity primary key,
  version integer not null unique check (version >= 1),
  legal_name_ar text not null check (length(btrim(legal_name_ar)) between 2 and 300),
  legal_name_en text not null check (length(btrim(legal_name_en)) between 2 and 300),
  brand_name_ar text not null default '' check (length(brand_name_ar) <= 120),
  vat_number text not null check (vat_number ~ '^3[0-9]{13}3$'),
  cr_number text not null check (cr_number ~ '^[0-9]{10}$'),
  address_line text not null check (length(btrim(address_line)) between 3 and 300),
  city text not null check (length(btrim(city)) between 2 and 120),
  postal_code text not null default '' check (postal_code = '' or postal_code ~ '^[0-9]{5}$'),
  phone text not null default '' check (length(phone) <= 40),
  email text not null default '' check (length(email) <= 200),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.finance_settings (
  id boolean primary key default true check (id),
  -- Decision 12: with a single active accountant, payout batches above this amount need the
  -- system owner's confirmation. 0.00 means every batch until the owner raises it.
  payout_owner_threshold numeric(12,2) not null default 0 check (payout_owner_threshold >= 0),
  -- Decision 10: minutes between received_at and recorded_at before a collection is flagged late.
  late_collection_minutes integer not null default 30 check (late_collection_minutes between 1 and 1440),
  version integer not null default 1 check (version >= 1),
  updated_by_user_id bigint references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);
insert into public.finance_settings (id) values (true);

-- One account per legal entity (spec, buyer section). Entities sharing a VAT group keep separate
-- accounts; VAT number + CR distinguish them (decision 6); ambiguity is status needs_review.
create table public.customer_accounts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('individual', 'company')),
  legal_name text not null check (length(btrim(legal_name)) between 2 and 300),
  legal_name_en text not null default '' check (length(legal_name_en) <= 300),
  vat_status text not null check (vat_status in ('registered', 'not_registered', 'unknown')),
  vat_number text check (vat_number ~ '^3[0-9]{13}3$'),
  cr_number text check (cr_number ~ '^[0-9]{10}$'),
  tax_group_vat_number text check (tax_group_vat_number ~ '^3[0-9]{13}3$'),
  address jsonb not null default '{}'::jsonb check (jsonb_typeof(address) = 'object'),
  phone text not null default '' check (length(phone) <= 40),
  invoice_channel text check (invoice_channel in ('email', 'whatsapp', 'other')),
  invoice_recipient text not null default '' check (length(invoice_recipient) <= 300),
  payment_terms_days integer check (payment_terms_days between 0 and 365),
  status text not null default 'active' check (status in ('active', 'inactive', 'needs_review')),
  version integer not null default 1 check (version >= 1),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_accounts_company_billing check (kind = 'individual' or address <> '{}'::jsonb),
  constraint customer_accounts_registered_vat check (vat_status <> 'registered' or vat_number is not null)
);
create unique index customer_accounts_entity_once on public.customer_accounts (vat_number, cr_number)
  where vat_number is not null;
create index customer_accounts_name_idx on public.customer_accounts (lower(legal_name), id);

create table public.customer_account_branches (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 200),
  address jsonb not null default '{}'::jsonb check (jsonb_typeof(address) = 'object'),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (customer_account_id, name)
);

create table public.customer_account_events (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  action text not null check (action in ('created', 'updated', 'branch_created', 'branch_updated')),
  before_state jsonb,
  after_state jsonb not null,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null,
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);
create index customer_account_events_account_idx on public.customer_account_events (customer_account_id, id desc);

-- Proofs: company approval, bank transfer, refund, installation offset. Private R2 objects.
create table public.finance_files (
  id bigint generated always as identity primary key,
  purpose text not null check (purpose in ('company_approval', 'bank_proof', 'refund_proof', 'offset_proof')),
  object_key text not null unique check (object_key ~ '^finance/[a-z_]+/[0-9]+/[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png|webp|pdf)$'),
  file_name text not null check (length(file_name) between 1 and 200),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- One idempotency record per (actor, key) for every accounting command.
create table public.aw_command_log (
  id bigint generated always as identity primary key,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  idempotency_key uuid not null,
  command text not null check (command ~ '^[a-z_]{3,64}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default now(),
  unique (actor_user_id, idempotency_key)
);

-- Events for money entities that do not belong to one request row (bank, batches, accounts).
create table public.finance_events (
  id bigint generated always as identity primary key,
  entity_type text not null check (entity_type in (
    'supplier_profile', 'finance_settings', 'bank_transaction', 'receipt', 'allocation_group', 'refund',
    'remittance', 'payable', 'payout_batch', 'receivable', 'file')),
  entity_id bigint not null,
  request_id bigint,
  action text not null check (length(action) between 3 and 64),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);
create index finance_events_entity_idx on public.finance_events (entity_type, entity_id, id desc);
create index finance_events_request_idx on public.finance_events (request_id, id desc) where request_id is not null;

create trigger finance_supplier_profiles_append_only before update or delete on public.finance_supplier_profiles
  for each row execute function public.guard_aw_finance_append_only();
create trigger customer_account_events_append_only before update or delete on public.customer_account_events
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_files_append_only before update or delete on public.finance_files
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_command_log_append_only before update or delete on public.aw_command_log
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_events_append_only before update or delete on public.finance_events
  for each row execute function public.guard_aw_finance_append_only();

-- Versioned state rows: version advances by exactly one on every update.
create or replace function public.guard_aw_versioned_row()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception '% rows are never deleted', tg_table_name using errcode = 'P0001';
  end if;
  if new.version <> old.version + 1 then
    raise exception '% version must advance by exactly one', tg_table_name using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id then
    raise exception '% id is immutable', tg_table_name using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger finance_settings_versioned before update or delete on public.finance_settings
  for each row execute function public.guard_aw_versioned_row();
create trigger customer_accounts_versioned before update or delete on public.customer_accounts
  for each row execute function public.guard_aw_versioned_row();
create trigger customer_account_branches_no_delete before delete on public.customer_account_branches
  for each row execute function public.guard_aw_finance_append_only();

alter table public.finance_supplier_profiles enable row level security;
alter table public.finance_settings enable row level security;
alter table public.customer_accounts enable row level security;
alter table public.customer_account_branches enable row level security;
alter table public.customer_account_events enable row level security;
alter table public.finance_files enable row level security;
alter table public.aw_command_log enable row level security;
alter table public.finance_events enable row level security;

revoke all on
  public.finance_supplier_profiles, public.finance_settings, public.customer_accounts,
  public.customer_account_branches, public.customer_account_events, public.finance_files,
  public.aw_command_log, public.finance_events
from public, anon, authenticated, service_role;

grant select, insert on public.finance_supplier_profiles to service_role;
grant select, update on public.finance_settings to service_role;
grant select, insert, update on public.customer_accounts to service_role;
grant select, insert, update on public.customer_account_branches to service_role;
grant select, insert on public.customer_account_events to service_role;
grant select, insert on public.finance_files to service_role;
grant select, insert on public.aw_command_log to service_role;
grant select, insert on public.finance_events to service_role;
grant usage, select on sequence
  public.finance_supplier_profiles_id_seq, public.customer_accounts_id_seq,
  public.customer_account_branches_id_seq, public.customer_account_events_id_seq,
  public.finance_files_id_seq, public.aw_command_log_id_seq, public.finance_events_id_seq
to service_role;

do $$
begin
  revoke all on function public.guard_aw_finance_append_only() from public, anon, authenticated;
  revoke all on function public.guard_aw_versioned_row() from public, anon, authenticated;
end;
$$;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209090000_aw_finance_parties.sql edge-api/test/awFinanceMigrations.test.js
git commit -m "feat(aw-finance): parties, settings, proof files and command log schema

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: Requests, lines, decisions, external invoice references

**Files:**
- Create: `supabase/migrations/20261209091000_aw_requests.sql`
- Modify: `edge-api/test/awFinanceMigrations.test.js` (append tests)

**Interfaces:**
- Consumes: Task 1 (`guard_aw_finance_append_only`, `customer_accounts`, `customer_account_branches`, `finance_files`); `public.service_orders(id)`, `public.technicians(id)`, `public.additional_work_catalog_items(id)` (`supabase/migrations/20261111130000_additional_works_foundation.sql:42-60`).
- Produces: `aw_requests`, `aw_request_number_seq`, `aw_request_lines`, `aw_pricing_decisions`, `aw_company_approvals`, `aw_execution_reports`, `aw_quantity_corrections`, `aw_external_invoices`, `aw_request_events`; guard functions `guard_aw_request_transition()`, `guard_aw_request_line()`.
- Status vocabulary used by every later task: `pricing_pending`, `awaiting_customer_confirmation`, `awaiting_payment`, `awaiting_company_approval`, `ready_to_execute`, `execution_reported`, `execution_approved`, `closed`, `canceled_before_payment`, `cancellation_pending_refund`, `canceled_refunded`.

- [ ] **Step 1: Append the failing static test**

```js
// edge-api/test/awFinanceMigrations.test.js (append)
export const REQUESTS = "20261209091000_aw_requests.sql";

test("requests: the technician cannot hold a price column and statuses are closed", async () => {
  const sql = await migration(REQUESTS);
  for (const table of ["aw_requests", "aw_request_lines", "aw_pricing_decisions", "aw_company_approvals",
    "aw_execution_reports", "aw_quantity_corrections", "aw_external_invoices", "aw_request_events"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"), table);
  }
  assert.match(sql, /'pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval',\s*'ready_to_execute', 'execution_reported', 'execution_approved', 'closed',\s*'canceled_before_payment', 'cancellation_pending_refund', 'canceled_refunded'/);
  assert.match(sql, /pricing_kind in \('list', 'custom'\)/);
  assert.match(sql, /discount_status in \('none', 'pending', 'approved', 'rejected'\)/);
  assert.match(sql, /AW_PRICE_LOCKED/);
  assert.match(sql, /kind in \('invoice', 'credit_note'\)/);
  assert.match(sql, /aw_requests_one_open_root_per_order/);
  assert.match(sql, /line_gross = line_net \+ line_vat/);
  assert.doesNotMatch(sql, /tax_document|zatca|icv|qr_payload/i);
});

test("requests: transition table matches the plan", async () => {
  const sql = await migration(REQUESTS);
  for (const pair of [
    "pricing_pending>awaiting_customer_confirmation", "pricing_pending>awaiting_payment",
    "pricing_pending>awaiting_company_approval", "awaiting_customer_confirmation>awaiting_payment",
    "awaiting_customer_confirmation>awaiting_company_approval", "awaiting_payment>ready_to_execute",
    "awaiting_company_approval>ready_to_execute", "ready_to_execute>execution_reported",
    "execution_reported>execution_approved", "execution_reported>ready_to_execute", "execution_approved>closed",
    "ready_to_execute>cancellation_pending_refund", "cancellation_pending_refund>canceled_refunded",
  ]) assert.match(sql, new RegExp(`'${pair}'`), pair);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js`
Expected: FAIL with `ENOENT ... 20261209091000_aw_requests.sql`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209091000_aw_requests.sql
-- Additional works v2 requests (owner spec 2026-12-03). November tables stay as they are and
-- become read-only after cut-over (technical plan 12أ, decision 1).

create sequence public.aw_request_number_seq;

create table public.aw_requests (
  id bigint generated always as identity primary key,
  request_number text not null unique check (request_number ~ '^AWR-[0-9]{4}-[0-9]{6,}$'),
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  technician_id bigint not null references public.technicians(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  submitted_by_user_id bigint not null references public.users(id) on delete restrict,
  parent_request_id bigint references public.aw_requests(id) on delete restrict,
  buyer_kind text not null check (buyer_kind in ('individual', 'company')),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  branch_id bigint references public.customer_account_branches(id) on delete restrict,
  execution_site jsonb not null check (jsonb_typeof(execution_site) = 'object'),
  status text not null check (status in (
    'pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval',
    'ready_to_execute', 'execution_reported', 'execution_approved', 'closed',
    'canceled_before_payment', 'cancellation_pending_refund', 'canceled_refunded')),
  version integer not null default 1 check (version >= 1),
  catalog_version integer not null check (catalog_version >= 1),
  vat_rate numeric(5,4) not null check (vat_rate >= 0 and vat_rate < 1),
  -- Ordered basis after approved discounts and custom prices (what the customer pays up front).
  net_total numeric(12,2) not null check (net_total >= 0),
  vat_total numeric(12,2) not null check (vat_total >= 0),
  gross_total numeric(12,2) not null check (gross_total >= 0),
  -- Final basis after execution review, refunds and corrections (what the external invoices must equal).
  final_net_total numeric(12,2) check (final_net_total >= 0),
  final_vat_total numeric(12,2) check (final_vat_total >= 0),
  final_gross_total numeric(12,2) check (final_gross_total >= 0),
  customer_confirmed_at timestamptz,
  price_locked_at timestamptz,
  cancellation_requested_at timestamptz,
  cancellation_request_reason text not null default '' check (length(cancellation_request_reason) <= 1000),
  cancel_reason text not null default '' check (length(cancel_reason) <= 1000),
  supply_date date,
  invoice_due_date date,
  closed_at timestamptz,
  closed_by_user_id bigint references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aw_requests_gross check (gross_total = net_total + vat_total),
  constraint aw_requests_final_gross check (
    final_gross_total is null or (final_net_total is not null and final_vat_total is not null
      and final_gross_total = final_net_total + final_vat_total)),
  constraint aw_requests_company_account check (
    buyer_kind = 'individual' or customer_account_id is not null
    or status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval', 'canceled_before_payment')),
  constraint aw_requests_branch_needs_account check (branch_id is null or customer_account_id is not null),
  constraint aw_requests_locked_when_paid check (
    status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'canceled_before_payment')
    or price_locked_at is not null),
  constraint aw_requests_closed_fields check ((status = 'closed') = (closed_at is not null and closed_by_user_id is not null))
);
create unique index aw_requests_one_open_root_per_order on public.aw_requests (service_order_id)
  where parent_request_id is null and status not in ('closed', 'canceled_before_payment', 'canceled_refunded');
create index aw_requests_status_idx on public.aw_requests (status, id desc);
create index aw_requests_contractor_idx on public.aw_requests (contractor_technician_id, id desc);
create index aw_requests_technician_idx on public.aw_requests (technician_id, id desc);
create index aw_requests_account_idx on public.aw_requests (customer_account_id, id desc) where customer_account_id is not null;
create index aw_requests_parent_idx on public.aw_requests (parent_request_id) where parent_request_id is not null;

create table public.aw_request_lines (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  line_no smallint not null check (line_no between 1 and 20),
  catalog_item_id bigint references public.additional_work_catalog_items(id) on delete restrict,
  label_ar text not null check (length(btrim(label_ar)) between 1 and 300),
  label_en text not null default '' check (length(label_en) <= 300),
  unit_ar text not null check (length(btrim(unit_ar)) between 1 and 60),
  unit_en text not null default '' check (length(unit_en) <= 60),
  pricing_kind text not null check (pricing_kind in ('list', 'custom')),
  list_unit_price numeric(12,2) check (list_unit_price >= 0),     -- snapshot of the catalog price (VAT-exclusive)
  custom_unit_price numeric(12,2) check (custom_unit_price >= 0), -- set by the accountant only
  ordered_quantity numeric(10,2) not null check (ordered_quantity > 0),
  executed_quantity numeric(10,2) check (executed_quantity >= 0),
  canceled_quantity numeric(10,2) not null default 0 check (canceled_quantity >= 0),
  corrected_quantity numeric(10,2) not null default 0 check (corrected_quantity >= 0),
  shortfall_reason text not null default '' check (length(shortfall_reason) <= 500),
  discount_requested numeric(12,2) not null default 0 check (discount_requested >= 0),
  discount_reason text not null default '' check (length(discount_reason) <= 500),
  discount_status text not null default 'none' check (discount_status in ('none', 'pending', 'approved', 'rejected')),
  discount_approved numeric(12,2) not null default 0 check (discount_approved >= 0),
  vat_rate numeric(5,4) not null check (vat_rate >= 0 and vat_rate < 1),
  line_net numeric(12,2) not null check (line_net >= 0),
  line_vat numeric(12,2) not null check (line_vat >= 0),
  line_gross numeric(12,2) not null check (line_gross >= 0),
  unique (request_id, line_no),
  constraint aw_request_lines_pricing check (
    (pricing_kind = 'list' and catalog_item_id is not null and list_unit_price is not null and custom_unit_price is null)
    or (pricing_kind = 'custom' and catalog_item_id is null and list_unit_price is null)),
  constraint aw_request_lines_discount_requested check (
    (discount_status = 'none') = (discount_requested = 0) and (discount_requested = 0 or length(btrim(discount_reason)) > 0)),
  constraint aw_request_lines_discount_approved check (
    (discount_status = 'approved' and discount_approved = discount_requested) or (discount_status <> 'approved' and discount_approved = 0)),
  constraint aw_request_lines_discount_cap check (
    discount_requested <= round(ordered_quantity * coalesce(list_unit_price, custom_unit_price, 0), 2)),
  constraint aw_request_lines_gross check (line_gross = line_net + line_vat),
  constraint aw_request_lines_quantities check (
    executed_quantity is null or executed_quantity + canceled_quantity = ordered_quantity),
  constraint aw_request_lines_correction check (corrected_quantity <= coalesce(executed_quantity, 0)),
  constraint aw_request_lines_shortfall check (canceled_quantity = 0 or length(btrim(shortfall_reason)) > 0)
);
create index aw_request_lines_catalog_idx on public.aw_request_lines (catalog_item_id) where catalog_item_id is not null;

create table public.aw_pricing_decisions (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  line_id bigint not null references public.aw_request_lines(id) on delete restrict,
  decision text not null check (decision in ('discount_approved', 'discount_rejected', 'custom_priced')),
  amount numeric(12,2) not null check (amount >= 0),
  note text not null default '' check (length(note) <= 1000),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index aw_pricing_decisions_request_idx on public.aw_pricing_decisions (request_id, id);

create table public.aw_company_approvals (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.aw_requests(id) on delete restrict,
  representative_name text not null check (length(btrim(representative_name)) between 2 and 200),
  approved_gross numeric(12,2) not null check (approved_gross > 0),
  reference text not null check (length(btrim(reference)) between 2 and 200),
  evidence_file_id bigint references public.finance_files(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  confirmed_at timestamptz not null default now()
);

create table public.aw_execution_reports (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  report_no smallint not null check (report_no >= 1),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  reported_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (request_id, report_no)
);

create table public.aw_quantity_corrections (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 20),
  net_amount numeric(12,2) not null check (net_amount >= 0),
  vat_amount numeric(12,2) not null check (vat_amount >= 0),
  gross_amount numeric(12,2) not null check (gross_amount > 0 and gross_amount = net_amount + vat_amount),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index aw_quantity_corrections_request_idx on public.aw_quantity_corrections (request_id, id);

-- External invoice references (decision 15). RentIT records, never issues.
create table public.aw_external_invoices (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  kind text not null check (kind in ('invoice', 'credit_note')),
  number text not null check (length(btrim(number)) between 1 and 60),
  issue_date date not null,
  gross_amount numeric(12,2) not null check (gross_amount > 0),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  receipt_id bigint,                -- FK added in 20261209092000 (receipts table)
  refund_id bigint,                 -- FK added in 20261209092000 (refunds table)
  correction_id bigint unique references public.aw_quantity_corrections(id) on delete restrict,
  original_invoice_id bigint references public.aw_external_invoices(id) on delete restrict,
  delivered_to text not null default '' check (length(delivered_to) <= 300),
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  recorded_at timestamptz not null default now(),
  unique (kind, number),
  constraint aw_external_invoices_credit_links check (
    (kind = 'invoice' and original_invoice_id is null and correction_id is null and refund_id is null)
    or (kind = 'credit_note' and original_invoice_id is not null and ((correction_id is null) <> (refund_id is null))))
);
create unique index aw_external_invoices_one_invoice_per_request on public.aw_external_invoices (request_id)
  where kind = 'invoice';
create unique index aw_external_invoices_one_note_per_refund on public.aw_external_invoices (refund_id)
  where refund_id is not null;
create index aw_external_invoices_account_idx on public.aw_external_invoices (customer_account_id, id)
  where customer_account_id is not null;

create table public.aw_request_events (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  action text not null check (length(action) between 3 and 64),
  from_status text,
  to_status text,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null,
  note text not null default '' check (length(note) <= 1000),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);
create index aw_request_events_request_idx on public.aw_request_events (request_id, id);

-- Guards ---------------------------------------------------------------------

create or replace function public.guard_aw_request_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  allowed constant text[] := array[
    'pricing_pending>awaiting_customer_confirmation', 'pricing_pending>awaiting_payment',
    'pricing_pending>awaiting_company_approval', 'pricing_pending>canceled_before_payment',
    'awaiting_customer_confirmation>awaiting_payment', 'awaiting_customer_confirmation>awaiting_company_approval',
    'awaiting_customer_confirmation>canceled_before_payment',
    'awaiting_payment>ready_to_execute', 'awaiting_payment>canceled_before_payment',
    'awaiting_company_approval>ready_to_execute', 'awaiting_company_approval>canceled_before_payment',
    'ready_to_execute>execution_reported', 'ready_to_execute>cancellation_pending_refund',
    'ready_to_execute>canceled_before_payment',
    'execution_reported>execution_approved', 'execution_reported>ready_to_execute', 'execution_approved>closed',
    'cancellation_pending_refund>canceled_refunded'];
begin
  if tg_op = 'DELETE' then
    raise exception 'aw_requests rows are never deleted' using errcode = 'P0001';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'aw_requests version must advance by exactly one' using errcode = 'P0001';
  end if;
  if (new.id, new.request_number, new.service_order_id, new.technician_id, new.contractor_technician_id,
      new.submitted_by_user_id, new.parent_request_id, new.buyer_kind, new.catalog_version, new.vat_rate, new.created_at)
     is distinct from
     (old.id, old.request_number, old.service_order_id, old.technician_id, old.contractor_technician_id,
      old.submitted_by_user_id, old.parent_request_id, old.buyer_kind, old.catalog_version, old.vat_rate, old.created_at) then
    raise exception 'aw_requests identity columns are immutable' using errcode = 'P0001';
  end if;
  if new.status <> old.status and not ((old.status || '>' || new.status) = any(allowed)) then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  if old.price_locked_at is not null and (new.net_total, new.vat_total, new.gross_total, new.price_locked_at)
     is distinct from (old.net_total, old.vat_total, old.gross_total, old.price_locked_at) then
    raise exception 'AW_PRICE_LOCKED' using errcode = 'PT409';
  end if;
  if old.status in ('closed', 'canceled_before_payment', 'canceled_refunded') then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger aw_requests_guard before update or delete on public.aw_requests
  for each row execute function public.guard_aw_request_transition();

-- Price and discount columns of a line freeze once the request is paid/approved (price_locked_at).
create or replace function public.guard_aw_request_line()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare locked timestamptz;
begin
  if tg_op = 'DELETE' then
    raise exception 'aw_request_lines rows are never deleted' using errcode = 'P0001';
  end if;
  if (new.id, new.request_id, new.line_no, new.catalog_item_id, new.pricing_kind, new.list_unit_price,
      new.ordered_quantity, new.discount_requested, new.discount_reason, new.vat_rate)
     is distinct from
     (old.id, old.request_id, old.line_no, old.catalog_item_id, old.pricing_kind, old.list_unit_price,
      old.ordered_quantity, old.discount_requested, old.discount_reason, old.vat_rate) then
    raise exception 'aw_request_lines identity, list price, quantity and requested discount are immutable' using errcode = 'P0001';
  end if;
  select price_locked_at into locked from public.aw_requests where id = new.request_id;
  if locked is not null and (new.custom_unit_price, new.discount_status, new.discount_approved, new.line_net, new.line_vat, new.line_gross)
     is distinct from (old.custom_unit_price, old.discount_status, old.discount_approved, old.line_net, old.line_vat, old.line_gross) then
    raise exception 'AW_PRICE_LOCKED' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger aw_request_lines_guard before update or delete on public.aw_request_lines
  for each row execute function public.guard_aw_request_line();

create trigger aw_pricing_decisions_append_only before update or delete on public.aw_pricing_decisions
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_company_approvals_append_only before update or delete on public.aw_company_approvals
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_execution_reports_append_only before update or delete on public.aw_execution_reports
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_quantity_corrections_append_only before update or delete on public.aw_quantity_corrections
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_external_invoices_append_only before update or delete on public.aw_external_invoices
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_request_events_append_only before update or delete on public.aw_request_events
  for each row execute function public.guard_aw_finance_append_only();

-- Access ---------------------------------------------------------------------
alter table public.aw_requests enable row level security;
alter table public.aw_request_lines enable row level security;
alter table public.aw_pricing_decisions enable row level security;
alter table public.aw_company_approvals enable row level security;
alter table public.aw_execution_reports enable row level security;
alter table public.aw_quantity_corrections enable row level security;
alter table public.aw_external_invoices enable row level security;
alter table public.aw_request_events enable row level security;

revoke all on
  public.aw_requests, public.aw_request_lines, public.aw_pricing_decisions, public.aw_company_approvals,
  public.aw_execution_reports, public.aw_quantity_corrections, public.aw_external_invoices, public.aw_request_events
from public, anon, authenticated, service_role;
revoke all on sequence public.aw_request_number_seq from public, anon, authenticated, service_role;

grant select, insert, update on public.aw_requests to service_role;
grant select, insert, update on public.aw_request_lines to service_role;
grant select, insert on public.aw_pricing_decisions, public.aw_company_approvals, public.aw_execution_reports,
  public.aw_quantity_corrections, public.aw_external_invoices, public.aw_request_events to service_role;
grant usage, select on sequence
  public.aw_request_number_seq, public.aw_requests_id_seq, public.aw_request_lines_id_seq,
  public.aw_pricing_decisions_id_seq, public.aw_company_approvals_id_seq, public.aw_execution_reports_id_seq,
  public.aw_quantity_corrections_id_seq, public.aw_external_invoices_id_seq, public.aw_request_events_id_seq
to service_role;

do $$
begin
  revoke all on function public.guard_aw_request_transition() from public, anon, authenticated;
  revoke all on function public.guard_aw_request_line() from public, anon, authenticated;
end;
$$;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209091000_aw_requests.sql edge-api/test/awFinanceMigrations.test.js
git commit -m "feat(aw-finance): v2 request, line, decision and external invoice schema

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 3: Money ledger: bank, receipts, allocations, refunds, contractor settlement

**Files:**
- Create: `supabase/migrations/20261209092000_aw_finance_ledger.sql`
- Modify: `edge-api/test/awFinanceMigrations.test.js` (append tests)

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: `finance_bank_transactions`, `finance_customer_receipts`, `finance_allocations`, `finance_refunds`, `contractor_custody_entries`, `contractor_remittances`, `contractor_payables`, `contractor_payable_adjustments`, `contractor_payout_batches`, `contractor_payout_batch_items`, `contractor_receivables`, `contractor_receivable_offsets`; FKs `aw_external_invoices.receipt_id`, `aw_external_invoices.refund_id`.
- Status vocabularies: receipt `recorded|verified`; refund `approved|executed_pending_verification|executed`; payable `awaiting_funds|ready|in_batch|paid|canceled`; batch `draft|transferred|canceled`; receivable `open|partially_offset|settled`.

- [ ] **Step 1: Append the failing static test**

```js
// edge-api/test/awFinanceMigrations.test.js (append)
export const LEDGER = "20261209092000_aw_finance_ledger.sql";

test("ledger: one live receipt per request, one remittance per transfer, payable rule is net_of_vat_v1", async () => {
  const sql = await migration(LEDGER);
  assert.match(sql, /finance_customer_receipts_one_per_request[\s\S]*where status in \('recorded', 'verified'\)/);
  assert.match(sql, /rule text not null default 'net_of_vat_v1' check \(rule = 'net_of_vat_v1'\)/);
  assert.match(sql, /kind text not null default 'additional_works' check \(kind = 'additional_works'\)/);
  assert.match(sql, /unique \(bank_reference, value_date, amount, direction\)/);
  assert.match(sql, /contractor_payout_batch_items_one_active[\s\S]*where active/);
  assert.match(sql, /transfer_amount = items_total - offsets_total/);
  for (const table of ["finance_bank_transactions", "finance_allocations", "contractor_custody_entries",
    "contractor_remittances", "contractor_payable_adjustments", "contractor_receivable_offsets"]) {
    assert.match(sql, new RegExp(`before update or delete on public\\.${table}`), table);
  }
  assert.doesNotMatch(sql, /grant[^;]*delete/i);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js`
Expected: FAIL with `ENOENT ... 20261209092000_aw_finance_ledger.sql`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209092000_aw_finance_ledger.sql
-- Three independent records per request (spec, contractor section): customer collection,
-- contractor remittance, company payout to the contractor. Balances are never stored where they
-- could drift: available = movement amount - allocations - refunds, computed under row locks.

create table public.finance_bank_transactions (
  id bigint generated always as identity primary key,
  direction text not null check (direction in ('in', 'out')),
  value_date date not null,
  amount numeric(12,2) not null check (amount > 0),
  bank_reference text not null check (length(btrim(bank_reference)) between 2 and 120),
  counterparty text not null default '' check (length(counterparty) <= 300),
  purpose text not null check (purpose in ('customer_receipt', 'contractor_remittance', 'contractor_payout', 'customer_refund', 'unknown')),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  contractor_technician_id bigint references public.technicians(id) on delete restrict,
  evidence_file_id bigint references public.finance_files(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  recorded_at timestamptz not null default now(),
  unique (bank_reference, value_date, amount, direction),
  constraint finance_bank_transactions_purpose_direction check (
    (purpose in ('customer_receipt', 'contractor_remittance') and direction = 'in')
    or (purpose in ('contractor_payout', 'customer_refund') and direction = 'out')
    or purpose = 'unknown'),
  constraint finance_bank_transactions_contractor check (
    purpose not in ('contractor_remittance', 'contractor_payout') or contractor_technician_id is not null)
);
create index finance_bank_transactions_value_idx on public.finance_bank_transactions (value_date desc, id desc);
create index finance_bank_transactions_account_idx on public.finance_bank_transactions (customer_account_id, id)
  where customer_account_id is not null;

create table public.finance_customer_receipts (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  method text not null check (method in ('contractor_collected', 'direct_transfer')),
  amount numeric(12,2) not null check (amount > 0),
  received_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  late_recording boolean not null,
  received_by_technician_id bigint references public.technicians(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  status text not null check (status in ('recorded', 'verified')),
  verified_at timestamptz,
  verified_by_user_id bigint references public.users(id) on delete restrict,
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  version integer not null default 1 check (version >= 1),
  constraint finance_customer_receipts_method_fields check (
    (method = 'contractor_collected' and received_by_technician_id is not null)
    or (method = 'direct_transfer' and bank_transaction_id is not null and status = 'verified')),
  constraint finance_customer_receipts_verified_fields check (
    (status = 'verified') = (verified_at is not null and verified_by_user_id is not null))
);
create unique index finance_customer_receipts_one_per_request on public.finance_customer_receipts (request_id)
  where status in ('recorded', 'verified');

alter table public.aw_external_invoices
  add constraint aw_external_invoices_receipt_fk foreign key (receipt_id)
  references public.finance_customer_receipts(id) on delete restrict;

create table public.finance_allocations (
  id bigint generated always as identity primary key,
  allocation_group uuid not null,
  source_kind text not null check (source_kind in ('bank_transaction', 'credit_note')),
  source_id bigint not null,
  external_invoice_id bigint not null references public.aw_external_invoices(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  allocated_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index finance_allocations_invoice_idx on public.finance_allocations (external_invoice_id);
create index finance_allocations_source_idx on public.finance_allocations (source_kind, source_id);
create index finance_allocations_group_idx on public.finance_allocations (allocation_group);

create table public.finance_refunds (
  id bigint generated always as identity primary key,
  request_id bigint references public.aw_requests(id) on delete restrict,
  receipt_id bigint references public.finance_customer_receipts(id) on delete restrict,
  source_kind text check (source_kind in ('bank_transaction', 'credit_note')),
  source_id bigint,
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  scope text not null check (scope in ('full', 'partial', 'credit_balance')),
  scope_detail jsonb not null default '{}'::jsonb check (jsonb_typeof(scope_detail) = 'object'),
  amount numeric(12,2) not null check (amount > 0),
  net_amount numeric(12,2) not null check (net_amount >= 0),
  vat_amount numeric(12,2) not null check (vat_amount >= 0),
  payer text not null check (payer in ('contractor', 'company')),
  status text not null check (status in ('approved', 'executed_pending_verification', 'executed')),
  version integer not null default 1 check (version >= 1),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  approved_by_user_id bigint not null references public.users(id) on delete restrict,
  approved_at timestamptz not null default now(),
  proof_file_id bigint references public.finance_files(id) on delete restrict,
  proof_recorded_by_user_id bigint references public.users(id) on delete restrict,
  proof_recorded_at timestamptz,
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  executed_by_user_id bigint references public.users(id) on delete restrict,
  executed_at timestamptz,
  constraint finance_refunds_amount check (amount = net_amount + vat_amount),
  constraint finance_refunds_origin check (
    (scope in ('full', 'partial') and request_id is not null and receipt_id is not null and source_kind is null and source_id is null)
    or (scope = 'credit_balance' and receipt_id is null and source_kind is not null and source_id is not null and customer_account_id is not null)),
  constraint finance_refunds_executed_fields check (
    (status = 'executed') = (executed_at is not null and executed_by_user_id is not null)),
  constraint finance_refunds_company_bank check (payer = 'contractor' or status <> 'executed' or bank_transaction_id is not null),
  constraint finance_refunds_contractor_proof check (
    payer = 'company' or status = 'approved' or proof_file_id is not null)
);
create index finance_refunds_request_idx on public.finance_refunds (request_id, id) where request_id is not null;
create index finance_refunds_status_idx on public.finance_refunds (status, id) where status <> 'executed';

alter table public.aw_external_invoices
  add constraint aw_external_invoices_refund_fk foreign key (refund_id)
  references public.finance_refunds(id) on delete restrict;

-- Contractor custody: individual-customer cash held by the contractor until remitted.
create table public.contractor_custody_entries (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  kind text not null check (kind in ('collected', 'remitted', 'refunded_to_customer')),
  amount numeric(12,2) not null check (amount > 0),
  source_kind text not null check (source_kind in ('receipt', 'remittance', 'refund')),
  source_id bigint not null,
  created_at timestamptz not null default now(),
  unique (kind, source_kind, source_id)
);
create index contractor_custody_entries_contractor_idx on public.contractor_custody_entries (contractor_technician_id, request_id);

-- One bank transfer <-> one request (spec: a combined remittance does not mark requests remitted).
create table public.contractor_remittances (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.aw_requests(id) on delete restrict,
  receipt_id bigint not null unique references public.finance_customer_receipts(id) on delete restrict,
  bank_transaction_id bigint not null unique references public.finance_bank_transactions(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  matched_by_user_id bigint not null references public.users(id) on delete restrict,
  matched_at timestamptz not null default now()
);

create table public.contractor_payables (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.aw_requests(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  rule text not null default 'net_of_vat_v1' check (rule = 'net_of_vat_v1'),
  basis_gross numeric(12,2) not null check (basis_gross >= 0),
  basis_vat numeric(12,2) not null check (basis_vat >= 0),
  original_amount numeric(12,2) not null check (original_amount >= 0),
  amount numeric(12,2) not null check (amount >= 0),
  status text not null check (status in ('awaiting_funds', 'ready', 'in_batch', 'paid', 'canceled')),
  version integer not null default 1 check (version >= 1),
  ready_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contractor_payables_rule_amount check (original_amount = basis_gross - basis_vat),
  constraint contractor_payables_amount_cap check (amount <= original_amount),
  constraint contractor_payables_zero_canceled check (amount > 0 or status in ('canceled', 'paid'))
);
create index contractor_payables_contractor_status_idx on public.contractor_payables (contractor_technician_id, status, id);

create table public.contractor_payable_adjustments (
  id bigint generated always as identity primary key,
  payable_id bigint not null references public.contractor_payables(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  reason_kind text not null check (reason_kind in ('line_cancel', 'full_cancel', 'quantity_correction')),
  source_id bigint,
  created_at timestamptz not null default now()
);
create index contractor_payable_adjustments_payable_idx on public.contractor_payable_adjustments (payable_id);

create table public.contractor_payout_batches (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  -- Installation payouts are a separate transfer outside RentIT (spec); this table is AW only.
  kind text not null default 'additional_works' check (kind = 'additional_works'),
  items_total numeric(12,2) not null check (items_total > 0),
  offsets_total numeric(12,2) not null default 0 check (offsets_total >= 0),
  transfer_amount numeric(12,2) not null check (transfer_amount > 0),
  status text not null check (status in ('draft', 'transferred', 'canceled')),
  version integer not null default 1 check (version >= 1),
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  confirmed_by_user_id bigint references public.users(id) on delete restrict,
  cancel_reason text not null default '' check (length(cancel_reason) <= 1000),
  created_at timestamptz not null default now(),
  transferred_at timestamptz,
  constraint contractor_payout_batches_total check (transfer_amount = items_total - offsets_total),
  constraint contractor_payout_batches_transferred check (
    (status = 'transferred') = (bank_transaction_id is not null and confirmed_by_user_id is not null and transferred_at is not null))
);

create table public.contractor_payout_batch_items (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.contractor_payout_batches(id) on delete restrict,
  payable_id bigint not null references public.contractor_payables(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  active boolean not null default true
);
create unique index contractor_payout_batch_items_one_active on public.contractor_payout_batch_items (payable_id) where active;
create index contractor_payout_batch_items_batch_idx on public.contractor_payout_batch_items (batch_id);

create table public.contractor_receivables (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  payout_batch_item_id bigint not null references public.contractor_payout_batch_items(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  reason_kind text not null check (reason_kind in ('line_cancel', 'full_cancel', 'quantity_correction')),
  status text not null default 'open' check (status in ('open', 'partially_offset', 'settled')),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now()
);
create index contractor_receivables_contractor_idx on public.contractor_receivables (contractor_technician_id, status, id);

create table public.contractor_receivable_offsets (
  id bigint generated always as identity primary key,
  receivable_id bigint not null references public.contractor_receivables(id) on delete restrict,
  kind text not null check (kind in ('payout_batch', 'installation_manual')),
  batch_id bigint references public.contractor_payout_batches(id) on delete restrict,
  external_reference text not null default '' check (length(external_reference) <= 200),
  evidence_file_id bigint references public.finance_files(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint contractor_receivable_offsets_kind check (
    (kind = 'payout_batch' and batch_id is not null)
    or (kind = 'installation_manual' and batch_id is null and length(btrim(external_reference)) >= 2))
);
create index contractor_receivable_offsets_receivable_idx on public.contractor_receivable_offsets (receivable_id);

-- Batch item activity may only go true -> false (batch canceled); amount and links are immutable.
create or replace function public.guard_aw_batch_item()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'contractor_payout_batch_items rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.batch_id, new.payable_id, new.amount) is distinct from (old.id, old.batch_id, old.payable_id, old.amount)
     or (old.active = false and new.active = true) then
    raise exception 'contractor_payout_batch_items may only be deactivated' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger contractor_payout_batch_items_guard before update or delete on public.contractor_payout_batch_items
  for each row execute function public.guard_aw_batch_item();

create trigger finance_customer_receipts_versioned before update or delete on public.finance_customer_receipts
  for each row execute function public.guard_aw_versioned_row();
create trigger finance_refunds_versioned before update or delete on public.finance_refunds
  for each row execute function public.guard_aw_versioned_row();
create trigger contractor_payables_versioned before update or delete on public.contractor_payables
  for each row execute function public.guard_aw_versioned_row();
create trigger contractor_payout_batches_versioned before update or delete on public.contractor_payout_batches
  for each row execute function public.guard_aw_versioned_row();
create trigger contractor_receivables_versioned before update or delete on public.contractor_receivables
  for each row execute function public.guard_aw_versioned_row();

create trigger finance_bank_transactions_append_only before update or delete on public.finance_bank_transactions
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_allocations_append_only before update or delete on public.finance_allocations
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_custody_entries_append_only before update or delete on public.contractor_custody_entries
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_remittances_append_only before update or delete on public.contractor_remittances
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_payable_adjustments_append_only before update or delete on public.contractor_payable_adjustments
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_receivable_offsets_append_only before update or delete on public.contractor_receivable_offsets
  for each row execute function public.guard_aw_finance_append_only();

alter table public.finance_bank_transactions enable row level security;
alter table public.finance_customer_receipts enable row level security;
alter table public.finance_allocations enable row level security;
alter table public.finance_refunds enable row level security;
alter table public.contractor_custody_entries enable row level security;
alter table public.contractor_remittances enable row level security;
alter table public.contractor_payables enable row level security;
alter table public.contractor_payable_adjustments enable row level security;
alter table public.contractor_payout_batches enable row level security;
alter table public.contractor_payout_batch_items enable row level security;
alter table public.contractor_receivables enable row level security;
alter table public.contractor_receivable_offsets enable row level security;

revoke all on
  public.finance_bank_transactions, public.finance_customer_receipts, public.finance_allocations, public.finance_refunds,
  public.contractor_custody_entries, public.contractor_remittances, public.contractor_payables,
  public.contractor_payable_adjustments, public.contractor_payout_batches, public.contractor_payout_batch_items,
  public.contractor_receivables, public.contractor_receivable_offsets
from public, anon, authenticated, service_role;

grant select, insert on public.finance_bank_transactions, public.finance_allocations, public.contractor_custody_entries,
  public.contractor_remittances, public.contractor_payable_adjustments, public.contractor_receivable_offsets to service_role;
grant select, insert, update on public.finance_customer_receipts, public.finance_refunds, public.contractor_payables,
  public.contractor_payout_batches, public.contractor_payout_batch_items, public.contractor_receivables to service_role;
grant usage, select on sequence
  public.finance_bank_transactions_id_seq, public.finance_customer_receipts_id_seq, public.finance_allocations_id_seq,
  public.finance_refunds_id_seq, public.contractor_custody_entries_id_seq, public.contractor_remittances_id_seq,
  public.contractor_payables_id_seq, public.contractor_payable_adjustments_id_seq, public.contractor_payout_batches_id_seq,
  public.contractor_payout_batch_items_id_seq, public.contractor_receivables_id_seq, public.contractor_receivable_offsets_id_seq
to service_role;

do $$
begin
  revoke all on function public.guard_aw_batch_item() from public, anon, authenticated;
end;
$$;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209092000_aw_finance_ledger.sql edge-api/test/awFinanceMigrations.test.js
git commit -m "feat(aw-finance): money ledger and contractor settlement schema

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 4: Local behavioural checks, DATABASE.md and the Staging gate for PR 1

**Files:**
- Create: `supabase/tests/run_aw_finance_checks.sh`
- Create: `supabase/tests/aw_finance_schema.sql`
- Modify: `DATABASE.md:199-201` (append a new paragraph after line 201)
- Modify: `edge-api/test/awFinanceMigrations.test.js` (append runner safety test)

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `sh supabase/tests/run_aw_finance_checks.sh <check.sql>`; every later SQL task appends its migration file name to the `MIGRATIONS` list in this script.

- [ ] **Step 1: Write the runner (copy of the November runner's safety checks)**

```sh
#!/bin/sh
# supabase/tests/run_aw_finance_checks.sh
# Applies the accounting phase-1 migrations and one behavioural check file inside ONE transaction
# that is always rolled back. Local stack only (same guards as run_additional_works_checks.sh).
#   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql
set -e
root="$(cd "$(dirname "$0")/../.." && pwd)"
container="${CONTAINER:-supabase_db_rentit}"
if [ "$container" != "supabase_db_rentit" ]; then echo "refusing non-local RentIT database container" >&2; exit 2; fi
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
case "$endpoint" in unix://*) ;; *) echo "refusing non-local Docker endpoint" >&2; exit 2 ;; esac
project="$(docker inspect "$container" --format '{{index .Config.Labels "com.supabase.cli.project"}}')"
if [ "$project" != "rentit" ]; then echo "unexpected local Supabase project" >&2; exit 2; fi
check_file="${1:-}"
if [ -z "$check_file" ] || [ ! -f "$check_file" ]; then echo "usage: $0 <check.sql>" >&2; exit 2; fi
MIGRATIONS="
20261209090000_aw_finance_parties.sql
20261209091000_aw_requests.sql
20261209092000_aw_finance_ledger.sql
"
{
  echo "begin;"
  # Skip files the local database already has (supabase db reset applies everything).
  for name in $MIGRATIONS; do
    version="${name%%_*}"
    echo "do \$skip\$ begin if exists (select 1 from supabase_migrations.schema_migrations where version = '$version') then raise exception 'local stack already has $version; run on a stack reset to the previous migration'; end if; end \$skip\$;"
    cat "$root/supabase/migrations/$name"
  done
  sed -e '/^begin;$/d' -e '/^rollback;$/d' "$check_file"
  echo "rollback;"
} | docker exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At
```

- [ ] **Step 2: Write the failing behavioural check**

```sql
-- supabase/tests/aw_finance_schema.sql
-- Rolled back by run_aw_finance_checks.sh. Uses fixed fixture ids created here.
begin;
do $$
declare
  u bigint; t bigint; so bigint; item bigint; r bigint; l bigint; caught text;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'check.acc@local.test', 'x', 'accountant', 'active') returning id into u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', u, 'manager', '0500000000', 'E2E') returning id into t;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer', '0500000000', 'addr', 'Riyadh', 'scheduled', t, 'split') returning id into so;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('check_pipe', 'أنبوب', 'Pipe', 'متر', 'm', 100.00, 'decimal', 50, u, u) returning id into item;

  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id,
    submitted_by_user_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-000001', so, t, t, u, 'individual', '{}'::jsonb, 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00)
    returning id into r;
  insert into public.aw_request_lines (request_id, line_no, catalog_item_id, label_ar, unit_ar, pricing_kind,
    list_unit_price, ordered_quantity, vat_rate, line_net, line_vat, line_gross)
    values (r, 1, item, 'أنبوب', 'متر', 'list', 100.00, 1, 0.15, 100.00, 15.00, 115.00) returning id into l;

  -- Illegal transition.
  begin
    update public.aw_requests set status = 'closed', version = version + 1 where id = r;
    raise exception 'expected AW_INVALID_STATE';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_INVALID_STATE%' and caught not like '%aw_requests_closed_fields%' then raise exception 'transition guard: %', caught; end if;

  -- Version must advance by one.
  begin
    update public.aw_requests set version = version + 2 where id = r;
    raise exception 'expected version guard';
  exception when others then caught := sqlerrm; end;
  if caught not like '%version must advance%' then raise exception 'version guard: %', caught; end if;

  -- Lock the price, then any price change fails.
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r;
  begin
    update public.aw_request_lines set discount_status = 'approved' where id = l;
    raise exception 'expected AW_PRICE_LOCKED';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_PRICE_LOCKED%' and caught not like '%aw_request_lines_discount%' then raise exception 'line lock: %', caught; end if;

  -- Append-only event table.
  insert into public.aw_request_events (request_id, action, actor_user_id, actor_role) values (r, 'check', u, 'accountant');
  begin
    delete from public.aw_request_events where request_id = r;
    raise exception 'expected append-only';
  exception when others then caught := sqlerrm; end;
  if caught not like '%append-only%' then raise exception 'append-only: %', caught; end if;

  -- service_role cannot delete requests.
  if has_table_privilege('service_role', 'public.aw_requests', 'DELETE') then raise exception 'service_role may delete aw_requests'; end if;
  if has_table_privilege('authenticated', 'public.finance_bank_transactions', 'SELECT') then raise exception 'authenticated may read bank'; end if;

  -- Payable rule fixed.
  begin
    insert into public.contractor_payables (request_id, contractor_technician_id, rule, basis_gross, basis_vat, original_amount, amount, status)
      values (r, t, 'gross_v1', 115.00, 15.00, 100.00, 100.00, 'ready');
    raise exception 'expected rule check';
  exception when others then caught := sqlerrm; end;
  if caught not like '%contractor_payables_rule_check%' then raise exception 'rule: %', caught; end if;

  raise notice 'aw_finance_schema: ok';
end;
$$;
rollback;
```

Fixture inserts fill every NOT NULL column without a default at `7e37421d`: `users(name, email, password_hash)`, `technicians(user_id, name, phone, zone)`, `service_orders(customer_name, phone, address, ac_type)` (`supabase/migrations/20260527000000_core_schema_from_d1.sql:110-215`).

- [ ] **Step 3: Run it against the local stack**

Run (local stack migrated to `origin/main`, without the new files): `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql`
Expected: `NOTICE:  aw_finance_schema: ok`, exit 0.

- [ ] **Step 4: Append the runner safety test**

```js
// edge-api/test/awFinanceMigrations.test.js (append)
test("the SQL check runner refuses non-local targets and lists every migration in order", async () => {
  const runner = await readFile(new URL("../../supabase/tests/run_aw_finance_checks.sh", import.meta.url), "utf8");
  assert.match(runner, /refusing non-local RentIT database container/);
  assert.match(runner, /refusing non-local Docker endpoint/);
  assert.match(runner, /echo "rollback;"/);
  const listed = [...runner.matchAll(/^(\d{14}_[a-z0-9_]+\.sql)$/gm)].map((m) => m[1]);
  assert.deepEqual(listed, [...listed].sort());
  assert.ok(listed.includes(PARTIES) && listed.includes(REQUESTS) && listed.includes(LEDGER));
});
```

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js` — Expected: PASS (6 tests).

- [ ] **Step 5: Document the schema in DATABASE.md (after line 201)**

Add one paragraph titled «Additional works accounting, phase 1» stating: the three migrations and their tables; that November `additional_work_*` tables are unchanged and become read-only at cut-over; money `numeric(12,2)` with the rounding rules from Global Constraints; append-only and versioned guards; `aw_command_log` idempotency; `contractor_payables.rule = 'net_of_vat_v1'`; no tax-document tables (decision 15) and `aw_external_invoices` as the reference store; RLS on, `service_role` only, no delete grants; local checks via `supabase/tests/run_aw_finance_checks.sh`.

- [ ] **Step 6: PR gate**

Run, in order (all must pass):
```bash
cd edge-api && node --test test/*.test.js
cd edge-api && node_modules/.bin/eslint "src/**/*.js" "scripts/**/*.mjs"
cd edge-api && node ./scripts/validate-staging-config.mjs
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql
```
Staging release of PR 1 (owner approval required at the time): restamp the three files after the newest migration on `origin/main`, apply them to Staging ref `vujcasxqmzltfmstijwu` only, then check migration parity (read-only `select version from supabase_migrations.schema_migrations order by version` on the Staging ref compared with `ls supabase/migrations`) and run the Supabase security and performance advisors for that ref; record results in the PR description.

- [ ] **Step 7: Commit**

```bash
git add supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql DATABASE.md edge-api/test/awFinanceMigrations.test.js
git commit -m "test(aw-finance): local rolled-back schema checks and DATABASE.md

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## PR 2 — Accounting commands and reads

Branch `feat/aw-finance-commands`. Every function here is `SECURITY INVOKER`, `search_path=''`, executable only by `service_role`. Each task appends its migration file name to `MIGRATIONS` in `supabase/tests/run_aw_finance_checks.sh` and its checks to `supabase/tests/aw_finance_commands.sql`.

**Shared fixture header for `supabase/tests/aw_finance_commands.sql`** (written in Task 5, extended by later tasks). It creates, inside the rolled-back transaction: accountant `acc` (role `accountant`), second accountant `acc2`, admin `adm`, system owner `own` (admin + active `system_authority_grants` row), top-level manager technician `tm` (user `tmu`, `team_role='manager'`, `manager_technician_id null`), member technician `tech` (user `techu`, `team_role='member'`, `manager_technician_id = tm`), a service order `so` assigned to `tech` in status `scheduled`, catalog item `pipe` (`reference_unit_price 100.00`, `quantity_kind 'decimal'`, `max_quantity 50`), and stores the ids in a temp table `fx(name text primary key, id bigint)`; helper `fx(name)` is `(select id from fx where name = $1)`. Each later check block starts with `do $$ declare ... begin` and reads ids with `select id into v from fx where name = '...'`.

### Task 5: Helpers: money, shares, contractor, idempotency, audit, events

**Files:**
- Create: `supabase/migrations/20261209093000_aw_helpers.sql`
- Create: `supabase/tests/aw_finance_commands.sql` (fixture header + helper checks)
- Modify: `supabase/tests/run_aw_finance_checks.sh` (append `20261209093000_aw_helpers.sql`)
- Modify: `edge-api/test/awFinanceMigrations.test.js` (append)

**Interfaces:**
- Consumes: Tasks 1–3; `public.additional_work_actor_has_role(bigint, text)` and `public.additional_work_actor_technician_ids(bigint)` (`supabase/migrations/20261111140000_additional_works_commands.sql:49-95`); `public.system_authority_grants` (`20260829090512_system_owner_authority.sql:1-21`).
- Produces (exact signatures used by every later SQL task):
  - `aw_parse_money(p_value text, p_max numeric default 10000000) returns numeric(12,2)` — raises `AW_MONEY_FORMAT_INVALID` (P0001)
  - `aw_parse_quantity(p_value text) returns numeric(10,2)` — raises `AW_QUANTITY_INVALID`
  - `aw_line_amounts(p_quantity numeric, p_unit_price numeric, p_discount numeric, p_vat_rate numeric, out line_net numeric, out line_vat numeric, out line_gross numeric)`
  - `aw_share(p_total numeric, p_part numeric, p_whole numeric) returns numeric`
  - `aw_contractor_for_technician(p_technician_id bigint) returns bigint`
  - `aw_actor_is_system_owner(p_user_id bigint) returns boolean`
  - `aw_require_actor(p_user_id bigint, p_roles text[]) returns text` (returns the first matching role; raises `AW_ACTOR_INVALID` PT409-free P0001)
  - `aw_idempotency_begin(p_actor_user_id bigint, p_key uuid, p_command text, p_fingerprint text) returns jsonb` (stored result with `replayed:true`, or `null`)
  - `aw_idempotency_finish(p_actor_user_id bigint, p_key uuid, p_command text, p_fingerprint text, p_result jsonb) returns jsonb` (result with `replayed:false`)
  - `aw_audit(p_event_type text, p_target_type text, p_target_id bigint, p_label text, p_action text, p_actor_user_id bigint, p_actor_role text, p_before jsonb, p_after jsonb, p_metadata jsonb) returns void`
  - `aw_request_snapshot(p_request_id bigint) returns jsonb`
  - `aw_append_event(p_request_id bigint, p_action text, p_from_status text, p_to_status text, p_actor_user_id bigint, p_actor_role text, p_note text, p_worker_request_id text, p_metadata jsonb) returns void`
  - `fin_append_event(p_entity_type text, p_entity_id bigint, p_request_id bigint, p_action text, p_actor_user_id bigint, p_actor_role text, p_metadata jsonb, p_worker_request_id text) returns void`
  - `aw_recompute_request_totals(p_request_id bigint) returns void`
  - `aw_custody_balance(p_request_id bigint) returns numeric`
  - `aw_invoice_due(p_external_invoice_id bigint) returns numeric`
  - `fin_source_available(p_kind text, p_id bigint) returns numeric`

- [ ] **Step 1: Write the failing SQL checks**

```sql
-- supabase/tests/aw_finance_commands.sql (header + Task 5 block)
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
do $$
declare v_acc bigint; v_acc2 bigint; v_adm bigint; v_own bigint; v_tmu bigint; v_techu bigint; v_tm bigint; v_tech bigint; v_so bigint; v_pipe bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'chk.acc@local.test', 'x', 'accountant', 'active') returning id into v_acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc2', 'chk.acc2@local.test', 'x', 'accountant', 'active') returning id into v_acc2;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'chk.adm@local.test', 'x', 'admin', 'active') returning id into v_adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] own', 'chk.own@local.test', 'x', 'admin', 'active') returning id into v_own;
  update public.system_authority_grants set revoked_at = now(), revocation_reason = 'local check isolation only' where revoked_at is null;
  insert into public.system_authority_grants (user_id, authority, grant_reason) values (v_own, 'system_owner', 'local accounting checks');
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'chk.tm@local.test', 'x', 'technician', 'active') returning id into v_tmu;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'chk.tech@local.test', 'x', 'technician', 'active') returning id into v_techu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', v_tmu, 'manager', '0500000000', 'E2E') returning id into v_tm;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech', v_techu, 'member', v_tm, '0500000000', 'E2E') returning id into v_tech;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer', '0500000000', 'Riyadh street 1', 'Riyadh', 'scheduled', v_tech, 'split') returning id into v_so;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('chk_pipe', 'أنبوب نحاس', 'Copper pipe', 'متر', 'm', 100.00, 'decimal', 50, v_acc, v_acc) returning id into v_pipe;
  insert into fx values ('acc', v_acc), ('acc2', v_acc2), ('adm', v_adm), ('own', v_own), ('tmu', v_tmu), ('techu', v_techu),
    ('tm', v_tm), ('tech', v_tech), ('so', v_so), ('pipe', v_pipe);
end;
$$;

-- Task 5: helpers
do $$
declare n numeric; v jsonb; caught text; a record;
begin
  if public.aw_parse_money('115.00') <> 115.00 then raise exception 'parse 115.00'; end if;
  for caught in select unnest(array['115', '115.0', '115.001', '-1.00', '01.00', ' 1.00', '1e2']) loop
    begin perform public.aw_parse_money(caught); raise exception 'accepted %', caught;
    exception when others then if sqlerrm not like '%AW_MONEY_FORMAT_INVALID%' then raise; end if; end;
  end loop;
  select * into a from public.aw_line_amounts(10, 10.35, 0, 0.15);
  if (a.line_net, a.line_vat, a.line_gross) <> (103.50, 15.53, 119.03) then raise exception 'line amounts %', a; end if;
  select * into a from public.aw_line_amounts(1, 100.00, 10.00, 0.15);
  if (a.line_net, a.line_vat, a.line_gross) <> (90.00, 13.50, 103.50) then raise exception 'discounted line %', a; end if;
  if public.aw_share(103.50, 3, 10) <> 31.05 then raise exception 'share 31.05'; end if;
  if 103.50 - public.aw_share(103.50, 3, 10) <> 72.45 then raise exception 'remainder 72.45'; end if;
  if public.aw_contractor_for_technician((select id from fx where name = 'tech')) <> (select id from fx where name = 'tm') then
    raise exception 'contractor is the top manager'; end if;
  if not public.aw_actor_is_system_owner((select id from fx where name = 'own')) then raise exception 'owner'; end if;
  if public.aw_actor_is_system_owner((select id from fx where name = 'adm')) then raise exception 'plain admin is not owner'; end if;
  -- Idempotency: replay and reuse.
  v := public.aw_idempotency_begin((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('a', 64));
  if v is not null then raise exception 'fresh key must return null'; end if;
  perform public.aw_idempotency_finish((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('a', 64), '{"ok":1}');
  v := public.aw_idempotency_begin((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('a', 64));
  if v->>'replayed' <> 'true' or (v->>'ok')::int <> 1 then raise exception 'replay %', v; end if;
  begin
    perform public.aw_idempotency_begin((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('b', 64));
    raise exception 'expected reuse';
  exception when others then if sqlerrm not like '%AW_IDEMPOTENCY_KEY_REUSED%' then raise; end if; end;
  raise notice 'task5 helpers: ok';
end;
$$;
rollback;
```

- [ ] **Step 2: Run it to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_parse_money(unknown) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209093000_aw_helpers.sql
-- Shared helpers for additional works accounting phase 1. Money is numeric(12,2); Postgres round()
-- is half away from zero, mirrored by edge-api/src/services/awMoney.js for fixtures.

create or replace function public.aw_parse_money(p_value text, p_max numeric default 10000000)
returns numeric language plpgsql immutable security invoker set search_path = '' as $$
declare parsed numeric;
begin
  if p_value is null or p_value !~ '^(0|[1-9][0-9]{0,9})\.[0-9]{2}$' then
    raise exception 'AW_MONEY_FORMAT_INVALID' using errcode = 'P0001';
  end if;
  parsed := p_value::numeric;
  if parsed > p_max then raise exception 'AW_MONEY_FORMAT_INVALID' using errcode = 'P0001'; end if;
  return parsed;
end;
$$;

create or replace function public.aw_parse_quantity(p_value text)
returns numeric language plpgsql immutable security invoker set search_path = '' as $$
begin
  if p_value is null or p_value !~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$' then
    raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001';
  end if;
  return round(p_value::numeric, 2);
end;
$$;

create or replace function public.aw_line_amounts(
  p_quantity numeric, p_unit_price numeric, p_discount numeric, p_vat_rate numeric,
  out line_net numeric, out line_vat numeric, out line_gross numeric)
language plpgsql immutable security invoker set search_path = '' as $$
begin
  line_net := round(p_quantity * p_unit_price, 2) - coalesce(p_discount, 0);
  if line_net < 0 then raise exception 'AW_DISCOUNT_EXCEEDS_LINE' using errcode = 'P0001'; end if;
  line_vat := round(line_net * p_vat_rate, 2);
  line_gross := line_net + line_vat;
end;
$$;

create or replace function public.aw_share(p_total numeric, p_part numeric, p_whole numeric)
returns numeric language sql immutable security invoker set search_path = '' as $$
  select case when p_whole is null or p_whole <= 0 then 0::numeric else round(p_total * p_part / p_whole, 2) end;
$$;

-- Contractor = top-level manager of the technician's team (decision 7).
create or replace function public.aw_contractor_for_technician(p_technician_id bigint)
returns bigint language sql stable security invoker set search_path = '' as $$
  with recursive chain(id, manager_id, depth) as (
    select t.id, t.manager_technician_id, 0 from public.technicians t where t.id = p_technician_id
    union all
    select m.id, m.manager_technician_id, c.depth + 1
      from chain c join public.technicians m on m.id = c.manager_id
     where c.depth < 10
  )
  select id from chain where manager_id is null order by depth desc limit 1;
$$;

create or replace function public.aw_actor_is_system_owner(p_user_id bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.users u
      join public.system_authority_grants g on g.user_id = u.id
     where u.id = p_user_id and u.status = 'active' and u.role = 'admin'
       and g.authority = 'system_owner' and g.revoked_at is null);
$$;

create or replace function public.aw_require_actor(p_user_id bigint, p_roles text[])
returns text language plpgsql stable security invoker set search_path = '' as $$
declare r text;
begin
  foreach r in array p_roles loop
    if public.additional_work_actor_has_role(p_user_id, r) then return r; end if;
  end loop;
  raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
end;
$$;

create or replace function public.aw_idempotency_begin(p_actor_user_id bigint, p_key uuid, p_command text, p_fingerprint text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare existing public.aw_command_log%rowtype;
begin
  if p_key is null or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'AW_IDEMPOTENCY_INVALID' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor_user_id::text || ':' || p_key::text, 0));
  select * into existing from public.aw_command_log where actor_user_id = p_actor_user_id and idempotency_key = p_key;
  if not found then return null; end if;
  if existing.command <> p_command or existing.fingerprint <> p_fingerprint then
    raise exception 'AW_IDEMPOTENCY_KEY_REUSED' using errcode = 'PT409';
  end if;
  return existing.result || jsonb_build_object('replayed', true);
end;
$$;

create or replace function public.aw_idempotency_finish(p_actor_user_id bigint, p_key uuid, p_command text, p_fingerprint text, p_result jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.aw_command_log (actor_user_id, idempotency_key, command, fingerprint, result)
    values (p_actor_user_id, p_key, p_command, p_fingerprint, p_result - 'replayed');
  return (p_result - 'replayed') || jsonb_build_object('replayed', false);
end;
$$;

create or replace function public.aw_audit(
  p_event_type text, p_target_type text, p_target_id bigint, p_label text, p_action text,
  p_actor_user_id bigint, p_actor_role text, p_before jsonb, p_after jsonb, p_metadata jsonb)
returns void language sql security invoker set search_path = '' as $$
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role, target_type, target_id,
    target_label, action, before_json, after_json, metadata_json, ip_address, user_agent
  ) select p_event_type, u.id, coalesce(u.name, ''), coalesce(u.email, ''), p_actor_role, p_target_type, p_target_id::text,
      coalesce(p_label, ''), p_action, coalesce(p_before, '{}'::jsonb), coalesce(p_after, '{}'::jsonb),
      coalesce(p_metadata, '{}'::jsonb), '', ''
    from public.users u where u.id = p_actor_user_id;
$$;

create or replace function public.aw_request_snapshot(p_request_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'requestNumber', r.request_number, 'status', r.status, 'version', r.version,
    'buyerKind', r.buyer_kind, 'customerAccountId', r.customer_account_id, 'branchId', r.branch_id,
    'netTotal', to_char(r.net_total, 'FM9999999990.00'), 'vatTotal', to_char(r.vat_total, 'FM9999999990.00'),
    'grossTotal', to_char(r.gross_total, 'FM9999999990.00'),
    'finalGrossTotal', case when r.final_gross_total is null then null else to_char(r.final_gross_total, 'FM9999999990.00') end,
    'priceLockedAt', r.price_locked_at,
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'lineNo', l.line_no, 'pricingKind', l.pricing_kind, 'catalogItemId', l.catalog_item_id,
        'labelAr', l.label_ar, 'labelEn', l.label_en, 'unitAr', l.unit_ar, 'unitEn', l.unit_en,
        'discountReason', l.discount_reason, 'shortfallReason', l.shortfall_reason,
        'listUnitPrice', to_char(l.list_unit_price, 'FM9999999990.00'), 'customUnitPrice', to_char(l.custom_unit_price, 'FM9999999990.00'),
        'orderedQuantity', l.ordered_quantity::text, 'executedQuantity', l.executed_quantity::text,
        'canceledQuantity', l.canceled_quantity::text, 'correctedQuantity', l.corrected_quantity::text,
        'discountRequested', to_char(l.discount_requested, 'FM9999999990.00'), 'discountStatus', l.discount_status,
        'discountApproved', to_char(l.discount_approved, 'FM9999999990.00'),
        'lineNet', to_char(l.line_net, 'FM9999999990.00'), 'lineVat', to_char(l.line_vat, 'FM9999999990.00'),
        'lineGross', to_char(l.line_gross, 'FM9999999990.00')) order by l.line_no)
      from public.aw_request_lines l where l.request_id = r.id), '[]'::jsonb))
  from public.aw_requests r where r.id = p_request_id;
$$;

create or replace function public.aw_append_event(
  p_request_id bigint, p_action text, p_from_status text, p_to_status text, p_actor_user_id bigint,
  p_actor_role text, p_note text, p_worker_request_id text, p_metadata jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare before_snapshot jsonb; after_snapshot jsonb;
begin
  select metadata->'afterSnapshot' into before_snapshot from public.aw_request_events
   where request_id = p_request_id order by id desc limit 1;
  after_snapshot := public.aw_request_snapshot(p_request_id);
  insert into public.aw_request_events (request_id, action, from_status, to_status, actor_user_id, actor_role, note, metadata, worker_request_id)
    values (p_request_id, p_action, p_from_status, p_to_status, p_actor_user_id, p_actor_role, left(coalesce(p_note, ''), 1000),
      coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('afterSnapshot', after_snapshot),
      left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('additional_work_v2', 'aw_request', p_request_id, after_snapshot->>'requestNumber', p_action,
    p_actor_user_id, p_actor_role, before_snapshot, after_snapshot,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
end;
$$;

create or replace function public.fin_append_event(
  p_entity_type text, p_entity_id bigint, p_request_id bigint, p_action text, p_actor_user_id bigint,
  p_actor_role text, p_metadata jsonb, p_worker_request_id text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.finance_events (entity_type, entity_id, request_id, action, actor_user_id, actor_role, metadata, worker_request_id)
    values (p_entity_type, p_entity_id, p_request_id, p_action, p_actor_user_id, p_actor_role, coalesce(p_metadata, '{}'::jsonb),
      left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('finance', p_entity_type, p_entity_id, p_entity_type || ':' || p_entity_id, p_action,
    p_actor_user_id, p_actor_role, '{}'::jsonb, coalesce(p_metadata, '{}'::jsonb),
    jsonb_build_object('requestId', p_request_id, 'workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
end;
$$;

create or replace function public.aw_recompute_request_totals(p_request_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare n numeric; v numeric;
begin
  select coalesce(sum(line_net), 0), coalesce(sum(line_vat), 0) into n, v from public.aw_request_lines where request_id = p_request_id;
  update public.aw_requests set net_total = n, vat_total = v, gross_total = n + v, version = version + 1 where id = p_request_id;
end;
$$;

create or replace function public.aw_custody_balance(p_request_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(case kind when 'collected' then amount else -amount end), 0)
    from public.contractor_custody_entries where request_id = p_request_id;
$$;

create or replace function public.aw_invoice_due(p_external_invoice_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select i.gross_amount - coalesce((select sum(a.amount) from public.finance_allocations a where a.external_invoice_id = i.id), 0)
    from public.aw_external_invoices i where i.id = p_external_invoice_id and i.kind = 'invoice';
$$;

-- Unallocated balance of a company money source (bank transfer in, or an external credit note).
create or replace function public.fin_source_available(p_kind text, p_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select case p_kind
    when 'bank_transaction' then (
      select t.amount
        - coalesce((select sum(a.amount) from public.finance_allocations a where a.source_kind = 'bank_transaction' and a.source_id = t.id), 0)
        - coalesce((select sum(f.amount) from public.finance_refunds f where f.source_kind = 'bank_transaction' and f.source_id = t.id), 0)
        - coalesce((select sum(c.amount) from public.finance_customer_receipts c where c.bank_transaction_id = t.id), 0)
        - coalesce((select sum(m.amount) from public.contractor_remittances m where m.bank_transaction_id = t.id), 0)
      from public.finance_bank_transactions t where t.id = p_id and t.direction = 'in')
    when 'credit_note' then (
      select i.gross_amount
        - coalesce((select sum(a.amount) from public.finance_allocations a where a.source_kind = 'credit_note' and a.source_id = i.id), 0)
        - coalesce((select sum(f.amount) from public.finance_refunds f where f.source_kind = 'credit_note' and f.source_id = i.id), 0)
      from public.aw_external_invoices i where i.id = p_id and i.kind = 'credit_note' and i.correction_id is not null)
  end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_parse_money', 'aw_parse_quantity', 'aw_line_amounts', 'aw_share',
      'aw_contractor_for_technician', 'aw_actor_is_system_owner', 'aw_require_actor', 'aw_idempotency_begin',
      'aw_idempotency_finish', 'aw_audit', 'aw_request_snapshot', 'aw_append_event', 'fin_append_event',
      'aw_recompute_request_totals', 'aw_custody_balance', 'aw_invoice_due', 'fin_source_available')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: `NOTICE:  task5 helpers: ok`.

- [ ] **Step 5: Append the static guard test**

```js
// edge-api/test/awFinanceMigrations.test.js (append)
import { readdir } from "node:fs/promises";

test("every accounting function is security invoker with an empty search_path and service_role only", async () => {
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const names = (await readdir(dir)).filter((name) => /^20261209\d{6}_(aw|fin)_/.test(name));
  assert.ok(names.length >= 1);
  for (const name of names) {
    const sql = await readFile(new URL(name, dir), "utf8");
    assert.doesNotMatch(sql, /security definer/i, name);
    const fns = [...sql.matchAll(/create or replace function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    for (const fn of fns) {
      const body = sql.slice(sql.indexOf(`function public.${fn}(`));
      assert.match(body.slice(0, 600), /security invoker\s+set search_path = ''/, `${name}:${fn}`);
      if (!fn.startsWith("guard_")) assert.ok(sql.includes(`'${fn}'`), `${name}:${fn} missing from the grant loop`);
    }
    assert.doesNotMatch(sql, /errcode = '40001'/, name);
  }
});
```

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261209093000_aw_helpers.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh edge-api/test/awFinanceMigrations.test.js
git commit -m "feat(aw-finance): money, share, contractor, idempotency and audit helpers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 6: Company profile, finance settings, customer accounts, proof files

**Files:**
- Create: `supabase/migrations/20261209093500_fin_party_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql` (append Task 6 block), `supabase/tests/run_aw_finance_checks.sh` (append file)

**Interfaces:**
- Consumes: Task 5 helpers.
- Produces:
  - `fin_save_supplier_profile(p_payload jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — system owner only (`FIN_OWNER_REQUIRED`); payload keys `legalNameAr, legalNameEn, brandNameAr, vatNumber, crNumber, addressLine, city, postalCode, phone, email`; inserts version `max+1`; returns `{id, version}`.
  - `fin_save_settings(p_expected_version integer, p_payout_owner_threshold text, p_late_collection_minutes integer, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — system owner only.
  - `fin_save_customer_account(p_account_id bigint, p_expected_version integer, p_payload jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — accountant only; `p_account_id null` creates; payload keys `kind, legalName, legalNameEn, vatStatus, vatNumber, crNumber, taxGroupVatNumber, address, phone, invoiceChannel, invoiceRecipient, paymentTermsDays, status`; duplicate entity → `FIN_ACCOUNT_DUPLICATE` (PT409).
  - `fin_save_customer_branch(p_account_id bigint, p_branch_id bigint, p_name text, p_address jsonb, p_status text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`.
  - `fin_attach_file(p_purpose text, p_object_key text, p_file_name text, p_content_type text, p_size_bytes integer, p_sha256 text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — technician (purpose `refund_proof`) or accountant; idempotent per `object_key` (returns existing id).
  - Read: `fin_read_supplier_profile() returns jsonb` (latest version or `{"configured":false}`), `fin_read_settings() returns jsonb`.

- [ ] **Step 1: Append the failing checks**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 6
do $$
declare acc bigint := (select id from fx where name = 'acc'); own bigint := (select id from fx where name = 'own');
  adm bigint := (select id from fx where name = 'adm'); res jsonb; caught text; company bigint;
begin
  begin
    perform public.fin_save_supplier_profile('{"legalNameAr":"x"}', gen_random_uuid(), repeat('c', 64), adm);
    raise exception 'plain admin saved the company profile';
  exception when others then if sqlerrm not like '%FIN_OWNER_REQUIRED%' then raise; end if; end;
  res := public.fin_save_supplier_profile(jsonb_build_object(
    'legalNameAr', 'شركة التركيب المحترف السريع', 'legalNameEn', 'Altarkib Almuharif Alsarie Company',
    'brandNameAr', 'تركيب برو', 'vatNumber', '313011062100003', 'crNumber', '7050108765',
    'addressLine', 'حي الغدير، اللؤلؤ', 'city', 'سيهات/القطيف', 'postalCode', '32451',
    'phone', '+966506112224', 'email', 'customer.service@trkeebpro.com'), gen_random_uuid(), repeat('d', 64), own);
  if (res->>'version')::int <> 1 then raise exception 'first profile version %', res; end if;
  if public.fin_read_supplier_profile()->>'legalNameEn' <> 'Altarkib Almuharif Alsarie Company' then raise exception 'read profile'; end if;

  res := public.fin_save_customer_account(null, null, jsonb_build_object(
    'kind', 'company', 'legalName', '[CHECK] Company A', 'vatStatus', 'registered', 'vatNumber', '300000000000003',
    'crNumber', '1010101010', 'address', jsonb_build_object('city', 'Riyadh', 'line', 'King Fahd Rd'),
    'invoiceChannel', 'email', 'invoiceRecipient', 'ap@example.test', 'paymentTermsDays', 30), gen_random_uuid(), repeat('e', 64), acc);
  company := (res->>'id')::bigint;
  insert into fx values ('company', company);
  begin
    perform public.fin_save_customer_account(null, null, jsonb_build_object(
      'kind', 'company', 'legalName', '[CHECK] Company A dup', 'vatStatus', 'registered', 'vatNumber', '300000000000003',
      'crNumber', '1010101010', 'address', jsonb_build_object('city', 'Riyadh')), gen_random_uuid(), repeat('f', 64), acc);
    raise exception 'duplicate entity accepted';
  exception when others then if sqlerrm not like '%FIN_ACCOUNT_DUPLICATE%' then raise; end if; end;
  res := public.fin_save_customer_branch(company, null, 'Branch Riyadh', '{"city":"Riyadh"}', 'active', gen_random_uuid(), repeat('0', 64), acc);
  insert into fx values ('branch', (res->>'id')::bigint);
  raise notice 'task6 parties: ok';
end;
$$;
```

(Keep the file's final `rollback;` as the last line; insert each new block above it.)

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.fin_save_supplier_profile(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209093500_fin_party_commands.sql

create or replace function public.fin_text(p_payload jsonb, p_key text, p_max integer, p_required boolean default false)
returns text language plpgsql immutable security invoker set search_path = '' as $$
declare v text := btrim(coalesce(p_payload->>p_key, ''));
begin
  if (p_required and v = '') or length(v) > p_max or (p_payload ? p_key and jsonb_typeof(p_payload->p_key) not in ('string', 'null')) then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001', detail = p_key;
  end if;
  return v;
end;
$$;

create or replace function public.fin_save_supplier_profile(
  p_payload jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; next_version integer; created public.finance_supplier_profiles%rowtype;
begin
  if not public.aw_actor_is_system_owner(p_actor_user_id) then raise exception 'FIN_OWNER_REQUIRED' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_supplier_profile', p_fingerprint);
  if replay is not null then return replay; end if;
  lock table public.finance_supplier_profiles in share row exclusive mode;
  select coalesce(max(version), 0) + 1 into next_version from public.finance_supplier_profiles;
  begin
    insert into public.finance_supplier_profiles (version, legal_name_ar, legal_name_en, brand_name_ar, vat_number, cr_number,
      address_line, city, postal_code, phone, email, created_by_user_id)
    values (next_version, public.fin_text(p_payload, 'legalNameAr', 300, true), public.fin_text(p_payload, 'legalNameEn', 300, true),
      public.fin_text(p_payload, 'brandNameAr', 120), public.fin_text(p_payload, 'vatNumber', 15, true),
      public.fin_text(p_payload, 'crNumber', 10, true), public.fin_text(p_payload, 'addressLine', 300, true),
      public.fin_text(p_payload, 'city', 120, true), public.fin_text(p_payload, 'postalCode', 5),
      public.fin_text(p_payload, 'phone', 40), public.fin_text(p_payload, 'email', 200), p_actor_user_id)
    returning * into created;
  exception when check_violation then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('supplier_profile', created.id, null, 'supplier_profile_saved', p_actor_user_id, 'admin',
    jsonb_build_object('version', created.version), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_supplier_profile', p_fingerprint,
    jsonb_build_object('id', created.id, 'version', created.version));
end;
$$;

create or replace function public.fin_read_supplier_profile()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((select jsonb_build_object('configured', true, 'id', p.id, 'version', p.version,
      'legalNameAr', p.legal_name_ar, 'legalNameEn', p.legal_name_en, 'brandNameAr', p.brand_name_ar,
      'vatNumber', p.vat_number, 'crNumber', p.cr_number, 'addressLine', p.address_line, 'city', p.city,
      'postalCode', p.postal_code, 'phone', p.phone, 'email', p.email, 'createdAt', p.created_at)
    from public.finance_supplier_profiles p order by p.version desc limit 1), jsonb_build_object('configured', false));
$$;

create or replace function public.fin_save_settings(
  p_expected_version integer, p_payout_owner_threshold text, p_late_collection_minutes integer,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s public.finance_settings%rowtype;
begin
  if not public.aw_actor_is_system_owner(p_actor_user_id) then raise exception 'FIN_OWNER_REQUIRED' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_settings', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into s from public.finance_settings where id for update;
  if s.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if p_late_collection_minutes is null or p_late_collection_minutes not between 1 and 1440 then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  update public.finance_settings set payout_owner_threshold = public.aw_parse_money(p_payout_owner_threshold),
    late_collection_minutes = p_late_collection_minutes, version = version + 1, updated_by_user_id = p_actor_user_id, updated_at = now()
    where id returning * into s;
  perform public.fin_append_event('finance_settings', 1, null, 'settings_saved', p_actor_user_id, 'admin',
    jsonb_build_object('payoutOwnerThreshold', s.payout_owner_threshold, 'lateCollectionMinutes', s.late_collection_minutes), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_settings', p_fingerprint,
    jsonb_build_object('version', s.version));
end;
$$;

create or replace function public.fin_read_settings()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('version', version, 'payoutOwnerThreshold', to_char(payout_owner_threshold, 'FM9999999990.00'),
    'lateCollectionMinutes', late_collection_minutes, 'updatedAt', updated_at) from public.finance_settings where id;
$$;

create or replace function public.fin_customer_account_json(p_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'legalName', a.legal_name, 'legalNameEn', a.legal_name_en,
    'vatStatus', a.vat_status, 'vatNumber', a.vat_number, 'crNumber', a.cr_number, 'taxGroupVatNumber', a.tax_group_vat_number,
    'address', a.address, 'phone', a.phone, 'invoiceChannel', a.invoice_channel, 'invoiceRecipient', a.invoice_recipient,
    'paymentTermsDays', a.payment_terms_days, 'status', a.status, 'version', a.version,
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'address', b.address, 'status', b.status) order by b.name)
      from public.customer_account_branches b where b.customer_account_id = a.id), '[]'::jsonb))
  from public.customer_accounts a where a.id = p_id;
$$;

create or replace function public.fin_save_customer_account(
  p_account_id bigint, p_expected_version integer, p_payload jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; before_state jsonb; acct public.customer_accounts%rowtype; allowed constant text[] := array[
  'kind', 'legalName', 'legalNameEn', 'vatStatus', 'vatNumber', 'crNumber', 'taxGroupVatNumber', 'address', 'phone',
  'invoiceChannel', 'invoiceRecipient', 'paymentTermsDays', 'status'];
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if jsonb_typeof(p_payload) <> 'object' or exists (select 1 from jsonb_object_keys(p_payload) k where k <> all(allowed)) then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_customer_account', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    if p_account_id is null then
      insert into public.customer_accounts (kind, legal_name, legal_name_en, vat_status, vat_number, cr_number, tax_group_vat_number,
        address, phone, invoice_channel, invoice_recipient, payment_terms_days, status, created_by_user_id, updated_by_user_id)
      values (p_payload->>'kind', public.fin_text(p_payload, 'legalName', 300, true), public.fin_text(p_payload, 'legalNameEn', 300),
        coalesce(p_payload->>'vatStatus', 'unknown'), nullif(public.fin_text(p_payload, 'vatNumber', 15), ''),
        nullif(public.fin_text(p_payload, 'crNumber', 10), ''), nullif(public.fin_text(p_payload, 'taxGroupVatNumber', 15), ''),
        coalesce(p_payload->'address', '{}'::jsonb), public.fin_text(p_payload, 'phone', 40), nullif(p_payload->>'invoiceChannel', ''),
        public.fin_text(p_payload, 'invoiceRecipient', 300), (p_payload->>'paymentTermsDays')::integer,
        coalesce(p_payload->>'status', 'active'), p_actor_user_id, p_actor_user_id)
      returning * into acct;
    else
      select * into acct from public.customer_accounts where id = p_account_id for update;
      if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
      if acct.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
      if p_payload ? 'kind' and p_payload->>'kind' <> acct.kind then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      before_state := public.fin_customer_account_json(acct.id);
      update public.customer_accounts set
        legal_name = coalesce(nullif(public.fin_text(p_payload, 'legalName', 300), ''), legal_name),
        legal_name_en = case when p_payload ? 'legalNameEn' then public.fin_text(p_payload, 'legalNameEn', 300) else legal_name_en end,
        vat_status = coalesce(p_payload->>'vatStatus', vat_status),
        vat_number = case when p_payload ? 'vatNumber' then nullif(public.fin_text(p_payload, 'vatNumber', 15), '') else vat_number end,
        cr_number = case when p_payload ? 'crNumber' then nullif(public.fin_text(p_payload, 'crNumber', 10), '') else cr_number end,
        tax_group_vat_number = case when p_payload ? 'taxGroupVatNumber' then nullif(public.fin_text(p_payload, 'taxGroupVatNumber', 15), '') else tax_group_vat_number end,
        address = coalesce(p_payload->'address', address), phone = case when p_payload ? 'phone' then public.fin_text(p_payload, 'phone', 40) else phone end,
        invoice_channel = case when p_payload ? 'invoiceChannel' then nullif(p_payload->>'invoiceChannel', '') else invoice_channel end,
        invoice_recipient = case when p_payload ? 'invoiceRecipient' then public.fin_text(p_payload, 'invoiceRecipient', 300) else invoice_recipient end,
        payment_terms_days = case when p_payload ? 'paymentTermsDays' then (p_payload->>'paymentTermsDays')::integer else payment_terms_days end,
        status = coalesce(p_payload->>'status', status), version = version + 1, updated_by_user_id = p_actor_user_id, updated_at = now()
      where id = acct.id returning * into acct;
    end if;
  exception
    when unique_violation then raise exception 'FIN_ACCOUNT_DUPLICATE' using errcode = 'PT409';
    when check_violation or invalid_text_representation then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  insert into public.customer_account_events (customer_account_id, action, before_state, after_state, actor_user_id, actor_role, worker_request_id)
    values (acct.id, case when p_account_id is null then 'created' else 'updated' end, before_state,
      public.fin_customer_account_json(acct.id), p_actor_user_id, 'accountant', left(coalesce(p_worker_request_id, ''), 200));
  perform public.aw_audit('finance', 'customer_account', acct.id, acct.legal_name, case when p_account_id is null then 'created' else 'updated' end,
    p_actor_user_id, 'accountant', before_state, public.fin_customer_account_json(acct.id), jsonb_build_object('workerRequestId', p_worker_request_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_customer_account', p_fingerprint,
    public.fin_customer_account_json(acct.id));
end;
$$;

create or replace function public.fin_save_customer_branch(
  p_account_id bigint, p_branch_id bigint, p_name text, p_address jsonb, p_status text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; b public.customer_account_branches%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_customer_branch', p_fingerprint);
  if replay is not null then return replay; end if;
  perform 1 from public.customer_accounts where id = p_account_id and kind = 'company' for update;
  if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  begin
    if p_branch_id is null then
      insert into public.customer_account_branches (customer_account_id, name, address, status, created_by_user_id)
        values (p_account_id, btrim(p_name), coalesce(p_address, '{}'::jsonb), coalesce(p_status, 'active'), p_actor_user_id) returning * into b;
    else
      update public.customer_account_branches set name = btrim(p_name), address = coalesce(p_address, address), status = coalesce(p_status, status)
        where id = p_branch_id and customer_account_id = p_account_id returning * into b;
      if not found then raise exception 'FIN_BRANCH_NOT_FOUND' using errcode = 'P0001'; end if;
    end if;
  exception
    when unique_violation then raise exception 'FIN_BRANCH_DUPLICATE' using errcode = 'PT409';
    when check_violation then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  insert into public.customer_account_events (customer_account_id, action, after_state, actor_user_id, actor_role, worker_request_id)
    values (p_account_id, case when p_branch_id is null then 'branch_created' else 'branch_updated' end,
      jsonb_build_object('branchId', b.id, 'name', b.name, 'status', b.status), p_actor_user_id, 'accountant', left(coalesce(p_worker_request_id, ''), 200));
  perform public.aw_audit('finance', 'customer_branch', b.id, b.name, 'saved', p_actor_user_id, 'accountant', null,
    jsonb_build_object('accountId', p_account_id, 'name', b.name), jsonb_build_object('workerRequestId', p_worker_request_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_customer_branch', p_fingerprint,
    jsonb_build_object('id', b.id, 'accountId', p_account_id, 'name', b.name, 'status', b.status));
end;
$$;

create or replace function public.fin_attach_file(
  p_purpose text, p_object_key text, p_file_name text, p_content_type text, p_size_bytes integer, p_sha256 text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_name text; f public.finance_files%rowtype;
begin
  role_name := public.aw_require_actor(p_actor_user_id, case when p_purpose = 'refund_proof' then array['technician', 'accountant'] else array['accountant'] end);
  select * into f from public.finance_files where object_key = p_object_key;
  if found then
    if f.purpose <> p_purpose or f.sha256 <> p_sha256 or f.uploaded_by_user_id <> p_actor_user_id then
      raise exception 'FIN_FILE_EXISTS' using errcode = 'PT409'; end if;
    return jsonb_build_object('id', f.id, 'replayed', true);
  end if;
  begin
    insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
      values (p_purpose, p_object_key, left(p_file_name, 200), p_content_type, p_size_bytes, p_sha256, p_actor_user_id) returning * into f;
  exception when check_violation then raise exception 'FIN_FILE_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('file', f.id, null, 'file_attached', p_actor_user_id, role_name,
    jsonb_build_object('purpose', f.purpose, 'sha256', f.sha256, 'sizeBytes', f.size_bytes), p_worker_request_id);
  return jsonb_build_object('id', f.id, 'replayed', false);
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_text', 'fin_save_supplier_profile', 'fin_read_supplier_profile', 'fin_save_settings',
      'fin_read_settings', 'fin_customer_account_json', 'fin_save_customer_account', 'fin_save_customer_branch', 'fin_attach_file')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices `task5 helpers: ok`, `task6 parties: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209093500_fin_party_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): company profile, settings, customer accounts and proof file commands

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 7: Submit (including increases), pricing decision, customer confirmation

**Files:**
- Create: `supabase/migrations/20261209094000_aw_pricing_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Task 5 helpers; catalog tables (`additional_work_catalog_state`, `additional_work_catalog_items`).
- Produces:
  - `aw_lock_request_for_technician(p_request_id bigint, p_actor_user_id bigint) returns public.aw_requests` (row lock; out-of-scope → `AW_REQUEST_NOT_FOUND`)
  - `aw_lock_request(p_request_id bigint, p_expected_version integer) returns public.aw_requests` (row lock + `AW_VERSION_CONFLICT` PT409)
  - `aw_next_action(p_request_id bigint) returns text` — one of `await_decision`, `confirm_customer_price`, `collect_full`, `collect_after_decision`, `await_company_approval`, `report_execution`, `await_review`, `record_refund_proof`, `none`
  - `aw_request_result(p_request_id bigint) returns jsonb` = `aw_request_snapshot(id) || {nextAction}`
  - `aw_submit_request(p_service_order_id bigint, p_buyer_kind text, p_lines jsonb, p_parent_request_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `aw_decide_pricing(p_request_id bigint, p_expected_version integer, p_lines jsonb, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `p_lines` items `{lineId, discount: "approve"|"reject"}` or `{lineId, customUnitPrice: "x.yy"}`
  - `aw_confirm_customer_price(p_request_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
- Line JSON accepted by submit: catalog `{catalogItemId:int, quantity:"q", discountRequested?:"x.yy", discountReason?:text}`; custom `{labelAr, unitAr, labelEn?, unitEn?, quantity:"q"}`. No price key is accepted from the technician (`AW_LINE_INVALID`).

- [ ] **Step 1: Append the failing checks (test helpers + acceptance «R1-1», «discount», «custom», «increase»)**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 7
create function pg_temp.fx_order() returns bigint language sql as $f$
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
  values ('[CHECK] customer', '0500000001', 'Riyadh street 2', 'Riyadh', 'scheduled', (select id from fx where name = 'tech'), 'split')
  returning id;
$f$;
create function pg_temp.fp(p text) returns text language sql as $f$ select encode(sha256(convert_to(p, 'UTF8')), 'hex'); $f$;

do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); res jsonb; again jsonb; rid bigint; lid bigint; k uuid := gen_random_uuid();
begin
  -- R1-1: list item 100.00, 15%, no discount -> 115.00 collectable at once.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), null, k, pg_temp.fp('r1-1'), techu);
  if res->>'status' <> 'awaiting_payment' or res->>'grossTotal' <> '115.00' or res->>'nextAction' <> 'collect_full' then
    raise exception 'R1-1 %', res; end if;
  again := public.aw_submit_request(null, 'individual', '[]', null, k, pg_temp.fp('r1-1'), techu);
  if again->>'replayed' <> 'true' or again->>'id' <> res->>'id' then raise exception 'replay %', again; end if;
  insert into fx values ('req_full', (res->>'id')::bigint);

  -- Price key from the technician is refused.
  begin
    perform public.aw_submit_request(pg_temp.fx_order(), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'unitPrice', '50.00')), null, gen_random_uuid(), pg_temp.fp('x'), techu);
    raise exception 'price accepted from technician';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;

  -- Discount 10.00 requested -> pricing_pending; approve -> 90.00 + 13.50 = 103.50.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'عميل دائم')),
    null, gen_random_uuid(), pg_temp.fp('disc'), techu);
  if res->>'status' <> 'pricing_pending' or res->>'nextAction' <> 'await_decision' then raise exception 'discount pending %', res; end if;
  rid := (res->>'id')::bigint; lid := (res->'lines'->0->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', lid, 'discount', 'approve')),
    'موافقة', gen_random_uuid(), pg_temp.fp('dec'), acc);
  if res->>'status' <> 'awaiting_payment' or res->>'grossTotal' <> '103.50' or res->>'nextAction' <> 'collect_after_decision' then
    raise exception 'discount approved %', res; end if;
  insert into fx values ('req_disc', rid);

  -- Rejected discount keeps 115.00.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'x')),
    null, gen_random_uuid(), pg_temp.fp('rej'), techu);
  res := public.aw_decide_pricing((res->>'id')::bigint, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'reject')), '', gen_random_uuid(), pg_temp.fp('rej2'), acc);
  if res->>'grossTotal' <> '115.00' then raise exception 'rejected discount %', res; end if;

  -- Custom line: accountant prices, technician confirms customer acceptance.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('labelAr', 'فك مكيف قديم', 'unitAr', 'قطعة', 'quantity', '2')), null, gen_random_uuid(), pg_temp.fp('cus'), techu);
  rid := (res->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'customUnitPrice', '50.00')), '', gen_random_uuid(), pg_temp.fp('cus2'), acc);
  if res->>'status' <> 'awaiting_customer_confirmation' or res->>'grossTotal' <> '115.00' then raise exception 'custom priced %', res; end if;
  res := public.aw_confirm_customer_price(rid, (res->>'version')::int, gen_random_uuid(), pg_temp.fp('cus3'), techu);
  if res->>'status' <> 'awaiting_payment' then raise exception 'customer confirmed %', res; end if;

  -- Increase on an unpaid parent is refused.
  begin
    perform public.aw_submit_request((select service_order_id from public.aw_requests where id = (select id from fx where name = 'req_full')), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), (select id from fx where name = 'req_full'),
      gen_random_uuid(), pg_temp.fp('inc'), techu);
    raise exception 'increase on unpaid parent';
  exception when others then if sqlerrm not like '%AW_PARENT_NOT_PAID%' then raise; end if; end;
  raise notice 'task7 pricing: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_submit_request(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209094000_aw_pricing_commands.sql
-- Spec 2026-12-03, first table: list price -> collect at once; discount -> accountant decides;
-- custom item -> accountant prices, technician confirms customer acceptance. The technician has no
-- command that writes a unit price or an approved discount.

create or replace function public.aw_lock_request_for_technician(p_request_id bigint, p_actor_user_id bigint)
returns public.aw_requests language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found or r.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001';
  end if;
  return r;
end;
$$;

create or replace function public.aw_lock_request(p_request_id bigint, p_expected_version integer)
returns public.aw_requests language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype;
begin
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_expected_version is null or r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  return r;
end;
$$;

create or replace function public.aw_next_action(p_request_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.finance_refunds f where f.request_id = r.id and f.payer = 'contractor' and f.status = 'approved') then 'record_refund_proof'
    when r.status = 'pricing_pending' then 'await_decision'
    when r.status = 'awaiting_customer_confirmation' then 'confirm_customer_price'
    when r.status = 'awaiting_payment' and exists (select 1 from public.aw_pricing_decisions d where d.request_id = r.id) then 'collect_after_decision'
    when r.status = 'awaiting_payment' then 'collect_full'
    when r.status = 'awaiting_company_approval' then 'await_company_approval'
    when r.status = 'ready_to_execute' and r.cancellation_requested_at is null then 'report_execution'
    when r.status = 'execution_reported' then 'await_review'
    else 'none' end
  from public.aw_requests r where r.id = p_request_id;
$$;

create or replace function public.aw_request_result(p_request_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.aw_request_snapshot(p_request_id) || jsonb_build_object('nextAction', public.aw_next_action(p_request_id));
$$;

create or replace function public.aw_submit_request(
  p_service_order_id bigint, p_buyer_kind text, p_lines jsonb, p_parent_request_id bigint,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  eligible constant text[] := array['scheduled', 'assigned', 'in_transit', 'delayed', 'completed'];
  replay jsonb; o record; parent public.aw_requests%rowtype; state public.additional_work_catalog_state%rowtype;
  item public.additional_work_catalog_items%rowtype; created public.aw_requests%rowtype;
  line jsonb; n integer := 0; qty numeric; disc numeric; reason text; a record; needs_pricing boolean := false;
  seen bigint[] := '{}';
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_submit_request', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_buyer_kind not in ('individual', 'company') then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20 then
    raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;

  select id, technician_id, status, customer_name, phone, address, city into o
    from public.service_orders where id = p_service_order_id for update;
  if not found or o.technician_id is null
     or o.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  if not (o.status = any(eligible)) then raise exception 'AW_ORDER_NOT_ELIGIBLE' using errcode = 'PT409'; end if;

  if p_parent_request_id is not null then
    select * into parent from public.aw_requests where id = p_parent_request_id for update;
    if not found or parent.service_order_id <> o.id then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
    if parent.price_locked_at is null or parent.status in ('cancellation_pending_refund', 'canceled_refunded') then
      raise exception 'AW_PARENT_NOT_PAID' using errcode = 'PT409'; end if;
    if parent.buyer_kind <> p_buyer_kind then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  elsif exists (select 1 from public.aw_requests where service_order_id = o.id and parent_request_id is null
                 and status not in ('closed', 'canceled_before_payment', 'canceled_refunded')) then
    raise exception 'AW_OPEN_REQUEST_EXISTS' using errcode = 'PT409';
  end if;

  -- Final initial status is known from the payload (the guard has no awaiting_payment > pricing_pending edge).
  needs_pricing := exists (select 1 from jsonb_array_elements(p_lines) x
    where jsonb_typeof(x) = 'object' and (not x ? 'catalogItemId' or coalesce(x->>'discountRequested', '0.00') <> '0.00'));
  select * into state from public.additional_work_catalog_state where id for share;
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id,
    parent_request_id, buyer_kind, customer_account_id, branch_id, execution_site, status, catalog_version, vat_rate,
    net_total, vat_total, gross_total)
  values ('AWR-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-' || lpad(nextval('public.aw_request_number_seq')::text, 6, '0'),
    o.id, o.technician_id, public.aw_contractor_for_technician(o.technician_id), p_actor_user_id, p_parent_request_id, p_buyer_kind,
    parent.customer_account_id, parent.branch_id,
    jsonb_build_object('customerName', coalesce(o.customer_name, ''), 'address', coalesce(o.address, ''), 'city', coalesce(o.city, '')),
    case when needs_pricing then 'pricing_pending' when p_buyer_kind = 'company' then 'awaiting_company_approval' else 'awaiting_payment' end,
    state.catalog_version, state.vat_rate, 0, 0, 0)
  returning * into created;

  for line in select value from jsonb_array_elements(p_lines) loop
    n := n + 1;
    if jsonb_typeof(line) <> 'object' then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    if line ? 'catalogItemId' then
      if exists (select 1 from jsonb_object_keys(line) k where k not in ('catalogItemId', 'quantity', 'discountRequested', 'discountReason')) then
        raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      select * into item from public.additional_work_catalog_items where id = (line->>'catalogItemId')::bigint and status = 'active';
      if not found then raise exception 'AW_CATALOG_ITEM_UNAVAILABLE' using errcode = 'P0001'; end if;
      if item.id = any(seen) then raise exception 'AW_CATALOG_ITEM_DUPLICATE' using errcode = 'P0001'; end if;
      seen := seen || item.id;
      qty := public.aw_parse_quantity(line->>'quantity');
      if qty <= 0 or qty > item.max_quantity or (item.quantity_kind = 'integer' and qty <> trunc(qty)) then
        raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      disc := case when line ? 'discountRequested' then public.aw_parse_money(line->>'discountRequested') else 0 end;
      reason := left(btrim(coalesce(line->>'discountReason', '')), 500);
      if disc > 0 and reason = '' then raise exception 'AW_DISCOUNT_REASON_REQUIRED' using errcode = 'P0001'; end if;
      if disc > round(qty * item.reference_unit_price, 2) then raise exception 'AW_DISCOUNT_EXCEEDS_LINE' using errcode = 'P0001'; end if;
      select * into a from public.aw_line_amounts(qty, item.reference_unit_price, 0, state.vat_rate);
      insert into public.aw_request_lines (request_id, line_no, catalog_item_id, label_ar, label_en, unit_ar, unit_en, pricing_kind,
        list_unit_price, ordered_quantity, discount_requested, discount_reason, discount_status, vat_rate, line_net, line_vat, line_gross)
      values (created.id, n, item.id, item.label_ar, item.label_en, item.unit_ar, item.unit_en, 'list', item.reference_unit_price, qty,
        disc, case when disc > 0 then reason else '' end, case when disc > 0 then 'pending' else 'none' end, state.vat_rate,
        a.line_net, a.line_vat, a.line_gross);
    else
      if exists (select 1 from jsonb_object_keys(line) k where k not in ('labelAr', 'labelEn', 'unitAr', 'unitEn', 'quantity')) then
        raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      qty := public.aw_parse_quantity(line->>'quantity');
      if qty <= 0 then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      insert into public.aw_request_lines (request_id, line_no, label_ar, label_en, unit_ar, unit_en, pricing_kind, ordered_quantity,
        vat_rate, line_net, line_vat, line_gross)
      values (created.id, n, public.fin_text(line, 'labelAr', 300, true), public.fin_text(line, 'labelEn', 300),
        public.fin_text(line, 'unitAr', 60, true), public.fin_text(line, 'unitEn', 60), 'custom', qty, state.vat_rate, 0, 0, 0);
    end if;
  end loop;

  perform public.aw_recompute_request_totals(created.id);
  perform public.aw_append_event(created.id, 'submitted', null, (select status from public.aw_requests where id = created.id),
    p_actor_user_id, 'technician', '', p_worker_request_id,
    jsonb_build_object('lineCount', n, 'parentRequestId', p_parent_request_id, 'serviceOrderId', o.id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_submit_request', p_fingerprint,
    public.aw_request_result(created.id));
end;
$$;

create or replace function public.aw_decide_pricing(
  p_request_id bigint, p_expected_version integer, p_lines jsonb, p_note text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; l public.aw_request_lines%rowtype; d jsonb; price numeric; a record;
  priced_custom boolean := false; next_status text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_decide_pricing', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.submitted_by_user_id = p_actor_user_id then raise exception 'AW_SELF_DECISION_FORBIDDEN' using errcode = 'P0001'; end if;
  if r.status <> 'pricing_pending' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20 then
    raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;

  for d in select value from jsonb_array_elements(p_lines) loop
    select * into l from public.aw_request_lines where id = (d->>'lineId')::bigint and request_id = r.id for update;
    if not found then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    if d ? 'discount' and l.discount_status = 'pending' and d->>'discount' in ('approve', 'reject') and not d ? 'customUnitPrice' then
      update public.aw_request_lines set discount_status = case when d->>'discount' = 'approve' then 'approved' else 'rejected' end,
        discount_approved = case when d->>'discount' = 'approve' then discount_requested else 0 end
        where id = l.id returning * into l;
      insert into public.aw_pricing_decisions (request_id, line_id, decision, amount, note, actor_user_id)
        values (r.id, l.id, case when d->>'discount' = 'approve' then 'discount_approved' else 'discount_rejected' end,
          l.discount_requested, left(coalesce(p_note, ''), 1000), p_actor_user_id);
    elsif d ? 'customUnitPrice' and l.pricing_kind = 'custom' and l.custom_unit_price is null and not d ? 'discount' then
      price := public.aw_parse_money(d->>'customUnitPrice');
      update public.aw_request_lines set custom_unit_price = price where id = l.id returning * into l;
      insert into public.aw_pricing_decisions (request_id, line_id, decision, amount, note, actor_user_id)
        values (r.id, l.id, 'custom_priced', price, left(coalesce(p_note, ''), 1000), p_actor_user_id);
      priced_custom := true;
    else
      raise exception 'AW_LINE_INVALID' using errcode = 'P0001';
    end if;
    select * into a from public.aw_line_amounts(l.ordered_quantity, coalesce(l.list_unit_price, l.custom_unit_price), l.discount_approved, l.vat_rate);
    update public.aw_request_lines set line_net = a.line_net, line_vat = a.line_vat, line_gross = a.line_gross where id = l.id;
  end loop;

  if exists (select 1 from public.aw_request_lines where request_id = r.id
             and (discount_status = 'pending' or (pricing_kind = 'custom' and custom_unit_price is null))) then
    raise exception 'AW_DECISION_INCOMPLETE' using errcode = 'P0001';
  end if;
  perform public.aw_recompute_request_totals(r.id);
  next_status := case when priced_custom then 'awaiting_customer_confirmation'
    when r.buyer_kind = 'company' then 'awaiting_company_approval' else 'awaiting_payment' end;
  update public.aw_requests set status = next_status, version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'pricing_decided', r.status, next_status, p_actor_user_id, 'accountant', p_note,
    p_worker_request_id, jsonb_build_object('lines', p_lines));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_decide_pricing', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_confirm_customer_price(
  p_request_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; next_status text;
begin
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_confirm_customer_price', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if r.status <> 'awaiting_customer_confirmation' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  next_status := case when r.buyer_kind = 'company' then 'awaiting_company_approval' else 'awaiting_payment' end;
  update public.aw_requests set status = next_status, customer_confirmed_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'customer_price_confirmed', r.status, next_status, p_actor_user_id, 'technician', '', p_worker_request_id, '{}');
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_confirm_customer_price', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_lock_request_for_technician', 'aw_lock_request', 'aw_next_action',
      'aw_request_result', 'aw_submit_request', 'aw_decide_pricing', 'aw_confirm_customer_price')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task7 pricing: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209094000_aw_pricing_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): submit, pricing decision and customer confirmation commands

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 8: Company buyer, company approval, technician cancellation request

**Files:**
- Create: `supabase/migrations/20261209094500_aw_buyer_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–7 (`aw_lock_request`, `aw_lock_request_for_technician`, `aw_request_result`, `fin_text`).
- Produces:
  - `aw_assign_buyer(p_request_id bigint, p_expected_version integer, p_customer_account_id bigint, p_branch_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `aw_record_company_approval(p_request_id bigint, p_expected_version integer, p_representative_name text, p_approved_gross text, p_reference text, p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `aw_request_cancellation(p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — before payment cancels at once (`canceled_before_payment`); in `ready_to_execute` it only records `cancellation_requested_at` for the accountant.

- [ ] **Step 1: Append the failing checks**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 8
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); company bigint := (select id from fx where name = 'company');
  res jsonb; rid bigint;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'company',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '10', 'discountRequested', '100.00', 'discountReason', 'عقد سنوي')),
    null, gen_random_uuid(), pg_temp.fp('co1'), techu);
  rid := (res->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'approve')), '', gen_random_uuid(), pg_temp.fp('co2'), acc);
  if res->>'status' <> 'awaiting_company_approval' or res->>'grossTotal' <> '1035.00' then raise exception 'company priced %', res; end if;
  begin
    perform public.aw_record_company_approval(rid, (res->>'version')::int, 'م. خالد', '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co3'), acc);
    raise exception 'approval without buyer';
  exception when others then if sqlerrm not like '%AW_BUYER_REQUIRED%' then raise; end if; end;
  res := public.aw_assign_buyer(rid, (res->>'version')::int, company, (select id from fx where name = 'branch'), gen_random_uuid(), pg_temp.fp('co4'), acc);
  begin
    perform public.aw_record_company_approval(rid, (res->>'version')::int, 'م. خالد', '1000.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co5'), acc);
    raise exception 'approval below due';
  exception when others then if sqlerrm not like '%AW_APPROVAL_BELOW_DUE%' then raise; end if; end;
  res := public.aw_record_company_approval(rid, (res->>'version')::int, 'م. خالد', '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co6'), acc);
  if res->>'status' <> 'ready_to_execute' or res->>'priceLockedAt' is null or res->>'nextAction' <> 'report_execution' then
    raise exception 'company approved %', res; end if;
  insert into fx values ('req_company', rid);

  -- Technician cancels before payment: immediate, no money.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('cb1'), techu);
  res := public.aw_request_cancellation((res->>'id')::bigint, (res->>'version')::int, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('cb2'), techu);
  if res->>'status' <> 'canceled_before_payment' then raise exception 'cancel before payment %', res; end if;
  raise notice 'task8 buyer: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_assign_buyer(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209094500_aw_buyer_commands.sql

create or replace function public.aw_assign_buyer(
  p_request_id bigint, p_expected_version integer, p_customer_account_id bigint, p_branch_id bigint,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; acct public.customer_accounts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_assign_buyer', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.buyer_kind <> 'company' or r.status not in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval') then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  select * into acct from public.customer_accounts where id = p_customer_account_id for share;
  if not found or acct.kind <> 'company' then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  if acct.status <> 'active' then raise exception 'FIN_ACCOUNT_NEEDS_REVIEW' using errcode = 'PT409'; end if;
  if p_branch_id is not null and not exists (select 1 from public.customer_account_branches
      where id = p_branch_id and customer_account_id = acct.id and status = 'active') then
    raise exception 'FIN_BRANCH_NOT_FOUND' using errcode = 'P0001'; end if;
  update public.aw_requests set customer_account_id = acct.id, branch_id = p_branch_id, version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'buyer_assigned', r.status, r.status, p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('customerAccountId', acct.id, 'branchId', p_branch_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_assign_buyer', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_record_company_approval(
  p_request_id bigint, p_expected_version integer, p_representative_name text, p_approved_gross text, p_reference text,
  p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; approved numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_record_company_approval', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.status <> 'awaiting_company_approval' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if r.customer_account_id is null then raise exception 'AW_BUYER_REQUIRED' using errcode = 'PT409'; end if;
  approved := public.aw_parse_money(p_approved_gross);
  if approved < r.gross_total then raise exception 'AW_APPROVAL_BELOW_DUE' using errcode = 'P0001'; end if;
  if p_evidence_file_id is not null and not exists (select 1 from public.finance_files where id = p_evidence_file_id and purpose = 'company_approval') then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001'; end if;
  begin
    insert into public.aw_company_approvals (request_id, representative_name, approved_gross, reference, evidence_file_id, recorded_by_user_id)
      values (r.id, btrim(p_representative_name), approved, btrim(p_reference), p_evidence_file_id, p_actor_user_id);
  exception when check_violation then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'company_approved', r.status, 'ready_to_execute', p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('approvedGross', approved, 'reference', btrim(p_reference)));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_record_company_approval', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_request_cancellation(
  p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; reason text := left(btrim(coalesce(p_reason, '')), 1000);
begin
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_request_cancellation', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval') then
    update public.aw_requests set status = 'canceled_before_payment', cancel_reason = reason, version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'canceled_before_payment', r.status, 'canceled_before_payment', p_actor_user_id, 'technician',
      reason, p_worker_request_id, '{}');
  elsif r.status = 'ready_to_execute' and r.cancellation_requested_at is null then
    update public.aw_requests set cancellation_requested_at = now(), cancellation_request_reason = reason, version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'cancellation_requested', r.status, r.status, p_actor_user_id, 'technician', reason, p_worker_request_id, '{}');
  else
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_request_cancellation', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_assign_buyer', 'aw_record_company_approval', 'aw_request_cancellation')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task8 buyer: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209094500_aw_buyer_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): company buyer, company approval and cancellation request commands

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 9: Collection, bank transactions, direct transfer, contractor remittance

**Files:**
- Create: `supabase/migrations/20261209095000_fin_collection_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–8.
- Produces:
  - `fin_record_contractor_collection(p_request_id bigint, p_expected_version integer, p_amount text, p_received_at timestamptz, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` → `aw_request_result || {receiptId, lateRecording}`
  - `fin_record_bank_transaction(p_direction text, p_value_date date, p_amount text, p_bank_reference text, p_counterparty text, p_purpose text, p_customer_account_id bigint, p_contractor_technician_id bigint, p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` → `{id, available}`
  - `fin_verify_direct_transfer(p_request_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_received_at timestamptz, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `fin_match_contractor_remittance(p_bank_transaction_id bigint, p_request_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `fin_mark_payable_ready(p_request_id bigint) returns void` (internal; awaiting_funds → ready when funds are verified)
- Codes: `AW_COLLECTION_BLOCKED_PENDING_DECISION` (PT409), `AW_AMOUNT_MISMATCH` (P0001 → 422, nothing written), `AW_ALREADY_PAID` (PT409), `AW_RECEIVED_AT_INVALID`, `FIN_BANK_TRANSACTION_EXISTS` (PT409), `FIN_AMOUNT_MISMATCH`, `FIN_SOURCE_ALREADY_USED` (PT409), `FIN_REMITTANCE_AMOUNT_MISMATCH` (PT409), `FIN_REMITTANCE_CONTRACTOR_MISMATCH` (PT409), `FIN_REFUND_PENDING` (PT409).

- [ ] **Step 1: Append the failing checks (spec «اختبار قبول» lines 99 and 107, R1-2, R1-6, aggregated remittance)**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 9
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  tm bigint := (select id from fx where name = 'tm'); pipe bigint := (select id from fx where name = 'pipe');
  rid bigint := (select id from fx where name = 'req_full'); v int; res jsonb; txn bigint; r2 bigint; r3 bigint; caught text;
  riyadh_2350 timestamptz := ((now() at time zone 'Asia/Riyadh')::date - 1 + time '23:50') at time zone 'Asia/Riyadh';
begin
  v := (select version from public.aw_requests where id = rid);
  foreach caught in array array['100.00', '115.01'] loop
    begin
      perform public.fin_record_contractor_collection(rid, v, caught, now(), gen_random_uuid(), pg_temp.fp(caught), techu);
      raise exception 'accepted %', caught;
    exception when others then if sqlerrm not like '%AW_AMOUNT_MISMATCH%' then raise; end if; end;
  end loop;
  if exists (select 1 from public.finance_customer_receipts where request_id = rid) then raise exception 'mismatch wrote a receipt'; end if;
  -- C-1 accepted once; R1-6: received yesterday 23:50 Riyadh, recorded now -> flagged as a late recording.
  res := public.fin_record_contractor_collection(rid, v, '115.00', riyadh_2350, '22222222-2222-4222-8222-222222222222', pg_temp.fp('c115'), techu);
  if res->>'status' <> 'ready_to_execute' or res->>'lateRecording' <> 'true' then raise exception 'collect 115 / R1-6 %', res; end if;
  res := public.fin_record_contractor_collection(rid, v, '115.00', riyadh_2350, '22222222-2222-4222-8222-222222222222', pg_temp.fp('c115'), techu);
  if res->>'replayed' <> 'true' then raise exception 'collection replay %', res; end if;
  begin
    perform public.fin_record_contractor_collection(rid, v + 1, '115.00', now(), gen_random_uuid(), pg_temp.fp('c115b'), techu);
    raise exception 'second collection';
  exception when others then if sqlerrm not like '%AW_ALREADY_PAID%' then raise; end if; end;
  if (select count(*) from public.finance_customer_receipts where request_id = rid) <> 1 then raise exception 'one receipt'; end if;
  if public.aw_custody_balance(rid) <> 115.00 then raise exception 'custody 115'; end if;
  if not exists (select 1 from public.contractor_payables where request_id = rid
                 and status = 'awaiting_funds' and amount = 100.00 and rule = 'net_of_vat_v1') then
    raise exception 'payable awaiting funds 100.00 net of VAT'; end if;

  -- Pending decision blocks collection.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'x')),
    null, gen_random_uuid(), pg_temp.fp('blk'), techu);
  begin
    perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('blk2'), techu);
    raise exception 'collected while pending';
  exception when others then if sqlerrm not like '%AW_COLLECTION_BLOCKED_PENDING_DECISION%' then raise; end if; end;

  -- After an approved discount, 103.50 is the accepted amount.
  res := public.fin_record_contractor_collection((select id from fx where name = 'req_disc'),
    (select version from public.aw_requests where id = (select id from fx where name = 'req_disc')), '103.50', now(), gen_random_uuid(), pg_temp.fp('d1035'), techu);
  if res->>'status' <> 'ready_to_execute' then raise exception 'discounted collection %', res; end if;

  -- R1-2: remittance next morning matches one request; no new receipt.
  res := public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'RMT-0001', 'tm', 'contractor_remittance',
    null, tm, null, gen_random_uuid(), pg_temp.fp('b1'), acc);
  txn := (res->>'id')::bigint;
  res := public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('m1'), acc);
  if (select status from public.finance_customer_receipts where request_id = rid) <> 'verified' then raise exception 'receipt verified'; end if;
  if (select received_at from public.finance_customer_receipts where request_id = rid) <> riyadh_2350 then raise exception 'received_at kept'; end if;
  if public.aw_custody_balance(rid) <> 0 then raise exception 'custody cleared'; end if;
  if (select status from public.contractor_payables where request_id = rid) <> 'ready' then raise exception 'payable ready'; end if;
  begin
    perform public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'RMT-0001', 'tm', 'contractor_remittance',
      null, tm, null, gen_random_uuid(), pg_temp.fp('b1dup'), acc);
    raise exception 'duplicate bank line';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_EXISTS%' then raise; end if; end;

  -- Aggregated remittance for two requests marks neither.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('ag1'), techu); r2 := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(r2, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('ag2'), techu);
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('ag3'), techu); r3 := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(r3, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('ag4'), techu);
  res := public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '230.00', 'RMT-AGG', 'tm', 'contractor_remittance',
    null, tm, null, gen_random_uuid(), pg_temp.fp('ag5'), acc);
  begin
    perform public.fin_match_contractor_remittance((res->>'id')::bigint, r2, gen_random_uuid(), pg_temp.fp('ag6'), acc);
    raise exception 'aggregated matched';
  exception when others then if sqlerrm not like '%FIN_REMITTANCE_AMOUNT_MISMATCH%' then raise; end if; end;
  if exists (select 1 from public.contractor_remittances where request_id in (r2, r3)) then raise exception 'aggregated marked'; end if;
  insert into fx values ('req_custody', r2);

  -- Direct transfer for an individual: exact amount verified by the accountant.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('dt1'), techu);
  txn := (public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'DT-0001', 'customer', 'customer_receipt',
    null, null, null, gen_random_uuid(), pg_temp.fp('dt2'), acc)->>'id')::bigint;
  res := public.fin_verify_direct_transfer((res->>'id')::bigint, (res->>'version')::int, txn, now() - interval '1 hour', gen_random_uuid(), pg_temp.fp('dt3'), acc);
  if res->>'status' <> 'ready_to_execute' then raise exception 'direct transfer %', res; end if;
  if (select status from public.contractor_payables where request_id = (res->>'id')::bigint) <> 'ready' then raise exception 'direct payable ready'; end if;
  insert into fx values ('req_direct', (res->>'id')::bigint);
  raise notice 'task9 collection: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.fin_record_contractor_collection(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209095000_fin_collection_commands.sql
-- One full payment per request, equal to the final due to the halala (spec line 97). A mismatch
-- raises before any row is written. Collection locks the price (spec line 11).

create or replace function public.fin_mark_payable_ready(p_request_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.contractor_payables set status = 'ready', ready_at = now(), version = version + 1, updated_at = now()
   where request_id = p_request_id and status = 'awaiting_funds' and amount > 0;
end;
$$;

create or replace function public.fin_record_contractor_collection(
  p_request_id bigint, p_expected_version integer, p_amount text, p_received_at timestamptz,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; amount numeric; tech_id bigint; receipt public.finance_customer_receipts%rowtype;
  late_minutes integer;
begin
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_contractor_collection', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation') then
    raise exception 'AW_COLLECTION_BLOCKED_PENDING_DECISION' using errcode = 'PT409'; end if;
  if exists (select 1 from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified')) then
    raise exception 'AW_ALREADY_PAID' using errcode = 'PT409'; end if;
  if r.status <> 'awaiting_payment' or r.buyer_kind <> 'individual' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  amount := public.aw_parse_money(p_amount);
  if amount <> r.gross_total then raise exception 'AW_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  if p_received_at is null or p_received_at > now() + interval '5 minutes' or p_received_at < r.created_at - interval '5 minutes' then
    raise exception 'AW_RECEIVED_AT_INVALID' using errcode = 'P0001'; end if;
  select id into tech_id from public.technicians where user_id = p_actor_user_id order by id limit 1;
  select late_collection_minutes into late_minutes from public.finance_settings where id;
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, late_recording, received_by_technician_id,
    recorded_by_user_id, status)
  values (r.id, 'contractor_collected', amount, p_received_at, now() - p_received_at > make_interval(mins => late_minutes),
    coalesce(tech_id, r.technician_id), p_actor_user_id, 'recorded')
  returning * into receipt;
  insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
    values (r.contractor_technician_id, r.id, 'collected', amount, 'receipt', receipt.id);
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
    values (r.id, r.contractor_technician_id, r.gross_total, r.vat_total, r.net_total, r.net_total,
      case when r.net_total > 0 then 'awaiting_funds' else 'canceled' end);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'collected_by_contractor', r.status, 'ready_to_execute', p_actor_user_id, 'technician', '',
    p_worker_request_id, jsonb_build_object('receiptId', receipt.id, 'amount', amount, 'receivedAt', p_received_at, 'lateRecording', receipt.late_recording));
  perform public.fin_append_event('receipt', receipt.id, r.id, 'recorded', p_actor_user_id, 'technician',
    jsonb_build_object('amount', amount, 'method', receipt.method), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_contractor_collection', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('receiptId', receipt.id, 'lateRecording', receipt.late_recording));
end;
$$;

create or replace function public.fin_record_bank_transaction(
  p_direction text, p_value_date date, p_amount text, p_bank_reference text, p_counterparty text, p_purpose text,
  p_customer_account_id bigint, p_contractor_technician_id bigint, p_evidence_file_id bigint,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; t public.finance_bank_transactions%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_bank_transaction', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_value_date is null or p_value_date > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'FIN_VALUE_DATE_INVALID' using errcode = 'P0001'; end if;
  if p_contractor_technician_id is not null and public.aw_contractor_for_technician(p_contractor_technician_id) <> p_contractor_technician_id then
    raise exception 'FIN_CONTRACTOR_INVALID' using errcode = 'P0001'; end if;
  begin
    insert into public.finance_bank_transactions (direction, value_date, amount, bank_reference, counterparty, purpose,
      customer_account_id, contractor_technician_id, evidence_file_id, recorded_by_user_id)
    values (p_direction, p_value_date, public.aw_parse_money(p_amount), btrim(p_bank_reference), left(btrim(coalesce(p_counterparty, '')), 300),
      p_purpose, p_customer_account_id, p_contractor_technician_id, p_evidence_file_id, p_actor_user_id)
    returning * into t;
  exception
    when unique_violation then raise exception 'FIN_BANK_TRANSACTION_EXISTS' using errcode = 'PT409';
    when check_violation or foreign_key_violation then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('bank_transaction', t.id, null, 'recorded', p_actor_user_id, 'accountant',
    jsonb_build_object('direction', t.direction, 'amount', t.amount, 'purpose', t.purpose, 'valueDate', t.value_date), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_bank_transaction', p_fingerprint,
    jsonb_build_object('id', t.id, 'available', to_char(coalesce(public.fin_source_available('bank_transaction', t.id), 0), 'FM9999999990.00')));
end;
$$;

create or replace function public.fin_verify_direct_transfer(
  p_request_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_received_at timestamptz,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; t public.finance_bank_transactions%rowtype; receipt public.finance_customer_receipts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_verify_direct_transfer', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation') then
    raise exception 'AW_COLLECTION_BLOCKED_PENDING_DECISION' using errcode = 'PT409'; end if;
  if r.status <> 'awaiting_payment' or r.buyer_kind <> 'individual' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'in' or t.purpose <> 'customer_receipt' then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  if public.fin_source_available('bank_transaction', t.id) <> t.amount then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> r.gross_total then raise exception 'FIN_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  if p_received_at is null or p_received_at > now() + interval '5 minutes' then raise exception 'AW_RECEIVED_AT_INVALID' using errcode = 'P0001'; end if;
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, late_recording, recorded_by_user_id, status,
    verified_at, verified_by_user_id, bank_transaction_id)
  values (r.id, 'direct_transfer', t.amount, p_received_at, false, p_actor_user_id, 'verified', now(), p_actor_user_id, t.id)
  returning * into receipt;
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
    values (r.id, r.contractor_technician_id, r.gross_total, r.vat_total, r.net_total, r.net_total,
      case when r.net_total > 0 then 'awaiting_funds' else 'canceled' end);
  perform public.fin_mark_payable_ready(r.id);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'direct_transfer_verified', r.status, 'ready_to_execute', p_actor_user_id, 'accountant', '',
    p_worker_request_id, jsonb_build_object('receiptId', receipt.id, 'bankTransactionId', t.id));
  perform public.fin_append_event('receipt', receipt.id, r.id, 'verified', p_actor_user_id, 'accountant',
    jsonb_build_object('amount', t.amount, 'method', 'direct_transfer'), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_verify_direct_transfer', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('receiptId', receipt.id));
end;
$$;

create or replace function public.fin_match_contractor_remittance(
  p_bank_transaction_id bigint, p_request_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; t public.finance_bank_transactions%rowtype;
  receipt public.finance_customer_receipts%rowtype; m public.contractor_remittances%rowtype; balance numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_match_contractor_remittance', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'in' or t.purpose <> 'contractor_remittance' then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  if t.contractor_technician_id <> r.contractor_technician_id then raise exception 'FIN_REMITTANCE_CONTRACTOR_MISMATCH' using errcode = 'PT409'; end if;
  if exists (select 1 from public.contractor_remittances where bank_transaction_id = t.id) then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  select * into receipt from public.finance_customer_receipts where request_id = r.id and status = 'recorded' and method = 'contractor_collected' for update;
  if not found then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if exists (select 1 from public.finance_refunds where request_id = r.id and payer = 'contractor' and status <> 'executed') then
    raise exception 'FIN_REFUND_PENDING' using errcode = 'PT409'; end if;
  balance := public.aw_custody_balance(r.id);
  if balance <= 0 or t.amount <> balance then raise exception 'FIN_REMITTANCE_AMOUNT_MISMATCH' using errcode = 'PT409'; end if;
  insert into public.contractor_remittances (request_id, receipt_id, bank_transaction_id, amount, matched_by_user_id)
    values (r.id, receipt.id, t.id, t.amount, p_actor_user_id) returning * into m;
  insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
    values (r.contractor_technician_id, r.id, 'remitted', t.amount, 'remittance', m.id);
  update public.finance_customer_receipts set status = 'verified', verified_at = now(), verified_by_user_id = p_actor_user_id, version = version + 1
    where id = receipt.id;
  perform public.fin_mark_payable_ready(r.id);
  perform public.fin_append_event('remittance', m.id, r.id, 'matched', p_actor_user_id, 'accountant',
    jsonb_build_object('bankTransactionId', t.id, 'amount', t.amount), p_worker_request_id);
  perform public.aw_append_event(r.id, 'remittance_matched', r.status, r.status, p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('remittanceId', m.id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_match_contractor_remittance', p_fingerprint,
    jsonb_build_object('remittanceId', m.id, 'requestId', r.id, 'receiptStatus', 'verified'));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_mark_payable_ready', 'fin_record_contractor_collection', 'fin_record_bank_transaction',
      'fin_verify_direct_transfer', 'fin_match_contractor_remittance')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task9 collection: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209095000_fin_collection_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): exact collection, bank lines, direct transfer and remittance matching

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 10: Settlement helper, full cancellation, refunds

**Files:**
- Create: `supabase/migrations/20261209095500_fin_settlement_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–9.
- Produces:
  - `fin_apply_reduction(p_request_id bigint, p_gross numeric, p_net numeric, p_reason_kind text, p_scope text, p_scope_detail jsonb, p_reason text, p_actor_user_id bigint) returns bigint` — caller holds the request lock. Creates an approved refund when the customer paid (payer `contractor` while the receipt is `recorded`, `company` once `verified`), reduces an unpaid payable (adjustment row; `canceled` at zero), refuses a payable in a draft batch (`FIN_PAYABLE_IN_DRAFT_BATCH`, PT409), and opens a `contractor_receivables` row for the net share when the payable was already `paid`. Returns the refund id or `null`.
  - `aw_cancel_request(p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `accountant` or `admin` (the only admin write besides owner payout confirmation).
  - `fin_record_refund_proof(p_refund_id bigint, p_expected_version integer, p_proof_file_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — technician in scope, payer `contractor`.
  - `fin_verify_contractor_refund(p_refund_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `fin_execute_company_refund(p_refund_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `fin_refund_json(p_refund_id bigint) returns jsonb`; internal `fin_after_refund_executed(p_refund_id bigint, p_actor_user_id bigint, p_actor_role text, p_worker_request_id text) returns void`.

- [ ] **Step 1: Append the failing checks (spec «إلغاء العمل بعد الدفع وقبل التنفيذ», R3-5)**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 10
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  adm bigint := (select id from fx where name = 'adm'); r2 bigint := (select id from fx where name = 'req_custody');
  rd bigint := (select id from fx where name = 'req_direct'); res jsonb; ref public.finance_refunds%rowtype; file_id bigint; txn bigint;
begin
  -- Admin may not decide pricing (read-only except full cancellation).
  begin
    perform public.aw_decide_pricing(r2, 1, '[]', '', gen_random_uuid(), pg_temp.fp('adm'), adm);
    raise exception 'admin decided pricing';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;

  -- Full cancel while the cash is still with the contractor: the contractor refunds the customer.
  res := public.aw_cancel_request(r2, (select version from public.aw_requests where id = r2), 'العميل ألغى قبل البدء', gen_random_uuid(), pg_temp.fp('fc1'), acc);
  if res->>'status' <> 'cancellation_pending_refund' then raise exception 'full cancel %', res; end if;
  select * into ref from public.finance_refunds where request_id = r2;
  if ref.payer <> 'contractor' or ref.amount <> 115.00 or ref.scope <> 'full' or ref.status <> 'approved' then raise exception 'refund %', ref; end if;
  if (select status from public.contractor_payables where request_id = r2) <> 'canceled' then raise exception 'payable canceled'; end if;
  if public.aw_next_action(r2) <> 'record_refund_proof' then raise exception 'technician must record proof'; end if;
  file_id := (public.fin_attach_file('refund_proof', 'finance/refund_proof/' || techu || '/' || gen_random_uuid() || '/' || repeat('a', 64) || '.pdf',
    'proof.pdf', 'application/pdf', 1000, repeat('a', 64), techu)->>'id')::bigint;
  res := public.fin_record_refund_proof(ref.id, ref.version, file_id, gen_random_uuid(), pg_temp.fp('fc2'), techu);
  if (select status from public.aw_requests where id = r2) <> 'cancellation_pending_refund' then raise exception 'R3-5 stays pending until verified'; end if;
  res := public.fin_verify_contractor_refund(ref.id, ref.version + 1, gen_random_uuid(), pg_temp.fp('fc3'), acc);
  if (select status from public.aw_requests where id = r2) <> 'canceled_refunded' or public.aw_custody_balance(r2) <> 0 then
    raise exception 'refunded and custody closed'; end if;
  if (select count(*) from public.finance_customer_receipts where request_id = r2) <> 1 then raise exception 'original receipt kept'; end if;

  -- Full cancel after the money reached the company: admin may cancel; the company refunds by transfer.
  res := public.aw_cancel_request(rd, (select version from public.aw_requests where id = rd), 'إلغاء كامل', gen_random_uuid(), pg_temp.fp('fc4'), adm);
  select * into ref from public.finance_refunds where request_id = rd;
  if ref.payer <> 'company' then raise exception 'company payer'; end if;
  txn := (public.fin_record_bank_transaction('out', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'RF-0001', 'customer', 'customer_refund',
    null, null, null, gen_random_uuid(), pg_temp.fp('fc5'), acc)->>'id')::bigint;
  res := public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('fc6'), acc);
  if (select status from public.aw_requests where id = rd) <> 'canceled_refunded' then raise exception 'company refund closes cancellation'; end if;
  begin
    perform public.aw_cancel_request(rd, (select version from public.aw_requests where id = rd), 'again', gen_random_uuid(), pg_temp.fp('fc7'), acc);
    raise exception 'refund twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' and sqlerrm not like '%AW_EXECUTED_CANNOT_CANCEL%' then raise; end if; end;
  raise notice 'task10 settlement: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_cancel_request(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209095500_fin_settlement_commands.sql
-- Spec «إلغاء العمل بعد الدفع وقبل التنفيذ» and «تحصيل المقاول وتسويته»: refund the actual payment,
-- linked to the original receipt and never twice; reduce an unpaid payable or open a receivable on the
-- contractor for the net share already paid out (only that request's share of a combined payout).

create or replace function public.fin_refund_json(p_refund_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'requestId', f.request_id, 'receiptId', f.receipt_id, 'scope', f.scope, 'scopeDetail', f.scope_detail,
    'amount', to_char(f.amount, 'FM9999999990.00'), 'netAmount', to_char(f.net_amount, 'FM9999999990.00'),
    'vatAmount', to_char(f.vat_amount, 'FM9999999990.00'), 'payer', f.payer, 'status', f.status, 'version', f.version,
    'reason', f.reason, 'approvedAt', f.approved_at, 'proofFileId', f.proof_file_id, 'executedAt', f.executed_at)
  from public.finance_refunds f where f.id = p_refund_id;
$$;

create or replace function public.fin_apply_reduction(
  p_request_id bigint, p_gross numeric, p_net numeric, p_reason_kind text, p_scope text, p_scope_detail jsonb,
  p_reason text, p_actor_user_id bigint)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype; receipt public.finance_customer_receipts%rowtype; p public.contractor_payables%rowtype;
  refund_id bigint; refunded numeric; item_id bigint;
begin
  select * into r from public.aw_requests where id = p_request_id;
  if p_gross < 0 or p_net < 0 or p_net > p_gross then raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001'; end if;
  select * into receipt from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified') for update;
  if found and p_gross > 0 then
    select coalesce(sum(amount), 0) into refunded from public.finance_refunds where receipt_id = receipt.id;
    if refunded + p_gross > receipt.amount then raise exception 'FIN_REFUND_EXCEEDS_PAID' using errcode = 'PT409'; end if;
    insert into public.finance_refunds (request_id, receipt_id, scope, scope_detail, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id)
      values (r.id, receipt.id, p_scope, coalesce(p_scope_detail, '{}'::jsonb), p_gross, p_net, p_gross - p_net,
        case when receipt.status = 'recorded' then 'contractor' else 'company' end, 'approved', left(btrim(p_reason), 1000), p_actor_user_id)
      returning id into refund_id;
  end if;
  select * into p from public.contractor_payables where request_id = r.id for update;
  if found and p_net > 0 then
    if p.status in ('awaiting_funds', 'ready') then
      if p_net > p.amount then raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001'; end if;
      insert into public.contractor_payable_adjustments (payable_id, amount, reason_kind, source_id) values (p.id, p_net, p_reason_kind, refund_id);
      update public.contractor_payables set amount = amount - p_net,
        status = case when amount - p_net = 0 then 'canceled' else status end, version = version + 1, updated_at = now()
        where id = p.id;
    elsif p.status = 'in_batch' then
      raise exception 'FIN_PAYABLE_IN_DRAFT_BATCH' using errcode = 'PT409';
    elsif p.status = 'paid' then
      select i.id into item_id from public.contractor_payout_batch_items i join public.contractor_payout_batches b on b.id = i.batch_id
        where i.payable_id = p.id and i.active and b.status = 'transferred';
      insert into public.contractor_receivables (contractor_technician_id, request_id, payout_batch_item_id, amount, reason_kind)
        values (p.contractor_technician_id, r.id, item_id, p_net, p_reason_kind);
    end if;
  end if;
  return refund_id;
end;
$$;

create or replace function public.fin_after_refund_executed(p_refund_id bigint, p_actor_user_id bigint, p_actor_role text, p_worker_request_id text)
returns void language plpgsql security invoker set search_path = '' as $$
declare f public.finance_refunds%rowtype; r public.aw_requests%rowtype;
begin
  select * into f from public.finance_refunds where id = p_refund_id;
  perform public.fin_append_event('refund', f.id, f.request_id, 'executed', p_actor_user_id, p_actor_role,
    jsonb_build_object('amount', f.amount, 'payer', f.payer), p_worker_request_id);
  if f.request_id is null then return; end if;
  select * into r from public.aw_requests where id = f.request_id for update;
  if r.status = 'cancellation_pending_refund'
     and not exists (select 1 from public.finance_refunds where request_id = r.id and status <> 'executed') then
    update public.aw_requests set status = 'canceled_refunded', version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'canceled_refunded', r.status, 'canceled_refunded', p_actor_user_id, p_actor_role, '', p_worker_request_id,
      jsonb_build_object('refundId', f.id));
  end if;
end;
$$;

create or replace function public.aw_cancel_request(
  p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; role_name text; r public.aw_requests%rowtype; reason text := left(btrim(coalesce(p_reason, '')), 1000);
  refund_id bigint; next_status text;
begin
  role_name := public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_cancel_request', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval')
     or (r.status = 'ready_to_execute' and not exists (select 1 from public.finance_customer_receipts where request_id = r.id)) then
    next_status := 'canceled_before_payment';
    update public.aw_requests set status = next_status, cancel_reason = reason, version = version + 1 where id = r.id;
  elsif r.status = 'ready_to_execute' then
    next_status := 'cancellation_pending_refund';
    refund_id := public.fin_apply_reduction(r.id, r.gross_total, r.net_total, 'full_cancel', 'full',
      jsonb_build_object('requestNumber', r.request_number), reason, p_actor_user_id);
    update public.aw_requests set status = next_status, cancel_reason = reason, final_net_total = 0, final_vat_total = 0, final_gross_total = 0,
      version = version + 1 where id = r.id;
  elsif r.status in ('execution_reported', 'execution_approved', 'closed') then
    raise exception 'AW_EXECUTED_CANNOT_CANCEL' using errcode = 'PT409';
  else
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  perform public.aw_append_event(r.id, 'canceled', r.status, next_status, p_actor_user_id, role_name, reason, p_worker_request_id,
    jsonb_build_object('refundId', refund_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_cancel_request', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('refund', case when refund_id is null then null else public.fin_refund_json(refund_id) end));
end;
$$;

create or replace function public.fin_record_refund_proof(
  p_refund_id bigint, p_expected_version integer, p_proof_file_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; f public.finance_refunds%rowtype;
begin
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_refund_proof', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into f from public.finance_refunds where id = p_refund_id;
  if not found or f.request_id is null then raise exception 'FIN_REFUND_NOT_FOUND' using errcode = 'P0001'; end if;
  perform public.aw_lock_request_for_technician(f.request_id, p_actor_user_id);
  select * into f from public.finance_refunds where id = p_refund_id for update;
  if f.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if f.payer <> 'contractor' or f.status <> 'approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if not exists (select 1 from public.finance_files where id = p_proof_file_id and purpose = 'refund_proof' and uploaded_by_user_id = p_actor_user_id) then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001'; end if;
  update public.finance_refunds set status = 'executed_pending_verification', proof_file_id = p_proof_file_id,
    proof_recorded_by_user_id = p_actor_user_id, proof_recorded_at = now(), version = version + 1 where id = f.id;
  perform public.fin_append_event('refund', f.id, f.request_id, 'proof_recorded', p_actor_user_id, 'technician',
    jsonb_build_object('proofFileId', p_proof_file_id), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_refund_proof', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

create or replace function public.fin_verify_contractor_refund(
  p_refund_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; f public.finance_refunds%rowtype; r public.aw_requests%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_verify_contractor_refund', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into f from public.finance_refunds where id = p_refund_id;
  if not found then raise exception 'FIN_REFUND_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into r from public.aw_requests where id = f.request_id for update;
  select * into f from public.finance_refunds where id = p_refund_id for update;
  if f.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if f.payer <> 'contractor' or f.status <> 'executed_pending_verification' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if public.aw_custody_balance(r.id) < f.amount then raise exception 'FIN_CUSTODY_NEGATIVE' using errcode = 'PT409'; end if;
  update public.finance_refunds set status = 'executed', executed_by_user_id = p_actor_user_id, executed_at = now(), version = version + 1 where id = f.id;
  insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
    values (r.contractor_technician_id, r.id, 'refunded_to_customer', f.amount, 'refund', f.id);
  perform public.fin_after_refund_executed(f.id, p_actor_user_id, 'accountant', p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_verify_contractor_refund', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

create or replace function public.fin_execute_company_refund(
  p_refund_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; f public.finance_refunds%rowtype; t public.finance_bank_transactions%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_execute_company_refund', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into f from public.finance_refunds where id = p_refund_id;
  if not found then raise exception 'FIN_REFUND_NOT_FOUND' using errcode = 'P0001'; end if;
  if f.request_id is not null then perform 1 from public.aw_requests where id = f.request_id for update; end if;
  select * into f from public.finance_refunds where id = p_refund_id for update;
  if f.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if f.payer <> 'company' or f.status <> 'approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'out' or t.purpose <> 'customer_refund' then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from public.finance_refunds where bank_transaction_id = t.id) then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> f.amount then raise exception 'FIN_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  update public.finance_refunds set status = 'executed', bank_transaction_id = t.id, executed_by_user_id = p_actor_user_id, executed_at = now(),
    version = version + 1 where id = f.id;
  perform public.fin_after_refund_executed(f.id, p_actor_user_id, 'accountant', p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_execute_company_refund', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_refund_json', 'fin_apply_reduction', 'fin_after_refund_executed', 'aw_cancel_request',
      'fin_record_refund_proof', 'fin_verify_contractor_refund', 'fin_execute_company_refund')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task10 settlement: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209095500_fin_settlement_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): full cancellation, refunds and contractor settlement helper

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 11: Execution report and accountant review (line and partial-quantity cancellation)

**Files:**
- Create: `supabase/migrations/20261209100000_aw_execution_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–10 (`fin_apply_reduction`, `aw_share`).
- Produces:
  - `aw_report_execution(p_request_id bigint, p_expected_version integer, p_lines jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `p_lines` = every line once: `{lineId, executedQuantity: "q", shortfallReason?: text}`; refused while `cancellation_requested_at` is set (`AW_CANCELLATION_REQUESTED`).
  - `aw_review_execution(p_request_id bigint, p_expected_version integer, p_action text, p_supply_date date, p_invoice_due_date date, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `p_action` `approve` | `return`. Approve computes, per line with `canceled_quantity > 0`, `gross_share = aw_share(line_gross, canceled, ordered)` and `net_share = aw_share(line_net, canceled, ordered)`; sets `final_*`; individual paid → `fin_apply_reduction(..., 'line_cancel', 'partial', {lines})`; company → creates the payable (`awaiting_funds`, amount = final net). Company requires `p_invoice_due_date >= p_supply_date` (`AW_DUE_DATE_REQUIRED`).

- [ ] **Step 1: Append the failing checks (R3-1, R2-2, cancel-after-execution)**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 11
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  tm bigint := (select id from fx where name = 'tm'); item10 bigint; res jsonb; rid bigint; lid bigint; txn bigint; f public.finance_refunds%rowtype;
  rc bigint := (select id from fx where name = 'req_company');
begin
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_pipe10', 'تمديد نحاس', 'Copper run', 'متر', 'm', 10.00, 'decimal', 50, acc, acc)
    returning id into item10;
  insert into fx values ('pipe10', item10);
  -- R3-1: 10 m, discount 10.00 approved, paid 103.50, executed 7 -> refund 31.05 (27.00 + 4.05), retained 72.45.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', item10, 'quantity', '10', 'discountRequested', '10.00', 'discountReason', 'عرض')),
    null, gen_random_uuid(), pg_temp.fp('e1'), techu);
  rid := (res->>'id')::bigint; lid := (res->'lines'->0->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', lid, 'discount', 'approve')), '',
    gen_random_uuid(), pg_temp.fp('e2'), acc);
  res := public.fin_record_contractor_collection(rid, (res->>'version')::int, '103.50', now(), gen_random_uuid(), pg_temp.fp('e3'), techu);
  txn := (public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '103.50', 'RMT-E1', 'tm', 'contractor_remittance',
    null, tm, null, gen_random_uuid(), pg_temp.fp('e4'), acc)->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('e5'), acc);
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'المسار أقصر')), gen_random_uuid(), pg_temp.fp('e6'), techu);
  if res->>'status' <> 'execution_reported' then raise exception 'reported %', res; end if;
  begin
    perform public.aw_cancel_request(rid, (res->>'version')::int, 'late', gen_random_uuid(), pg_temp.fp('e7'), acc);
    raise exception 'cancel after execution';
  exception when others then if sqlerrm not like '%AW_EXECUTED_CANNOT_CANCEL%' then raise; end if; end;
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', (now() at time zone 'Asia/Riyadh')::date, null, 'مراجعة',
    gen_random_uuid(), pg_temp.fp('e8'), acc);
  if res->>'status' <> 'execution_approved' or res->>'finalGrossTotal' <> '72.45' then raise exception 'R3-1 review %', res; end if;
  select * into f from public.finance_refunds where request_id = rid;
  if (f.amount, f.net_amount, f.vat_amount, f.payer, f.scope) <> (31.05, 27.00, 4.05, 'company'::text, 'partial'::text) then raise exception 'R3-1 refund %', f; end if;
  if (select amount from public.contractor_payables where request_id = rid) <> 63.00 then raise exception 'payable net 63.00'; end if;
  insert into fx values ('req_r31', rid);

  -- R2-2: company approved 10 m, executed 7 -> invoice basis 7 m with its discount share.
  res := public.aw_report_execution(rc, (select version from public.aw_requests where id = rc),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'executedQuantity', '7',
      'shortfallReason', 'ألغيت 3 أمتار قبل الإصدار')), gen_random_uuid(), pg_temp.fp('e9'), techu);
  begin
    perform public.aw_review_execution(rc, (res->>'version')::int, 'approve', (now() at time zone 'Asia/Riyadh')::date, null, '',
      gen_random_uuid(), pg_temp.fp('e10'), acc);
    raise exception 'company review without due date';
  exception when others then if sqlerrm not like '%AW_DUE_DATE_REQUIRED%' then raise; end if; end;
  res := public.aw_review_execution(rc, (res->>'version')::int, 'approve', (now() at time zone 'Asia/Riyadh')::date,
    (now() at time zone 'Asia/Riyadh')::date + 30, '', gen_random_uuid(), pg_temp.fp('e11'), acc);
  if res->>'finalGrossTotal' <> '724.50' then raise exception 'R2-2 final gross %', res; end if;
  if not exists (select 1 from public.contractor_payables where request_id = rc and status = 'awaiting_funds' and amount = 630.00) then
    raise exception 'company payable awaiting funds 630.00'; end if;
  if exists (select 1 from public.finance_refunds where request_id = rc) then raise exception 'company has no refund before invoicing'; end if;
  raise notice 'task11 execution: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_report_execution(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209100000_aw_execution_commands.sql
-- Spec «إلغاء بند غير منفّذ» and «إلغاء جزء من كمية البند»: the technician reports executed quantities
-- and reasons; the accountant approves the computed refund before it is paid; execution of the refund is
-- recorded separately. Retained + refunded = paid, to the halala (share/remainder rule).

create or replace function public.aw_report_execution(
  p_request_id bigint, p_expected_version integer, p_lines jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; d jsonb; l public.aw_request_lines%rowtype; executed numeric; reason text;
  seen bigint[] := '{}'; report_no smallint;
begin
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_report_execution', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if r.status <> 'ready_to_execute' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if r.cancellation_requested_at is not null then raise exception 'AW_CANCELLATION_REQUESTED' using errcode = 'PT409'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) <> (select count(*) from public.aw_request_lines where request_id = r.id) then
    raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;
  for d in select value from jsonb_array_elements(p_lines) loop
    if exists (select 1 from jsonb_object_keys(d) k where k not in ('lineId', 'executedQuantity', 'shortfallReason')) then
      raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    select * into l from public.aw_request_lines where id = (d->>'lineId')::bigint and request_id = r.id for update;
    if not found or l.id = any(seen) then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    seen := seen || l.id;
    executed := public.aw_parse_quantity(d->>'executedQuantity');
    reason := left(btrim(coalesce(d->>'shortfallReason', '')), 500);
    if executed > l.ordered_quantity then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
    if executed < l.ordered_quantity and reason = '' then raise exception 'AW_SHORTFALL_REASON_REQUIRED' using errcode = 'P0001'; end if;
    update public.aw_request_lines set executed_quantity = executed, canceled_quantity = l.ordered_quantity - executed,
      shortfall_reason = case when executed < l.ordered_quantity then reason else '' end where id = l.id;
  end loop;
  select coalesce(max(e.report_no), 0) + 1 into report_no from public.aw_execution_reports e where e.request_id = r.id;
  insert into public.aw_execution_reports (request_id, report_no, lines, reported_by_user_id) values (r.id, report_no, p_lines, p_actor_user_id);
  update public.aw_requests set status = 'execution_reported', version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'execution_reported', r.status, 'execution_reported', p_actor_user_id, 'technician', '',
    p_worker_request_id, jsonb_build_object('reportNo', report_no));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_report_execution', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_review_execution(
  p_request_id bigint, p_expected_version integer, p_action text, p_supply_date date, p_invoice_due_date date, p_note text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; l public.aw_request_lines%rowtype; gross_cut numeric := 0; net_cut numeric := 0;
  g numeric; n numeric; detail jsonb := '[]'::jsonb; refund_id bigint; next_status text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_review_execution', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.status <> 'execution_reported' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if p_action = 'return' then
    if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
    update public.aw_request_lines set executed_quantity = null, canceled_quantity = 0, shortfall_reason = '' where request_id = r.id;
    next_status := 'ready_to_execute';
    update public.aw_requests set status = next_status, version = version + 1 where id = r.id;
  elsif p_action = 'approve' then
    if p_supply_date is null or p_supply_date > (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'AW_SUPPLY_DATE_INVALID' using errcode = 'P0001'; end if;
    if r.buyer_kind = 'company' and (p_invoice_due_date is null or p_invoice_due_date < p_supply_date) then
      raise exception 'AW_DUE_DATE_REQUIRED' using errcode = 'P0001'; end if;
    for l in select * from public.aw_request_lines where request_id = r.id order by line_no loop
      if l.canceled_quantity > 0 then
        g := public.aw_share(l.line_gross, l.canceled_quantity, l.ordered_quantity);
        n := public.aw_share(l.line_net, l.canceled_quantity, l.ordered_quantity);
        gross_cut := gross_cut + g; net_cut := net_cut + n;
        detail := detail || jsonb_build_array(jsonb_build_object('lineId', l.id, 'canceledQuantity', l.canceled_quantity::text,
          'gross', to_char(g, 'FM9999999990.00'), 'net', to_char(n, 'FM9999999990.00')));
      end if;
    end loop;
    next_status := 'execution_approved';
    update public.aw_requests set status = next_status, supply_date = p_supply_date,
      invoice_due_date = case when r.buyer_kind = 'company' then p_invoice_due_date else null end,
      final_net_total = r.net_total - net_cut, final_vat_total = (r.gross_total - gross_cut) - (r.net_total - net_cut),
      final_gross_total = r.gross_total - gross_cut, version = version + 1 where id = r.id;
    if r.buyer_kind = 'individual' and gross_cut > 0 then
      refund_id := public.fin_apply_reduction(r.id, gross_cut, net_cut, 'line_cancel', 'partial', jsonb_build_object('lines', detail),
        coalesce(nullif(btrim(p_note), ''), 'execution shortfall'), p_actor_user_id);
    elsif r.buyer_kind = 'company' and r.net_total - net_cut > 0 then
      insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
        values (r.id, r.contractor_technician_id, r.gross_total - gross_cut, (r.gross_total - gross_cut) - (r.net_total - net_cut),
          r.net_total - net_cut, r.net_total - net_cut, 'awaiting_funds');
    end if;
  else
    raise exception 'AW_ACTION_INVALID' using errcode = 'P0001';
  end if;
  perform public.aw_append_event(r.id, case p_action when 'approve' then 'execution_approved' else 'execution_returned' end, r.status, next_status, p_actor_user_id, 'accountant', p_note,
    p_worker_request_id, jsonb_build_object('lines', detail, 'refundId', refund_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_review_execution', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('refund', case when refund_id is null then null else public.fin_refund_json(refund_id) end));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_report_execution', 'aw_review_execution')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task11 execution: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209100000_aw_execution_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): execution report and review with exact partial refunds

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 12: External invoice references, allocations, credit balance, quantity corrections, financial close

**Files:**
- Create: `supabase/migrations/20261209100500_aw_billing_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–11 (`aw_invoice_due`, `fin_source_available`, `fin_mark_payable_ready`, `fin_apply_reduction`).
- Produces:
  - `aw_record_external_invoice(p_request_id bigint, p_kind text, p_number text, p_issue_date date, p_gross_amount text, p_original_invoice_id bigint, p_refund_id bigint, p_correction_id bigint, p_delivered_to text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `invoice` gross must equal the receipt amount (individual) or `final_gross_total` (company, after review) → `AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH`; `credit_note` must reference the request's invoice and exactly one refund or correction of equal gross. A company credit note auto-allocates to its open original invoice; the remainder is a credit balance.
  - `fin_allocate(p_sources jsonb, p_invoices jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `p_sources` `[{kind: "bank_transaction"|"credit_note", id, amount: "x.yy"}]` (1..10), `p_invoices` `[{externalInvoiceId, amount: "x.yy"}]` (1..20); one customer account; Σsources = Σinvoices; each invoice amount = its full due (spec: an invoice is paid only in full); writes rows with `allocation_group = p_idempotency_key`.
  - `fin_approve_credit_refund(p_source_kind text, p_source_id bigint, p_amount text, p_reason text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `aw_record_quantity_correction(p_request_id bigint, p_expected_version integer, p_lines jsonb, p_reason text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — company, `execution_approved`, invoice recorded; `p_lines` `[{lineId, quantity: "q"}]`; `quantity <= executed - corrected` else `AW_QUANTITY_ALREADY_CORRECTED` (PT409).
  - `aw_close_request(p_request_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — codes in order: `AW_EXTERNAL_INVOICE_REQUIRED`, `AW_EXTERNAL_INVOICE_TOTAL_MISMATCH`, `AW_RECEIPT_NOT_VERIFIED`, `AW_REFUND_PENDING`, `AW_INVOICE_UNPAID` (all PT409).
  - internal `fin_refresh_company_payable(p_request_id bigint) returns void`.

- [ ] **Step 1: Append the failing checks (R2-5, R2-6, R2-7, R3-1 company, R3-2, R3-4, close)**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 12
create function pg_temp.company_ready(p_item bigint, p_qty text) returns bigint language plpgsql as $f$
declare res jsonb; rid bigint;
  techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'company', jsonb_build_array(jsonb_build_object('catalogItemId', p_item, 'quantity', p_qty)),
    null, gen_random_uuid(), pg_temp.fp('cr' || random()), techu);
  rid := (res->>'id')::bigint;
  res := public.aw_assign_buyer(rid, (res->>'version')::int, (select id from fx where name = 'company'), null, gen_random_uuid(), pg_temp.fp('cr' || random()), acc);
  res := public.aw_record_company_approval(rid, (res->>'version')::int, 'ممثل', res->>'grossTotal', 'PO-' || rid, null, gen_random_uuid(), pg_temp.fp('cr' || random()), acc);
  res := public.aw_report_execution(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', p_qty)), gen_random_uuid(), pg_temp.fp('cr' || random()), techu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', (now() at time zone 'Asia/Riyadh')::date,
    (now() at time zone 'Asia/Riyadh')::date + 30, '', gen_random_uuid(), pg_temp.fp('cr' || random()), acc);
  return rid;
end;
$f$;
create function pg_temp.invoice(p_request bigint, p_number text) returns bigint language sql as $f$
  select (public.aw_record_external_invoice(p_request, 'invoice', p_number, (now() at time zone 'Asia/Riyadh')::date,
    (select to_char(final_gross_total, 'FM9999999990.00') from public.aw_requests where id = p_request), null, null, null, '',
    gen_random_uuid(), pg_temp.fp(p_number), (select id from fx where name = 'acc'))->>'id')::bigint;
$f$;

do $$
declare acc bigint := (select id from fx where name = 'acc'); company bigint := (select id from fx where name = 'company');
  pipe bigint := (select id from fx where name = 'pipe'); item434 bigint; a bigint; b bigint; c bigint; i1 bigint; i2 bigint; i3 bigint; i4 bigint;
  t1 bigint; t2 bigint; t3 bigint; k uuid := gen_random_uuid(); res jsonb; rc bigint := (select id from fx where name = 'req_company');
  inv_rc bigint; corr bigint; r31 bigint := (select id from fx where name = 'req_r31'); refund_r31 public.finance_refunds%rowtype;
  inv31 bigint; tout bigint;
begin
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_434', 'بند 434.78', 'Item 434.78', 'قطعة', 'pc', 434.78, 'integer', 5, acc, acc) returning id into item434;
  a := pg_temp.company_ready(pipe, '1'); b := pg_temp.company_ready(pipe, '2'); c := pg_temp.company_ready(item434, '1');
  i1 := pg_temp.invoice(a, 'EXT-INV-115'); i2 := pg_temp.invoice(b, 'EXT-INV-230'); i3 := pg_temp.invoice(c, 'EXT-INV-500');
  if public.aw_invoice_due(i3) <> 500.00 then raise exception '434.78 + 65.22 = 500.00'; end if;
  begin
    perform public.aw_record_external_invoice(a, 'invoice', 'EXT-INV-X', current_date, '114.99', null, null, null, '', gen_random_uuid(), pg_temp.fp('x'), acc);
    raise exception 'wrong invoice amount accepted';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_EXISTS%' and sqlerrm not like '%AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH%' then raise; end if; end;

  -- R2-7 then R2-6: 315 covers invoice 115 only; 200 stays as credit; later 200 credit + new 300 settle invoice 500.
  t1 := (public.fin_record_bank_transaction('in', current_date - 2, '315.00', 'CO-T1', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t1'), acc)->>'id')::bigint;
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '115.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i1, 'amount', '115.00')), gen_random_uuid(), pg_temp.fp('al1'), acc);
  if public.aw_invoice_due(i1) <> 0 or public.fin_source_available('bank_transaction', t1) <> 200.00 then raise exception 'R2-7'; end if;
  if (select status from public.contractor_payables where request_id = a) <> 'ready' then raise exception 'R2-7 payable ready'; end if;
  if (select status from public.contractor_payables where request_id = b) <> 'awaiting_funds' then raise exception 'R2-7 others stay open'; end if;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '200.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i3, 'amount', '200.00')), gen_random_uuid(), pg_temp.fp('alp'), acc);
    raise exception 'partial invoice allocation';
  exception when others then if sqlerrm not like '%FIN_ALLOCATION_PARTIAL_INVOICE%' then raise; end if; end;
  t2 := (public.fin_record_bank_transaction('in', current_date - 1, '300.00', 'CO-T2', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t2'), acc)->>'id')::bigint;
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '200.00'),
      jsonb_build_object('kind', 'bank_transaction', 'id', t2, 'amount', '300.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i3, 'amount', '500.00')), gen_random_uuid(), pg_temp.fp('al2'), acc);
  if public.aw_invoice_due(i3) <> 0 or public.fin_source_available('bank_transaction', t1) <> 0 or public.fin_source_available('bank_transaction', t2) <> 0 then
    raise exception 'R2-6'; end if;
  if not exists (select 1 from public.finance_bank_transactions where id = t1 and amount = 315.00 and value_date = current_date - 2)
     or not exists (select 1 from public.finance_bank_transactions where id = t2 and amount = 300.00 and value_date = current_date - 1) then
    raise exception 'R2-6 bank lines keep their amounts and dates'; end if;
  if (select status from public.contractor_payables where request_id = c) <> 'ready' then raise exception 'R2-6 payable ready'; end if;

  -- R2-5: one transfer 345 for invoices 115 and 230 -> one bank line, two allocations; the replay keeps balances.
  i4 := pg_temp.invoice(pg_temp.company_ready(pipe, '1'), 'EXT-INV-115-B');
  t3 := (public.fin_record_bank_transaction('in', current_date, '345.00', 'CO-T3', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t3'), acc)->>'id')::bigint;
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t3, 'amount', '345.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i4, 'amount', '115.00'), jsonb_build_object('externalInvoiceId', i2, 'amount', '230.00')),
    k, pg_temp.fp('al3'), acc);
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t3, 'amount', '345.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i4, 'amount', '115.00'), jsonb_build_object('externalInvoiceId', i2, 'amount', '230.00')),
    k, pg_temp.fp('al3'), acc);
  if res->>'replayed' <> 'true' or (select count(*) from public.finance_allocations where allocation_group = k) <> 2 then raise exception 'R2-5'; end if;

  -- R3-4: a consumed credit cannot be refunded.
  begin
    perform public.fin_approve_credit_refund('bank_transaction', t1, '1.00', 'طلب العميل', gen_random_uuid(), pg_temp.fp('r34'), acc);
    raise exception 'R3-4 refunded consumed credit';
  exception when others then if sqlerrm not like '%FIN_REFUND_EXCEEDS_AVAILABLE%' then raise; end if; end;

  -- Company correction after invoicing (R3-1 shape on the company invoice; R3-2 over-correction refused).
  inv_rc := pg_temp.invoice(rc, 'EXT-INV-RC');
  res := public.aw_record_quantity_correction(rc, (select version from public.aw_requests where id = rc),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '1')),
    'نقص متر بعد الإصدار', gen_random_uuid(), pg_temp.fp('qc1'), acc);
  corr := (res->>'correctionId')::bigint;
  if res->>'grossAmount' <> '103.50' then raise exception 'correction amount %', res; end if;
  begin
    perform public.aw_record_quantity_correction(rc, (select version from public.aw_requests where id = rc),
      jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '7')),
      'again', gen_random_uuid(), pg_temp.fp('qc2'), acc);
    raise exception 'R3-2 over-correction';
  exception when others then if sqlerrm not like '%AW_QUANTITY_ALREADY_CORRECTED%' then raise; end if; end;
  perform public.aw_record_external_invoice(rc, 'credit_note', 'EXT-CN-RC', current_date, '103.50', inv_rc, null, corr, '',
    gen_random_uuid(), pg_temp.fp('cn1'), acc);
  if public.aw_invoice_due(inv_rc) <> 621.00 then raise exception 'credit note reduced the open invoice'; end if;

  -- Close: individual R3-1 request needs invoice 103.50, credit note 31.05 and the executed refund.
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl0'), acc);
    raise exception 'closed without reference';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_REQUIRED%' then raise; end if; end;
  inv31 := (public.aw_record_external_invoice(r31, 'invoice', 'EXT-INV-R31', current_date, '103.50', null, null, null, '',
    gen_random_uuid(), pg_temp.fp('i31'), acc)->>'id')::bigint;
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl1'), acc);
    raise exception 'closed with mismatched references';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_TOTAL_MISMATCH%' then raise; end if; end;
  select * into refund_r31 from public.finance_refunds where request_id = r31;
  perform public.aw_record_external_invoice(r31, 'credit_note', 'EXT-CN-R31', current_date, '31.05', inv31, refund_r31.id, null, '',
    gen_random_uuid(), pg_temp.fp('cn31'), acc);
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl2'), acc);
    raise exception 'closed with pending refund';
  exception when others then if sqlerrm not like '%AW_REFUND_PENDING%' then raise; end if; end;
  tout := (public.fin_record_bank_transaction('out', current_date, '31.05', 'RF-R31', 'customer', 'customer_refund', null, null, null,
    gen_random_uuid(), pg_temp.fp('o31'), acc)->>'id')::bigint;
  perform public.fin_execute_company_refund(refund_r31.id, refund_r31.version, tout, gen_random_uuid(), pg_temp.fp('x31'), acc);
  res := public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl3'), acc);
  if res->>'status' <> 'closed' then raise exception 'close %', res; end if;
  raise notice 'task12 billing: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_record_external_invoice(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209100500_aw_billing_commands.sql
-- Owner decision 15: invoices are issued by the external billing system. RentIT records their references,
-- reconciles bank money against them, and refuses financial close until the references reconcile.

create or replace function public.fin_refresh_company_payable(p_request_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare inv bigint;
begin
  select id into inv from public.aw_external_invoices where request_id = p_request_id and kind = 'invoice';
  if inv is not null and public.aw_invoice_due(inv) = 0 then perform public.fin_mark_payable_ready(p_request_id); end if;
end;
$$;

create or replace function public.aw_external_invoice_json(p_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', i.id, 'requestId', i.request_id, 'kind', i.kind, 'number', i.number, 'issueDate', i.issue_date,
    'grossAmount', to_char(i.gross_amount, 'FM9999999990.00'), 'originalInvoiceId', i.original_invoice_id, 'refundId', i.refund_id,
    'correctionId', i.correction_id, 'deliveredTo', i.delivered_to, 'recordedAt', i.recorded_at,
    'due', case when i.kind = 'invoice' then to_char(public.aw_invoice_due(i.id), 'FM9999999990.00') end)
  from public.aw_external_invoices i where i.id = p_id;
$$;

create or replace function public.aw_record_external_invoice(
  p_request_id bigint, p_kind text, p_number text, p_issue_date date, p_gross_amount text, p_original_invoice_id bigint,
  p_refund_id bigint, p_correction_id bigint, p_delivered_to text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; gross numeric; expected numeric; receipt public.finance_customer_receipts%rowtype;
  orig public.aw_external_invoices%rowtype; created public.aw_external_invoices%rowtype; due numeric; auto numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_record_external_invoice', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  gross := public.aw_parse_money(p_gross_amount);
  if p_issue_date is null or p_issue_date > (now() at time zone 'Asia/Riyadh')::date then raise exception 'AW_ISSUE_DATE_INVALID' using errcode = 'P0001'; end if;
  if p_kind = 'invoice' then
    if exists (select 1 from public.aw_external_invoices where request_id = r.id and kind = 'invoice') then
      raise exception 'AW_EXTERNAL_INVOICE_EXISTS' using errcode = 'PT409'; end if;
    if r.buyer_kind = 'individual' then
      select * into receipt from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified');
      if not found then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
      expected := receipt.amount;
    else
      if r.status not in ('execution_approved', 'closed') then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
      expected := r.final_gross_total + coalesce((select sum(gross_amount) from public.aw_quantity_corrections where request_id = r.id), 0);
    end if;
    if gross <> expected then raise exception 'AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  elsif p_kind = 'credit_note' then
    select * into orig from public.aw_external_invoices where id = p_original_invoice_id and request_id = r.id and kind = 'invoice';
    if not found then raise exception 'AW_EXTERNAL_INVOICE_REQUIRED' using errcode = 'PT409'; end if;
    if (p_refund_id is null) = (p_correction_id is null) then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if p_refund_id is not null then
      select amount into expected from public.finance_refunds where id = p_refund_id and request_id = r.id and scope in ('full', 'partial');
    else
      select gross_amount into expected from public.aw_quantity_corrections where id = p_correction_id and request_id = r.id;
    end if;
    if expected is null then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if gross <> expected then raise exception 'AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  else
    raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end if;
  begin
    insert into public.aw_external_invoices (request_id, kind, number, issue_date, gross_amount, customer_account_id, receipt_id, refund_id,
      correction_id, original_invoice_id, delivered_to, recorded_by_user_id)
    values (r.id, p_kind, btrim(p_number), p_issue_date, gross, r.customer_account_id, receipt.id, p_refund_id, p_correction_id,
      p_original_invoice_id, left(btrim(coalesce(p_delivered_to, '')), 300), p_actor_user_id)
    returning * into created;
  exception
    when unique_violation then raise exception 'AW_EXTERNAL_NUMBER_EXISTS' using errcode = 'PT409';
    when check_violation then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  if p_kind = 'credit_note' and p_correction_id is not null then
    due := public.aw_invoice_due(orig.id);
    auto := least(due, gross);
    if auto > 0 then
      insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
        values (p_idempotency_key, 'credit_note', created.id, orig.id, auto, p_actor_user_id);
    end if;
    perform public.fin_refresh_company_payable(r.id);
  end if;
  perform public.aw_append_event(r.id, 'external_' || p_kind || '_recorded', r.status, r.status, p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('externalInvoiceId', created.id, 'number', created.number, 'grossAmount', created.gross_amount));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_record_external_invoice', p_fingerprint,
    public.aw_external_invoice_json(created.id));
end;
$$;

create or replace function public.fin_allocate(
  p_sources jsonb, p_invoices jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s jsonb; inv jsonb; account bigint; acct bigint; src_total numeric := 0; inv_total numeric := 0; amt numeric;
  sources jsonb := '[]'::jsonb; remaining numeric; take numeric; idx integer := 0; src jsonb; left_in_src numeric[]; n integer; req bigint;
  touched bigint[] := '{}';
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_allocate', p_fingerprint);
  if replay is not null then return replay; end if;
  if jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) not between 1 and 10
     or jsonb_typeof(p_invoices) <> 'array' or jsonb_array_length(p_invoices) not between 1 and 20 then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  -- Lock invoices' requests and sources in id order to avoid deadlocks.
  perform 1 from public.aw_requests where id in (select i.request_id from public.aw_external_invoices i
    where i.id in (select (x->>'externalInvoiceId')::bigint from jsonb_array_elements(p_invoices) x)) order by id for update;
  perform 1 from public.finance_bank_transactions where id in (select (x->>'id')::bigint from jsonb_array_elements(p_sources) x
    where x->>'kind' = 'bank_transaction') order by id for update;
  for s in select value from jsonb_array_elements(p_sources) loop
    amt := public.aw_parse_money(s->>'amount');
    if amt <= 0 then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if s->>'kind' = 'bank_transaction' then
      select customer_account_id into acct from public.finance_bank_transactions where id = (s->>'id')::bigint and direction = 'in' and purpose = 'customer_receipt';
    elsif s->>'kind' = 'credit_note' then
      select customer_account_id into acct from public.aw_external_invoices where id = (s->>'id')::bigint and kind = 'credit_note' and correction_id is not null;
    else raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if acct is null then raise exception 'FIN_SOURCE_ACCOUNT_REQUIRED' using errcode = 'PT409'; end if;
    if account is null then account := acct; elsif account <> acct then raise exception 'FIN_ACCOUNT_MISMATCH' using errcode = 'PT409'; end if;
    if amt > coalesce(public.fin_source_available(s->>'kind', (s->>'id')::bigint), 0) then
      raise exception 'FIN_ALLOCATION_EXCEEDS_SOURCE' using errcode = 'PT409'; end if;
    src_total := src_total + amt;
    sources := sources || jsonb_build_array(jsonb_build_object('kind', s->>'kind', 'id', (s->>'id')::bigint, 'amount', amt));
  end loop;
  for inv in select value from jsonb_array_elements(p_invoices) loop
    amt := public.aw_parse_money(inv->>'amount');
    select customer_account_id, request_id into acct, req from public.aw_external_invoices where id = (inv->>'externalInvoiceId')::bigint and kind = 'invoice';
    if acct is null then raise exception 'FIN_INVOICE_NOT_FOUND' using errcode = 'P0001'; end if;
    if acct <> account then raise exception 'FIN_ACCOUNT_MISMATCH' using errcode = 'PT409'; end if;
    if amt > public.aw_invoice_due((inv->>'externalInvoiceId')::bigint) then raise exception 'FIN_ALLOCATION_EXCEEDS_DUE' using errcode = 'PT409'; end if;
    if amt <> public.aw_invoice_due((inv->>'externalInvoiceId')::bigint) then raise exception 'FIN_ALLOCATION_PARTIAL_INVOICE' using errcode = 'P0001'; end if;
    inv_total := inv_total + amt;
    touched := touched || req;
  end loop;
  if src_total <> inv_total then raise exception 'FIN_ALLOCATION_UNBALANCED' using errcode = 'P0001'; end if;
  -- Greedy pairing: invoices in the given order consume sources in the given order.
  n := jsonb_array_length(sources);
  left_in_src := array(select (x->>'amount')::numeric from jsonb_array_elements(sources) x);
  idx := 1;
  for inv in select value from jsonb_array_elements(p_invoices) loop
    remaining := (inv->>'amount')::numeric;
    while remaining > 0 loop
      take := least(remaining, left_in_src[idx]);
      if take > 0 then
        src := sources->(idx - 1);
        insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
          values (p_idempotency_key, src->>'kind', (src->>'id')::bigint, (inv->>'externalInvoiceId')::bigint, take, p_actor_user_id);
        left_in_src[idx] := left_in_src[idx] - take; remaining := remaining - take;
      end if;
      if left_in_src[idx] = 0 and idx < n then idx := idx + 1; end if;
    end loop;
  end loop;
  foreach req in array touched loop perform public.fin_refresh_company_payable(req); end loop;
  perform public.fin_append_event('allocation_group', (select min(id) from public.finance_allocations where allocation_group = p_idempotency_key),
    null, 'allocated', p_actor_user_id, 'accountant', jsonb_build_object('group', p_idempotency_key, 'sources', sources, 'invoices', p_invoices),
    p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_allocate', p_fingerprint,
    jsonb_build_object('allocationGroup', p_idempotency_key, 'count', (select count(*) from public.finance_allocations where allocation_group = p_idempotency_key),
      'invoices', (select jsonb_agg(public.aw_external_invoice_json((x->>'externalInvoiceId')::bigint)) from jsonb_array_elements(p_invoices) x)));
end;
$$;

create or replace function public.fin_approve_credit_refund(
  p_source_kind text, p_source_id bigint, p_amount text, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; amt numeric; acct bigint; f public.finance_refunds%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_approve_credit_refund', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_source_kind = 'bank_transaction' then
    select customer_account_id into acct from public.finance_bank_transactions where id = p_source_id and purpose = 'customer_receipt' for update;
  elsif p_source_kind = 'credit_note' then
    select customer_account_id into acct from public.aw_external_invoices where id = p_source_id and kind = 'credit_note';
    perform 1 from public.aw_requests where id = (select request_id from public.aw_external_invoices where id = p_source_id) for update;
  end if;
  if acct is null then raise exception 'FIN_SOURCE_ACCOUNT_REQUIRED' using errcode = 'PT409'; end if;
  amt := public.aw_parse_money(p_amount);
  if amt <= 0 or amt > coalesce(public.fin_source_available(p_source_kind, p_source_id), 0) then
    raise exception 'FIN_REFUND_EXCEEDS_AVAILABLE' using errcode = 'PT409'; end if;
  insert into public.finance_refunds (source_kind, source_id, customer_account_id, scope, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id)
    values (p_source_kind, p_source_id, acct, 'credit_balance', amt, amt, 0, 'company', 'approved', left(btrim(p_reason), 1000), p_actor_user_id)
    returning * into f;
  perform public.fin_append_event('refund', f.id, null, 'credit_refund_approved', p_actor_user_id, 'accountant',
    jsonb_build_object('sourceKind', p_source_kind, 'sourceId', p_source_id, 'amount', amt), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_approve_credit_refund', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

create or replace function public.aw_record_quantity_correction(
  p_request_id bigint, p_expected_version integer, p_lines jsonb, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; d jsonb; l public.aw_request_lines%rowtype; q numeric; g numeric; n numeric;
  gross_cut numeric := 0; net_cut numeric := 0; detail jsonb := '[]'::jsonb; c public.aw_quantity_corrections%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_record_quantity_correction', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.buyer_kind <> 'company' or r.status <> 'execution_approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if not exists (select 1 from public.aw_external_invoices where request_id = r.id and kind = 'invoice') then
    raise exception 'AW_EXTERNAL_INVOICE_REQUIRED' using errcode = 'PT409'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20 then raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;
  for d in select value from jsonb_array_elements(p_lines) loop
    select * into l from public.aw_request_lines where id = (d->>'lineId')::bigint and request_id = r.id for update;
    if not found then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    q := public.aw_parse_quantity(d->>'quantity');
    if q <= 0 then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
    if q > coalesce(l.executed_quantity, 0) - l.corrected_quantity then raise exception 'AW_QUANTITY_ALREADY_CORRECTED' using errcode = 'PT409'; end if;
    g := public.aw_share(l.line_gross, q, l.ordered_quantity);
    n := public.aw_share(l.line_net, q, l.ordered_quantity);
    update public.aw_request_lines set corrected_quantity = corrected_quantity + q where id = l.id;
    gross_cut := gross_cut + g; net_cut := net_cut + n;
    detail := detail || jsonb_build_array(jsonb_build_object('lineId', l.id, 'quantity', q::text, 'gross', to_char(g, 'FM9999999990.00'),
      'net', to_char(n, 'FM9999999990.00')));
  end loop;
  insert into public.aw_quantity_corrections (request_id, lines, net_amount, vat_amount, gross_amount, reason, created_by_user_id)
    values (r.id, detail, net_cut, gross_cut - net_cut, gross_cut, btrim(p_reason), p_actor_user_id) returning * into c;
  update public.aw_requests set final_net_total = final_net_total - net_cut, final_vat_total = (final_gross_total - gross_cut) - (final_net_total - net_cut),
    final_gross_total = final_gross_total - gross_cut, version = version + 1 where id = r.id;
  perform public.fin_apply_reduction(r.id, gross_cut, net_cut, 'quantity_correction', 'partial', jsonb_build_object('correctionId', c.id), p_reason, p_actor_user_id);
  perform public.aw_append_event(r.id, 'quantity_corrected', r.status, r.status, p_actor_user_id, 'accountant', p_reason, p_worker_request_id,
    jsonb_build_object('correctionId', c.id, 'grossAmount', c.gross_amount));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_record_quantity_correction', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('correctionId', c.id, 'grossAmount', to_char(c.gross_amount, 'FM9999999990.00'),
      'netAmount', to_char(c.net_amount, 'FM9999999990.00'), 'vatAmount', to_char(c.vat_amount, 'FM9999999990.00')));
end;
$$;

create or replace function public.aw_close_request(
  p_request_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; inv bigint; net_refs numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_close_request', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.status <> 'execution_approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  select id into inv from public.aw_external_invoices where request_id = r.id and kind = 'invoice';
  if inv is null then raise exception 'AW_EXTERNAL_INVOICE_REQUIRED' using errcode = 'PT409'; end if;
  select coalesce(sum(case kind when 'invoice' then gross_amount else -gross_amount end), 0) into net_refs
    from public.aw_external_invoices where request_id = r.id;
  if net_refs <> r.final_gross_total then raise exception 'AW_EXTERNAL_INVOICE_TOTAL_MISMATCH' using errcode = 'PT409'; end if;
  if r.buyer_kind = 'individual' then
    if not exists (select 1 from public.finance_customer_receipts where request_id = r.id and status = 'verified') then
      raise exception 'AW_RECEIPT_NOT_VERIFIED' using errcode = 'PT409'; end if;
    if exists (select 1 from public.finance_refunds where request_id = r.id and status <> 'executed') then
      raise exception 'AW_REFUND_PENDING' using errcode = 'PT409'; end if;
  elsif public.aw_invoice_due(inv) <> 0 then
    raise exception 'AW_INVOICE_UNPAID' using errcode = 'PT409';
  end if;
  update public.aw_requests set status = 'closed', closed_at = now(), closed_by_user_id = p_actor_user_id, version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'closed', r.status, 'closed', p_actor_user_id, 'accountant', '', p_worker_request_id, '{}');
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_close_request', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_refresh_company_payable', 'aw_external_invoice_json', 'aw_record_external_invoice',
      'fin_allocate', 'fin_approve_credit_refund', 'aw_record_quantity_correction', 'aw_close_request')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

Note on the company invoice amount after corrections: the invoice is recorded once at the pre-correction final gross (`final_gross_total + Σ corrections`), and each correction's credit note brings references down to the corrected `final_gross_total`, which is what `aw_close_request` compares.

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task12 billing: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209100500_aw_billing_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): external invoice references, allocations, corrections and financial close

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 13: Contractor payout batches, transfer confirmation, receivable offsets

**Files:**
- Create: `supabase/migrations/20261209101000_fin_payout_commands.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–12.
- Produces:
  - `fin_receivable_remaining(p_receivable_id bigint) returns numeric` (amount − offsets of non-canceled batches − installation offsets)
  - `fin_refresh_receivable(p_receivable_id bigint) returns void`
  - `fin_create_payout_batch(p_contractor_technician_id bigint, p_payable_ids bigint[], p_offsets jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — `p_offsets` `[{receivableId, amount: "x.yy"}]`; payables must be `ready` and belong to the contractor (`FIN_PAYABLE_NOT_READY`, `FIN_CONTRACTOR_MISMATCH`); transfer = items − offsets `> 0` (`FIN_BATCH_TOTAL_INVALID`).
  - `fin_confirm_payout_transfer(p_batch_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb` — bank line `out`/`contractor_payout`, same contractor, amount = transfer (`FIN_BATCH_TOTAL_MISMATCH`); decision 12 (`FIN_SECOND_CONFIRMATION_REQUIRED`, `FIN_OWNER_CONFIRMATION_REQUIRED`).
  - `fin_cancel_payout_batch(p_batch_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `fin_record_installation_offset(p_receivable_id bigint, p_amount text, p_external_reference text, p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`
  - `fin_batch_json(p_batch_id bigint) returns jsonb`

- [ ] **Step 1: Append the failing checks (R3-6, R3-7, decision 12)**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 13
create function pg_temp.paid_individual(p_qty text) returns bigint language plpgsql as $f$
declare res jsonb; rid bigint; txn bigint;
  techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object(
    'catalogItemId', (select id from fx where name = 'pipe'), 'quantity', p_qty)), null, gen_random_uuid(), pg_temp.fp('pi' || random()), techu);
  rid := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(rid, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp('pi' || random()), techu);
  txn := (public.fin_record_bank_transaction('in', current_date, res->>'grossTotal', 'RMT-' || rid, 'tm', 'contractor_remittance', null,
    (select id from fx where name = 'tm'), null, gen_random_uuid(), pg_temp.fp('pi' || random()), acc)->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('pi' || random()), acc);
  return rid;
end;
$f$;
create function pg_temp.payout_out(p_amount text, p_ref text) returns bigint language sql as $f$
  select (public.fin_record_bank_transaction('out', current_date, p_amount, p_ref, 'tm', 'contractor_payout', null,
    (select id from fx where name = 'tm'), null, gen_random_uuid(), pg_temp.fp(p_ref), (select id from fx where name = 'acc'))->>'id')::bigint;
$f$;

do $$
declare acc bigint := (select id from fx where name = 'acc'); acc2 bigint := (select id from fx where name = 'acc2');
  own bigint := (select id from fx where name = 'own'); tm bigint := (select id from fx where name = 'tm'); techu bigint := (select id from fx where name = 'techu');
  x bigint; y bigint; z bigint; w bigint; px bigint; py bigint; pz bigint; pw bigint; b jsonb; recv public.contractor_receivables%rowtype; res jsonb;
begin
  x := pg_temp.paid_individual('2'); y := pg_temp.paid_individual('1');
  px := (select id from public.contractor_payables where request_id = x); py := (select id from public.contractor_payables where request_id = y);
  b := public.fin_create_payout_batch(tm, array[px, py], '[]', gen_random_uuid(), pg_temp.fp('pb1'), acc);
  if b->>'transferAmount' <> '300.00' then raise exception 'batch total %', b; end if;
  -- Draft batch blocks a reduction until it is canceled.
  begin
    perform public.aw_cancel_request(y, (select version from public.aw_requests where id = y), 'test', gen_random_uuid(), pg_temp.fp('pb2'), acc);
    raise exception 'reduced a payable in a draft batch';
  exception when others then if sqlerrm not like '%FIN_PAYABLE_IN_DRAFT_BATCH%' then raise; end if; end;
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, pg_temp.payout_out('299.99', 'PO-BAD'), gen_random_uuid(), pg_temp.fp('pb3'), acc2);
    raise exception 'mismatched transfer';
  exception when others then if sqlerrm not like '%FIN_BATCH_TOTAL_MISMATCH%' then raise; end if; end;
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, pg_temp.payout_out('300.00', 'PO-1'), gen_random_uuid(), pg_temp.fp('pb4'), acc);
    raise exception 'creator confirmed with a second accountant available';
  exception when others then if sqlerrm not like '%FIN_SECOND_CONFIRMATION_REQUIRED%' then raise; end if; end;
  res := public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int,
    (select id from public.finance_bank_transactions where bank_reference = 'PO-1'), gen_random_uuid(), pg_temp.fp('pb5'), acc2);
  if (select count(*) from public.contractor_payables where id in (px, py) and status = 'paid') <> 2 then raise exception 'payables paid'; end if;

  -- R3-6: one line of X canceled after the combined payout -> receivable for X's net share only; Y stays paid.
  res := public.aw_report_execution(x, (select version from public.aw_requests where id = x), jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = x), 'executedQuantity', '1', 'shortfallReason', 'متر واحد يكفي')),
    gen_random_uuid(), pg_temp.fp('r36a'), techu);
  res := public.aw_review_execution(x, (res->>'version')::int, 'approve', current_date, null, '', gen_random_uuid(), pg_temp.fp('r36b'), acc);
  select * into recv from public.contractor_receivables where request_id = x;
  if recv.amount <> 100.00 or recv.status <> 'open' then raise exception 'R3-6 receivable %', recv; end if;
  if exists (select 1 from public.contractor_receivables where request_id = y) then raise exception 'R3-6 other request untouched'; end if;
  res := public.fin_record_installation_offset(recv.id, '40.00', 'INST-PAY-2026-12-01', null, gen_random_uuid(), pg_temp.fp('r36c'), acc);
  if (select status from public.contractor_receivables where id = recv.id) <> 'partially_offset' then raise exception 'manual offset'; end if;

  -- R3-7: full cancel after payout -> customer refunded in full, contractor owes the paid net, offset from a later AW batch.
  z := pg_temp.paid_individual('1'); pz := (select id from public.contractor_payables where request_id = z);
  b := public.fin_create_payout_batch(tm, array[pz], '[]', gen_random_uuid(), pg_temp.fp('r37a'), acc);
  perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, pg_temp.payout_out('100.00', 'PO-Z'), gen_random_uuid(), pg_temp.fp('r37b'), acc2);
  res := public.aw_cancel_request(z, (select version from public.aw_requests where id = z), 'إلغاء بعد الصرف', gen_random_uuid(), pg_temp.fp('r37c'), acc);
  if (select amount from public.finance_refunds where request_id = z) <> 115.00 then raise exception 'R3-7 full refund'; end if;
  select * into recv from public.contractor_receivables where request_id = z;
  if recv.amount <> 100.00 then raise exception 'R3-7 receivable %', recv; end if;
  w := pg_temp.paid_individual('2'); pw := (select id from public.contractor_payables where request_id = w);
  b := public.fin_create_payout_batch(tm, array[pw], jsonb_build_array(jsonb_build_object('receivableId', recv.id, 'amount', '100.00')),
    gen_random_uuid(), pg_temp.fp('r37d'), acc);
  if b->>'transferAmount' <> '100.00' then raise exception 'R3-7 offset batch %', b; end if;
  -- Decision 12 with a single active accountant: above the threshold only the system owner confirms.
  -- Leave exactly one active accountant (local data may hold others; the block is rolled back).
  update public.users set status = 'inactive' where id <> acc
    and (role = 'accountant' or id in (select user_id from public.user_workspace_roles where role = 'accountant'));
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, pg_temp.payout_out('100.00', 'PO-W'), gen_random_uuid(), pg_temp.fp('r37e'), acc);
    raise exception 'single accountant above threshold';
  exception when others then if sqlerrm not like '%FIN_OWNER_CONFIRMATION_REQUIRED%' then raise; end if; end;
  perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int,
    (select id from public.finance_bank_transactions where bank_reference = 'PO-W'), gen_random_uuid(), pg_temp.fp('r37f'), own);
  if (select status from public.contractor_receivables where id = recv.id) <> 'settled' then raise exception 'R3-7 settled'; end if;
  update public.users set status = 'active' where id = acc2;
  raise notice 'task13 payouts: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.fin_create_payout_batch(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209101000_fin_payout_commands.sql
-- Spec: AW payouts are a transfer separate from installation payouts; several ready payables of one
-- contractor go in one transfer equal to their sum; a paid payable never enters a later batch.
-- Receivables from canceled paid work are offset from later AW batches or recorded as a manual
-- installation offset with an external reference (installation payables are outside RentIT).

create or replace function public.fin_receivable_remaining(p_receivable_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select r.amount - coalesce((select sum(o.amount) from public.contractor_receivable_offsets o
      left join public.contractor_payout_batches b on b.id = o.batch_id
     where o.receivable_id = r.id and (o.kind = 'installation_manual' or b.status <> 'canceled')), 0)
  from public.contractor_receivables r where r.id = p_receivable_id;
$$;

create or replace function public.fin_refresh_receivable(p_receivable_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare r public.contractor_receivables%rowtype; remaining numeric; settled_status text;
begin
  select * into r from public.contractor_receivables where id = p_receivable_id for update;
  remaining := public.fin_receivable_remaining(r.id);
  settled_status := case when remaining = 0 then 'settled' when remaining = r.amount then 'open' else 'partially_offset' end;
  if settled_status <> r.status then
    update public.contractor_receivables set status = settled_status, version = version + 1 where id = r.id;
  end if;
end;
$$;

create or replace function public.fin_batch_json(p_batch_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'contractorTechnicianId', b.contractor_technician_id, 'kind', b.kind, 'status', b.status, 'version', b.version,
    'itemsTotal', to_char(b.items_total, 'FM9999999990.00'), 'offsetsTotal', to_char(b.offsets_total, 'FM9999999990.00'),
    'transferAmount', to_char(b.transfer_amount, 'FM9999999990.00'), 'bankTransactionId', b.bank_transaction_id,
    'createdByUserId', b.created_by_user_id, 'confirmedByUserId', b.confirmed_by_user_id, 'createdAt', b.created_at, 'transferredAt', b.transferred_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('payableId', i.payable_id, 'requestId', p.request_id,
        'requestNumber', q.request_number, 'amount', to_char(i.amount, 'FM9999999990.00'), 'active', i.active) order by i.id)
      from public.contractor_payout_batch_items i join public.contractor_payables p on p.id = i.payable_id
      join public.aw_requests q on q.id = p.request_id where i.batch_id = b.id), '[]'::jsonb),
    'offsets', coalesce((select jsonb_agg(jsonb_build_object('receivableId', o.receivable_id, 'amount', to_char(o.amount, 'FM9999999990.00')))
      from public.contractor_receivable_offsets o where o.batch_id = b.id), '[]'::jsonb))
  from public.contractor_payout_batches b where b.id = p_batch_id;
$$;

create or replace function public.fin_create_payout_batch(
  p_contractor_technician_id bigint, p_payable_ids bigint[], p_offsets jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; p public.contractor_payables%rowtype; items numeric := 0; offs numeric := 0; o jsonb; amt numeric;
  rv public.contractor_receivables%rowtype; batch public.contractor_payout_batches%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_create_payout_batch', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_payable_ids is null or cardinality(p_payable_ids) not between 1 and 100
     or cardinality(p_payable_ids) <> (select count(distinct x) from unnest(p_payable_ids) x) then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for p in select * from public.contractor_payables where id = any(p_payable_ids) order by id for update loop
    if p.contractor_technician_id <> p_contractor_technician_id then raise exception 'FIN_CONTRACTOR_MISMATCH' using errcode = 'PT409'; end if;
    if p.status <> 'ready' then raise exception 'FIN_PAYABLE_NOT_READY' using errcode = 'PT409'; end if;
    items := items + p.amount;
  end loop;
  if (select count(*) from public.contractor_payables where id = any(p_payable_ids)) <> cardinality(p_payable_ids) then
    raise exception 'FIN_PAYABLE_NOT_READY' using errcode = 'PT409'; end if;
  if jsonb_typeof(coalesce(p_offsets, '[]'::jsonb)) <> 'array' then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for o in select value from jsonb_array_elements(coalesce(p_offsets, '[]'::jsonb)) loop
    select * into rv from public.contractor_receivables where id = (o->>'receivableId')::bigint for update;
    if not found or rv.contractor_technician_id <> p_contractor_technician_id then raise exception 'FIN_CONTRACTOR_MISMATCH' using errcode = 'PT409'; end if;
    amt := public.aw_parse_money(o->>'amount');
    if amt <= 0 or amt > public.fin_receivable_remaining(rv.id) then raise exception 'FIN_OFFSET_EXCEEDS_RECEIVABLE' using errcode = 'PT409'; end if;
    offs := offs + amt;
  end loop;
  if items - offs <= 0 then raise exception 'FIN_BATCH_TOTAL_INVALID' using errcode = 'P0001'; end if;
  insert into public.contractor_payout_batches (contractor_technician_id, items_total, offsets_total, transfer_amount, status, created_by_user_id)
    values (p_contractor_technician_id, items, offs, items - offs, 'draft', p_actor_user_id) returning * into batch;
  insert into public.contractor_payout_batch_items (batch_id, payable_id, amount)
    select batch.id, id, amount from public.contractor_payables where id = any(p_payable_ids) order by id;
  update public.contractor_payables set status = 'in_batch', version = version + 1, updated_at = now() where id = any(p_payable_ids);
  for o in select value from jsonb_array_elements(coalesce(p_offsets, '[]'::jsonb)) loop
    insert into public.contractor_receivable_offsets (receivable_id, kind, batch_id, amount, created_by_user_id)
      values ((o->>'receivableId')::bigint, 'payout_batch', batch.id, (o->>'amount')::numeric, p_actor_user_id);
    perform public.fin_refresh_receivable((o->>'receivableId')::bigint);
  end loop;
  perform public.fin_append_event('payout_batch', batch.id, null, 'created', p_actor_user_id, 'accountant',
    jsonb_build_object('itemsTotal', items, 'offsetsTotal', offs, 'payables', to_jsonb(p_payable_ids)), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_create_payout_batch', p_fingerprint, public.fin_batch_json(batch.id));
end;
$$;

create or replace function public.fin_confirm_payout_transfer(
  p_batch_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; role_name text; owner boolean; batch public.contractor_payout_batches%rowtype; t public.finance_bank_transactions%rowtype;
  accountants integer; threshold numeric; o record;
begin
  owner := public.aw_actor_is_system_owner(p_actor_user_id);
  role_name := case when owner then 'system_owner' else public.aw_require_actor(p_actor_user_id, array['accountant']) end;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_confirm_payout_transfer', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into batch from public.contractor_payout_batches where id = p_batch_id for update;
  if not found then raise exception 'FIN_BATCH_NOT_FOUND' using errcode = 'P0001'; end if;
  if batch.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if batch.status <> 'draft' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'out' or t.purpose <> 'contractor_payout' or t.contractor_technician_id <> batch.contractor_technician_id then
    raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from public.contractor_payout_batches where bank_transaction_id = t.id) then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> batch.transfer_amount then raise exception 'FIN_BATCH_TOTAL_MISMATCH' using errcode = 'P0001'; end if;
  if not owner then
    select count(*) into accountants from public.users u where u.status = 'active'
      and (u.role = 'accountant' or exists (select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = 'accountant'));
    select payout_owner_threshold into threshold from public.finance_settings where id;
    if accountants >= 2 and batch.created_by_user_id = p_actor_user_id then
      raise exception 'FIN_SECOND_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
    if accountants < 2 and batch.transfer_amount > threshold then
      raise exception 'FIN_OWNER_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
  end if;
  update public.contractor_payout_batches set status = 'transferred', bank_transaction_id = t.id, confirmed_by_user_id = p_actor_user_id,
    transferred_at = now(), version = version + 1 where id = batch.id;
  update public.contractor_payables set status = 'paid', version = version + 1, updated_at = now()
    where id in (select payable_id from public.contractor_payout_batch_items where batch_id = batch.id and active);
  for o in select receivable_id from public.contractor_receivable_offsets where batch_id = batch.id loop
    perform public.fin_refresh_receivable(o.receivable_id);
  end loop;
  perform public.fin_append_event('payout_batch', batch.id, null, 'transferred', p_actor_user_id, role_name,
    jsonb_build_object('bankTransactionId', t.id, 'amount', t.amount), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_confirm_payout_transfer', p_fingerprint, public.fin_batch_json(batch.id));
end;
$$;

create or replace function public.fin_cancel_payout_batch(
  p_batch_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; batch public.contractor_payout_batches%rowtype; o record;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_cancel_payout_batch', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into batch from public.contractor_payout_batches where id = p_batch_id for update;
  if not found then raise exception 'FIN_BATCH_NOT_FOUND' using errcode = 'P0001'; end if;
  if batch.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if batch.status <> 'draft' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  update public.contractor_payout_batches set status = 'canceled', cancel_reason = btrim(p_reason), version = version + 1 where id = batch.id;
  update public.contractor_payables set status = 'ready', version = version + 1, updated_at = now()
    where id in (select payable_id from public.contractor_payout_batch_items where batch_id = batch.id and active);
  update public.contractor_payout_batch_items set active = false where batch_id = batch.id and active;
  for o in select receivable_id from public.contractor_receivable_offsets where batch_id = batch.id loop
    perform public.fin_refresh_receivable(o.receivable_id);
  end loop;
  perform public.fin_append_event('payout_batch', batch.id, null, 'canceled', p_actor_user_id, 'accountant', jsonb_build_object('reason', btrim(p_reason)), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_cancel_payout_batch', p_fingerprint, public.fin_batch_json(batch.id));
end;
$$;

create or replace function public.fin_record_installation_offset(
  p_receivable_id bigint, p_amount text, p_external_reference text, p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; rv public.contractor_receivables%rowtype; amt numeric; oid_ bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_installation_offset', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into rv from public.contractor_receivables where id = p_receivable_id for update;
  if not found then raise exception 'FIN_RECEIVABLE_NOT_FOUND' using errcode = 'P0001'; end if;
  amt := public.aw_parse_money(p_amount);
  if amt <= 0 or amt > public.fin_receivable_remaining(rv.id) then raise exception 'FIN_OFFSET_EXCEEDS_RECEIVABLE' using errcode = 'PT409'; end if;
  insert into public.contractor_receivable_offsets (receivable_id, kind, external_reference, evidence_file_id, amount, created_by_user_id)
    values (rv.id, 'installation_manual', btrim(coalesce(p_external_reference, '')), p_evidence_file_id, amt, p_actor_user_id) returning id into oid_;
  perform public.fin_refresh_receivable(rv.id);
  perform public.fin_append_event('receivable', rv.id, rv.request_id, 'installation_offset', p_actor_user_id, 'accountant',
    jsonb_build_object('offsetId', oid_, 'amount', amt, 'externalReference', btrim(coalesce(p_external_reference, ''))), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_installation_offset', p_fingerprint,
    jsonb_build_object('receivableId', rv.id, 'offsetId', oid_, 'remaining', to_char(public.fin_receivable_remaining(rv.id), 'FM9999999990.00'),
      'status', (select status from public.contractor_receivables where id = rv.id)));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_receivable_remaining', 'fin_refresh_receivable', 'fin_batch_json', 'fin_create_payout_batch',
      'fin_confirm_payout_transfer', 'fin_cancel_payout_batch', 'fin_record_installation_offset')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task13 payouts: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209101000_fin_payout_commands.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): contractor payout batches, confirmation rule and receivable offsets

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 14: Reads, queues, statements, reconciliation and invariants

**Files:**
- Create: `supabase/migrations/20261209101500_aw_finance_reads.sql`
- Modify: `supabase/tests/aw_finance_commands.sql`, `supabase/tests/run_aw_finance_checks.sh`

**Interfaces:**
- Consumes: Tasks 5–13.
- Produces (all `stable`, return `jsonb`, ≤ 100 rows, keyset on `id desc`, `nextCursor` = last id or `null`):
  - `aw_read_quote_context(p_service_order_id bigint, p_actor_user_id bigint)` → `{serviceOrderId, catalogVersion, vatRate, items:[{id, labelAr, labelEn, unitAr, unitEn, unitPrice, quantityKind, maxQuantity}], requests:[{id, requestNumber, status, grossTotal, parentRequestId, paid}], openRootRequestId}`
  - `aw_read_requests(p_actor_user_id bigint, p_actor_role text, p_queue text, p_cursor_id bigint, p_limit integer)` → `{items:[{id, requestNumber, status, buyerKind, grossTotal, finalGrossTotal, serviceOrderId, customerName, city, technicianName, contractorName, createdAt, nextAction, lateRecording, cancellationRequested}], nextCursor}`; technician queue `mine`; accountant/admin queues `pricing`, `buyer`, `company_approval`, `execution_review`, `cancellations`, `refunds`, `awaiting_external_invoice`, `ready_to_close`, `late_collections`, `all`.
  - `aw_read_queue_counts()` → `{pricing, buyer, company_approval, execution_review, cancellations, refunds, awaiting_external_invoice, ready_to_close, late_collections}`
  - `aw_read_request(p_request_id bigint, p_actor_user_id bigint, p_actor_role text)` → snapshot + `nextAction`, `executionSite`, `pricingDecisions`, `companyApproval`, `executionReports`, `receipt`, `refunds`, `externalInvoices`, `corrections`, `events`; `payable` only for `accountant`/`admin`.
  - `aw_read_order_summary(p_service_order_id bigint)` → `{items:[{requestNumber, status, buyerKind, grossTotal, paymentState: "awaiting"|"paid"|"refund_pending"|"refunded"|"canceled"|"closed"}]}` (no bank data)
  - `fin_read_customer_accounts(p_query text, p_cursor_id bigint, p_limit integer)`, `fin_read_customer_statement(p_account_id bigint, p_branch_id bigint)`
  - `fin_read_bank_transactions(p_purpose text, p_open_only boolean, p_cursor_id bigint, p_limit integer)`, `fin_read_remittance_candidates(p_bank_transaction_id bigint)`, `fin_read_open_invoices(p_account_id bigint)`
  - `fin_read_refunds(p_status text, p_cursor_id bigint, p_limit integer)`, `fin_read_payables(p_contractor_technician_id bigint, p_status text, p_cursor_id bigint, p_limit integer)`, `fin_read_payout_batches(p_status text, p_cursor_id bigint, p_limit integer)`, `fin_read_receivables(p_contractor_technician_id bigint, p_open_only boolean)`
  - `fin_read_contractor_statement(p_contractor_technician_id bigint, p_actor_user_id bigint, p_actor_role text)` — for a technician `p_contractor_technician_id` may be `null` and resolves to the actor's own top-level manager record; any other id is `AW_REQUEST_NOT_FOUND`; members (non-managers) get `AW_REQUEST_NOT_FOUND`.
  - `fin_read_reconciliation()` → `{unverifiedReceipts, lateRecordings, pendingRemittances, unallocatedBankIn, approvedRefundsNotExecuted, awaitingExternalInvoice, readyToClose, payablesReady, openReceivables}` (each a list ≤ 100 plus a `count`)
  - `fin_read_invariants()` → `{ok, custodyNegative, allocationsExceedSource, allocationsExceedInvoice, refundsExceedPaid, payableAboveBasis, closedWithoutReferences}`

- [ ] **Step 1: Append the failing checks**

```sql
-- supabase/tests/aw_finance_commands.sql (append) — Task 14
do $$
declare acc bigint := (select id from fx where name = 'acc'); techu bigint := (select id from fx where name = 'techu');
  tm bigint := (select id from fx where name = 'tm'); res jsonb; inv jsonb; counts jsonb; candidates jsonb; txn bigint;
begin
  res := public.aw_read_requests(acc, 'accountant', 'awaiting_external_invoice', null, 50);
  if jsonb_array_length(res->'items') < 1 then raise exception 'awaiting external invoice queue empty'; end if;
  counts := public.aw_read_queue_counts();
  if (counts->>'awaiting_external_invoice')::int < 1 then raise exception 'counts %', counts; end if;
  res := public.aw_read_requests(techu, 'technician', 'mine', null, 50);
  if exists (select 1 from jsonb_array_elements(res->'items') x where (x->>'id')::bigint not in (select id from public.aw_requests
      where technician_id in (select public.additional_work_actor_technician_ids(techu)))) then raise exception 'technician scope leak'; end if;
  begin
    perform public.aw_read_requests(techu, 'technician', 'pricing', null, 50);
    raise exception 'technician read an accountant queue';
  exception when others then if sqlerrm not like '%AW_QUERY_INVALID%' then raise; end if; end;
  res := public.aw_read_request((select id from fx where name = 'req_r31'), techu, 'technician');
  if res ? 'payable' then raise exception 'technician sees payable'; end if;
  res := public.aw_read_request((select id from fx where name = 'req_r31'), acc, 'accountant');
  if not res ? 'payable' or jsonb_array_length(res->'externalInvoices') <> 2 then raise exception 'accountant detail %', res; end if;
  -- Ambiguous remittance candidates: Task 9 left one unremitted 115.00 custody (the aggregated case); add a second.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object(
    'catalogItemId', (select id from fx where name = 'pipe'), 'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('amb1'), techu);
  perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('amb2'), techu);
  txn := (public.fin_record_bank_transaction('in', current_date, '115.00', 'RMT-AMB', 'tm', 'contractor_remittance', null, tm, null,
    gen_random_uuid(), pg_temp.fp('amb'), acc)->>'id')::bigint;
  candidates := public.fin_read_remittance_candidates(txn);
  if (candidates->>'ambiguous')::boolean is not true then raise exception 'ambiguous candidates %', candidates; end if;
  res := public.fin_read_invariants();
  if (res->>'ok')::boolean is not true then raise exception 'invariants %', res; end if;
  res := public.fin_read_customer_statement((select id from fx where name = 'company'), null);
  if res->'totals'->>'outstanding' is null then raise exception 'statement %', res; end if;
  raise notice 'task14 reads: ok';
end;
$$;
```

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: FAIL with `function public.aw_read_requests(...) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- supabase/migrations/20261209101500_aw_finance_reads.sql

create or replace function public.aw_money(p numeric)
returns text language sql immutable security invoker set search_path = '' as $$
  select case when p is null then null else to_char(p, 'FM9999999990.00') end;
$$;

create or replace function public.aw_queue_predicate(p_queue text, r public.aw_requests)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case p_queue
    when 'all' then true
    when 'pricing' then r.status = 'pricing_pending'
    when 'buyer' then r.buyer_kind = 'company' and r.customer_account_id is null
      and r.status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval')
    when 'company_approval' then r.status = 'awaiting_company_approval' and r.customer_account_id is not null
    when 'execution_review' then r.status = 'execution_reported'
    when 'cancellations' then r.status = 'ready_to_execute' and r.cancellation_requested_at is not null
    when 'refunds' then exists (select 1 from public.finance_refunds f where f.request_id = r.id and f.status <> 'executed')
    when 'awaiting_external_invoice' then
      (r.status in ('execution_approved', 'ready_to_execute', 'execution_reported', 'canceled_refunded', 'cancellation_pending_refund')
        and (r.buyer_kind = 'individual' or r.status = 'execution_approved')
        and coalesce((select sum(case i.kind when 'invoice' then i.gross_amount else -i.gross_amount end) from public.aw_external_invoices i where i.request_id = r.id), 0)
          is distinct from case when r.status in ('execution_approved', 'canceled_refunded') then r.final_gross_total
            when r.buyer_kind = 'individual' then (select c.amount from public.finance_customer_receipts c where c.request_id = r.id and c.status in ('recorded', 'verified'))
          end)
        and (r.buyer_kind = 'company' or exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id))
    when 'ready_to_close' then r.status = 'execution_approved'
      and coalesce((select sum(case i.kind when 'invoice' then i.gross_amount else -i.gross_amount end) from public.aw_external_invoices i where i.request_id = r.id), -1) = r.final_gross_total
    when 'late_collections' then exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.late_recording)
    else false end;
$$;

create or replace function public.aw_request_list_item(r public.aw_requests)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'requestNumber', r.request_number, 'status', r.status, 'version', r.version, 'buyerKind', r.buyer_kind,
    'grossTotal', public.aw_money(r.gross_total), 'finalGrossTotal', public.aw_money(r.final_gross_total), 'serviceOrderId', r.service_order_id,
    'customerName', r.execution_site->>'customerName', 'city', r.execution_site->>'city',
    'technicianName', (select t.name from public.technicians t where t.id = r.technician_id),
    'contractorName', (select t.name from public.technicians t where t.id = r.contractor_technician_id),
    'createdAt', r.created_at, 'nextAction', public.aw_next_action(r.id),
    'lateRecording', exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.late_recording),
    'cancellationRequested', r.cancellation_requested_at is not null);
$$;

create or replace function public.aw_read_requests(p_actor_user_id bigint, p_actor_role text, p_queue text, p_cursor_id bigint, p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 50), 1), 100); items jsonb;
begin
  if p_actor_role = 'technician' then
    perform public.aw_require_actor(p_actor_user_id, array['technician']);
    if coalesce(p_queue, 'mine') <> 'mine' then raise exception 'AW_QUERY_INVALID' using errcode = 'P0001'; end if;
    select coalesce(jsonb_agg(public.aw_request_list_item(r) order by r.id desc), '[]'::jsonb) into items from (
      select * from public.aw_requests r where r.technician_id in (select public.additional_work_actor_technician_ids(p_actor_user_id))
        and (p_cursor_id is null or r.id < p_cursor_id) order by r.id desc limit lim) r;
  elsif p_actor_role in ('accountant', 'admin') then
    perform public.aw_require_actor(p_actor_user_id, array[p_actor_role]);
    if p_queue not in ('pricing', 'buyer', 'company_approval', 'execution_review', 'cancellations', 'refunds', 'awaiting_external_invoice',
      'ready_to_close', 'late_collections', 'all') then raise exception 'AW_QUERY_INVALID' using errcode = 'P0001'; end if;
    select coalesce(jsonb_agg(public.aw_request_list_item(r) order by r.id desc), '[]'::jsonb) into items from (
      select * from public.aw_requests r where public.aw_queue_predicate(p_queue, r) and (p_cursor_id is null or r.id < p_cursor_id)
        order by r.id desc limit lim) r;
  else
    raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object('items', items,
    'nextCursor', case when jsonb_array_length(items) = lim then (items->(lim - 1)->>'id')::bigint end);
end;
$$;

create or replace function public.aw_read_queue_counts()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_object_agg(q, (select count(*) from public.aw_requests r where public.aw_queue_predicate(q, r)))
  from unnest(array['pricing', 'buyer', 'company_approval', 'execution_review', 'cancellations', 'refunds', 'awaiting_external_invoice',
    'ready_to_close', 'late_collections']) q;
$$;

create or replace function public.aw_read_request(p_request_id bigint, p_actor_user_id bigint, p_actor_role text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype; result jsonb;
begin
  select * into r from public.aw_requests where id = p_request_id;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_actor_role = 'technician' then
    perform public.aw_require_actor(p_actor_user_id, array['technician']);
    if r.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
      raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  elsif p_actor_role in ('accountant', 'admin') then
    perform public.aw_require_actor(p_actor_user_id, array[p_actor_role]);
  else
    raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
  end if;
  result := public.aw_request_result(r.id) || jsonb_build_object(
    'serviceOrderId', r.service_order_id, 'parentRequestId', r.parent_request_id, 'executionSite', r.execution_site,
    'contractorTechnicianId', r.contractor_technician_id,
    'vatRate', r.vat_rate::text, 'supplyDate', r.supply_date, 'invoiceDueDate', r.invoice_due_date, 'closedAt', r.closed_at,
    'cancellationRequestedAt', r.cancellation_requested_at, 'cancellationRequestReason', r.cancellation_request_reason, 'cancelReason', r.cancel_reason,
    'customerAccount', case when r.customer_account_id is null then null else
      (select jsonb_build_object('id', a.id, 'legalName', a.legal_name, 'branchName', (select b.name from public.customer_account_branches b where b.id = r.branch_id))
       from public.customer_accounts a where a.id = r.customer_account_id) end,
    'pricingDecisions', coalesce((select jsonb_agg(jsonb_build_object('lineId', d.line_id, 'decision', d.decision, 'amount', public.aw_money(d.amount),
      'note', d.note, 'createdAt', d.created_at) order by d.id) from public.aw_pricing_decisions d where d.request_id = r.id), '[]'::jsonb),
    'companyApproval', (select jsonb_build_object('representativeName', c.representative_name, 'approvedGross', public.aw_money(c.approved_gross),
      'reference', c.reference, 'evidenceFileId', c.evidence_file_id, 'confirmedAt', c.confirmed_at) from public.aw_company_approvals c where c.request_id = r.id),
    'executionReports', coalesce((select jsonb_agg(jsonb_build_object('reportNo', e.report_no, 'lines', e.lines, 'createdAt', e.created_at) order by e.report_no)
      from public.aw_execution_reports e where e.request_id = r.id), '[]'::jsonb),
    'receipt', (select jsonb_build_object('id', c.id, 'method', c.method, 'amount', public.aw_money(c.amount), 'receivedAt', c.received_at,
      'recordedAt', c.recorded_at, 'lateRecording', c.late_recording, 'status', c.status, 'verifiedAt', c.verified_at)
      from public.finance_customer_receipts c where c.request_id = r.id and c.status in ('recorded', 'verified')),
    'refunds', coalesce((select jsonb_agg(public.fin_refund_json(f.id) order by f.id) from public.finance_refunds f where f.request_id = r.id), '[]'::jsonb),
    'externalInvoices', coalesce((select jsonb_agg(public.aw_external_invoice_json(i.id) order by i.id) from public.aw_external_invoices i where i.request_id = r.id), '[]'::jsonb),
    'corrections', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'grossAmount', public.aw_money(q.gross_amount), 'reason', q.reason,
      'lines', q.lines, 'createdAt', q.created_at) order by q.id) from public.aw_quantity_corrections q where q.request_id = r.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'fromStatus', e.from_status, 'toStatus', e.to_status,
      'actorRole', e.actor_role, 'note', e.note, 'createdAt', e.created_at) order by e.id) from public.aw_request_events e where e.request_id = r.id), '[]'::jsonb));
  if p_actor_role in ('accountant', 'admin') then
    result := result || jsonb_build_object('payable', (select jsonb_build_object('id', p.id, 'rule', p.rule, 'basisGross', public.aw_money(p.basis_gross),
      'basisVat', public.aw_money(p.basis_vat), 'originalAmount', public.aw_money(p.original_amount), 'amount', public.aw_money(p.amount),
      'status', p.status, 'version', p.version) from public.contractor_payables p where p.request_id = r.id),
      'custodyBalance', public.aw_money(public.aw_custody_balance(r.id)));
  end if;
  return result;
end;
$$;

create or replace function public.aw_read_quote_context(p_service_order_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare o record; state public.additional_work_catalog_state%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  select id, technician_id into o from public.service_orders where id = p_service_order_id;
  if not found or o.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into state from public.additional_work_catalog_state where id;
  return jsonb_build_object('serviceOrderId', o.id, 'catalogVersion', state.catalog_version, 'vatRate', state.vat_rate::text,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'labelAr', i.label_ar, 'labelEn', i.label_en, 'unitAr', i.unit_ar,
      'unitEn', i.unit_en, 'unitPrice', public.aw_money(i.reference_unit_price), 'quantityKind', i.quantity_kind, 'maxQuantity', i.max_quantity::text)
      order by i.sort_order, i.id) from public.additional_work_catalog_items i where i.status = 'active'), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'requestNumber', r.request_number, 'status', r.status,
      'grossTotal', public.aw_money(r.gross_total), 'parentRequestId', r.parent_request_id, 'paid', r.price_locked_at is not null) order by r.id)
      from public.aw_requests r where r.service_order_id = o.id), '[]'::jsonb),
    'openRootRequestId', (select r.id from public.aw_requests r where r.service_order_id = o.id and r.parent_request_id is null
      and r.status not in ('closed', 'canceled_before_payment', 'canceled_refunded')));
end;
$$;

create or replace function public.aw_read_order_summary(p_service_order_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('requestNumber', r.request_number, 'status', r.status,
    'buyerKind', r.buyer_kind, 'grossTotal', public.aw_money(coalesce(r.final_gross_total, r.gross_total)),
    'paymentState', case
      when r.status = 'closed' then 'closed'
      when r.status = 'canceled_before_payment' then 'canceled'
      when r.status = 'canceled_refunded' then 'refunded'
      when r.status = 'cancellation_pending_refund' then 'refund_pending'
      when r.price_locked_at is not null then 'paid'
      else 'awaiting' end) order by r.id), '[]'::jsonb))
  from public.aw_requests r where r.service_order_id = p_service_order_id;
$$;

create or replace function public.fin_read_customer_accounts(p_query text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (
    select a.id from public.customer_accounts a
     where (coalesce(btrim(p_query), '') = '' or a.legal_name ilike '%' || btrim(p_query) || '%' or a.vat_number = btrim(p_query) or a.cr_number = btrim(p_query))
       and (p_cursor_id is null or a.id < p_cursor_id)
     order by a.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.fin_customer_account_json(id) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_customer_statement(p_account_id bigint, p_branch_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with inv as (
    select i.*, r.branch_id, r.request_number, public.aw_invoice_due(i.id) as due
      from public.aw_external_invoices i join public.aw_requests r on r.id = i.request_id
     where i.customer_account_id = p_account_id and (p_branch_id is null or r.branch_id = p_branch_id)),
  credits as (
    select 'bank_transaction' as kind, t.id, t.bank_reference as reference, t.value_date as date, t.amount,
           public.fin_source_available('bank_transaction', t.id) as available
      from public.finance_bank_transactions t where t.customer_account_id = p_account_id and t.direction = 'in'
    union all
    select 'credit_note', i.id, i.number, i.issue_date, i.gross_amount, public.fin_source_available('credit_note', i.id)
      from public.aw_external_invoices i where i.customer_account_id = p_account_id and i.kind = 'credit_note' and i.correction_id is not null)
  select jsonb_build_object(
    'account', public.fin_customer_account_json(p_account_id), 'branchId', p_branch_id,
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'number', number, 'issueDate', issue_date, 'requestNumber', request_number,
      'branchId', branch_id, 'grossAmount', public.aw_money(gross_amount), 'due', public.aw_money(due)) order by issue_date, id) from inv), '[]'::jsonb),
    'credits', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'reference', reference, 'date', date,
      'amount', public.aw_money(amount), 'available', public.aw_money(available)) order by date, id) from credits), '[]'::jsonb),
    'totals', jsonb_build_object(
      'invoiced', public.aw_money(coalesce((select sum(gross_amount) from inv where kind = 'invoice'), 0)),
      'credited', public.aw_money(coalesce((select sum(gross_amount) from inv where kind = 'credit_note'), 0)),
      'outstanding', public.aw_money(coalesce((select sum(due) from inv where kind = 'invoice'), 0)),
      'unallocated', public.aw_money(coalesce((select sum(available) from credits), 0))));
$$;

create or replace function public.fin_read_bank_transactions(p_purpose text, p_open_only boolean, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (
    select t.*, case when t.direction = 'in' then public.fin_source_available('bank_transaction', t.id) end as available
      from public.finance_bank_transactions t
     where (p_purpose is null or t.purpose = p_purpose) and (p_cursor_id is null or t.id < p_cursor_id)
       and (not coalesce(p_open_only, false) or (t.direction = 'in' and public.fin_source_available('bank_transaction', t.id) > 0)
            or (t.direction = 'out' and not exists (select 1 from public.contractor_payout_batches b where b.bank_transaction_id = t.id)
                and not exists (select 1 from public.finance_refunds f where f.bank_transaction_id = t.id)))
     order by t.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'direction', direction, 'valueDate', value_date,
      'amount', public.aw_money(amount), 'bankReference', bank_reference, 'counterparty', counterparty, 'purpose', purpose,
      'customerAccountId', customer_account_id, 'contractorTechnicianId', contractor_technician_id, 'available', public.aw_money(available),
      'recordedAt', recorded_at) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_remittance_candidates(p_bank_transaction_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with t as (select * from public.finance_bank_transactions where id = p_bank_transaction_id and purpose = 'contractor_remittance'),
  open_custody as (
    select r.id, r.request_number, public.aw_custody_balance(r.id) as balance
      from public.aw_requests r, t where r.contractor_technician_id = t.contractor_technician_id
       and exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.status = 'recorded')
       and public.aw_custody_balance(r.id) > 0)
  select jsonb_build_object('bankTransactionId', p_bank_transaction_id,
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('requestId', id, 'requestNumber', request_number, 'custodyBalance', public.aw_money(balance))
      order by id) from open_custody where balance = (select amount from t)), '[]'::jsonb),
    'ambiguous', (select count(*) from open_custody where balance = (select amount from t)) > 1,
    'noSingleMatch', (select count(*) from open_custody where balance = (select amount from t)) = 0,
    'openCustodyTotal', public.aw_money(coalesce((select sum(balance) from open_custody), 0)));
$$;

create or replace function public.fin_read_open_invoices(p_account_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(public.aw_external_invoice_json(i.id) order by i.issue_date, i.id), '[]'::jsonb))
    from public.aw_external_invoices i where i.customer_account_id = p_account_id and i.kind = 'invoice' and public.aw_invoice_due(i.id) > 0;
$$;

create or replace function public.fin_read_refunds(p_status text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (select f.id from public.finance_refunds f where (p_status is null or f.status = p_status) and (p_cursor_id is null or f.id < p_cursor_id)
    order by f.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.fin_refund_json(id) || jsonb_build_object('requestNumber',
      (select r.request_number from public.aw_requests r join public.finance_refunds f on f.request_id = r.id where f.id = page.id)) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_payables(p_contractor_technician_id bigint, p_status text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (select p.* from public.contractor_payables p
     where (p_contractor_technician_id is null or p.contractor_technician_id = p_contractor_technician_id)
       and (p_status is null or p.status = p_status) and (p_cursor_id is null or p.id < p_cursor_id)
     order by p.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'requestId', p.request_id,
      'requestNumber', (select r.request_number from public.aw_requests r where r.id = p.request_id),
      'contractorTechnicianId', p.contractor_technician_id, 'contractorName', (select t.name from public.technicians t where t.id = p.contractor_technician_id),
      'rule', p.rule, 'basisGross', public.aw_money(p.basis_gross), 'basisVat', public.aw_money(p.basis_vat), 'amount', public.aw_money(p.amount),
      'status', p.status, 'version', p.version, 'readyAt', p.ready_at) order by p.id desc) from page p), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_payout_batches(p_status text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (select b.id from public.contractor_payout_batches b where (p_status is null or b.status = p_status) and (p_cursor_id is null or b.id < p_cursor_id)
    order by b.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.fin_batch_json(id) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_receivables(p_contractor_technician_id bigint, p_open_only boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'requestId', v.request_id,
      'requestNumber', (select r.request_number from public.aw_requests r where r.id = v.request_id), 'amount', public.aw_money(v.amount),
      'remaining', public.aw_money(public.fin_receivable_remaining(v.id)), 'reasonKind', v.reason_kind, 'status', v.status, 'createdAt', v.created_at)
      order by v.id), '[]'::jsonb))
  from public.contractor_receivables v
  where (p_contractor_technician_id is null or v.contractor_technician_id = p_contractor_technician_id)
    and (not coalesce(p_open_only, false) or v.status <> 'settled');
$$;

create or replace function public.fin_read_contractor_statement(p_contractor_technician_id bigint, p_actor_user_id bigint, p_actor_role text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare contractor bigint := p_contractor_technician_id;
begin
  if p_actor_role = 'technician' then
    perform public.aw_require_actor(p_actor_user_id, array['technician']);
    -- A technician reads only their own contractor statement: the top-level manager record they hold.
    select t.id into contractor from public.technicians t
     where t.user_id = p_actor_user_id and t.manager_technician_id is null and t.team_role = 'manager' order by t.id limit 1;
    if contractor is null or (p_contractor_technician_id is not null and p_contractor_technician_id <> contractor) then
      raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  elsif p_actor_role in ('accountant', 'admin') then
    perform public.aw_require_actor(p_actor_user_id, array[p_actor_role]);
  else
    raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object('contractorTechnicianId', contractor,
    'custody', coalesce((select jsonb_agg(jsonb_build_object('requestId', r.id, 'requestNumber', r.request_number,
        'balance', public.aw_money(public.aw_custody_balance(r.id))) order by r.id)
      from public.aw_requests r where r.contractor_technician_id = contractor and public.aw_custody_balance(r.id) <> 0), '[]'::jsonb),
    'custodyTotal', public.aw_money(coalesce((select sum(case kind when 'collected' then amount else -amount end) from public.contractor_custody_entries
      where contractor_technician_id = contractor), 0)),
    'payables', public.fin_read_payables(contractor, null, null, 100)->'items',
    'receivables', public.fin_read_receivables(contractor, false)->'items',
    'batches', coalesce((select jsonb_agg(public.fin_batch_json(b.id) order by b.id desc) from public.contractor_payout_batches b
      where b.contractor_technician_id = contractor), '[]'::jsonb));
end;
$$;

create or replace function public.fin_read_reconciliation()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'unverifiedReceipts', (select jsonb_build_object('count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('receiptId', c.id, 'requestId', c.request_id,
      'amount', public.aw_money(c.amount), 'receivedAt', c.received_at)) filter (where rn <= 100), '[]'::jsonb))
      from (select c.*, row_number() over (order by c.id) rn from public.finance_customer_receipts c where c.status = 'recorded') c),
    'lateRecordings', (select jsonb_build_object('count', count(*)) from public.finance_customer_receipts where late_recording),
    'pendingRemittances', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(b), 0)))
      from (select public.aw_custody_balance(r.id) b from public.aw_requests r) x where b > 0),
    'unallocatedBankIn', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(a), 0)))
      from (select public.fin_source_available('bank_transaction', t.id) a from public.finance_bank_transactions t where t.direction = 'in') x where a > 0),
    'approvedRefundsNotExecuted', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(amount), 0)))
      from public.finance_refunds where status <> 'executed'),
    'awaitingExternalInvoice', (public.aw_read_queue_counts()->'awaiting_external_invoice'),
    'readyToClose', (public.aw_read_queue_counts()->'ready_to_close'),
    'payablesReady', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(amount), 0))) from public.contractor_payables where status = 'ready'),
    'openReceivables', (select jsonb_build_object('count', count(*)) from public.contractor_receivables where status <> 'settled'));
$$;

-- Nightly and test invariants (technical plan 9.5 without the tax-document rows).
create or replace function public.fin_read_invariants()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with checks as (select
    coalesce((select jsonb_agg(contractor_technician_id) from (select contractor_technician_id, request_id,
      sum(case kind when 'collected' then amount else -amount end) s from public.contractor_custody_entries group by 1, 2) x where s < 0), '[]'::jsonb) as custody_negative,
    coalesce((select jsonb_agg(id) from public.finance_bank_transactions t where t.direction = 'in' and public.fin_source_available('bank_transaction', t.id) < 0), '[]'::jsonb)
      || coalesce((select jsonb_agg(id) from public.aw_external_invoices i where i.kind = 'credit_note' and public.fin_source_available('credit_note', i.id) < 0), '[]'::jsonb) as alloc_source,
    coalesce((select jsonb_agg(id) from public.aw_external_invoices i where i.kind = 'invoice' and public.aw_invoice_due(i.id) < 0), '[]'::jsonb) as alloc_invoice,
    coalesce((select jsonb_agg(c.id) from public.finance_customer_receipts c where (select coalesce(sum(f.amount), 0) from public.finance_refunds f where f.receipt_id = c.id) > c.amount), '[]'::jsonb) as refunds_paid,
    coalesce((select jsonb_agg(p.id) from public.contractor_payables p where p.amount > p.original_amount or p.original_amount <> p.basis_gross - p.basis_vat), '[]'::jsonb) as payable_basis,
    coalesce((select jsonb_agg(r.id) from public.aw_requests r where r.status = 'closed' and coalesce((select sum(case i.kind when 'invoice' then i.gross_amount else -i.gross_amount end)
      from public.aw_external_invoices i where i.request_id = r.id), -1) <> r.final_gross_total), '[]'::jsonb) as closed_refs)
  select jsonb_build_object('ok', custody_negative = '[]' and alloc_source = '[]' and alloc_invoice = '[]' and refunds_paid = '[]' and payable_basis = '[]' and closed_refs = '[]',
    'custodyNegative', custody_negative, 'allocationsExceedSource', alloc_source, 'allocationsExceedInvoice', alloc_invoice,
    'refundsExceedPaid', refunds_paid, 'payableAboveBasis', payable_basis, 'closedWithoutReferences', closed_refs) from checks;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_money', 'aw_queue_predicate', 'aw_request_list_item', 'aw_read_requests', 'aw_read_queue_counts',
      'aw_read_request', 'aw_read_quote_context', 'aw_read_order_summary', 'fin_read_customer_accounts', 'fin_read_customer_statement',
      'fin_read_bank_transactions', 'fin_read_remittance_candidates', 'fin_read_open_invoices', 'fin_read_refunds', 'fin_read_payables',
      'fin_read_payout_batches', 'fin_read_receivables', 'fin_read_contractor_statement', 'fin_read_reconciliation', 'fin_read_invariants')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 4: Run the checks to verify they pass**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql`
Expected: notices up to `task14 reads: ok`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209101500_aw_finance_reads.sql supabase/tests/aw_finance_commands.sql supabase/tests/run_aw_finance_checks.sh
git commit -m "feat(aw-finance): queues, request detail, statements, reconciliation and invariants

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 15: Concurrency checks, invariants, DATABASE.md and the PR 2 gate

**Files:**
- Create: `supabase/tests/aw_finance_concurrency.sh`, `supabase/tests/aw_finance_concurrency_setup.sql`
- Modify: `supabase/tests/aw_finance_commands.sql` (final invariant block), `DATABASE.md` (extend the Task 4 paragraph), `edge-api/test/awFinanceMigrations.test.js`

**Interfaces:**
- Consumes: every PR 2 function.
- Produces: `sh supabase/tests/aw_finance_concurrency.sh` (local stack only, after `supabase db reset --local` has applied the accounting migrations; prints `race <name>: ok` per race and exits non-zero on any failure).

- [ ] **Step 1: Close the commands check file with the invariants**

```sql
-- supabase/tests/aw_finance_commands.sql (append, last block before rollback;)
do $$
declare res jsonb := public.fin_read_invariants();
begin
  if (res->>'ok')::boolean is not true then raise exception 'invariants after all scenarios: %', res; end if;
  if exists (select 1 from public.aw_requests r where not exists (select 1 from public.aw_request_events e where e.request_id = r.id)) then
    raise exception 'a request has no event'; end if;
  if (select count(*) from public.audit_logs where event_type in ('additional_work_v2', 'finance')) = 0 then raise exception 'no audit rows'; end if;
  raise notice 'task15 invariants: ok';
end;
$$;
```

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql` — Expected: notices through `task15 invariants: ok`.

- [ ] **Step 2: Write the committed-fixture setup for races**

```sql
-- supabase/tests/aw_finance_concurrency_setup.sql — committed local data tagged [CONC]; prints "key=value" lines.
do $$
declare tag text := 'conc' || extract(epoch from clock_timestamp())::bigint; acc bigint; acc2 bigint; tmu bigint; techu bigint; tm bigint; tech bigint;
  pipe bigint; so bigint; res jsonb; req bigint; req2 bigint; company bigint; c1 bigint; c2 bigint; t bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CONC] acc', tag || '.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CONC] acc2', tag || '.acc2@local.test', 'x', 'accountant', 'active') returning id into acc2;
  insert into public.users (name, email, password_hash, role, status) values ('[CONC] tm', tag || '.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CONC] tm', tmu, 'manager', '0500000000', 'E2E') returning id into tm;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values (tag, 'بند', 'Item', 'متر', 'm', 100.00, 'decimal', 50, acc, acc) returning id into pipe;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CONC] c', '0500000009', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
  res := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), null,
    gen_random_uuid(), repeat('1', 64), tmu);
  req := (res->>'id')::bigint;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CONC] c2', '0500000010', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
  res := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1',
    'discountRequested', '10.00', 'discountReason', 'x')), null, gen_random_uuid(), repeat('2', 64), tmu);
  req2 := (res->>'id')::bigint;
  raise notice 'acc=% acc2=% tmu=% tm=% pipe=% req=% req2=%', acc, acc2, tmu, tm, pipe, req, req2;
end;
$$;
```

- [ ] **Step 3: Write the race runner**

```sh
#!/bin/sh
# supabase/tests/aw_finance_concurrency.sh — two real sessions per race on the LOCAL stack only.
set -e
root="$(cd "$(dirname "$0")/../.." && pwd)"
container="${CONTAINER:-supabase_db_rentit}"
if [ "$container" != "supabase_db_rentit" ]; then echo "refusing non-local RentIT database container" >&2; exit 2; fi
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
case "$endpoint" in unix://*) ;; *) echo "refusing non-local Docker endpoint" >&2; exit 2 ;; esac
project="$(docker inspect "$container" --format '{{index .Config.Labels "com.supabase.cli.project"}}')"
if [ "$project" != "rentit" ]; then echo "unexpected local Supabase project" >&2; exit 2; fi
q() { docker exec -i "$container" psql -U postgres -d postgres -qAt "$@"; }
ids="$(q -v ON_ERROR_STOP=1 < "$root/supabase/tests/aw_finance_concurrency_setup.sql" 2>&1 | sed -n 's/.*NOTICE:  //p')"
for kv in $ids; do eval "$kv"; done
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# race NAME SQL_A SQL_B: A holds its transaction open for 1s; B starts 0.2s later and must serialize behind A.
race() {
  name="$1"
  printf 'begin;\n%s\nselect pg_sleep(1);\ncommit;\n' "$2" | q > "$tmp/$name.a" 2>&1 &
  pid=$!
  sleep 0.2
  printf 'begin;\n%s\ncommit;\n' "$3" | q > "$tmp/$name.b" 2>&1 || true
  wait "$pid" || true
}
version() { q -c "select version from public.aw_requests where id = $1"; }

v="$(version "$req")"
race collection \
  "select public.fin_record_contractor_collection($req, $v, '115.00', now(), gen_random_uuid(), repeat('a', 64), $tmu);" \
  "select public.fin_record_contractor_collection($req, $v, '115.00', now(), gen_random_uuid(), repeat('b', 64), $tmu);"
grep -q 'AW_ALREADY_PAID\|AW_VERSION_CONFLICT' "$tmp/collection.b" || { cat "$tmp/collection.a" "$tmp/collection.b"; echo "race collection: FAIL" >&2; exit 1; }
[ "$(q -c "select count(*) from public.finance_customer_receipts where request_id = $req")" = "1" ] || { echo "race collection: two receipts" >&2; exit 1; }
echo "race collection: ok"

# Decision and collection race: collection must never run at the pre-decision price.
v2="$(version "$req2")"; line2="$(q -c "select id from public.aw_request_lines where request_id = $req2")"
race decision_vs_collection \
  "select public.aw_decide_pricing($req2, $v2, '[{\"lineId\": $line2, \"discount\": \"approve\"}]', '', gen_random_uuid(), repeat('c', 64), $acc);" \
  "select public.fin_record_contractor_collection($req2, $v2, '115.00', now(), gen_random_uuid(), repeat('d', 64), $tmu);"
grep -q 'AW_COLLECTION_BLOCKED_PENDING_DECISION\|AW_VERSION_CONFLICT\|AW_AMOUNT_MISMATCH' "$tmp/decision_vs_collection.b" \
  || { cat "$tmp/decision_vs_collection.b"; echo "race decision_vs_collection: FAIL" >&2; exit 1; }
echo "race decision_vs_collection: ok"

# Two payout batches for the same payable: exactly one draft batch item.
t_in="$(q -c "select (public.fin_record_bank_transaction('in', current_date, '115.00', 'CONC-RMT-$req', 'tm', 'contractor_remittance', null, $tm, null, gen_random_uuid(), repeat('e', 64), $acc)->>'id')")"
q -c "select public.fin_match_contractor_remittance($t_in, $req, gen_random_uuid(), repeat('f', 64), $acc);" > /dev/null
pay="$(q -c "select id from public.contractor_payables where request_id = $req")"
race payout_batch \
  "select public.fin_create_payout_batch($tm, array[$pay], '[]', gen_random_uuid(), repeat('0', 63) || '1', $acc);" \
  "select public.fin_create_payout_batch($tm, array[$pay], '[]', gen_random_uuid(), repeat('0', 63) || '2', $acc2);"
grep -q 'FIN_PAYABLE_NOT_READY' "$tmp/payout_batch.b" || { cat "$tmp/payout_batch.b"; echo "race payout_batch: FAIL" >&2; exit 1; }
[ "$(q -c "select count(*) from public.contractor_payout_batch_items where payable_id = $pay and active")" = "1" ] || { echo "race payout_batch: two items" >&2; exit 1; }
echo "race payout_batch: ok"

[ "$(q -c "select (public.fin_read_invariants()->>'ok')")" = "true" ] || { echo "invariants failed after races" >&2; exit 1; }
echo "aw_finance_concurrency: ok"
```

Append the allocation race after `payout_batch` (it needs committed company fixtures from a second setup block):

```sql
-- supabase/tests/aw_finance_concurrency_setup.sql (append) — two invoiced company requests of 230.00 and one 315.00 transfer.
do $$
declare acc bigint := (select id from public.users where name = '[CONC] acc' order by id desc limit 1);
  tmu bigint := (select id from public.users where name = '[CONC] tm' order by id desc limit 1);
  tm bigint := (select id from public.technicians where user_id = tmu);
  pipe bigint := (select id from public.additional_work_catalog_items where label_ar = 'بند' and code like 'conc%' order by id desc limit 1);
  company bigint; so bigint; res jsonb; rid bigint; inv bigint[] := '{}'; t bigint; n int;
begin
  res := public.fin_save_customer_account(null, null, jsonb_build_object('kind', 'company', 'legalName', '[CONC] Co ' || clock_timestamp(),
    'vatStatus', 'unknown', 'address', jsonb_build_object('city', 'Riyadh')), gen_random_uuid(), repeat('3', 64), acc);
  company := (res->>'id')::bigint;
  for n in 1..2 loop
    insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
      values ('[CONC] co', '0500000011', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
    res := public.aw_submit_request(so, 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '2')), null,
      gen_random_uuid(), repeat('4', 64), tmu);
    rid := (res->>'id')::bigint;
    res := public.aw_assign_buyer(rid, (res->>'version')::int, company, null, gen_random_uuid(), repeat('5', 64), acc);
    res := public.aw_record_company_approval(rid, (res->>'version')::int, 'rep', '230.00', 'PO-C' || rid, null, gen_random_uuid(), repeat('6', 64), acc);
    res := public.aw_report_execution(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId',
      (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', '2')), gen_random_uuid(), repeat('7', 64), tmu);
    res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', current_date, current_date + 30, '', gen_random_uuid(), repeat('8', 64), acc);
    inv := inv || (public.aw_record_external_invoice(rid, 'invoice', 'CONC-INV-' || rid, current_date, '230.00', null, null, null, '',
      gen_random_uuid(), repeat('9', 64), acc)->>'id')::bigint;
  end loop;
  t := (public.fin_record_bank_transaction('in', current_date, '315.00', 'CONC-CO-' || company, 'co', 'customer_receipt', company, null, null,
    gen_random_uuid(), repeat('a', 64), acc)->>'id')::bigint;
  raise notice 'inv_a=% inv_b=% t_co=%', inv[1], inv[2], t;
end;
$$;
```

```sh
# supabase/tests/aw_finance_concurrency.sh (append after the payout_batch race)
race allocation \
  "select public.fin_allocate('[{\"kind\":\"bank_transaction\",\"id\":$t_co,\"amount\":\"230.00\"}]', '[{\"externalInvoiceId\":$inv_a,\"amount\":\"230.00\"}]', gen_random_uuid(), repeat('b', 64), $acc);" \
  "select public.fin_allocate('[{\"kind\":\"bank_transaction\",\"id\":$t_co,\"amount\":\"230.00\"}]', '[{\"externalInvoiceId\":$inv_b,\"amount\":\"230.00\"}]', gen_random_uuid(), repeat('c', 64), $acc2);"
grep -q 'FIN_ALLOCATION_EXCEEDS_SOURCE' "$tmp/allocation.b" || { cat "$tmp/allocation.b"; echo "race allocation: FAIL" >&2; exit 1; }
echo "race allocation: ok"
```

Each fingerprint in the setup is used once per `(actor, key)` with a fresh `gen_random_uuid()` key, so reusing the same hex string across calls is safe.

- [ ] **Step 4: Run the races on the local stack**

Run (local only): `supabase db reset --local && sh supabase/tests/aw_finance_concurrency.sh`
Expected: `race collection: ok`, `race decision_vs_collection: ok`, `race payout_batch: ok`, `race allocation: ok`, `aw_finance_concurrency: ok`.

- [ ] **Step 5: Static test that the runner lists every PR 2 migration**

```js
// edge-api/test/awFinanceMigrations.test.js (append)
test("the SQL runner applies every accounting migration that exists on disk", async () => {
  const runner = await readFile(new URL("../../supabase/tests/run_aw_finance_checks.sh", import.meta.url), "utf8");
  const listed = new Set([...runner.matchAll(/^(\d{14}_[a-z0-9_]+\.sql)$/gm)].map((m) => m[1]));
  const onDisk = (await readdir(new URL("../../supabase/migrations/", import.meta.url)))
    .filter((name) => /^20261209\d{6}_(aw|fin)_/.test(name));
  for (const name of onDisk) assert.ok(listed.has(name), `${name} missing from run_aw_finance_checks.sh`);
});
```

Run: `cd edge-api && node --test test/awFinanceMigrations.test.js` — Expected: PASS.

- [ ] **Step 6: DATABASE.md**

Extend the Task 4 paragraph with: the command list grouped as in this PR (parties, pricing, buyer, collection, settlement, execution, billing, payouts, reads), the stable code prefixes and PT409 rule, the idempotency contract (`aw_command_log`), the decision-12 confirmation rule, the share/remainder rounding rule, the close prerequisites (ruling 2), that admin can only call `aw_cancel_request` (and `fin_confirm_payout_transfer` as system owner), and both local check scripts.

- [ ] **Step 7: PR gate and Staging release (owner approval at the time)**

```bash
cd edge-api && node --test test/*.test.js
cd edge-api && node_modules/.bin/eslint "src/**/*.js" "scripts/**/*.mjs"
cd edge-api && node ./scripts/validate-staging-config.mjs
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql
supabase db reset --local && sh supabase/tests/aw_finance_concurrency.sh
```
Staging: restamp, apply PR 2 migrations to `vujcasxqmzltfmstijwu` only, check migration parity, run security and performance advisors, and record the results in the PR.

- [ ] **Step 8: Commit**

```bash
git add supabase/tests/aw_finance_concurrency.sh supabase/tests/aw_finance_concurrency_setup.sql supabase/tests/aw_finance_commands.sql DATABASE.md edge-api/test/awFinanceMigrations.test.js
git commit -m "test(aw-finance): concurrency races, invariants and DATABASE.md for commands

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## PR 3 — Worker routes behind flags

Branch `feat/aw-finance-worker`. All four flags stay `"false"` in `[vars]` and `[env.staging.vars]`. The Worker never computes an amount that is written; `awMoney.js` only validates strings, mirrors SQL rounding in fixtures and formats display values.

Additional files for this PR (added to the File Structure): `edge-api/src/services/awV2Normalizers.js` (request body normalizers shared by the route modules).

### Task 16: BigInt halala module and the spec acceptance fixtures

**Files:**
- Create: `edge-api/src/services/awMoney.js`
- Create: `edge-api/test/fixtures/aw-finance-scenarios.json`
- Create: `edge-api/test/awMoney.test.js`, `edge-api/test/awFinanceScenarios.test.js`

**Interfaces:**
- Produces (`awMoney.js`):
  - `MONEY_PATTERN = /^(0|[1-9]\d{0,9})\.\d{2}$/`, `QUANTITY_PATTERN = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/`
  - `parseMoney(text: string): bigint` (halalas; throws `AW_MONEY_FORMAT_INVALID`)
  - `formatMoney(halalas: bigint): string` (`"103.50"`, negative with leading `-`)
  - `parseQuantity(text: string): bigint` (hundredths; throws `AW_QUANTITY_INVALID`)
  - `parseRate(text: string): bigint` (ten-thousandths, `"0.15"`/`"0.1500"` → `1500n`)
  - `roundDiv(numerator: bigint, denominator: bigint): bigint` (half away from zero, as Postgres `round`)
  - `lineAmounts({ quantity, unitPrice, discount, vatRate }: strings) → { net, vat, gross }` (bigint halalas)
  - `share(total: bigint, part: bigint, whole: bigint): bigint` (part/whole in the same unit)
  - `payableNetOfVatV1({ retainedNet }: { retainedNet: bigint }): bigint`
  - `sumMoney(texts: string[]): string`
- Produces (fixture JSON): `{ "version": 1, "scenarios": [{ "id", "table", "title", "input", "expected" }] }` with ids `R1-1`, `R1-2`, `R1-6`, `R2-2`, `R2-5`, `R2-6`, `R2-7`, `R3-1`, `R3-2`, `R3-4`, `R3-5`, `R3-6`, `R3-7`, `C-1` (collection 115.00 / 100.00 / 115.01), `C-2` (discount 103.50), `C-3` (aggregated remittance). R1-3, R1-4, R1-5, R2-3, R2-4, R2-8 and R3-3 are tax-document scenarios deferred by decision 15 and are listed with `"deferred": "decision 15"` so the deferral is explicit.

- [ ] **Step 1: Write the failing unit test**

```js
// edge-api/test/awMoney.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { formatMoney, lineAmounts, parseMoney, parseQuantity, parseRate, payableNetOfVatV1, roundDiv, share, sumMoney } from "../src/services/awMoney.js";

test("money strings parse to exact halalas and refuse anything else", () => {
  assert.equal(parseMoney("115.00"), 11500n);
  assert.equal(parseMoney("0.01"), 1n);
  for (const bad of ["115", "115.0", "115.001", "-1.00", "01.00", " 1.00", "1e2", 115, null, "١١٥.٠٠"]) {
    assert.throws(() => parseMoney(bad), /AW_MONEY_FORMAT_INVALID/, String(bad));
  }
  assert.equal(formatMoney(10350n), "103.50");
  assert.equal(formatMoney(-3105n), "-31.05");
  assert.equal(sumMoney(["115.00", "230.00"]), "345.00");
});

test("rounding mirrors Postgres round(): half away from zero", () => {
  assert.equal(roundDiv(15525n, 100n), 155n);   // 155.25 -> 155
  assert.equal(roundDiv(15550n, 100n), 156n);   // 155.50 -> 156
  assert.equal(roundDiv(1n, 2n), 1n);
  assert.equal(parseQuantity("7"), 700n);
  assert.equal(parseQuantity("2.5"), 250n);
  assert.equal(parseRate("0.15"), 1500n);
  assert.equal(parseRate("0.1500"), 1500n);
});

test("line amounts and shares match the spec examples", () => {
  assert.deepEqual(lineAmounts({ quantity: "1", unitPrice: "100.00", discount: "0.00", vatRate: "0.15" }), { net: 10000n, vat: 1500n, gross: 11500n });
  assert.deepEqual(lineAmounts({ quantity: "1", unitPrice: "100.00", discount: "10.00", vatRate: "0.15" }), { net: 9000n, vat: 1350n, gross: 10350n });
  assert.deepEqual(lineAmounts({ quantity: "10", unitPrice: "10.35", discount: "0.00", vatRate: "0.15" }), { net: 10350n, vat: 1553n, gross: 11903n });
  const refund = share(10350n, 300n, 1000n);
  assert.equal(formatMoney(refund), "31.05");
  assert.equal(formatMoney(10350n - refund), "72.45");
  assert.equal(formatMoney(share(9000n, 300n, 1000n)), "27.00");
  assert.equal(payableNetOfVatV1({ retainedNet: 9000n - 2700n }), 6300n);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd edge-api && node --test test/awMoney.test.js`
Expected: FAIL with `Cannot find module '../src/services/awMoney.js'`.

- [ ] **Step 3: Implement `awMoney.js`**

```js
// edge-api/src/services/awMoney.js
// Exact money for additional works accounting (phase 1). Amounts travel as strings with exactly two
// decimals and are held as BigInt halalas. Postgres is the source of truth for every stored amount;
// these helpers validate input, format output, and mirror the SQL rounding for acceptance fixtures.

export const MONEY_PATTERN = /^(0|[1-9]\d{0,9})\.\d{2}$/;
export const QUANTITY_PATTERN = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;
const RATE_PATTERN = /^0\.\d{1,4}$/;

const fail = (code) => { throw Object.assign(new Error(code), { code }); };

export function parseMoney(text) {
  if (typeof text !== "string" || !MONEY_PATTERN.test(text)) fail("AW_MONEY_FORMAT_INVALID");
  const [whole, fraction] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction);
}

export function formatMoney(halalas) {
  if (typeof halalas !== "bigint") fail("AW_MONEY_FORMAT_INVALID");
  const negative = halalas < 0n;
  const absolute = negative ? -halalas : halalas;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function parseQuantity(text) {
  if (typeof text !== "string" || !QUANTITY_PATTERN.test(text)) fail("AW_QUANTITY_INVALID");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function parseRate(text) {
  if (typeof text !== "string" || !RATE_PATTERN.test(text)) fail("AW_RATE_INVALID");
  return BigInt(text.split(".")[1].padEnd(4, "0"));
}

// round(numerator / denominator) half away from zero, like Postgres numeric round().
export function roundDiv(numerator, denominator) {
  if (denominator <= 0n) fail("AW_ROUNDING_INVALID");
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = (2n * n + denominator) / (2n * denominator);
  return negative ? -q : q;
}

// line_net = round(q * p, 2) - discount; line_vat = round(line_net * rate, 2); gross = net + vat.
export function lineAmounts({ quantity, unitPrice, discount = "0.00", vatRate }) {
  const net = roundDiv(parseQuantity(quantity) * parseMoney(unitPrice), 100n) - parseMoney(discount);
  if (net < 0n) fail("AW_DISCOUNT_EXCEEDS_LINE");
  const vat = roundDiv(net * parseRate(vatRate), 10000n);
  return { net, vat, gross: net + vat };
}

// share = round(total * part / whole, 2); the remainder is total - share, so both add up exactly.
export function share(total, part, whole) {
  if (whole <= 0n) return 0n;
  return roundDiv(total * part, whole);
}

// Contractor payable rule net_of_vat_v1 (owner decision 8): the retained amount excluding VAT.
export function payableNetOfVatV1({ retainedNet }) {
  if (typeof retainedNet !== "bigint" || retainedNet < 0n) fail("AW_MONEY_FORMAT_INVALID");
  return retainedNet;
}

export function sumMoney(texts) {
  return formatMoney(texts.reduce((sum, text) => sum + parseMoney(text), 0n));
}
```

- [ ] **Step 4: Run the unit test to verify it passes**

Run: `cd edge-api && node --test test/awMoney.test.js` — Expected: PASS (3 tests).

- [ ] **Step 5: Write the acceptance fixture file**

```json
{
  "version": 1,
  "source": "docs/superpowers/plans/2026-12-03-additional-works-pricing.md and technical plan section 9",
  "scenarios": [
    { "id": "R1-1", "table": 1, "title": "List item 100.00 at 15%, no discount",
      "input": { "lines": [{ "quantity": "1", "unitPrice": "100.00", "discount": "0.00" }], "vatRate": "0.15" },
      "expected": { "due": "115.00", "nextAction": "collect_full" } },
    { "id": "R1-2", "table": 1, "title": "Contractor receives at 23:50 Riyadh, remits next morning",
      "input": { "receivedAtRiyadh": "23:50", "remittedNextDay": true },
      "expected": { "receipts": 1, "receivedAtKept": true, "remittanceCreatesReceipt": false } },
    { "id": "R1-3", "table": 1, "deferred": "decision 15" },
    { "id": "R1-4", "table": 1, "deferred": "decision 15" },
    { "id": "R1-5", "table": 1, "deferred": "decision 15" },
    { "id": "R1-6", "table": 1, "title": "Collection recorded later than received_at",
      "input": { "minutesLate": 120, "lateCollectionMinutes": 30 }, "expected": { "lateRecording": true } },
    { "id": "R2-2", "table": 2, "title": "Company approved 10 m, executed 7, 3 canceled before invoicing",
      "input": { "lines": [{ "quantity": "10", "unitPrice": "100.00", "discount": "100.00" }], "vatRate": "0.15", "canceled": "3" },
      "expected": { "approvedGross": "1035.00", "finalGross": "724.50", "finalNet": "630.00", "payable": "630.00" } },
    { "id": "R2-3", "table": 2, "deferred": "decision 15" },
    { "id": "R2-4", "table": 2, "deferred": "decision 15" },
    { "id": "R2-5", "table": 2, "title": "One transfer 345.00 for invoices 115.00 and 230.00",
      "input": { "transfer": "345.00", "invoices": ["115.00", "230.00"] }, "expected": { "bankLines": 1, "allocations": 2, "unallocated": "0.00" } },
    { "id": "R2-6", "table": 2, "title": "Invoice 500.00 settled by prior credit 200.00 and new transfer 300.00",
      "input": { "invoice": "500.00", "credit": "200.00", "transfer": "300.00" }, "expected": { "due": "0.00", "payable": "ready" } },
    { "id": "R2-7", "table": 2, "title": "Transfer 315.00 covers one of three invoices",
      "input": { "transfer": "315.00", "invoices": ["115.00", "230.00", "500.00"] }, "expected": { "paid": ["115.00"], "credit": "200.00" } },
    { "id": "R2-8", "table": 2, "deferred": "decision 15" },
    { "id": "R3-1", "table": 3, "title": "Refund 3 of 10 metres paid 103.50",
      "input": { "lines": [{ "quantity": "10", "unitPrice": "10.00", "discount": "10.00" }], "vatRate": "0.15", "canceled": "3" },
      "expected": { "paid": "103.50", "refund": "31.05", "refundNet": "27.00", "refundVat": "4.05", "retained": "72.45", "payable": "63.00" } },
    { "id": "R3-2", "table": 3, "title": "Two corrections of the same quantity", "expected": { "secondCode": "AW_QUANTITY_ALREADY_CORRECTED" } },
    { "id": "R3-3", "table": 3, "deferred": "decision 15" },
    { "id": "R3-4", "table": 3, "title": "Credit allocated to a later invoice cannot be refunded", "expected": { "code": "FIN_REFUND_EXCEEDS_AVAILABLE" } },
    { "id": "R3-5", "table": 3, "title": "Individual refund pending until proof", "expected": { "status": "cancellation_pending_refund" } },
    { "id": "R3-6", "table": 3, "title": "Combined payout then one line canceled",
      "input": { "lines": [{ "quantity": "2", "unitPrice": "100.00", "discount": "0.00" }], "vatRate": "0.15", "canceled": "1" },
      "expected": { "receivable": "100.00", "otherRequestsPaid": true } },
    { "id": "R3-7", "table": 3, "title": "Full cancel after payout",
      "input": { "lines": [{ "quantity": "1", "unitPrice": "100.00", "discount": "0.00" }], "vatRate": "0.15" },
      "expected": { "refund": "115.00", "receivable": "100.00" } },
    { "id": "C-1", "table": "collection", "title": "Exact collection to the halala",
      "input": { "due": "115.00", "attempts": ["100.00", "115.01", "115.00", "115.00"] },
      "expected": { "results": ["AW_AMOUNT_MISMATCH", "AW_AMOUNT_MISMATCH", "accepted", "replayed"] } },
    { "id": "C-2", "table": "collection", "title": "Discount approved then collect",
      "input": { "lines": [{ "quantity": "1", "unitPrice": "100.00", "discount": "10.00" }], "vatRate": "0.15" }, "expected": { "due": "103.50" } },
    { "id": "C-3", "table": "collection", "title": "Aggregated contractor remittance",
      "input": { "transfer": "230.00", "requests": ["115.00", "115.00"] }, "expected": { "code": "FIN_REMITTANCE_AMOUNT_MISMATCH", "marked": 0 } }
  ]
}
```

- [ ] **Step 6: Write the fixture test (computes with `awMoney` and cross-checks the SQL checks name every scenario)**

```js
// edge-api/test/awFinanceScenarios.test.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { formatMoney, lineAmounts, parseMoney, parseQuantity, share, sumMoney } from "../src/services/awMoney.js";

const fixtures = JSON.parse(await readFile(new URL("./fixtures/aw-finance-scenarios.json", import.meta.url), "utf8"));
const byId = Object.fromEntries(fixtures.scenarios.map((s) => [s.id, s]));
const totals = ({ lines, vatRate }) => lines.map((line) => lineAmounts({ ...line, vatRate }))
  .reduce((a, b) => ({ net: a.net + b.net, vat: a.vat + b.vat, gross: a.gross + b.gross }), { net: 0n, vat: 0n, gross: 0n });

test("R1-1 and C-2: due amounts", () => {
  assert.equal(formatMoney(totals(byId["R1-1"].input).gross), byId["R1-1"].expected.due);
  assert.equal(formatMoney(totals(byId["C-2"].input).gross), byId["C-2"].expected.due);
});

test("R3-1: partial refund, VAT split, retained, payable net of VAT", () => {
  const s = byId["R3-1"]; const t = totals(s.input); const line = s.input.lines[0];
  const g = share(t.gross, parseQuantity(s.input.canceled), parseQuantity(line.quantity));
  const n = share(t.net, parseQuantity(s.input.canceled), parseQuantity(line.quantity));
  assert.equal(formatMoney(t.gross), s.expected.paid);
  assert.equal(formatMoney(g), s.expected.refund);
  assert.equal(formatMoney(n), s.expected.refundNet);
  assert.equal(formatMoney(g - n), s.expected.refundVat);
  assert.equal(formatMoney(t.gross - g), s.expected.retained);
  assert.equal(formatMoney(t.net - n), s.expected.payable);
});

test("R2-2: company invoice basis after canceled quantity", () => {
  const s = byId["R2-2"]; const t = totals(s.input); const q = parseQuantity(s.input.lines[0].quantity); const c = parseQuantity(s.input.canceled);
  assert.equal(formatMoney(t.gross), s.expected.approvedGross);
  assert.equal(formatMoney(t.gross - share(t.gross, c, q)), s.expected.finalGross);
  assert.equal(formatMoney(t.net - share(t.net, c, q)), s.expected.finalNet);
});

test("R2-5, R2-6, R2-7: allocation arithmetic is exact", () => {
  assert.equal(sumMoney(byId["R2-5"].input.invoices), byId["R2-5"].input.transfer);
  const r26 = byId["R2-6"].input;
  assert.equal(parseMoney(r26.credit) + parseMoney(r26.transfer), parseMoney(r26.invoice));
  const r27 = byId["R2-7"].input;
  assert.equal(formatMoney(parseMoney(r27.transfer) - parseMoney(r27.invoices[0])), byId["R2-7"].expected.credit);
});

test("R3-6 and R3-7: receivable equals the net share already paid", () => {
  const r36 = byId["R3-6"]; const t36 = totals(r36.input);
  assert.equal(formatMoney(share(t36.net, parseQuantity(r36.input.canceled), parseQuantity(r36.input.lines[0].quantity))), r36.expected.receivable);
  const t37 = totals(byId["R3-7"].input);
  assert.equal(formatMoney(t37.gross), byId["R3-7"].expected.refund);
  assert.equal(formatMoney(t37.net), byId["R3-7"].expected.receivable);
});

test("every non-deferred scenario is exercised by the SQL checks", async () => {
  const sql = await readFile(new URL("../../supabase/tests/aw_finance_commands.sql", import.meta.url), "utf8");
  for (const s of fixtures.scenarios) {
    if (s.deferred) { assert.equal(s.deferred, "decision 15"); continue; }
    if (s.id.startsWith("C-")) continue;
    assert.match(sql, new RegExp(s.id.replace("-", "\\-")), `${s.id} missing from supabase/tests/aw_finance_commands.sql`);
  }
});
```

Run: `cd edge-api && node --test test/awMoney.test.js test/awFinanceScenarios.test.js` — Expected: PASS (every scenario id appears in a comment or message of `supabase/tests/aw_finance_commands.sql`).

- [ ] **Step 7: Commit**

```bash
git add edge-api/src/services/awMoney.js edge-api/test/fixtures/aw-finance-scenarios.json edge-api/test/awMoney.test.js edge-api/test/awFinanceScenarios.test.js
git commit -m "feat(aw-finance): BigInt halala money module and spec acceptance fixtures

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 17: Flags, Staging gate, shared access layer and `/api/aw/status`

**Files:**
- Modify: `edge-api/wrangler.toml:75-76` (after line 76, Production `[vars]`) and `:215-216` (after line 216, `[env.staging.vars]`)
- Modify: `edge-api/scripts/validate-staging-config.mjs:209-220` (add checks after the `auth_account_lifecycle_enabled` check)
- Create: `edge-api/src/services/awV2Common.js`
- Create: `edge-api/test/awV2Flags.test.js`, `edge-api/test/awV2Common.test.js`

**Interfaces:**
- Consumes: `awMoney.js`; `requireRoles` (`edge-api/src/middleware/authRequest.js:133-146`); `systemAuthority.isSystemOwner(env, userId)` (`edge-api/src/services/systemAuthorityService.js:12-21`).
- Produces (`awV2Common.js`):
  - `class AwV2Error extends Error { code; status }`
  - `AW_V2_ROLES = { technician: ["technician"], accountant: ["accountant"], accountingRead: ["accountant", "admin"], fullCancel: ["accountant", "admin"], payoutConfirm: ["accountant", "admin"], summary: ["operations_manager", "admin", "accountant"], status: ["technician", "accountant", "admin", "operations_manager"] }`
  - `STATUS_BY_CODE` (frozen map), `databaseErrorCode(error): string`
  - validators `onlyKeys(body, allowed)`, `positiveId(value, code?)`, `expectedVersion(value)`, `moneyText(value)`, `quantityText(value)`, `text(value, max, {required})`, `isoDate(value)`, `isoInstant(value)`
  - `readBoundedJson(request)`, `idempotencyKey(request)`, `workerRequestId(request)`, `canonicalJson(value)`, `commandFingerprint(command, params): Promise<string>`
  - `flagState(env) → { awHttp, awWrites, financeHttp, financeWrites }`
  - `createAwRuntime({ getDatabase, requireRoles, json, systemAuthority }) → { access, handle, command, read, failure, json }` where
    - `access(request, env, { area: "aw"|"finance", roles: string[], write?: boolean, ownerOnly?: boolean, adminMustBeOwner?: boolean }) → { actor, userId, role, isOwner, awV2, finance }`
    - `handle(fn)` → `(request, params, env) => Response` with error mapping
    - `command({ area, roles, store: "awV2"|"finance", method, command, normalize, creates?, ownerOnly?, adminMustBeOwner? })` → handler (Idempotency-Key, bounded JSON, fingerprint); `normalize(body, params, access)` returns the RPC arguments without actor/idempotency fields
    - `read({ area, roles, call })` → handler, `call(stores, access, params, url)`

- [ ] **Step 1: Write the failing flag test**

```js
// edge-api/test/awV2Flags.test.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const FLAGS = ["AW_V2_HTTP_ENABLED", "AW_V2_WRITES_ENABLED", "FINANCE_HTTP_ENABLED", "FINANCE_WRITES_ENABLED"];
const toml = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
const section = (name) => {
  const lines = toml.split(/\r?\n/); const start = lines.findIndex((l) => l.trim() === `[${name}]`); const body = [];
  for (let i = start + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i += 1) body.push(lines[i]);
  return body.join("\n");
};

test("accounting phase-1 flags are declared and off in Production", () => {
  const production = section("vars");
  for (const flag of FLAGS) assert.match(production, new RegExp(`^${flag} = "false"$`, "m"), flag);
});

test("accounting phase-1 flags are declared in Staging", () => {
  const staging = section("env.staging.vars");
  for (const flag of FLAGS) assert.match(staging, new RegExp(`^${flag} = "(false|true)"$`, "m"), flag);
});

test("no tax-document flags exist in phase 1", () => {
  assert.doesNotMatch(toml, /TAX_DOCUMENTS_|EINVOICE_|ZATCA_/);
});

test("the Staging gate refuses accounting flags on in Production", async () => {
  const gate = await readFile(new URL("../scripts/validate-staging-config.mjs", import.meta.url), "utf8");
  assert.match(gate, /aw_finance_flags_off_in_production/);
  for (const flag of FLAGS) assert.ok(gate.includes(flag), flag);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd edge-api && node --test test/awV2Flags.test.js`
Expected: FAIL on `AW_V2_HTTP_ENABLED`.

- [ ] **Step 3: Add the flags and the gate check**

In `edge-api/wrangler.toml`, after line 76 (`ADDITIONAL_WORKS_WRITES_ENABLED = "true"` in `[vars]`):

```toml
# Additional works accounting phase 1 (docs/superpowers/plans/2026-12-09-accounting-phase1-implementation.md).
# Off in Production until a separate owner approval. Turning AW_V2_WRITES_ENABLED on makes the
# November additional-works writes read-only (catalog writes stay available).
AW_V2_HTTP_ENABLED = "false"
AW_V2_WRITES_ENABLED = "false"
FINANCE_HTTP_ENABLED = "false"
FINANCE_WRITES_ENABLED = "false"
```

After line 216 (`ADDITIONAL_WORKS_WRITES_ENABLED = "true"` in `[env.staging.vars]`) add the same four lines with the comment «Staging: enabled only by PR 7 with owner approval».

In `edge-api/scripts/validate-staging-config.mjs`, after the `auth_account_lifecycle_enabled` `addCheck(...)` block (line 220):

```js
  const awFinanceFlags = ["AW_V2_HTTP_ENABLED", "AW_V2_WRITES_ENABLED", "FINANCE_HTTP_ENABLED", "FINANCE_WRITES_ENABLED"];
  addCheck(
    "aw_finance_flags_off_in_production",
    awFinanceFlags.every((flag) => readString(productionVars, flag) === "false"),
    { value: awFinanceFlags.map((flag) => `${flag}=${readString(productionVars, flag) || "missing"}`).join(",") },
  );
  addCheck(
    "aw_finance_flags_declared_in_staging",
    awFinanceFlags.every((flag) => ["true", "false"].includes(readString(stagingVars, flag))),
    { value: awFinanceFlags.map((flag) => `${flag}=${readString(stagingVars, flag) || "missing"}`).join(",") },
  );
```

Run: `cd edge-api && node --test test/awV2Flags.test.js && node ./scripts/validate-staging-config.mjs` — Expected: PASS; the gate prints both new checks as ok.

- [ ] **Step 4: Write the failing access-layer test**

```js
// edge-api/test/awV2Common.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { AwV2Error, STATUS_BY_CODE, canonicalJson, commandFingerprint, createAwRuntime, databaseErrorCode, moneyText, quantityText } from "../src/services/awV2Common.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const requireRolesFor = (actor) => async (_r, _e, roles) => (roles.includes(actor.role)
  || (actor.role === "admin" && roles.some((r) => ["admin", "operations_manager"].includes(r))) ? actor : null);
const runtime = (actor, stores = {}) => createAwRuntime({
  getDatabase: () => ({ awV2: stores.awV2 || {}, finance: stores.finance || {} }), requireRoles: requireRolesFor(actor), json,
  systemAuthority: { isSystemOwner: async (_env, id) => String(id) === "99" },
});
const post = (body, headers = {}) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab", ...headers } });

test("money must be a two-decimal string; JSON numbers are refused", () => {
  assert.equal(moneyText("115.00"), "115.00");
  for (const bad of [115, "115", "115.0", "-1.00"]) assert.throws(() => moneyText(bad), (e) => e.code === "AW_MONEY_FORMAT_INVALID" && e.status === 400);
  assert.equal(quantityText("7"), "7");
  assert.throws(() => quantityText(7), (e) => e.code === "AW_QUANTITY_INVALID");
});

test("flags gate every area and writes", async () => {
  const rt = runtime({ sub: "22", role: "accountant" });
  const handler = rt.read({ area: "finance", roles: ["accountant"], call: async () => ({ ok: true }) });
  assert.equal((await handler(new Request("https://api.test/x"), {}, {})).status, 503);
  const body = await (await handler(new Request("https://api.test/x"), {}, {})).json();
  assert.equal(body.code, "FINANCE_DISABLED");
  const write = rt.command({ area: "aw", roles: ["accountant"], store: "awV2", method: "x", command: "aw_x", normalize: () => ({}) });
  const res = await write(post({}), {}, { ...ON, AW_V2_WRITES_ENABLED: "false" });
  assert.equal((await res.json()).code, "AW_V2_WRITES_DISABLED");
});

test("admin is refused on accountant-only commands even though requireRoles lets admin through operations routes", async () => {
  const rt = runtime({ sub: "33", role: "admin" });
  const write = rt.command({ area: "aw", roles: ["accountant"], store: "awV2", method: "x", command: "aw_x", normalize: () => ({}) });
  assert.equal((await write(post({}), {}, ON)).status, 403);
});

test("commands send idempotency key, fingerprint and actor; replays return 200 and creates return 201", async () => {
  const calls = [];
  const rt = runtime({ sub: "11", role: "technician" }, { awV2: { submit: async (args) => (calls.push(args), { id: 1, replayed: false }) } });
  const handler = rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_submit_request",
    creates: true, normalize: (body) => ({ buyerKind: body.buyerKind }) });
  const res = await handler(post({ buyerKind: "individual" }), {}, ON);
  assert.equal(res.status, 201);
  assert.equal(calls[0].idempotencyKey, "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab");
  assert.match(calls[0].fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(calls[0].fingerprint, await commandFingerprint("aw_submit_request", { buyerKind: "individual" }));
  assert.equal(calls[0].actorUserId, 11);
  const missingKey = await handler(new Request("https://api.test/x", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), {}, ON);
  assert.equal((await missingKey.json()).code, "AW_IDEMPOTENCY_INVALID");
});

test("bodies over 16 KiB are refused with 413", async () => {
  const rt = runtime({ sub: "11", role: "technician" });
  const handler = rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_submit_request", normalize: (b) => b });
  const res = await handler(post({ pad: "x".repeat(17 * 1024) }), {}, ON);
  assert.equal(res.status, 413);
});

test("database codes map to HTTP; unknown failures are 503 for a safe retry", async () => {
  assert.equal(databaseErrorCode(new Error('{"message":"AW_AMOUNT_MISMATCH"}')), "AW_AMOUNT_MISMATCH");
  assert.equal(STATUS_BY_CODE.AW_AMOUNT_MISMATCH, 422);
  assert.equal(STATUS_BY_CODE.AW_COLLECTION_BLOCKED_PENDING_DECISION, 409);
  assert.equal(STATUS_BY_CODE.AW_QUANTITY_ALREADY_CORRECTED, 409);
  const rt = runtime({ sub: "11", role: "technician" }, { awV2: { submit: async () => { throw new Error("socket hang up"); } } });
  const handler = rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_submit_request", normalize: () => ({}) });
  const res = await handler(post({}), {}, ON);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "AW_V2_UNAVAILABLE");
  assert.ok(new AwV2Error("X", 400) instanceof Error);
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
});
```

Run: `cd edge-api && node --test test/awV2Common.test.js` — Expected: FAIL (`Cannot find module`).

- [ ] **Step 5: Implement `awV2Common.js`**

```js
// edge-api/src/services/awV2Common.js
// Shared Worker layer for additional works accounting phase 1. The Worker checks flags, the exact
// workspace role, body size and shape, then forwards to service-role RPCs that re-check everything
// in one transaction. Money and quantities are strings; amounts are never computed here.
import { MONEY_PATTERN, QUANTITY_PATTERN } from "./awMoney.js";

export const MAX_JSON_BYTES = 16 * 1024;
export const MAX_PROOF_BYTES = 10 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const AW_V2_ROLES = Object.freeze({
  technician: Object.freeze(["technician"]),
  accountant: Object.freeze(["accountant"]),
  accountingRead: Object.freeze(["accountant", "admin"]),
  fullCancel: Object.freeze(["accountant", "admin"]),
  payoutConfirm: Object.freeze(["accountant", "admin"]),
  summary: Object.freeze(["operations_manager", "admin", "accountant"]),
  status: Object.freeze(["technician", "accountant", "admin", "operations_manager"]),
});

const codes = (status, list) => list.map((code) => [code, status]);
export const STATUS_BY_CODE = Object.freeze(Object.fromEntries([
  ...codes(403, ["AW_ACTOR_INVALID", "AW_SELF_DECISION_FORBIDDEN", "FIN_OWNER_REQUIRED"]),
  ...codes(404, ["AW_REQUEST_NOT_FOUND", "AW_ORDER_NOT_FOUND", "FIN_ACCOUNT_NOT_FOUND", "FIN_BRANCH_NOT_FOUND", "FIN_REFUND_NOT_FOUND",
    "FIN_BATCH_NOT_FOUND", "FIN_RECEIVABLE_NOT_FOUND", "FIN_INVOICE_NOT_FOUND", "FIN_FILE_NOT_FOUND"]),
  ...codes(409, ["AW_VERSION_CONFLICT", "AW_INVALID_STATE", "AW_IDEMPOTENCY_KEY_REUSED", "AW_OPEN_REQUEST_EXISTS", "AW_ORDER_NOT_ELIGIBLE",
    "AW_PARENT_NOT_PAID", "AW_PRICE_LOCKED", "AW_COLLECTION_BLOCKED_PENDING_DECISION", "AW_ALREADY_PAID", "AW_BUYER_REQUIRED",
    "AW_EXECUTED_CANNOT_CANCEL", "AW_CANCELLATION_REQUESTED", "AW_QUANTITY_ALREADY_CORRECTED", "AW_EXTERNAL_INVOICE_EXISTS",
    "AW_EXTERNAL_NUMBER_EXISTS", "AW_EXTERNAL_INVOICE_REQUIRED", "AW_EXTERNAL_INVOICE_TOTAL_MISMATCH", "AW_RECEIPT_NOT_VERIFIED",
    "AW_REFUND_PENDING", "AW_INVOICE_UNPAID", "FIN_ACCOUNT_DUPLICATE", "FIN_ACCOUNT_NEEDS_REVIEW", "FIN_BRANCH_DUPLICATE", "FIN_FILE_EXISTS",
    "FIN_BANK_TRANSACTION_EXISTS", "FIN_SOURCE_ALREADY_USED", "FIN_REMITTANCE_AMOUNT_MISMATCH", "FIN_REMITTANCE_CONTRACTOR_MISMATCH",
    "FIN_REFUND_PENDING", "FIN_REFUND_EXCEEDS_PAID", "FIN_REFUND_EXCEEDS_AVAILABLE", "FIN_PAYABLE_IN_DRAFT_BATCH", "FIN_CUSTODY_NEGATIVE",
    "FIN_ACCOUNT_MISMATCH", "FIN_SOURCE_ACCOUNT_REQUIRED", "FIN_ALLOCATION_EXCEEDS_SOURCE", "FIN_ALLOCATION_EXCEEDS_DUE",
    "FIN_CONTRACTOR_MISMATCH", "FIN_PAYABLE_NOT_READY", "FIN_OFFSET_EXCEEDS_RECEIVABLE", "FIN_SECOND_CONFIRMATION_REQUIRED",
    "FIN_OWNER_CONFIRMATION_REQUIRED", "ADDITIONAL_WORKS_LEGACY_READ_ONLY"]),
  ...codes(413, ["AW_PAYLOAD_TOO_LARGE", "FIN_FILE_TOO_LARGE"]),
  ...codes(415, ["AW_CONTENT_TYPE_REQUIRED", "FIN_MULTIPART_REQUIRED"]),
  ...codes(422, ["AW_AMOUNT_MISMATCH", "AW_DISCOUNT_EXCEEDS_LINE", "AW_APPROVAL_BELOW_DUE", "AW_SHORTFALL_REASON_REQUIRED",
    "AW_DECISION_INCOMPLETE", "AW_DUE_DATE_REQUIRED", "AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH", "AW_RECEIVED_AT_INVALID",
    "AW_SUPPLY_DATE_INVALID", "AW_ISSUE_DATE_INVALID", "FIN_AMOUNT_MISMATCH", "FIN_ALLOCATION_UNBALANCED", "FIN_ALLOCATION_PARTIAL_INVOICE",
    "FIN_BATCH_TOTAL_MISMATCH", "FIN_BATCH_TOTAL_INVALID", "FIN_VALUE_DATE_INVALID"]),
  ...codes(503, ["AW_V2_DISABLED", "AW_V2_WRITES_DISABLED", "FINANCE_DISABLED", "FINANCE_WRITES_DISABLED", "AW_V2_UNAVAILABLE"]),
]));

export class AwV2Error extends Error {
  constructor(code, status = STATUS_BY_CODE[code] || 400) { super(code); this.code = code; this.status = status; }
}
export const invalid = (code = "AW_PAYLOAD_INVALID") => { throw new AwV2Error(code, STATUS_BY_CODE[code] || 400); };
export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const databaseErrorCode = (error) => String(error?.message || "").match(/\b(?:AW|FIN)_[A-Z0-9_]+\b/)?.[0] || "";

export function onlyKeys(body, allowed, code = "AW_PAYLOAD_INVALID") {
  if (!isObject(body) || Object.keys(body).some((key) => !allowed.includes(key))) invalid(code);
  return body;
}
export function positiveId(value, code = "AW_PAYLOAD_INVALID") {
  const parsed = typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed <= 0) invalid(code);
  return parsed;
}
export function optionalId(value, code) { return value === undefined || value === null ? null : positiveId(value, code); }
export function expectedVersion(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) invalid("AW_PAYLOAD_INVALID");
  return value;
}
export function moneyText(value) {
  if (typeof value !== "string" || !MONEY_PATTERN.test(value)) invalid("AW_MONEY_FORMAT_INVALID");
  return value;
}
export function quantityText(value) {
  if (typeof value !== "string" || !QUANTITY_PATTERN.test(value)) invalid("AW_QUANTITY_INVALID");
  return value;
}
export function text(value, maximum, { required = false } = {}) {
  if (value === undefined || value === null) { if (required) invalid(); return ""; }
  if (typeof value !== "string") invalid();
  const trimmed = value.trim();
  if (trimmed.length > maximum || (required && !trimmed)) invalid();
  return trimmed;
}
export function isoDate(value, { required = true } = {}) {
  if (!required && (value === undefined || value === null)) return null;
  if (typeof value !== "string" || !DATE_PATTERN.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))) invalid();
  return value;
}
export function isoInstant(value) {
  if (typeof value !== "string" || value.length > 40 || !Number.isFinite(Date.parse(value))) invalid("AW_RECEIVED_AT_INVALID");
  return new Date(value).toISOString();
}

async function readBoundedBytes(request, maximum, code) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maximum) throw new AwV2Error(code, 413);
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximum) { await reader.cancel(); throw new AwV2Error(code, 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
export { readBoundedBytes };

export async function readBoundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) throw new AwV2Error("AW_CONTENT_TYPE_REQUIRED", 415);
  const bytes = await readBoundedBytes(request, MAX_JSON_BYTES, "AW_PAYLOAD_TOO_LARGE");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return invalid(); }
}
export function idempotencyKey(request) {
  const key = String(request.headers.get("idempotency-key") || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(key)) invalid("AW_IDEMPOTENCY_INVALID");
  return key;
}
export const workerRequestId = (request) => String(request.headers.get("x-request-id") || "").slice(0, 200);

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
export async function commandFingerprint(command, params) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson({ command, params })));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const AREAS = Object.freeze({
  aw: { http: "AW_V2_HTTP_ENABLED", writes: "AW_V2_WRITES_ENABLED", off: "AW_V2_DISABLED", writesOff: "AW_V2_WRITES_DISABLED" },
  finance: { http: "FINANCE_HTTP_ENABLED", writes: "FINANCE_WRITES_ENABLED", off: "FINANCE_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
});
export const flagState = (env = {}) => ({
  awHttp: env.AW_V2_HTTP_ENABLED === "true", awWrites: env.AW_V2_WRITES_ENABLED === "true",
  financeHttp: env.FINANCE_HTTP_ENABLED === "true", financeWrites: env.FINANCE_WRITES_ENABLED === "true",
});

export function createAwRuntime({ getDatabase, requireRoles, json, systemAuthority }) {
  async function access(request, env, { area, roles, write = false, ownerOnly = false, adminMustBeOwner = false }) {
    const flags = AREAS[area];
    if (env?.[flags.http] !== "true") throw new AwV2Error(flags.off, 503);
    if (write && env?.[flags.writes] !== "true") throw new AwV2Error(flags.writesOff, 503);
    const actor = await requireRoles(request, env, roles);
    if (!actor || !roles.includes(actor.role)) throw new AwV2Error("AW_ACTOR_INVALID", 403);
    const userId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new AwV2Error("AW_ACTOR_INVALID", 403);
    const isOwner = actor.role === "admin" && Boolean(await systemAuthority?.isSystemOwner(env, userId));
    if ((ownerOnly || (adminMustBeOwner && actor.role === "admin")) && !isOwner) throw new AwV2Error("FIN_OWNER_REQUIRED", 403);
    const db = getDatabase(env);
    if (!db?.awV2 || !db?.finance) throw new AwV2Error("AW_V2_UNAVAILABLE", 503);
    return { actor, userId, role: actor.role, isOwner, awV2: db.awV2, finance: db.finance };
  }
  function failure(error, request, env) {
    if (error instanceof AwV2Error) return json({ code: error.code, message: error.code }, error.status, request, env);
    const code = databaseErrorCode(error);
    if (code) return json({ code, message: code }, STATUS_BY_CODE[code] || 400, request, env);
    console.error("AW v2 request failed", { requestId: workerRequestId(request), error: String(error?.message || error).slice(0, 300) });
    return json({ code: "AW_V2_UNAVAILABLE", message: "AW_V2_UNAVAILABLE" }, 503, request, env);
  }
  const handle = (fn) => async (request, params, env) => {
    try { return await fn(request, params || {}, env); } catch (error) { return failure(error, request, env); }
  };
  const command = ({ area, roles, store, method, command: name, normalize, creates = false, ownerOnly = false, adminMustBeOwner = false }) =>
    handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles, write: true, ownerOnly, adminMustBeOwner });
      const key = idempotencyKey(request);
      const input = await normalize(await readBoundedJson(request), params, a);
      const fingerprint = await commandFingerprint(name, input);
      const result = await a[store][method]({ ...input, idempotencyKey: key, fingerprint, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
      return json(result, creates && result?.replayed === false ? 201 : 200, request, env);
    });
  const read = ({ area, roles, call }) => handle(async (request, params, env) => {
    const a = await access(request, env, { area, roles });
    return json(await call(a, params, new URL(request.url)), 200, request, env);
  });
  return { access, handle, command, read, failure, json };
}
```

Run: `cd edge-api && node --test test/awV2Common.test.js test/awV2Flags.test.js` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add edge-api/wrangler.toml edge-api/scripts/validate-staging-config.mjs edge-api/src/services/awV2Common.js edge-api/test/awV2Flags.test.js edge-api/test/awV2Common.test.js
git commit -m "feat(aw-finance): accounting flags off, Staging gate checks and shared Worker access layer

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 18: Adapter boundaries `awV2` and `finance` with an RPC contract test

**Files:**
- Create: `edge-api/src/db/awFinanceRpc.js`
- Modify: `edge-api/src/db/supabaseAdapter.js` (import at the top with the other imports; insert the two groups after the `additionalWorks` group, i.e. after line 2571 and before `schoolOperations: {` at line 2572)
- Create: `edge-api/test/awFinanceAdapterContract.test.js`

**Interfaces:**
- Consumes: SQL function signatures from Tasks 5–14.
- Produces: `AW_V2_RPC`, `FINANCE_RPC` (method → `{ fn, params }`), `buildRpcBody(spec, args)`, and on `getDatabase(env)`: `awV2.<method>(args)` and `finance.<method>(args)` returning the RPC JSON body; `finance.getFile(id)` reads `finance_files` metadata (`id, purpose, object_key, content_type, file_name, uploaded_by_user_id`).
- Method names (used by every route module): `awV2`: `quoteContext, submit, confirmCustomerPrice, decidePricing, assignBuyer, recordCompanyApproval, requestCancellation, cancel, collect, verifyDirectTransfer, reportExecution, reviewExecution, recordExternalInvoice, recordQuantityCorrection, close, recordRefundProof, list, counts, get, orderSummary, contractorStatement`; `finance`: `saveSupplierProfile, readSupplierProfile, saveSettings, readSettings, saveCustomerAccount, saveCustomerBranch, listCustomerAccounts, customerStatement, openInvoices, attachFile, recordBankTransaction, listBankTransactions, remittanceCandidates, matchRemittance, allocate, listRefunds, verifyContractorRefund, executeCompanyRefund, approveCreditRefund, listPayables, listBatches, createBatch, confirmBatch, cancelBatch, listReceivables, recordInstallationOffset, reconciliation, invariants, getFile`.

- [ ] **Step 1: Write the failing contract test**

```js
// edge-api/test/awFinanceAdapterContract.test.js
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { AW_V2_RPC, FINANCE_RPC, buildRpcBody } from "../src/db/awFinanceRpc.js";

const dir = new URL("../../supabase/migrations/", import.meta.url);
const sql = (await Promise.all((await readdir(dir)).filter((n) => /^20261209\d{6}_(aw|fin)_/.test(n)).map((n) => readFile(new URL(n, dir), "utf8")))).join("\n");
const signature = (fn) => {
  const start = sql.indexOf(`create or replace function public.${fn}(`);
  assert.ok(start >= 0, `${fn} is not defined in the accounting migrations`);
  const open = sql.indexOf("(", start); let depth = 0; let end = open;
  for (; end < sql.length; end += 1) { if (sql[end] === "(") depth += 1; if (sql[end] === ")" && --depth === 0) break; }
  return [...sql.slice(open + 1, end).matchAll(/\b(p_[a-z0-9_]+)\b/g)].map((m) => m[1]).sort();
};

test("every adapter method maps exactly onto its RPC parameter names", () => {
  for (const [group, specs] of [["awV2", AW_V2_RPC], ["finance", FINANCE_RPC]]) {
    for (const [method, spec] of Object.entries(specs)) {
      const body = buildRpcBody(spec, Object.fromEntries(spec.params.map((name) => [name, 1])));
      assert.deepEqual(Object.keys(body).sort(), signature(spec.fn), `${group}.${method} -> ${spec.fn}`);
    }
  }
});

test("worker request id defaults to an empty string and unknown arguments are not forwarded", () => {
  const body = buildRpcBody(AW_V2_RPC.close, { requestId: 1, expectedVersion: 2, idempotencyKey: "k", fingerprint: "f", actorUserId: 3, extra: "x" });
  assert.equal(body.p_worker_request_id, "");
  assert.equal(body.p_extra, undefined);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd edge-api && node --test test/awFinanceAdapterContract.test.js`
Expected: FAIL with `Cannot find module '../src/db/awFinanceRpc.js'`.

- [ ] **Step 3: Implement the RPC table**

```js
// edge-api/src/db/awFinanceRpc.js
// Additional works accounting phase 1: adapter method -> service-role RPC and its named arguments.
// Argument names are camelCase here and p_snake_case in SQL; the contract test compares both.
const K = ["idempotencyKey", "fingerprint", "actorUserId", "workerRequestId"];
const spec = (fn, params) => Object.freeze({ fn, params: Object.freeze(params) });

export const AW_V2_RPC = Object.freeze({
  quoteContext: spec("aw_read_quote_context", ["serviceOrderId", "actorUserId"]),
  submit: spec("aw_submit_request", ["serviceOrderId", "buyerKind", "lines", "parentRequestId", ...K]),
  confirmCustomerPrice: spec("aw_confirm_customer_price", ["requestId", "expectedVersion", ...K]),
  decidePricing: spec("aw_decide_pricing", ["requestId", "expectedVersion", "lines", "note", ...K]),
  assignBuyer: spec("aw_assign_buyer", ["requestId", "expectedVersion", "customerAccountId", "branchId", ...K]),
  recordCompanyApproval: spec("aw_record_company_approval", ["requestId", "expectedVersion", "representativeName", "approvedGross", "reference", "evidenceFileId", ...K]),
  requestCancellation: spec("aw_request_cancellation", ["requestId", "expectedVersion", "reason", ...K]),
  cancel: spec("aw_cancel_request", ["requestId", "expectedVersion", "reason", ...K]),
  collect: spec("fin_record_contractor_collection", ["requestId", "expectedVersion", "amount", "receivedAt", ...K]),
  verifyDirectTransfer: spec("fin_verify_direct_transfer", ["requestId", "expectedVersion", "bankTransactionId", "receivedAt", ...K]),
  reportExecution: spec("aw_report_execution", ["requestId", "expectedVersion", "lines", ...K]),
  reviewExecution: spec("aw_review_execution", ["requestId", "expectedVersion", "action", "supplyDate", "invoiceDueDate", "note", ...K]),
  recordExternalInvoice: spec("aw_record_external_invoice", ["requestId", "kind", "number", "issueDate", "grossAmount", "originalInvoiceId", "refundId", "correctionId", "deliveredTo", ...K]),
  recordQuantityCorrection: spec("aw_record_quantity_correction", ["requestId", "expectedVersion", "lines", "reason", ...K]),
  close: spec("aw_close_request", ["requestId", "expectedVersion", ...K]),
  recordRefundProof: spec("fin_record_refund_proof", ["refundId", "expectedVersion", "proofFileId", ...K]),
  list: spec("aw_read_requests", ["actorUserId", "actorRole", "queue", "cursorId", "limit"]),
  counts: spec("aw_read_queue_counts", []),
  get: spec("aw_read_request", ["requestId", "actorUserId", "actorRole"]),
  orderSummary: spec("aw_read_order_summary", ["serviceOrderId"]),
  contractorStatement: spec("fin_read_contractor_statement", ["contractorTechnicianId", "actorUserId", "actorRole"]),
});

export const FINANCE_RPC = Object.freeze({
  saveSupplierProfile: spec("fin_save_supplier_profile", ["payload", ...K]),
  readSupplierProfile: spec("fin_read_supplier_profile", []),
  saveSettings: spec("fin_save_settings", ["expectedVersion", "payoutOwnerThreshold", "lateCollectionMinutes", ...K]),
  readSettings: spec("fin_read_settings", []),
  saveCustomerAccount: spec("fin_save_customer_account", ["accountId", "expectedVersion", "payload", ...K]),
  saveCustomerBranch: spec("fin_save_customer_branch", ["accountId", "branchId", "name", "address", "status", ...K]),
  listCustomerAccounts: spec("fin_read_customer_accounts", ["query", "cursorId", "limit"]),
  customerStatement: spec("fin_read_customer_statement", ["accountId", "branchId"]),
  openInvoices: spec("fin_read_open_invoices", ["accountId"]),
  attachFile: spec("fin_attach_file", ["purpose", "objectKey", "fileName", "contentType", "sizeBytes", "sha256", "actorUserId", "workerRequestId"]),
  recordBankTransaction: spec("fin_record_bank_transaction", ["direction", "valueDate", "amount", "bankReference", "counterparty", "purpose", "customerAccountId", "contractorTechnicianId", "evidenceFileId", ...K]),
  listBankTransactions: spec("fin_read_bank_transactions", ["purpose", "openOnly", "cursorId", "limit"]),
  remittanceCandidates: spec("fin_read_remittance_candidates", ["bankTransactionId"]),
  matchRemittance: spec("fin_match_contractor_remittance", ["bankTransactionId", "requestId", ...K]),
  allocate: spec("fin_allocate", ["sources", "invoices", ...K]),
  listRefunds: spec("fin_read_refunds", ["status", "cursorId", "limit"]),
  verifyContractorRefund: spec("fin_verify_contractor_refund", ["refundId", "expectedVersion", ...K]),
  executeCompanyRefund: spec("fin_execute_company_refund", ["refundId", "expectedVersion", "bankTransactionId", ...K]),
  approveCreditRefund: spec("fin_approve_credit_refund", ["sourceKind", "sourceId", "amount", "reason", ...K]),
  listPayables: spec("fin_read_payables", ["contractorTechnicianId", "status", "cursorId", "limit"]),
  listBatches: spec("fin_read_payout_batches", ["status", "cursorId", "limit"]),
  createBatch: spec("fin_create_payout_batch", ["contractorTechnicianId", "payableIds", "offsets", ...K]),
  confirmBatch: spec("fin_confirm_payout_transfer", ["batchId", "expectedVersion", "bankTransactionId", ...K]),
  cancelBatch: spec("fin_cancel_payout_batch", ["batchId", "expectedVersion", "reason", ...K]),
  listReceivables: spec("fin_read_receivables", ["contractorTechnicianId", "openOnly"]),
  recordInstallationOffset: spec("fin_record_installation_offset", ["receivableId", "amount", "externalReference", "evidenceFileId", ...K]),
  reconciliation: spec("fin_read_reconciliation", []),
  invariants: spec("fin_read_invariants", []),
});

const snake = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

export function buildRpcBody({ params }, args = {}) {
  return Object.fromEntries(params.map((name) => [`p_${snake(name)}`,
    args[name] === undefined ? (name === "workerRequestId" ? "" : null) : args[name]]));
}
```

- [ ] **Step 4: Wire the adapter**

At the top of `edge-api/src/db/supabaseAdapter.js` add `import { AW_V2_RPC, FINANCE_RPC, buildRpcBody } from "./awFinanceRpc.js";`. After the `additionalWorks: { ... },` group (ends line 2571) insert:

```js
    // Additional works accounting phase 1: service-role RPCs only (supabase/migrations/20261209*_aw_*.sql, *_fin_*.sql).
    awV2: Object.fromEntries(Object.entries(AW_V2_RPC).map(([method, rpc]) => [method,
      async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: "POST", body: buildRpcBody(rpc, args) })).body])),
    finance: {
      ...Object.fromEntries(Object.entries(FINANCE_RPC).map(([method, rpc]) => [method,
        async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: "POST", body: buildRpcBody(rpc, args) })).body])),
      getFile: async (id) => {
        if (!Number.isSafeInteger(id) || id <= 0) return null;
        const rows = (await request(`finance_files?id=eq.${id}&select=id,purpose,object_key,content_type,file_name,uploaded_by_user_id`)).body;
        return Array.isArray(rows) ? rows[0] || null : null;
      },
    },
```

- [ ] **Step 5: Run the tests**

Run: `cd edge-api && node --test test/awFinanceAdapterContract.test.js test/additionalWorksAdapterContract.test.js` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add edge-api/src/db/awFinanceRpc.js edge-api/src/db/supabaseAdapter.js edge-api/test/awFinanceAdapterContract.test.js
git commit -m "feat(aw-finance): adapter boundaries with an RPC parameter contract test

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 19: Technician routes

**Files:**
- Create: `edge-api/src/services/awV2Normalizers.js`, `edge-api/src/services/awV2TechnicianRoutes.js`, `edge-api/src/services/awV2Service.js`
- Modify: `edge-api/src/routeMatcher.js` (insert after line 40, the last `additional-works` route), `edge-api/src/routeHandlers.js` (destructure `awV2` next to `additionalWorks` at line 25; add handlers after line 318), `edge-api/src/services/applicationService.js` (import next to line 81; pass `awV2` next to line 476; create next to line 911, after `systemAuthority` is available at line 958 — create `awV2` below line 958)
- Create: `edge-api/test/awV2TechnicianRoutes.test.js`

**Interfaces:**
- Consumes: Task 17 runtime, Task 18 adapter, `createR2BindingClient` (`edge-api/src/services/r2StorageService.js`).
- Produces routes (route id → method path → handler key on `awV2`):

| Route id | Method and path | `awV2.*` |
|---|---|---|
| `awStatus` | `GET /api/aw/status` | `status` |
| `awTechnicianQuoteContext` | `GET /api/technician/orders/:orderId/aw-quote-context` | `technician.quoteContext` |
| `awTechnicianSubmit` | `POST /api/technician/orders/:orderId/aw-requests` | `technician.submit` |
| `awTechnicianList` | `GET /api/technician/aw-requests` | `technician.list` |
| `awTechnicianGet` | `GET /api/technician/aw-requests/:id` | `technician.get` |
| `awTechnicianConfirm` | `POST /api/technician/aw-requests/:id/customer-confirmation` | `technician.confirm` |
| `awTechnicianCollect` | `POST /api/technician/aw-requests/:id/collections` | `technician.collect` |
| `awTechnicianExecution` | `POST /api/technician/aw-requests/:id/execution-report` | `technician.reportExecution` |
| `awTechnicianCancellation` | `POST /api/technician/aw-requests/:id/cancellation-request` | `technician.requestCancellation` |
| `awTechnicianRefundProof` | `POST /api/technician/aw-refunds/:id/proof` (multipart, field `file`) | `technician.refundProof` |
| `awTechnicianCustody` | `GET /api/technician/aw-custody` | `technician.custody` |

- Request bodies: submit `{ buyerKind, lines, parentRequestId? }`; confirm `{ expectedVersion }`; collect `{ expectedVersion, amount: "x.yy", receivedAt: ISO }`; execution `{ expectedVersion, lines: [{ lineId, executedQuantity: "q", shortfallReason? }] }`; cancellation `{ expectedVersion, reason }`; refund proof multipart `file` + `expectedVersion`.
- `GET /api/aw/status` → `{ awHttp, awWrites, financeHttp, financeWrites, isSystemOwner }` for any of `AW_V2_ROLES.status` regardless of the flags (the frontend decides which UI to show).

- [ ] **Step 1: Write the failing route tests**

```js
// edge-api/test/awV2TechnicianRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";
import { normalizeSubmit, normalizeCollection, normalizeExecutionReport } from "../src/services/awV2Normalizers.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function setup(role = "technician", awV2 = {}, finance = {}) {
  const calls = [];
  const proxy = (target, group) => new Proxy(target, { get: (t, method) => t[method] || (async (args) => (calls.push([group, method, args]), { id: 1, replayed: false })) });
  const service = createAwV2Service({
    getDatabase: () => ({ awV2: proxy(awV2, "awV2"), finance: proxy(finance, "finance") }),
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "11", role } : null), json,
    systemAuthority: { isSystemOwner: async () => false },
    createStorage: () => ({ fileExists: async () => false, uploadFile: async (b, key) => calls.push(["r2", key]), getFileResponse: async () => new Response("x") }),
  });
  return { service, calls };
}
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });

test("routes resolve with numeric ids only", () => {
  assert.deepEqual(matchRoute("/api/technician/orders/41/aw-requests", "POST"), { id: "awTechnicianSubmit", params: { orderId: "41" } });
  assert.deepEqual(matchRoute("/api/technician/aw-requests/7/collections", "POST"), { id: "awTechnicianCollect", params: { id: "7" } });
  assert.equal(matchRoute("/api/technician/aw-requests/abc/collections", "POST"), null);
  assert.deepEqual(matchRoute("/api/aw/status", "GET"), { id: "awStatus", params: {} });
});

test("submit refuses any price field from the technician and normalizes strings", () => {
  assert.throws(() => normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1", unitPrice: "50.00" }] }, { orderId: "41" }), /AW_LINE_INVALID/);
  assert.throws(() => normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: 1 }] }, { orderId: "41" }), /AW_QUANTITY_INVALID/);
  assert.throws(() => normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1", discountRequested: "10.00" }] }, { orderId: "41" }));
  assert.deepEqual(normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1", discountRequested: "10.00", discountReason: " عميل " }] }, { orderId: "ORD-41" }),
    { serviceOrderId: 41, buyerKind: "individual", parentRequestId: null, lines: [{ catalogItemId: 1, quantity: "1", discountRequested: "10.00", discountReason: "عميل" }] });
  assert.throws(() => normalizeSubmit({ buyerKind: "company", lines: Array.from({ length: 21 }, () => ({ labelAr: "x", unitAr: "y", quantity: "1" })) }, { orderId: "1" }), /AW_LINES_INVALID/);
});

test("collection forwards the exact string amount and an ISO instant", () => {
  assert.deepEqual(normalizeCollection({ expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" }, { id: "7" }),
    { requestId: 7, expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00.000Z" });
  assert.throws(() => normalizeCollection({ expectedVersion: 3, amount: 115, receivedAt: "2026-12-09T20:50:00Z" }, { id: "7" }), /AW_MONEY_FORMAT_INVALID/);
  assert.throws(() => normalizeExecutionReport({ expectedVersion: 1, lines: [{ lineId: 1, executedQuantity: "7", extra: 1 }] }, { id: "7" }), /AW_LINE_INVALID/);
});

test("technician commands reach the store with actor and idempotency fields; accountants are refused", async () => {
  const { service, calls } = setup();
  const res = await service.technician.collect(post({ expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" }), { id: "7" }, ON);
  assert.equal(res.status, 200);
  const [, method, args] = calls.find((c) => c[0] === "awV2");
  assert.equal(method, "collect");
  assert.equal(args.amount, "115.00");
  assert.equal(args.idempotencyKey, KEY);
  assert.equal(args.actorUserId, 11);
  const other = setup("accountant");
  assert.equal((await other.service.technician.collect(post({ expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" }), { id: "7" }, ON)).status, 403);
});

test("status reports flags without requiring them", async () => {
  const { service } = setup("operations_manager");
  const body = await (await service.status(new Request("https://api.test/api/aw/status"), {}, {})).json();
  assert.deepEqual(body, { awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false });
});

test("refund proof stores a private R2 object, attaches metadata, then records the proof", async () => {
  const { service, calls } = setup("technician", {}, { attachFile: async (args) => (calls.push(["finance", "attachFile", args]), { id: 55, replayed: false }) });
  const form = new FormData();
  form.append("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], "proof.pdf", { type: "application/pdf" }));
  form.append("expectedVersion", "2");
  const res = await service.technician.refundProof(new Request("https://api.test/x", { method: "POST", body: form, headers: { "idempotency-key": KEY } }), { id: "9" }, ON);
  assert.equal(res.status, 200);
  const key = calls.find((c) => c[0] === "r2")[1];
  assert.match(key, new RegExp(`^finance/refund_proof/11/${KEY}/[0-9a-f]{64}\\.pdf$`));
  const proof = calls.find((c) => c[1] === "recordRefundProof")[2];
  assert.deepEqual([proof.refundId, proof.expectedVersion, proof.proofFileId], [9, 2, 55]);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd edge-api && node --test test/awV2TechnicianRoutes.test.js`
Expected: FAIL with `Cannot find module '../src/services/awV2Service.js'`.

- [ ] **Step 3: Implement the normalizers (all route modules use this file)**

```js
// edge-api/src/services/awV2Normalizers.js
import { expectedVersion, invalid, isObject, isoDate, isoInstant, moneyText, onlyKeys, optionalId, positiveId, quantityText, text } from "./awV2Common.js";

const requestId = (params) => positiveId(params.id, "AW_REQUEST_NOT_FOUND");
const orderId = (params) => positiveId(String(params.orderId || "").replace(/^ORD-/i, ""), "AW_ORDER_NOT_FOUND");
const lineArray = (lines, max = 20) => { if (!Array.isArray(lines) || lines.length < 1 || lines.length > max) invalid("AW_LINES_INVALID"); return lines; };

export function normalizeSubmit(body, params) {
  onlyKeys(body, ["buyerKind", "lines", "parentRequestId"]);
  if (!["individual", "company"].includes(body.buyerKind)) invalid();
  const lines = lineArray(body.lines).map((line) => {
    if (!isObject(line)) invalid("AW_LINE_INVALID");
    if (line.catalogItemId !== undefined) {
      onlyKeys(line, ["catalogItemId", "quantity", "discountRequested", "discountReason"], "AW_LINE_INVALID");
      const out = { catalogItemId: positiveId(line.catalogItemId, "AW_LINE_INVALID"), quantity: quantityText(line.quantity) };
      if (line.discountRequested !== undefined && line.discountRequested !== "0.00") {
        out.discountRequested = moneyText(line.discountRequested);
        out.discountReason = text(line.discountReason, 500, { required: true });
      }
      return out;
    }
    onlyKeys(line, ["labelAr", "labelEn", "unitAr", "unitEn", "quantity"], "AW_LINE_INVALID");
    return { labelAr: text(line.labelAr, 300, { required: true }), labelEn: text(line.labelEn, 300),
      unitAr: text(line.unitAr, 60, { required: true }), unitEn: text(line.unitEn, 60), quantity: quantityText(line.quantity) };
  });
  return { serviceOrderId: orderId(params), buyerKind: body.buyerKind, lines, parentRequestId: optionalId(body.parentRequestId) };
}
export const normalizeVersionOnly = (body, params) => (onlyKeys(body, ["expectedVersion"]), { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion) });
export const normalizeReason = (body, params) => (onlyKeys(body, ["expectedVersion", "reason"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), reason: text(body.reason, 1000, { required: true }) });
export const normalizeCollection = (body, params) => (onlyKeys(body, ["expectedVersion", "amount", "receivedAt"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), amount: moneyText(body.amount), receivedAt: isoInstant(body.receivedAt) });
export function normalizeExecutionReport(body, params) {
  onlyKeys(body, ["expectedVersion", "lines"]);
  const lines = lineArray(body.lines).map((line) => {
    onlyKeys(line, ["lineId", "executedQuantity", "shortfallReason"], "AW_LINE_INVALID");
    const out = { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), executedQuantity: quantityText(line.executedQuantity) };
    const reason = text(line.shortfallReason, 500); if (reason) out.shortfallReason = reason;
    return out;
  });
  return { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), lines };
}
export function normalizePricingDecision(body, params) {
  onlyKeys(body, ["expectedVersion", "lines", "note"]);
  const lines = lineArray(body.lines).map((line) => {
    onlyKeys(line, ["lineId", "discount", "customUnitPrice"], "AW_LINE_INVALID");
    if ((line.discount === undefined) === (line.customUnitPrice === undefined)) invalid("AW_LINE_INVALID");
    if (line.discount !== undefined && !["approve", "reject"].includes(line.discount)) invalid("AW_LINE_INVALID");
    return line.discount !== undefined ? { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), discount: line.discount }
      : { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), customUnitPrice: moneyText(line.customUnitPrice) };
  });
  return { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), lines, note: text(body.note, 1000) };
}
export const normalizeBuyer = (body, params) => (onlyKeys(body, ["expectedVersion", "customerAccountId", "branchId"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), customerAccountId: positiveId(body.customerAccountId), branchId: optionalId(body.branchId) });
export const normalizeCompanyApproval = (body, params) => (onlyKeys(body, ["expectedVersion", "representativeName", "approvedGross", "reference", "evidenceFileId"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), representativeName: text(body.representativeName, 200, { required: true }),
    approvedGross: moneyText(body.approvedGross), reference: text(body.reference, 200, { required: true }), evidenceFileId: optionalId(body.evidenceFileId) });
export function normalizeExecutionReview(body, params) {
  onlyKeys(body, ["expectedVersion", "action", "supplyDate", "invoiceDueDate", "note"]);
  if (!["approve", "return"].includes(body.action)) invalid("AW_ACTION_INVALID");
  return { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), action: body.action,
    supplyDate: body.action === "approve" ? isoDate(body.supplyDate) : null, invoiceDueDate: isoDate(body.invoiceDueDate, { required: false }), note: text(body.note, 1000) };
}
export const normalizeCorrection = (body, params) => (onlyKeys(body, ["expectedVersion", "lines", "reason"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), reason: text(body.reason, 1000, { required: true }),
    lines: lineArray(body.lines).map((line) => (onlyKeys(line, ["lineId", "quantity"], "AW_LINE_INVALID"), { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), quantity: quantityText(line.quantity) })) });
export function normalizeExternalInvoice(body, params) {
  onlyKeys(body, ["kind", "number", "issueDate", "grossAmount", "originalInvoiceId", "refundId", "correctionId", "deliveredTo"]);
  if (!["invoice", "credit_note"].includes(body.kind)) invalid();
  return { requestId: requestId(params), kind: body.kind, number: text(body.number, 60, { required: true }), issueDate: isoDate(body.issueDate),
    grossAmount: moneyText(body.grossAmount), originalInvoiceId: optionalId(body.originalInvoiceId), refundId: optionalId(body.refundId),
    correctionId: optionalId(body.correctionId), deliveredTo: text(body.deliveredTo, 300) };
}
export const normalizeDirectTransfer = (body, params) => (onlyKeys(body, ["expectedVersion", "bankTransactionId", "receivedAt"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), bankTransactionId: positiveId(body.bankTransactionId), receivedAt: isoInstant(body.receivedAt) });
export const cursorFrom = (url) => { const c = url.searchParams.get("cursor"); return c ? positiveId(c, "AW_QUERY_INVALID") : null; };
export const limitFrom = (url) => { const l = Number(url.searchParams.get("limit") || 50); if (!Number.isSafeInteger(l) || l < 1 || l > 100) invalid("AW_QUERY_INVALID"); return l; };
export { requestId, orderId };
```

- [ ] **Step 4: Implement the technician module and the service composer**

```js
// edge-api/src/services/awV2TechnicianRoutes.js
import { AW_V2_ROLES, AwV2Error, MAX_PROOF_BYTES, commandFingerprint, expectedVersion, idempotencyKey, invalid, positiveId, readBoundedBytes, workerRequestId } from "./awV2Common.js";
import { cursorFrom, limitFrom, normalizeCollection, normalizeExecutionReport, normalizeReason, normalizeSubmit, normalizeVersionOnly, orderId, requestId } from "./awV2Normalizers.js";
import { photoBytesMatchMimeType, sha256Hex } from "./additionalWorksService.js";

const PROOF_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" });
export const proofBytesMatch = (bytes, type) => type === "application/pdf"
  ? bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
  : photoBytesMatchMimeType(bytes, type);

// Shared by technician refund proofs and accountant evidence uploads.
export async function storeFinanceFile({ request, a, purpose, createStorage, env }) {
  const key = idempotencyKey(request);
  if (!/^multipart\/form-data/i.test(request.headers.get("content-type") || "")) throw new AwV2Error("FIN_MULTIPART_REQUIRED", 415);
  const raw = await readBoundedBytes(request, MAX_PROOF_BYTES + 64 * 1024, "FIN_FILE_TOO_LARGE");
  let form;
  try { form = await new Response(raw, { headers: { "content-type": request.headers.get("content-type") } }).formData(); } catch { invalid("FIN_FILE_INVALID"); }
  const files = form.getAll("file").filter((f) => f && typeof f.arrayBuffer === "function");
  if (files.length !== 1) invalid("FIN_FILE_INVALID");
  const type = String(files[0].type || "").toLowerCase(); const bytes = new Uint8Array(await files[0].arrayBuffer());
  if (!PROOF_TYPES[type] || !bytes.byteLength || bytes.byteLength > MAX_PROOF_BYTES || !proofBytesMatch(bytes, type)) invalid("FIN_FILE_INVALID");
  const sha256 = await sha256Hex(bytes);
  const objectKey = `finance/${purpose}/${a.userId}/${key}/${sha256}.${PROOF_TYPES[type]}`;
  const storage = createStorage(env);
  if (!(typeof storage.fileExists === "function" && await storage.fileExists(objectKey))) await storage.uploadFile(bytes, objectKey, type);
  const attached = await a.finance.attachFile({ purpose, objectKey, fileName: String(files[0].name || `proof.${PROOF_TYPES[type]}`).slice(0, 200),
    contentType: type, sizeBytes: bytes.byteLength, sha256, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
  return { fileId: Number(attached.id), form, key };
}

export function createAwV2TechnicianRoutes({ runtime, createStorage }) {
  const { command, read, handle, access } = runtime;
  const T = [...AW_V2_ROLES.technician];
  const c = (method, name, normalize, creates = false) => command({ area: "aw", roles: T, store: "awV2", method, command: name, normalize, creates });
  return {
    quoteContext: read({ area: "aw", roles: T, call: (a, p) => a.awV2.quoteContext({ serviceOrderId: orderId(p), actorUserId: a.userId }) }),
    submit: c("submit", "aw_submit_request", normalizeSubmit, true),
    list: read({ area: "aw", roles: T, call: (a, _p, url) => a.awV2.list({ actorUserId: a.userId, actorRole: "technician", queue: "mine", cursorId: cursorFrom(url), limit: limitFrom(url) }) }),
    get: read({ area: "aw", roles: T, call: (a, p) => a.awV2.get({ requestId: requestId(p), actorUserId: a.userId, actorRole: "technician" }) }),
    confirm: c("confirmCustomerPrice", "aw_confirm_customer_price", normalizeVersionOnly),
    collect: c("collect", "fin_record_contractor_collection", normalizeCollection),
    reportExecution: c("reportExecution", "aw_report_execution", normalizeExecutionReport),
    requestCancellation: c("requestCancellation", "aw_request_cancellation", normalizeReason),
    custody: read({ area: "aw", roles: T, call: (a) => a.awV2.contractorStatement({ contractorTechnicianId: null, actorUserId: a.userId, actorRole: "technician" }) }),
    refundProof: handle(async (request, params, env) => {
      const a = await access(request, env, { area: "aw", roles: T, write: true });
      const refundId = positiveId(params.id, "FIN_REFUND_NOT_FOUND");
      const { fileId, form, key } = await storeFinanceFile({ request, a, purpose: "refund_proof", createStorage, env });
      const version = expectedVersion(Number(form.get("expectedVersion")));
      const fingerprint = await commandFingerprint("fin_record_refund_proof", { refundId, expectedVersion: version, proofFileId: fileId });
      const result = await a.awV2.recordRefundProof({ refundId, expectedVersion: version, proofFileId: fileId, idempotencyKey: key, fingerprint,
        actorUserId: a.userId, workerRequestId: workerRequestId(request) });
      return runtime.json(result, 200, request, env);
    }),
  };
}
```

```js
// edge-api/src/services/awV2Service.js
import { createR2BindingClient } from "./r2StorageService.js";
import { AW_V2_ROLES, AwV2Error, createAwRuntime, flagState } from "./awV2Common.js";
import { createAwV2TechnicianRoutes } from "./awV2TechnicianRoutes.js";

// Composes the accounting phase-1 route modules. Tasks 20-23 add accounting, finance, settings and reports.
export function createAwV2Service({ getDatabase, requireRoles, json, systemAuthority, createStorage = createR2BindingClient }) {
  const runtime = createAwRuntime({ getDatabase, requireRoles, json, systemAuthority });
  return {
    status: runtime.handle(async (request, _params, env) => {
      const actor = await requireRoles(request, env, [...AW_V2_ROLES.status]);
      if (!actor || !AW_V2_ROLES.status.includes(actor.role)) throw new AwV2Error("AW_ACTOR_INVALID", 403);
      const isSystemOwner = actor.role === "admin" && Boolean(await systemAuthority?.isSystemOwner(env, Number(actor.sub || actor.id)));
      return json({ ...flagState(env), isSystemOwner }, 200, request, env);
    }),
    technician: createAwV2TechnicianRoutes({ runtime, createStorage }),
  };
}
```

- [ ] **Step 5: Register the routes and wire the service**

`edge-api/src/routeMatcher.js` — after line 40 (`accountingAdditionalWorkVoid`):

```js
  { id: "awStatus", method: "GET", path: "/api/aw/status" },
  { id: "awTechnicianQuoteContext", method: "GET", pattern: /^\/api\/technician\/orders\/((?:ORD-)?[1-9]\d{0,15})\/aw-quote-context$/, paramNames: ["orderId"] },
  { id: "awTechnicianSubmit", method: "POST", pattern: /^\/api\/technician\/orders\/((?:ORD-)?[1-9]\d{0,15})\/aw-requests$/, paramNames: ["orderId"] },
  { id: "awTechnicianList", method: "GET", path: "/api/technician/aw-requests" },
  { id: "awTechnicianGet", method: "GET", pattern: /^\/api\/technician\/aw-requests\/([1-9]\d{0,15})$/ },
  { id: "awTechnicianConfirm", method: "POST", pattern: /^\/api\/technician\/aw-requests\/([1-9]\d{0,15})\/customer-confirmation$/ },
  { id: "awTechnicianCollect", method: "POST", pattern: /^\/api\/technician\/aw-requests\/([1-9]\d{0,15})\/collections$/ },
  { id: "awTechnicianExecution", method: "POST", pattern: /^\/api\/technician\/aw-requests\/([1-9]\d{0,15})\/execution-report$/ },
  { id: "awTechnicianCancellation", method: "POST", pattern: /^\/api\/technician\/aw-requests\/([1-9]\d{0,15})\/cancellation-request$/ },
  { id: "awTechnicianRefundProof", method: "POST", pattern: /^\/api\/technician\/aw-refunds\/([1-9]\d{0,15})\/proof$/ },
  { id: "awTechnicianCustody", method: "GET", path: "/api/technician/aw-custody" },
```

The submit test above expects `params: { orderId: "41" }` from `/orders/41/` — the pattern keeps an optional `ORD-` prefix exactly like `technicianSiteIssueReport` (`routeMatcher.js:41`).

`edge-api/src/routeHandlers.js` — add `awV2,` after `additionalWorks,` (line 25); after line 318 (`accountingAdditionalWorkVoid` handler):

```js
    awStatus: ({ request, params, env }) => awV2.status(request, params, env),
    awTechnicianQuoteContext: ({ request, params, env }) => awV2.technician.quoteContext(request, params, env),
    awTechnicianSubmit: ({ request, params, env }) => awV2.technician.submit(request, params, env),
    awTechnicianList: ({ request, params, env }) => awV2.technician.list(request, params, env),
    awTechnicianGet: ({ request, params, env }) => awV2.technician.get(request, params, env),
    awTechnicianConfirm: ({ request, params, env }) => awV2.technician.confirm(request, params, env),
    awTechnicianCollect: ({ request, params, env }) => awV2.technician.collect(request, params, env),
    awTechnicianExecution: ({ request, params, env }) => awV2.technician.reportExecution(request, params, env),
    awTechnicianCancellation: ({ request, params, env }) => awV2.technician.requestCancellation(request, params, env),
    awTechnicianRefundProof: ({ request, params, env }) => awV2.technician.refundProof(request, params, env),
    awTechnicianCustody: ({ request, params, env }) => awV2.technician.custody(request, params, env),
```

`edge-api/src/services/applicationService.js` — add `import { createAwV2Service } from "./awV2Service.js";` after line 81; below line 958 (`const systemAuthority = createSystemAuthorityService({ getDatabase });`) add `const awV2 = createAwV2Service({ getDatabase, json, requireRoles, systemAuthority });`; add `awV2,` after `additionalWorks,` (line 476) in the object returned by `createRouteHandlerDependencies()` (line 414). That function runs per request, so the module-level `awV2` declared at line 959 is initialised before first use, exactly like `additionalWorks` (line 911).

- [ ] **Step 6: Run the tests and lint**

Run: `cd edge-api && node --test test/awV2TechnicianRoutes.test.js test/awV2Common.test.js test/additionalWorksService.test.js && node_modules/.bin/eslint "src/**/*.js"`
Expected: PASS; lint clean.

- [ ] **Step 7: Commit**

```bash
git add edge-api/src/services/awV2Normalizers.js edge-api/src/services/awV2TechnicianRoutes.js edge-api/src/services/awV2Service.js edge-api/src/services/awV2Common.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test/awV2TechnicianRoutes.test.js
git commit -m "feat(aw-finance): technician routes for v2 requests, exact collection and refund proof

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 20: Accountant and admin routes on requests

**Files:**
- Create: `edge-api/src/services/awV2AccountingRoutes.js`, `edge-api/test/awV2AccountingRoutes.test.js`
- Modify: `edge-api/src/services/awV2Service.js` (add `accounting`), `edge-api/src/routeMatcher.js` (after the Task 19 block), `edge-api/src/routeHandlers.js` (after the Task 19 handlers)

**Interfaces:**
- Consumes: Tasks 17–19 (`runtime`, normalizers).
- Produces routes:

| Route id | Method and path | Roles | `awV2.accounting.*` → store |
|---|---|---|---|
| `awAccountingList` | `GET /api/accounting/aw-requests?queue=&cursor=&limit=` | accountant, admin | `list` → `awV2.list` |
| `awAccountingCounts` | `GET /api/accounting/aw-requests/counts` | accountant, admin | `counts` |
| `awAccountingGet` | `GET /api/accounting/aw-requests/:id` | accountant, admin | `get` |
| `awAccountingPricing` | `POST …/:id/pricing-decision` | accountant | `decidePricing` |
| `awAccountingBuyer` | `POST …/:id/buyer` | accountant | `assignBuyer` |
| `awAccountingCompanyApproval` | `POST …/:id/company-approval` | accountant | `recordCompanyApproval` |
| `awAccountingExecutionReview` | `POST …/:id/execution-review` | accountant | `reviewExecution` |
| `awAccountingCancel` | `POST …/:id/cancel` | accountant, admin | `cancel` |
| `awAccountingCorrection` | `POST …/:id/quantity-corrections` | accountant | `recordQuantityCorrection` |
| `awAccountingExternalInvoice` | `POST …/:id/external-invoices` | accountant | `recordExternalInvoice` |
| `awAccountingClose` | `POST …/:id/close` | accountant | `close` |
| `awAccountingDirectTransfer` | `POST …/:id/direct-transfer` | accountant | `verifyDirectTransfer` |

- [ ] **Step 1: Write the failing tests**

```js
// edge-api/test/awV2AccountingRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const setup = (role) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => (calls.push([method, args]), { ok: true, replayed: false }) });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json, systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) || (role === "admin" && roles.some((x) => ["admin", "operations_manager"].includes(x))) ? { sub: "22", role } : null),
    createStorage: () => ({}) });
  return { service, calls };
};
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });

test("counts is not captured by the :id pattern", () => {
  assert.deepEqual(matchRoute("/api/accounting/aw-requests/counts", "GET"), { id: "awAccountingCounts", params: {} });
  assert.deepEqual(matchRoute("/api/accounting/aw-requests/12/pricing-decision", "POST"), { id: "awAccountingPricing", params: { id: "12" } });
});

test("admin reads and fully cancels but cannot decide, approve, review, invoice or close", async () => {
  const { service, calls } = setup("admin");
  assert.equal((await service.accounting.list(new Request("https://api.test/api/accounting/aw-requests?queue=pricing"), {}, ON)).status, 200);
  assert.equal(calls[0][1].actorRole, "admin");
  assert.equal((await service.accounting.cancel(post({ expectedVersion: 2, reason: "إلغاء كامل" }), { id: "5" }, ON)).status, 200);
  for (const [handler, body] of [
    ["pricing", { expectedVersion: 1, lines: [{ lineId: 1, discount: "approve" }] }],
    ["companyApproval", { expectedVersion: 1, representativeName: "x", approvedGross: "1.00", reference: "PO" }],
    ["executionReview", { expectedVersion: 1, action: "approve", supplyDate: "2026-12-09" }],
    ["externalInvoice", { kind: "invoice", number: "N", issueDate: "2026-12-09", grossAmount: "1.00" }],
    ["close", { expectedVersion: 1 }],
  ]) assert.equal((await service.accounting[handler](post(body), { id: "5" }, ON)).status, 403, handler);
});

test("operations managers are refused on accountant routes", async () => {
  const { service } = setup("operations_manager");
  assert.equal((await service.accounting.list(new Request("https://api.test/api/accounting/aw-requests?queue=all"), {}, ON)).status, 403);
});

test("pricing decisions forward string prices and reject mixed line actions", async () => {
  const { service, calls } = setup("accountant");
  const ok = await service.accounting.pricing(post({ expectedVersion: 3, lines: [{ lineId: 1, customUnitPrice: "50.00" }], note: "" }), { id: "5" }, ON);
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.at(-1)[1].lines, [{ lineId: 1, customUnitPrice: "50.00" }]);
  const bad = await service.accounting.pricing(post({ expectedVersion: 3, lines: [{ lineId: 1, discount: "approve", customUnitPrice: "1.00" }] }), { id: "5" }, ON);
  assert.equal((await bad.json()).code, "AW_LINE_INVALID");
});

test("unknown queue names are refused before reaching the database", async () => {
  const { service, calls } = setup("accountant");
  const res = await service.accounting.list(new Request("https://api.test/api/accounting/aw-requests?queue=everything"), {}, ON);
  assert.equal((await res.json()).code, "AW_QUERY_INVALID");
  assert.equal(calls.length, 0);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd edge-api && node --test test/awV2AccountingRoutes.test.js` — Expected: FAIL (`service.accounting` is undefined / no route).

- [ ] **Step 3: Implement the module**

```js
// edge-api/src/services/awV2AccountingRoutes.js
import { AW_V2_ROLES, invalid } from "./awV2Common.js";
import { cursorFrom, limitFrom, normalizeBuyer, normalizeCompanyApproval, normalizeCorrection, normalizeDirectTransfer, normalizeExecutionReview,
  normalizeExternalInvoice, normalizePricingDecision, normalizeReason, normalizeVersionOnly, requestId } from "./awV2Normalizers.js";

export const ACCOUNTING_QUEUES = Object.freeze(["pricing", "buyer", "company_approval", "execution_review", "cancellations", "refunds",
  "awaiting_external_invoice", "ready_to_close", "late_collections", "all"]);

export function createAwV2AccountingRoutes({ runtime }) {
  const { command, read } = runtime;
  const READ = [...AW_V2_ROLES.accountingRead]; const ACC = [...AW_V2_ROLES.accountant];
  const c = (method, name, normalize, roles = ACC) => command({ area: "aw", roles, store: "awV2", method, command: name, normalize });
  return {
    list: read({ area: "aw", roles: READ, call: (a, _p, url) => {
      const queue = url.searchParams.get("queue") || "all";
      if (!ACCOUNTING_QUEUES.includes(queue)) invalid("AW_QUERY_INVALID");
      return a.awV2.list({ actorUserId: a.userId, actorRole: a.role, queue, cursorId: cursorFrom(url), limit: limitFrom(url) });
    } }),
    counts: read({ area: "aw", roles: READ, call: (a) => a.awV2.counts({}) }),
    get: read({ area: "aw", roles: READ, call: (a, p) => a.awV2.get({ requestId: requestId(p), actorUserId: a.userId, actorRole: a.role }) }),
    pricing: c("decidePricing", "aw_decide_pricing", normalizePricingDecision),
    buyer: c("assignBuyer", "aw_assign_buyer", normalizeBuyer),
    companyApproval: c("recordCompanyApproval", "aw_record_company_approval", normalizeCompanyApproval),
    executionReview: c("reviewExecution", "aw_review_execution", normalizeExecutionReview),
    cancel: c("cancel", "aw_cancel_request", normalizeReason, [...AW_V2_ROLES.fullCancel]),
    correction: c("recordQuantityCorrection", "aw_record_quantity_correction", normalizeCorrection),
    externalInvoice: c("recordExternalInvoice", "aw_record_external_invoice", normalizeExternalInvoice),
    close: c("close", "aw_close_request", normalizeVersionOnly),
    directTransfer: c("verifyDirectTransfer", "fin_verify_direct_transfer", normalizeDirectTransfer),
  };
}
```

In `awV2Service.js` add `import { createAwV2AccountingRoutes } from "./awV2AccountingRoutes.js";` and `accounting: createAwV2AccountingRoutes({ runtime }),` to the returned object.

- [ ] **Step 4: Routes and handlers**

`routeMatcher.js` (after `awTechnicianCustody`; `counts` before the `:id` patterns):

```js
  { id: "awAccountingList", method: "GET", path: "/api/accounting/aw-requests" },
  { id: "awAccountingCounts", method: "GET", path: "/api/accounting/aw-requests/counts" },
  { id: "awAccountingGet", method: "GET", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})$/ },
  { id: "awAccountingPricing", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/pricing-decision$/ },
  { id: "awAccountingBuyer", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/buyer$/ },
  { id: "awAccountingCompanyApproval", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/company-approval$/ },
  { id: "awAccountingExecutionReview", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/execution-review$/ },
  { id: "awAccountingCancel", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/cancel$/ },
  { id: "awAccountingCorrection", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/quantity-corrections$/ },
  { id: "awAccountingExternalInvoice", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/external-invoices$/ },
  { id: "awAccountingClose", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/close$/ },
  { id: "awAccountingDirectTransfer", method: "POST", pattern: /^\/api\/accounting\/aw-requests\/([1-9]\d{0,15})\/direct-transfer$/ },
```

`routeHandlers.js` — one line per id mapping to `awV2.accounting.<key>` with the keys from the table (`list, counts, get, pricing, buyer, companyApproval, executionReview, cancel, correction, externalInvoice, close, directTransfer`), in the same form as Task 19.

- [ ] **Step 5: Run the tests**

Run: `cd edge-api && node --test test/awV2AccountingRoutes.test.js test/awV2TechnicianRoutes.test.js` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add edge-api/src/services/awV2AccountingRoutes.js edge-api/src/services/awV2Service.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test/awV2AccountingRoutes.test.js
git commit -m "feat(aw-finance): accountant routes; admin read-only except full cancellation

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 21: Finance routes: customers, bank, allocations, refunds, payouts, receivables, evidence files

**Files:**
- Create: `edge-api/src/services/financeRoutes.js`, `edge-api/test/financeRoutes.test.js`
- Modify: `edge-api/src/services/awV2Service.js` (add `finance`), `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`

**Interfaces:**
- Consumes: Tasks 17–19 (`storeFinanceFile`, normalizer helpers).
- Produces routes (area `finance`; writes need `FINANCE_WRITES_ENABLED`):

| Route id | Method and path | Roles | Store method |
|---|---|---|---|
| `financeCustomersList` | `GET /api/accounting/customer-accounts?q=&cursor=` | accountant, admin | `listCustomerAccounts` |
| `financeCustomerCreate` | `POST /api/accounting/customer-accounts` | accountant | `saveCustomerAccount` (`accountId: null`) |
| `financeCustomerUpdate` | `PUT /api/accounting/customer-accounts/:id` | accountant | `saveCustomerAccount` |
| `financeCustomerBranchSave` | `POST /api/accounting/customer-accounts/:id/branches` | accountant | `saveCustomerBranch` |
| `financeCustomerStatement` | `GET /api/accounting/customer-accounts/:id/statement?branchId=` | accountant, admin | `customerStatement` |
| `financeOpenInvoices` | `GET /api/accounting/customer-accounts/:id/open-invoices` | accountant, admin | `openInvoices` |
| `financeBankList` | `GET /api/accounting/bank-transactions?purpose=&open=1&cursor=` | accountant, admin | `listBankTransactions` |
| `financeBankCreate` | `POST /api/accounting/bank-transactions` | accountant | `recordBankTransaction` |
| `financeRemittanceCandidates` | `GET /api/accounting/bank-transactions/:id/remittance-candidates` | accountant, admin | `remittanceCandidates` |
| `financeRemittanceMatch` | `POST /api/accounting/contractor-remittances` | accountant | `matchRemittance` |
| `financeAllocate` | `POST /api/accounting/allocations` | accountant | `allocate` |
| `financeRefundsList` | `GET /api/accounting/aw-refunds?status=&cursor=` | accountant, admin | `listRefunds` |
| `financeRefundVerify` | `POST /api/accounting/aw-refunds/:id/verify` | accountant | `verifyContractorRefund` |
| `financeRefundExecute` | `POST /api/accounting/aw-refunds/:id/execute` | accountant | `executeCompanyRefund` |
| `financeCreditRefund` | `POST /api/accounting/credit-refunds` | accountant | `approveCreditRefund` |
| `financePayablesList` | `GET /api/accounting/contractor-payables?contractorId=&status=&cursor=` | accountant, admin | `listPayables` |
| `financeBatchesList` | `GET /api/accounting/payout-batches?status=&cursor=` | accountant, admin | `listBatches` |
| `financeBatchCreate` | `POST /api/accounting/payout-batches` | accountant | `createBatch` |
| `financeBatchTransfer` | `POST /api/accounting/payout-batches/:id/transfer` | accountant, admin (system owner only) | `confirmBatch` |
| `financeBatchCancel` | `POST /api/accounting/payout-batches/:id/cancel` | accountant | `cancelBatch` |
| `financeReceivablesList` | `GET /api/accounting/contractor-receivables?contractorId=&open=1` | accountant, admin | `listReceivables` |
| `financeReceivableOffset` | `POST /api/accounting/contractor-receivables/:id/offsets` | accountant | `recordInstallationOffset` |
| `financeContractorStatement` | `GET /api/accounting/contractors/:id/statement` | accountant, admin | `awV2.contractorStatement` |
| `financeFileUpload` | `POST /api/accounting/finance-files?purpose=company_approval|bank_proof|offset_proof` (multipart `file`) | accountant | `attachFile` |
| `financeFileView` | `GET /api/accounting/finance-files/:id` | accountant, admin | `getFile` + R2 |

- Bodies: bank `{ direction, valueDate, amount, bankReference, counterparty?, purpose, customerAccountId?, contractorTechnicianId?, evidenceFileId? }`; remittance `{ bankTransactionId, requestId }`; allocation `{ sources: [{ kind, id, amount }], invoices: [{ externalInvoiceId, amount }] }`; refund verify `{ expectedVersion }`; refund execute `{ expectedVersion, bankTransactionId }`; credit refund `{ sourceKind, sourceId, amount, reason }`; batch `{ contractorTechnicianId, payableIds: [ids], offsets: [{ receivableId, amount }] }`; transfer `{ expectedVersion, bankTransactionId }`; batch cancel `{ expectedVersion, reason }`; offset `{ amount, externalReference, evidenceFileId? }`; customer account create `{ payload }`, update `{ expectedVersion, payload }`; branch `{ branchId?, name, address?, status? }`.

- [ ] **Step 1: Write the failing tests**

```js
// edge-api/test/financeRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const setup = (role, { owner = false } = {}) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => (calls.push([method, args]), method === "getFile"
    ? { id: 4, purpose: "bank_proof", object_key: "finance/bank_proof/22/k/x.pdf", content_type: "application/pdf", file_name: "p.pdf" } : { ok: true, replayed: false }) });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json,
    systemAuthority: { isSystemOwner: async () => owner },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) || (role === "admin" && roles.some((x) => ["admin", "operations_manager"].includes(x))) ? { sub: "22", role } : null),
    createStorage: () => ({ getFileResponse: async () => new Response("%PDF-x", { status: 200 }) }) });
  return { service, calls };
};
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });

test("finance routes resolve", () => {
  assert.equal(matchRoute("/api/accounting/allocations", "POST").id, "financeAllocate");
  assert.deepEqual(matchRoute("/api/accounting/payout-batches/3/transfer", "POST"), { id: "financeBatchTransfer", params: { id: "3" } });
  assert.deepEqual(matchRoute("/api/accounting/customer-accounts/9/statement", "GET"), { id: "financeCustomerStatement", params: { id: "9" } });
});

test("allocation bodies are strings with at most 10 sources and 20 invoices", async () => {
  const { service, calls } = setup("accountant");
  const ok = await service.finance.allocate(post({ sources: [{ kind: "bank_transaction", id: 1, amount: "345.00" }],
    invoices: [{ externalInvoiceId: 2, amount: "115.00" }, { externalInvoiceId: 3, amount: "230.00" }] }), {}, ON);
  assert.equal(ok.status, 200);
  assert.equal(calls.at(-1)[0], "allocate");
  const bad = await service.finance.allocate(post({ sources: [{ kind: "bank_transaction", id: 1, amount: 345 }], invoices: [{ externalInvoiceId: 2, amount: "345.00" }] }), {}, ON);
  assert.equal((await bad.json()).code, "AW_MONEY_FORMAT_INVALID");
  const tooMany = await service.finance.allocate(post({ sources: Array.from({ length: 11 }, (_, i) => ({ kind: "bank_transaction", id: i + 1, amount: "1.00" })),
    invoices: [{ externalInvoiceId: 2, amount: "11.00" }] }), {}, ON);
  assert.equal((await tooMany.json()).code, "FIN_PAYLOAD_INVALID");
});

test("payout transfer: accountant allowed, plain admin refused, system owner allowed", async () => {
  const body = { expectedVersion: 1, bankTransactionId: 7 };
  assert.equal((await setup("accountant").service.finance.batchTransfer(post(body), { id: "3" }, ON)).status, 200);
  assert.equal((await setup("admin").service.finance.batchTransfer(post(body), { id: "3" }, ON)).status, 403);
  assert.equal((await setup("admin", { owner: true }).service.finance.batchTransfer(post(body), { id: "3" }, ON)).status, 200);
});

test("admin may read statements but not record bank lines; finance flags are separate from AW flags", async () => {
  const admin = setup("admin");
  assert.equal((await admin.service.finance.customerStatement(new Request("https://api.test/x"), { id: "9" }, ON)).status, 200);
  assert.equal((await admin.service.finance.bankCreate(post({ direction: "in", valueDate: "2026-12-09", amount: "1.00", bankReference: "R", purpose: "unknown" }), {}, ON)).status, 403);
  const off = await setup("accountant").service.finance.bankList(new Request("https://api.test/x"), {}, { ...ON, FINANCE_HTTP_ENABLED: "false" });
  assert.equal((await off.json()).code, "FINANCE_DISABLED");
});

test("evidence files stream privately and never expose the object key", async () => {
  const res = await setup("accountant").service.finance.fileView(new Request("https://api.test/x"), { id: "4" }, ON);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd edge-api && node --test test/financeRoutes.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement `financeRoutes.js`**

```js
// edge-api/src/services/financeRoutes.js
import { AW_V2_ROLES, AwV2Error, expectedVersion, invalid, isObject, isoDate, moneyText, onlyKeys, optionalId, positiveId, text } from "./awV2Common.js";
import { cursorFrom, limitFrom } from "./awV2Normalizers.js";
import { storeFinanceFile } from "./awV2TechnicianRoutes.js";

const READ = [...AW_V2_ROLES.accountingRead]; const ACC = [...AW_V2_ROLES.accountant];
const id = (p) => positiveId(p.id, "AW_PAYLOAD_INVALID");
const list = (value, max, code = "FIN_PAYLOAD_INVALID") => { if (!Array.isArray(value) || value.length < 1 || value.length > max) invalid(code); return value; };
const ACCOUNT_KEYS = ["kind", "legalName", "legalNameEn", "vatStatus", "vatNumber", "crNumber", "taxGroupVatNumber", "address", "phone",
  "invoiceChannel", "invoiceRecipient", "paymentTermsDays", "status"];
const accountPayload = (payload) => { onlyKeys(payload, ACCOUNT_KEYS, "FIN_PAYLOAD_INVALID"); if (payload.address !== undefined && !isObject(payload.address)) invalid("FIN_PAYLOAD_INVALID"); return payload; };

export function createFinanceRoutes({ runtime, createStorage }) {
  const { command, read, handle, access, json } = runtime;
  const c = (method, name, normalize, extra = {}) => command({ area: "finance", roles: ACC, store: "finance", method, command: name, normalize, ...extra });
  const r = (call) => read({ area: "finance", roles: READ, call });
  return {
    customersList: r((a, _p, url) => a.finance.listCustomerAccounts({ query: (url.searchParams.get("q") || "").slice(0, 120), cursorId: cursorFrom(url), limit: limitFrom(url) })),
    customerCreate: c("saveCustomerAccount", "fin_save_customer_account", (b) => (onlyKeys(b, ["payload"]), { accountId: null, expectedVersion: null, payload: accountPayload(b.payload) }), { creates: true }),
    customerUpdate: c("saveCustomerAccount", "fin_save_customer_account", (b, p) => (onlyKeys(b, ["expectedVersion", "payload"]),
      { accountId: id(p), expectedVersion: expectedVersion(b.expectedVersion), payload: accountPayload(b.payload) })),
    customerBranchSave: c("saveCustomerBranch", "fin_save_customer_branch", (b, p) => (onlyKeys(b, ["branchId", "name", "address", "status"]),
      { accountId: id(p), branchId: optionalId(b.branchId), name: text(b.name, 200, { required: true }), address: isObject(b.address) ? b.address : {},
        status: b.status === undefined ? null : (["active", "inactive"].includes(b.status) ? b.status : invalid("FIN_PAYLOAD_INVALID")) })),
    customerStatement: r((a, p, url) => a.finance.customerStatement({ accountId: id(p), branchId: url.searchParams.get("branchId") ? positiveId(url.searchParams.get("branchId")) : null })),
    openInvoices: r((a, p) => a.finance.openInvoices({ accountId: id(p) })),
    bankList: r((a, _p, url) => a.finance.listBankTransactions({ purpose: url.searchParams.get("purpose") || null, openOnly: url.searchParams.get("open") === "1",
      cursorId: cursorFrom(url), limit: limitFrom(url) })),
    bankCreate: c("recordBankTransaction", "fin_record_bank_transaction", (b) => {
      onlyKeys(b, ["direction", "valueDate", "amount", "bankReference", "counterparty", "purpose", "customerAccountId", "contractorTechnicianId", "evidenceFileId"]);
      if (!["in", "out"].includes(b.direction)) invalid("FIN_PAYLOAD_INVALID");
      if (!["customer_receipt", "contractor_remittance", "contractor_payout", "customer_refund", "unknown"].includes(b.purpose)) invalid("FIN_PAYLOAD_INVALID");
      return { direction: b.direction, valueDate: isoDate(b.valueDate), amount: moneyText(b.amount), bankReference: text(b.bankReference, 120, { required: true }),
        counterparty: text(b.counterparty, 300), purpose: b.purpose, customerAccountId: optionalId(b.customerAccountId),
        contractorTechnicianId: optionalId(b.contractorTechnicianId), evidenceFileId: optionalId(b.evidenceFileId) };
    }, { creates: true }),
    remittanceCandidates: r((a, p) => a.finance.remittanceCandidates({ bankTransactionId: id(p) })),
    remittanceMatch: c("matchRemittance", "fin_match_contractor_remittance", (b) => (onlyKeys(b, ["bankTransactionId", "requestId"]),
      { bankTransactionId: positiveId(b.bankTransactionId), requestId: positiveId(b.requestId) })),
    allocate: c("allocate", "fin_allocate", (b) => {
      onlyKeys(b, ["sources", "invoices"]);
      const sources = list(b.sources, 10).map((s) => {
        onlyKeys(s, ["kind", "id", "amount"], "FIN_PAYLOAD_INVALID");
        if (!["bank_transaction", "credit_note"].includes(s.kind)) invalid("FIN_PAYLOAD_INVALID");
        return { kind: s.kind, id: positiveId(s.id), amount: moneyText(s.amount) };
      });
      const invoices = list(b.invoices, 20).map((i) => (onlyKeys(i, ["externalInvoiceId", "amount"], "FIN_PAYLOAD_INVALID"),
        { externalInvoiceId: positiveId(i.externalInvoiceId), amount: moneyText(i.amount) }));
      return { sources, invoices };
    }),
    refundsList: r((a, _p, url) => a.finance.listRefunds({ status: url.searchParams.get("status") || null, cursorId: cursorFrom(url), limit: limitFrom(url) })),
    refundVerify: c("verifyContractorRefund", "fin_verify_contractor_refund", (b, p) => (onlyKeys(b, ["expectedVersion"]), { refundId: id(p), expectedVersion: expectedVersion(b.expectedVersion) })),
    refundExecute: c("executeCompanyRefund", "fin_execute_company_refund", (b, p) => (onlyKeys(b, ["expectedVersion", "bankTransactionId"]),
      { refundId: id(p), expectedVersion: expectedVersion(b.expectedVersion), bankTransactionId: positiveId(b.bankTransactionId) })),
    creditRefund: c("approveCreditRefund", "fin_approve_credit_refund", (b) => {
      onlyKeys(b, ["sourceKind", "sourceId", "amount", "reason"]);
      if (!["bank_transaction", "credit_note"].includes(b.sourceKind)) invalid("FIN_PAYLOAD_INVALID");
      return { sourceKind: b.sourceKind, sourceId: positiveId(b.sourceId), amount: moneyText(b.amount), reason: text(b.reason, 1000, { required: true }) };
    }, { creates: true }),
    payablesList: r((a, _p, url) => a.finance.listPayables({ contractorTechnicianId: url.searchParams.get("contractorId") ? positiveId(url.searchParams.get("contractorId")) : null,
      status: url.searchParams.get("status") || null, cursorId: cursorFrom(url), limit: limitFrom(url) })),
    batchesList: r((a, _p, url) => a.finance.listBatches({ status: url.searchParams.get("status") || null, cursorId: cursorFrom(url), limit: limitFrom(url) })),
    batchCreate: c("createBatch", "fin_create_payout_batch", (b) => {
      onlyKeys(b, ["contractorTechnicianId", "payableIds", "offsets"]);
      const payableIds = list(b.payableIds, 100).map((x) => positiveId(x));
      if (new Set(payableIds).size !== payableIds.length) invalid("FIN_PAYLOAD_INVALID");
      const offsets = (b.offsets === undefined ? [] : (Array.isArray(b.offsets) && b.offsets.length <= 20 ? b.offsets : invalid("FIN_PAYLOAD_INVALID")))
        .map((o) => (onlyKeys(o, ["receivableId", "amount"], "FIN_PAYLOAD_INVALID"), { receivableId: positiveId(o.receivableId), amount: moneyText(o.amount) }));
      return { contractorTechnicianId: positiveId(b.contractorTechnicianId), payableIds, offsets };
    }, { creates: true }),
    batchTransfer: command({ area: "finance", roles: [...AW_V2_ROLES.payoutConfirm], store: "finance", method: "confirmBatch", command: "fin_confirm_payout_transfer",
      adminMustBeOwner: true, normalize: (b, p) => (onlyKeys(b, ["expectedVersion", "bankTransactionId"]),
        { batchId: id(p), expectedVersion: expectedVersion(b.expectedVersion), bankTransactionId: positiveId(b.bankTransactionId) }) }),
    batchCancel: c("cancelBatch", "fin_cancel_payout_batch", (b, p) => (onlyKeys(b, ["expectedVersion", "reason"]),
      { batchId: id(p), expectedVersion: expectedVersion(b.expectedVersion), reason: text(b.reason, 1000, { required: true }) })),
    receivablesList: r((a, _p, url) => a.finance.listReceivables({ contractorTechnicianId: url.searchParams.get("contractorId") ? positiveId(url.searchParams.get("contractorId")) : null,
      openOnly: url.searchParams.get("open") === "1" })),
    receivableOffset: c("recordInstallationOffset", "fin_record_installation_offset", (b, p) => (onlyKeys(b, ["amount", "externalReference", "evidenceFileId"]),
      { receivableId: id(p), amount: moneyText(b.amount), externalReference: text(b.externalReference, 200, { required: true }), evidenceFileId: optionalId(b.evidenceFileId) })),
    contractorStatement: r((a, p) => a.awV2.contractorStatement({ contractorTechnicianId: id(p), actorUserId: a.userId, actorRole: a.role })),
    fileUpload: handle(async (request, _p, env) => {
      const a = await access(request, env, { area: "finance", roles: ACC, write: true });
      const purpose = new URL(request.url).searchParams.get("purpose");
      if (!["company_approval", "bank_proof", "offset_proof"].includes(purpose)) invalid("FIN_FILE_INVALID");
      const { fileId } = await storeFinanceFile({ request, a, purpose, createStorage, env });
      return json({ id: fileId }, 201, request, env);
    }),
    fileView: handle(async (request, params, env) => {
      const a = await access(request, env, { area: "finance", roles: READ });
      const file = await a.finance.getFile(id(params));
      if (!file?.object_key) throw new AwV2Error("FIN_FILE_NOT_FOUND", 404);
      const stored = await createStorage(env).getFileResponse(file.object_key);
      const headers = new Headers(stored.headers);
      headers.set("Content-Type", file.content_type); headers.set("Cache-Control", "private, no-store");
      headers.set("X-Content-Type-Options", "nosniff"); headers.set("Content-Disposition", "inline");
      return new Response(stored.body, { status: stored.status, headers });
    }),
  };
}
```

`awV2Service.js`: import `createFinanceRoutes` and add `finance: createFinanceRoutes({ runtime, createStorage }),`.

- [ ] **Step 4: Routes and handlers**

`routeMatcher.js` (after the Task 20 block):

```js
  { id: "financeCustomersList", method: "GET", path: "/api/accounting/customer-accounts" },
  { id: "financeCustomerCreate", method: "POST", path: "/api/accounting/customer-accounts" },
  { id: "financeCustomerUpdate", method: "PUT", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})$/ },
  { id: "financeCustomerBranchSave", method: "POST", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/branches$/ },
  { id: "financeCustomerStatement", method: "GET", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/statement$/ },
  { id: "financeOpenInvoices", method: "GET", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/open-invoices$/ },
  { id: "financeBankList", method: "GET", path: "/api/accounting/bank-transactions" },
  { id: "financeBankCreate", method: "POST", path: "/api/accounting/bank-transactions" },
  { id: "financeRemittanceCandidates", method: "GET", pattern: /^\/api\/accounting\/bank-transactions\/([1-9]\d{0,15})\/remittance-candidates$/ },
  { id: "financeRemittanceMatch", method: "POST", path: "/api/accounting/contractor-remittances" },
  { id: "financeAllocate", method: "POST", path: "/api/accounting/allocations" },
  { id: "financeRefundsList", method: "GET", path: "/api/accounting/aw-refunds" },
  { id: "financeRefundVerify", method: "POST", pattern: /^\/api\/accounting\/aw-refunds\/([1-9]\d{0,15})\/verify$/ },
  { id: "financeRefundExecute", method: "POST", pattern: /^\/api\/accounting\/aw-refunds\/([1-9]\d{0,15})\/execute$/ },
  { id: "financeCreditRefund", method: "POST", path: "/api/accounting/credit-refunds" },
  { id: "financePayablesList", method: "GET", path: "/api/accounting/contractor-payables" },
  { id: "financeBatchesList", method: "GET", path: "/api/accounting/payout-batches" },
  { id: "financeBatchCreate", method: "POST", path: "/api/accounting/payout-batches" },
  { id: "financeBatchTransfer", method: "POST", pattern: /^\/api\/accounting\/payout-batches\/([1-9]\d{0,15})\/transfer$/ },
  { id: "financeBatchCancel", method: "POST", pattern: /^\/api\/accounting\/payout-batches\/([1-9]\d{0,15})\/cancel$/ },
  { id: "financeReceivablesList", method: "GET", path: "/api/accounting/contractor-receivables" },
  { id: "financeReceivableOffset", method: "POST", pattern: /^\/api\/accounting\/contractor-receivables\/([1-9]\d{0,15})\/offsets$/ },
  { id: "financeContractorStatement", method: "GET", pattern: /^\/api\/accounting\/contractors\/([1-9]\d{0,15})\/statement$/ },
  { id: "financeFileUpload", method: "POST", path: "/api/accounting/finance-files" },
  { id: "financeFileView", method: "GET", pattern: /^\/api\/accounting\/finance-files\/([1-9]\d{0,15})$/ },
```

`routeHandlers.js` — map each id to `awV2.finance.<key>` (`customersList, customerCreate, customerUpdate, customerBranchSave, customerStatement, openInvoices, bankList, bankCreate, remittanceCandidates, remittanceMatch, allocate, refundsList, refundVerify, refundExecute, creditRefund, payablesList, batchesList, batchCreate, batchTransfer, batchCancel, receivablesList, receivableOffset, contractorStatement, fileUpload, fileView`).

- [ ] **Step 5: Run the tests**

Run: `cd edge-api && node --test test/financeRoutes.test.js` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add edge-api/src/services/financeRoutes.js edge-api/src/services/awV2Service.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test/financeRoutes.test.js
git commit -m "feat(aw-finance): customer, bank, allocation, refund, payout and evidence routes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 22: System-owner company profile and settings; operations-manager order summary

**Files:**
- Modify: `edge-api/src/services/financeRoutes.js` (add four handlers), `edge-api/src/services/awV2AccountingRoutes.js` (add `orderSummary`), `routeMatcher.js`, `routeHandlers.js`
- Create: `edge-api/test/awV2SettingsRoutes.test.js`

**Interfaces:**
- Produces routes: `financeSupplierProfileGet` `GET /api/admin/finance/supplier-profile` (accountant, admin); `financeSupplierProfileSave` `POST /api/admin/finance/supplier-profile` (admin, system owner only; body = the ten profile keys); `financeSettingsGet` `GET /api/admin/finance/settings` (accountant, admin); `financeSettingsSave` `POST /api/admin/finance/settings` (system owner; `{ expectedVersion, payoutOwnerThreshold: "x.yy", lateCollectionMinutes: int }`); `awOperationsOrderSummary` `GET /api/operations/orders/:orderId/aw-summary` (operations_manager, admin, accountant; area `aw`).

- [ ] **Step 1: Write the failing tests**

```js
// edge-api/test/awV2SettingsRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const setup = (role, owner = false) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, m) => async (args) => (calls.push([m, args]), { ok: true, replayed: false }) });
  return { calls, service: createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json, createStorage: () => ({}),
    systemAuthority: { isSystemOwner: async () => owner },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) || (role === "admin" && roles.some((x) => ["admin", "operations_manager"].includes(x))) ? { sub: "1", role } : null) }) };
};
const PROFILE = { legalNameAr: "شركة التركيب المحترف السريع", legalNameEn: "Altarkib Almuharif Alsarie Company", brandNameAr: "تركيب برو",
  vatNumber: "313011062100003", crNumber: "7050108765", addressLine: "حي الغدير، اللؤلؤ", city: "سيهات/القطيف", postalCode: "32451", phone: "", email: "" };
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab" } });

test("only the system owner saves the company profile; accountants read it", async () => {
  assert.equal((await setup("admin").service.finance.supplierProfileSave(post(PROFILE), {}, ON)).status, 403);
  assert.equal((await setup("accountant").service.finance.supplierProfileSave(post(PROFILE), {}, ON)).status, 403);
  const owner = setup("admin", true);
  assert.equal((await owner.service.finance.supplierProfileSave(post(PROFILE), {}, ON)).status, 200);
  assert.deepEqual(owner.calls[0][1].payload, PROFILE);
  assert.equal((await setup("accountant").service.finance.supplierProfileGet(new Request("https://api.test/x"), {}, ON)).status, 200);
  assert.equal((await owner.service.finance.supplierProfileSave(post({ ...PROFILE, extra: 1 }), {}, ON)).status, 400);
});

test("operations managers read only the order summary", async () => {
  assert.deepEqual(matchRoute("/api/operations/orders/41/aw-summary", "GET"), { id: "awOperationsOrderSummary", params: { orderId: "41" } });
  const om = setup("operations_manager");
  assert.equal((await om.service.accounting.orderSummary(new Request("https://api.test/x"), { orderId: "41" }, ON)).status, 200);
  assert.deepEqual(om.calls[0], ["orderSummary", { serviceOrderId: 41 }]);
});
```

- [ ] **Step 2: Run to verify it fails** — `cd edge-api && node --test test/awV2SettingsRoutes.test.js` → FAIL.

- [ ] **Step 3: Implement**

Add to the object returned by `createFinanceRoutes`:

```js
    supplierProfileGet: r((a) => a.finance.readSupplierProfile({})),
    supplierProfileSave: command({ area: "finance", roles: ["admin"], store: "finance", method: "saveSupplierProfile", command: "fin_save_supplier_profile",
      ownerOnly: true, normalize: (b) => {
        const keys = ["legalNameAr", "legalNameEn", "brandNameAr", "vatNumber", "crNumber", "addressLine", "city", "postalCode", "phone", "email"];
        onlyKeys(b, keys, "FIN_PAYLOAD_INVALID");
        if (!/^3\d{13}3$/.test(String(b.vatNumber || "")) || !/^\d{10}$/.test(String(b.crNumber || ""))) invalid("FIN_PAYLOAD_INVALID");
        return { payload: Object.fromEntries(keys.map((k) => [k, text(b[k], k === "addressLine" || k.startsWith("legalName") ? 300 : 200)])) };
      } }),
    settingsGet: r((a) => a.finance.readSettings({})),
    settingsSave: command({ area: "finance", roles: ["admin"], store: "finance", method: "saveSettings", command: "fin_save_settings", ownerOnly: true,
      normalize: (b) => {
        onlyKeys(b, ["expectedVersion", "payoutOwnerThreshold", "lateCollectionMinutes"], "FIN_PAYLOAD_INVALID");
        if (!Number.isSafeInteger(b.lateCollectionMinutes) || b.lateCollectionMinutes < 1 || b.lateCollectionMinutes > 1440) invalid("FIN_PAYLOAD_INVALID");
        return { expectedVersion: expectedVersion(b.expectedVersion), payoutOwnerThreshold: moneyText(b.payoutOwnerThreshold), lateCollectionMinutes: b.lateCollectionMinutes };
      } }),
```

Add to `createAwV2AccountingRoutes`:

```js
    orderSummary: read({ area: "aw", roles: [...AW_V2_ROLES.summary], call: (a, p) => a.awV2.orderSummary({ serviceOrderId: orderId(p) }) }),
```
(import `orderId` from `awV2Normalizers.js`).

Routes (after the Task 21 block):

```js
  { id: "financeSupplierProfileGet", method: "GET", path: "/api/admin/finance/supplier-profile" },
  { id: "financeSupplierProfileSave", method: "POST", path: "/api/admin/finance/supplier-profile" },
  { id: "financeSettingsGet", method: "GET", path: "/api/admin/finance/settings" },
  { id: "financeSettingsSave", method: "POST", path: "/api/admin/finance/settings" },
  { id: "awOperationsOrderSummary", method: "GET", pattern: /^\/api\/operations\/orders\/((?:ORD-)?[1-9]\d{0,15})\/aw-summary$/, paramNames: ["orderId"] },
```

Handlers: `financeSupplierProfileGet → awV2.finance.supplierProfileGet`, `financeSupplierProfileSave → awV2.finance.supplierProfileSave`, `financeSettingsGet → awV2.finance.settingsGet`, `financeSettingsSave → awV2.finance.settingsSave`, `awOperationsOrderSummary → awV2.accounting.orderSummary`.

- [ ] **Step 4: Run** — `cd edge-api && node --test test/awV2SettingsRoutes.test.js test/financeRoutes.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add edge-api/src/services/financeRoutes.js edge-api/src/services/awV2AccountingRoutes.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test/awV2SettingsRoutes.test.js
git commit -m "feat(aw-finance): system-owner company profile and settings, operations order summary

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 23: Reports and XLSX exports under the `excel` rate limit

**Files:**
- Create: `edge-api/src/services/awFinanceReports.js`, `edge-api/test/awFinanceReports.test.js`
- Modify: `edge-api/src/services/financeRoutes.js` (add `report`), `edge-api/src/modules/securityGateway.js:16-19`, `routeMatcher.js`, `routeHandlers.js`

**Interfaces:**
- Produces: `REPORTS = ["reconciliation", "invariants", "customer-statement", "contractor-statement", "awaiting-external-invoice"]`; `buildFinanceWorkbook(report: string, data: object, { exportedAt }): Uint8Array`; routes `financeReport` `GET /api/accounting/aw-reports/:report` (JSON) and `financeReportXlsx` `GET /api/accounting/aw-reports/:report.xlsx` (accountant, admin). Query: `accountId`, `branchId` (customer statement), `contractorId` (contractor statement). `awaiting-external-invoice` pages `awV2.list({ queue: "awaiting_external_invoice" })` up to 5000 rows (`AW_EXPORT_LIMIT`, 413).

- [ ] **Step 1: Write the failing tests**

```js
// edge-api/test/awFinanceReports.test.js
import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { readFile } from "node:fs/promises";
import { buildFinanceWorkbook, REPORTS } from "../src/services/awFinanceReports.js";
import { matchRoute } from "../src/routeMatcher.js";

test("statement workbook keeps money as text, never formulas", () => {
  const bytes = buildFinanceWorkbook("customer-statement", {
    account: { legalName: "=HYPERLINK(\"x\")" }, invoices: [{ number: "EXT-1", issueDate: "2026-12-09", requestNumber: "AWR-2026-000001", grossAmount: "115.00", due: "0.00", kind: "invoice" }],
    credits: [{ kind: "bank_transaction", reference: "CO-T1", date: "2026-12-08", amount: "315.00", available: "200.00" }],
    totals: { invoiced: "115.00", credited: "0.00", outstanding: "0.00", unallocated: "200.00" } }, { exportedAt: "2026-12-09T00:00:00Z" });
  const book = XLSX.read(bytes, { type: "array" });
  const sheet = book.Sheets[book.SheetNames[0]];
  const cells = Object.entries(sheet).filter(([k]) => !k.startsWith("!")).map(([, v]) => v);
  assert.ok(cells.every((cell) => !cell.f), "no formulas");
  assert.ok(cells.some((cell) => cell.v === "115.00" && cell.t === "s"), "money as exact text");
  assert.ok(cells.some((cell) => String(cell.v).startsWith("'=HYPERLINK")), "leading = is neutralised");
});

test("every report has a route, and xlsx paths are rate limited as excel", async () => {
  for (const report of REPORTS) {
    assert.deepEqual(matchRoute(`/api/accounting/aw-reports/${report}`, "GET"), { id: "financeReport", params: { report } });
    assert.deepEqual(matchRoute(`/api/accounting/aw-reports/${report}.xlsx`, "GET"), { id: "financeReportXlsx", params: { report } });
  }
  const gateway = await readFile(new URL("../src/modules/securityGateway.js", import.meta.url), "utf8");
  for (const report of REPORTS) assert.ok(gateway.includes(`/api/accounting/aw-reports/${report}.xlsx`), report);
});
```

- [ ] **Step 2: Run to verify it fails** — `cd edge-api && node --test test/awFinanceReports.test.js` → FAIL.

- [ ] **Step 3: Implement the workbook builder**

```js
// edge-api/src/services/awFinanceReports.js
import * as XLSX from "xlsx";

export const REPORTS = Object.freeze(["reconciliation", "invariants", "customer-statement", "contractor-statement", "awaiting-external-invoice"]);
const cell = (value) => { const text = value === null || value === undefined ? "" : String(value); return /^[=+\-@]/.test(text) ? `'${text}` : text; };
const sheetFrom = (rows) => XLSX.utils.aoa_to_sheet(rows.map((row) => row.map(cell)));

const LAYOUTS = {
  "customer-statement": (d) => [
    [["الحساب / Account", d.account?.legalName], [], ["رقم / Number", "النوع / Kind", "التاريخ / Date", "الطلب / Request", "الإجمالي / Gross", "المتبقي / Due"],
      ...(d.invoices || []).map((i) => [i.number, i.kind, i.issueDate, i.requestNumber, i.grossAmount, i.due ?? ""]),
      [], ["أرصدة دائنة / Credits", "المرجع / Reference", "التاريخ / Date", "المبلغ / Amount", "المتاح / Available"],
      ...(d.credits || []).map((c) => [c.kind, c.reference, c.date, c.amount, c.available]),
      [], ["مفوتر / Invoiced", d.totals?.invoiced], ["إشعارات دائنة / Credited", d.totals?.credited],
      ["مستحق / Outstanding", d.totals?.outstanding], ["غير مخصص / Unallocated", d.totals?.unallocated]], "كشف العميل"],
  "contractor-statement": (d) => [
    [["العهدة / Custody", d.custodyTotal], [], ["الطلب / Request", "العهدة / Balance"], ...(d.custody || []).map((c) => [c.requestNumber, c.balance]),
      [], ["المستحق / Payable", "الحالة / Status", "المبلغ / Amount", "القاعدة / Rule"], ...(d.payables || []).map((p) => [p.requestNumber, p.status, p.amount, p.rule]),
      [], ["الذمة / Receivable", "المبلغ / Amount", "المتبقي / Remaining", "الحالة / Status"], ...(d.receivables || []).map((r) => [r.requestNumber, r.amount, r.remaining, r.status])], "كشف المقاول"],
  reconciliation: (d) => [[["البند / Item", "العدد / Count", "الإجمالي / Total"],
    ...Object.entries(d).map(([key, value]) => [key, typeof value === "object" && value ? value.count ?? "" : value, typeof value === "object" && value ? value.total ?? "" : ""])], "المطابقة"],
  invariants: (d) => [[["الفحص / Check", "النتيجة / Result"], ...Object.entries(d).map(([key, value]) => [key, JSON.stringify(value)])], "الفحوص"],
  "awaiting-external-invoice": (d) => [[["الطلب / Request", "الحالة / Status", "المشتري / Buyer", "الإجمالي النهائي / Final gross", "العميل / Customer", "المدينة / City"],
    ...(d.items || []).map((i) => [i.requestNumber, i.status, i.buyerKind, i.finalGrossTotal ?? i.grossTotal, i.customerName, i.city])], "بانتظار فاتورة خارجية"],
};

export function buildFinanceWorkbook(report, data, { exportedAt = new Date().toISOString() } = {}) {
  const layout = LAYOUTS[report];
  if (!layout) throw Object.assign(new Error("AW_QUERY_INVALID"), { code: "AW_QUERY_INVALID" });
  const [rows, name] = layout(data || {});
  const book = XLSX.utils.book_new();
  book.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(book, sheetFrom(rows), name);
  XLSX.utils.book_append_sheet(book, sheetFrom([["Exported at (UTC)", exportedAt], ["Report", report],
    ["Note", "RentIT does not issue tax invoices; invoice numbers are references from the external billing system."]]), "بيانات التصدير");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx", compression: true }));
}
```

The first test expects `'=HYPERLINK…` — the `cell()` prefix produces exactly that.

- [ ] **Step 4: Add the route handler, routes and rate-limit paths**

In `financeRoutes.js` (import `REPORTS, buildFinanceWorkbook` from `./awFinanceReports.js`):

```js
    report: (xlsx) => handle(async (request, params, env) => {
      const a = await access(request, env, { area: "finance", roles: READ });
      const report = String(params.report || "");
      if (!REPORTS.includes(report)) invalid("AW_QUERY_INVALID");
      const url = new URL(request.url);
      const num = (key) => (url.searchParams.get(key) ? positiveId(url.searchParams.get(key), "AW_QUERY_INVALID") : null);
      let data;
      if (report === "reconciliation") data = await a.finance.reconciliation({});
      else if (report === "invariants") data = await a.finance.invariants({});
      else if (report === "customer-statement") data = await a.finance.customerStatement({ accountId: num("accountId") ?? invalid("AW_QUERY_INVALID"), branchId: num("branchId") });
      else if (report === "contractor-statement") data = await a.awV2.contractorStatement({ contractorTechnicianId: num("contractorId") ?? invalid("AW_QUERY_INVALID"), actorUserId: a.userId, actorRole: a.role });
      else {
        const items = []; let cursorId = null;
        for (;;) {
          const page = await a.awV2.list({ actorUserId: a.userId, actorRole: a.role, queue: "awaiting_external_invoice", cursorId, limit: 100 });
          items.push(...(page.items || []));
          if (items.length > 5000) throw new AwV2Error("AW_EXPORT_LIMIT", 413);
          if (!page.nextCursor || page.nextCursor === cursorId) break;
          cursorId = page.nextCursor;
        }
        data = { items };
      }
      if (!xlsx) return json(data, 200, request, env);
      return new Response(buildFinanceWorkbook(report, data), { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename="${report}.xlsx"` } });
    }),
```

and in the returned object use `reportJson: …report(false)`, `reportXlsx: …report(true)` (define `report` as a local function above the `return`). Add `"AW_EXPORT_LIMIT"` to the 413 list in `STATUS_BY_CODE`.

Routes:

```js
  { id: "financeReportXlsx", method: "GET", pattern: /^\/api\/accounting\/aw-reports\/(reconciliation|invariants|customer-statement|contractor-statement|awaiting-external-invoice)\.xlsx$/, paramNames: ["report"] },
  { id: "financeReport", method: "GET", pattern: /^\/api\/accounting\/aw-reports\/(reconciliation|invariants|customer-statement|contractor-statement|awaiting-external-invoice)$/, paramNames: ["report"] },
```

Handlers: `financeReport → awV2.finance.reportJson`, `financeReportXlsx → awV2.finance.reportXlsx`.

`edge-api/src/modules/securityGateway.js:16-19` — extend the set:

```js
const EXCEL_RATE_LIMIT_PATHS = new Set([
  "/api/operations/excel-import/preview-upload",
  "/api/operations/excel-import/upload",
  "/api/accounting/additional-works/export",
  "/api/accounting/aw-reports/reconciliation.xlsx",
  "/api/accounting/aw-reports/invariants.xlsx",
  "/api/accounting/aw-reports/customer-statement.xlsx",
  "/api/accounting/aw-reports/contractor-statement.xlsx",
  "/api/accounting/aw-reports/awaiting-external-invoice.xlsx",
]);
```

- [ ] **Step 5: Run** — `cd edge-api && node --test test/awFinanceReports.test.js test/financeRoutes.test.js` → PASS.

- [ ] **Step 6: Commit**

```bash
git add edge-api/src/services/awFinanceReports.js edge-api/src/services/financeRoutes.js edge-api/src/services/awV2Common.js edge-api/src/modules/securityGateway.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test/awFinanceReports.test.js
git commit -m "feat(aw-finance): statements, reconciliation and invariant reports with rate-limited XLSX

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 24: «إيصال استلام» for v2, the legacy receipt notice, and the November read-only switch

**Files:**
- Create: `edge-api/src/services/awV2Receipt.js`, `edge-api/test/awV2Receipt.test.js`
- Modify: `edge-api/src/services/additionalWorksCertificate.js:94-100` (notice line), `edge-api/src/services/additionalWorksService.js:349-351` (flag logic) and the `saveCatalog`/write handlers that call `access(..., { write: true })`, `edge-api/src/services/awV2TechnicianRoutes.js` (add `receipt`), `routeMatcher.js`, `routeHandlers.js`
- Modify: `edge-api/test/additionalWorksService.test.js` (append)

**Interfaces:**
- Produces: `EXTERNAL_INVOICE_NOTICE_AR = "الفاتورة الضريبية تصدر من نظام الفوترة المعتمد"`, `EXTERNAL_INVOICE_NOTICE_EN = "The tax invoice is issued by the approved billing system"` (exported from `awV2Receipt.js`, imported by `additionalWorksCertificate.js`); `awV2ReceiptRows(detail, supplier): Array<{title}|{text}|{label, value}>`; `awV2ReceiptTextLines(detail, supplier): string[]`; `buildAwV2ReceiptPdf(detail, supplier): Uint8Array`; route `awTechnicianReceipt` `GET /api/technician/aw-requests/:id/receipt` (technician; only when `detail.receipt` exists, else `409 AW_INVALID_STATE`; needs a configured company profile, else `409 FIN_SUPPLIER_PROFILE_REQUIRED`).
- Legacy behaviour: when `AW_V2_WRITES_ENABLED === "true"`, every November write except catalog save returns `409 ADDITIONAL_WORKS_LEGACY_READ_ONLY`; catalog save is allowed when `ADDITIONAL_WORKS_WRITES_ENABLED === "true"` **or** `AW_V2_WRITES_ENABLED === "true"`.

- [ ] **Step 1: Write the failing tests**

```js
// edge-api/test/awV2Receipt.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { EXTERNAL_INVOICE_NOTICE_AR, awV2ReceiptTextLines, buildAwV2ReceiptPdf } from "../src/services/awV2Receipt.js";
import { buildAdditionalWorkPdf } from "../src/services/additionalWorksCertificate.js";
import { additionalWorkDocumentFixture } from "./fixtures/additionalWorkDocumentFixture.js";

const supplier = { configured: true, legalNameAr: "شركة التركيب المحترف السريع", legalNameEn: "Altarkib Almuharif Alsarie Company", vatNumber: "313011062100003", crNumber: "7050108765" };
const detail = { requestNumber: "AWR-2026-000001", status: "ready_to_execute", grossTotal: "103.50", netTotal: "90.00", vatTotal: "13.50", vatRate: "0.1500",
  executionSite: { customerName: "عميل", city: "الرياض" },
  receipt: { amount: "103.50", receivedAt: "2026-12-09T20:50:00Z", method: "contractor_collected" },
  lines: [{ lineNo: 1, pricingKind: "list", listUnitPrice: "10.00", orderedQuantity: "10", discountApproved: "10.00", lineNet: "90.00", lineVat: "13.50", lineGross: "103.50" }] };
// Same capture as additionalWorksDocuments.test.js:44-52 (jsPDF preProcessText event).
const captureRuns = (fn) => {
  const runs = []; const capture = (payload) => { runs.push(...[].concat(payload.text).map(String)); };
  jsPDF.API.events.push(["preProcessText", capture]);
  try { fn(); } finally { jsPDF.API.events.splice(jsPDF.API.events.findIndex(([, handler]) => handler === capture), 1); }
  return runs;
};
const captureText = (fn) => captureRuns(fn).join("\n");

test("the v2 receipt is a receipt, names the company, shows original price, discount, net, VAT and total, and the external-invoice notice", () => {
  const lines = awV2ReceiptTextLines(detail, supplier).join("\n");
  for (const expected of ["إيصال استلام", "Altarkib Almuharif Alsarie Company", "313011062100003", "10.00", "103.50", "13.50", "90.00", EXTERNAL_INVOICE_NOTICE_AR]) {
    assert.ok(lines.includes(expected), expected);
  }
  assert.doesNotMatch(lines, /^(فاتورة|Tax invoice)/m, "the document never titles itself an invoice");
  assert.equal(new TextDecoder().decode(buildAwV2ReceiptPdf(detail, supplier).slice(0, 5)), "%PDF-");
  assert.throws(() => buildAwV2ReceiptPdf({ ...detail, receipt: null }, supplier), /AW_INVALID_STATE/);
  assert.throws(() => buildAwV2ReceiptPdf(detail, { configured: false }), /FIN_SUPPLIER_PROFILE_REQUIRED/);
  assert.throws(() => buildAwV2ReceiptPdf({ ...detail, grossTotal: "103.5" }, supplier), /AW_DOCUMENT_INVALID/);
  const mixed = captureRuns(() => buildAwV2ReceiptPdf(detail, supplier))
    .filter((run) => /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(run) && /[A-Za-z]/.test(run));
  assert.deepEqual(mixed, [], "no run mixes Arabic and Latin letters");
});

test("the November provisional receipt now states that the tax invoice comes from the billing system", () => {
  const text = captureText(() => buildAdditionalWorkPdf(additionalWorkDocumentFixture(), { final: false }));
  assert.ok(text.includes(EXTERNAL_INVOICE_NOTICE_AR));
});
```

```js
// edge-api/test/additionalWorksService.test.js (append; setup, ACTORS, ENABLED, jsonRequest and SUBMIT_BODY are defined at lines 14-80)
describe("cut-over to v2", () => {
  it("refuses November writes once AW_V2_WRITES_ENABLED is on, but keeps catalog saves", async () => {
    const env = { ...ENABLED, AW_V2_WRITES_ENABLED: "true" };
    const tech = setup({ actor: ACTORS.technician });
    const submit = await tech.service.submit(jsonRequest("/api/technician/orders/41/additional-works", SUBMIT_BODY), { orderId: "41" }, env);
    assert.equal(submit.status, 409);
    assert.equal(submit.body.code, "ADDITIONAL_WORKS_LEGACY_READ_ONLY");
    assert.equal(tech.calls.filter(([name]) => name === "submit").length, 0);
    const acc = setup({ actor: ACTORS.accountant });
    const saved = await acc.service.saveCatalog(jsonRequest("/api/accounting/additional-works/catalog", { expectedCatalogVersion: 1, items: [] }, { method: "PUT", key: null }), {},
      { ADDITIONAL_WORKS_HTTP_ENABLED: "true", ADDITIONAL_WORKS_WRITES_ENABLED: "false", AW_V2_WRITES_ENABLED: "true" });
    assert.notEqual(saved.status, 503);
    assert.notEqual(saved.body?.code, "ADDITIONAL_WORKS_LEGACY_READ_ONLY");
  });
});
```

- [ ] **Step 2: Run to verify it fails** — `cd edge-api && node --test test/awV2Receipt.test.js test/additionalWorksService.test.js` → FAIL.

- [ ] **Step 3: Implement the receipt builder**

```js
// edge-api/src/services/awV2Receipt.js
// «إيصال استلام» for v2 requests. RentIT is not the invoicing system in phase 1 (owner decision 15):
// this document confirms money received and points to the external billing system for the tax invoice.
import { jsPDF } from "jspdf";
import { additionalWorksFontBase64 } from "../assets/additionalWorksFont.js";
import { MONEY_PATTERN, QUANTITY_PATTERN } from "./awMoney.js";

export const EXTERNAL_INVOICE_NOTICE_AR = "الفاتورة الضريبية تصدر من نظام الفوترة المعتمد";
export const EXTERNAL_INVOICE_NOTICE_EN = "The tax invoice is issued by the approved billing system";
// eslint-disable-next-line no-control-regex
const clean = (value) => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f‪-‮⁦-⁩]/g, "").trim();
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const money = (value) => (MONEY_PATTERN.test(String(value ?? "")) ? String(value) : fail("AW_DOCUMENT_INVALID"));
const when = (value) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));

// Rows are single-script runs: a title, a plain text line, or an Arabic label with a Latin/numeric value.
export function awV2ReceiptRows(detail, supplier) {
  if (!supplier?.configured) fail("FIN_SUPPLIER_PROFILE_REQUIRED");
  if (!detail?.receipt) fail("AW_INVALID_STATE");
  if (!/^AWR-\d{4}-\d{6,}$/.test(String(detail.requestNumber || "")) || !Array.isArray(detail.lines) || detail.lines.length < 1) fail("AW_DOCUMENT_INVALID");
  const rows = [
    { title: "إيصال استلام" }, { title: "Payment receipt" },
    { text: clean(supplier.legalNameAr) }, { text: clean(supplier.legalNameEn) },
    { label: "الرقم الضريبي", value: clean(supplier.vatNumber) }, { label: "السجل التجاري", value: clean(supplier.crNumber) },
    { label: "المرجع", value: detail.requestNumber }, { label: "العميل", value: clean(detail.executionSite?.customerName) },
    { label: "المدينة", value: clean(detail.executionSite?.city) }, { label: "تاريخ الاستلام", value: when(detail.receipt.receivedAt) },
    { label: "الكمية × السعر الأصلي − الخصم = الصافي + الضريبة = الإجمالي", value: "" },
  ];
  for (const line of detail.lines) {
    if (!QUANTITY_PATTERN.test(String(line.orderedQuantity))) fail("AW_DOCUMENT_INVALID");
    const unit = line.pricingKind === "list" ? money(line.listUnitPrice) : money(line.customUnitPrice);
    rows.push({ label: `البند ${line.lineNo}`, value: `${line.orderedQuantity} x ${unit} - ${money(line.discountApproved || "0.00")}`
      + ` = ${money(line.lineNet)} + ${money(line.lineVat)} = ${money(line.lineGross)}` });
  }
  rows.push({ label: "الصافي", value: money(detail.netTotal) }, { label: "ضريبة القيمة المضافة", value: money(detail.vatTotal) },
    { label: "الإجمالي", value: money(detail.grossTotal) }, { label: "المبلغ المستلم", value: money(detail.receipt.amount) },
    { text: EXTERNAL_INVOICE_NOTICE_AR }, { text: EXTERNAL_INVOICE_NOTICE_EN });
  return rows;
}

export const awV2ReceiptTextLines = (detail, supplier) =>
  awV2ReceiptRows(detail, supplier).map((row) => row.title ?? row.text ?? `${row.label} ${row.value}`.trim());

export function buildAwV2ReceiptPdf(detail, supplier) {
  const rows = awV2ReceiptRows(detail, supplier);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("additional-works.ttf", additionalWorksFontBase64);
  doc.addFont("additional-works.ttf", "AdditionalWorks", "normal");
  doc.setFont("AdditionalWorks");
  doc.setProperties({ title: `Payment receipt ${detail.requestNumber}` });
  let y = 16;
  const next = (height) => { y += height; if (y > 280) { doc.addPage(); y = 16; } };
  for (const row of rows) {
    if (row.title) { doc.setFontSize(15); doc.text(row.title, 105, y, { align: "center" }); next(9); continue; }
    doc.setFontSize(10);
    if (row.text !== undefined) {
      const latin = /[A-Za-z]/.test(row.text);
      for (const part of doc.splitTextToSize(row.text, 180)) { doc.text(part, latin ? 14 : 196, y, { align: latin ? "left" : "right" }); next(6); }
      continue;
    }
    doc.text(row.label, 196, y, { align: "right" });
    if (row.value) doc.text(row.value, 14, y, { align: "left" });
    next(7);
  }
  return new Uint8Array(doc.output("arraybuffer"));
}
```

- [ ] **Step 4: Legacy notice and read-only switch**

`edge-api/src/services/additionalWorksCertificate.js` — import `{ EXTERNAL_INVOICE_NOTICE_AR, EXTERNAL_INVOICE_NOTICE_EN }` from `./awV2Receipt.js`; after the title paragraphs (line 95-100 block, after the `if (!final) {...}` band) add:

```js
  paragraph(EXTERNAL_INVOICE_NOTICE_AR, { size: 11, align: "center" });
  paragraph(EXTERNAL_INVOICE_NOTICE_EN, { size: 10, align: "center" });
```

`edge-api/src/services/additionalWorksService.js:349-351` — replace the two flag lines inside `access` with:

```js
    if (env?.ADDITIONAL_WORKS_HTTP_ENABLED !== "true") throw new AdditionalWorkError("ADDITIONAL_WORKS_DISABLED", 503);
    // Accounting phase 1 cut-over: v2 owns new requests; November data stays readable. The catalog is shared with v2.
    const v2Writes = env?.AW_V2_WRITES_ENABLED === "true";
    if (write && !catalog && v2Writes) throw new AdditionalWorkError("ADDITIONAL_WORKS_LEGACY_READ_ONLY", 409);
    if (write && env?.ADDITIONAL_WORKS_WRITES_ENABLED !== "true" && !(catalog && v2Writes)) {
      throw new AdditionalWorkError("ADDITIONAL_WORKS_WRITES_DISABLED", 503);
    }
```

and change the signature to `async function access(request, env, roles, { write = false, catalog = false } = {})`; in `saveCatalog` call `access(request, env, [...ADDITIONAL_WORK_ROLES.catalogWrite], { write: true, catalog: true })`. Add `ADDITIONAL_WORKS_LEGACY_READ_ONLY: 409` to `STATUS_BY_CODE` (line 34-52).

- [ ] **Step 5: Technician receipt route**

In `awV2TechnicianRoutes.js` (import `buildAwV2ReceiptPdf`):

```js
    receipt: handle(async (request, params, env) => {
      const a = await access(request, env, { area: "aw", roles: T });
      const detail = await a.awV2.get({ requestId: requestId(params), actorUserId: a.userId, actorRole: "technician" });
      const supplier = await a.finance.readSupplierProfile({});
      let bytes;
      try { bytes = buildAwV2ReceiptPdf(detail, supplier); }
      catch (error) { throw new AwV2Error(error.code === "AW_DOCUMENT_INVALID" ? "AW_V2_UNAVAILABLE" : error.code, error.code === "AW_DOCUMENT_INVALID" ? 503 : 409); }
      return new Response(bytes, { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${detail.requestNumber}-receipt.pdf"` } });
    }),
```

Route `{ id: "awTechnicianReceipt", method: "GET", pattern: /^\/api\/technician\/aw-requests\/([1-9]\d{0,15})\/receipt$/ }` and handler `awTechnicianReceipt → awV2.technician.receipt`. Add `FIN_SUPPLIER_PROFILE_REQUIRED` to the 409 list in `STATUS_BY_CODE`.

- [ ] **Step 6: Run** — `cd edge-api && node --test test/awV2Receipt.test.js test/additionalWorksService.test.js test/additionalWorksDocuments.test.js` → PASS.

- [ ] **Step 7: Commit**

```bash
git add edge-api/src/services/awV2Receipt.js edge-api/src/services/additionalWorksCertificate.js edge-api/src/services/additionalWorksService.js edge-api/src/services/awV2TechnicianRoutes.js edge-api/src/services/awV2Common.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test/awV2Receipt.test.js edge-api/test/additionalWorksService.test.js
git commit -m "feat(aw-finance): v2 payment receipt, external-invoice notice and November read-only switch

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 25: API.md, ARCHITECTURE.md and the PR 3 gate

**Files:**
- Modify: `API.md:586` (new section after «Additional works and accounting approval»), `ARCHITECTURE.md` (accounting phase-1 subsection next to the additional-works description), `edge-api/test/awV2Flags.test.js` (route/flag coverage)

- [ ] **Step 1: Coverage test: every new route id has a handler and a documented path**

```js
// edge-api/test/awV2Flags.test.js (append)
import { createRouteHandlers } from "../src/routeHandlers.js";
import { matchRoute } from "../src/routeMatcher.js";

test("every accounting route id is handled and documented in API.md", async () => {
  const api = await readFile(new URL("../../API.md", import.meta.url), "utf8");
  const matcher = await readFile(new URL("../src/routeMatcher.js", import.meta.url), "utf8");
  const ids = [...matcher.matchAll(/id: "((?:aw|finance)[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 45, `found ${ids.length}`);
  const handlers = createRouteHandlers({ awV2: new Proxy({}, { get: () => new Proxy({}, { get: () => () => null }) }) });
  for (const id of ids) assert.equal(typeof handlers[id], "function", id);
  for (const path of ["/api/aw/status", "/api/technician/aw-requests", "/api/accounting/aw-requests", "/api/accounting/allocations",
    "/api/accounting/payout-batches", "/api/admin/finance/supplier-profile", "/api/accounting/aw-reports"]) assert.ok(api.includes(path), path);
  assert.equal(matchRoute("/api/accounting/aw-requests/counts", "GET").id, "awAccountingCounts");
});
```

`createRouteHandlers` accepts partial dependencies (the existing `additionalWorksService.test.js:375` passes only `{ additionalWorks }`).

- [ ] **Step 2: API.md section «Additional works accounting phase 1»**

Document: the four flags and their 503 codes; that no tax document is issued (decision 15) and invoice numbers are external references; money/quantity string formats and the JSON-number refusal; `Idempotency-Key` and `expectedVersion`; the 16 KiB / 20 lines / 10 MiB limits; every route from Tasks 19–24 in tables (method, path, roles, body, success, main error codes); `nextAction` values; queue names; report names and `.xlsx` rate limiting; the November read-only behaviour (`409 ADDITIONAL_WORKS_LEGACY_READ_ONLY`) and the catalog exception.

- [ ] **Step 3: ARCHITECTURE.md**

Add a short subsection: v2 tables and RPC layers, the three independent money records (customer receipt, contractor remittance, company payout), the role split (accountant writes, admin read-only except full cancel, system owner profile/settings and payout confirmation), and the flags.

- [ ] **Step 4: PR 3 gate**

```bash
cd edge-api && node --test test/*.test.js
cd edge-api && node_modules/.bin/eslint "src/**/*.js" "scripts/**/*.mjs"
cd edge-api && node ./scripts/validate-staging-config.mjs
cd edge-api && node ./scripts/validate-staging-config.mjs && node_modules/.bin/wrangler deploy --config wrangler.toml --dry-run --env staging
```
Expected: all pass; the gate lists `aw_finance_flags_off_in_production` and `aw_finance_flags_declared_in_staging` as ok. Staging deploy of this Worker (flags still `"false"`) only with owner approval at the time, after PR 1–2 migrations exist on Staging.

- [ ] **Step 5: Commit**

```bash
git add API.md ARCHITECTURE.md edge-api/test/awV2Flags.test.js
git commit -m "docs(aw-finance): API and architecture for accounting phase 1 routes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## PR 4 — Technician screens

Branch `feat/aw-finance-technician-ui`. The v2 UI renders only when `GET /api/aw/status` reports `awHttp: true`; otherwise the November screens render unchanged. All new styles use tokens; every page sits under the existing `finance` section (`sectionForPath` already maps `/additional-works`, `frontend/src/utils/sectionAccent.js:8`).

### Task 26: API clients, money text helpers, texts and the status hook

**Files:**
- Create: `frontend/src/repositories/awV2Repository.js`, `frontend/src/repositories/financeRepository.js`, `frontend/src/utils/awMoneyText.js`, `frontend/src/utils/awV2.js`, `frontend/src/hooks/useAwStatus.js`
- Create: `frontend/src/utils/awMoneyText.test.js`, `frontend/src/utils/awV2.test.js`, `frontend/src/repositories/awV2Repository.test.js`

**Interfaces:**
- Consumes: `frontend/src/services/api.js` default export (axios-like `get/post/put`, as used by `additionalWorksRepository.js:1`).
- Produces:
  - `newCommandKey(): string` (UUID; one per user action, reused on retry of that action) from `awV2Repository.js`
  - `awV2Repository`: `status()`, `quoteContext(orderId)`, `submit(orderId, body, key)`, `listTechnician(cursor)`, `getTechnician(id)`, `confirm(id, body, key)`, `collect(id, body, key)`, `reportExecution(id, body, key)`, `requestCancellation(id, body, key)`, `uploadRefundProof(refundId, file, expectedVersion, key)`, `custody()`, `downloadReceipt(id)`, `listAccounting(queue, cursor)`, `counts()`, `getAccounting(id)`, `decidePricing(id, body, key)`, `assignBuyer(id, body, key)`, `companyApproval(id, body, key)`, `executionReview(id, body, key)`, `cancel(id, body, key)`, `correction(id, body, key)`, `externalInvoice(id, body, key)`, `close(id, body, key)`, `directTransfer(id, body, key)`, `orderSummary(orderId)`
  - `financeRepository`: `customers(q, cursor)`, `createCustomer(payload, key)`, `updateCustomer(id, expectedVersion, payload, key)`, `saveBranch(accountId, body, key)`, `statement(accountId, branchId)`, `openInvoices(accountId)`, `bankList(params)`, `bankCreate(body, key)`, `remittanceCandidates(bankId)`, `matchRemittance(body, key)`, `allocate(body, key)`, `refunds(status, cursor)`, `verifyRefund(id, body, key)`, `executeRefund(id, body, key)`, `creditRefund(body, key)`, `payables(params)`, `batches(status, cursor)`, `createBatch(body, key)`, `transferBatch(id, body, key)`, `cancelBatch(id, body, key)`, `receivables(params)`, `offsetReceivable(id, body, key)`, `contractorStatement(id)`, `uploadEvidence(purpose, file, key)`, `fileUrl(id)`, `report(name, params)`, `downloadReport(name, params)`, `supplierProfile()`, `saveSupplierProfile(body, key)`, `settings()`, `saveSettings(body, key)`
  - `awMoneyText`: `isMoneyText(text)`, `toHalalas(text): bigint`, `fromHalalas(bigint): string`, `sumMoneyText(texts): string`, `formatSar(text, lang): string` (Latin digits + « ر.س» / « SAR»), `findExactSubsets(target, items, max = 4): number[][]` (indexes of open invoices whose dues sum exactly to `target`)
  - `awV2`: `AW_V2_STATUSES`, `awV2Status(status, lang)`, `awV2NextAction(action, lang)`, `awV2Message(error, lang)` (code → Arabic/English sentence; unknown → generic retry text)
  - `useAwStatus(): { loading, awHttp, awWrites, financeHttp, financeWrites, isSystemOwner }` (one request per page load; on error all false)

- [ ] **Step 1: Write the failing tests**

```js
// frontend/src/utils/awMoneyText.test.js
import { findExactSubsets, formatSar, fromHalalas, isMoneyText, sumMoneyText, toHalalas } from './awMoneyText';

test('money stays text and BigInt, never a float', () => {
  expect(isMoneyText('115.00')).toBe(true);
  expect(isMoneyText(115)).toBe(false);
  expect(isMoneyText('115.0')).toBe(false);
  expect(toHalalas('0.10') + toHalalas('0.20')).toBe(30n);
  expect(fromHalalas(30n)).toBe('0.30');
  expect(sumMoneyText(['115.00', '230.00'])).toBe('345.00');
  expect(formatSar('103.50', 'ar')).toBe('103.50 ر.س');
  expect(formatSar('103.50', 'en')).toBe('103.50 SAR');
});

test('suggests open invoices whose dues add up to a transfer to the halala', () => {
  expect(findExactSubsets('345.00', ['115.00', '230.00', '500.00'])).toEqual([[0, 1]]);
  expect(findExactSubsets('315.00', ['115.00', '230.00'])).toEqual([]);
});
```

```js
// frontend/src/utils/awV2.test.js
import { awV2Message, awV2NextAction, awV2Status } from './awV2';

test('Arabic texts for statuses, next actions and errors', () => {
  expect(awV2Status('awaiting_payment', 'ar')).toBe('بانتظار التحصيل');
  expect(awV2NextAction('await_decision', 'ar')).toBe('بانتظار قرار المحاسب');
  expect(awV2Message({ response: { data: { code: 'AW_AMOUNT_MISMATCH' } } }, 'ar')).toBe('المبلغ لا يطابق المستحق بالهللة. لم يُسجَّل أي تحصيل.');
  expect(awV2Message({ response: { data: { code: 'SOMETHING_NEW' } } }, 'ar')).toBe('تعذر إكمال العملية. أعد المحاولة؛ لن تتكرر العملية.');
});
```

```js
// frontend/src/repositories/awV2Repository.test.js
import api from '../services/api';
import repository from './awV2Repository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

test('commands send the caller key as Idempotency-Key and money as strings', async () => {
  api.post.mockResolvedValue({ data: { id: 7 } });
  await repository.collect(7, { expectedVersion: 2, amount: '115.00', receivedAt: '2026-12-09T20:50:00.000Z' }, 'k-1');
  expect(api.post).toHaveBeenCalledWith('/technician/aw-requests/7/collections',
    { expectedVersion: 2, amount: '115.00', receivedAt: '2026-12-09T20:50:00.000Z' }, { headers: { 'Idempotency-Key': 'k-1' } });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/utils/awMoneyText.test.js src/utils/awV2.test.js src/repositories/awV2Repository.test.js`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement**

```js
// frontend/src/utils/awMoneyText.js
// Money in the accounting screens is text with exactly two decimals, added with BigInt. Never use Number for money.
const MONEY = /^(0|[1-9]\d{0,9})\.\d{2}$/;
export const isMoneyText = (value) => typeof value === 'string' && MONEY.test(value);
export function toHalalas(text) {
  if (!isMoneyText(text)) throw new Error('AW_MONEY_FORMAT_INVALID');
  const [whole, fraction] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction);
}
export function fromHalalas(value) {
  const negative = value < 0n; const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}
export const sumMoneyText = (texts) => fromHalalas(texts.reduce((sum, text) => sum + toHalalas(text), 0n));
export const formatSar = (text, lang) => `${text} ${lang === 'ar' ? 'ر.س' : 'SAR'}`;
export function findExactSubsets(target, items, max = 4) {
  const goal = toHalalas(target); const values = items.map(toHalalas); const found = [];
  const walk = (start, picked, sum) => {
    if (sum === goal && picked.length) { found.push([...picked]); return; }
    if (picked.length >= max || found.length >= 5) return;
    for (let i = start; i < values.length; i += 1) if (sum + values[i] <= goal) walk(i + 1, [...picked, i], sum + values[i]);
  };
  walk(0, [], 0n);
  return found;
}
```

```js
// frontend/src/utils/awV2.js
export const AW_V2_STATUSES = Object.freeze({
  pricing_pending: ['بانتظار قرار التسعير', 'Awaiting pricing decision'],
  awaiting_customer_confirmation: ['بانتظار موافقة العميل على السعر', 'Awaiting customer price confirmation'],
  awaiting_payment: ['بانتظار التحصيل', 'Awaiting payment'],
  awaiting_company_approval: ['بانتظار موافقة الشركة', 'Awaiting company approval'],
  ready_to_execute: ['جاهز للتنفيذ', 'Ready to execute'],
  execution_reported: ['بانتظار مراجعة التنفيذ', 'Execution reported'],
  execution_approved: ['اعتُمد التنفيذ', 'Execution approved'],
  closed: ['مغلق ماليًا', 'Financially closed'],
  canceled_before_payment: ['أُلغي قبل الدفع', 'Canceled before payment'],
  cancellation_pending_refund: ['أُلغي وبانتظار الرد', 'Canceled, refund pending'],
  canceled_refunded: ['أُلغي ورُدّ المبلغ', 'Canceled and refunded'],
});
const NEXT = Object.freeze({
  collect_full: ['حصّل المبلغ كاملًا', 'Collect the full amount'],
  collect_after_decision: ['حصّل المبلغ بعد قرار المحاسب', 'Collect after the decision'],
  await_decision: ['بانتظار قرار المحاسب', 'Waiting for the accountant'],
  confirm_customer_price: ['أكّد موافقة العميل على السعر', 'Confirm the customer accepted the price'],
  await_company_approval: ['بانتظار موافقة الشركة', 'Waiting for company approval'],
  report_execution: ['سجّل الكميات المنفذة', 'Report executed quantities'],
  await_review: ['بانتظار مراجعة المحاسب', 'Waiting for review'],
  record_refund_proof: ['سجّل إثبات رد المبلغ للعميل', 'Record proof of refund'],
  none: ['لا يوجد إجراء مطلوب', 'No action needed'],
});
const MESSAGES = Object.freeze({
  AW_AMOUNT_MISMATCH: ['المبلغ لا يطابق المستحق بالهللة. لم يُسجَّل أي تحصيل.', 'The amount does not match the due amount. Nothing was recorded.'],
  AW_COLLECTION_BLOCKED_PENDING_DECISION: ['لا يمكن التحصيل قبل قرار المحاسب.', 'Collection waits for the accountant decision.'],
  AW_ALREADY_PAID: ['سُجّل التحصيل لهذا الطلب من قبل.', 'This request is already paid.'],
  AW_VERSION_CONFLICT: ['تغيّر الطلب. أُعيد تحميله؛ راجع ثم أعد المحاولة.', 'The request changed. Reloaded; review and retry.'],
  AW_PRICE_LOCKED: ['السعر مقفل بعد الدفع.', 'The price is locked after payment.'],
  AW_OPEN_REQUEST_EXISTS: ['يوجد طلب مفتوح لهذا الأمر. أضف الزيادة كطلب مرتبط بعد السداد.', 'An open request exists for this order.'],
  AW_PARENT_NOT_PAID: ['الزيادة تُرفع بعد سداد الطلب الأصلي.', 'An increase needs a paid original request.'],
  AW_DISCOUNT_EXCEEDS_LINE: ['الخصم أكبر من قيمة البند.', 'The discount exceeds the line value.'],
  AW_SHORTFALL_REASON_REQUIRED: ['اكتب سبب النقص لكل بند لم يُنفَّذ كاملًا.', 'Give a reason for each shortfall.'],
  AW_EXECUTED_CANNOT_CANCEL: ['لا يمكن الإلغاء الكامل بعد تسجيل التنفيذ.', 'Full cancellation is not possible after execution.'],
  AW_EXTERNAL_INVOICE_REQUIRED: ['سجّل مرجع الفاتورة الخارجية أولًا.', 'Record the external invoice reference first.'],
  AW_EXTERNAL_INVOICE_TOTAL_MISMATCH: ['مراجع الفواتير والإشعارات لا تساوي المبلغ النهائي.', 'Invoice references do not equal the final amount.'],
  AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH: ['مبلغ المرجع لا يطابق المبلغ المطلوب.', 'The reference amount does not match.'],
  AW_REFUND_PENDING: ['يوجد رد لم يُنفَّذ بعد.', 'A refund is still pending.'],
  AW_INVOICE_UNPAID: ['الفاتورة لم تُسدَّد بالكامل.', 'The invoice is not fully paid.'],
  AW_QUANTITY_ALREADY_CORRECTED: ['هذه الكمية صُحّحت من قبل.', 'This quantity was already corrected.'],
  FIN_ALLOCATION_PARTIAL_INVOICE: ['تُسدَّد الفاتورة بكامل مستحقها فقط.', 'Allocate the full due of each invoice.'],
  FIN_ALLOCATION_UNBALANCED: ['مجموع المصادر لا يساوي مجموع الفواتير.', 'Sources and invoices do not balance.'],
  FIN_ALLOCATION_EXCEEDS_SOURCE: ['المبلغ يتجاوز الرصيد المتاح للتحويل.', 'The amount exceeds the available balance.'],
  FIN_REMITTANCE_AMOUNT_MISMATCH: ['مبلغ التحويل لا يساوي عهدة طلب واحد؛ التحويل المجمّع لا يُطابق.', 'The transfer does not equal one request; combined transfers are not matched.'],
  FIN_BATCH_TOTAL_MISMATCH: ['مبلغ التحويل لا يساوي مجموع الدفعة.', 'The transfer does not equal the batch total.'],
  FIN_SECOND_CONFIRMATION_REQUIRED: ['يؤكد التحويل محاسب آخر غير منشئ الدفعة.', 'Another accountant must confirm.'],
  FIN_OWNER_CONFIRMATION_REQUIRED: ['يتطلب هذا المبلغ تأكيد مالك النظام.', 'The system owner must confirm this amount.'],
  FIN_PAYABLE_IN_DRAFT_BATCH: ['المستحق داخل دفعة صرف مسودة. ألغِ الدفعة أولًا.', 'The payable is in a draft batch.'],
  FIN_OWNER_REQUIRED: ['هذا الإجراء لمالك النظام فقط.', 'System owner only.'],
  AW_V2_DISABLED: ['المسار الجديد للأعمال الإضافية غير مفعّل.', 'The new additional works flow is off.'],
  FINANCE_DISABLED: ['شاشات المحاسبة غير مفعّلة.', 'Accounting screens are off.'],
  ADDITIONAL_WORKS_LEGACY_READ_ONLY: ['المسار القديم للقراءة فقط. استخدم المسار الجديد.', 'The old flow is read-only.'],
});
const pick = (pair, lang) => (pair ? pair[lang === 'ar' ? 0 : 1] : '');
export const awV2Status = (status, lang) => pick(AW_V2_STATUSES[status], lang) || status;
export const awV2NextAction = (action, lang) => pick(NEXT[action], lang) || action;
export function awV2Message(error, lang) {
  const code = error?.response?.data?.code || error?.code || '';
  return pick(MESSAGES[code], lang) || (lang === 'ar' ? 'تعذر إكمال العملية. أعد المحاولة؛ لن تتكرر العملية.' : 'The action did not complete. Retry; it will not run twice.');
}
```

```js
// frontend/src/repositories/awV2Repository.js
import api from '../services/api';

const data = (request) => request.then((response) => response.data);
const id = (value) => encodeURIComponent(String(value).replace(/^ORD-/i, ''));
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
export const newCommandKey = () => window.crypto.randomUUID();
async function download(path, filename) {
  const response = await api.get(path, { responseType: 'blob' });
  const url = URL.createObjectURL(response.data);
  try { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
const repository = {
  status: () => data(api.get('/aw/status')),
  quoteContext: (orderId) => data(api.get(`/technician/orders/${id(orderId)}/aw-quote-context`)),
  submit: (orderId, body, key) => data(api.post(`/technician/orders/${id(orderId)}/aw-requests`, body, withKey(key))),
  listTechnician: (cursor) => data(api.get('/technician/aw-requests', { params: cursor ? { cursor } : {} })),
  getTechnician: (requestId) => data(api.get(`/technician/aw-requests/${id(requestId)}`)),
  confirm: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/customer-confirmation`, body, withKey(key))),
  collect: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/collections`, body, withKey(key))),
  reportExecution: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/execution-report`, body, withKey(key))),
  requestCancellation: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/cancellation-request`, body, withKey(key))),
  uploadRefundProof: (refundId, file, expectedVersion, key) => {
    const form = new FormData(); form.append('file', file); form.append('expectedVersion', String(expectedVersion));
    return data(api.post(`/technician/aw-refunds/${id(refundId)}/proof`, form, { headers: { 'Content-Type': undefined, 'Idempotency-Key': key } }));
  },
  custody: () => data(api.get('/technician/aw-custody')),
  downloadReceipt: (requestId) => download(`/technician/aw-requests/${id(requestId)}/receipt`, `aw-receipt-${id(requestId)}.pdf`),
  listAccounting: (queue, cursor) => data(api.get('/accounting/aw-requests', { params: { queue, ...(cursor ? { cursor } : {}) } })),
  counts: () => data(api.get('/accounting/aw-requests/counts')),
  getAccounting: (requestId) => data(api.get(`/accounting/aw-requests/${id(requestId)}`)),
  decidePricing: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/pricing-decision`, body, withKey(key))),
  assignBuyer: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/buyer`, body, withKey(key))),
  companyApproval: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/company-approval`, body, withKey(key))),
  executionReview: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/execution-review`, body, withKey(key))),
  cancel: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/cancel`, body, withKey(key))),
  correction: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/quantity-corrections`, body, withKey(key))),
  externalInvoice: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/external-invoices`, body, withKey(key))),
  close: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/close`, body, withKey(key))),
  directTransfer: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/direct-transfer`, body, withKey(key))),
  orderSummary: (orderId) => data(api.get(`/operations/orders/${id(orderId)}/aw-summary`)),
};
export default repository;
```

```js
// frontend/src/repositories/financeRepository.js
import api from '../services/api';

const data = (request) => request.then((response) => response.data);
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
const clean = (params) => Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
const repository = {
  customers: (q, cursor) => data(api.get('/accounting/customer-accounts', { params: clean({ q, cursor }) })),
  createCustomer: (payload, key) => data(api.post('/accounting/customer-accounts', { payload }, withKey(key))),
  updateCustomer: (accountId, expectedVersion, payload, key) => data(api.put(`/accounting/customer-accounts/${accountId}`, { expectedVersion, payload }, withKey(key))),
  saveBranch: (accountId, body, key) => data(api.post(`/accounting/customer-accounts/${accountId}/branches`, body, withKey(key))),
  statement: (accountId, branchId) => data(api.get(`/accounting/customer-accounts/${accountId}/statement`, { params: clean({ branchId }) })),
  openInvoices: (accountId) => data(api.get(`/accounting/customer-accounts/${accountId}/open-invoices`)),
  bankList: (params) => data(api.get('/accounting/bank-transactions', { params: clean(params) })),
  bankCreate: (body, key) => data(api.post('/accounting/bank-transactions', body, withKey(key))),
  remittanceCandidates: (bankId) => data(api.get(`/accounting/bank-transactions/${bankId}/remittance-candidates`)),
  matchRemittance: (body, key) => data(api.post('/accounting/contractor-remittances', body, withKey(key))),
  allocate: (body, key) => data(api.post('/accounting/allocations', body, withKey(key))),
  refunds: (status, cursor) => data(api.get('/accounting/aw-refunds', { params: clean({ status, cursor }) })),
  verifyRefund: (refundId, body, key) => data(api.post(`/accounting/aw-refunds/${refundId}/verify`, body, withKey(key))),
  executeRefund: (refundId, body, key) => data(api.post(`/accounting/aw-refunds/${refundId}/execute`, body, withKey(key))),
  creditRefund: (body, key) => data(api.post('/accounting/credit-refunds', body, withKey(key))),
  payables: (params) => data(api.get('/accounting/contractor-payables', { params: clean(params) })),
  batches: (status, cursor) => data(api.get('/accounting/payout-batches', { params: clean({ status, cursor }) })),
  createBatch: (body, key) => data(api.post('/accounting/payout-batches', body, withKey(key))),
  transferBatch: (batchId, body, key) => data(api.post(`/accounting/payout-batches/${batchId}/transfer`, body, withKey(key))),
  cancelBatch: (batchId, body, key) => data(api.post(`/accounting/payout-batches/${batchId}/cancel`, body, withKey(key))),
  receivables: (params) => data(api.get('/accounting/contractor-receivables', { params: clean(params) })),
  offsetReceivable: (receivableId, body, key) => data(api.post(`/accounting/contractor-receivables/${receivableId}/offsets`, body, withKey(key))),
  contractorStatement: (contractorId) => data(api.get(`/accounting/contractors/${contractorId}/statement`)),
  uploadEvidence: (purpose, file, key) => {
    const form = new FormData(); form.append('file', file);
    return data(api.post('/accounting/finance-files', form, { params: { purpose }, headers: { 'Content-Type': undefined, 'Idempotency-Key': key } }));
  },
  fileUrl: async (fileId) => URL.createObjectURL((await api.get(`/accounting/finance-files/${fileId}`, { responseType: 'blob' })).data),
  report: (name, params) => data(api.get(`/accounting/aw-reports/${name}`, { params: clean(params) })),
  downloadReport: async (name, params) => {
    const response = await api.get(`/accounting/aw-reports/${name}.xlsx`, { params: clean(params), responseType: 'blob' });
    const url = URL.createObjectURL(response.data);
    try { const a = document.createElement('a'); a.href = url; a.download = `${name}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); }
    finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
  },
  supplierProfile: () => data(api.get('/admin/finance/supplier-profile')),
  saveSupplierProfile: (body, key) => data(api.post('/admin/finance/supplier-profile', body, withKey(key))),
  settings: () => data(api.get('/admin/finance/settings')),
  saveSettings: (body, key) => data(api.post('/admin/finance/settings', body, withKey(key))),
};
export default repository;
```

```js
// frontend/src/hooks/useAwStatus.js
import { useEffect, useState } from 'react';
import repository from '../repositories/awV2Repository';

const OFF = { awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false };
export default function useAwStatus() {
  const [state, setState] = useState({ loading: true, ...OFF });
  useEffect(() => {
    let active = true;
    repository.status().then((flags) => { if (active) setState({ loading: false, ...OFF, ...flags }); })
      .catch(() => { if (active) setState({ loading: false, ...OFF }); });
    return () => { active = false; };
  }, []);
  return state;
}
```

- [ ] **Step 4: Run the tests** — same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/repositories/awV2Repository.js frontend/src/repositories/financeRepository.js frontend/src/utils/awMoneyText.js frontend/src/utils/awV2.js frontend/src/hooks/useAwStatus.js frontend/src/utils/awMoneyText.test.js frontend/src/utils/awV2.test.js frontend/src/repositories/awV2Repository.test.js
git commit -m "feat(aw-finance-ui): API clients, BigInt money text helpers, Arabic texts and status hook

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 27: Technician request form (catalog price read-only, discount request, custom item)

**Files:**
- Create: `frontend/src/components/awV2/AwRequestForm.jsx`, `frontend/src/components/awV2/AwV2.css`, `frontend/src/components/awV2/AwRequestForm.test.jsx`

**Interfaces:**
- Consumes: `awV2Repository.quoteContext`, `.submit`, `newCommandKey`; `formatSar`, `awV2Message`.
- Produces: `<AwRequestForm orderId lang parentRequestId? onSubmitted(result) />`.

- [ ] **Step 1: Write the failing test**

```jsx
// frontend/src/components/awV2/AwRequestForm.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AwRequestForm from './AwRequestForm';
import repository from '../../repositories/awV2Repository';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'key-1', default: { quoteContext: jest.fn(), submit: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const setValue = (element, value) => act(() => {
  const proto = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
beforeEach(() => {
  repository.quoteContext.mockResolvedValue({ catalogVersion: 3, vatRate: '0.1500', items: [
    { id: 4, labelAr: 'تمديد نحاس', unitAr: 'متر', unitPrice: '10.00', quantityKind: 'decimal', maxQuantity: '50.00' }], requests: [] });
  repository.submit.mockResolvedValue({ id: 9, status: 'pricing_pending', nextAction: 'await_decision', replayed: false });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('list price is read-only; a discount needs a reason; custom lines have no price; strings are sent', async () => {
  const onSubmitted = jest.fn();
  await act(async () => { root.render(<AwRequestForm orderId="41" lang="ar" onSubmitted={onSubmitted} />); await flush(); });
  expect(container.querySelector('input[name="unitPrice"]')).toBeNull();
  expect(container.textContent).toContain('اختر بندًا لعرض سعره');
  setValue(container.querySelector('select[name="catalogItemId"]'), '4');
  expect(container.textContent).toContain('10.00 ر.س');
  setValue(container.querySelector('input[name="quantity"]'), '10');
  await act(async () => container.querySelector('button[data-action="toggle-discount"]').click());
  setValue(container.querySelector('input[name="discountRequested"]'), '10.00');
  await act(async () => container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(repository.submit).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]').textContent).toContain('سبب');
  setValue(container.querySelector('textarea[name="discountReason"]'), 'عميل دائم');
  await act(async () => container.querySelector('button[data-action="add-custom"]').click());
  expect(container.querySelector('[data-line="custom"] input[name="unitPrice"]')).toBeNull();
  setValue(container.querySelector('[data-line="custom"] input[name="labelAr"]'), 'فك مكيف قديم');
  setValue(container.querySelector('[data-line="custom"] input[name="unitAr"]'), 'قطعة');
  setValue(container.querySelector('[data-line="custom"] input[name="quantity"]'), '1');
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(repository.submit).toHaveBeenCalledWith('41', { buyerKind: 'individual', lines: [
    { catalogItemId: 4, quantity: '10', discountRequested: '10.00', discountReason: 'عميل دائم' },
    { labelAr: 'فك مكيف قديم', unitAr: 'قطعة', quantity: '1' }] }, 'key-1');
  expect(onSubmitted).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/components/awV2/AwRequestForm.test.jsx` — Expected: FAIL.

- [ ] **Step 3: Implement the form**

```jsx
// frontend/src/components/awV2/AwRequestForm.jsx
import React, { useEffect, useRef, useState } from 'react';
import repository, { newCommandKey } from '../../repositories/awV2Repository';
import { formatSar, isMoneyText } from '../../utils/awMoneyText';
import { awV2Message } from '../../utils/awV2';
import './AwV2.css';

const QUANTITY = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;
const emptyList = () => ({ kind: 'list', catalogItemId: '', quantity: '', discountOpen: false, discountRequested: '', discountReason: '' });
const emptyCustom = () => ({ kind: 'custom', labelAr: '', unitAr: '', quantity: '' });

export default function AwRequestForm({ orderId, lang, parentRequestId = null, onSubmitted }) {
  const ar = lang === 'ar';
  const [context, setContext] = useState(null);
  const [buyerKind, setBuyerKind] = useState('individual');
  const [lines, setLines] = useState([emptyList()]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const key = useRef(null);
  useEffect(() => { repository.quoteContext(orderId).then(setContext).catch((e) => setError(awV2Message(e, lang))); }, [orderId, lang]);
  const update = (index, patch) => { key.current = null; setLines((all) => all.map((line, i) => (i === index ? { ...line, ...patch } : line))); };
  const items = context?.items || [];

  function validate() {
    if (!lines.length || lines.length > 20) return ar ? 'أضف بندًا واحدًا على الأقل.' : 'Add at least one line.';
    for (const line of lines) {
      if (!QUANTITY.test(line.quantity) || line.quantity === '0') return ar ? 'الكمية غير صحيحة.' : 'Invalid quantity.';
      if (line.kind === 'list' && !line.catalogItemId) return ar ? 'اختر البند من قائمة الأسعار.' : 'Choose a catalog item.';
      if (line.kind === 'list' && line.discountOpen && (!isMoneyText(line.discountRequested) || !line.discountReason.trim())) {
        return ar ? 'اكتب مبلغ الخصم بالريال (مثل 10.00) وسبب الخصم.' : 'Enter the discount (e.g. 10.00) and its reason.';
      }
      if (line.kind === 'custom' && (!line.labelAr.trim() || !line.unitAr.trim())) return ar ? 'اكتب وصف العمل ووحدته.' : 'Describe the work and unit.';
    }
    return '';
  }
  const body = () => ({ buyerKind, ...(parentRequestId ? { parentRequestId } : {}), lines: lines.map((line) => (line.kind === 'list'
    ? { catalogItemId: Number(line.catalogItemId), quantity: line.quantity,
      ...(line.discountOpen && line.discountRequested !== '0.00' ? { discountRequested: line.discountRequested, discountReason: line.discountReason.trim() } : {}) }
    : { labelAr: line.labelAr.trim(), unitAr: line.unitAr.trim(), quantity: line.quantity })) });

  async function submit(event) {
    event.preventDefault();
    const problem = validate(); setError(problem);
    if (problem || busy) return;
    key.current = key.current || newCommandKey();
    setBusy(true);
    try { onSubmitted?.(await repository.submit(orderId, body(), key.current)); key.current = null; }
    catch (e) { setError(awV2Message(e, lang)); }
    finally { setBusy(false); }
  }

  return <form className="aw2-form" onSubmit={submit} noValidate>
    <fieldset className="aw2-buyer"><legend>{ar ? 'المشتري' : 'Buyer'}</legend>
      {['individual', 'company'].map((kind) => <label key={kind}><input type="radio" name="buyerKind" value={kind} checked={buyerKind === kind}
        onChange={() => { key.current = null; setBuyerKind(kind); }} />{kind === 'individual' ? (ar ? 'فرد' : 'Individual') : (ar ? 'شركة أو مؤسسة' : 'Company')}</label>)}
    </fieldset>
    {lines.map((line, index) => line.kind === 'list'
      ? <section className="aw2-line" data-line="list" key={index}>
        <label>{ar ? 'البند' : 'Item'}<select name="catalogItemId" value={line.catalogItemId} onChange={(e) => update(index, { catalogItemId: e.target.value })}>
          <option value="">{ar ? 'اختر' : 'Choose'}</option>
          {items.map((item) => <option key={item.id} value={item.id}>{ar ? item.labelAr : (item.labelEn || item.labelAr)}</option>)}
        </select></label>
        <p className="aw2-price">{ar ? 'سعر القائمة قبل الضريبة' : 'List price excl. VAT'}: <span className="aw2-amount">
          {(() => { const chosen = items.find((item) => String(item.id) === String(line.catalogItemId));
            return chosen ? formatSar(chosen.unitPrice, lang) : (ar ? 'اختر بندًا لعرض سعره' : 'Choose an item to see its price'); })()}</span></p>
        <label>{ar ? 'الكمية' : 'Quantity'}<input name="quantity" inputMode="decimal" value={line.quantity} onChange={(e) => update(index, { quantity: e.target.value.trim() })} /></label>
        <button type="button" className="btn-light" data-action="toggle-discount" onClick={() => update(index, { discountOpen: !line.discountOpen })}>
          {ar ? 'طلب خصم' : 'Request a discount'}</button>
        {line.discountOpen ? <div className="aw2-discount">
          <label>{ar ? 'الخصم بالريال قبل الضريبة' : 'Discount (SAR, excl. VAT)'}<input name="discountRequested" inputMode="decimal" placeholder="10.00"
            value={line.discountRequested} onChange={(e) => update(index, { discountRequested: e.target.value.trim() })} /></label>
          <label>{ar ? 'سبب الخصم' : 'Reason'}<textarea name="discountReason" maxLength={500} value={line.discountReason}
            onChange={(e) => update(index, { discountReason: e.target.value })} /></label>
          <p className="muted">{ar ? 'يتوقف التحصيل حتى يقرر المحاسب.' : 'Collection waits for the accountant.'}</p>
        </div> : null}
      </section>
      : <section className="aw2-line" data-line="custom" key={index}>
        <label>{ar ? 'وصف العمل غير المدرج' : 'Unlisted work'}<input name="labelAr" maxLength={300} value={line.labelAr} onChange={(e) => update(index, { labelAr: e.target.value })} /></label>
        <label>{ar ? 'الوحدة' : 'Unit'}<input name="unitAr" maxLength={60} value={line.unitAr} onChange={(e) => update(index, { unitAr: e.target.value })} /></label>
        <label>{ar ? 'الكمية' : 'Quantity'}<input name="quantity" inputMode="decimal" value={line.quantity} onChange={(e) => update(index, { quantity: e.target.value.trim() })} /></label>
        <p className="muted">{ar ? 'يحدد المحاسب السعر، ثم تؤكد موافقة العميل.' : 'The accountant sets the price; then confirm the customer accepted it.'}</p>
      </section>)}
    <div className="aw2-actions">
      <button type="button" className="btn-light" data-action="add-list" onClick={() => setLines((all) => [...all, emptyList()])} disabled={lines.length >= 20}>{ar ? 'إضافة بند من القائمة' : 'Add catalog line'}</button>
      <button type="button" className="btn-light" data-action="add-custom" onClick={() => setLines((all) => [...all, emptyCustom()])} disabled={lines.length >= 20}>{ar ? 'إضافة عمل غير مدرج' : 'Add unlisted work'}</button>
    </div>
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    <button className="btn-primary" type="submit" disabled={busy || !context}>{busy ? (ar ? 'جارٍ الإرسال...' : 'Sending...') : (ar ? 'إرسال الطلب' : 'Submit request')}</button>
  </form>;
}
```

```css
/* frontend/src/components/awV2/AwV2.css — tokens only (styles/tokens.css); smallest text var(--text-xs) */
.aw2-form { display: grid; gap: var(--space-3); }
.aw2-line { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-3); background: var(--surface); display: grid; gap: var(--space-2); }
.aw2-buyer { display: flex; gap: var(--space-4); border: 0; padding: 0; }
.aw2-price, .aw2-amount { font-variant-numeric: tabular-nums; }
.aw2-amount { font-weight: 700; color: var(--fg); }
.aw2-discount { display: grid; gap: var(--space-2); border-inline-start: 3px solid var(--sec-accent); padding-inline-start: var(--space-2); }
.aw2-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.aw2-card { border: 1px solid var(--line); border-inline-start: 4px solid var(--sec-accent); border-radius: var(--radius); padding: var(--space-4); background: var(--surface); display: grid; gap: var(--space-3); }
.aw2-due { font-size: var(--text-2xl); font-weight: 800; font-variant-numeric: tabular-nums; color: var(--fg); }
.aw2-state-ok { color: var(--ok-fg); background: var(--ok-bg); }
.aw2-state-warn { color: var(--warn-fg); background: var(--warn-bg); }
.aw2-state-bad { color: var(--bad-fg); background: var(--bad-bg); }
.aw2-state-info { color: var(--info-fg); background: var(--info-bg); }
.aw2-badge { display: inline-block; padding: 2px var(--space-2); border-radius: var(--radius-pill); font-size: var(--text-xs); }
.aw2-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.aw2-table th, .aw2-table td { border-bottom: 1px solid var(--line); padding: var(--space-1) var(--space-2); text-align: start; }
```

All token names above exist in `frontend/src/styles/tokens.css` at `7e37421d` (`--space-1..8`, `--radius`, `--radius-pill`, `--text-xs`, `--text-2xl`, `--ok-*`, `--warn-*`, `--bad-*`, `--info-*`, `--sec-accent`).

- [ ] **Step 4: Run** — test command from Step 2, plus `src/styles/visualGuard.test.js`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/awV2/AwRequestForm.jsx frontend/src/components/awV2/AwV2.css frontend/src/components/awV2/AwRequestForm.test.jsx
git commit -m "feat(aw-finance-ui): technician request form with read-only list price and discount request

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 28: Next-action card and request detail for the technician

**Files:**
- Create: `frontend/src/components/awV2/AwNextActionCard.jsx`, `frontend/src/components/awV2/AwRequestDetail.jsx`, `frontend/src/components/awV2/AwNextActionCard.test.jsx`

**Interfaces:**
- Consumes: `awV2Repository.getTechnician, confirm, collect, reportExecution, requestCancellation, uploadRefundProof, downloadReceipt`, `newCommandKey`; `formatSar`, `awV2Status`, `awV2NextAction`, `awV2Message`.
- Produces: `<AwNextActionCard request lang onChanged(updated) />` (exactly one action per `nextAction`); `<AwRequestDetail requestId lang onBack />` (lines with original price, discount, net, VAT, total; status; receipt download when `receipt` exists; cancellation request).

- [ ] **Step 1: Write the failing test**

```jsx
// frontend/src/components/awV2/AwNextActionCard.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AwNextActionCard from './AwNextActionCard';
import repository from '../../repositories/awV2Repository';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'key-9',
  default: { collect: jest.fn(), confirm: jest.fn(), reportExecution: jest.fn(), uploadRefundProof: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const render = async (request) => act(async () => { root.render(<AwNextActionCard request={request} lang="ar" onChanged={jest.fn()} />); await flush(); });
beforeEach(() => { jest.clearAllMocks(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('waiting for a decision hides the collection button', async () => {
  await render({ id: 1, version: 2, status: 'pricing_pending', nextAction: 'await_decision', grossTotal: '115.00', lines: [] });
  expect(container.textContent).toContain('بانتظار قرار المحاسب');
  expect(container.querySelector('button[data-action="collect"]')).toBeNull();
});

test('collection sends exactly the server amount as text with the same key on retry', async () => {
  repository.collect.mockRejectedValueOnce({ response: { data: { code: 'NETWORK' } } }).mockResolvedValueOnce({ id: 1, status: 'ready_to_execute' });
  await render({ id: 1, version: 3, status: 'awaiting_payment', nextAction: 'collect_after_decision', grossTotal: '103.50', lines: [] });
  expect(container.querySelector('.aw2-due').textContent).toBe('103.50 ر.س');
  expect(container.querySelector('input[name="amount"]')).toBeNull();
  await act(async () => { container.querySelector('button[data-action="collect"]').click(); await flush(); });
  await act(async () => { container.querySelector('button[data-action="collect"]').click(); await flush(); });
  expect(repository.collect).toHaveBeenCalledTimes(2);
  for (const call of repository.collect.mock.calls) {
    expect(call[0]).toBe(1); expect(call[1].amount).toBe('103.50'); expect(call[1].expectedVersion).toBe(3); expect(call[2]).toBe('key-9');
  }
});

test('execution report requires a reason for each shortfall', async () => {
  await render({ id: 1, version: 4, status: 'ready_to_execute', nextAction: 'report_execution', grossTotal: '103.50',
    lines: [{ id: 11, lineNo: 1, labelAr: 'تمديد نحاس', unitAr: 'متر', orderedQuantity: '10' }] });
  const qty = container.querySelector('input[name="executed-11"]');
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(qty, '7'); qty.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { container.querySelector('button[data-action="report"]').click(); await flush(); });
  expect(repository.reportExecution).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]').textContent).toContain('سبب');
});
```

- [ ] **Step 2: Run to verify it fails** — `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/components/awV2/AwNextActionCard.test.jsx` → FAIL.

- [ ] **Step 3: Implement the card**

```jsx
// frontend/src/components/awV2/AwNextActionCard.jsx
import React, { useRef, useState } from 'react';
import repository, { newCommandKey } from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2NextAction } from '../../utils/awV2';
import './AwV2.css';

const QUANTITY = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;
// One key per intended action: a retry after a network error reuses it, so the server never records twice.
function useCommand(lang, onChanged) {
  const key = useRef(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const run = async (fn) => {
    if (busy) return;
    key.current = key.current || newCommandKey(); setBusy(true); setError('');
    try { const result = await fn(key.current); key.current = null; onChanged?.(result); }
    catch (e) { setError(awV2Message(e, lang)); }
    finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

export default function AwNextActionCard({ request, lang, onChanged }) {
  const ar = lang === 'ar';
  const { busy, error, setError, run } = useCommand(lang, onChanged);
  const [executed, setExecuted] = useState({}); const [reasons, setReasons] = useState({});
  const [proof, setProof] = useState(null);
  const action = request.nextAction;
  const refund = (request.refunds || []).find((r) => r.payer === 'contractor' && r.status === 'approved');
  const title = <h3>{awV2NextAction(action, lang)}</h3>;

  if (action === 'collect_full' || action === 'collect_after_decision') {
    return <section className="aw2-card" data-next-action={action}>{title}
      <p>{ar ? 'المبلغ المطلوب من العميل شامل الضريبة' : 'Amount due from the customer incl. VAT'}</p>
      <p className="aw2-due">{formatSar(request.grossTotal, lang)}</p>
      <button type="button" className="btn-primary" data-action="collect" disabled={busy}
        onClick={() => run((key) => repository.collect(request.id, { expectedVersion: request.version, amount: request.grossTotal, receivedAt: new Date().toISOString() }, key))}>
        {ar ? `استلمت ${formatSar(request.grossTotal, lang)} كاملة` : `I received ${formatSar(request.grossTotal, lang)} in full`}</button>
      {error ? <p role="alert" className="form-error">{error}</p> : null}
    </section>;
  }
  if (action === 'confirm_customer_price') {
    return <section className="aw2-card" data-next-action={action}>{title}
      <p className="aw2-due">{formatSar(request.grossTotal, lang)}</p>
      <button type="button" className="btn-primary" data-action="confirm" disabled={busy}
        onClick={() => run((key) => repository.confirm(request.id, { expectedVersion: request.version }, key))}>{ar ? 'وافق العميل على السعر' : 'Customer accepted the price'}</button>
      {error ? <p role="alert" className="form-error">{error}</p> : null}
    </section>;
  }
  if (action === 'report_execution') {
    const submit = () => {
      const lines = [];
      for (const line of request.lines || []) {
        const value = executed[line.id] ?? line.orderedQuantity;
        if (!QUANTITY.test(value)) { setError(ar ? 'الكمية المنفذة غير صحيحة.' : 'Invalid executed quantity.'); return; }
        const short = value !== line.orderedQuantity;
        if (short && !String(reasons[line.id] || '').trim()) { setError(ar ? 'اكتب سبب النقص لكل بند لم يُنفَّذ كاملًا.' : 'Give a reason for each shortfall.'); return; }
        lines.push({ lineId: line.id, executedQuantity: value, ...(short ? { shortfallReason: reasons[line.id].trim() } : {}) });
      }
      run((key) => repository.reportExecution(request.id, { expectedVersion: request.version, lines }, key));
    };
    return <section className="aw2-card" data-next-action={action}>{title}
      <table className="aw2-table"><thead><tr><th>{ar ? 'البند' : 'Item'}</th><th>{ar ? 'المطلوب' : 'Ordered'}</th><th>{ar ? 'المنفذ' : 'Executed'}</th><th>{ar ? 'سبب النقص' : 'Shortfall reason'}</th></tr></thead>
        <tbody>{(request.lines || []).map((line) => <tr key={line.id}><td>{line.labelAr} ({line.unitAr})</td><td>{line.orderedQuantity}</td>
          <td><input name={`executed-${line.id}`} inputMode="decimal" defaultValue={line.orderedQuantity} onInput={(e) => setExecuted((s) => ({ ...s, [line.id]: e.target.value.trim() }))} /></td>
          <td><input name={`reason-${line.id}`} maxLength={500} onInput={(e) => setReasons((s) => ({ ...s, [line.id]: e.target.value }))} /></td></tr>)}</tbody></table>
      <button type="button" className="btn-primary" data-action="report" disabled={busy} onClick={submit}>{ar ? 'إرسال الكميات المنفذة' : 'Send executed quantities'}</button>
      {error ? <p role="alert" className="form-error">{error}</p> : null}
    </section>;
  }
  if (action === 'record_refund_proof' && refund) {
    return <section className="aw2-card aw2-state-warn" data-next-action={action}>{title}
      <p>{ar ? 'ردّ للعميل مبلغ' : 'Refund to the customer'} <strong className="aw2-amount">{formatSar(refund.amount, lang)}</strong></p>
      <input type="file" name="proof" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setProof(e.target.files?.[0] || null)} />
      <button type="button" className="btn-primary" data-action="refund-proof" disabled={busy || !proof}
        onClick={() => run((key) => repository.uploadRefundProof(refund.id, proof, refund.version, key))}>{ar ? 'رفع إثبات الرد' : 'Upload refund proof'}</button>
      {error ? <p role="alert" className="form-error">{error}</p> : null}
    </section>;
  }
  return <section className="aw2-card aw2-state-info" data-next-action={action}>{title}</section>;
}
```

- [ ] **Step 4: Implement the detail view**

```jsx
// frontend/src/components/awV2/AwRequestDetail.jsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository, { newCommandKey } from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';
import AwNextActionCard from './AwNextActionCard';

export default function AwRequestDetail({ requestId, lang, onBack }) {
  const ar = lang === 'ar';
  const [request, setRequest] = useState(null); const [error, setError] = useState('');
  const [reason, setReason] = useState(''); const cancelKey = useRef(null);
  const load = useCallback(() => repository.getTechnician(requestId).then(setRequest).catch((e) => setError(awV2Message(e, lang))), [requestId, lang]);
  useEffect(() => { load(); }, [load]);
  if (!request) return <p role={error ? 'alert' : 'status'}>{error || (ar ? 'جارٍ التحميل...' : 'Loading...')}</p>;
  const canCancel = ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'ready_to_execute'].includes(request.status)
    && !request.cancellationRequestedAt;
  const cancel = async () => {
    if (reason.trim().length < 3) { setError(ar ? 'اكتب سبب الإلغاء.' : 'Give a reason.'); return; }
    cancelKey.current = cancelKey.current || newCommandKey();
    try { setRequest(await repository.requestCancellation(request.id, { expectedVersion: request.version, reason: reason.trim() }, cancelKey.current)); cancelKey.current = null; setError(''); }
    catch (e) { setError(awV2Message(e, lang)); if (e?.response?.data?.code === 'AW_VERSION_CONFLICT') load(); }
  };
  return <article className="panel aw2-detail">
    <button type="button" className="btn-light" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>
    <h2>{request.requestNumber} · <span className="aw2-badge aw2-state-info">{awV2Status(request.status, lang)}</span></h2>
    <AwNextActionCard request={request} lang={lang} onChanged={() => load()} />
    <table className="aw2-table"><thead><tr><th>{ar ? 'البند' : 'Item'}</th><th>{ar ? 'الكمية' : 'Qty'}</th><th>{ar ? 'السعر الأصلي' : 'Original price'}</th>
      <th>{ar ? 'الخصم' : 'Discount'}</th><th>{ar ? 'الصافي' : 'Net'}</th><th>{ar ? 'الضريبة' : 'VAT'}</th><th>{ar ? 'الإجمالي' : 'Total'}</th></tr></thead>
      <tbody>{request.lines.map((line) => <tr key={line.id}><td>{line.labelAr}</td><td>{line.orderedQuantity}</td>
        <td>{line.listUnitPrice || line.customUnitPrice || (ar ? 'بانتظار التسعير' : 'Awaiting price')}</td>
        <td>{line.discountStatus === 'pending' ? `${line.discountRequested} (${ar ? 'مطلوب' : 'requested'})` : line.discountApproved}</td>
        <td>{line.lineNet}</td><td>{line.lineVat}</td><td>{line.lineGross}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={6}>{ar ? 'المستحق شامل الضريبة' : 'Due incl. VAT'}</th><th>{formatSar(request.grossTotal, lang)}</th></tr></tfoot></table>
    {request.receipt ? <button type="button" className="btn-light" onClick={() => repository.downloadReceipt(request.id).catch((e) => setError(awV2Message(e, lang)))}>
      {ar ? 'تنزيل إيصال الاستلام' : 'Download payment receipt'}</button> : null}
    {canCancel ? <section className="aw2-cancel"><label>{ar ? 'سبب الإلغاء' : 'Cancellation reason'}<textarea maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" className="btn-light" onClick={cancel}>{request.status === 'ready_to_execute' ? (ar ? 'طلب إلغاء من المحاسب' : 'Ask the accountant to cancel') : (ar ? 'إلغاء الطلب' : 'Cancel request')}</button></section> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </article>;
}
```

- [ ] **Step 5: Run** — card test + `src/styles/visualGuard.test.js` → PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/awV2/AwNextActionCard.jsx frontend/src/components/awV2/AwRequestDetail.jsx frontend/src/components/awV2/AwNextActionCard.test.jsx
git commit -m "feat(aw-finance-ui): technician next-action card and request detail

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 29: Technician wiring, custody panel, workspace guides and the PR 4 gate

**Files:**
- Create: `frontend/src/components/awV2/AwCustodyPanel.jsx`, `frontend/src/pages/TechnicianAdditionalWorks.v2.test.jsx`
- Modify: `frontend/src/pages/TechnicianAdditionalWorks.jsx` (top of the default export, line 30), `frontend/src/data/workspaceGuides.js:933-960` (technician additional-works guide text)

**Interfaces:**
- Consumes: `useAwStatus`, Tasks 27–28 components, `awV2Repository.listTechnician`, `.custody`.
- Produces: `TechnicianAdditionalWorks` renders `<TechnicianAwV2 view orderId lang />` when `awHttp` is true; otherwise the existing November page. `view="create"` shows `AwRequestForm` (with `parentRequestId` when the order's root request is paid — read from `quoteContext.requests`), `view="list"` shows the list, the selected `AwRequestDetail`, and `AwCustodyPanel` for top-level team managers.

- [ ] **Step 1: Write the failing page test**

```jsx
// frontend/src/pages/TechnicianAdditionalWorks.v2.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import TechnicianAdditionalWorks from './TechnicianAdditionalWorks';
import useAwStatus from '../hooks/useAwStatus';
import repository from '../repositories/awV2Repository';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k', default: {
  listTechnician: jest.fn(), getTechnician: jest.fn(), quoteContext: jest.fn(), submit: jest.fn(), custody: jest.fn() } }));
// The legacy page calls listTechnician, getTechnician, photoUrl, download (TechnicianAdditionalWorks.jsx:18-76) and
// coreRepository.technicians.getOrderById (line 58); AdditionalWorkForm calls catalog (line 31).
const mockLegacyList = jest.fn().mockResolvedValue({ items: [], nextCursor: null });
jest.mock('../repositories/additionalWorksRepository', () => ({ __esModule: true, default: {
  listTechnician: (...args) => mockLegacyList(...args), getTechnician: jest.fn(), photoUrl: jest.fn(), download: jest.fn(),
  catalog: jest.fn().mockResolvedValue({ items: [] }) } }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { technicians: { getOrderById: jest.fn().mockResolvedValue(null) } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('v2 list renders when the flag is on', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, awWrites: true });
  repository.listTechnician.mockResolvedValue({ items: [{ id: 3, requestNumber: 'AWR-2026-000003', status: 'awaiting_payment', grossTotal: '115.00', nextAction: 'collect_full' }], nextCursor: null });
  await act(async () => { root.render(<MemoryRouter initialEntries={['/technician/additional-works']}><Routes><Route path="/technician/additional-works" element={<TechnicianAdditionalWorks />} /></Routes></MemoryRouter>); await flush(); });
  expect(container.textContent).toContain('AWR-2026-000003');
  expect(container.textContent).toContain('حصّل المبلغ كاملًا');
});

test('November page renders when the flag is off', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: false });
  await act(async () => { root.render(<MemoryRouter initialEntries={['/technician/additional-works']}><Routes><Route path="/technician/additional-works" element={<TechnicianAdditionalWorks />} /></Routes></MemoryRouter>); await flush(); });
  expect(repository.listTechnician).not.toHaveBeenCalled();
  expect(mockLegacyList).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify it fails** — `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/pages/TechnicianAdditionalWorks.v2.test.jsx` → FAIL.

- [ ] **Step 3: Implement**

At the top of `frontend/src/pages/TechnicianAdditionalWorks.jsx`, rename the existing default export function to `LegacyTechnicianAdditionalWorks` (no other change inside it) and add:

```jsx
import useAwStatus from '../hooks/useAwStatus';
import v2Repository from '../repositories/awV2Repository';
import AwRequestForm from '../components/awV2/AwRequestForm';
import AwRequestDetail from '../components/awV2/AwRequestDetail';
import AwCustodyPanel from '../components/awV2/AwCustodyPanel';
import { formatSar } from '../utils/awMoneyText';
import { awV2Message, awV2NextAction, awV2Status } from '../utils/awV2';

function TechnicianAwV2({ view, orderId, lang }) {
  const ar = lang === 'ar';
  const [rows, setRows] = useState([]); const [cursor, setCursor] = useState(null); const [selected, setSelected] = useState(null);
  const [error, setError] = useState(''); const [parentRequestId, setParentRequestId] = useState(null);
  const load = async (next) => {
    try { const page = await v2Repository.listTechnician(next); setRows((old) => (next ? [...old, ...page.items] : page.items)); setCursor(page.nextCursor || null); }
    catch (e) { setError(awV2Message(e, lang)); }
  };
  useEffect(() => { if (view !== 'create') load(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [view]);
  useEffect(() => {
    if (view !== 'create' || !orderId) return;
    v2Repository.quoteContext(orderId).then((ctx) => {
      const paidRoot = (ctx.requests || []).find((r) => !r.parentRequestId && r.paid && !['closed', 'canceled_refunded'].includes(r.status));
      setParentRequestId(ctx.openRootRequestId && paidRoot ? paidRoot.id : null);
    }).catch(() => setParentRequestId(null));
  }, [view, orderId]);
  if (view === 'create') {
    return <section className="page-shell" dir={ar ? 'rtl' : 'ltr'}><header className="panel"><h1>{parentRequestId ? (ar ? 'زيادة كمية على طلب مدفوع' : 'Increase on a paid request') : (ar ? 'طلب أعمال إضافية' : 'Additional works request')}</h1></header>
      <article className="panel"><AwRequestForm orderId={orderId} lang={lang} parentRequestId={parentRequestId} onSubmitted={(r) => setSelected(r.id)} /></article>
      {selected ? <AwRequestDetail requestId={selected} lang={lang} onBack={() => setSelected(null)} /> : null}</section>;
  }
  if (selected) return <section className="page-shell" dir={ar ? 'rtl' : 'ltr'}><AwRequestDetail requestId={selected} lang={lang} onBack={() => { setSelected(null); load(null); }} /></section>;
  return <section className="page-shell" dir={ar ? 'rtl' : 'ltr'}>
    <header className="panel"><h1>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h1></header>
    <AwCustodyPanel lang={lang} />
    <article className="panel">{rows.map((row) => <div className="aw-list-row" key={row.id}><div><strong>{row.requestNumber}</strong>
      <p>{awV2Status(row.status, lang)} · <span className="aw2-amount">{formatSar(row.grossTotal, lang)}</span></p><p>{awV2NextAction(row.nextAction, lang)}</p></div>
      <button type="button" className="btn-primary" onClick={() => setSelected(row.id)}>{ar ? 'فتح' : 'Open'}</button></div>)}
      {cursor ? <button type="button" className="btn-light" onClick={() => load(cursor)}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
      {error ? <p role="alert" className="form-error">{error}</p> : null}</article>
  </section>;
}

export default function TechnicianAdditionalWorks(props) {
  const { orderId } = useParams(); const { lang } = useLang(); const status = useAwStatus();
  if (status.loading) return <p role="status">{lang === 'ar' ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  if (status.awHttp) return <TechnicianAwV2 view={props.view || 'list'} orderId={orderId} lang={lang} />;
  return <LegacyTechnicianAdditionalWorks {...props} />;
}
```

```jsx
// frontend/src/components/awV2/AwCustodyPanel.jsx
import React, { useEffect, useState } from 'react';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';

// Shown only to a top-level team manager (the contractor); members get AW_REQUEST_NOT_FOUND and the panel stays hidden.
export default function AwCustodyPanel({ lang }) {
  const ar = lang === 'ar'; const [data, setData] = useState(null);
  useEffect(() => { repository.custody().then(setData).catch(() => setData(null)); }, []);
  if (!data) return null;
  return <article className="panel aw2-card"><h2>{ar ? 'العهدة لدى المقاول' : 'Contractor custody'}</h2>
    <p>{ar ? 'المبالغ المستلمة من العملاء ولم تُورَّد بعد' : 'Customer money not yet remitted'}: <span className="aw2-amount">{formatSar(data.custodyTotal, lang)}</span></p>
    <p className="muted">{ar ? 'ورّد مبلغ كل طلب بتحويل مستقل.' : 'Remit each request in a separate transfer.'}</p>
    <table className="aw2-table"><tbody>{(data.custody || []).map((row) => <tr key={row.requestId}><td>{row.requestNumber}</td><td>{formatSar(row.balance, lang)}</td></tr>)}</tbody></table>
  </article>;
}
```

`frontend/src/data/workspaceGuides.js:933-960` — extend the technician additional-works guide with three steps: «اختر البند والكمية؛ السعر من قائمة المنشأة ولا يُعدَّل»، «اطلب الخصم بالريال مع السبب، وانتظر قرار المحاسب قبل التحصيل»، «حصّل المبلغ المعروض كاملًا، وورّد كل طلب بتحويل مستقل».

- [ ] **Step 4: PR 4 gate**

```bash
cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2
cd frontend && node --test cloudflare/*.test.mjs
cd frontend && node_modules/.bin/eslint "src/**/*.{js,jsx}"
cd frontend && node ../scripts/generate-excel-import-asset.mjs && node scripts/prepare-pdf-assets.mjs && NODE_OPTIONS=--max-old-space-size=3072 GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false node_modules/.bin/react-scripts build && node scripts/harden-build.mjs
cd frontend && node scripts/validate-staging-config.mjs
cd frontend && node ../scripts/generate-excel-import-asset.mjs && node scripts/prepare-pdf-assets.mjs && REACT_APP_SUPABASE_URL=https://vujcasxqmzltfmstijwu.supabase.co REACT_APP_LICENSE_API_ORIGIN= NODE_OPTIONS=--max-old-space-size=3072 GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false node_modules/.bin/react-scripts build && node scripts/harden-build.mjs && node scripts/validate-staging-build.mjs
```
Expected: all pass, including `src/styles/visualGuard.test.js` and `src/styles/tokens.test.js` with no allowlist change.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/TechnicianAdditionalWorks.jsx frontend/src/pages/TechnicianAdditionalWorks.v2.test.jsx frontend/src/components/awV2/AwCustodyPanel.jsx frontend/src/data/workspaceGuides.js
git commit -m "feat(aw-finance-ui): technician v2 screens behind /api/aw/status with custody panel

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## PR 5 — Accountant, admin, system-owner and operations screens

Branch `feat/aw-finance-accounting-ui`. Accountant screens write; admin screens reuse the same components with `readOnly` (only «إلغاء كامل» stays enabled); the system owner gets `/admin/finance-settings`. Every page shows «غير مفعّل» when `financeHttp`/`awHttp` is false.

### Task 30: Routes, navigation, section accent and the broken `/admin/accounting` link

**Files:**
- Create: `frontend/src/pages/FinanceWorkspace.jsx`, `frontend/src/pages/FinanceWorkspace.test.jsx`
- Modify: `frontend/src/App.js:232-233` (accountant routes; admin routes next to `/admin/projects` lines 228-230), `frontend/src/utils/workspaceNavigation.js:128-160` (admin) and `:316-328` (accountant), `frontend/src/components/WorkspaceSidebar.jsx:45-46,128-129` (labels) and `:198-201` (pass `financeEnabled`), `frontend/src/utils/sectionAccent.js:8`, `frontend/src/utils/sectionAccent.test.js`, `frontend/src/hooks/useAwStatus.js` (add `{ enabled }`), `frontend/src/utils/workspaceNavigation.test.js` (append)

**Interfaces:**
- Consumes: `useAwStatus`, `useAuth`, `useLang`.
- Produces:
  - `useAwStatus({ enabled = true } = {})` — when `enabled` is false it returns all-false without a request.
  - `<FinanceWorkspace view="requests"|"request"|"customers"|"bank"|"contractors"|"reports" />` — reads `role` from `useAuth()`; `readOnly = role === 'admin'`; base path `/accountant` or `/admin/accounting`; renders the matching component from Tasks 31–35 under `data-section="finance"`.
  - Routes: `/accountant/requests`, `/accountant/requests/:requestId`, `/accountant/customers`, `/accountant/bank`, `/accountant/contractors`, `/accountant/reports` (role `accountant`); `/admin/accounting` (the November overview, fixing `AccountantWorkspace.jsx:78`), `/admin/accounting/additional-works`, `/admin/accounting/requests`, `/admin/accounting/requests/:requestId`, `/admin/accounting/customers`, `/admin/accounting/bank`, `/admin/accounting/contractors`, `/admin/accounting/reports` (role `admin`); `/admin/finance-settings` (role `admin`; page checks system owner).
  - `getWorkspaceNavSections(role, labels, base, user, navigation)` adds, when `navigation.financeEnabled` is true: accountant items `requests, customers, bank, contractors, reports`; admin group `accounting` with the same five under `/admin/accounting/...`; system-owner item `/admin/finance-settings`. The admin group always contains `/admin/accounting` (November overview) so the link never 404s.
  - `sectionForPath` returns `finance` for `/admin/accounting…` and `/admin/finance-settings`.

- [ ] **Step 1: Write the failing tests**

```js
// frontend/src/utils/sectionAccent.test.js — add rows to the test.each table
  ['/admin/accounting', 'finance'],
  ['/admin/accounting/requests/12', 'finance'],
  ['/admin/finance-settings', 'finance'],
  ['/accountant/bank', 'finance'],
```

```js
// frontend/src/utils/workspaceNavigation.test.js (append; item() returns { to, label, icon, ...options })
const financeLabels = new Proxy({}, { get: (_t, key) => String(key) });
const paths = (sections) => sections.flatMap((s) => s.items.map((i) => i.to));

test('admin always gets a working /admin/accounting link; v2 items only when finance is enabled', () => {
  const off = paths(getWorkspaceNavSections('admin', financeLabels, '/admin', { role: 'admin' }, { financeEnabled: false }));
  expect(off).toContain('/admin/accounting');
  expect(off).not.toContain('/admin/accounting/bank');
  const on = paths(getWorkspaceNavSections('admin', financeLabels, '/admin', { role: 'admin', systemAuthorities: ['system_owner'] }, { financeEnabled: true }));
  expect(on).toEqual(expect.arrayContaining(['/admin/accounting/requests', '/admin/accounting/bank', '/admin/finance-settings']));
});

test('accountant gets the five finance items when enabled', () => {
  const on = paths(getWorkspaceNavSections('accountant', financeLabels, '/accountant', { role: 'accountant' }, { financeEnabled: true }));
  expect(on).toEqual(expect.arrayContaining(['/accountant/requests', '/accountant/customers', '/accountant/bank', '/accountant/contractors', '/accountant/reports']));
});
```

```jsx
// frontend/src/pages/FinanceWorkspace.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import FinanceWorkspace from './FinanceWorkspace';
import useAwStatus from '../hooks/useAwStatus';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
let mockRole = 'accountant';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../components/awFinance/AwQueues', () => ({ __esModule: true, default: ({ readOnly, basePath }) => <p data-testid="queues">{`${readOnly}|${basePath}`}</p> }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('accountant writes, admin reads under /admin/accounting, and the page says when finance is off', async () => {
  useAwStatus.mockReturnValue({ loading: false, awHttp: true, financeHttp: true });
  await act(async () => root.render(<MemoryRouter><FinanceWorkspace view="requests" /></MemoryRouter>));
  expect(container.querySelector('[data-testid="queues"]').textContent).toBe('false|/accountant');
  expect(container.querySelector('[data-section="finance"]')).not.toBeNull();
  mockRole = 'admin';
  await act(async () => root.render(<MemoryRouter><FinanceWorkspace view="requests" /></MemoryRouter>));
  expect(container.querySelector('[data-testid="queues"]').textContent).toBe('true|/admin/accounting');
  useAwStatus.mockReturnValue({ loading: false, awHttp: false, financeHttp: false });
  await act(async () => root.render(<MemoryRouter><FinanceWorkspace view="requests" /></MemoryRouter>));
  expect(container.textContent).toContain('غير مفعّل');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/utils/sectionAccent.test.js src/utils/workspaceNavigation.test.js src/pages/FinanceWorkspace.test.jsx` — Expected: FAIL.

- [ ] **Step 3: Implement**

`frontend/src/utils/sectionAccent.js:8`:

```js
  if (path.startsWith('/accountant') || path.startsWith('/admin/accounting') || path.startsWith('/admin/finance-settings') || path.includes('/additional-works')) return 'finance';
```

`frontend/src/hooks/useAwStatus.js` — signature `export default function useAwStatus({ enabled = true } = {})`; inside the effect `if (!enabled) { setState({ loading: false, ...OFF }); return undefined; }` and add `enabled` to the dependency list.

`frontend/src/components/WorkspaceSidebar.jsx` — import `useAwStatus`; before the `sections` memo:
`const awStatus = useAwStatus({ enabled: ['accountant', 'admin'].includes(user?.role) });`
and pass `{ pathname: location.pathname, financeEnabled: awStatus.financeHttp }` (add `awStatus.financeHttp` to the memo dependencies). Labels (ar/en) next to `accountingOverview` (lines 45-46 and 128-129): `awRequests: 'طلبات الأعمال الإضافية' / 'Additional works requests'`, `customerAccounts: 'حسابات العملاء' / 'Customer accounts'`, `bankReconciliation: 'البنك والمطابقة' / 'Bank and reconciliation'`, `contractorSettlement: 'تسويات المقاولين' / 'Contractor settlement'`, `financeReports: 'التقارير المالية' / 'Finance reports'`, `financeSettings: 'بيانات المنشأة المالية' / 'Company finance settings'`, `accounting` already exists for the group title.

`frontend/src/utils/workspaceNavigation.js` accountant block (lines 316-328):

```js
  if (role === 'accountant') {
    const financeItems = navigation.financeEnabled ? [
      item(`${workspaceBasePath}/requests`, labels.awRequests, 'clipboard'),
      item(`${workspaceBasePath}/customers`, labels.customerAccounts, 'users'),
      item(`${workspaceBasePath}/bank`, labels.bankReconciliation, 'activity'),
      item(`${workspaceBasePath}/contractors`, labels.contractorSettlement, 'tool'),
      item(`${workspaceBasePath}/reports`, labels.financeReports, 'barChart'),
    ] : [];
    return [{ id: 'accounting', title: labels.accounting, grouped: true, items: [
      item(workspaceBasePath, labels.accountingOverview, 'barChart', { end: true }),
      item(`${workspaceBasePath}/additional-works`, labels.additionalWorks, 'fileText'),
      ...financeItems,
    ] }];
  }
```

Admin block (lines 128-160): add to the system-owner group items `...(navigation.financeEnabled ? [item('/admin/finance-settings', labels.financeSettings, 'settings')] : [])` and insert a group after `administration`:

```js
      {
        id: 'accounting',
        title: labels.accounting,
        grouped: true,
        items: [
          item(`${workspaceBasePath}/accounting`, labels.accountingOverview, 'barChart', { end: true }),
          ...(navigation.financeEnabled ? [
            item(`${workspaceBasePath}/accounting/requests`, labels.awRequests, 'clipboard'),
            item(`${workspaceBasePath}/accounting/customers`, labels.customerAccounts, 'users'),
            item(`${workspaceBasePath}/accounting/bank`, labels.bankReconciliation, 'activity'),
            item(`${workspaceBasePath}/accounting/contractors`, labels.contractorSettlement, 'tool'),
            item(`${workspaceBasePath}/accounting/reports`, labels.financeReports, 'barChart'),
          ] : []),
        ],
      },
```

`frontend/src/App.js` — add `import FinanceWorkspace from './pages/FinanceWorkspace';` next to line 21 (the `/admin/finance-settings` route is added with its page in Task 35). After line 233:

```jsx
            <Route path="/accountant/requests" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="requests" /></ProtectedRoute>} />
            <Route path="/accountant/requests/:requestId" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="request" /></ProtectedRoute>} />
            <Route path="/accountant/customers" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="customers" /></ProtectedRoute>} />
            <Route path="/accountant/bank" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="bank" /></ProtectedRoute>} />
            <Route path="/accountant/contractors" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="contractors" /></ProtectedRoute>} />
            <Route path="/accountant/reports" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="reports" /></ProtectedRoute>} />
            <Route path="/admin/accounting" element={<ProtectedRoute allowedRoles={['admin']}><AccountantWorkspace /></ProtectedRoute>} />
            <Route path="/admin/accounting/additional-works" element={<ProtectedRoute allowedRoles={['admin']}><AccountantWorkspace view="additional-works" /></ProtectedRoute>} />
            <Route path="/admin/accounting/requests" element={<ProtectedRoute allowedRoles={['admin']}><FinanceWorkspace view="requests" /></ProtectedRoute>} />
            <Route path="/admin/accounting/requests/:requestId" element={<ProtectedRoute allowedRoles={['admin']}><FinanceWorkspace view="request" /></ProtectedRoute>} />
            <Route path="/admin/accounting/customers" element={<ProtectedRoute allowedRoles={['admin']}><FinanceWorkspace view="customers" /></ProtectedRoute>} />
            <Route path="/admin/accounting/bank" element={<ProtectedRoute allowedRoles={['admin']}><FinanceWorkspace view="bank" /></ProtectedRoute>} />
            <Route path="/admin/accounting/contractors" element={<ProtectedRoute allowedRoles={['admin']}><FinanceWorkspace view="contractors" /></ProtectedRoute>} />
            <Route path="/admin/accounting/reports" element={<ProtectedRoute allowedRoles={['admin']}><FinanceWorkspace view="reports" /></ProtectedRoute>} />
```

```jsx
// frontend/src/pages/FinanceWorkspace.jsx
import React from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useAwStatus from '../hooks/useAwStatus';
import AwQueues from '../components/awFinance/AwQueues';
import AwRequestFile from '../components/awFinance/AwRequestFile';
import CustomerAccounts from '../components/awFinance/CustomerAccounts';
import BankReconciliation from '../components/awFinance/BankReconciliation';
import ContractorSettlement from '../components/awFinance/ContractorSettlement';
import FinanceReports from '../components/awFinance/FinanceReports';
import '../components/awFinance/AwFinance.css';

const TITLES = { requests: ['طلبات الأعمال الإضافية', 'Additional works requests'], request: ['ملف الطلب', 'Request file'],
  customers: ['حسابات العملاء', 'Customer accounts'], bank: ['البنك والمطابقة', 'Bank and reconciliation'],
  contractors: ['تسويات المقاولين', 'Contractor settlement'], reports: ['التقارير المالية', 'Finance reports'] };

export default function FinanceWorkspace({ view = 'requests' }) {
  const { lang } = useLang(); const ar = lang === 'ar'; const { user } = useAuth(); const { requestId } = useParams();
  const role = user?.role || 'accountant'; const readOnly = role === 'admin';
  const basePath = readOnly ? '/admin/accounting' : '/accountant';
  const status = useAwStatus();
  const needsFinance = ['customers', 'bank', 'contractors', 'reports'].includes(view);
  const enabled = needsFinance ? status.financeHttp : status.awHttp;
  const props = { lang, readOnly, basePath };
  return <section className="page-shell finance-workspace" data-section="finance" dir={ar ? 'rtl' : 'ltr'}>
    <header className="panel"><h1>{(TITLES[view] || TITLES.requests)[ar ? 0 : 1]}</h1>
      {readOnly ? <p className="aw2-badge aw2-state-info">{ar ? 'عرض فقط — الإلغاء الكامل متاح' : 'Read-only — full cancellation allowed'}</p> : null}</header>
    {status.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>
      : !enabled ? <article className="panel"><p role="status">{ar ? 'هذه الشاشة غير مفعّلة بعد.' : 'This screen is not enabled yet.'}</p></article>
      : view === 'request' ? <AwRequestFile requestId={requestId} {...props} />
      : view === 'customers' ? <CustomerAccounts {...props} />
      : view === 'bank' ? <BankReconciliation {...props} />
      : view === 'contractors' ? <ContractorSettlement {...props} isSystemOwner={status.isSystemOwner} />
      : view === 'reports' ? <FinanceReports {...props} />
      : <AwQueues {...props} />}
  </section>;
}
```

Tasks 31–35 implement the six components test-first. So that this task builds on its own, create them now as empty panels (each file is replaced wholesale in its task):

```jsx
// frontend/src/components/awFinance/AwQueues.jsx (same shape for AwRequestFile, CustomerAccounts, BankReconciliation,
// ContractorSettlement and FinanceReports, each with its own data-component name)
import React from 'react';
export default function AwQueues() { return <article className="panel" data-component="aw-queues" />; }
```

```css
/* frontend/src/components/awFinance/AwFinance.css — tokens only; extends components/awV2/AwV2.css */
@import '../awV2/AwV2.css';
.finance-grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
.finance-tabs { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.finance-tabs [aria-selected="true"] { border-color: var(--sec-accent); color: var(--fg); }
.finance-count { font-size: var(--text-xs); color: var(--muted); font-variant-numeric: tabular-nums; }
.finance-negative::before { content: "−"; }
.finance-timeline { display: grid; gap: var(--space-2); border-inline-start: 2px solid var(--line); padding-inline-start: var(--space-3); }
```

- [ ] **Step 4: Run** — Step 2 command plus `src/pages/AccountantWorkspace.test.jsx` → PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/App.js frontend/src/pages/FinanceWorkspace.jsx frontend/src/pages/FinanceWorkspace.test.jsx frontend/src/utils/workspaceNavigation.js frontend/src/utils/workspaceNavigation.test.js frontend/src/utils/sectionAccent.js frontend/src/utils/sectionAccent.test.js frontend/src/components/WorkspaceSidebar.jsx frontend/src/hooks/useAwStatus.js frontend/src/components/awFinance/
git commit -m "feat(aw-finance-ui): finance routes and navigation; fix the /admin/accounting link

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 31: Accountant queues and the request file

**Files:**
- Replace: `frontend/src/components/awFinance/AwQueues.jsx`, `frontend/src/components/awFinance/AwRequestFile.jsx`
- Create: `frontend/src/components/awFinance/AwRequestFile.test.jsx`, `frontend/src/components/awFinance/AwQueues.test.jsx`

**Interfaces:**
- Consumes: `awV2Repository.listAccounting, counts, getAccounting, decidePricing, assignBuyer, companyApproval, executionReview, cancel, correction, externalInvoice, close, directTransfer`; `financeRepository.customers, bankList, uploadEvidence`; `newCommandKey`; `awMoneyText`, `awV2`.
- Produces: `<AwQueues lang readOnly basePath />` (tabs = queue names with counts; rows link to `${basePath}/requests/:id`); `<AwRequestFile requestId lang readOnly basePath />` (per line: original price, requested/approved discount, net, VAT, total, ordered/executed/canceled; money timeline; one panel per applicable action; on `AW_VERSION_CONFLICT` reloads and keeps the form values).
- Action panels shown by status (accountant only; `readOnly` hides all except «إلغاء كامل»): `pricing_pending` → pricing decision (approve/reject per pending discount; price per custom line); company without account → buyer; `awaiting_company_approval` → representative, approved gross, reference, evidence upload; `awaiting_payment` (individual) → verify direct transfer (choose an open `customer_receipt` bank line of exactly `grossTotal`); `execution_reported` → review (approve with supply date and, for companies, due date; or return with note); `ready_to_execute` with `cancellationRequested` → highlighted cancel; any pre-execution status → «إلغاء كامل» with reason; `execution_approved`/paid → record external invoice (amount pre-filled from `finalGrossTotal` or receipt amount, editable text) and credit notes per refund/correction; company `execution_approved` → quantity correction; `execution_approved` → close (button lists the missing prerequisites returned by the server code).

- [ ] **Step 1: Write the failing tests**

```jsx
// frontend/src/components/awFinance/AwRequestFile.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AwRequestFile from './AwRequestFile';
import repository from '../../repositories/awV2Repository';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-1', default: {
  getAccounting: jest.fn(), decidePricing: jest.fn(), cancel: jest.fn(), close: jest.fn(), externalInvoice: jest.fn() } }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn().mockResolvedValue({ items: [] }), bankList: jest.fn().mockResolvedValue({ items: [] }), uploadEvidence: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pending = { id: 5, version: 3, requestNumber: 'AWR-2026-000005', status: 'pricing_pending', buyerKind: 'individual', grossTotal: '115.00',
  lines: [{ id: 51, lineNo: 1, labelAr: 'أنبوب', pricingKind: 'list', listUnitPrice: '100.00', orderedQuantity: '1', discountRequested: '10.00',
    discountStatus: 'pending', discountApproved: '0.00', lineNet: '100.00', lineVat: '15.00', lineGross: '115.00' }],
  events: [], refunds: [], externalInvoices: [], corrections: [] };
const render = async (props) => act(async () => { root.render(<MemoryRouter><AwRequestFile requestId="5" lang="ar" basePath="/accountant" {...props} /></MemoryRouter>); await flush(); });
beforeEach(() => { jest.clearAllMocks(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('shows original price, requested discount, net, VAT and total; approves the discount with a key', async () => {
  repository.getAccounting.mockResolvedValue(pending);
  repository.decidePricing.mockResolvedValue({ ...pending, status: 'awaiting_payment', grossTotal: '103.50' });
  await render({ readOnly: false });
  for (const text of ['100.00', '10.00', '15.00', '115.00']) expect(container.textContent).toContain(text);
  await act(async () => { container.querySelector('input[name="discount-51"][value="approve"]').click(); });
  await act(async () => { container.querySelector('button[data-action="decide"]').click(); await flush(); });
  expect(repository.decidePricing).toHaveBeenCalledWith(5, { expectedVersion: 3, lines: [{ lineId: 51, discount: 'approve' }], note: '' }, 'k-1');
});

test('admin sees no decision controls but can request full cancellation', async () => {
  repository.getAccounting.mockResolvedValue(pending);
  await render({ readOnly: true });
  expect(container.querySelector('button[data-action="decide"]')).toBeNull();
  expect(container.querySelector('button[data-action="cancel"]')).not.toBeNull();
});

test('a version conflict reloads the file', async () => {
  repository.getAccounting.mockResolvedValue(pending);
  repository.decidePricing.mockRejectedValue({ response: { data: { code: 'AW_VERSION_CONFLICT' } } });
  await render({ readOnly: false });
  await act(async () => { container.querySelector('input[name="discount-51"][value="reject"]').click(); });
  await act(async () => { container.querySelector('button[data-action="decide"]').click(); await flush(); });
  expect(repository.getAccounting).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]').textContent).toContain('تغيّر الطلب');
});
```

```jsx
// frontend/src/components/awFinance/AwQueues.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AwQueues from './AwQueues';
import repository from '../../repositories/awV2Repository';

jest.mock('react-router-dom', () => { const { TextDecoder, TextEncoder } = jest.requireActual('util'); Object.assign(global, { TextDecoder, TextEncoder }); return jest.requireActual('react-router'); });
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, default: { listAccounting: jest.fn(), counts: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
test('tabs show counts and the awaiting-external-invoice queue loads', async () => {
  repository.counts.mockResolvedValue({ pricing: 2, awaiting_external_invoice: 3 });
  repository.listAccounting.mockResolvedValue({ items: [{ id: 9, requestNumber: 'AWR-2026-000009', status: 'execution_approved', grossTotal: '115.00', finalGrossTotal: '72.45' }], nextCursor: null });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<MemoryRouter><AwQueues lang="ar" basePath="/accountant" /></MemoryRouter>); await new Promise((r) => setTimeout(r, 0)); });
  expect(container.textContent).toContain('بانتظار فاتورة خارجية');
  expect(container.textContent).toContain('3');
  await act(async () => { container.querySelector('button[data-queue="awaiting_external_invoice"]').click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(repository.listAccounting).toHaveBeenLastCalledWith('awaiting_external_invoice', null);
  expect(container.querySelector('a[href="/accountant/requests/9"]')).not.toBeNull();
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run to verify they fail** — `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/components/awFinance` → FAIL.

- [ ] **Step 3: Implement `AwQueues.jsx`**

```jsx
// frontend/src/components/awFinance/AwQueues.jsx
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';

export const QUEUES = Object.freeze([
  ['pricing', 'قرارات التسعير', 'Pricing decisions'], ['buyer', 'تحديد المشتري', 'Buyer to assign'],
  ['company_approval', 'موافقات الشركات', 'Company approvals'], ['execution_review', 'مراجعة التنفيذ', 'Execution review'],
  ['cancellations', 'طلبات الإلغاء', 'Cancellation requests'], ['refunds', 'الردود', 'Refunds'],
  ['awaiting_external_invoice', 'بانتظار فاتورة خارجية', 'Awaiting external invoice'], ['ready_to_close', 'جاهز للإغلاق', 'Ready to close'],
  ['late_collections', 'تحصيل مسجّل متأخرًا', 'Late recordings'], ['all', 'الكل', 'All'],
]);

export default function AwQueues({ lang, basePath }) {
  const ar = lang === 'ar';
  const [queue, setQueue] = useState('pricing'); const [counts, setCounts] = useState({});
  const [rows, setRows] = useState([]); const [cursor, setCursor] = useState(null); const [error, setError] = useState('');
  useEffect(() => { repository.counts().then(setCounts).catch(() => setCounts({})); }, []);
  const load = async (next) => {
    try { const page = await repository.listAccounting(queue, next); setRows((old) => (next ? [...old, ...page.items] : page.items)); setCursor(page.nextCursor || null); setError(''); }
    catch (e) { setError(awV2Message(e, lang)); }
  };
  useEffect(() => { load(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [queue]);
  return <article className="panel">
    <div className="finance-tabs" role="tablist">{QUEUES.map(([key, arLabel, enLabel]) => <button key={key} type="button" role="tab" data-queue={key}
      className="btn-light" aria-selected={queue === key} onClick={() => setQueue(key)}>{ar ? arLabel : enLabel}
      {counts[key] !== undefined ? <span className="finance-count"> {counts[key]}</span> : null}</button>)}</div>
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    <table className="aw2-table"><thead><tr><th>{ar ? 'الطلب' : 'Request'}</th><th>{ar ? 'الحالة' : 'Status'}</th><th>{ar ? 'المستحق' : 'Due'}</th><th>{ar ? 'النهائي' : 'Final'}</th><th /></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><td>{row.requestNumber}{row.lateRecording ? <span className="aw2-badge aw2-state-warn"> {ar ? 'تسجيل متأخر' : 'Late'}</span> : null}</td>
        <td>{awV2Status(row.status, lang)}</td><td>{formatSar(row.grossTotal, lang)}</td><td>{row.finalGrossTotal ? formatSar(row.finalGrossTotal, lang) : '—'}</td>
        <td><Link className="btn-primary" to={`${basePath}/requests/${row.id}`}>{ar ? 'فتح' : 'Open'}</Link></td></tr>)}</tbody></table>
    {!rows.length && !error ? <p>{ar ? 'لا توجد طلبات في هذا الطابور.' : 'Nothing in this queue.'}</p> : null}
    {cursor ? <button type="button" className="btn-light" onClick={() => load(cursor)}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
  </article>;
}
```

- [ ] **Step 4: Implement `AwRequestFile.jsx`**

```jsx
// frontend/src/components/awFinance/AwRequestFile.jsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository, { newCommandKey } from '../../repositories/awV2Repository';
import financeRepository from '../../repositories/financeRepository';
import { formatSar, isMoneyText } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
function useAction(lang, reload) {
  const key = useRef(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const run = async (fn) => {
    if (busy) return; key.current = key.current || newCommandKey(); setBusy(true); setError('');
    try { await fn(key.current); key.current = null; await reload(); }
    catch (e) { setError(awV2Message(e, lang)); if (e?.response?.data?.code === 'AW_VERSION_CONFLICT') { key.current = null; await reload(); } }
    finally { setBusy(false); }
  };
  return { busy, error, run, reset: () => { key.current = null; } };
}

export default function AwRequestFile({ requestId, lang, readOnly }) {
  const ar = lang === 'ar'; const id = Number(requestId);
  const [r, setR] = useState(null); const [loadError, setLoadError] = useState('');
  const reload = useCallback(() => repository.getAccounting(id).then(setR).catch((e) => setLoadError(awV2Message(e, lang))), [id, lang]);
  useEffect(() => { reload(); }, [reload]);
  const action = useAction(lang, reload);
  const [decisions, setDecisions] = useState({}); const [prices, setPrices] = useState({}); const [note, setNote] = useState('');
  const [cancelReason, setCancelReason] = useState(''); const [review, setReview] = useState({ supplyDate: today(), invoiceDueDate: '', note: '' });
  const [invoice, setInvoice] = useState({ number: '', issueDate: today(), grossAmount: '' });
  if (!r) return <p role={loadError ? 'alert' : 'status'}>{loadError || (ar ? 'جارٍ التحميل...' : 'Loading...')}</p>;
  const pendingLines = r.lines.filter((l) => l.discountStatus === 'pending' || (l.pricingKind === 'custom' && !l.customUnitPrice));
  const preExecution = ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'ready_to_execute'].includes(r.status);
  const invoiceRecorded = r.externalInvoices.some((i) => i.kind === 'invoice');
  const expectedInvoice = r.buyerKind === 'individual' ? r.receipt?.amount : r.finalGrossTotal;
  return <div className="finance-grid">
    <article className="panel"><h2>{r.requestNumber} · <span className="aw2-badge aw2-state-info">{awV2Status(r.status, lang)}</span></h2>
      {r.cancellationRequested || r.cancellationRequestedAt ? <p className="aw2-badge aw2-state-warn">{ar ? 'طلب الفني الإلغاء' : 'Technician asked to cancel'}: {r.cancellationRequestReason}</p> : null}
      <table className="aw2-table"><thead><tr><th>{ar ? 'البند' : 'Item'}</th><th>{ar ? 'السعر الأصلي' : 'Original'}</th><th>{ar ? 'الخصم المطلوب' : 'Requested discount'}</th>
        <th>{ar ? 'الخصم المعتمد' : 'Approved'}</th><th>{ar ? 'الصافي' : 'Net'}</th><th>{ar ? 'الضريبة' : 'VAT'}</th><th>{ar ? 'الإجمالي' : 'Total'}</th>
        <th>{ar ? 'المطلوب/المنفذ/الملغى' : 'Ordered/executed/canceled'}</th></tr></thead>
        <tbody>{r.lines.map((l) => <tr key={l.id}><td>{l.labelAr}</td><td>{l.listUnitPrice || l.customUnitPrice || '—'}</td><td>{l.discountRequested}</td>
          <td>{l.discountApproved}</td><td>{l.lineNet}</td><td>{l.lineVat}</td><td>{l.lineGross}</td>
          <td>{l.orderedQuantity} / {l.executedQuantity || '—'} / {l.canceledQuantity}</td></tr>)}</tbody>
        <tfoot><tr><th colSpan={6}>{ar ? 'المستحق' : 'Due'}</th><th colSpan={2}>{formatSar(r.grossTotal, lang)}{r.finalGrossTotal ? ` · ${ar ? 'النهائي' : 'final'} ${formatSar(r.finalGrossTotal, lang)}` : ''}</th></tr></tfoot></table>
      <section className="finance-timeline">
        {r.receipt ? <p>{ar ? 'تحصيل' : 'Receipt'}: {formatSar(r.receipt.amount, lang)} · {r.receipt.method} · {r.receipt.status}{r.receipt.lateRecording ? ` · ${ar ? 'تسجيل متأخر' : 'late'}` : ''}</p> : null}
        {r.refunds.map((f) => <p key={f.id}>{ar ? 'رد' : 'Refund'}: <span className="finance-negative">{formatSar(f.amount, lang)}</span> · {f.payer} · {f.status}</p>)}
        {r.externalInvoices.map((i) => <p key={i.id}>{i.kind === 'invoice' ? (ar ? 'فاتورة خارجية' : 'External invoice') : (ar ? 'إشعار دائن خارجي' : 'External credit note')} {i.number}: {formatSar(i.grossAmount, lang)}{i.due ? ` · ${ar ? 'المتبقي' : 'due'} ${i.due}` : ''}</p>)}
        {r.payable ? <p>{ar ? 'مستحق المقاول (صافي بدون ضريبة)' : 'Contractor payable (net of VAT)'}: {formatSar(r.payable.amount, lang)} · {r.payable.status}</p> : null}
      </section>
    </article>

    {!readOnly && r.status === 'pricing_pending' ? <article className="panel"><h3>{ar ? 'قرار التسعير' : 'Pricing decision'}</h3>
      {pendingLines.map((l) => (l.pricingKind === 'custom'
        ? <label key={l.id}>{l.labelAr} — {ar ? 'سعر الوحدة قبل الضريبة' : 'Unit price excl. VAT'}<input name={`price-${l.id}`} inputMode="decimal" placeholder="0.00"
          value={prices[l.id] || ''} onChange={(e) => { action.reset(); setPrices((p) => ({ ...p, [l.id]: e.target.value.trim() })); }} /></label>
        : <fieldset key={l.id}><legend>{l.labelAr}: {ar ? 'خصم' : 'discount'} {l.discountRequested} — {l.discountReason}</legend>
          {['approve', 'reject'].map((v) => <label key={v}><input type="radio" name={`discount-${l.id}`} value={v} checked={decisions[l.id] === v}
            onChange={() => { action.reset(); setDecisions((d) => ({ ...d, [l.id]: v })); }} />{v === 'approve' ? (ar ? 'موافقة' : 'Approve') : (ar ? 'رفض' : 'Reject')}</label>)}</fieldset>))}
      <label>{ar ? 'ملاحظة' : 'Note'}<textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
      <button type="button" className="btn-primary" data-action="decide" disabled={action.busy} onClick={() => {
        const lines = pendingLines.map((l) => (l.pricingKind === 'custom' ? { lineId: l.id, customUnitPrice: prices[l.id] } : { lineId: l.id, discount: decisions[l.id] }));
        if (lines.some((l) => (l.customUnitPrice !== undefined ? !isMoneyText(l.customUnitPrice) : !l.discount))) return;
        action.run((key) => repository.decidePricing(r.id, { expectedVersion: r.version, lines, note: note.trim() }, key));
      }}>{ar ? 'حفظ القرار' : 'Save decision'}</button></article> : null}

    {!readOnly && r.status === 'execution_reported' ? <article className="panel"><h3>{ar ? 'مراجعة التنفيذ' : 'Execution review'}</h3>
      <label>{ar ? 'تاريخ التوريد' : 'Supply date'}<input type="date" value={review.supplyDate} onChange={(e) => setReview((v) => ({ ...v, supplyDate: e.target.value }))} /></label>
      {r.buyerKind === 'company' ? <label>{ar ? 'تاريخ استحقاق السداد' : 'Payment due date'}<input type="date" value={review.invoiceDueDate} onChange={(e) => setReview((v) => ({ ...v, invoiceDueDate: e.target.value }))} /></label> : null}
      <label>{ar ? 'ملاحظة' : 'Note'}<textarea value={review.note} onChange={(e) => setReview((v) => ({ ...v, note: e.target.value }))} /></label>
      <button type="button" className="btn-primary" data-action="review-approve" disabled={action.busy} onClick={() => action.run((key) => repository.executionReview(r.id,
        { expectedVersion: r.version, action: 'approve', supplyDate: review.supplyDate, ...(review.invoiceDueDate ? { invoiceDueDate: review.invoiceDueDate } : {}), note: review.note }, key))}>
        {ar ? 'اعتماد الكميات ومبلغ الرد' : 'Approve quantities and refund'}</button>
      <button type="button" className="btn-light" data-action="review-return" disabled={action.busy} onClick={() => action.run((key) => repository.executionReview(r.id,
        { expectedVersion: r.version, action: 'return', note: review.note }, key))}>{ar ? 'إعادة للفني' : 'Return to technician'}</button></article> : null}

    {!readOnly && !invoiceRecorded && expectedInvoice ? <article className="panel"><h3>{ar ? 'مرجع الفاتورة الخارجية' : 'External invoice reference'}</h3>
      <label>{ar ? 'رقم الفاتورة' : 'Number'}<input value={invoice.number} maxLength={60} onChange={(e) => setInvoice((v) => ({ ...v, number: e.target.value }))} /></label>
      <label>{ar ? 'تاريخها' : 'Date'}<input type="date" value={invoice.issueDate} onChange={(e) => setInvoice((v) => ({ ...v, issueDate: e.target.value }))} /></label>
      <label>{ar ? 'المبلغ شامل الضريبة' : 'Gross incl. VAT'}<input inputMode="decimal" value={invoice.grossAmount || expectedInvoice} onChange={(e) => setInvoice((v) => ({ ...v, grossAmount: e.target.value.trim() }))} /></label>
      <button type="button" className="btn-primary" data-action="invoice" disabled={action.busy} onClick={() => action.run((key) => repository.externalInvoice(r.id,
        { kind: 'invoice', number: invoice.number.trim(), issueDate: invoice.issueDate, grossAmount: invoice.grossAmount || expectedInvoice }, key))}>{ar ? 'تسجيل المرجع' : 'Record reference'}</button></article> : null}

    {!readOnly && invoiceRecorded ? <CreditNotes r={r} lang={lang} action={action} /> : null}

    {!readOnly && r.status === 'execution_approved' ? <article className="panel"><h3>{ar ? 'الإغلاق المالي' : 'Financial close'}</h3>
      <button type="button" className="btn-primary" data-action="close" disabled={action.busy} onClick={() => action.run((key) => repository.close(r.id, { expectedVersion: r.version }, key))}>
        {ar ? 'إغلاق الطلب ماليًا' : 'Close financially'}</button></article> : null}

    {preExecution ? <article className="panel"><h3>{ar ? 'إلغاء كامل' : 'Full cancellation'}</h3>
      <label>{ar ? 'السبب' : 'Reason'}<textarea value={cancelReason} maxLength={1000} onChange={(e) => setCancelReason(e.target.value)} /></label>
      <button type="button" className="btn-light" data-action="cancel" disabled={action.busy || cancelReason.trim().length < 3}
        onClick={() => action.run((key) => repository.cancel(r.id, { expectedVersion: r.version, reason: cancelReason.trim() }, key))}>{ar ? 'إلغاء الطلب' : 'Cancel request'}</button></article> : null}
    {action.error ? <p role="alert" className="form-error">{action.error}</p> : null}
  </div>;
}

function CreditNotes({ r, lang, action }) {
  const ar = lang === 'ar'; const invoiceRow = r.externalInvoices.find((i) => i.kind === 'invoice');
  const covered = new Set(r.externalInvoices.filter((i) => i.kind === 'credit_note').map((i) => `${i.refundId || ''}:${i.correctionId || ''}`));
  const needed = [...r.refunds.map((f) => ({ refundId: f.id, amount: f.amount })), ...r.corrections.map((c) => ({ correctionId: c.id, amount: c.grossAmount }))]
    .filter((n) => !covered.has(`${n.refundId || ''}:${n.correctionId || ''}`));
  const [numbers, setNumbers] = useState({});
  if (!needed.length) return null;
  return <article className="panel"><h3>{ar ? 'إشعارات دائنة خارجية مطلوبة' : 'External credit notes needed'}</h3>
    {needed.map((n) => { const k = `${n.refundId || ''}:${n.correctionId || ''}`; return <div key={k}>
      <label>{ar ? 'رقم الإشعار بمبلغ' : 'Credit note for'} {n.amount}<input value={numbers[k] || ''} maxLength={60} onChange={(e) => setNumbers((v) => ({ ...v, [k]: e.target.value }))} /></label>
      <button type="button" className="btn-light" disabled={action.busy || !(numbers[k] || '').trim()} onClick={() => action.run((key) => repository.externalInvoice(r.id, {
        kind: 'credit_note', number: numbers[k].trim(), issueDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date()),
        grossAmount: n.amount, originalInvoiceId: invoiceRow.id, ...(n.refundId ? { refundId: n.refundId } : { correctionId: n.correctionId }) }, key))}>{ar ? 'تسجيل' : 'Record'}</button></div>; })}
  </article>;
}
```

Add these four panel lines inside the returned `<div className="finance-grid">` (after the pricing panel), and the four panel components below `CreditNotes`:

```jsx
    {!readOnly && r.buyerKind === 'company' && !r.customerAccount && ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval'].includes(r.status)
      ? <BuyerPanel r={r} lang={lang} action={action} /> : null}
    {!readOnly && r.status === 'awaiting_company_approval' && r.customerAccount ? <CompanyApprovalPanel r={r} lang={lang} action={action} /> : null}
    {!readOnly && r.status === 'awaiting_payment' && r.buyerKind === 'individual' ? <DirectTransferPanel r={r} lang={lang} action={action} /> : null}
    {!readOnly && r.status === 'execution_approved' && r.buyerKind === 'company' && invoiceRecorded ? <CorrectionPanel r={r} lang={lang} action={action} /> : null}
```

```jsx
function BuyerPanel({ r, lang, action }) {
  const ar = lang === 'ar'; const [q, setQ] = useState(''); const [accounts, setAccounts] = useState([]); const [choice, setChoice] = useState({ accountId: '', branchId: '' });
  useEffect(() => { const t = setTimeout(() => financeRepository.customers(q).then((d) => setAccounts((d.items || []).filter((a) => a.kind === 'company'))).catch(() => setAccounts([])), 250); return () => clearTimeout(t); }, [q]);
  const branches = accounts.find((a) => String(a.id) === choice.accountId)?.branches || [];
  return <article className="panel"><h3>{ar ? 'المشتري (الكيان القانوني)' : 'Buyer (legal entity)'}</h3>
    <input placeholder={ar ? 'بحث بالاسم أو الرقم الضريبي' : 'Search name or VAT'} value={q} onChange={(e) => setQ(e.target.value)} />
    <select value={choice.accountId} onChange={(e) => setChoice({ accountId: e.target.value, branchId: '' })}><option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.legalName}</option>)}</select>
    <select value={choice.branchId} onChange={(e) => setChoice((c) => ({ ...c, branchId: e.target.value }))}><option value="">{ar ? 'بدون فرع' : 'No branch'}</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
    <button type="button" className="btn-primary" disabled={action.busy || !choice.accountId} onClick={() => action.run((key) => repository.assignBuyer(r.id,
      { expectedVersion: r.version, customerAccountId: Number(choice.accountId), ...(choice.branchId ? { branchId: Number(choice.branchId) } : {}) }, key))}>{ar ? 'تعيين المشتري' : 'Assign buyer'}</button></article>;
}

function CompanyApprovalPanel({ r, lang, action }) {
  const ar = lang === 'ar'; const [v, setV] = useState({ representativeName: '', approvedGross: r.grossTotal, reference: '' }); const [file, setFile] = useState(null);
  const submit = () => action.run(async (key) => {
    const evidence = file ? await financeRepository.uploadEvidence('company_approval', file, key) : null;
    return repository.companyApproval(r.id, { expectedVersion: r.version, representativeName: v.representativeName.trim(), approvedGross: v.approvedGross,
      reference: v.reference.trim(), ...(evidence ? { evidenceFileId: evidence.id } : {}) }, key);
  });
  return <article className="panel"><h3>{ar ? 'موافقة ممثل الشركة' : 'Company representative approval'}</h3>
    <label>{ar ? 'اسم الممثل' : 'Representative'}<input value={v.representativeName} onChange={(e) => setV((x) => ({ ...x, representativeName: e.target.value }))} /></label>
    <label>{ar ? 'المبلغ الموافق عليه شامل الضريبة' : 'Approved gross'}<input inputMode="decimal" value={v.approvedGross} onChange={(e) => setV((x) => ({ ...x, approvedGross: e.target.value.trim() }))} /></label>
    <label>{ar ? 'المرجع (أمر شراء أو رسالة)' : 'Reference (PO or message)'}<input value={v.reference} onChange={(e) => setV((x) => ({ ...x, reference: e.target.value }))} /></label>
    <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
    <button type="button" className="btn-primary" disabled={action.busy || !v.representativeName.trim() || !v.reference.trim() || !isMoneyText(v.approvedGross)} onClick={submit}>{ar ? 'تأكيد الموافقة' : 'Confirm approval'}</button></article>;
}

function DirectTransferPanel({ r, lang, action }) {
  const ar = lang === 'ar'; const [lines, setLines] = useState([]); const [bankId, setBankId] = useState(''); const [receivedAt, setReceivedAt] = useState('');
  useEffect(() => { financeRepository.bankList({ purpose: 'customer_receipt', open: '1' }).then((d) => setLines((d.items || []).filter((t) => t.available === r.grossTotal))).catch(() => setLines([])); }, [r.grossTotal]);
  return <article className="panel"><h3>{ar ? 'تحويل مباشر من العميل' : 'Direct transfer from the customer'}</h3>
    <select value={bankId} onChange={(e) => setBankId(e.target.value)}><option value="">—</option>{lines.map((t) => <option key={t.id} value={t.id}>{t.bankReference} · {t.valueDate} · {t.amount}</option>)}</select>
    <label>{ar ? 'وقت وصول المبلغ' : 'Received at'}<input type="datetime-local" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} /></label>
    <button type="button" className="btn-primary" disabled={action.busy || !bankId || !receivedAt} onClick={() => action.run((key) => repository.directTransfer(r.id,
      { expectedVersion: r.version, bankTransactionId: Number(bankId), receivedAt: new Date(`${receivedAt}:00+03:00`).toISOString() }, key))}>{ar ? 'تأكيد التحويل' : 'Verify transfer'}</button></article>;
}

function CorrectionPanel({ r, lang, action }) {
  const ar = lang === 'ar'; const [qty, setQty] = useState({}); const [reason, setReason] = useState('');
  const lines = r.lines.filter((l) => Number(l.executedQuantity || 0) > Number(l.correctedQuantity || 0));
  return <article className="panel"><h3>{ar ? 'تخفيض كمية بعد الفاتورة' : 'Quantity correction after invoicing'}</h3>
    {lines.map((l) => <label key={l.id}>{l.labelAr} ({ar ? 'المتاح' : 'available'} {l.executedQuantity} − {l.correctedQuantity})<input inputMode="decimal" value={qty[l.id] || ''} onChange={(e) => setQty((v) => ({ ...v, [l.id]: e.target.value.trim() }))} /></label>)}
    <label>{ar ? 'السبب' : 'Reason'}<textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    <button type="button" className="btn-light" disabled={action.busy || reason.trim().length < 3} onClick={() => action.run((key) => repository.correction(r.id,
      { expectedVersion: r.version, reason: reason.trim(), lines: Object.entries(qty).filter(([, q]) => q).map(([lineId, quantity]) => ({ lineId: Number(lineId), quantity })) }, key))}>
      {ar ? 'تسجيل التخفيض' : 'Record correction'}</button></article>;
}
```

Quantity comparisons in `CorrectionPanel` use `Number` for display filtering only, never for money; the server re-checks every quantity.

- [ ] **Step 5: Run** — `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 src/components/awFinance src/styles/visualGuard.test.js` → PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/awFinance/AwQueues.jsx frontend/src/components/awFinance/AwRequestFile.jsx frontend/src/components/awFinance/AwQueues.test.jsx frontend/src/components/awFinance/AwRequestFile.test.jsx
git commit -m "feat(aw-finance-ui): accountant queues and request file with decisions, references and close

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 32: Customer accounts, branches and statements

**Files:**
- Replace: `frontend/src/components/awFinance/CustomerAccounts.jsx`
- Create: `frontend/src/components/awFinance/CustomerAccounts.test.jsx`

**Interfaces:**
- Consumes: `financeRepository.customers, createCustomer, updateCustomer, saveBranch, statement, downloadReport`, `newCommandKey`.
- Produces: `<CustomerAccounts lang readOnly />` — search; create/edit company or individual account (legal name, VAT status/number, CR, tax-group VAT, address city/line, phone, invoice channel/recipient, payment terms, status incl. `needs_review`); branches; statement per branch and consolidated (invoices with due, credits with available, totals); XLSX download of the statement.

- [ ] **Step 1: Write the failing test**

```jsx
// frontend/src/components/awFinance/CustomerAccounts.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerAccounts from './CustomerAccounts';
import finance from '../../repositories/financeRepository';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-c', default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { customers: jest.fn(), createCustomer: jest.fn(), statement: jest.fn(), saveBranch: jest.fn(), downloadReport: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
const setValue = (el, value) => act(() => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });

test('creates a company account and shows a consolidated statement with outstanding and unallocated credit', async () => {
  finance.customers.mockResolvedValue({ items: [{ id: 3, kind: 'company', legalName: 'شركة أ', vatNumber: '300000000000003', status: 'active', version: 1, branches: [{ id: 8, name: 'فرع الرياض' }] }] });
  finance.createCustomer.mockResolvedValue({ id: 4 });
  finance.statement.mockResolvedValue({ invoices: [{ id: 1, kind: 'invoice', number: 'EXT-1', issueDate: '2026-12-09', grossAmount: '500.00', due: '0.00', requestNumber: 'AWR-2026-000001' }],
    credits: [{ kind: 'bank_transaction', id: 2, reference: 'CO-T1', date: '2026-12-08', amount: '315.00', available: '200.00' }],
    totals: { invoiced: '500.00', credited: '0.00', outstanding: '0.00', unallocated: '200.00' } });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerAccounts lang="ar" readOnly={false} />); await flush(); });
  await act(async () => container.querySelector('button[data-action="new-account"]').click());
  setValue(container.querySelector('select[name="kind"]'), 'company');
  setValue(container.querySelector('input[name="legalName"]'), 'شركة ب');
  setValue(container.querySelector('select[name="vatStatus"]'), 'registered');
  setValue(container.querySelector('input[name="vatNumber"]'), '311111111111113');
  setValue(container.querySelector('input[name="crNumber"]'), '1010101010');
  setValue(container.querySelector('input[name="city"]'), 'الرياض');
  await act(async () => { container.querySelector('form[data-form="account"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.createCustomer).toHaveBeenCalledWith(expect.objectContaining({ kind: 'company', legalName: 'شركة ب', vatStatus: 'registered',
    vatNumber: '311111111111113', crNumber: '1010101010', address: { city: 'الرياض', line: '' } }), 'k-c');
  await act(async () => { container.querySelector('button[data-account="3"]').click(); await flush(); });
  expect(finance.statement).toHaveBeenCalledWith(3, null);
  expect(container.textContent).toContain('200.00');
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run to verify it fails** — `… react-scripts test … src/components/awFinance/CustomerAccounts.test.jsx` → FAIL.

- [ ] **Step 3: Implement**

```jsx
// frontend/src/components/awFinance/CustomerAccounts.jsx
import React, { useEffect, useRef, useState } from 'react';
import { newCommandKey } from '../../repositories/awV2Repository';
import finance from '../../repositories/financeRepository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message } from '../../utils/awV2';

const EMPTY = { kind: 'company', legalName: '', legalNameEn: '', vatStatus: 'unknown', vatNumber: '', crNumber: '', taxGroupVatNumber: '', city: '', line: '',
  phone: '', invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: '30', status: 'active' };

export default function CustomerAccounts({ lang, readOnly }) {
  const ar = lang === 'ar';
  const [q, setQ] = useState(''); const [accounts, setAccounts] = useState([]); const [form, setForm] = useState(null);
  const [selected, setSelected] = useState(null); const [branchId, setBranchId] = useState(null); const [statement, setStatement] = useState(null);
  const [error, setError] = useState(''); const key = useRef(null); const [branchName, setBranchName] = useState('');
  const search = () => finance.customers(q).then((d) => setAccounts(d.items || [])).catch((e) => setError(awV2Message(e, lang)));
  useEffect(() => { search(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => { if (selected) finance.statement(selected.id, branchId).then(setStatement).catch((e) => setError(awV2Message(e, lang))); }, [selected, branchId, lang]);
  const set = (k) => (e) => { key.current = null; setForm((f) => ({ ...f, [k]: e.target.value })); };
  const save = async (event) => {
    event.preventDefault(); key.current = key.current || newCommandKey();
    const payload = { kind: form.kind, legalName: form.legalName.trim(), vatStatus: form.vatStatus, address: { city: form.city.trim(), line: form.line.trim() },
      ...(form.legalNameEn.trim() ? { legalNameEn: form.legalNameEn.trim() } : {}), ...(form.vatNumber ? { vatNumber: form.vatNumber.trim() } : {}),
      ...(form.crNumber ? { crNumber: form.crNumber.trim() } : {}), ...(form.taxGroupVatNumber ? { taxGroupVatNumber: form.taxGroupVatNumber.trim() } : {}),
      ...(form.phone ? { phone: form.phone.trim() } : {}), invoiceChannel: form.invoiceChannel, invoiceRecipient: form.invoiceRecipient.trim(),
      paymentTermsDays: Number(form.paymentTermsDays), status: form.status };
    try {
      if (form.id) await finance.updateCustomer(form.id, form.version, payload, key.current); else await finance.createCustomer(payload, key.current);
      key.current = null; setForm(null); search();
    } catch (e) { setError(awV2Message(e, lang)); }
  };
  const addBranch = async () => {
    const k = newCommandKey();
    try { await finance.saveBranch(selected.id, { name: branchName.trim() }, k); setBranchName(''); search(); } catch (e) { setError(awV2Message(e, lang)); }
  };
  return <div className="finance-grid">
    <article className="panel"><h2>{ar ? 'الحسابات' : 'Accounts'}</h2>
      <input placeholder={ar ? 'بحث بالاسم أو الرقم الضريبي أو السجل' : 'Search'} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
      {!readOnly ? <button type="button" className="btn-primary" data-action="new-account" onClick={() => setForm({ ...EMPTY })}>{ar ? 'حساب جديد' : 'New account'}</button> : null}
      <ul>{accounts.map((a) => <li key={a.id}><button type="button" className="btn-light" data-account={a.id} onClick={() => { setSelected(a); setBranchId(null); }}>
        {a.legalName}{a.status === 'needs_review' ? ` · ${ar ? 'يحتاج تحقق' : 'needs review'}` : ''}</button></li>)}</ul>
    </article>
    {form ? <form className="panel" data-form="account" onSubmit={save}><h3>{form.id ? (ar ? 'تعديل الحساب' : 'Edit account') : (ar ? 'حساب جديد' : 'New account')}</h3>
      <label>{ar ? 'النوع' : 'Kind'}<select name="kind" value={form.kind} onChange={set('kind')} disabled={Boolean(form.id)}><option value="company">{ar ? 'شركة أو مؤسسة' : 'Company'}</option><option value="individual">{ar ? 'فرد' : 'Individual'}</option></select></label>
      <label>{ar ? 'الاسم النظامي' : 'Legal name'}<input name="legalName" value={form.legalName} onChange={set('legalName')} /></label>
      <label>{ar ? 'الاسم بالإنجليزية' : 'English name'}<input name="legalNameEn" value={form.legalNameEn} onChange={set('legalNameEn')} /></label>
      <label>{ar ? 'التسجيل الضريبي' : 'VAT status'}<select name="vatStatus" value={form.vatStatus} onChange={set('vatStatus')}>
        <option value="registered">{ar ? 'مسجل' : 'Registered'}</option><option value="not_registered">{ar ? 'غير مسجل' : 'Not registered'}</option><option value="unknown">{ar ? 'غير معروف' : 'Unknown'}</option></select></label>
      <label>{ar ? 'الرقم الضريبي' : 'VAT number'}<input name="vatNumber" inputMode="numeric" value={form.vatNumber} onChange={set('vatNumber')} /></label>
      <label>{ar ? 'السجل التجاري' : 'CR'}<input name="crNumber" inputMode="numeric" value={form.crNumber} onChange={set('crNumber')} /></label>
      <label>{ar ? 'رقم المجموعة الضريبية' : 'VAT group number'}<input name="taxGroupVatNumber" value={form.taxGroupVatNumber} onChange={set('taxGroupVatNumber')} /></label>
      <label>{ar ? 'المدينة' : 'City'}<input name="city" value={form.city} onChange={set('city')} /></label>
      <label>{ar ? 'العنوان' : 'Address'}<input name="line" value={form.line} onChange={set('line')} /></label>
      <label>{ar ? 'قناة استلام الفواتير' : 'Invoice channel'}<select name="invoiceChannel" value={form.invoiceChannel} onChange={set('invoiceChannel')}><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="other">{ar ? 'أخرى' : 'Other'}</option></select></label>
      <label>{ar ? 'جهة الاستلام' : 'Recipient'}<input name="invoiceRecipient" value={form.invoiceRecipient} onChange={set('invoiceRecipient')} /></label>
      <label>{ar ? 'أيام السداد' : 'Payment terms (days)'}<input name="paymentTermsDays" inputMode="numeric" value={form.paymentTermsDays} onChange={set('paymentTermsDays')} /></label>
      <label>{ar ? 'الحالة' : 'Status'}<select name="status" value={form.status} onChange={set('status')}><option value="active">{ar ? 'نشط' : 'Active'}</option><option value="needs_review">{ar ? 'يحتاج تحقق' : 'Needs review'}</option><option value="inactive">{ar ? 'موقوف' : 'Inactive'}</option></select></label>
      <button className="btn-primary" type="submit">{ar ? 'حفظ' : 'Save'}</button><button className="btn-light" type="button" onClick={() => setForm(null)}>{ar ? 'إلغاء' : 'Cancel'}</button>
    </form> : null}
    {selected ? <article className="panel"><h3>{selected.legalName}</h3>
      {!readOnly ? <button type="button" className="btn-light" onClick={() => setForm({ ...EMPTY, ...selected, city: selected.address?.city || '', line: selected.address?.line || '',
        paymentTermsDays: String(selected.paymentTermsDays ?? ''), vatNumber: selected.vatNumber || '', crNumber: selected.crNumber || '', taxGroupVatNumber: selected.taxGroupVatNumber || '',
        legalNameEn: selected.legalNameEn || '', phone: selected.phone || '', invoiceRecipient: selected.invoiceRecipient || '', invoiceChannel: selected.invoiceChannel || 'email' })}>{ar ? 'تعديل' : 'Edit'}</button> : null}
      <div className="finance-tabs"><button type="button" className="btn-light" aria-selected={branchId === null} onClick={() => setBranchId(null)}>{ar ? 'موحّد' : 'Consolidated'}</button>
        {(selected.branches || []).map((b) => <button key={b.id} type="button" className="btn-light" aria-selected={branchId === b.id} onClick={() => setBranchId(b.id)}>{b.name}</button>)}</div>
      {!readOnly && selected.kind === 'company' ? <p><input value={branchName} placeholder={ar ? 'اسم فرع جديد' : 'New branch name'} onChange={(e) => setBranchName(e.target.value)} />
        <button type="button" className="btn-light" disabled={!branchName.trim()} onClick={addBranch}>{ar ? 'إضافة فرع' : 'Add branch'}</button></p> : null}
      {statement ? <>
        <table className="aw2-table"><thead><tr><th>{ar ? 'المرجع' : 'Reference'}</th><th>{ar ? 'التاريخ' : 'Date'}</th><th>{ar ? 'الطلب' : 'Request'}</th><th>{ar ? 'المبلغ' : 'Amount'}</th><th>{ar ? 'المتبقي' : 'Due'}</th></tr></thead>
          <tbody>{statement.invoices.map((i) => <tr key={i.id}><td>{i.number}</td><td>{i.issueDate}</td><td>{i.requestNumber}</td>
            <td className={i.kind === 'credit_note' ? 'finance-negative' : ''}>{i.grossAmount}</td><td>{i.due ?? '—'}</td></tr>)}</tbody></table>
        <p>{ar ? 'مستحق' : 'Outstanding'}: <span className="aw2-amount">{formatSar(statement.totals.outstanding, lang)}</span> · {ar ? 'رصيد دائن غير مخصص' : 'Unallocated credit'}: <span className="aw2-amount">{formatSar(statement.totals.unallocated, lang)}</span></p>
        <button type="button" className="btn-light" onClick={() => finance.downloadReport('customer-statement', { accountId: selected.id, branchId }).catch((e) => setError(awV2Message(e, lang)))}>{ar ? 'تنزيل Excel' : 'Download Excel'}</button>
      </> : null}
    </article> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </div>;
}
```

- [ ] **Step 4: Run** → PASS. **Step 5: Commit**

```bash
git add frontend/src/components/awFinance/CustomerAccounts.jsx frontend/src/components/awFinance/CustomerAccounts.test.jsx
git commit -m "feat(aw-finance-ui): customer accounts, branches and statements

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 33: Bank lines, remittance matching and invoice allocation

**Files:**
- Replace: `frontend/src/components/awFinance/BankReconciliation.jsx`
- Create: `frontend/src/components/awFinance/BankReconciliation.test.jsx`

**Interfaces:**
- Consumes: `financeRepository.bankList, bankCreate, remittanceCandidates, matchRemittance, openInvoices, allocate, creditRefund, uploadEvidence`; `findExactSubsets`, `sumMoneyText`.
- Produces: `<BankReconciliation lang readOnly />` — record a bank line (direction, value date, amount text, reference, counterparty, purpose, customer account or contractor id, optional proof); list open lines; for a contractor remittance show candidates and refuse to match when `ambiguous` until the accountant picks one explicitly (radio) and when `noSingleMatch` (combined transfer) explain that it cannot be matched; for a customer receipt with an account, load open invoices, suggest exact subsets (`findExactSubsets(available, dues)`), let the accountant pick invoices (each allocated at its full due) and optionally add an earlier unallocated credit as a second source; approve a credit-balance refund.

- [ ] **Step 1: Write the failing test**

```jsx
// frontend/src/components/awFinance/BankReconciliation.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import BankReconciliation from './BankReconciliation';
import finance from '../../repositories/financeRepository';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-b', default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { bankList: jest.fn(), bankCreate: jest.fn(), remittanceCandidates: jest.fn(),
  matchRemittance: jest.fn(), openInvoices: jest.fn(), allocate: jest.fn(), creditRefund: jest.fn(), uploadEvidence: jest.fn(),
  statement: jest.fn().mockResolvedValue({ credits: [] }) } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));

test('R2-5: a 345.00 transfer is suggested against 115.00 + 230.00 and allocated in one call', async () => {
  finance.bankList.mockResolvedValue({ items: [{ id: 3, direction: 'in', purpose: 'customer_receipt', amount: '345.00', available: '345.00', customerAccountId: 7, bankReference: 'CO-T3', valueDate: '2026-12-09' }] });
  finance.openInvoices.mockResolvedValue({ items: [{ id: 21, number: 'EXT-115', due: '115.00' }, { id: 22, number: 'EXT-230', due: '230.00' }, { id: 23, number: 'EXT-500', due: '500.00' }] });
  finance.allocate.mockResolvedValue({ count: 2 });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<BankReconciliation lang="ar" readOnly={false} />); await flush(); });
  await act(async () => { container.querySelector('button[data-bank="3"]').click(); await flush(); });
  expect(container.querySelector('[data-suggestion="0"]').textContent).toContain('EXT-115');
  await act(async () => container.querySelector('button[data-apply-suggestion="0"]').click());
  await act(async () => { container.querySelector('button[data-action="allocate"]').click(); await flush(); });
  expect(finance.allocate).toHaveBeenCalledWith({ sources: [{ kind: 'bank_transaction', id: 3, amount: '345.00' }],
    invoices: [{ externalInvoiceId: 21, amount: '115.00' }, { externalInvoiceId: 22, amount: '230.00' }] }, 'k-b');
  await act(async () => root.unmount()); container.remove();
});

test('a combined contractor transfer is explained and cannot be matched', async () => {
  finance.bankList.mockResolvedValue({ items: [{ id: 4, direction: 'in', purpose: 'contractor_remittance', amount: '230.00', available: '230.00', contractorTechnicianId: 9, bankReference: 'RMT-AGG', valueDate: '2026-12-09' }] });
  finance.remittanceCandidates.mockResolvedValue({ candidates: [], ambiguous: false, noSingleMatch: true, openCustodyTotal: '230.00' });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<BankReconciliation lang="ar" readOnly={false} />); await flush(); });
  await act(async () => { container.querySelector('button[data-bank="4"]').click(); await flush(); });
  expect(container.textContent).toContain('تحويل مجمّع');
  expect(container.querySelector('button[data-action="match"]')).toBeNull();
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run to verify it fails** → FAIL.

- [ ] **Step 3: Implement**

```jsx
// frontend/src/components/awFinance/BankReconciliation.jsx
import React, { useEffect, useRef, useState } from 'react';
import { newCommandKey } from '../../repositories/awV2Repository';
import finance from '../../repositories/financeRepository';
import { findExactSubsets, formatSar, fromHalalas, isMoneyText, sumMoneyText, toHalalas } from '../../utils/awMoneyText';
import { awV2Message } from '../../utils/awV2';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const PURPOSES = [['customer_receipt', 'تحويل من عميل', 'Customer receipt'], ['contractor_remittance', 'توريد من مقاول', 'Contractor remittance'],
  ['contractor_payout', 'صرف لمقاول', 'Contractor payout'], ['customer_refund', 'رد لعميل', 'Customer refund'], ['unknown', 'غير معروف', 'Unknown']];

export default function BankReconciliation({ lang, readOnly }) {
  const ar = lang === 'ar';
  const [lines, setLines] = useState([]); const [selected, setSelected] = useState(null); const [error, setError] = useState('');
  const [candidates, setCandidates] = useState(null); const [pick, setPick] = useState(''); const [invoices, setInvoices] = useState([]); const [chosen, setChosen] = useState([]);
  const [credits, setCredits] = useState([]); const [useCredits, setUseCredits] = useState([]);
  const [form, setForm] = useState({ direction: 'in', valueDate: today(), amount: '', bankReference: '', counterparty: '', purpose: 'customer_receipt', customerAccountId: '', contractorTechnicianId: '' });
  const key = useRef(null);
  const load = () => finance.bankList({ open: '1' }).then((d) => setLines(d.items || [])).catch((e) => setError(awV2Message(e, lang)));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const open = async (line) => {
    setSelected(line); setCandidates(null); setInvoices([]); setChosen([]); setPick(''); setCredits([]); setUseCredits([]); key.current = null;
    try {
      if (line.purpose === 'contractor_remittance') setCandidates(await finance.remittanceCandidates(line.id));
      if (line.purpose === 'customer_receipt' && line.customerAccountId) {
        setInvoices((await finance.openInvoices(line.customerAccountId)).items || []);
        const statement = await finance.statement(line.customerAccountId, null);
        setCredits((statement.credits || []).filter((c) => c.available !== '0.00' && !(c.kind === 'bank_transaction' && c.id === line.id)));
      }
    } catch (e) { setError(awV2Message(e, lang)); }
  };
  const run = async (fn) => { key.current = key.current || newCommandKey(); try { await fn(key.current); key.current = null; setSelected(null); load(); } catch (e) { setError(awV2Message(e, lang)); } };
  const suggestions = selected && invoices.length && isMoneyText(selected.available) ? findExactSubsets(selected.available, invoices.map((i) => i.due)) : [];
  const chosenTotal = chosen.length ? sumMoneyText(chosen.map((i) => invoices[i].due)) : '0.00';
  // R2-6: earlier unallocated credits are consumed first, the selected transfer covers the remainder.
  const buildSources = () => {
    let need = toHalalas(chosenTotal); const sources = [];
    for (const index of useCredits) {
      if (need <= 0n) break;
      const available = toHalalas(credits[index].available); const take = available < need ? available : need;
      sources.push({ kind: credits[index].kind, id: credits[index].id, amount: fromHalalas(take) }); need -= take;
    }
    if (need > 0n) sources.push({ kind: 'bank_transaction', id: selected.id, amount: fromHalalas(need) });
    return sources;
  };
  return <div className="finance-grid">
    {!readOnly ? <form className="panel" onSubmit={(e) => { e.preventDefault(); if (!isMoneyText(form.amount)) { setError(ar ? 'المبلغ بصيغة 0.00' : 'Amount as 0.00'); return; }
      run((k) => finance.bankCreate({ direction: form.direction, valueDate: form.valueDate, amount: form.amount, bankReference: form.bankReference.trim(), counterparty: form.counterparty.trim(),
        purpose: form.purpose, ...(form.customerAccountId ? { customerAccountId: Number(form.customerAccountId) } : {}),
        ...(form.contractorTechnicianId ? { contractorTechnicianId: Number(form.contractorTechnicianId) } : {}) }, k)); }}>
      <h2>{ar ? 'تسجيل حركة من كشف البنك' : 'Record a bank statement line'}</h2>
      <label>{ar ? 'الاتجاه' : 'Direction'}<select value={form.direction} onChange={(e) => setForm((f) => ({ ...f, direction: e.target.value }))}><option value="in">{ar ? 'وارد' : 'In'}</option><option value="out">{ar ? 'صادر' : 'Out'}</option></select></label>
      <label>{ar ? 'تاريخ القيمة' : 'Value date'}<input type="date" value={form.valueDate} onChange={(e) => setForm((f) => ({ ...f, valueDate: e.target.value }))} /></label>
      <label>{ar ? 'المبلغ' : 'Amount'}<input inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.trim() }))} /></label>
      <label>{ar ? 'مرجع البنك' : 'Bank reference'}<input value={form.bankReference} onChange={(e) => setForm((f) => ({ ...f, bankReference: e.target.value }))} /></label>
      <label>{ar ? 'الطرف' : 'Counterparty'}<input value={form.counterparty} onChange={(e) => setForm((f) => ({ ...f, counterparty: e.target.value }))} /></label>
      <label>{ar ? 'الغرض' : 'Purpose'}<select value={form.purpose} onChange={(e) => setForm((f) => ({ ...f, purpose: e.target.value }))}>{PURPOSES.map(([v, a, en]) => <option key={v} value={v}>{ar ? a : en}</option>)}</select></label>
      <label>{ar ? 'رقم حساب العميل' : 'Customer account id'}<input inputMode="numeric" value={form.customerAccountId} onChange={(e) => setForm((f) => ({ ...f, customerAccountId: e.target.value.trim() }))} /></label>
      <label>{ar ? 'رقم المقاول' : 'Contractor id'}<input inputMode="numeric" value={form.contractorTechnicianId} onChange={(e) => setForm((f) => ({ ...f, contractorTechnicianId: e.target.value.trim() }))} /></label>
      <button type="submit" className="btn-primary">{ar ? 'تسجيل' : 'Record'}</button></form> : null}
    <article className="panel"><h2>{ar ? 'حركات بانتظار المطابقة' : 'Lines awaiting reconciliation'}</h2>
      <table className="aw2-table"><tbody>{lines.map((t) => <tr key={t.id}><td>{t.bankReference}</td><td>{t.valueDate}</td><td>{t.purpose}</td><td>{formatSar(t.amount, lang)}</td>
        <td>{t.available ? formatSar(t.available, lang) : '—'}</td><td><button type="button" className="btn-light" data-bank={t.id} onClick={() => open(t)}>{ar ? 'مطابقة' : 'Reconcile'}</button></td></tr>)}</tbody></table></article>
    {selected && candidates ? <article className="panel"><h3>{ar ? 'توريد المقاول' : 'Contractor remittance'} {selected.bankReference}</h3>
      {candidates.noSingleMatch ? <p className="aw2-badge aw2-state-warn">{ar ? 'تحويل مجمّع أو لا يطابق عهدة طلب واحد؛ لا يُعلَّم أي طلب كمورَّد. اطلب من المقاول تحويلًا مستقلًا لكل طلب.'
        : 'Combined or unmatched transfer; no request is marked remitted.'}</p> : <>
        {candidates.ambiguous ? <p className="aw2-badge aw2-state-warn">{ar ? 'أكثر من طلب بالمبلغ نفسه؛ تحقق واختر الطلب المقصود.' : 'Several requests have this amount; choose the intended one.'}</p> : null}
        {candidates.candidates.map((c) => <label key={c.requestId}><input type="radio" name="candidate" value={c.requestId} checked={pick === String(c.requestId)} onChange={() => setPick(String(c.requestId))} />{c.requestNumber} · {c.custodyBalance}</label>)}
        {!readOnly ? <button type="button" className="btn-primary" data-action="match" disabled={!pick} onClick={() => run((k) => finance.matchRemittance({ bankTransactionId: selected.id, requestId: Number(pick) }, k))}>{ar ? 'مطابقة' : 'Match'}</button> : null}</>}
    </article> : null}
    {selected && invoices.length ? <article className="panel"><h3>{ar ? 'تخصيص لفواتير العميل' : 'Allocate to invoices'} — {ar ? 'المتاح' : 'available'} {formatSar(selected.available, lang)}</h3>
      {suggestions.map((s, index) => <p key={index} data-suggestion={index}>{s.map((i) => `${invoices[i].number} (${invoices[i].due})`).join(' + ')}
        <button type="button" className="btn-light" data-apply-suggestion={index} onClick={() => { key.current = null; setChosen(s); }}>{ar ? 'اختيار' : 'Use'}</button></p>)}
      {invoices.map((inv, i) => <label key={inv.id}><input type="checkbox" checked={chosen.includes(i)} onChange={() => { key.current = null; setChosen((c) => (c.includes(i) ? c.filter((x) => x !== i) : [...c, i])); }} />{inv.number} · {inv.due}</label>)}
      <p>{ar ? 'المختار' : 'Selected'}: {formatSar(chosenTotal, lang)}</p>
      {credits.length ? <fieldset><legend>{ar ? 'أرصدة دائنة سابقة للحساب نفسه' : 'Earlier credits of this account'}</legend>
        {credits.map((c, i) => <label key={`${c.kind}-${c.id}`}><input type="checkbox" checked={useCredits.includes(i)}
          onChange={() => { key.current = null; setUseCredits((u) => (u.includes(i) ? u.filter((x) => x !== i) : [...u, i])); }} />{c.reference} · {c.date} · {c.available}</label>)}</fieldset> : null}
      {!readOnly ? <button type="button" className="btn-primary" data-action="allocate" disabled={!chosen.length} onClick={() => run((k) => finance.allocate({
        sources: buildSources(), invoices: chosen.map((i) => ({ externalInvoiceId: invoices[i].id, amount: invoices[i].due })) }, k))}>
        {ar ? 'تخصيص' : 'Allocate'}</button> : null}
    </article> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </div>;
}
```

- [ ] **Step 4: Run** → PASS. **Step 5: Commit**

```bash
git add frontend/src/components/awFinance/BankReconciliation.jsx frontend/src/components/awFinance/BankReconciliation.test.jsx
git commit -m "feat(aw-finance-ui): bank lines, remittance matching and exact invoice allocation

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 34: Contractor settlement (payables, payout batches, receivables) and refund execution

**Files:**
- Replace: `frontend/src/components/awFinance/ContractorSettlement.jsx`
- Create: `frontend/src/components/awFinance/ContractorSettlement.test.jsx`

**Interfaces:**
- Consumes: `financeRepository.payables, batches, createBatch, transferBatch, cancelBatch, receivables, offsetReceivable, refunds, verifyRefund, executeRefund, bankList, contractorStatement`; `sumMoneyText`.
- Produces: `<ContractorSettlement lang readOnly isSystemOwner />` — tabs: «جاهز للصرف» (ready payables grouped by contractor; select → batch with optional receivable offsets; the total shown is computed with `sumMoneyText` and must equal the transfer), «دفعات الصرف» (draft → confirm with an `out`/`contractor_payout` bank line of exactly `transferAmount`, or cancel with reason; `readOnly` admin sees the confirm button only when `isSystemOwner`), «الذمم» (open receivables; manual installation offset with external reference), «الردود» (approved company refunds → execute with an `out`/`customer_refund` bank line of equal amount; contractor refunds pending verification → verify; shows proof link).

- [ ] **Step 1: Write the failing test**

```jsx
// frontend/src/components/awFinance/ContractorSettlement.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ContractorSettlement from './ContractorSettlement';
import finance from '../../repositories/financeRepository';

jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-p', default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { payables: jest.fn(), batches: jest.fn(), createBatch: jest.fn(), transferBatch: jest.fn(),
  cancelBatch: jest.fn(), receivables: jest.fn(), offsetReceivable: jest.fn(), refunds: jest.fn(), verifyRefund: jest.fn(), executeRefund: jest.fn(), bankList: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => {
  finance.payables.mockResolvedValue({ items: [{ id: 1, requestNumber: 'AWR-1', contractorTechnicianId: 9, contractorName: 'م. فريق', amount: '200.00', status: 'ready', rule: 'net_of_vat_v1' },
    { id: 2, requestNumber: 'AWR-2', contractorTechnicianId: 9, contractorName: 'م. فريق', amount: '100.00', status: 'ready', rule: 'net_of_vat_v1' }] });
  finance.receivables.mockResolvedValue({ items: [{ id: 5, requestNumber: 'AWR-0', amount: '100.00', remaining: '100.00', status: 'open' }] });
  finance.batches.mockResolvedValue({ items: [] }); finance.refunds.mockResolvedValue({ items: [] }); finance.bankList.mockResolvedValue({ items: [] });
  finance.createBatch.mockResolvedValue({ id: 3, transferAmount: '200.00' });
});

test('a batch is the exact sum of selected payables minus offsets, sent as strings', async () => {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ContractorSettlement lang="ar" readOnly={false} isSystemOwner={false} />); await flush(); });
  await act(async () => { container.querySelector('input[data-payable="1"]').click(); container.querySelector('input[data-payable="2"]').click(); });
  await act(async () => { container.querySelector('input[data-offset="5"]').click(); });
  expect(container.querySelector('[data-batch-total]').textContent).toContain('200.00');
  await act(async () => { container.querySelector('button[data-action="create-batch"]').click(); await flush(); });
  expect(finance.createBatch).toHaveBeenCalledWith({ contractorTechnicianId: 9, payableIds: [1, 2], offsets: [{ receivableId: 5, amount: '100.00' }] }, 'k-p');
  expect(container.textContent).toContain('net_of_vat_v1');
  await act(async () => root.unmount()); container.remove();
});

test('admin without system-owner authority cannot confirm a transfer', async () => {
  finance.batches.mockResolvedValue({ items: [{ id: 3, status: 'draft', version: 1, transferAmount: '200.00', contractorTechnicianId: 9, items: [], offsets: [] }] });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ContractorSettlement lang="ar" readOnly isSystemOwner={false} />); await flush(); });
  await act(async () => { container.querySelector('button[data-tab="batches"]').click(); await flush(); });
  expect(container.querySelector('button[data-action="confirm-transfer"]')).toBeNull();
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run to verify it fails** → FAIL.

- [ ] **Step 3: Implement**

```jsx
// frontend/src/components/awFinance/ContractorSettlement.jsx
import React, { useEffect, useRef, useState } from 'react';
import { newCommandKey } from '../../repositories/awV2Repository';
import finance from '../../repositories/financeRepository';
import { formatSar, fromHalalas, toHalalas, sumMoneyText } from '../../utils/awMoneyText';
import { awV2Message } from '../../utils/awV2';

export default function ContractorSettlement({ lang, readOnly, isSystemOwner }) {
  const ar = lang === 'ar';
  const [tab, setTab] = useState('ready'); const [payables, setPayables] = useState([]); const [receivables, setReceivables] = useState([]);
  const [batches, setBatches] = useState([]); const [refunds, setRefunds] = useState([]); const [bankOut, setBankOut] = useState([]);
  const [selected, setSelected] = useState([]); const [offsets, setOffsets] = useState([]); const [error, setError] = useState('');
  const [offsetForm, setOffsetForm] = useState({ id: null, amount: '', externalReference: '' }); const key = useRef(null);
  const reload = () => Promise.all([finance.payables({ status: 'ready' }), finance.receivables({ open: '1' }), finance.batches(null), finance.refunds(null), finance.bankList({ open: '1' })])
    .then(([p, r, b, f, t]) => { setPayables(p.items || []); setReceivables(r.items || []); setBatches(b.items || []); setRefunds((f.items || []).filter((x) => x.status !== 'executed'));
      setBankOut((t.items || []).filter((x) => x.direction === 'out')); }).catch((e) => setError(awV2Message(e, lang)));
  useEffect(() => { reload(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const run = async (fn) => { key.current = key.current || newCommandKey(); try { await fn(key.current); key.current = null; setSelected([]); setOffsets([]); reload(); } catch (e) { setError(awV2Message(e, lang)); } };
  const chosen = payables.filter((p) => selected.includes(p.id));
  const contractorId = chosen[0]?.contractorTechnicianId;
  const offsetRows = receivables.filter((r) => offsets.includes(r.id));
  const itemsTotal = chosen.length ? sumMoneyText(chosen.map((p) => p.amount)) : '0.00';
  const offsetTotal = offsetRows.length ? sumMoneyText(offsetRows.map((r) => r.remaining)) : '0.00';
  const transfer = fromHalalas(toHalalas(itemsTotal) - toHalalas(offsetTotal));
  const tabs = [['ready', 'جاهز للصرف', 'Ready'], ['batches', 'دفعات الصرف', 'Batches'], ['receivables', 'الذمم', 'Receivables'], ['refunds', 'الردود', 'Refunds']];
  return <article className="panel">
    <div className="finance-tabs" role="tablist">{tabs.map(([k, a, e]) => <button key={k} type="button" role="tab" data-tab={k} className="btn-light" aria-selected={tab === k} onClick={() => setTab(k)}>{ar ? a : e}</button>)}</div>
    {tab === 'ready' ? <>
      <p className="muted">{ar ? 'مستحق المقاول = المحصّل من العميل بعد استبعاد الضريبة (قاعدة net_of_vat_v1). تُصرف مستحقات التركيب بتحويل منفصل.' : 'Payable = collected amount net of VAT (net_of_vat_v1). Installation payouts are a separate transfer.'}</p>
      <table className="aw2-table"><tbody>{payables.map((p) => <tr key={p.id}><td><input type="checkbox" data-payable={p.id} disabled={readOnly || (contractorId && p.contractorTechnicianId !== contractorId)}
        checked={selected.includes(p.id)} onChange={() => { key.current = null; setSelected((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id])); }} /></td>
        <td>{p.requestNumber}</td><td>{p.contractorName}</td><td>{formatSar(p.amount, lang)}</td><td>{p.rule}</td></tr>)}</tbody></table>
      {receivables.length ? <fieldset><legend>{ar ? 'خصم ذمم المقاول من هذه الدفعة' : 'Offset contractor receivables'}</legend>
        {receivables.map((r) => <label key={r.id}><input type="checkbox" data-offset={r.id} disabled={readOnly} checked={offsets.includes(r.id)}
          onChange={() => { key.current = null; setOffsets((o) => (o.includes(r.id) ? o.filter((x) => x !== r.id) : [...o, r.id])); }} />{r.requestNumber} · {r.remaining}</label>)}</fieldset> : null}
      <p data-batch-total>{ar ? 'مبلغ التحويل' : 'Transfer'}: <span className="aw2-amount">{formatSar(transfer, lang)}</span> ({itemsTotal} − {offsetTotal})</p>
      {!readOnly ? <button type="button" className="btn-primary" data-action="create-batch" disabled={!chosen.length || toHalalas(transfer) <= 0n}
        onClick={() => run((k) => finance.createBatch({ contractorTechnicianId: contractorId, payableIds: chosen.map((p) => p.id),
          offsets: offsetRows.map((r) => ({ receivableId: r.id, amount: r.remaining })) }, k))}>{ar ? 'إنشاء دفعة صرف' : 'Create payout batch'}</button> : null}
    </> : null}
    {tab === 'batches' ? batches.map((b) => <section key={b.id} className="aw2-card"><h3>#{b.id} · {b.status} · {formatSar(b.transferAmount, lang)}</h3>
      <p>{(b.items || []).map((i) => `${i.requestNumber} ${i.amount}`).join(' · ')}</p>
      {b.status === 'draft' && (!readOnly || isSystemOwner) ? <BatchTransfer batch={b} bankOut={bankOut} lang={lang} run={run} /> : null}
      {b.status === 'draft' && !readOnly ? <button type="button" className="btn-light" onClick={() => run((k) => finance.cancelBatch(b.id, { expectedVersion: b.version, reason: ar ? 'إلغاء الدفعة' : 'Batch canceled' }, k))}>{ar ? 'إلغاء الدفعة' : 'Cancel batch'}</button> : null}
    </section>) : null}
    {tab === 'receivables' ? <table className="aw2-table"><tbody>{receivables.map((r) => <tr key={r.id}><td>{r.requestNumber}</td><td>{r.amount}</td><td>{r.remaining}</td><td>{r.status}</td>
      <td>{!readOnly ? <button type="button" className="btn-light" onClick={() => setOffsetForm({ id: r.id, amount: r.remaining, externalReference: '' })}>{ar ? 'خصم من مستحقات التركيب' : 'Offset from installation pay'}</button> : null}</td></tr>)}</tbody></table> : null}
    {tab === 'receivables' && offsetForm.id ? <div className="aw2-card">
      <label>{ar ? 'المبلغ' : 'Amount'}<input inputMode="decimal" value={offsetForm.amount} onChange={(e) => setOffsetForm((f) => ({ ...f, amount: e.target.value.trim() }))} /></label>
      <label>{ar ? 'مرجع دفعة التركيب الخارجية' : 'External installation payout reference'}<input value={offsetForm.externalReference} onChange={(e) => setOffsetForm((f) => ({ ...f, externalReference: e.target.value }))} /></label>
      <button type="button" className="btn-primary" disabled={!offsetForm.externalReference.trim()} onClick={() => run((k) => finance.offsetReceivable(offsetForm.id,
        { amount: offsetForm.amount, externalReference: offsetForm.externalReference.trim() }, k)).then(() => setOffsetForm({ id: null, amount: '', externalReference: '' }))}>{ar ? 'تسجيل الخصم' : 'Record offset'}</button></div> : null}
    {tab === 'refunds' ? refunds.map((f) => <section key={f.id} className="aw2-card"><h3>{f.requestNumber} · {formatSar(f.amount, lang)} · {f.payer} · {f.status}</h3>
      {!readOnly && f.payer === 'contractor' && f.status === 'executed_pending_verification' ? <button type="button" className="btn-primary"
        onClick={() => run((k) => finance.verifyRefund(f.id, { expectedVersion: f.version }, k))}>{ar ? 'تحقق من إثبات رد المقاول' : 'Verify contractor refund'}</button> : null}
      {!readOnly && f.payer === 'company' && f.status === 'approved' ? <select defaultValue="" onChange={(e) => e.target.value && run((k) => finance.executeRefund(f.id, { expectedVersion: f.version, bankTransactionId: Number(e.target.value) }, k))}>
        <option value="">{ar ? 'اختر حركة الرد من كشف البنك' : 'Choose the refund bank line'}</option>
        {bankOut.filter((t) => t.purpose === 'customer_refund' && t.amount === f.amount).map((t) => <option key={t.id} value={t.id}>{t.bankReference} · {t.valueDate}</option>)}</select> : null}
    </section>) : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </article>;
}

function BatchTransfer({ batch, bankOut, lang, run }) {
  const ar = lang === 'ar'; const [bankId, setBankId] = useState('');
  const options = bankOut.filter((t) => t.purpose === 'contractor_payout' && t.contractorTechnicianId === batch.contractorTechnicianId && t.amount === batch.transferAmount);
  return <p><select value={bankId} onChange={(e) => setBankId(e.target.value)}><option value="">{ar ? 'حركة التحويل للمقاول' : 'Payout bank line'}</option>
    {options.map((t) => <option key={t.id} value={t.id}>{t.bankReference} · {t.valueDate}</option>)}</select>
    <button type="button" className="btn-primary" data-action="confirm-transfer" disabled={!bankId}
      onClick={() => run((k) => finance.transferBatch(batch.id, { expectedVersion: batch.version, bankTransactionId: Number(bankId) }, k))}>{ar ? 'تأكيد التحويل' : 'Confirm transfer'}</button></p>;
}
```

`fin_read_refunds` returns `requestNumber`; `fin_read_bank_transactions` returns `contractorTechnicianId` and `purpose` — both are used above.

- [ ] **Step 4: Run** → PASS. **Step 5: Commit**

```bash
git add frontend/src/components/awFinance/ContractorSettlement.jsx frontend/src/components/awFinance/ContractorSettlement.test.jsx
git commit -m "feat(aw-finance-ui): contractor payables, payout batches, receivables and refund execution

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 35: Reports, the system-owner settings page and the operations-manager order chip

**Files:**
- Replace: `frontend/src/components/awFinance/FinanceReports.jsx`
- Create: `frontend/src/pages/FinanceSettingsPage.jsx`, `frontend/src/pages/FinanceSettingsPage.test.jsx`, `frontend/src/components/awFinance/AwOrderFinanceSummary.jsx`, `frontend/src/components/awFinance/AwOrderFinanceSummary.test.jsx`
- Modify: `frontend/src/App.js` (route `/admin/finance-settings`), `frontend/src/pages/OperationsOrderPage.jsx:59-69` (render the chip under the order view)

**Interfaces:**
- Produces: `<FinanceReports lang />` (reconciliation counts/totals, invariants with «سليم/يوجد خلل», awaiting-external-invoice list, XLSX buttons); `<FinanceSettingsPage />` (system owner: company profile versions form — legal names, VAT, CR, address, city, postal code, phone, email — and settings — payout owner threshold, late-collection minutes; non-owners see «هذه الصفحة لمالك النظام فقط»); `<AwOrderFinanceSummary orderId lang />` (renders nothing when `awHttp` is false or there are no requests; otherwise request number, status and payment state text, no bank data).

- [ ] **Step 1: Write the failing tests**

```jsx
// frontend/src/pages/FinanceSettingsPage.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import FinanceSettingsPage from './FinanceSettingsPage';
import finance from '../repositories/financeRepository';
import useAwStatus from '../hooks/useAwStatus';

jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k-s', default: {} }));
jest.mock('../repositories/financeRepository', () => ({ __esModule: true, default: { supplierProfile: jest.fn(), saveSupplierProfile: jest.fn(), settings: jest.fn(), saveSettings: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));

test('non-owners cannot edit; the owner saves the company identity as entered, not seeded', async () => {
  finance.supplierProfile.mockResolvedValue({ configured: false });
  finance.settings.mockResolvedValue({ version: 1, payoutOwnerThreshold: '0.00', lateCollectionMinutes: 30 });
  finance.saveSupplierProfile.mockResolvedValue({ id: 1, version: 1 });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  useAwStatus.mockReturnValue({ loading: false, financeHttp: true, isSystemOwner: false });
  await act(async () => { root.render(<FinanceSettingsPage />); await flush(); });
  expect(container.textContent).toContain('لمالك النظام فقط');
  expect(container.querySelector('form[data-form="supplier"]')).toBeNull();
  useAwStatus.mockReturnValue({ loading: false, financeHttp: true, isSystemOwner: true });
  await act(async () => { root.render(<FinanceSettingsPage />); await flush(); });
  const set = (name, value) => act(() => { const el = container.querySelector(`input[name="${name}"]`);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
  set('legalNameAr', 'شركة التركيب المحترف السريع'); set('legalNameEn', 'Altarkib Almuharif Alsarie Company');
  set('vatNumber', '313011062100003'); set('crNumber', '7050108765'); set('addressLine', 'حي الغدير، اللؤلؤ'); set('city', 'سيهات/القطيف'); set('postalCode', '32451');
  await act(async () => { container.querySelector('form[data-form="supplier"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  expect(finance.saveSupplierProfile).toHaveBeenCalledWith(expect.objectContaining({ legalNameAr: 'شركة التركيب المحترف السريع', legalNameEn: 'Altarkib Almuharif Alsarie Company',
    vatNumber: '313011062100003', crNumber: '7050108765' }), 'k-s');
  await act(async () => root.unmount()); container.remove();
});
```

```jsx
// frontend/src/components/awFinance/AwOrderFinanceSummary.test.jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AwOrderFinanceSummary from './AwOrderFinanceSummary';
import repository from '../../repositories/awV2Repository';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, default: { orderSummary: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

test('shows payment state text and nothing when the flag is off', async () => {
  repository.orderSummary.mockResolvedValue({ items: [{ requestNumber: 'AWR-2026-000004', status: 'ready_to_execute', buyerKind: 'individual', grossTotal: '115.00', paymentState: 'paid' }] });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  useAwStatus.mockReturnValue({ loading: false, awHttp: true });
  await act(async () => { root.render(<AwOrderFinanceSummary orderId="41" lang="ar" />); await new Promise((r) => setTimeout(r, 0)); });
  expect(container.textContent).toContain('AWR-2026-000004');
  expect(container.textContent).toContain('مدفوع');
  useAwStatus.mockReturnValue({ loading: false, awHttp: false });
  await act(async () => { root.render(<AwOrderFinanceSummary orderId="41" lang="ar" />); });
  expect(container.textContent).toBe('');
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run to verify they fail** → FAIL.

- [ ] **Step 3: Implement**

```jsx
// frontend/src/pages/FinanceSettingsPage.jsx
import React, { useEffect, useRef, useState } from 'react';
import { useLang } from '../context/LangContext';
import useAwStatus from '../hooks/useAwStatus';
import { newCommandKey } from '../repositories/awV2Repository';
import finance from '../repositories/financeRepository';
import { awV2Message } from '../utils/awV2';
import '../components/awFinance/AwFinance.css';

const FIELDS = [['legalNameAr', 'الاسم النظامي بالعربية', 'Legal name (Arabic)'], ['legalNameEn', 'الاسم النظامي بالإنجليزية', 'Legal name (English)'],
  ['brandNameAr', 'العلامة التجارية', 'Brand'], ['vatNumber', 'رقم التسجيل الضريبي', 'VAT number'], ['crNumber', 'الرقم الوطني الموحد/السجل', 'CR / unified number'],
  ['addressLine', 'العنوان', 'Address'], ['city', 'المدينة', 'City'], ['postalCode', 'الرمز البريدي', 'Postal code'], ['phone', 'الهاتف', 'Phone'], ['email', 'البريد', 'Email']];

export default function FinanceSettingsPage() {
  const { lang } = useLang(); const ar = lang === 'ar'; const status = useAwStatus();
  const [profile, setProfile] = useState(Object.fromEntries(FIELDS.map(([k]) => [k, '']))); const [current, setCurrent] = useState(null);
  const [settings, setSettings] = useState(null); const [message, setMessage] = useState(''); const key = useRef(null);
  useEffect(() => {
    if (!status.isSystemOwner || !status.financeHttp) return;
    finance.supplierProfile().then((p) => { setCurrent(p); if (p.configured) setProfile(Object.fromEntries(FIELDS.map(([k]) => [k, p[k] || '']))); }).catch((e) => setMessage(awV2Message(e, lang)));
    finance.settings().then(setSettings).catch((e) => setMessage(awV2Message(e, lang)));
  }, [status.isSystemOwner, status.financeHttp, lang]);
  if (status.loading) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  const shell = (children) => <section className="page-shell" data-section="finance" dir={ar ? 'rtl' : 'ltr'}><header className="panel"><h1>{ar ? 'بيانات المنشأة المالية' : 'Company finance settings'}</h1></header>{children}</section>;
  if (!status.isSystemOwner) return shell(<article className="panel"><p role="status">{ar ? 'هذه الصفحة لمالك النظام فقط.' : 'System owner only.'}</p></article>);
  if (!status.financeHttp) return shell(<article className="panel"><p role="status">{ar ? 'هذه الشاشة غير مفعّلة بعد.' : 'This screen is not enabled yet.'}</p></article>);
  const save = async (event) => {
    event.preventDefault(); key.current = key.current || newCommandKey();
    try { const saved = await finance.saveSupplierProfile(Object.fromEntries(FIELDS.map(([k]) => [k, profile[k].trim()])), key.current); key.current = null;
      setMessage(ar ? `حُفظ الإصدار ${saved.version}.` : `Saved version ${saved.version}.`); } catch (e) { setMessage(awV2Message(e, lang)); }
  };
  const saveSettings = async (event) => {
    event.preventDefault();
    try { setSettings({ ...settings, ...(await finance.saveSettings({ expectedVersion: settings.version, payoutOwnerThreshold: settings.payoutOwnerThreshold,
      lateCollectionMinutes: Number(settings.lateCollectionMinutes) }, newCommandKey())) }); setMessage(ar ? 'حُفظت الإعدادات.' : 'Settings saved.'); }
    catch (e) { setMessage(awV2Message(e, lang)); }
  };
  return shell(<div className="finance-grid">
    <form className="panel" data-form="supplier" onSubmit={save}><h2>{ar ? 'بيانات المنشأة (البائع)' : 'Company (seller) profile'}</h2>
      <p className="muted">{ar ? 'كل حفظ ينشئ إصدارًا جديدًا ولا يغيّر السجلات السابقة. لا تُصدر RentIT فواتير ضريبية في هذه المرحلة.' : 'Each save creates a new version. RentIT issues no tax invoices in this phase.'}</p>
      {current?.configured ? <p>{ar ? 'الإصدار الحالي' : 'Current version'}: {current.version}</p> : null}
      {FIELDS.map(([k, a, e]) => <label key={k}>{ar ? a : e}<input name={k} value={profile[k]} onChange={(ev) => { key.current = null; setProfile((p) => ({ ...p, [k]: ev.target.value })); }} /></label>)}
      <button className="btn-primary" type="submit">{ar ? 'حفظ إصدار جديد' : 'Save new version'}</button></form>
    {settings ? <form className="panel" data-form="settings" onSubmit={saveSettings}><h2>{ar ? 'إعدادات المحاسبة' : 'Accounting settings'}</h2>
      <label>{ar ? 'حد تأكيد المالك لدفعات الصرف (ر.س)' : 'Owner confirmation threshold (SAR)'}<input name="payoutOwnerThreshold" inputMode="decimal" value={settings.payoutOwnerThreshold}
        onChange={(e) => setSettings((s) => ({ ...s, payoutOwnerThreshold: e.target.value.trim() }))} /></label>
      <label>{ar ? 'دقائق علامة التسجيل المتأخر' : 'Late recording minutes'}<input name="lateCollectionMinutes" inputMode="numeric" value={settings.lateCollectionMinutes}
        onChange={(e) => setSettings((s) => ({ ...s, lateCollectionMinutes: e.target.value.trim() }))} /></label>
      <button className="btn-primary" type="submit">{ar ? 'حفظ' : 'Save'}</button></form> : null}
    {message ? <p role="status">{message}</p> : null}
  </div>);
}
```

```jsx
// frontend/src/components/awFinance/AwOrderFinanceSummary.jsx
import React, { useEffect, useState } from 'react';
import useAwStatus from '../../hooks/useAwStatus';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Status } from '../../utils/awV2';

const PAYMENT = { awaiting: ['بانتظار الدفع', 'Awaiting payment', 'warn'], paid: ['مدفوع', 'Paid', 'ok'], refund_pending: ['بانتظار الرد', 'Refund pending', 'warn'],
  refunded: ['رُدّ المبلغ', 'Refunded', 'info'], canceled: ['ملغى', 'Canceled', 'bad'], closed: ['مغلق ماليًا', 'Closed', 'ok'] };
export default function AwOrderFinanceSummary({ orderId, lang }) {
  const status = useAwStatus(); const [items, setItems] = useState([]); const ar = lang === 'ar';
  useEffect(() => { if (status.awHttp && orderId) repository.orderSummary(orderId).then((d) => setItems(d.items || [])).catch(() => setItems([])); }, [status.awHttp, orderId]);
  if (!status.awHttp || !items.length) return null;
  return <section className="panel" data-section="finance"><h2>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h2>
    {items.map((i) => { const p = PAYMENT[i.paymentState] || PAYMENT.awaiting; return <p key={i.requestNumber}>{i.requestNumber} · {awV2Status(i.status, lang)} · {formatSar(i.grossTotal, lang)} ·{' '}
      <span className={`aw2-badge aw2-state-${p[2]}`}>{ar ? p[0] : p[1]}</span></p>; })}</section>;
}
```

```jsx
// frontend/src/components/awFinance/FinanceReports.jsx
import React, { useEffect, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { awV2Message } from '../../utils/awV2';

const LABELS = { unverifiedReceipts: ['تحصيلات لم يُتحقق منها', 'Unverified receipts'], lateRecordings: ['تسجيلات متأخرة', 'Late recordings'],
  pendingRemittances: ['عهد بانتظار التوريد', 'Pending remittances'], unallocatedBankIn: ['تحويلات غير مخصصة', 'Unallocated transfers'],
  approvedRefundsNotExecuted: ['ردود معتمدة لم تُنفذ', 'Approved refunds not executed'], awaitingExternalInvoice: ['بانتظار فاتورة خارجية', 'Awaiting external invoice'],
  readyToClose: ['جاهز للإغلاق', 'Ready to close'], payablesReady: ['مستحقات جاهزة للصرف', 'Payables ready'], openReceivables: ['ذمم مفتوحة', 'Open receivables'] };
export default function FinanceReports({ lang }) {
  const ar = lang === 'ar'; const [rec, setRec] = useState(null); const [inv, setInv] = useState(null); const [error, setError] = useState('');
  useEffect(() => { finance.report('reconciliation').then(setRec).catch((e) => setError(awV2Message(e, lang))); finance.report('invariants').then(setInv).catch(() => setInv(null)); }, [lang]);
  const count = (v) => (v && typeof v === 'object' ? v.count : v);
  return <div className="finance-grid">
    <article className="panel"><h2>{ar ? 'المطابقة اليومية' : 'Daily reconciliation'}</h2>
      {rec ? <table className="aw2-table"><tbody>{Object.keys(LABELS).map((k) => <tr key={k}><td>{LABELS[k][ar ? 0 : 1]}</td><td>{count(rec[k]) ?? 0}</td><td>{rec[k]?.total ?? ''}</td></tr>)}</tbody></table> : null}
      <button type="button" className="btn-light" onClick={() => finance.downloadReport('reconciliation').catch((e) => setError(awV2Message(e, lang)))}>{ar ? 'تنزيل Excel' : 'Download Excel'}</button>
      <button type="button" className="btn-light" onClick={() => finance.downloadReport('awaiting-external-invoice').catch((e) => setError(awV2Message(e, lang)))}>{ar ? 'تنزيل قائمة بانتظار فاتورة خارجية' : 'Download awaiting-invoice list'}</button></article>
    <article className="panel"><h2>{ar ? 'فحوص السلامة' : 'Integrity checks'}</h2>
      {inv ? <p className={`aw2-badge aw2-state-${inv.ok ? 'ok' : 'bad'}`}>{inv.ok ? (ar ? 'سليم' : 'OK') : (ar ? 'يوجد خلل — راجع التفاصيل' : 'Problem found')}</p> : null}
      {inv && !inv.ok ? <pre>{JSON.stringify(inv, null, 2)}</pre> : null}</article>
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </div>;
}
```

`frontend/src/App.js` — import `FinanceSettingsPage` next to line 21 and add after the Task 30 admin routes:
`<Route path="/admin/finance-settings" element={<ProtectedRoute allowedRoles={['admin']}><FinanceSettingsPage /></ProtectedRoute>} />`

`frontend/src/pages/OperationsOrderPage.jsx` — import `AwOrderFinanceSummary` and render `<AwOrderFinanceSummary orderId={orderId} lang={lang} />` right after the `<section className="panel operations-order-page-content">…</section>` block (line 69).

`frontend/src/pages/OperationsOrderPage.test.jsx` renders the page (line 24); after its existing `jest.mock` lines (6-14) add
`jest.mock('../components/awFinance/AwOrderFinanceSummary', () => ({ __esModule: true, default: () => null }));` so the existing assertions are unaffected.

- [ ] **Step 4: Run** — the two new tests plus `src/pages/OperationsOrderPage.test.jsx` → PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/awFinance/FinanceReports.jsx frontend/src/pages/FinanceSettingsPage.jsx frontend/src/pages/FinanceSettingsPage.test.jsx frontend/src/components/awFinance/AwOrderFinanceSummary.jsx frontend/src/components/awFinance/AwOrderFinanceSummary.test.jsx frontend/src/App.js frontend/src/pages/OperationsOrderPage.jsx frontend/src/pages/OperationsOrderPage.test.jsx
git commit -m "feat(aw-finance-ui): finance reports, system-owner company settings and operations order chip

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 36: Workspace guides, documentation and the PR 5 gate

**Files:**
- Modify: `frontend/src/data/workspaceGuides.js:1029,1096` (accountant and admin guides), `ARCHITECTURE.md` (frontend routes for finance), `API.md` (link the screens to the routes, one table)

- [ ] **Step 1: Guides** — accountant guide: «طوابير القرارات»، «سجّل حركة البنك ثم طابقها»، «سجّل مرجع الفاتورة الخارجية قبل الإغلاق»، «دفعات صرف المقاول = مجموع المستحقات الجاهزة صافيًا من الضريبة»؛ admin guide: «المحاسبة للعرض فقط، والإلغاء الكامل متاح»؛ system-owner note: «أدخل بيانات المنشأة من بيانات المنشأة المالية».

- [ ] **Step 2: PR 5 gate**

```bash
cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2
cd frontend && node --test cloudflare/*.test.mjs
cd frontend && node_modules/.bin/eslint "src/**/*.{js,jsx}"
cd frontend && node ../scripts/generate-excel-import-asset.mjs && node scripts/prepare-pdf-assets.mjs && NODE_OPTIONS=--max-old-space-size=3072 GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false node_modules/.bin/react-scripts build && node scripts/harden-build.mjs
cd frontend && node scripts/validate-staging-config.mjs
cd frontend && node ../scripts/generate-excel-import-asset.mjs && node scripts/prepare-pdf-assets.mjs && REACT_APP_SUPABASE_URL=https://vujcasxqmzltfmstijwu.supabase.co REACT_APP_LICENSE_API_ORIGIN= NODE_OPTIONS=--max-old-space-size=3072 GENERATE_SOURCEMAP=false INLINE_RUNTIME_CHUNK=false node_modules/.bin/react-scripts build && node scripts/harden-build.mjs && node scripts/validate-staging-build.mjs
```
Expected: all pass, `visualGuard.test.js` and `tokens.test.js` unchanged and green.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/data/workspaceGuides.js ARCHITECTURE.md API.md
git commit -m "docs(aw-finance-ui): workspace guides and screen-to-route documentation

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## PR 6 — Accountant alerts

Branch `feat/aw-finance-alerts`. Ruling 6: accounting owns the next body of `create_operational_notification` (adds `accountant`); the quality plan rebases its own change on this one.

### Task 37: `accountant` notifications and one-time alert claims

**Files:**
- Create: `supabase/migrations/20261209110000_aw_accountant_alerts.sql`, `supabase/tests/aw_finance_alerts.sql`
- Modify: `supabase/tests/run_aw_finance_checks.sh` (append the file), `edge-api/test/awFinanceMigrations.test.js`

**Interfaces:**
- Consumes: `public.create_operational_notification(bigint, text, text, text, bigint, text)` (`supabase/migrations/20261022165650_operational_notification_outbox.sql:11-62`), queues from Task 14.
- Produces: `finance_alert_claims (kind, subject_id, claimed_at)` unique `(kind, subject_id)`; `fin_claim_accountant_alerts(p_limit integer default 50) returns jsonb` → `{ claimed, notified }`. Kinds: `pricing_pending`, `execution_review`, `cancellation_requested`, `late_collection`, `refund_pending_verification`, `awaiting_external_invoice`, `unremitted_custody_24h`. Notification `kind = 'aw_finance'`, `target_role = 'accountant'`, one per active accountant per claim.

- [ ] **Step 1: Write the failing checks**

```sql
-- supabase/tests/aw_finance_alerts.sql
begin;
do $$
declare acc bigint; tmu bigint; tm bigint; so bigint; pipe bigint; res jsonb; before_count bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'al.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'al.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', tmu, 'manager', '0500000000', 'E2E') returning id into tm;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type) values ('[CHECK] c', '0500000020', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('al_pipe', 'بند', 'Item', 'متر', 'm', 100.00, 'decimal', 50, acc, acc) returning id into pipe;
  perform public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1',
    'discountRequested', '10.00', 'discountReason', 'x')), null, gen_random_uuid(), repeat('a', 64), tmu);
  -- The notification function now accepts the accountant role.
  perform public.create_operational_notification(acc, 'check', 'body', 'aw_finance', null, 'accountant');
  select count(*) into before_count from public.notifications where user_id = acc and kind = 'aw_finance';
  res := public.fin_claim_accountant_alerts(50);
  if (res->>'claimed')::int < 1 then raise exception 'pricing alert not claimed %', res; end if;
  if (select count(*) from public.notifications where user_id = acc and kind = 'aw_finance') <= before_count then raise exception 'accountant not notified'; end if;
  res := public.fin_claim_accountant_alerts(50);
  if (res->>'claimed')::int <> 0 then raise exception 'alerts must be claimed once %', res; end if;
  raise notice 'aw_finance_alerts: ok';
end;
$$;
rollback;
```

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_alerts.sql` — Expected: FAIL (`invalid notification role` or missing function).

- [ ] **Step 2: Write the migration**

```sql
-- supabase/migrations/20261209110000_aw_accountant_alerts.sql
-- Owner decision 18: accounting adds 'accountant' to create_operational_notification; the quality
-- plan adds its role on top of this body. Only the role list line changes; CREATE OR REPLACE keeps
-- owner, ACL, security and search_path. The guard refuses to run unless the reviewed line occurs once.
do $aw$
declare
  target regprocedure := 'public.create_operational_notification(bigint,text,text,text,bigint,text)'::regprocedure;
  old_line constant text := 'if p_target_role not in ('''', ''admin'', ''operations_manager'', ''technician'', ''customer_service'', ''excel_uploader'') then';
  new_line constant text := 'if p_target_role not in ('''', ''admin'', ''operations_manager'', ''technician'', ''customer_service'', ''excel_uploader'', ''accountant'') then';
  definition text := pg_get_functiondef(target);
begin
  if position(new_line in definition) > 0 then return; end if;
  if (length(definition) - length(replace(definition, old_line, ''))) / length(old_line) <> 1 then
    raise exception 'AW alerts guard: create_operational_notification does not hold the reviewed role list exactly once';
  end if;
  execute replace(definition, old_line, new_line);
end
$aw$;

create table public.finance_alert_claims (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('pricing_pending', 'execution_review', 'cancellation_requested', 'late_collection',
    'refund_pending_verification', 'awaiting_external_invoice', 'unremitted_custody_24h')),
  subject_id bigint not null,
  claimed_at timestamptz not null default now(),
  unique (kind, subject_id)
);
create trigger finance_alert_claims_append_only before update or delete on public.finance_alert_claims
  for each row execute function public.guard_aw_finance_append_only();
alter table public.finance_alert_claims enable row level security;
revoke all on public.finance_alert_claims from public, anon, authenticated, service_role;
grant select, insert on public.finance_alert_claims to service_role;
grant usage, select on sequence public.finance_alert_claims_id_seq to service_role;

create or replace function public.fin_claim_accountant_alerts(p_limit integer default 50)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c record; claimed integer := 0; notified integer := 0; u record; inserted bigint;
  titles constant jsonb := '{"pricing_pending":"طلب أعمال إضافية بانتظار قرار التسعير","execution_review":"تنفيذ أعمال إضافية بانتظار المراجعة",
    "cancellation_requested":"طلب إلغاء أعمال إضافية","late_collection":"تحصيل سُجّل متأخرًا","refund_pending_verification":"إثبات رد بانتظار التحقق",
    "awaiting_external_invoice":"طلب بانتظار مرجع الفاتورة الخارجية","unremitted_custody_24h":"مبلغ لدى المقاول لم يُورَّد خلال 24 ساعة"}';
begin
  for c in
    select * from (
      select 'pricing_pending' as kind, r.id as subject_id, r.request_number as label from public.aw_requests r where r.status = 'pricing_pending'
      union all select 'execution_review', r.id, r.request_number from public.aw_requests r where r.status = 'execution_reported'
      union all select 'cancellation_requested', r.id, r.request_number from public.aw_requests r where r.status = 'ready_to_execute' and r.cancellation_requested_at is not null
      union all select 'late_collection', f.id, r.request_number from public.finance_customer_receipts f join public.aw_requests r on r.id = f.request_id where f.late_recording
      union all select 'refund_pending_verification', f.id, r.request_number from public.finance_refunds f join public.aw_requests r on r.id = f.request_id where f.status = 'executed_pending_verification'
      union all select 'awaiting_external_invoice', r.id, r.request_number from public.aw_requests r where public.aw_queue_predicate('awaiting_external_invoice', r)
      union all select 'unremitted_custody_24h', f.id, r.request_number from public.finance_customer_receipts f join public.aw_requests r on r.id = f.request_id
        where f.status = 'recorded' and f.method = 'contractor_collected' and f.recorded_at < now() - interval '24 hours'
    ) pending
    where not exists (select 1 from public.finance_alert_claims a where a.kind = pending.kind and a.subject_id = pending.subject_id)
    order by kind, subject_id
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  loop
    insert into public.finance_alert_claims (kind, subject_id) values (c.kind, c.subject_id)
      on conflict (kind, subject_id) do nothing returning id into inserted;
    if inserted is null then continue; end if;
    claimed := claimed + 1;
    for u in select x.id from public.users x where x.status = 'active'
      and (x.role = 'accountant' or exists (select 1 from public.user_workspace_roles w where w.user_id = x.id and w.role = 'accountant')) loop
      perform public.create_operational_notification(u.id, titles->>c.kind, c.label, 'aw_finance', null, 'accountant');
      notified := notified + 1;
    end loop;
  end loop;
  return jsonb_build_object('claimed', claimed, 'notified', notified);
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_claim_accountant_alerts')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
```

- [ ] **Step 3: Static test**

```js
// edge-api/test/awFinanceMigrations.test.js (append)
test("accountant alerts change only the role list of create_operational_notification", async () => {
  const sql = await migration("20261209110000_aw_accountant_alerts.sql");
  assert.match(sql, /'excel_uploader'', ''accountant''\) then'/);
  assert.match(sql, /does not hold the reviewed role list exactly once/);
  assert.match(sql, /unique \(kind, subject_id\)/);
  assert.doesNotMatch(sql, /create or replace function public\.create_operational_notification/);
});
```

- [ ] **Step 4: Run** — `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_alerts.sql` and `cd edge-api && node --test test/awFinanceMigrations.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261209110000_aw_accountant_alerts.sql supabase/tests/aw_finance_alerts.sql supabase/tests/run_aw_finance_checks.sh edge-api/test/awFinanceMigrations.test.js
git commit -m "feat(aw-finance): accountant notifications with one-time alert claims

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 38: Worker cron sweep for accountant alerts

**Files:**
- Create: `edge-api/src/services/awFinanceAlerts.js`, `edge-api/test/awFinanceAlerts.test.js`
- Modify: `edge-api/src/db/awFinanceRpc.js` (add `claimAlerts`), `edge-api/src/services/applicationService.js:371-380` (inside `scheduled`, before the monitoring-cron early return)

**Interfaces:**
- Produces: `FINANCE_RPC.claimAlerts = spec("fin_claim_accountant_alerts", ["limit"])`; `isAwFinanceAlertsEnabled(env): boolean` (both `AW_V2_HTTP_ENABLED` and `FINANCE_HTTP_ENABLED` are `"true"`); `isInvariantWindow(scheduledTime): boolean`; `runAwFinanceAlerts(env, { getDatabase, scheduledTime }): Promise<{ claimed, notified }>`.

- [ ] **Step 1: Write the failing test**

```js
// edge-api/test/awFinanceAlerts.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { isAwFinanceAlertsEnabled, isInvariantWindow, runAwFinanceAlerts } from "../src/services/awFinanceAlerts.js";

test("alerts run only when both accounting HTTP flags are on", () => {
  assert.equal(isAwFinanceAlertsEnabled({}), false);
  assert.equal(isAwFinanceAlertsEnabled({ AW_V2_HTTP_ENABLED: "true" }), false);
  assert.equal(isAwFinanceAlertsEnabled({ AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true" }), true);
});

test("the sweep claims at most 50 alerts per run and checks invariants only at 03:00 Riyadh", async () => {
  const calls = [];
  const finance = { claimAlerts: async (args) => (calls.push(["claim", args]), { claimed: 2, notified: 4 }), invariants: async () => (calls.push(["invariants"]), { ok: true }) };
  const result = await runAwFinanceAlerts({}, { getDatabase: () => ({ finance }), scheduledTime: Date.parse("2026-12-09T12:00:00Z") });
  assert.deepEqual(calls, [["claim", { limit: 50 }]]);
  assert.deepEqual(result, { claimed: 2, notified: 4 });
  await runAwFinanceAlerts({}, { getDatabase: () => ({ finance }), scheduledTime: Date.parse("2026-12-09T00:05:00Z") }); // 03:05 Riyadh
  assert.deepEqual(calls.at(-1), ["invariants"]);
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T00:15:00Z")), false);
});
```

- [ ] **Step 2: Implement**

```js
// edge-api/src/services/awFinanceAlerts.js
// Accountant alerts (accounting phase 1): one notification per subject and kind, claimed in SQL.
// Once a night (03:00-03:09 Riyadh) the sweep also runs the ledger invariants and logs any breach.
export const isAwFinanceAlertsEnabled = (env = {}) => env.AW_V2_HTTP_ENABLED === "true" && env.FINANCE_HTTP_ENABLED === "true";
export function isInvariantWindow(scheduledTime) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(scheduledTime));
  const hour = Number(parts.find((p) => p.type === "hour").value); const minute = Number(parts.find((p) => p.type === "minute").value);
  return hour === 3 && minute < 10;
}
export async function runAwFinanceAlerts(env, { getDatabase, scheduledTime = Date.now() }) {
  const finance = getDatabase(env).finance;
  const result = await finance.claimAlerts({ limit: 50 });
  if (isInvariantWindow(scheduledTime)) {
    const invariants = await finance.invariants({});
    if (!invariants?.ok) console.error("AW finance invariants failed", { invariants: JSON.stringify(invariants).slice(0, 1000) });
  }
  return result;
}
```

In `awFinanceRpc.js` add to `FINANCE_RPC`: `claimAlerts: spec("fin_claim_accountant_alerts", ["limit"]),`.

In `applicationService.js` import both helpers and, right after the day-close block (line 377) and before `if (handleMonitoringAlertCron(...))`, add:

```js
    if (isAwFinanceAlertsEnabled(env)) {
      ctx.waitUntil(runAwFinanceAlerts(createRuntimeDatabaseEnv(env), { getDatabase, scheduledTime: event?.scheduledTime ?? Date.now() })
        .catch((error) => console.error("AW finance alerts failed", { error: String(error?.message || error || "") })));
    }
```

- [ ] **Step 3: Run** — `cd edge-api && node --test test/awFinanceAlerts.test.js test/awFinanceAdapterContract.test.js` → PASS.

- [ ] **Step 4: Commit**

```bash
git add edge-api/src/services/awFinanceAlerts.js edge-api/test/awFinanceAlerts.test.js edge-api/src/db/awFinanceRpc.js edge-api/src/services/applicationService.js
git commit -m "feat(aw-finance): cron sweep for accountant alerts behind the accounting flags

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 39: Documentation and the PR 6 gate

- [ ] **Step 1: DATABASE.md** — one paragraph: the role-list change to `create_operational_notification` (guarded line replacement, idempotent), `finance_alert_claims`, the seven alert kinds, and that the quality plan must rebase its notification change on this body.
- [ ] **Step 2: API.md** — note that accountant notifications use the existing notification endpoints with `kind = 'aw_finance'`.
- [ ] **Step 3: Gate**

```bash
cd edge-api && node --test test/*.test.js
cd edge-api && node_modules/.bin/eslint "src/**/*.js" "scripts/**/*.mjs"
cd edge-api && node ./scripts/validate-staging-config.mjs
cd edge-api && node ./scripts/validate-staging-config.mjs && node_modules/.bin/wrangler deploy --config wrangler.toml --dry-run --env staging
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_alerts.sql
```
Staging (owner approval at the time): apply the migration to `vujcasxqmzltfmstijwu`, migration parity, advisors.

- [ ] **Step 4: Commit**

```bash
git add DATABASE.md API.md
git commit -m "docs(aw-finance): accountant alerts

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## PR 7 — Staging E2E, enablement and cut-over readiness

Branch `feat/aw-finance-staging-e2e`. Every mutating spec uses only `[E2E]` data on `https://staging.trkeebpro.app`; Production is never touched.

### Task 40: Staging seed: accountant account, `[E2E]` order, catalog item and company

**Files:**
- Modify: `scripts/seed-staging-e2e.mjs:243-360` (`buildSeedAccounts`: add `accountant`), add `seedStagingAwFixtures(client, { technicianId, accountantUserId })`; `tests/seed-staging-e2e.test.js`

**Interfaces:**
- Produces: account `{ key: 'accountant', name: '[E2E] Staging Accountant', email: env.E2E_ACCOUNTANT_EMAIL || 'e2e.accountant@staging.trkeebpro.app', role: 'accountant', workspaceRoles: ['accountant'] }`; fixtures (idempotent by marker): one `[E2E] AW v2` service order per spec family (`individual`, `discount`, `company`, `cancel`) assigned to the `[E2E]` technician in status `scheduled`; catalog item code `e2e_aw_item` («[E2E] بند اختبار», 100.00, decimal, max 50) — a Staging test fixture, not one of the 15 production items; company account «[E2E] شركة اختبار» (VAT `300000000000003`, CR `1010101010`). Env for specs: `E2E_ACCOUNTANT_EMAIL`, `E2E_ACCOUNTANT_PASSWORD`, `E2E_AW_V2_ENABLED`.

- [ ] **Step 1: Failing unit test**

```js
// tests/seed-staging-e2e.test.js (append)
test('seed accounts include an [E2E] accountant on the Staging domain', () => {
  const accounts = buildSeedAccounts({ E2E_STAGING_PASSWORD: 'x'.repeat(24) });
  const accountant = accounts.find((a) => a.key === 'accountant');
  assert.equal(accountant.role, 'accountant');
  assert.deepEqual(accountant.workspaceRoles, ['accountant']);
  assert.match(accountant.email, /@staging\.trkeebpro\.app$/);
  assert.match(accountant.name, /^\[E2E\]/);
});
```

(`buildSeedAccounts` derives `sharedPassword` from `E2E_STAGING_PASSWORD || E2E_PASSWORD`, `scripts/seed-staging-e2e.mjs:244-246`.)

- [ ] **Step 2: Implement**

In `buildSeedAccounts` add after the `customerService` definition (same shape as lines 263-286):

```js
    {
      key: 'accountant',
      name: '[E2E] Staging Accountant',
      email: normalizeEmail(env.E2E_ACCOUNTANT_EMAIL || 'e2e.accountant@staging.trkeebpro.app'),
      password: env.E2E_ACCOUNTANT_PASSWORD ? buildStagingAuthPassword(env.E2E_ACCOUNTANT_PASSWORD) : sharedPassword,
      role: 'accountant',
      workspaceRoles: ['accountant'],
    },
    {
      key: 'accountant2',
      name: '[E2E] Staging Accountant 2',
      email: normalizeEmail(env.E2E_ACCOUNTANT2_EMAIL || 'e2e.accountant2@staging.trkeebpro.app'),
      password: env.E2E_ACCOUNTANT2_PASSWORD ? buildStagingAuthPassword(env.E2E_ACCOUNTANT2_PASSWORD) : sharedPassword,
      role: 'accountant',
      workspaceRoles: ['accountant'],
    },
```

Add the fixture seeder after `seedStagingOperationsOrder` (ends line 492). Unlike that fixture it never deletes an order: AW requests reference orders with `on delete restrict`, so an existing `[E2E]` AW order is reused.

```js
// Additional works accounting phase 1 fixtures (Staging only, [E2E]-marked). Each spec family gets its own order,
// found by phone, assigned to the [E2E] technician manager (who is also the contractor).
export const STAGING_AW_ORDER_PHONES = Object.freeze({ individual: '0500990001', discount: '0500990002', company: '0500990003', cancel: '0500990004' });

async function ensureStagingAwOrder(client, actorId, technicianManagerId, family) {
  const requestNumber = `E2E-AW-${family.toUpperCase()}`;
  const { data: existing, error: readError } = await client.from('service_orders').select('id').eq('request_number', requestNumber).maybeSingle();
  failOn(readError, `read ${requestNumber}`);
  if (existing?.id) return Number(existing.id);
  const { data, error } = await client.from('service_orders').insert({
    customer_name: `[E2E] AW v2 ${family}`, request_number: requestNumber, phone: STAGING_AW_ORDER_PHONES[family],
    address: 'Isolated Staging E2E fixture', address_text: 'Isolated Staging E2E fixture', ac_type: 'split', service_category: 'split_installation',
    status: 'pending', source: 'e2e_staging', closure_policy: 'internal_direct', city_code: 'riyadh', district: 'E2E Riyadh', ac_count: 1,
    scheduled_date: '2030-01-01', notes: 'Managed only by scripts/seed-staging-e2e.mjs (AW v2)', created_by_user_id: actorId,
  }).select('id').single();
  failOn(error, `create ${requestNumber}`);
  const { data: assignment, error: assignmentError } = await client.rpc('apply_manual_order_assignment', {
    p_order_id: Number(data.id), p_expected_technician_id: null, p_technician_id: technicianManagerId,
    p_audit_entry: { reason: 'Assign isolated Staging AW v2 fixture' }, p_actor: { id: actorId, role: 'admin' }, p_request_context: {}, p_notifications: [],
  });
  failOn(assignmentError, `assign ${requestNumber}`);
  if (assignment?.outcome !== 'updated') throw new Error(`${requestNumber} assignment did not update: ${assignment?.outcome || 'unknown'}`);
  return Number(data.id);
}

export async function seedStagingAwFixtures(client, { adminUserId, accountantUserId, technicianManagerId }) {
  assertStagingTarget(client?.supabaseUrl);
  const { data: catalog, error: catalogError } = await client.rpc('read_additional_work_catalog', { p_include_inactive: true });
  failOn(catalogError, 'read AW catalog');
  if (!(catalog?.items || []).some((item) => item.code === 'e2e_aw_item')) {
    const { error } = await client.rpc('save_additional_work_catalog', {
      p_expected_catalog_version: catalog.catalogVersion, p_actor_user_id: accountantUserId, p_actor_role: 'accountant', p_worker_request_id: 'seed-staging-e2e',
      p_items: [{ code: 'e2e_aw_item', labelAr: '[E2E] بند اختبار', labelEn: '[E2E] Test item', unitAr: 'متر', unitEn: 'm', referenceUnitPrice: 100,
        quantityKind: 'decimal', maxQuantity: 50, requiresPhoto: false, status: 'active', sortOrder: 9999, reason: 'Staging E2E fixture' }] });
    failOn(error, 'create [E2E] AW catalog item');
  }
  const orders = {};
  for (const family of Object.keys(STAGING_AW_ORDER_PHONES)) orders[family] = await ensureStagingAwOrder(client, Number(adminUserId), Number(technicianManagerId), family);
  const { data: accounts, error: accountsError } = await client.rpc('fin_read_customer_accounts', { p_query: '[E2E] شركة اختبار', p_cursor_id: null, p_limit: 5 });
  failOn(accountsError, 'read [E2E] company account');
  if (!(accounts?.items || []).length) {
    const { error } = await client.rpc('fin_save_customer_account', { p_account_id: null, p_expected_version: null,
      p_payload: { kind: 'company', legalName: '[E2E] شركة اختبار', vatStatus: 'registered', vatNumber: '300000000000003', crNumber: '1010101010',
        address: { city: 'Riyadh', line: '[E2E]' } },
      p_idempotency_key: crypto.randomUUID(), p_fingerprint: '0'.repeat(64), p_actor_user_id: Number(accountantUserId), p_worker_request_id: 'seed-staging-e2e' });
    failOn(error, 'create [E2E] company account');
  }
  return orders;
}
```

Call `seedStagingAwFixtures` from the seed entry point right after `seedStagingOperationsOrder(...)`, passing the admin user id, the accountant user id (from the accounts ensured by `buildSeedAccounts`) and the technician-manager technician id already resolved for the operations fixture. Add a unit test in `tests/seed-staging-e2e.test.js` with a fake client (`{ supabaseUrl: STAGING_SUPABASE_URL, from: () => …, rpc: async (name) => … }`) asserting that an existing `E2E-AW-INDIVIDUAL` order is reused (no `insert`, no `delete`) and that the catalog item is created only when absent.

- [ ] **Step 3: Run** — `node --test tests/seed-staging-e2e.test.js` → PASS.

- [ ] **Step 4: Commit**

```bash
git add scripts/seed-staging-e2e.mjs tests/seed-staging-e2e.test.js
git commit -m "test(aw-finance): Staging E2E accountant, AW orders, catalog item and company fixtures

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 41: Staging Playwright specs

**Files:**
- Create: `tests/staging-aw-v2-readonly.spec.js`, `tests/staging-aw-v2-individual.spec.js`, `tests/staging-aw-v2-discount.spec.js`, `tests/staging-aw-v2-company.spec.js`, `tests/staging-aw-v2-cancel-after-payout.spec.js`, `tests/aw-v2-e2e-helpers.js`

**Interfaces:**
- Consumes: `tests/staging-test.js` (`test`, `expect`), `buildStagingAuthPassword` (`scripts/seed-staging-e2e.mjs:239`), Task 40 fixtures.
- Produces (in `tests/aw-v2-e2e-helpers.js`): `AW_V2_ON`, `hasCredentials(...roles)`, `riyadhToday()`, `signInAs(page, role)` (`technician` = the `[E2E]` technician manager, `accountant`, `accountant2`, `admin`), `api(page, method, path, body?, key?)` (`Idempotency-Key: randomUUID()` for writes), `findE2EOrder(page, family): orderId`, `bankLine(page, body): bankTransactionId`, `shareText(total, part, whole)` (BigInt mirror of `aw_share`). Extra env: `E2E_ACCOUNTANT2_EMAIL`, `E2E_ACCOUNTANT2_PASSWORD` (a second `[E2E]` accountant for decision 12; add it to `buildSeedAccounts` with key `accountant2` in Task 40).

- [ ] **Step 1: Helpers**

```js
// tests/aw-v2-e2e-helpers.js
import { randomUUID } from 'node:crypto';
import { expect } from './staging-test.js';
import { STAGING_AW_ORDER_PHONES, buildStagingAuthPassword } from '../scripts/seed-staging-e2e.mjs';

export const AW_V2_ON = process.env.E2E_AW_V2_ENABLED === 'true';
// The [E2E] technician manager owns the AW fixture orders and is also their contractor.
const CREDS = {
  technician: [process.env.E2E_TECHNICIAN_MANAGER_EMAIL, process.env.E2E_TECHNICIAN_MANAGER_PASSWORD, /\/technician/],
  accountant: [process.env.E2E_ACCOUNTANT_EMAIL, process.env.E2E_ACCOUNTANT_PASSWORD, /\/accountant/],
  accountant2: [process.env.E2E_ACCOUNTANT2_EMAIL, process.env.E2E_ACCOUNTANT2_PASSWORD, /\/accountant/],
  admin: [process.env.E2E_ADMIN_EMAIL || process.env.E2E_STAGING_EMAIL, process.env.E2E_ADMIN_PASSWORD || process.env.E2E_STAGING_PASSWORD, /\/admin/],
};
export const hasCredentials = (...roles) => roles.every((role) => CREDS[role]?.[0] && CREDS[role]?.[1]);
export const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

export async function signInAs(page, role) {
  const [email, password, home] = CREDS[role];
  await page.context().clearCookies();
  await page.addInitScript(() => window.localStorage.setItem('lang', 'ar'));
  await page.goto('/signin');
  await page.locator('input[name="email"]').fill(String(email).trim());
  await page.locator('input[name="password"]').fill(buildStagingAuthPassword(String(password).trim()));
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(home, { timeout: 20_000 });
}

export async function api(page, method, path, body, key = randomUUID()) {
  const options = method === 'GET' ? {} : { data: body ?? {}, headers: { 'Idempotency-Key': key } };
  const response = await page.request[method.toLowerCase()](`/api${path}`, options);
  return { status: response.status(), body: await response.json().catch(() => ({})), key };
}

// Same search the existing Staging spec uses (tests/staging-auth.spec.js:208-217).
export async function findE2EOrder(page, family) {
  const phone = STAGING_AW_ORDER_PHONES[family];
  const res = await api(page, 'GET', `/technician/orders?page=1&pageSize=50&search=${encodeURIComponent(phone)}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  const order = (res.body.orders || []).find((o) => String(o.phone || '') === phone);
  expect(order, `[E2E] AW v2 ${family} order must be seeded by scripts/seed-staging-e2e.mjs`).toBeTruthy();
  return String(order.numericId || order.id).replace(/^ORD-/i, '');
}

export async function bankLine(page, body) {
  const res = await api(page, 'POST', '/accounting/bank-transactions', { valueDate: riyadhToday(), counterparty: '[E2E]', ...body,
    bankReference: `${body.bankReference}-${randomUUID().slice(0, 8)}` });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id;
}

export function shareText(totalText, part, whole) {
  const [w, f] = totalText.split('.'); const total = BigInt(w) * 100n + BigInt(f);
  const n = total * BigInt(part); const d = BigInt(whole); const q = (2n * n + d) / (2n * d);
  return `${q / 100n}.${String(q % 100n).padStart(2, '0')}`;
}
```

- [ ] **Step 2: Read-only spec**

```js
// tests/staging-aw-v2-readonly.spec.js
// @ts-check
import { expect, test } from './staging-test.js';
import { AW_V2_ON, api, hasCredentials, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe('AW v2 read-only checks on Staging', () => {
  test.skip(!AW_V2_ON || !hasCredentials('accountant', 'admin'), 'Staging AW v2 flags and accounts are required.');

  test('accountant queues, counts, reports and invariants respond', async ({ page }) => {
    await signInAs(page, 'accountant');
    expect((await api(page, 'GET', '/aw/status')).body).toMatchObject({ awHttp: true, financeHttp: true });
    expect((await api(page, 'GET', '/accounting/aw-requests/counts')).status).toBe(200);
    const invariants = await api(page, 'GET', '/accounting/aw-reports/invariants');
    expect(invariants.status).toBe(200);
    expect(invariants.body.ok).toBe(true);
    await page.goto('/accountant/requests');
    await expect(page.locator('[data-section="finance"]')).toBeVisible();
  });

  test('admin opens /admin/accounting and cannot write accounting records', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/admin/accounting');
    await expect(page.getByRole('heading', { name: 'المحاسبة' })).toBeVisible();
    const res = await api(page, 'POST', '/accounting/bank-transactions', { direction: 'in', valueDate: '2026-12-09', amount: '1.00', bankReference: 'E2E-NO', purpose: 'unknown' });
    expect(res.status).toBe(403);
  });
});
```

- [ ] **Step 3: Individual flow spec (`[E2E] AW v2 individual` order only)**

```js
// tests/staging-aw-v2-individual.spec.js
// @ts-check
import { randomUUID } from 'node:crypto';
import { expect, test } from './staging-test.js';
import { AW_V2_ON, api, bankLine, findE2EOrder, hasCredentials, riyadhToday, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });
test.describe('AW v2 individual: list price, exact collection, execution, reference, close', () => {
  test.skip(!AW_V2_ON || !hasCredentials('technician', 'accountant'), 'Staging AW v2 flags and accounts are required.');
  let requestId;

  test('technician submits a list item and collects exactly 115.00 once', async ({ page }) => {
    await signInAs(page, 'technician');
    const orderId = await findE2EOrder(page, 'individual');
    const context = await api(page, 'GET', `/technician/orders/${orderId}/aw-quote-context`);
    test.skip(Boolean(context.body.openRootRequestId), 'A previous run left an open request; the accountant cancel step below clears it.');
    const item = context.body.items.find((i) => i.labelAr.startsWith('[E2E]'));
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'individual', lines: [{ catalogItemId: item.id, quantity: '1' }] });
    expect(submitted.status).toBe(201);
    expect(submitted.body).toMatchObject({ status: 'awaiting_payment', grossTotal: '115.00', nextAction: 'collect_full' });
    requestId = submitted.body.id; const version = submitted.body.version;
    for (const wrong of ['100.00', '115.01']) {
      const res = await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: version, amount: wrong, receivedAt: new Date().toISOString() });
      expect(res.body.code).toBe('AW_AMOUNT_MISMATCH');
    }
    const key = randomUUID(); const body = { expectedVersion: version, amount: '115.00', receivedAt: new Date().toISOString() };
    expect((await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, body, key)).body.status).toBe('ready_to_execute');
    expect((await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, body, key)).body.replayed).toBe(true);
    const detail = await api(page, 'GET', `/technician/aw-requests/${requestId}`);
    const report = await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`,
      { expectedVersion: detail.body.version, lines: detail.body.lines.map((l) => ({ lineId: l.id, executedQuantity: l.orderedQuantity })) });
    expect(report.body.status).toBe('execution_reported');
  });

  test('accountant matches the remittance, reviews, records the external invoice and closes', async ({ page }) => {
    test.skip(!requestId, 'No request from the previous step.');
    await signInAs(page, 'accountant');
    let file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    const bankId = await bankLine(page, { direction: 'in', amount: '115.00', bankReference: `E2E-RMT-${requestId}`, purpose: 'contractor_remittance',
      contractorTechnicianId: file.body.contractorTechnicianId });
    expect((await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: bankId, requestId })).status).toBe(200);
    file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    expect(file.body.payable).toMatchObject({ status: 'ready', amount: '100.00', rule: 'net_of_vat_v1' });
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.body.version, action: 'approve', supplyDate: riyadhToday() });
    expect(file.body.status).toBe('execution_approved');
    expect((await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.body.version })).body.code).toBe('AW_EXTERNAL_INVOICE_REQUIRED');
    await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: '115.00' });
    file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    expect((await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.body.version })).body.status).toBe('closed');
  });
});
```

- [ ] **Step 4: Discount, company and cancel-after-payout specs**

```js
// tests/staging-aw-v2-discount.spec.js
// @ts-check
import { expect, test } from './staging-test.js';
import { AW_V2_ON, api, bankLine, findE2EOrder, hasCredentials, riyadhToday, shareText, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });
test.describe('AW v2 discount and partial quantity (spec examples 103.50 and 31.05 shape)', () => {
  test.skip(!AW_V2_ON || !hasCredentials('technician', 'accountant'), 'Staging AW v2 flags and accounts are required.');
  let requestId; let gross;
  test('discount blocks collection until the accountant approves', async ({ page }) => {
    await signInAs(page, 'technician');
    const orderId = await findE2EOrder(page, 'discount');
    const context = await api(page, 'GET', `/technician/orders/${orderId}/aw-quote-context`);
    test.skip(Boolean(context.body.openRootRequestId), 'An open request remains from a previous run.');
    const item = context.body.items.find((i) => i.labelAr.startsWith('[E2E]'));
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'individual',
      lines: [{ catalogItemId: item.id, quantity: '10', discountRequested: '100.00', discountReason: '[E2E] عرض' }] });
    requestId = submitted.body.id;
    const blocked = await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: submitted.body.version, amount: submitted.body.grossTotal, receivedAt: new Date().toISOString() });
    expect(blocked.body.code).toBe('AW_COLLECTION_BLOCKED_PENDING_DECISION');
  });
  test('accountant approves; technician collects the discounted total and reports 7 of 10', async ({ page }) => {
    await signInAs(page, 'accountant');
    let file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/pricing-decision`, { expectedVersion: file.body.version, lines: [{ lineId: file.body.lines[0].id, discount: 'approve' }], note: '' });
    expect(file.body.grossTotal).toBe('1035.00');
    gross = file.body.grossTotal;
    await signInAs(page, 'technician');
    let detail = await api(page, 'GET', `/technician/aw-requests/${requestId}`);
    detail = await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: detail.body.version, amount: gross, receivedAt: new Date().toISOString() });
    expect(detail.body.status).toBe('ready_to_execute');
    detail = await api(page, 'GET', `/technician/aw-requests/${requestId}`);
    const report = await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`, { expectedVersion: detail.body.version,
      lines: [{ lineId: detail.body.lines[0].id, executedQuantity: '7', shortfallReason: '[E2E] نقص 3' }] });
    expect(report.body.status).toBe('execution_reported');
  });
  test('accountant approves the refund share, records invoice and credit note, refunds by transfer and closes', async ({ page }) => {
    await signInAs(page, 'accountant');
    let file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    const remit = await bankLine(page, { direction: 'in', amount: gross, bankReference: `E2E-RMT-${requestId}`, purpose: 'contractor_remittance', contractorTechnicianId: file.body.contractorTechnicianId });
    await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: remit, requestId });
    file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.body.version, action: 'approve', supplyDate: riyadhToday() });
    const refund = file.body.refund;
    expect(refund.amount).toBe(shareText(gross, 3, 10));
    const invoice = await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: gross });
    await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'credit_note', number: `E2E-CN-${requestId}`, issueDate: riyadhToday(),
      grossAmount: refund.amount, originalInvoiceId: invoice.body.id, refundId: refund.id });
    const out = await bankLine(page, { direction: 'out', amount: refund.amount, bankReference: `E2E-RF-${requestId}`, purpose: 'customer_refund' });
    expect((await api(page, 'POST', `/accounting/aw-refunds/${refund.id}/execute`, { expectedVersion: refund.version, bankTransactionId: out })).status).toBe(200);
    file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    expect((await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.body.version })).body.status).toBe('closed');
  });
});
```

```js
// tests/staging-aw-v2-company.spec.js
// @ts-check
import { expect, test } from './staging-test.js';
import { AW_V2_ON, api, bankLine, findE2EOrder, hasCredentials, riyadhToday, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });
test.describe('AW v2 company: approval, partial execution, external invoice, allocation, payout', () => {
  test.skip(!AW_V2_ON || !hasCredentials('technician', 'accountant'), 'Staging AW v2 flags and accounts are required.');
  let requestId; let invoiceId; let finalGross; let accountId;
  test('technician submits for a company; accountant assigns buyer and records approval', async ({ page }) => {
    await signInAs(page, 'technician');
    const orderId = await findE2EOrder(page, 'company');
    const context = await api(page, 'GET', `/technician/orders/${orderId}/aw-quote-context`);
    test.skip(Boolean(context.body.openRootRequestId), 'An open request remains from a previous run.');
    const item = context.body.items.find((i) => i.labelAr.startsWith('[E2E]'));
    requestId = (await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'company', lines: [{ catalogItemId: item.id, quantity: '10' }] })).body.id;
    await signInAs(page, 'accountant');
    accountId = (await api(page, 'GET', `/accounting/customer-accounts?q=${encodeURIComponent('[E2E] شركة اختبار')}`)).body.items[0].id;
    let file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/buyer`, { expectedVersion: file.body.version, customerAccountId: accountId });
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/company-approval`, { expectedVersion: file.body.version, representativeName: '[E2E] ممثل',
      approvedGross: file.body.grossTotal, reference: `E2E-PO-${requestId}` });
    expect(file.body.status).toBe('ready_to_execute');
  });
  test('technician reports 7 of 10; accountant reviews with a due date and records the invoice', async ({ page }) => {
    await signInAs(page, 'technician');
    let detail = await api(page, 'GET', `/technician/aw-requests/${requestId}`);
    await api(page, 'POST', `/technician/aw-requests/${requestId}/execution-report`, { expectedVersion: detail.body.version,
      lines: [{ lineId: detail.body.lines[0].id, executedQuantity: '7', shortfallReason: '[E2E] نقص' }] });
    await signInAs(page, 'accountant');
    let file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    const due = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + 30 * 864e5));
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.body.version, action: 'approve', supplyDate: riyadhToday(), invoiceDueDate: due });
    finalGross = file.body.finalGrossTotal;
    expect(finalGross).toBe('805.00');
    invoiceId = (await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`, issueDate: riyadhToday(), grossAmount: finalGross })).body.id;
  });
  test('one transfer settles the invoice; the payable becomes ready; the request closes', async ({ page }) => {
    await signInAs(page, 'accountant');
    const bankId = await bankLine(page, { direction: 'in', amount: finalGross, bankReference: `E2E-CO-${requestId}`, purpose: 'customer_receipt', customerAccountId: accountId });
    const allocation = await api(page, 'POST', '/accounting/allocations', { sources: [{ kind: 'bank_transaction', id: bankId, amount: finalGross }], invoices: [{ externalInvoiceId: invoiceId, amount: finalGross }] });
    expect(allocation.status).toBe(200);
    const file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    expect(file.body.payable).toMatchObject({ status: 'ready', amount: '700.00' });
    expect((await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.body.version })).body.status).toBe('closed');
  });
});
```

(`[E2E]` item 100.00 × 10 → approved gross 1150.00; executed 7 → final gross `1150.00 − round(1150.00 × 3/10, 2) = 805.00`, final net `700.00`.)

```js
// tests/staging-aw-v2-cancel-after-payout.spec.js
// @ts-check
import { expect, test } from './staging-test.js';
import { AW_V2_ON, api, bankLine, findE2EOrder, hasCredentials, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });
test.describe('AW v2 full cancellation after the contractor was paid (R3-7)', () => {
  test.skip(!AW_V2_ON || !hasCredentials('technician', 'accountant', 'accountant2'), 'Two Staging accountants are needed for the payout confirmation rule.');
  let requestId; let contractorId; let batch;
  test('paid, remitted and paid out to the contractor', async ({ page }) => {
    await signInAs(page, 'technician');
    const orderId = await findE2EOrder(page, 'cancel');
    const context = await api(page, 'GET', `/technician/orders/${orderId}/aw-quote-context`);
    test.skip(Boolean(context.body.openRootRequestId), 'An open request remains from a previous run.');
    const item = context.body.items.find((i) => i.labelAr.startsWith('[E2E]'));
    const submitted = await api(page, 'POST', `/technician/orders/${orderId}/aw-requests`, { buyerKind: 'individual', lines: [{ catalogItemId: item.id, quantity: '1' }] });
    requestId = submitted.body.id;
    await api(page, 'POST', `/technician/aw-requests/${requestId}/collections`, { expectedVersion: submitted.body.version, amount: '115.00', receivedAt: new Date().toISOString() });
    await signInAs(page, 'accountant');
    const file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    contractorId = file.body.contractorTechnicianId;
    const remit = await bankLine(page, { direction: 'in', amount: '115.00', bankReference: `E2E-RMT-${requestId}`, purpose: 'contractor_remittance', contractorTechnicianId: contractorId });
    await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: remit, requestId });
    batch = (await api(page, 'POST', '/accounting/payout-batches', { contractorTechnicianId: contractorId, payableIds: [file.body.payable.id], offsets: [] })).body;
    expect(batch.transferAmount).toBe('100.00');
    const out = await bankLine(page, { direction: 'out', amount: '100.00', bankReference: `E2E-PAY-${requestId}`, purpose: 'contractor_payout', contractorTechnicianId: contractorId });
    await signInAs(page, 'accountant2');
    expect((await api(page, 'POST', `/accounting/payout-batches/${batch.id}/transfer`, { expectedVersion: batch.version, bankTransactionId: out })).status).toBe(200);
  });
  test('full cancel refunds 115.00 and opens a 100.00 receivable on the contractor', async ({ page }) => {
    await signInAs(page, 'accountant');
    let file = await api(page, 'GET', `/accounting/aw-requests/${requestId}`);
    file = await api(page, 'POST', `/accounting/aw-requests/${requestId}/cancel`, { expectedVersion: file.body.version, reason: '[E2E] إلغاء بعد الصرف' });
    expect(file.body.status).toBe('cancellation_pending_refund');
    expect(file.body.refund).toMatchObject({ amount: '115.00', payer: 'company' });
    const receivables = await api(page, 'GET', `/accounting/contractor-receivables?contractorId=${contractorId}&open=1`);
    expect(receivables.body.items.some((r) => r.requestNumber === file.body.requestNumber && r.amount === '100.00')).toBe(true);
    const out = await bankLine(page, { direction: 'out', amount: '115.00', bankReference: `E2E-RF-${requestId}`, purpose: 'customer_refund' });
    await api(page, 'POST', `/accounting/aw-refunds/${file.body.refund.id}/execute`, { expectedVersion: file.body.refund.version, bankTransactionId: out });
    expect((await api(page, 'GET', `/accounting/aw-requests/${requestId}`)).body.status).toBe('canceled_refunded');
  });
});
```

Every spec guards its order with `test.skip(Boolean(context.body.openRootRequestId), …)`; when a run is interrupted, an accountant clears the leftover with «إلغاء كامل» on `/accountant/requests` (it is `[E2E]` data) before the next run. Mutations touch only the four `[E2E] AW v2` orders, the `[E2E]` catalog item and the `[E2E]` company account.

- [ ] **Step 5: Run (Staging, owner approval for the enablement in Task 42 first)**

```bash
E2E_AW_V2_ENABLED=true node_modules/.bin/playwright test tests/staging-aw-v2-readonly.spec.js
E2E_AW_V2_ENABLED=true node_modules/.bin/playwright test tests/staging-aw-v2-individual.spec.js tests/staging-aw-v2-discount.spec.js tests/staging-aw-v2-company.spec.js tests/staging-aw-v2-cancel-after-payout.spec.js
```
Without `E2E_AW_V2_ENABLED=true` every spec is skipped (safe default in CI).

- [ ] **Step 6: Commit**

```bash
git add tests/aw-v2-e2e-helpers.js tests/staging-aw-v2-readonly.spec.js tests/staging-aw-v2-individual.spec.js tests/staging-aw-v2-discount.spec.js tests/staging-aw-v2-company.spec.js tests/staging-aw-v2-cancel-after-payout.spec.js
git commit -m "test(aw-finance): Staging Playwright specs for individual, discount, company and cancel-after-payout

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 42: Staging enablement, cut-over runbook and the final gate

**Files:**
- Modify: `edge-api/wrangler.toml` (`[env.staging.vars]` only: the four flags to `"true"` — owner approval required), `API.md`, `DATABASE.md`, `ARCHITECTURE.md` (state), `docs/superpowers/plans/2026-12-09-accounting-phase1-implementation.md` (record evidence links in the PR, not here)

- [ ] **Step 1: Ask the owner (Arabic) for approval of each remote step**, one message listing: apply migrations to Staging; deploy the Staging Worker and frontend; set the four flags to `"true"` in `[env.staging.vars]`; run the seed and the Playwright specs. Do nothing remote until each is approved.

- [ ] **Step 2: Staging enablement (after approval)** — change only `[env.staging.vars]`; keep `[vars]` (Production) at `"false"`; run `cd edge-api && node ./scripts/validate-staging-config.mjs` (must show `aw_finance_flags_off_in_production` ok) and the remote gate (`ops:staging-gate:remote` → `edge-api` `staging:gate:remote`): `cd edge-api && node ./scripts/validate-staging-config.mjs --remote`.

- [ ] **Step 3: Evidence** — run Task 41 specs; record in the PR: migration parity output, advisor results, spec results, `GET /api/accounting/aw-reports/invariants` showing `ok: true`.

- [ ] **Step 4: Cut-over runbook (documentation only; Production needs separate owner approvals)** — add to `ARCHITECTURE.md` (or `docs/` runbook referenced from it) the ordered Production steps: (1) verified backup; (2) restamped migrations applied; (3) Worker and frontend deployed with flags `"false"`; (4) system owner enters the company profile on `/admin/finance-settings`; (5) accountant enters the 15 catalog items; (6) read-only inventory of November requests since 2026-11-22 and their external invoice references (separate approval); (7) `AW_V2_HTTP_ENABLED`/`FINANCE_HTTP_ENABLED` on for accountants to rehearse; (8) `AW_V2_WRITES_ENABLED`/`FINANCE_WRITES_ENABLED` on, which makes November writes read-only (catalog writes continue); rollback = turn the write flags off (no data loss; November writes resume only if the owner re-enables them).

- [ ] **Step 5: Final gate (whole repository)**

```bash
cd edge-api && node --test test/*.test.js && node_modules/.bin/eslint "src/**/*.js" "scripts/**/*.mjs" && node ./scripts/validate-staging-config.mjs
cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 && node --test cloudflare/*.test.mjs && node_modules/.bin/eslint "src/**/*.{js,jsx}" && node scripts/validate-staging-config.mjs
node --test tests/seed-staging-e2e.test.js
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql
sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_alerts.sql
```

- [ ] **Step 6: Commit**

```bash
git add edge-api/wrangler.toml API.md DATABASE.md ARCHITECTURE.md
git commit -m "chore(aw-finance): enable accounting phase 1 on Staging; cut-over runbook

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
## Spec coverage map (self-review)

| Requirement (spec line / technical plan section) | Tasks |
|---|---|
| Three pricing cases; list price from the order's catalog snapshot; no price edit by the technician; review shows original/discount/net/VAT/total (spec 5-11) | 2, 7, 19, 27, 31 |
| Discount approve or reject only (decision 3) | 2, 7, 31 |
| Price and discount locked at payment (spec 11) | 2, 9 |
| One full payment equal to the due to the halala; 100.00 and 115.01 refused, 115.00 once (spec 97-99) | 9, 16, 19, 28, 41 |
| Collection blocked during a pending decision; rejected discount collects 115.00; resubmission replays (spec 95) | 7, 9, 15, 41 |
| Buyer per legal entity, branches, consolidated and per-branch statement, VAT-group entities separate, `needs_review` (spec 13-19, decision 6) | 1, 6, 14, 32 |
| Company representative approval before deferred work (spec 21) | 8, 31, 41 |
| Executed vs ordered quantities and shortfall reasons; invoice basis on executed quantity with its discount share (spec 25, R2-2) | 2, 11, 31, 41 |
| One external invoice per request; bank transfer once, allocated to several invoices; full-coverage rule; credit balance; credit + new transfer (spec 27-35, R2-5/6/7) | 12, 14, 33, 41 |
| Credit note after invoicing reduces open due or becomes credit; allocate or refund once (spec 39-41, R3-1/2/4) | 12, 33 |
| Company invoice recipient default and per-invoice override (spec 43-45) | 1, 6, 12, 32 |
| Individual pays before work; contractor collection or direct transfer; remittance separate from start; no custody for direct transfer (spec 51-53, R1-2, R1-6) | 9, 19, 28, 33 |
| Full cancellation after payment, refund by contractor with proof or by company; receivable after payout; offsets from AW or installation dues; combined payout limited to the request share (spec 55-59, R3-5/6/7) | 10, 13, 34, 41 |
| Unexecuted line and partial quantity cancellation with approval separate from execution; retained + refunded = paid (spec 61-71, R3-1) | 11, 16, 28, 31 |
| Increase after payment as a linked request (spec 73-75) | 7, 29 |
| Contractor payable ready on verified funds; payout timing by the accountant; AW payouts separate from installation; one transfer = sum; paid payables excluded (spec 77-81) | 3, 9, 12, 13, 34 |
| Remittance per request; ambiguous candidates wait; combined remittance not marked (spec 83-85, C-3) | 9, 14, 33 |
| Three independent records per request; proof linked to the payout bank line (spec 87) | 3, 9, 13 |
| External invoice reference (number, date, gross, kind, recorder); close blocked until recorded; «بانتظار فاتورة خارجية» list (12أ decision 15) | 2, 12, 14, 31, 35, 37 |
| Current receipt states that the tax invoice comes from the billing system (12أ) | 24 |
| Company identity entered by the system owner, not seeded (decision 16, decision 4) | 1, 6, 22, 35 |
| Contractor payable `net_of_vat_v1` stored per payable (decision 8) | 3, 9, 11, 16 |
| Contractor = top-level team manager (decision 7) | 5, 7 |
| Admin read-only except full cancellation (decision 5) | 10, 20, 30, 31 |
| Payout second confirmation or owner above threshold (decision 12) | 1, 13, 21, 34, 41 |
| Late-recording flag at 30 minutes (decision 10) | 1, 9, 31 |
| Manual bank lines with a unique key (decision 11) | 3, 9, 33 |
| New `aw_*` tables; November read-only after cut-over; catalog shared (decision 1) | 2, 24, 42 |
| Flags off in Production; Staging gate | 17, 25, 42 |
| Migrations after `20261208102000`, restamped per PR (decision 18) | Global Constraints, 4, 15, 39 |
| Accountant notifications built before the quality plan (decision 18) | 37, 38 |
| Fix `/admin/accounting` | 30 |
| Money `numeric(12,2)` / BigInt halalas / string API; Asia/Riyadh; RLS service_role only; idempotency; audit; size limits; tokens-only UI | Global Constraints, 1-5, 16-17, 26-27 |
| Spec reconciliation tables as acceptance fixtures | 7-14 (SQL), 16 (Worker), 41 (Staging) |
| Deferred by decision 15: tax documents, XML, QR, ICV/PIH, ZATCA/provider, issuance-deadline clock, monthly VAT summary | Rulings 5, 10, 11 |
