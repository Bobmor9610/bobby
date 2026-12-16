# Installation accounting, phase 1: data sources (read-only findings)

Plan: `docs/superpowers/plans/2026-12-12-installation-accounting-implementation-plan.md` (owner folder), phase 1.
Base: `origin/main@da4eb88f`. Evidence: code on that commit and read-only aggregate queries on Production
(counts only, no customer rows), 2026-12-12. Nothing was changed.

## 1. Field → actual source

| Needed field | Source today | Quality (completed orders) | Note |
|---|---|---|---|
| Internal order key | `service_orders.id` | always present | Use this as the accrual key. |
| Entity's order reference | `service_orders.external_order_id` (SO for Zamil) | present | **Not unique**: 69 SO values repeat in live orders, and 4,154 live rows share an SO with an archive row. Never key on SO. |
| Entity (who is billed) | `provider_id` (`zamil` or empty) and `order_source_code` (`zamil`, `legacy_other`, `customer_service`) | present | No entity master for installation. Non-Zamil completed orders since September: 2. |
| Executing technician | `service_orders.technician_id` | Sep 96%, Oct 89%, Nov 94%, Dec 100%; July and earlier mostly empty (bulk import) | Missing technician = exception, not a guess. |
| Contractor (payee) | top-level manager of the technician's team, `aw_contractor_for_technician` (AW decision 7) | 7 contractors, 20 technicians | **No team history table**: a team change today would move old pay. The contractor must be captured at the accrual moment. |
| Region | `city_code` (and `city`) | 13–15 cities since September | Contractor price per region keys on `city_code`. |
| Work type | `work_type`: `Installation`, `Delivery` | both present | Delivery needs its own price or exclusion. |
| Quantity | `ac_count`; equals the sum of `service_items_json[].quantity` on all 971 Zamil-closed orders since September | consistent | Items have `type` (all `split`), `name` (97 names), `quantity`. |
| Execution date | `completed_at` (**text** in `service_orders`, timestamptz in archives) | all ISO dates | Parse explicitly; for Zamil also `zamil_closed_at` (text). |
| Zamil confirmation | `zamil_closure_status`: `closed` or `idle` on completed orders | 971 closed, 717 idle since September | See section 2. |

`zamil_orders` (old import table) matches none of the recent orders by SO; it is not a source.

## 2. Completion is not final for Zamil

`zamilClosureEngine.decideZamilClosureReconcile` can turn a local `completed` order back to `in_transit` and set
`completed_at = null` (`ordersService.js`, action `reopen_awaiting_otp` / `reset_request`) when Zamil still shows the
order as installed (customer OTP pending) or open. Only `zamil_closure_status = 'closed'` means Zamil itself
completed the order. Therefore:

- A Zamil claim and the contractor accrual should start at Zamil closure, not at local completion.
- Any accrual must be reversible by a linked event if an order is reopened after accrual (other entities, or a
  Zamil correction), never by editing the accrual.

## 3. Existing finance ledger (from AW phase 1, on main and Production)

- `finance_bank_transactions.purpose` allows only AW purposes; `contractor_receivables.kind` is fixed to
  `additional_works`; `contractor_receivable_offsets` already has kind `installation_manual`
  (`fin_record_installation_offset`).
- Production has 0 bank transactions, 0 payout batches, 0 receivables, 0 AW requests. Extending these checks now
  costs no data migration; a separate installation ledger would duplicate bank-transaction source locking. The
  recommendation for phase 2 design: extend the purposes and kinds, and add installation allocation rows that the
  central allocation command checks together with AW allocations (plan, "contracts" section).

## 4. Legacy orders

About 9,000 completed Zamil orders are from July and earlier, mostly without a technician, and were settled outside
RentIT. They should not enter claims or pay automatically. Proposal: a start date; orders closed before it are
outside the ledger (or an opening balance entered by the accountant).

## 5. Decisions needed

1. Start date for balances (recommended 2026-12-01: technician present on 100% of December orders).
2. Trigger for a Zamil claim and contractor accrual: Zamil closure (recommended) or local completion.
3. Delivery work: its own price lists, or excluded from installation claims and pay.
4. Contractor captured at accrual (recommended), so later team changes do not move earned pay.
5. Entity register: Zamil and other entities as company `customer_accounts` (recommended, reuses AW parties) or a
   separate installation entity table.

## 6. Owner decisions (2026-12-12)

All five recommendations approved: start date 2026-12-01; Zamil claim and contractor accrual at Zamil closure;
Delivery has its own price lists; contractor captured at accrual; entities are company `customer_accounts`.
