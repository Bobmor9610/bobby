# Daftra client field mapping (verified on the trial account)

Date: 2026-12-19. Spike for the billing identity feature (spec: `2026-12-19-billing-identity-design.md`, sections 5 and 8).
All values below were observed through the `daftra-trial` MCP. The MCP does not expose raw HTTP; REST paths are
inferred from response metadata and are marked as such.

## 1. Account checked

- `daftra_whoami` returned subdomain `kumeelalnahab`, site_id 5141749, staff_id 1. It is NOT `trkeebpro`.
- Note: the same response labels the tier `"production"` (a Daftra plan label, not RentIT's Production). The brief
  designates this connector as the trial account; the owner approved writes on it on 2026-12-19 (relayed by the controller).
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

## 5. Values written to test client 7 and full PUT behaviour

Created with (`Client`): business_name `[CHECK] شركة اختبار الهوية`, bn1 `399990000000993`, bn2 `7010000099`,
address1 `1234 شارع الاختبار`, address2 `حي الاختبار - 5678`, city `الدمام`, state `حي الاختبار`,
postal_code `32234`, country_code `SA`, notes `building 1234; additional 5678; short ABCD1234 (synthetic spike)`.
The short address `ABCD1234` has no field and was NOT sent as a field (it only appears inside the free-text `notes`
of this synthetic record; RentIT must not do that). Building `1234` and additional `5678` were sent only inside
address1/address2 (and in notes).

Full PUT test (only `address2` changed, everything else echoed from the GET):
- address2 before: displayed as space + invisible char + `حي الاختبار - 5678`; sent in the PUT: `حي الاختبار - 5679`
  (plain, no prefix); after: displayed as space + invisible char + `حي الاختبار - 5679`.
- PUT carried the full record as returned by GET (all keys, including id, created, modified, site_id,
  client_number). Success response returned only `links`. Re-GET: only address2 differed, apart from the normalisations listed below (null → "", extra_details null → "{}").
- No field was cleared. Normalisations: `null` becomes `""` for first_name, last_name, phone1, phone2, secondary_*,
  default_currency_code, category, photo, map_location, link, national_id, last_ip, bn1_label, bn2_label;
  `extra_details` null becomes `"{}"`; `last_login` becomes `"0000-00-00 00:00:00"`; `birth_date` becomes
  `"0000-00-00"`. `modified` did not change.
- Keys `id`, `created`, `modified`, `site_id` were sent back with their GET values and were **accepted and ignored**
  (no error, values unchanged). No key was rejected. Nothing else about read-only behaviour was tested. The tool
  schema types `Client` as a free object, so it does not list accepted keys.
- Per the tool text, any key omitted from the PUT is written EMPTY (a two-field PUT blanked business_name), so always
  send the full record.

Leading prefix on address lines:
- On create I sent address1 and address2 plain (no leading characters). The GET returned both with a leading
  space followed by an invisible character, which is consistent with U+0020 U+200B (not byte-verified; the tool
  output shows it as `" ​"`).
- On the PUT I sent address1 as `" \u200b1234 شارع الاختبار"` (U+0020, U+200B, then text) and it came back with one
  prefix, not two. I sent address2 plain and it came back prefixed.
- So Daftra adds a leading prefix when missing and does not double it. Basis for the strip rule: compare
  address1/address2 after removing leading whitespace and zero-width characters (U+0020, U+200B, U+200C, U+200D,
  U+FEFF). Sending the plain value is safe.

## 6. Final mapping (RentIT field to Daftra field)

| RentIT | Daftra `Client` key | Note |
|---|---|---|
| legal name | `business_name` | |
| VAT number | `bn1` | 15 digits, starts and ends with 3 |
| commercial registration | `bn2` | 10 digits |
| building number | `building_no` | dedicated field (section 9) |
| street | `address1` | saved together with `building_no` |
| additional number | `address2` | saved together with `short_address` |
| district | `state` | |
| city | `city` | |
| postal code | `postal_code` | |
| country | `country_code` = `SA` | constant |
| short address | `short_address` | `""` when the approved identity has none |
| suspended (read only) | `suspend` | see section 7 |

Note: Daftra has a `state` field. RentIT does not write it (it only echoes back whatever the GET returned). In this
spike `state` was set to the district on creation only to see the invoice block; it is not part of the mapping.

Decision (superseded 2026-12-22, see section 9): the fallback mapping above was replaced by the dedicated Saudi fields.

## 7. Constants for Task 4/5

```js
// Superseded by section 9: the current key set also has building_no, short_address and state.
export const DAFTRA_IDENTITY_KEYS = ['business_name','bn1','bn2','address1','address2','city','postal_code','country_code'];

export function toDaftraIdentity(identity) {
  return {
    business_name: identity.legalName,
    bn1: identity.vatNumber,
    bn2: identity.crNumber,
    address1: `${identity.buildingNumber} ${identity.street}`,
    address2: `${identity.district} - ${identity.additionalNumber}`,
    city: identity.city,
    postal_code: identity.postalCode,
    country_code: 'SA',
  };
}

// Compare address1/address2 after stripping leading whitespace and zero-width characters (section 5).
export const SUSPENDED_KEY = 'suspend';
export const isSuspended = (raw) => String(raw) === '1';

// VERIFIED accepted-and-ignored on PUT (section 5): strip these before the PUT.
export const DAFTRA_READ_ONLY_KEYS = ['id', 'created', 'modified', 'site_id'];
// ASSUMED read-only, not tested: client_number, last_login, last_ip, addresses, default_address, tags.
```

Recommendation for later code: build the PUT body from the latest GET `data.Client`, delete only the VERIFIED set,
then overwrite the identity keys. Do not strip the ASSUMED keys unless the trial check (Task 9) shows they are
rejected; `addresses`, `default_address` and `tags` are not returned by the single GET (only by list/search), so
they never need to be echoed. The PUT tool schema does not list accepted keys, so no further keys can be named from it.

REST URLs: `GET|PUT https://<sub>.daftra.com/api2/clients/<id>.json`, PUT body `{"Client": {...}}`, GET returns
`data.Client`. Only the `api2/clients` path is confirmed by the MCP; host and `.json` suffix are an assumption.

## 8. Open items for Task 4/5

1. `extra_details` came back `"{}"` after the PUT (it was null on the client GET before, while the invoice's nested
   Client showed `{"KSA": {"identifier_type": "CRN"}}`). This may have dropped the KSA identifier type (CRN). The PUT
   body must echo `extra_details` exactly as the GET returned it; check on a fresh draft invoice that
   `client_identifier_type` is still `CRN` after a sync.
2. REST host and path (`https://<sub>.daftra.com/api2/clients/<id>.json`) are an assumption, to be confirmed in the
   Task 9 trial check.
3. The ASSUMED read-only keys in section 7 are unverified.
4. Draft invoice creation needed `Invoice.client_email`; irrelevant to client sync.

## 9. Correction 2026-12-22: dedicated Saudi address fields exist

Sections 2 and 5 to 7 above said Daftra has no dedicated building number, district, additional number or short address field.
That was wrong. Those fields exist, but they are returned by `GET /api2/clients/{id}.json` (by id) and not by the list endpoint,
which is why the first spike missed them. Verified on the trial account with a GET by id and a full PUT:

| Daftra key | Holds |
|---|---|
| `building_no` | building number (saved together with `address1`) |
| `address1` | street name |
| `address2` | additional number (saved together with `short_address`) |
| `short_address` | short address, e.g. `ABCD1234` |
| `state` | district |
| `city`, `postal_code`, `country_code` | as before |
| `secondary_*` | the shipping address; RentIT does not touch it |

A field left out of a write is saved empty, so the full PUT (`buildDaftraPut`) echoes the whole GET record and the approved
identity explicitly sends all of `building_no`, `address1`, `address2`, `short_address`, `state`. Read back exactly:
building_no 1234, address1 "شارع الاعتماد", address2 "5678", short_address ABCD1234, state = district. The approved identity is the
authority: an absent short address is sent as an empty string and shows as a change in the preview.

## ZATCA: where the buyer's district goes (checked 2026-12-22)

Sources are the owner's local copies of the official ZATCA material in `tax/`:
- the *Electronic Invoice XML Implementation Standard* (2023-05-19);
- SDK 238-R3.4.9: the sample invoices in `Data/Samples` and the validation rules in `Data/Rules/Schematrons/20210819_ZATCA_E-invoice_Validation_Rules.xsl`.

- **BR-KSA-63:** for a buyer whose country is `SA`, a standard tax invoice (`01…`) must carry:
  - street name (`cbc:StreetName`, BT-50);
  - building number (`cbc:BuildingNumber`, KSA-18);
  - postal code (`cbc:PostalZone`, BT-53);
  - city (`cbc:CityName`, BT-52);
  - **district (`cbc:CitySubdivisionName`, KSA-4)**;
  - country code.
- **The region is a different element:** `cbc:CountrySubentity` (BT-54) is optional, and the SDK samples leave it out. The additional number (`cbc:PlotIdentification`) is also optional for the buyer.
- **Severity:** the SDK flags BR-KSA-63 as `warning`, not `error`. An invoice whose buyer district is missing or misplaced is accepted with a warning, not rejected.

What is still not proven is which Daftra client field Daftra's XML builder uses for `CitySubdivisionName`.
- On a Saudi account, Daftra's client record has `building_no`, `address1` (street), `address2` (additional number), `short_address`, `city`, `state` and `postal_code`. `state` is the only field that can hold the district, so the mapping writes the district there.
- The worst case, if Daftra put `state` into `CountrySubentity`, is a BR-KSA-63 warning. Production Daftra clients today have no separate district at all, so writing it to `state` cannot make an invoice worse.

**How to close it without a test filing:**
1. When the first real tax invoice is filed through Daftra for a company whose identity was written by RentIT, read Daftra's ZATCA result for that invoice.
2. No BR-KSA-63 warning means the district is mapped correctly.
3. A BR-KSA-63 warning means: change the mapping, and ask Daftra which field feeds KSA-4.
