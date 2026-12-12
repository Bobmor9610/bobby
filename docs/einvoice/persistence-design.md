# E-invoice persistence (design, not built)

Status: proposal for owner approval. No code, no migration, no deploy.
Builds on: `documentPlan.js` (what to issue), `ublInvoice.js` (XML),
`signInvoice.js` (hash, signature, QR), `signingCredentials.js` (key custody).

## 1. What must be true

1. A signed document is never changed or deleted. Corrections are new
   documents (381), never edits.
2. Each signing unit (one CSID) has one unbroken chain: ICV goes 1, 2, 3 …
   with no gaps or repeats, and each document's PIH is the previous
   document's hash. The first PIH is the ZATCA constant (hash of "0").
3. A document is issued once, even if its trigger arrives twice.
4. Every simplified document is reported to ZATCA within 24 hours, and an
   unreported one becomes visible to the accountant well before that.
5. Staging and sandbox/simulation chains can never mix with the Production
   chain.

## 2. Tables (all RLS on, no direct-client policy; Worker only)

**`einvoice_units`**: one row per signing unit.
id, environment (`sandbox|simulation|production`), certificate serial,
`last_icv` (bigint, starts 0), `last_hash` (starts at the constant), active
flag. Only one active unit per environment. The Production Worker may only
use a `production` unit; Staging may never (same rule as
`signingCredentials.js`).

**`einvoice_documents`**: insert only.
id, unit id, `icv` (unique per unit), `pih`, `invoice_hash`, document key
(unique, e.g. `AWR-2026-000123:386`, from `documentPlan.js`), invoice number
(BT-1), UUID, type code (386/381/388), request id, referenced document id
(381 and 388 point to the 386), issue date and time, net / VAT / gross,
signed XML (text), XML SHA-256, QR (base64), certificate serial, created at.
A trigger rejects every `UPDATE` and `DELETE`; foreign keys are
`on delete restrict`.

**`einvoice_issue_jobs`**: what still needs issuing.
document key (unique), request id, reason, status
(`pending|issued|failed|blocked`), attempts, last error code, document id
once issued. A receipt or a line-state change inserts a job; the unique key
makes a repeated trigger a no-op.

**`einvoice_submissions`**: insert only, one row per reporting attempt.
document id, attempt number, sent at, HTTP status, ZATCA result
(`REPORTED|REPORTED_WITH_WARNINGS|NOT_REPORTED`), warning and error codes,
response hash. The current reporting state of a document is its latest row.

Storing the signed XML in Postgres (about 10–20 KB each) keeps the document
and the chain step in one transaction. Moving old XML to R2 later is
possible without changing the chain.

## 3. Issuing one document

The key lives in the Worker and the chain lives in the database, so one
database transaction cannot hold both. The design uses one writer plus a
check:

1. **One writer.** Jobs are processed by a queue consumer with
   `max_concurrency = 1`, so normally only one document is signed at a time.
2. **Read the head.** The consumer reads the active unit's `last_icv` and
   `last_hash`.
3. **Build and sign in the Worker** with ICV = `last_icv + 1` and
   PIH = `last_hash`.
4. **Commit (one DB function, `einv_commit_document`).** It locks the unit
   row, checks that `last_icv` and `last_hash` are still what the Worker
   read, inserts the document, moves the unit head to the new ICV and hash,
   and marks the job `issued`, all in one transaction.
5. **If the head moved** (should not happen with one writer), the commit
   refuses, nothing is stored, and the Worker re-signs on the new head. A
   signed document that was never committed was never given to anyone or
   reported, so throwing it away is safe.
6. **Before step 3** the consumer checks the job's document key is not
   already issued, so a retried message does not sign twice.

## 4. What triggers each document

| Document | Trigger | Automatic? |
|---|---|---|
| 386 prepayment | a customer receipt is recorded (card, bank transfer, or technician collection, see D2) | yes |
| 381 credit note | a line is canceled or a partial execution is accepted | yes, once refund amount is known |
| 388 final | `documentPlan.js` returns `settled` (no line still pending) | yes |

Retrying a `failed` job or releasing a `blocked` one is an accountant action
in the app (role `accountant`), logged with the actor.

Before signing is activated (no CSID secret set), jobs simply stay
`pending`. Nothing is lost, and activation issues the backlog in order.

## 5. Reporting to ZATCA (simplified invoices)

1. After commit, a message on queue `einvoice-report` carries the document id.
2. The consumer sends the signed XML to the reporting API with the CSID and
   its API secret (a third Worker secret, set only at activation).
3. Results:
   - `REPORTED` or `REPORTED_WITH_WARNINGS`: done; warnings shown to the
     accountant.
   - `NOT_REPORTED` (validation errors): no automatic retry. The accountant is
     alerted; the fix is a new document (usually a 381 and a corrected
     invoice). The ICV stays used; the chain is not rewound.
   - Timeout or 5xx: retried with backoff.
4. A cron every 30 minutes alerts the accountant for any document not
   reported after 12 hours, which leaves 12 hours before the 24-hour limit.

Tax invoices for businesses (B2B, clearance before handing to the customer)
are out of scope until the accountant confirms whether we sell to businesses.

## 6. Archive and access

- Documents and submissions are never deleted. Retention follows the VAT law
  period; the accountant confirms the exact number of years.
- Read routes for the accountant: list by request, view XML, view a printable
  copy with the QR (rendered from the stored XML, never rebuilt from
  current data).
- Customers get their copy through the same route as the payment link (see
  the Moyasar design, D1).

## 7. Order of work

1. Migration: four tables, the immutability triggers, `einv_commit_document`;
   DB tests that prove no gaps, no repeats, no update, no delete, and that a
   stale head is refused (Staging).
2. Issue-jobs consumer with the sandbox CSID, then Staging tests including
   two consumers racing (the commit check must refuse one).
3. Reporting consumer and the 12-hour alert, against the ZATCA sandbox.
4. Accountant read routes and the printable copy.
5. Connect the triggers (receipt → 386; line changes → 381/388).

## 8. Decisions needed

- **D1, invoice number (BT-1):** proposed `AWR-2026-000123-386`,
  `…-381-L2`, `…-388` (the AWR number plus type). Needs the accountant.
- **D2, technician collection:** is a 386 issued when the technician
  collects (money received on our behalf) or only when the accountant
  matches the remittance? Needs the accountant.
- **D3, retention period:** the number of years documents are kept. Needs
  the accountant.
