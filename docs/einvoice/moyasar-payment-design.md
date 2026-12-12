# Moyasar card payment → receipt → 386 invoice (design, not built)

Status: proposal for owner approval. No code, no migration, no deploy.
Evidence: Moyasar test mode checked locally on 2026-12-12 (mada approved → `paid`;
mada insufficient funds → `failed`; visa without 3DS → `paid`). All three
carried `metadata.request` and were read back server-side with the secret key.

## 1. Where it fits

Today an individual request in `awaiting_payment` leaves that state in one of
two ways, both in `supabase/migrations/20261209095000_fin_collection_commands.sql`:

| Way | Function | Receipt method | Who |
|---|---|---|---|
| Technician collects | `fin_record_contractor_collection` | `contractor_collected` (status `recorded`) | technician |
| Bank transfer | `fin_verify_direct_transfer` | `direct_transfer` (status `verified`) | accountant |

Card payment becomes a third way with the same end state: one receipt per
request, a contractor payable, request → `ready_to_execute`, one event.
The two existing ways stay unchanged.

## 2. Flow

1. **Payment session (Worker).** An authorised user (or a signed customer
   link, see decision D1) asks for a session for request R. The Worker checks
   R is `awaiting_payment`, `buyer_kind = individual`, no live receipt, and
   stores a row in `finance_online_payment_sessions`: id (uuid), request id,
   amount in halalas = `gross_total × 100`, request version, expiry (30 min),
   status `open`. The amount always comes from the database, never from the
   browser.
2. **Payment page (frontend).** Moyasar's form with the publishable key only,
   `amount` from the session, `currency = SAR`, `metadata = {session, request}`,
   `callback_url` = our return page. mada always goes through 3DS.
3. **Confirm (Worker).** The return page sends only the Moyasar payment id.
   The Worker calls `GET /v1/payments/:id` with the secret key and accepts it
   only if: `status = paid`, `currency = SAR`, `amount` = session amount,
   `metadata.session` = an open, unexpired session for that request.
   Anything else changes nothing and is logged.
4. **Record (one DB function, new).** `fin_record_online_payment` in one
   transaction: lock session, then request; same guards as the other two
   ways; insert a receipt with method `online_card`, status `verified`,
   `moyasar_payment_id` (unique); insert the contractor payable as `ready`
   (money is already with us, as with a bank transfer); request →
   `ready_to_execute`; event `online_payment_verified`; session → `used`.
5. **Webhook (backup path).** Moyasar's `payment_paid` webhook, checked
   with its secret token, triggers the same GET-and-record. The unique
   payment id makes the second arrival a no-op, so the customer closing the
   tab before the return page loses nothing.
6. **Sweep (cron, every 10 min).** Sessions still `open` past expiry are
   checked once against Moyasar, then marked `expired`. This catches a
   payment where both the return page and the webhook were lost.
7. **386 invoice.** After step 4 commits, a queue message
   `einvoice.issue_prepayment {requestId, receiptId}` is sent. The consumer
   builds, signs and stores the 386. This needs the persistence stage
   (immutable documents, ICV/PIH chain, 24-hour reporting queue), which is
   not built yet. Until then the receipt is recorded and the invoice shows
   as "pending issuance"; nothing is lost because the message can be
   replayed from receipts that have no document.

## 3. Failure handling

| Case | Result |
|---|---|
| Card declined / 3DS rejected | Moyasar `failed`; session stays `open`; customer may retry |
| Paid amount ≠ session amount | Not recorded; flagged to the accountant for refund |
| Request already paid another way | `AW_ALREADY_PAID`; flagged to the accountant for refund |
| Price changed after session made | Version check fails; flagged; refund |
| Moyasar API down at confirm | Webhook or sweep records it later |
| Same payment arrives twice | Second one is a no-op (unique payment id) |

Refunds are done by the accountant in the Moyasar dashboard in this phase;
the system only shows the flag. A later 381 credit note covers the invoice
side.

## 4. Database changes (one migration, Staging first)

- `finance_customer_receipts.method` gains `online_card`; new column
  `moyasar_payment_id text unique`; the method constraint requires it, and
  `status = 'verified'`, for `online_card`.
- New table `finance_online_payment_sessions` (RLS on, no direct-client
  policy; Worker only).
- New function `fin_record_online_payment` (security invoker, idempotency key
  = payment id).

## 5. Secrets and config

- `MOYASAR_SECRET_KEY` and `MOYASAR_WEBHOOK_SECRET`: Worker secrets
  (Staging with test keys, Production with live keys only after approval).
- `MOYASAR_PUBLISHABLE_KEY`: Worker var, sent to the browser.
- Flag `ONLINE_PAYMENT_ENABLED=false` by default.
- The Production Worker refuses `pk_test_`/`sk_test_` keys and Staging
  refuses live keys, the same rule as the ZATCA signing environment.

## 6. Order of work

1. Migration + DB function + tests (Staging).
2. Worker routes: create session, confirm, webhook, sweep cron.
3. Payment page and return page (frontend).
4. Staging end-to-end with Moyasar test cards (approved, declined, closed tab).
5. 386 issuance hook, after the e-invoice persistence stage.

## 7. Owner decisions needed

- **D1, how the customer reaches the page:** (a) a signed, expiring link
  sent by WhatsApp; (b) the technician shows a QR code on site; (c) both.
- **D2, Moyasar live account:** the commercial contract, fees, and the
  settlement bank account are the owner's. The live keys are needed only at
  Production activation.
- **D3, Moyasar fees in the books:** settlement arrives net of fees; the
  accountant decides whether fees are booked per payment or per settlement.
