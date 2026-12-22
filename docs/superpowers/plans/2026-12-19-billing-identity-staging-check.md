# Billing identity: Staging walk-through and trial-account write check

Plan: `docs/superpowers/plans/2026-12-19-billing-identity.md`, Task 9. Production is out of scope.
The owner approved this whole section on Staging on 2026-12-22. That covered the merges, the gate runs, the Staging secret changes and the trial-account writes.
Sections 2 to 4 run automatically in every Staging Release Gate: `tests/staging-billing-identity.spec.js` (#192). Section 5 runs only when the GitHub `staging` variable `STAGING_DAFTRA_WRITE_CHECK` is `true`: `tests/staging-billing-identity-daftra-write.spec.js` (#194).

## 1. Gate

| Check | Result |
|---|---|
| PR A (#190) merged to `main` | Done: `7bd0a2ad`, 2026-12-19 |
| Gate from `main` after PR A | Done: run 50413889549 succeeded. It applied the migration, deployed, ran E2E and relocked Staging. |
| Staging migration history includes `20261219100000` | Indirect only. The gate step "Preview and apply Staging migrations" succeeded, and the identity routes answer on Staging (sections 2 and 5). A direct history read is still pending: the Supabase connector is refused access to the Staging ref. |
| Supabase security and performance advisors on the Staging ref | Pending, for the same reason. |
| `customer_identity_versions` and `daftra_outbox`: RLS on, no browser grants | Pending, for the same reason. The migration enables RLS and grants nothing to `anon` or `authenticated`. |
| PR B (#191) merged, then the gate run from `main` | Done: #191 merged `c5d3a07e`, plus #192 to #194. |
| Gate runs on 2026-12-22 | Run 51062147120 failed before anything was deployed: GitHub's `CLOUDFLARE_API_TOKEN` was invalid, and the owner rotated it. Run 51064598077 failed on an unrelated admin sign-in (see the note below), and run 51069916583 on two auth tests that hit the old, locked version right after the window opened, a rollout delay. Staging was rolled back after each failure. Runs **51073964195** and **51079586175** succeeded: 72 passed, 3 skipped. |

Note: in run 51064598077 the failed sign-in uploaded Playwright's `error-context.md`, which held the E2E admin password typed into the form. The artifact was deleted. The other 36 gate artifacts were scanned and none held a password. #193 now removes these page snapshots before every upload. The owner should rotate `E2E_ADMIN_PASSWORD`.

## 2. Writes off (Staging)

The test approves the synthetic company `[CHECK] شركة تجريبية` in the browser as the E2E accountant: it previews, uploads a synthetic PDF, gives a reason, chooses «RentIT فقط» and approves.

Result, in gate runs 51064598077, 51069916583, 51073964195 and 51079586175: **passed**.
- The card shows «معتمدة».
- A history row shows the file name.
- The version number rose.
- No outbox row was queued.
- Earlier versions are unchanged.

## 3. Refusals in the browser

| Case | Expected | Result |
|---|---|---|
| Invalid VAT | The row is marked invalid; Preview is disabled | Passed |
| Reason of 2 characters | Approve is disabled | Passed |
| Approve with an old version (API, and a second session in the UI) | 409 `AW_VERSION_CONFLICT`; the card shows «تغيّر الطلب. أُعيد تحميله؛ راجع ثم أعد المحاولة.» | Passed |

## 4. Claim statement

Skipped, with a recorded reason. A claim statement needs a completed installation order, a claim and an entity source for this account, and the Staging seed has none. The snapshot buyer is covered by the SQL and component tests (`ClaimStatement.test.jsx`). Verifying it on Staging is still open.

## 5. Trial-account write check

Staging already pointed at the Daftra trial account: `DAFTRA_SUBDOMAIN`, `DAFTRA_API_KEY` and `DAFTRA_SYNC_ENABLED` were set. They were not changed.

Before the check, trial client 7 «[CHECK] شركة اختبار الهوية» had modified time `2026-12-19 01:09:52`. Clients 2 to 6 were last modified on 2026-12-17.

### First write

1. Gate run 51073964195, with `STAGING_DAFTRA_WRITE_CHECK=true`:
   - Account 6 was linked to trial client 7.
   - Version 5 was approved.
   - Outbox #1 was `queued`, covering `business_name`, `address1` and `address2`.
2. `DAFTRA_WRITES_ENABLED=true` was set at 14:10Z. The cron at 14:12Z logged `Daftra client update {outboxId: 1, daftraClientId: 7, attempt: 1, outcome: "done"}`.
3. The trial client then showed:
   - `business_name` = «[CHECK] شركة اختبار الهوية المعتمدة»
   - `address1` = «1234 شارع الاعتماد»
   - `address2` = «حي الاختبار - 5678»
   - unchanged: `bn1`, `bn2`, `city`, `state`, `postal_code`, `notes` and `type`
   - modified time `2026-12-22 17:12:23`
4. Clients 2 to 6 kept their modified times.
5. The secret was deleted at 14:15Z. The next gate run read outbox #1 as `done`.

**Passed.**

### Hand edit in Daftra

1. Gate run 51079586175 approved version 8 (legal name «… المعتمدة 2»), and outbox #2 was `queued`.
2. Then, by hand in the trial account, `address1` was set to «1234 شارع تعديل يدوي», plus a synthetic email, which this route requires. Modified time: `2026-12-22 17:35:58`.
3. `DAFTRA_WRITES_ENABLED=true` was set from 14:36Z to 14:43Z. The cron logged `Daftra client update not done {outboxId: 2, outcome: "needs_attention", code: "DAFTRA_CHANGED_IN_DAFTRA"}`.
4. The trial client was unchanged after that: the hand edit stayed, and the modified time is still `17:35:58`.

**Passed.** Outbox #2 stays `needs_attention` for the accountant to decide.

### Not run

- **Rejected data:** sending a VAT number the trial account refuses was not attempted.
- **Duplicates:** no duplicate role was used in these runs. The other trial clients were never modified.

## 6. Restore

- `DAFTRA_WRITES_ENABLED`: absent on Staging. The last delete was at 14:43Z, confirmed by `wrangler secret list`.
- `DAFTRA_SUBDOMAIN`, `DAFTRA_API_KEY`, `DAFTRA_SYNC_ENABLED`: unchanged throughout; they still point at the trial account.
- The GitHub `staging` variable `STAGING_DAFTRA_WRITE_CHECK` was deleted, so the write check is off again.
- Trial client 7 keeps the synthetic test values, and outbox #2 stays `needs_attention`.

## Finding: Daftra has dedicated Saudi address fields (must fix before writes on Production)

`daftra_get_client` returns `building_no`, `short_address`, `secondary_building_no` and `secondary_short_address`. Task 1 recorded "no dedicated fields" because it read the list and search shape, which omits them.

Daftra's update tool documents the Saudi meaning of these fields:
- `address1` is the street, saved as a pair with `building_no`.
- `address2` is the secondary (additional) number, saved as a pair with `short_address`.
- In each pair, the field left out of a write is saved empty.

What this means for us:
1. **Data loss.** `toDaftraIdentity` writes `address1` and `address2` without `building_no` and `short_address`. If an accountant filled those in Daftra, our PUT would blank them. They were empty on the trial client, so the check could not show it.
2. **Wrong mapping for tax invoices.** We send `address1 = "<building> <street>"` and `address2 = "<district> - <additional>"`. The Saudi layout expects `building_no = building`, `address1 = street`, `address2 = additional number` and `short_address = short address`. The district probably belongs in `state`.

**Status, 2026-12-22: fixed in #196.**

- The district goes in `state`. The trial account saved and read back this layout exactly: `building_no` 1234, `address1` = street, `address2` 5678, `short_address` ABCD1234, `state` = district.
- The mapping now uses these fields. The full PUT sends all of them, together with every other field read from the GET.
- Point 1 above (data loss) does not happen with the current code: the PUT has always echoed `building_no` and `short_address` from the GET. The real defect was point 2, the mapping.
- An outbox row queued before #196 has the old payload. The runner marks it `needs_attention` (`DAFTRA_PAYLOAD_STALE`) and writes nothing.
- Before writes on Production, section 5 must be re-run after #196.

Original plan before writes on Production:
1. Confirm with the trial account where the district goes, and how a draft tax invoice's buyer block shows `building_no` and `short_address`.
2. Change `DAFTRA_ADDRESS_MAPPING`, `DAFTRA_IDENTITY_KEYS` and the frontend labels, and make sure the full PUT carries `building_no` and `short_address`.
3. Re-run section 5.

## Known follow-ups (not blockers)

- A retry after a lost response uploads the evidence file again. Bank and Settlement use the same pattern.
- The invoice branch is not chosen yet.
- There is no link to open the evidence file or the Daftra record.
- The list badge has no border.
- Production step 3, the first Zamil approval, is an owner decision: approve for RentIT only, or select Daftra record 5. The card offers both, and by default it preselects the linked record.

## Section 5 re-run after #196 (2026-12-22)

- **Starting state:** trial client 7 was set back to the old address format, with everything in `address1`/`address2` and empty `building_no`, `short_address` and `state`.
- **Gate 51090706686 (main `97801393`):**
  - Playwright: 72 passed, 3 skipped. The write check approved version 11 and queued outbox #3.
  - The preview showed exactly these fields to change: `building_no`, `address1`, `address2`, `short_address`, `state`.
  - The gate's final "five locked 503" step failed for timing reasons. The relock version `fbdae1a9` was at 100% with `APP_ENABLED=false`, but the edge still answered a mix of 200 and 503 for all 20 attempts (about 40 s).
  - A manual check right after showed the API 503, the proxied API 503 and the frontend 200 on the gate's own paths, so Staging was locked.
  - Follow-up: give `staging:wait:locked` a longer window.
- **Write:**
  - `DAFTRA_WRITES_ENABLED` was set at 15:25Z.
  - The cron at 15:32Z updated client 7 (Daftra modified 18:32:24 Riyadh): `building_no` 1234, `address1` «شارع الاعتماد», `address2` 5678, `short_address` ABCD1234, `state` «حي الاختبار».
  - The name, email, VAT/CR, city, postal code and notes were unchanged. Clients 1–6 were untouched.
  - Daftra's own list shows the address composed from the dedicated fields.
- **Restore:** `DAFTRA_WRITES_ENABLED` was deleted (absent from the secret list), and the `STAGING_DAFTRA_WRITE_CHECK` variable was deleted.
- **Still open before Production writes:** confirm that putting the district in `state` is right for the ZATCA XML (Daftra issues the XML).
