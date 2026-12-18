# Approved billing identity for company customers, design

Status: design approved by the owner in four parts on 2026-12-18 (chat), written 2026-12-19.
Builds on: `2026-12-17-daftra-client-sync-design.md` (D1 live on Production since 2026-12-18; this
design is the first part of D2).

## 1. Purpose and owner decisions

The accountant must be able to issue a standard tax invoice to a company customer whose name, VAT
number, CR and national address are correct and consistent in RentIT and in Daftra. Today these
fields come from Daftra records that disagree with each other (Zamil: two Daftra records with one
VAT number and different names, no CR, no address).

The accountant chooses the identity once from the options the system shows; the system saves the
choice and completes the rest. Owner decisions (2026-12-18, all "recommended"):

1. After approval RentIT updates the chosen Daftra client record automatically, through a write
   queue. The accountant sees the diff before approving.
2. Other Daftra records for the same company stay untouched in Daftra. RentIT marks them
   "duplicate, not used" and never writes to them; the accountant is reminded to deactivate or
   merge them by hand in Daftra.
3. The accountant decides alone, but every approval needs an attached evidence file (purchase
   order, contract, VAT certificate or an invoice from the customer) and a reason. Every approval
   is a new immutable version.
4. Scope: companies only (`customer_accounts.kind = 'company'`). Individuals receive simplified
   invoices and are unchanged. A Daftra record typed as an individual but carrying a VAT number or
   CR is flagged to the accountant.

## 2. What exists

- `customer_accounts` already holds `legal_name`, `legal_name_en`, `vat_status`, `vat_number`,
  `cr_number`, `tax_group_vat_number`, a free-form `address` jsonb and `version`.
- `customer_account_branches` holds named branches with a free-form address.
- D1: `daftra_clients` (mirror), `daftra_client_links` (statuses linked, conflict, suggested,
  needs_review, rejected, unlinked, superseded), `daftra_sync_runs`, `daftra_sync_events`; the
  accountant screen «عملاء دفترة»; a pull every 6 hours.
- `installation_entity_sources` maps an order source key (`zamil`) to a customer account; today it
  is set from the Exceptions list.
- Finance attachments (`fin_attach_file`) store evidence files in R2.
- Gap found while writing this design: installation claim statements and AW finance reads join the
  live `customer_accounts` row; nothing copies the buyer identity when a document is issued.

## 3. Screen (accountant)

Customer accounts → a company account → new card «هوية الفوترة». The account list shows a badge:
incomplete, needs a decision, approved.

The card is one table. Rows are the invoice fields:

| Field | Rule |
|---|---|
| Legal name (Arabic) | 2–300 characters |
| Legal name (English) | optional, ≤ 300 |
| Trade name | optional, ≤ 200 |
| VAT number | `^3[0-9]{13}3$` |
| VAT group number | same rule, optional |
| CR | `^[0-9]{10}$` |
| Building number | `^[0-9]{4}$` |
| Street | 1–120 |
| District | 1–120 |
| City | 1–80 |
| Postal code | `^[0-9]{5}$` |
| Additional number | `^[0-9]{4}$` |
| Short address | `^[A-Z]{4}[0-9]{4}$`, optional |

Columns are the sources: each Daftra record linked or suggested for this company, the current
RentIT values, and a manual entry. Fields where all sources agree are preselected; differing fields
are amber and need a choice; missing fields are red. One branch is chosen as the invoice address;
other addresses can be saved as branches.

Approval: the accountant attaches the evidence file, writes a reason (≥ 3 characters), selects the
order source keys that belong to this customer (for example `zamil`), presses «معاينة», then
«اعتماد». The preview shows the changes to the RentIT account, the full set of changes to the
chosen Daftra record, and which Daftra records will be marked duplicate. Approval is refused while
any required field is missing or invalid.

After approval the card shows the Daftra write status (queued, sending, done and verified, retry
scheduled, needs attention), the Daftra record link, and the duplicate reminder. Below it, the
version history: who, when, why, evidence file.

## 4. Data model (one migration; RLS on; service role only; no browser grants)

- `customer_identity_versions` (new, append-only; update and delete rejected by trigger):
  `id`, `customer_account_id` → `customer_accounts`, `version_no` (unique per account), all fields
  of section 3, `invoice_branch_id` → `customer_account_branches` (nullable), `daftra_client_id`
  (the chosen record, nullable), `source_keys text[]`, `evidence_file_id` (finance attachment),
  `reason`, `approved_by_user_id`, `approved_at`, `previous_version_id`.
- `customer_accounts`: add `national_address jsonb` (the seven address fields, checked) and
  `identity_version_id` → `customer_identity_versions`. On approval the approved values are copied
  into the existing columns, so every current reader keeps working.
