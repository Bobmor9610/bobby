# Customer-paid installation orders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let customer service turn "the customer wants installation" into a priced, paid, scheduled installation order linked to its delivery order, with money through the existing additional works ledger and no work completed before payment.

**Architecture:** A new service order (`order_source_code = 'customer_paid'`, `closure_policy = 'internal_direct'`) holds a price quote (snapshot lines from the additional works catalog). Once a technician is assigned, the office submits the quote as an additional works request (`buyer_kind = 'individual'`) and the existing collection, refund and invoice commands handle the money. Installation lines are paid to the contractor by the normal per-unit installation pay rule; only extra lines go into the additional works payable.

**Tech Stack:** Supabase Postgres (plpgsql `security invoker`, `search_path = ''`, `service_role` only), Cloudflare Worker `edge-api` (node:test), React 18 CRA (Jest), Playwright Staging E2E.

**Spec:** `docs/superpowers/specs/2027-01-01-customer-paid-installation-orders-design.md`

## Global Constraints

- Phase 1 is `buyer_kind = 'individual'` only; a company payload is refused with `CPO_COMPANY_NOT_SUPPORTED`.
- A paid order from a source requires the source to be `status = 'completed'` and a delivery-only order (no installation date; Worker check mirrors `isDeliveryOnlyTaskOrder`); cap per AC type = source `ac_count` for the source `ac_type` minus installation quantities on the source's other live paid orders (live = not `canceled`).
- From scratch: no source, no cap.
- Price snapshot at creation; list price needs no accountant step; any change (discount, custom line, higher price as a custom line) needs a reason and goes to `pricing_pending`.
- Contractor pay: installation lines through `installation_price_rules` side `pay` (accrual quantity = sum of installation quantities); extra lines through `contractor_payables` at net of VAT. Never both for the same line.
- A customer-paid order never gets a `claim` accrual, never has `provider_id = 'zamil'`, never enters Zamil sync, export, OTP closure or Zamil reports.
- The technician may go `in_transit` unpaid (cash is collected on arrival); completion (`completeInternalOrder`) is refused with `CPO_PAYMENT_REQUIRED` unless the request is `ready_to_execute`, `execution_reported`, `execution_approved` or `closed`.
- Reassigning the technician after the request exists is refused with `CPO_REASSIGN_AFTER_SUBMIT`; the accountant/admin cancels the request first (existing `aw_cancel_request`).
- New Worker flag `CUSTOMER_PAID_ORDERS_HTTP_ENABLED` (`"false"` in the default/Production section of `edge-api/wrangler.toml`, `"true"` in the Staging section); routes return 404 `CPO_DISABLED` when off; `GET /api/customer-paid-orders/status` tells the frontend.
- Roles: create/submit/cancel-before-submit: `customer_service`, `operations_manager`, `admin`. Pricing decisions, transfer verification, invoice reference: `accountant` (existing commands).
- Errors are stable codes prefixed `CPO_`; SQLSTATE `P0001` invalid input, `PT409` state conflict; every write takes `(actor, idempotency key, fingerprint)` through `aw_idempotency_begin/finish`.
- Certificate and portal need no new code: a paid order with installation lines has `work_type = 'Installation'` and internal closure, so it follows every internal installation order. The payment link (spec call 4) is out of scope for this plan.
- Arabic UI copy: button «طلب تركيب مدفوع», state «بانتظار الدفع», action «إرسال للدفع», source label «تركيب مدفوع».
- RLS on every new table, no browser grants; Staging only; never run against Production ref `ebpdlfweiojtqwrragzc`; never commit `frontend/public/pdf/*` build output.

## Review Focus

1. A second paid order for the same delivery while the first is still open: the cap must count it (test in Task 2).
2. A cash collection on an order whose quote mixes installation and extras: the payable must be the extras net only, and the installation must accrue pay once at completion (test in Task 3).
3. A partial refund of installation units after payment: the AW payable must not change and the pay accrual quantity must drop (test in Task 3).
4. Reassigning the technician after submit, or completing before payment from any client (web, Android sync): refused server-side, not only hidden (tests in Task 4).
5. Catalog price changed between quote and submit: the request uses the quote's snapshot price, not the new catalog price, and the accountant sees no pricing step when the snapshot equals the list price at quote time (test in Task 2).

---

### Task 1: Schema foundation

**Files:**
- Create: `supabase/migrations/20270102100000_customer_paid_orders_foundation.sql`
- Create: `supabase/tests/customer_paid_orders_schema.sql`
- Modify: `supabase/tests/run_aw_finance_checks.sh` only if it needs the new migration listed (follow its existing loop)
- Modify: `DATABASE.md`

