# Daftra client field mapping (verified on the trial account)

Date: 2026-12-19. Spike for the billing identity feature (spec: `2026-12-19-billing-identity-design.md`, sections 5 and 8).
All values below were observed through the `daftra-trial` MCP. The MCP does not expose raw HTTP; REST paths are
inferred from response metadata and are marked as such.

## 1. Account checked

- `daftra_whoami` returned subdomain `kumeelalnahab`, site_id 5141749, staff_id 1. It is NOT `trkeebpro`.
- Note: the same response labels the tier `"production"` (a Daftra plan label, not RentIT's Production). The brief
  designates this connector as the trial account; the owner approved writes on it on 2026-12-19.
- One branch only: id `1`, "Main Branch". `request_branch_id: 1` was passed on every call.
- Created on the trial account (nothing deleted):
  - Test client id **7** (client_number 000006), `[CHECK] شركة اختبار الهوية`.
  - Draft invoice id **1** (number `draft-1`, `draft: "1"`, not issued, not sent, `e_invoice_status: "Not Submitted"`).
- Gotcha: the draft invoice needed `Invoice.client_email` (a synthetic `spike@example.invalid`), otherwise Daftra
  failed with "client_email required if you send by email". Not relevant to client sync.

## 2. Tools, endpoints, body shapes

| Purpose | MCP tool | REST (from `links`/pagination) |
|---|---|---|
| Get one client | `daftra_get_client` `{id, request_branch_id}` | `GET /api2/clients/<id>.json` (path `api2/clients` confirmed by `pagination.next = "api2/clients?page=2..."`; the `/<id>.json` suffix is an assumption) |
| Update client | `daftra_update_client` `{id, Client:{...}, ClientDetail?, le_custom_data_client?}` | `PUT /api2/clients/<id>.json` (the tool text says "/api2 rebuilds the body from the keys the route accepts") |
| Create client | `daftra_create_client` `{Client:{...}}` returns `{created_id}` | `POST /api2/clients.json` (assumed) |
| Search clients | `daftra_search_clients` | `GET /api2/clients?...` |

- GET response body: `{"data": {"Client": {...flat fields...}}, "links": {...}}`. Search returns `data[].Client`.
- PUT/POST request body: `{"Client": {...}}`. A successful PUT returns only `{"links": {...}}` (no record echo), so re-GET to verify.
- The MCP does not reveal the REST host/path. The Worker URL `https://<sub>.daftra.com/api2/clients/<id>.json`
  with header `apikey` remains an ASSUMPTION to confirm in Task 4/5 against the real API (read-only GET first).

## 3. Every client field seen (GET, `data.Client`)

id, is_offline, client_number, site_id, staff_id, business_name, first_name, last_name, email, address1, address2,
city, state, postal_code, phone1, phone2, country_code, notes, active_secondary_address, secondary_name,
secondary_address1, secondary_address2, secondary_city, secondary_state, secondary_postal_code,
secondary_country_code, language_code, default_currency_code, last_login, suspend, last_ip, national_id, created,
modified, follow_up_status, category, category_id, original_site_id, group_price_id, timezone, bn1, bn1_label,
bn2_label, bn2, starting_balance, photo, birth_date, gender, map_location, type, credit_limit, credit_period,
branch_id, link, secondary_follow_up_status, extra_details, is_government_entity, identifier_type.
The list/search response additionally carries `addresses[]`, `default_address` and `tags[]` (not in single GET).

Key findings:

- **VAT = `bn1`**, **CR = `bn2`**. The `daftra_create_client` tool text says the opposite; the live validation error
  is authoritative: `bn1` "VAT number must be 15 digits, start and end with 3", `bn2` "commercial registration /
  unified number must be 10 digits". Sending them swapped was rejected (400).
- Setting `bn1` or `bn2` makes the client `type: "3"` (Business). `type` is derived, never sent meaningfully.
- **Suspend flag: `suspend`**, string `"0"` (active) / `"1"` (suspended, per Daftra suspended-client check).
- **No dedicated building number, district, additional number or short address field.** Only address1, address2,
  city, state, postal_code, country_code (plus the `secondary_*` set, which is a separate shipping address).
  `state` is the only spare line; `notes` is free text.
- `identifier_type`: `""` on the client; the invoice shows `client_identifier_type: "CRN"` derived from
  `extra_details.KSA.identifier_type` (see section 6).

## 4. Draft invoice buyer block (`daftra_get_invoice` id 1)

Copied from the client at invoice creation: `client_business_name`, `client_email`, `client_address1`,
`client_address2`, `client_postal_code`, `client_city`, `client_state`, `client_country_code`, `client_bn1`,
`client_bn2`, `client_type` (3), `client_identifier_type` ("CRN"), plus nested `Client`. Building number, district
and additional number are NOT separate: they only appear inside address1/address2 text. The e-invoice XML/QR was
not readable (`qr_code_url: false`, draft); `invoice_html_url` and `invoice_pdf_url` exist but were not fetched.
Consequence: a client edit after invoice creation does not change the stored invoice snapshot of existing invoices;
new invoices read the client at creation time.

## 5. Full PUT behaviour (client 7, only `address2` changed)

- PUT sent with the complete GET record (all 58 keys, including `id`, `created`, `modified`, `site_id`...).
  Response success. Re-GET: address2 changed, everything else equal.
- No field was cleared. Normalisations seen: `null` becomes `""` for first_name, last_name, phone1, phone2,
  secondary_*, default_currency_code, category, photo, map_location, link, national_id, last_ip, bn1_label,
  bn2_label; `extra_details` null becomes `"{}"`; `last_login` becomes `"0000-00-00 00:00:00"`; `birth_date`
  becomes `"0000-00-00"`. `modified` did not change.
- Read-only / ignored keys: `id`, `created`, `modified`, `site_id` were accepted without error and not changed
  (sending them is harmless, but RentIT should strip them). No key was rejected. Per the tool text, any key omitted
  from the body is written EMPTY (a two-field PUT blanked business_name); always send the full record.
- **Daftra prefixes address1 and address2 on save with a space plus a zero-width character** (displays as
  `" ​1234 ..."`). Sent plain, stored prefixed; sent already prefixed, stored once (not doubled). Comparison and
  hashing must strip leading whitespace and zero-width characters (U+200B, U+200C, U+200D, U+FEFF) from address1/2.
- `extra_details.KSA.identifier_type: "CRN"` was visible on the invoice's nested Client before the PUT; after the
  PUT the client's own `extra_details` is `"{}"`. The identifier type is derived (CRN when bn2 is set); re-check on a
  new invoice if this matters (not tested to avoid a second invoice).

## 6. Final mapping (RentIT field to Daftra field)

| RentIT | Daftra `Client` key | Note |
|---|---|---|
| legal name | `business_name` | |
| VAT number | `bn1` | 15 digits, starts and ends with 3 |
| commercial registration | `bn2` | 10 digits |
| building number + street | `address1` = `"<building> <street>"` | fallback (no dedicated field) |
| district + additional number | `address2` = `"<district> - <additional>"` | fallback |
| city | `city` | |
| postal code | `postal_code` | |
| country | `country_code` = `"SA"` | |
| short address | not sent | no field; Daftra `notes` is not used (free text, user-owned) |
| district (optional duplicate) | `state` | left untouched by sync (not part of RentIT identity) |
| suspended | `suspend` | `"1"` suspended |

Decision: **fallback mapping, no dedicated fields exist** (Task 4 uses the fallback from its brief unchanged).

## 7. Constants for Task 4/5

```js
// RentIT identity -> Daftra Client keys (values are expressions over the approved identity)
export const DAFTRA_ADDRESS_MAPPING = {
  business_name: 'legalName',
  bn1: 'vatNumber',
  bn2: 'crNumber',
  address1: '`${buildingNumber} ${street}`',
  address2: '`${district} - ${additionalNumber}`',
  city: 'city',
  postal_code: 'postalCode',
  country_code: '"SA"',
};
// compare keys (after trimming whitespace and zero-width characters on address1/address2)
export const DAFTRA_IDENTITY_KEYS = ['business_name','bn1','bn2','address1','address2','city','postal_code','country_code'];
// stripped from the body before PUT (harmless if sent, but never rely on them)
export const DAFTRA_READ_ONLY_KEYS = ['id','created','modified','site_id','client_number','last_login','last_ip','addresses','default_address','tags'];
export const SUSPENDED_KEY = 'suspend'; // "1" = suspended
```

REST URLs (assumption beyond the MCP, to confirm in Task 4/5):
`GET|PUT https://<sub>.daftra.com/api2/clients/<id>.json`, body `{"Client": {...}}`, GET returns `data.Client`.