- `daftra_client_links`: add `role` (`primary` | `duplicate`), default `primary` for existing rows.
  A duplicate link is never the target of a write.
- `daftra_outbox` (new, as in the D1 design section 4, restricted here to `client_update`):
  `id`, `customer_account_id`, `identity_version_id` (unique: one write per version),
  `daftra_client_id`, `before` jsonb (the Daftra record read at preview), `payload` jsonb (the
  approved fields only), `status` (`queued` | `sending` | `done` | `retry` | `needs_attention`),
  `attempts`, `next_attempt_at`, `last_error`, timestamps. Events go to `daftra_sync_events`.
- Document snapshot: claim statements (and later invoices) record `identity_version_id` when they
  are issued, and their reads use that version, not the live account. A later approval never
  changes an issued document.

All changes of one approval run in one SQL function (`cust_approve_identity`) in one transaction:
check `customer_accounts.version` (expected version), validate, insert the version, update the
account, set link roles, upsert `installation_entity_sources` for the chosen source keys, queue
the outbox row. Any failure leaves nothing changed. A second concurrent approval fails with a
version conflict.

## 5. Writing to Daftra

- A new switch `DAFTRA_WRITES_ENABLED`, stored as a Worker secret like the other installation and
  Daftra switches (absent from `wrangler.toml`; the existing test keeps it out). With it off, rows
  stay `queued`.
- The alert cron (every 10 minutes) processes one outbox row at a time, oldest first:
  1. GET the Daftra client in full.
  2. Compare its identity fields with `before`. If someone changed them in Daftra since the
     preview, stop with `needs_attention` and show both versions; never write over an unseen change.
  3. PUT the complete record with only the approved fields replaced (Daftra's update is a full
     PUT; omitted fields are cleared). The exact Daftra field for each national-address part is
     fixed during implementation (section 8).
  4. GET again and compare every approved field. Equal: `done`. Different: `needs_attention`,
     never an automatic resend.
- Errors: network failure, 5xx or 429 → `retry` after 5 min, 15 min, 1 h, 6 h; after 6 attempts →
  `needs_attention`. A 4xx validation error, a deleted or suspended Daftra client → 
  `needs_attention` immediately, with Daftra's message. A manual retry from the card re-reads
  first (step 1).
- Hard limits in code: writes only to the record of a `primary` link; never to a `duplicate`;
  no invoices, no client creation, no ZATCA calls. Logs carry ids, counts and codes only, never
  names, VAT numbers or the key.
- Rollback: turn `DAFTRA_WRITES_ENABLED` off; the stored `before` lets the accountant restore a
  record by hand if needed.

## 6. Routes

Under `/api/accounting/customer-accounts/:id/identity`, area `finance`, accountant writes and
accountant/admin reads, request size limits, idempotency keys and audit as in `financeRoutes.js`:
- `GET` — current version, history, sources (linked/suggested Daftra records), completeness.
- `POST /preview` — returns the diff for RentIT and Daftra and the duplicate set.
- `POST /approve` — body: chosen field values, `invoiceBranchId`, `daftraClientId`, `sourceKeys`,
  `evidenceFileId`, `reason`, `expectedVersion`.
- `POST /outbox/:outboxId/retry` — accountant, only from `needs_attention` or `retry`.

## 7. Testing and rollout

- Unit: field rules, diff builder, full-record PUT builder keeps every other field, retry
  schedule, card states.
- SQL tests run as `service_role` (lesson of 2026-12-12): approval is atomic, a concurrent approval
  is refused, versions cannot be updated or deleted, duplicate links are never queued.
- Staging E2E against a stub Daftra (fictional data), and one end-to-end check against the Daftra
  trial account: approve → record updated and verified; manual edit after preview →
  `needs_attention`; rejected data → shown to the accountant; duplicate untouched.
- Rollout, each step with owner approval: (1) PR: SQL + Worker, writes off, Staging gate;
  (2) PR: screens, Staging gate and browser walk-through; (3) Production with writes off; the
  accountant approves the Zamil identity (RentIT only) and the owner reviews it; (4) writes on;
  the first job (Zamil, Daftra record 5) is checked in Daftra before more.

## 8. Open points

1. Daftra field mapping for building number, additional number and district, so they reach
   Daftra's ZATCA XML. Check on the trial account before writing code (create a test invoice and
   read its buyer block).
2. The legal name for Zamil (owner said «الزامل للمكيفات»; the customer's own invoice shows
   «شركة الزامل للمكيفات والأجهزة المنزلية (شركة شخص واحد)», CR 2050033719; the VAT number
   300465784610003 resolves to the parent «شركة صناعات البناء المتقدمة», likely a VAT group).
   The accountant decides with evidence; the design does not.

## 9. Not in scope

Creating Daftra clients, invoices and credit notes (D3), ZATCA submission, individuals, the AI
assistant (separate project B).