**Interfaces:**
- Produces: `order_sources` row `code = 'customer_paid'` (name_ar «تركيب مدفوع»); `service_orders.source_service_order_id bigint null references service_orders(id) on delete restrict` with index; `additional_work_catalog_items.kind text not null default 'extra' check (kind in ('extra','installation'))` and `ac_type text null` (required when `kind = 'installation'`, null otherwise); table `customer_paid_order_lines(id, service_order_id fk, catalog_item_id fk, kind, ac_type, quantity numeric(10,2) > 0, unit_price numeric(12,2) >= 0, discount numeric(12,2) >= 0, custom_label text, reason text, created_by_user_id, created_at)` with a check that discount or custom lines carry a reason of 3..500 chars.

- [ ] **Step 1:** Write `customer_paid_orders_schema.sql` (rolled-back transaction) asserting: the source row exists; a catalog `installation` item without `ac_type` is refused; an `extra` item with `ac_type` is refused; a line with a discount and no reason is refused; RLS is enabled on `customer_paid_order_lines` and `anon`/`authenticated` have no privilege; `service_role` has `select, insert` (no update, no delete).
- [ ] **Step 2:** Run `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_paid_orders_schema.sql`; expect failure (missing objects).
- [ ] **Step 3:** Write the migration. Existing catalog rows become `kind = 'extra'` through the default.
- [ ] **Step 4:** Rerun; expect pass. Also rerun `supabase/tests/aw_finance_schema.sql` (unchanged behaviour).
- [ ] **Step 5:** Add a DATABASE.md paragraph "Customer-paid installation orders, foundation". Commit.

### Task 2: Quote and submit commands

**Files:**
- Create: `supabase/migrations/20270102101000_customer_paid_orders_commands.sql`
- Create: `supabase/tests/customer_paid_orders_commands.sql`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: Task 1 objects; `aw_idempotency_begin/finish`, `aw_line_amounts`, `aw_contractor_for_technician`, `aw_append_event`, `aw_request_result` (existing).
- Produces:
  - `cpo_create_order(p_actor_user_id bigint, p_payload jsonb, p_idempotency_key uuid, p_fingerprint text, p_worker_request_id text default '') returns jsonb` — payload `{sourceOrderId?, customer:{name, phone, secondaryPhone?, city, district, address, mapLink?}, preferredDate, lines:[{catalogItemId, quantity, discountRequested?, discountReason?} | {customLabel, quantity, unitPrice, reason}]}`; inserts the service order (`order_source_code 'customer_paid'`, `closure_policy 'internal_direct'`, `status 'pending'`, `work_type` `'Installation'` when any installation line else `'Extras'`, `ac_type` of the first installation line, `ac_count` = sum of installation quantities, `source_service_order_id`) and its lines with snapshot prices; returns `{orderId, requestNumber, lines, totals:{net, vat, gross}, needsPricing}`.
  - `cpo_submit_for_payment(p_actor_user_id bigint, p_order_id bigint, p_idempotency_key uuid, p_fingerprint text, p_worker_request_id text default '') returns jsonb` — requires an assigned technician (`CPO_TECHNICIAN_REQUIRED`) and no live request (`CPO_ALREADY_SUBMITTED`); creates the `aw_requests` row and its lines from the snapshot (status `pricing_pending` when any discount/custom line, else `awaiting_payment`); returns `aw_request_result`.
  - `cpo_cancel_order(p_actor_user_id bigint, p_order_id bigint, p_reason text, p_idempotency_key uuid, p_fingerprint text) returns jsonb` — only before submit (`CPO_ALREADY_SUBMITTED` after); sets the order `canceled`.
  - `cpo_read_order(p_order_id bigint) returns jsonb` — order, source summary, lines, totals, request snapshot or null, `paymentCleared boolean`.
  - `cpo_payment_cleared(p_order_id bigint) returns boolean` — true when the live request status is one of the four in Global Constraints.
  - Triggers on `service_orders` (only rows with `order_source_code = 'customer_paid'`): `cpo_guard_reassign` refuses a `technician_id` change while a live request exists (`CPO_REASSIGN_AFTER_SUBMIT`, `PT409`); `cpo_guard_completion` refuses `status -> 'completed'` unless `cpo_payment_cleared` (`CPO_PAYMENT_REQUIRED`, `PT409`). Both fire for every writer (manual and automatic assignment, Android sync, internal completion).
  - Codes: `CPO_SOURCE_NOT_ELIGIBLE`, `CPO_QUANTITY_EXCEEDS_DELIVERED`, `CPO_LINES_INVALID`, `CPO_COMPANY_NOT_SUPPORTED`, `CPO_TECHNICIAN_REQUIRED`, `CPO_ALREADY_SUBMITTED`, `CPO_ORDER_NOT_FOUND`.

