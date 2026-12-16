# Installation accounting phase 6: accountant screens, routes, summary and alerts — design spec

Status: owner-approved design, 2026-12-16 (four decisions below). Source plan: `docs/superpowers/plans/2026-12-12-installation-accounting-implementation-plan.md` in the main folder, row 6 and the "Worker interface" paragraph. Phases 2-5 (PRs #177-#180) are on `main` and Staging; their SQL commands and reads are the base of this phase and are not changed except where section 3 says so.

## 1. Purpose and acceptance

The accountant runs installation accounting from the browser: price rules, exceptions, entity claims, collections and contractor settlements. Acceptance, from the plan:

- A weekly cycle that the accountant can change (claims per account, settlements per contractor; the SQL already supports this).
- Forty orders missing one price are resolved by one action after a preview that shows the count and the total.
- Opening a contractor settlement shows where every halala comes from: the order, the pay accrual, the deduction, and the collection that released it.
- One failing item does not stop the rest of a bulk action; the result lists each skipped item and its reason.
- A periodic summary shows the bank period covered, the amounts, the differences and the age of the oldest exception.
- An urgent alert is sent when a deadline is at risk or a source is missing.

## 2. Owner decisions (2026-12-16)

1. Delivery in three pull requests, in order: 6a (SQL reads, settings and Worker routes), 6b (screens), 6c (alerts).
2. The admin sees the installation screens read-only, as with the existing accounting screens. Writes stay accountant-only.
3. Alert thresholds: a reserved settlement without a confirmed transfer after 3 days; no bank statement imported for 7 days; an exception older than 7 days; a claim draft not issued 2 days after its period ended. All four are editable in the installation settings.
4. A separate switch `INSTALLATION_HTTP_ENABLED`, on top of the three accounting flags. It is not added to `wrangler.toml`; the owner turns it on.

## 3. Database (one migration, `20261216160000_installation_accountant_reads.sql`)

No new money tables and no change to any claim, collection or payout rule.

**Admin reads.** Every installation read function changes its actor check from `array['accountant']` to `array['accountant', 'admin']`. The functions are redefined with the same signatures and bodies: `inst_read_exception_groups`, `inst_read_claim_overview`, `inst_read_claim_statement`, `inst_read_statement_collection`, `inst_read_open_receipts`, `inst_read_bank_imports`, `inst_suggest_collection_matches`, `inst_read_settlement`, `inst_read_contractor_pay`, `inst_read_settlement_overview`. A test asserts that every command still refuses the admin.

**Settings.** `installation_settings` gains four integer columns with checks between 1 and 60: `alert_reserved_days` (default 3), `alert_bank_gap_days` (7), `alert_exception_days` (7) and `alert_claim_overdue_days` (2). New command `inst_save_settings(p_expected_version, p_settings jsonb, p_actor_user_id)`: accountant only, version-checked, writes only those four keys, and returns the new row.

**New reads** (stable, SECURITY INVOKER, empty search_path, service_role only):

- `inst_list_price_rules(p_actor, p_side, p_status, p_after_id, p_limit)`: the rules, newest first, with their scope, amount, effective date, source reference, auto-approve, version, and how many accruals currently use each rule.
- `inst_list_accruals(p_actor, p_filter jsonb, p_after_id, p_limit)`: open accruals (`blocked` or `suggested`) filtered by side, status, reason, work type, source key, city code and contractor. Returns the id, version, order reference (SO), execution date, quantity, amount and block reason. It feeds bulk approval and the details of an exception group.
- `inst_read_lookups(p_actor)`: the ids and names of active company accounts and of contractors (technicians without a manager), and the saved bank import profiles (`bankProfiles`: id, name, bank, mapping). The other reads return ids only.
- `inst_read_exception_box(p_actor)`: one list for the exceptions screen. Each category has a count and its oldest date:
  - blocked accrual groups (the same grouping as `inst_read_exception_groups`);
  - suggested deductions;
  - inbound bank transactions not yet assigned or allocated;
  - reserved settlements past `alert_reserved_days`;
  - issued claim statements with pending corrections;
  - claim deliveries whose last outcome failed.
- `inst_read_summary(p_actor, p_from date, p_to date)`: for the period, the amounts claimed (issued statements), collected (allocations), paid (confirmed settlements) and deducted. It also returns the bank coverage (the earliest `period_from` and latest `period_to` of `finance_bank_imports`, and the gaps between imports), the imports whose `balance_check` is `mismatch` together with their differences, unallocated inbound money, and the age in days of the oldest exception. The default period is the last 7 days.

**Rule preview** (volatile, writes nothing that lasts): `inst_preview_price_rule(p_rule jsonb, p_actor_user_id)`. It validates the rule exactly as `inst_create_price_rule` does. Inside a subtransaction it inserts the rule, runs `inst_evaluate` on each open accrual of the same side and work type, collects the result, and then raises a private exception that the function catches, so the insert is rolled back. It returns:

- `resolves`: the count and total of blocked accruals that would become suggested;
- `changes`: the count of suggested accruals whose price would change, with the old and new totals;
- `unchanged`;
- `sample`: up to 20 order references with their old and new amounts;
- `duplicate`: true when an active rule already has that scope and date.

Because it uses the same `inst_evaluate`, the preview cannot disagree with what the sweep will do. Issued statements and approved accruals are never touched, by the preview or by the real rule.

## 4. Worker routes (`edge-api/src/services/installationRoutes.js`)

These follow the pattern of `financeRoutes.js`: `runtime.command` and `runtime.read`, `onlyKeys` on every body, `moneyText`, `isoDate` and `positiveId` on every value, a stable idempotency key, and the request id passed to SQL. Access requires `FINANCE_HTTP_ENABLED`, `AW_V2_HTTP_ENABLED` and `INSTALLATION_HTTP_ENABLED`. Writes also require `FINANCE_WRITES_ENABLED`. When `INSTALLATION_HTTP_ENABLED` is off, the routes answer 503 `INSTALLATION_DISABLED`. Reads accept `accountant` and `admin`; writes and the preview accept `accountant` only. Route ids start with `financeInst`, so the API.md drift guard in `awV2Flags.test.js` covers them. The routes are added to `routeMatcher.js` and `routeHandlers.js`, and the RPC specs to `awFinanceRpc.js`.

Base path: `/api/accounting/installations`.

| Method and path | RPC |
| --- | --- |
| GET `/lookups` | `inst_read_lookups` |
| GET `/summary?from&to` | `inst_read_summary` |
| GET `/exceptions` | `inst_read_exception_box` |
| GET `/exception-groups` | `inst_read_exception_groups` |
| GET `/accruals?side&status&reason&workType&sourceKey&cityCode&contractorId&cursor&limit` | `inst_list_accruals` |
| POST `/accruals/approve` `{items:[{id,version}]}` (1-500) | `inst_approve_accruals` |
| POST `/accruals/:id/manual-price` | `inst_set_manual_price` |
| POST `/accruals/:id/release-pay` | `inst_release_pay` |
| GET `/price-rules?side&status&cursor&limit` | `inst_list_price_rules` |
| POST `/price-rules/preview` | `inst_preview_price_rule` |
| POST `/price-rules` | `inst_create_price_rule` |
| POST `/price-rules/:id/actions` `{expectedVersion, action}` | `inst_update_price_rule` |
| POST `/entity-sources` | `inst_save_entity_source` |
| GET/PUT `/settings` | settings read / `inst_save_settings` |
| GET `/claims` | `inst_read_claim_overview` |
| GET `/claims/:id?cursor&limit` | `inst_read_claim_statement` |
| GET `/claims/:id/collection` | `inst_read_statement_collection` |
| POST `/claims/accounts/:id/cycle` | `inst_set_claim_cycle` |
| POST `/claims/:id/issue`, `/correction`, `/invoice`, `/delivery` | the four claim commands |
| POST `/claim-lines/:id/adjustments` | `inst_record_line_adjustment` |
| GET `/bank/imports` | `inst_read_bank_imports` |
| POST `/bank/imports/preview?profileId&fileName` (raw CSV bytes, `text/csv`) | Worker-only parse (`prepareBankStatementImport`); no write |
| POST `/bank/imports?profileId&fileName` (same body) | parse, then `inst_import_bank_statement` |
| POST `/bank/profiles` | `inst_save_bank_profile` |
| GET `/bank/receipts?cursor&limit` | `inst_read_open_receipts` |
| GET `/bank/receipts/:id/suggestions` | `inst_suggest_collection_matches` |
| POST `/bank/transactions/:id/assign` | `inst_assign_bank_transaction` |
| POST `/bank/transactions/:id/allocate` | `inst_allocate_collection` |
| GET `/settlements` | `inst_read_settlement_overview` |
| GET `/settlements/:id` | `inst_read_settlement` |
| GET `/contractors/:id/pay?cursor&limit` | `inst_read_contractor_pay` |
| POST `/settlements/contractors/:id/cycle` | `inst_set_settlement_cycle` |
| POST `/settlements/:id/reserve`, `/confirm`, `/cancel` | the three settlement commands |
| POST `/deductions` | `inst_record_deduction` |
| POST `/deductions/:id/decision`, `/adjust` | `inst_decide_deduction`, `inst_adjust_deduction` |

**After a rule is created.** If `INSTALLATION_ACCRUALS_ENABLED` is `"true"`, the route calls `inst_capture_accruals` once in the execution context, so the open accruals are priced again without waiting up to 10 minutes. If the flag is off, the response says the rule applies at the next sweep. The route never turns automatic capture on.

**CSV body:** the raw file bytes (the parser handles the encoding), at most `MAX_STATEMENT_BYTES` (5 MB) and `MAX_STATEMENT_LINES` (5000), read with `readBoundedBytes`. A saved profile's mapping comes from `inst_read_lookups` (`bankProfiles`); without `profileId` the Al Rajhi default profile is used.

**Errors:** SQL error codes (`INST_*`, `AW_*`, `FIN_*`) pass through with their HTTP status. Database error messages are never returned or logged as text.

`GET /api/aw/status`, the read behind `useAwStatus`, adds `installationHttp`, and the hook adds the key to `OFF` so a missing or old Worker counts as off.

## 5. Screens (`frontend/src/pages/InstallationAccounting.jsx`)

**Routes and gating:**

- The routes are `/accountant/installations/:section` (accountant) and `/admin/accounting/installations/:section` (admin, behind `FinanceAdminGate`).
- The sections are `exceptions` (the default), `rules`, `claims`, `collections` and `settlements`.
- The page is hidden, and shows "not enabled yet", unless the accounting flags and `installationHttp` are all on.
- The admin sees every section with the commands hidden.

**Code layout:**

- The client lives in `frontend/src/repositories/installationAccountingRepository.js`.
- The components live in `frontend/src/components/installationAccounting/`.
- They reuse `useFinanceCommand`, which sends the idempotency key and handles uncertain results, and the existing `AwFinance.css` classes.
- Arabic is the primary language, with English labels as in `FinanceWorkspace`.

**Summary bar (top of every section):**

- the bank coverage and its gaps;
- the amounts claimed, collected and paid for the chosen period (7 days by default);
- unallocated money;
- balance mismatches;
- the oldest exception's age.

**Exceptions:**

- The cards come from `inst_read_exception_box`, each with its count and oldest age.
- A blocked accrual group opens its accruals (`/accruals`). From there the accountant can:
  - create the missing price rule, pre-filled from the group's scope (preview, then confirm);
  - price one accrual by hand, with a reason;
  - fix the entity source mapping.
- Suggested accruals have a bulk approval. After it, the screen shows the approved count and each skipped item with its reason.

**Price rules:**

- A list with filters.
- A create form that requires a preview before the save button is enabled. Changing any field invalidates the preview.
- Retire, and auto-approve on or off, are version-checked.

**Entity claims:**

- The overview per company account shows the cycle (editable), the open draft, unbilled work and pending corrections.
- A statement shows its lines, paged. The actions are issue (with the expected count and gross shown), correction, invoice number, delivery, and line adjustments.
- Each statement shows its collection progress.

**Collections:**

- Imports list.
- Import of a CSV file from Al Rajhi:
  1. Choose the file.
  2. See the Worker preview: period, line count, new and existing lines, balance check.
  3. Confirm.
- Open receipts. Each receipt has its suggestions; the accountant can assign it to an account or allocate it to statement lines.

**Contractor settlements:**

- The overview per contractor shows the cycle (editable), awaiting and ready counts, and the open drafts and reservations.
- **Settlement file:** lines grouped by work type. Each line shows:
  - the order reference;
  - the pay accrual and its price source (rule or manual);
  - the collection status that released it;
  - the deductions applied to it, with their source;
  - the line's net.
- The totals equal the sum of the lines.
- The actions are reserve (expected count and net shown), confirm transfer (choose from `transferCandidates`), and cancel with a reason.
- The deductions list supports record, approve or dismiss (a note is required to dismiss) and adjust. Pay can be released.
- Rule 7 (four-eyes) is enforced by SQL. The screen explains a `FIN_*` refusal in plain words.

## 6. Alerts (PR 6c)

A new function, `inst_claim_installation_alerts(p_limit)`, uses the existing `finance_alert_claims` table and `create_operational_notification`. The migration extends the table's `kind` check with four kinds. Each kind is sent once per subject:

| Kind | Subject | Condition |
| --- | --- | --- |
| `inst_settlement_unconfirmed` | settlement id | reserved for longer than `alert_reserved_days` |
| `inst_bank_gap` | id of the latest import (0 if none) | latest `period_to` older than `alert_bank_gap_days` |
| `inst_exception_aged` | oldest blocked accrual id | blocked for longer than `alert_exception_days` |
| `inst_claim_overdue` | statement id | draft whose `period_end` passed `alert_claim_overdue_days` ago |

`runAwFinanceAlerts` calls it after the existing claim when `INSTALLATION_HTTP_ENABLED` is `"true"`. It runs on the same cron and uses the same skipped SQLSTATEs. Logs carry counts only.

## 7. Testing

- **SQL** (`supabase/tests/installation_accountant_reads.sql`, added to `run_aw_finance_checks.sh`):
  - **Admin access:** the admin can read every read function and is refused by every command.
  - **Preview:** a preview over 40 blocked accruals reports 40 and the correct total. After the preview, no rule exists and no accrual changed. Creating the rule and capturing gives the same 40 and total.
  - **Edge cases:** the duplicate flag; the summary totals on a fixed fixture; the exception box categories and their ages; settings validation and version conflicts.
  - **Mutation tests:** two of them, (a) dropping the rollback in the preview and (b) a wrong grouping in the summary, must both be caught.
- **Alerts:** once per subject; nothing is claimed while no accountant is active; a rerun does not repeat.
- **Worker:**
  - For every route: the role (admin refused on writes, other roles refused everywhere), the flags (each of the four), unknown keys refused, bad money and dates refused, the idempotency key passed, and the SQL error passed through.
  - The CSV limit.
  - The capture-after-rule behaviour with `INSTALLATION_ACCRUALS_ENABLED` on and off.
  - The adapter contract test for the new specs.
- **Frontend:**
  - Component tests: preview required before a rule is saved; bulk approval result with skipped items; settlement file totals equal the sum of the lines; the admin sees no command buttons; the disabled-flag message.
  - Repository tests for the paths and bodies.
- **Required checks:** the Worker and frontend checks in `AGENTS.md`.
- **Staging,** after each PR is merged and with owner approval:
  - apply the migration, check migration parity, and run the advisors;
  - run the Staging gate.

  `INSTALLATION_HTTP_ENABLED` stays off until the owner decides. A browser walk-through on Staging with synthetic data comes before any claim that the feature is ready.

## 8. Scope and risks

- **Out of scope:** Production (no migration, deploy or flag change without separate approval); e-invoice issuing; Moyasar card proofs; the Production TEXT vs timestamptz drift (a separate decision).
- **Risk: preview cost.** The preview runs `inst_evaluate` over all open accruals of one side and work type. Expected volume is hundreds; it is capped at 5000 rows and refuses above that with `INST_PREVIEW_TOO_LARGE`.
- **Risk: admin reads.** Widening the reads exposes amounts to the admin role. This matches the existing accounting screens and was approved.
- **Rollback:** turn `INSTALLATION_HTTP_ENABLED` off. The migration only adds reads, settings columns and alert kinds, and it is safe to keep.
