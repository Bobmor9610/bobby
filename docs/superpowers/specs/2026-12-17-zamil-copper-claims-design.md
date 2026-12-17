# Zamil copper claims: design

Status: draft for owner review, 2026-12-17. The owner approved the flow and approach (1) in chat on 2026-12-17. This file turns that into a spec; nothing is built yet.

Base: installation accounting phases 2-6b (`main` 2a99d390). The design adds to them: a new table family, a new addition type in contractor settlements, a separate Zamil copper invoice, and screens in «محاسبة التركيب».

## 1. The need

Some Zamil orders have air-conditioning units delivered without copper pipe. The technician (or the contractor) buys the copper with their own money and installs it. The company then claims it from Zamil on Zamil's portal. If Zamil approves, the company bills Zamil for it on a separate invoice, and the technician is reimbursed.

## 2. Owner decisions (2026-12-17)

1. **Billing.** A separate invoice to Zamil, not a line on the installation claim statement. Invoices are issued in Daftra (see the Daftra decisions of 2026-12-17).
2. **Amount billed to Zamil.** The amount Zamil approves on its portal. It may differ from what was paid.
3. **Who records.** Both. The technician records the copper on the order at installation. The accountant enters Zamil's request number and decision later.
4. **Who pays at purchase.** The technician or contractor, with their own money. The company reimburses them in the contractor settlement.
5. **When and how much is reimbursed.** Only after Zamil's final decision. The default is the receipt amount.
6. **Rejection or partial approval.** The request stays open. The accountant can appeal or resubmit on the portal, and the technician waits for the final decision.
7. **Final rejection.** The accountant chooses, with a written reason (3-500 characters): either the technician bears it (reimbursement 0) or the company bears it (reimbursement = receipt).
8. **Final partial approval.** The accountant chooses, with a written reason: either the full receipt (the company bears the gap) or the approved amount capped at the receipt (the technician bears the gap).

## 3. Data (one migration, Staging first)

All amounts are `numeric(12,2)`, entered and returned as two-decimal strings (`aw_parse_money`, `inst_money`). Every table has RLS enabled and no client policies; the Worker reaches them through the service role. New functions are `security invoker`, `set search_path = ''`, with execute revoked from public/anon/authenticated and granted to service_role. Commands use the existing idempotency (`aw_idempotency_begin/finish`) and `aw_require_actor`.

**`installation_copper_claims`.** One row per copper claim on one order.
- `service_order_id` → `service_orders`.
- `contractor_technician_id` → `technicians`: the contractor who is reimbursed. This is the order's contractor as the installation accrual sees it; the rule is fixed in the plan from the accrual code.
- `recorded_by_user_id`: the technician who recorded it.
- `meters` (numeric(8,2) > 0), `receipt_amount` (> 0), `receipt_file_id` → `finance_files`.
- `status`: one of `recorded`, `submitted`, `zamil_approved`, `zamil_partial`, `zamil_rejected`, `final`, `cancelled`.
- `zamil_request_number` (text ≤ 60). It changes on resubmission; history is in events.
- `zamil_approved_amount` (null until a decision).
- Final decision:
  - `final_outcome`: `approved`, `partial` or `rejected`.
  - `reimbursement_amount`: 0 ≤ x ≤ receipt.
  - `bearer`: `none` when fully reimbursed and fully billed, `company` or `technician`.
  - `final_reason`: required for partial and rejected outcomes.
- `version`, the usual timestamps and actor ids.

Constraints:
- `final` requires `final_outcome` and `reimbursement_amount`.
- An `approved` outcome requires `reimbursement_amount = receipt_amount`.
- Billing is allowed only when `zamil_approved_amount > 0`.

**`installation_copper_claim_events`.** Append-only history: submit, resubmit, decision, final and cancel. Each event records its actor, request number, amounts and note.

**`installation_settlement_additions`.** The mirror of `installation_settlement_deductions`: `settlement_id`, `line_id` (nullable), `source_kind = 'copper_claim'`, `copper_claim_id`, `amount > 0`, `active`.

**Settlement change.**
- A `final` claim with `reimbursement_amount > 0` enters the contractor's next settlement as an addition.
- Net = pay + additions − deductions.
- `inst_reserve_settlement`, `inst_confirm_settlement_transfer` and `inst_read_settlement` are changed to count additions. The expected net sent by the screen already covers this.

**`installation_copper_invoices`** and **`installation_copper_invoice_lines`.** A separate Zamil invoice that groups claims with `zamil_approved_amount > 0`; each claim is billed once (unique).
- Fields: Zamil's customer account, number of lines, net, VAT (15%, as in the claim statements) and gross.
- `status`: `draft`, `issued` or `cancelled`.
- `invoice_number`: the Daftra invoice number, entered by the accountant after issuing in Daftra, as for claims today. When Daftra D3 lands, the draft is created in Daftra automatically.