- [ ] **Step 1:** Write tests: create from a completed delivery (2 split delivered) with installation 2 + wall hole 1 → `ac_count 2`, `work_type 'Installation'`, totals = snapshot × qty with VAT from `additional_work_catalog_state`; a second order for 1 more split is refused `CPO_QUANTITY_EXCEEDS_DELIVERED` while the first is live, allowed after the first is canceled; source not completed → `CPO_SOURCE_NOT_ELIGIBLE`; extras-only from scratch → `work_type 'Extras'`, `ac_count 0`; replay with the same key returns the same `orderId`; submit without technician → `CPO_TECHNICIAN_REQUIRED`; list-price submit → `awaiting_payment`; discount submit → `pricing_pending`; catalog price raised between create and submit → request lines use the snapshot price; `cpo_payment_cleared` false before collection; completing the order before collection is refused `CPO_PAYMENT_REQUIRED` and allowed after; changing `technician_id` after submit is refused `CPO_REASSIGN_AFTER_SUBMIT`, allowed after `aw_cancel_request`; both triggers leave a normal order untouched; a customer-paid order has `provider_id` null and `closure_policy 'internal_direct'`; actor with role `technician` → refused.
- [ ] **Step 2:** Run via `run_aw_finance_checks.sh`; expect failure.
- [ ] **Step 3:** Implement. Lock order: source order `for share` then the new order; the cap query counts installation lines of live customer-paid orders with the same `source_service_order_id` and `ac_type`.
- [ ] **Step 4:** Rerun; expect pass; rerun `aw_finance_commands.sql`.
- [ ] **Step 5:** DATABASE.md paragraph; commit.

### Task 3: Money split and accruals

**Files:**
- Create: `supabase/migrations/20270102102000_customer_paid_orders_money.sql`
- Create: `supabase/tests/customer_paid_orders_money.sql`
- Modify: `DATABASE.md`

**Interfaces:**
- Produces: `aw_contractor_payable_basis(p_request_id bigint) returns table(net numeric, vat numeric, gross numeric)` — for a request whose order is `customer_paid`, sums only lines whose catalog item `kind = 'extra'` (custom lines count as extras); for every other request, the request totals (unchanged behaviour).
- Redefines (same signatures): `fin_record_contractor_collection`, `fin_verify_direct_transfer` (payable insert uses the basis), `fin_apply_reduction` (payable reduction uses only the extras share of the cut), `inst_capture_accruals` (for `order_source_code = 'customer_paid'`: insert only side `pay`, and its selection condition must not reselect such orders for a missing claim), `inst_order_qualification` (customer-paid orders qualify with their own `completed_at`).

- [ ] **Step 1:** Write tests: quote installation 2 × P + bracket 1 × B; cash collection → payable amount = B (net), custody = full gross; completion → one `pay` accrual with quantity 2 and no `claim` accrual; running `inst_capture_accruals` twice adds nothing; refund of one installation unit → payable unchanged; refund of the bracket → payable reduced by B; a normal (non customer-paid) request still gets a payable of its full net (regression).
- [ ] **Step 2:** Run; expect failure.
- [ ] **Step 3:** Implement each redefinition as a full `create or replace` copy of the live body (latest migration defining it) with only the marked change; keep grants.
- [ ] **Step 4:** Rerun the new test plus `aw_finance_commands.sql`, `aw_finance_privileges.sql` and the installation accrual checks; expect pass. Run `sh supabase/tests/aw_finance_concurrency.sh`.
- [ ] **Step 5:** DATABASE.md paragraph; commit.

### Task 4: Worker routes and guards

**Files:**
- Create: `edge-api/src/services/customerPaidOrdersService.js`, `edge-api/src/services/customerPaidOrdersInput.js`
- Create: `edge-api/test/customerPaidOrders.test.js`
- Modify: `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/ordersService.js` and `edge-api/src/services/d1.js` (`completeInternalOrder`, assignment paths) only to map `CPO_PAYMENT_REQUIRED` / `CPO_REASSIGN_AFTER_SUBMIT` from the database to HTTP 409 with Arabic messages, `edge-api/wrangler.toml`, `API.md`

