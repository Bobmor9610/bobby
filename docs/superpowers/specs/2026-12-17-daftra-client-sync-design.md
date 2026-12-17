# Daftra client sync, design (D1–D2)

Status: draft for owner approval, 2026-12-17. Nothing here is implemented.

## 1. Purpose and decisions already taken

- Daftra stays the issuer of tax invoices and the channel to ZATCA. RentIT will later create
  invoices in Daftra (draft first). Owner decision 2026-12-17.
- Before any invoice can be created, every RentIT customer account must point to exactly one
  Daftra client, and every Daftra client that RentIT bills must be known to RentIT. The owner
  asked for both directions: import Daftra's clients into RentIT, and send RentIT's accounts to
  Daftra, with a match that is "correct and sound".
- This spec covers clients only. Invoices (D3) and ZATCA monitoring (D4) get their own specs.

## 2. What exists today

- RentIT: `public.customer_accounts` (migration 20261209090000). One row per legal entity,
  `kind` individual|company, `vat_number` `^3[0-9]{13}3$`, `cr_number` `^[0-9]{10}$`,
  `address` jsonb (required for companies), `status` active|inactive|needs_review, `version`.
  Unique index on (vat_number, cr_number) when a VAT number exists. Changes are logged in
  `customer_account_events`.
- Zamil installation end customers are not customer accounts; they live on `service_orders`
  (`customer_name`, `customer_phone`, `external_order_id`).
- Daftra (read 2026-12-17, single branch id 1): 99 clients, 43 of type business (3).
  Daftra stores the VAT number in `bn1`, the CR in `bn2`, type 2 individual / 3 business,
  address in `address1/address2/city/state/postal_code`. Several records are incomplete:
  the Zamil client has a VAT number but no CR and no address; one client has its whole
  national address typed into `city`.

## 3. Matching rules

Matching never uses the name alone. A name is a suggestion for a person to confirm.

| Rule | Condition | Result |
|---|---|---|
| M1 | Same VAT number and same CR on both sides | linked automatically |
| M2 | Same VAT number, CR empty on one side, and the VAT number is unique on both sides | linked automatically, flagged "CR missing" |
| M3 | Same VAT number but different CRs (VAT group) | needs review |
| M4 | No VAT number on either side; normalised names equal | suggestion, accountant confirms |
| M5 | Anything else | unlinked |

Name normalisation for M4: trim, collapse spaces, lower-case Latin, remove tatweel and
Arabic diacritics, unify alef/hamza forms and taa marbuta, drop the words شركة / مؤسسة /
Co. / Company / LTD / المحدودة.

A link is one-to-one: a Daftra client links to at most one customer account and the
reverse, enforced by unique constraints.

## 4. Data model (new migration, service-role only, RLS on)

- `daftra_clients` — a mirror of Daftra clients as last read: `daftra_client_id` (PK),
  `client_number`, `type`, `business_name`, `vat_number`, `cr_number`, `address` jsonb,
  `raw` jsonb, `daftra_modified_at`, `fetched_at`, `fingerprint` (sha256 of the identity
  fields). Never edited by people; only the sync writes it.
- `daftra_client_links` — `customer_account_id` unique, `daftra_client_id` unique,
  `match_rule` (M1..M4, manual), `status` linked|needs_review|conflict, `confirmed_by_user_id`,
  `last_pushed_fingerprint`, `last_pulled_fingerprint`, `version`, timestamps.
- `daftra_outbox` — one row per intended write to Daftra: `kind` client_create|client_update,
  `customer_account_id`, `payload` jsonb, `payload_fingerprint`, `status`
  pending|sent|failed|blocked, `attempts`, `next_attempt_at`, `daftra_client_id`,
  `last_error`. Unique (kind, customer_account_id, payload_fingerprint) so the same change is
  queued once.
- Link and outbox events go to a new append-only `daftra_sync_events` table.

## 5. Flows

### 5.1 Initial import (D1, read-only towards Daftra)

1. Pull every Daftra client page by page into `daftra_clients`.
2. Apply M1–M5 against `customer_accounts`.
3. The accountant opens «مطابقة عملاء دفترة» and works three lists: suggested (M4),
   needs review (M3), Daftra companies with no RentIT account. For a Daftra company with no
   account, the accountant creates the RentIT account from the Daftra data in one step, with no owner approval (owner decision 2026-12-17)
   (the normal customer-account command, so validation and audit are unchanged).
4. Individuals (type 2), including «cash customer», are mirrored but get no customer account.
   They are only linked later when an invoice needs them.

### 5.2 RentIT to Daftra (D2, writes)

- A new or changed customer account, once linked or approved for creation, queues an outbox
  row. Nothing is sent from inside the user's request.
- The queue consumer:
  - for create: searches Daftra by VAT number first; if a client exists it links instead of
    creating (protects against a retry after a lost response, since Daftra has no idempotency
    key);
  - for update: reads the Daftra client, applies only RentIT-owned fields, and sends the
    complete record back (Daftra's update is a full PUT; fields left out may be cleared).
- RentIT owns: legal name, VAT number, CR, kind/type, structured address. Daftra keeps
  everything else (balances, credit limit, notes, staff, categories).

### 5.3 Daftra to RentIT (changes made in Daftra)

- A scheduled pull (every 6 hours, plus Daftra's "client created/updated/deleted" webhook as
  a hint to pull sooner) refreshes the mirror.
- If a linked client's RentIT-owned fields differ from RentIT, the link becomes `conflict` and
  appears in the exceptions box. RentIT never overwrites itself silently from Daftra, and
  never pushes over a change it has not seen.
- Webhook payloads are not trusted: the Worker only re-reads the client through the API.

## 6. Access and secrets

- The Worker uses a Daftra API key restricted with an «Only Allow» role to `client`
  (D1–D2), later `invoice` and `invoice_payment`. It is stored as the Worker secret
  `DAFTRA_API_KEY`, entered by the owner; never in chat, files or command arguments.
- Feature flags `DAFTRA_SYNC_ENABLED` (pull) and `DAFTRA_WRITES_ENABLED` (outbox send), both
  absent from wrangler.toml by default, like the installation flags.
- Base URL `https://trkeebpro.daftra.com/api2/`. Pacing: one request at a time per consumer,
  backoff on 429.

## 7. Staging and testing

Daftra has no sandbox. Staging must never write to the production Daftra account, and must
not hold production client data (copying production data to Staging needs a sanitized export
approved by the owner). Owner decision 2026-12-17: no paid second account.

- Staging always talks to a stub Daftra server (a small fake in the Worker test harness that
  answers the client endpoints from fictional fixtures). No Daftra key is set on Staging.
- Before D2 writes are switched on in Production, one end-to-end check runs against a free
  14-day Daftra trial account (no subscription, no card), created by the owner for that test
  window only and closed afterwards. It needs its own API key, never the production one.
- The first production pull (D1) is read-only; the first production write (D2) is one client,
  approved by the owner, then checked in Daftra before the outbox is opened for the rest.

Unit tests use recorded Daftra responses with fictional data. Matching rules get table tests, including VAT
groups, missing CR, and Arabic name variants.

## 8. Open questions for the owner

1. (Decided 2026-12-17: stub on Staging plus a free trial window, section 7.)
2. (Decided 2026-12-17: the accountant creates RentIT accounts from Daftra companies directly,
   through the normal customer-account command, audited as usual.)
3. Where to store the RentIT account id inside Daftra: a client custom field «RentIT ID» if
   the account has client custom fields, otherwise the client notes. To verify on the account.

## 9. Not in scope

Invoices, credit notes, payments, ZATCA submission, products and price lists.