**`finance_files.purpose`** gains `copper_receipt`.

## 4. Who does what

| Step | Role | Command |
|---|---|---|
| Record copper on the order (metres, receipt amount, receipt photo or PDF) | technician on that order | `inst_record_copper_claim` |
| Cancel while `recorded` (recorded by mistake) | the same technician or an accountant | `inst_cancel_copper_claim` |
| Submit or resubmit, with Zamil's request number | accountant | `inst_submit_copper_claim` |
| Zamil's decision: approved, partial with amount, or rejected | accountant | `inst_record_copper_decision` |
| Final decision: outcome, reimbursement and reason | accountant | `inst_finalize_copper_claim` |
| Create, issue and cancel a copper invoice; enter the invoice number | accountant | `inst_create_copper_invoice`, `inst_record_copper_invoice_number`, `inst_cancel_copper_invoice` |
| Read | accountant, admin; a technician sees only their own claims | `inst_read_copper_*` |

Rules:
- Only the accountant can finalize. A decision while `final` is refused (`INST_COPPER_FINAL`).
- `inst_finalize_copper_claim` derives the reimbursement:
  - `approved` → the receipt;
  - `partial` → the accountant's choice: the receipt, or min(approved, receipt);
  - `rejected` → the accountant's choice: 0 or the receipt.
- The reason is required for `partial` and `rejected`.
- A claim already added to a reserved settlement cannot be changed.

## 5. Worker routes

Behind the existing accounting flags and a new switch `INSTALLATION_COPPER_ENABLED`. Like `INSTALLATION_HTTP_ENABLED`, it is never added to `wrangler.toml`, and the owner turns it on.

- **Technician:**
  - `POST /api/technician/orders/:orderId/copper-claims` (multipart, using the shared `readFinanceFile`/`putFinanceFile` path, purpose `copper_receipt`).
  - `GET /api/technician/copper-claims`.
  - `POST /api/technician/copper-claims/:id/cancel`.
- **Accounting:**
  - `GET /api/accounting/installations/copper-claims` (filters: status, contractor, order).
  - `GET /copper-claims/:id` (with the receipt link and events).
  - `POST /copper-claims/:id/submit`, `/decision`, `/finalize`.
  - `GET/POST /copper-invoices`, `POST /copper-invoices/:id/invoice-number`, `/cancel`.
- Every route gets a row in API.md (drift guard).

## 6. Screens

- **Technician order screen:** a section «نحاس على حسابي» with metres, receipt amount and receipt photo. Below it are the technician's own claims and their status. The money is shown, and the technician sees "waiting for Zamil" until the final decision.
- **«محاسبة التركيب», new section «النحاس»:**
  - Lists by status: new, submitted, partial/rejected (open), final, billed.
  - Actions per claim: submit, resubmit, decision and final decision. The final decision form shows the three options with their effect on the reimbursement and the cost bearer.
  - The copper invoice: choose approved claims that are not billed yet. The form shows the totals, then the invoice number is entered.
- **Settlement file:** additions appear as lines with their source, «تعويض نحاس – طلب الزامل رقم …». The footer becomes pay + additions − deductions = net.
- **Alerts (later, with 6c):** a copper claim `recorded` for more than N days without submission, and one open (partial or rejected) for more than N days.

## 7. Tests

- SQL tests in `supabase/tests/installation_copper_claims.sql`, covering:
  - every transition and refusal;
  - the three final outcomes and their reimbursement;
  - the addition in the settlement and the new net;
  - billing an unapproved claim refused;
  - billing a claim twice refused;
  - a technician cannot read another technician's claims;
  - an admin cannot write.
- Worker route tests: roles, flags, multipart limits, and the API.md rows.
- Frontend tests per screen, following the 6b pattern.
- Staging: synthetic data only, a browser walk-through with the switch on, after owner approval.

## 8. Order and rollback

- One PR per layer: SQL + Worker, then screens. Each leaves `main` green.
- Staging only, through the gate, with owner approval for each push, merge and gate.
- Production only with explicit owner approval and a backup.
- Rollback: the switch off hides the routes and screens. Tables stay; additions are only counted for claims that are `final`.

## 9. Open points for the plan

1. The exact rule for the order's contractor (from the installation accrual, or from the order's assigned technician). Settled from the code in the plan.
2. Whether the Zamil customer account for copper invoices is the same account as the installation claims. Expected yes; check in the plan.
3. Whether the copper invoice carries VAT at 15%. Expected yes, as with claims; the accountant confirms.