**Interfaces:**
- Consumes: Task 2 RPCs.
- Produces routes: `GET /api/customer-paid-orders/status`; `POST /api/customer-paid-orders` (create); `GET /api/customer-paid-orders/:id`; `POST /api/customer-paid-orders/:id/submit`; `POST /api/customer-paid-orders/:id/cancel`. Every write needs an `Idempotency-Key` header. Error mapping: `P0001` → 422, `PT409` → 409, 55P03/40P01/40001 → 409 `CPO_BUSY`.

- [ ] **Step 1:** Write tests: flag off → 404 `CPO_DISABLED` on every route and `status` returns `{enabled:false}`; technician → 403 on create; customer_service create → RPC called with the actor id and the parsed payload; invalid payload (no lines, 21 lines, quantity 0, company buyer) → 422 before any RPC; a database error `CPO_PAYMENT_REQUIRED` on internal completion is returned as 409 with «لا يمكن إنهاء الطلب قبل الدفع.»; `CPO_REASSIGN_AFTER_SUBMIT` on manual assignment is returned as 409 with «ألغِ طلب الدفع قبل تغيير الفني.»; automatic assignment skips such orders and reports them instead of failing the run.
- [ ] **Step 2:** Run `npm --prefix edge-api test`; expect the new tests to fail (2 known ZATCA BR-KSA-98 failures are pre-existing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm --prefix edge-api test`, `npm --prefix edge-api run lint`, `npm --prefix edge-api run staging:gate`, `npm --prefix edge-api run staging:dry-run`; expect pass apart from the known baseline.
- [ ] **Step 5:** API.md section; commit.

### Task 5: Office screens

**Files:**
- Create: `frontend/src/services/customerPaidOrdersApi.js`, `frontend/src/pages/CustomerPaidOrderCreate.jsx` (+ test), `frontend/src/components/CustomerPaidOrderPanel.jsx` (+ test)
- Modify: `frontend/src/pages/OperationsOrderPage.jsx` (button «طلب تركيب مدفوع» on completed delivery-only orders when enabled; list of linked paid orders), the app router for the create page, `frontend/src/utils/workspaceNavigation.js` only if a route needs a menu entry (it does not in phase 1)

**Interfaces:**
- Consumes: Task 4 routes.

- [ ] **Step 1:** Write tests: the button shows only for a completed delivery-only order and only when `status.enabled`; the form prefills customer fields from the source, caps the installation quantity at the delivered count, shows a live total with VAT, requires a reason for a discount or custom line, and posts once with one idempotency key across a retry; the panel shows «بانتظار الدفع» until `paymentCleared`, offers «إرسال للدفع» only with a technician assigned, and shows the invoice reference when recorded.
- [ ] **Step 2:** Run the new tests; expect failure.
- [ ] **Step 3:** Implement with existing components and styles.
- [ ] **Step 4:** Run `npm --prefix frontend run test:ci`, `lint`, `worker:test`, `build`, `staging:gate`, `staging:build:verify`.
- [ ] **Step 5:** Commit (not `frontend/public/pdf/*`).

### Task 6: Technician and accountant screens

**Files:**
- Modify: `frontend/src/pages/TechnicianWorkspace.jsx`, `frontend/src/pages/TechnicianAdditionalWorks.jsx` (+ tests), the accountant additional works queue and catalog screen (find them from `awV2AccountingRoutes.js` consumers in `frontend/src`)

- [ ] **Step 1:** Write tests: a customer-paid order shows «بانتظار الدفع» and the existing cash collection step, and hides the completion action until paid; the accountant queue labels these requests «تركيب مدفوع»; the catalog screen edits `kind` and, for installation items, `ac_type`.
- [ ] **Step 2–4:** Fail, implement, run the frontend chain as in Task 5.
- [ ] **Step 5:** Commit.

### Task 7: Staging E2E and docs

**Files:**
- Create: `tests/staging-customer-paid-orders.spec.js`
- Modify: `scripts/seed-staging-e2e.mjs` (two catalog items: one installation split, one extra), `API.md`, `DATABASE.md`, `ARCHITECTURE.md` if it lists order sources

- [ ] **Step 1:** Write the E2E: customer service creates a paid order from the seeded completed delivery, assigns the E2E technician, submits; the technician cannot complete, records cash, completes; the accountant sees the request «تركيب مدفوع» with a payable equal to the extra line net.
- [ ] **Step 2:** Lint the spec (`npx playwright test --list tests/staging-customer-paid-orders.spec.js`).
- [ ] **Step 3:** Commit. The gate run after merge is the real run (owner approval for push/merge/gate is asked before it).
