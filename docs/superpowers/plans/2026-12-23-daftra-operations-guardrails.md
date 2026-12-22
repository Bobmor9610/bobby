# Daftra operations guardrails (2026-12-23)

Owner decision, 2026-12-22: start the recommended level for completing the billing identity work. This covers the write allowlist, alerts for stuck updates, the daily drift check and the runbook. Staging only. Each Production step needs its own approval.

## What was built

| Item | Where | Behaviour |
| --- | --- | --- |
| Write allowlist | `daftraOutboxRunner.js`, `daftra_outbox_claim_accounts` | The runner sends updates only for the customer accounts named in the Worker secret `DAFTRA_WRITE_ACCOUNT_IDS` (`*` means all). If the secret is absent, empty or malformed, nothing is written. The old zero-argument claim is dropped, so a Worker that predates this change gets an error from the claim and writes nothing. |
| Stuck-update alert | `fin_claim_accountant_alerts`, kind `daftra_update_needs_attention` | Each time a job enters `needs_attention`, the active accountants get one in-app notification titled «تحديث بيانات عميل في دفترة يحتاج مراجعة», with the company name. |
| Daily identity check | `daftraIdentityCheck.js`, `daftra_identity_checks`, `daftra_identity_check_targets`, `daftra_identity_check_record` | Runs once a day in the 04:02 Riyadh firing. For up to 20 accounts whose current identity was written through the outbox, it sends a `GET` for the client and compares it with what was written. A difference opens a drift episode, logged as an `identity_drift` event, and a later match closes it. It never writes to Daftra. |
| Drift alert | kind `daftra_identity_drift` | Each drift episode sends one notification titled «بيانات عميل في دفترة تختلف عن الهوية المعتمدة». |
| Runbook | `docs/DAFTRA_BILLING_IDENTITY_RUNBOOK.md` | Covers the statuses, the alerts, what to do for each error code, and how to switch writes on, widen them and stop them. |

## Design notes

- **Why the allowlist is in SQL:** the runner cannot skip a job without claiming it, and a claim changes the row (status, attempts, version). So the filter has to sit where the job is chosen. The sweeps that park rows still cover every account, because they never write.
- **Why it fails closed:** `DAFTRA_WRITES_ENABLED="true"` alone no longer writes anything. Switching writes on means naming the accounts.
- **Why the check reads each client:** the D1 mirror (`daftra_clients`) does not keep `building_no` or `short_address`, and Daftra's client list composes the address differently from a single read. So the check reads each client with the same `GET` the runner uses. It compares the cleaned values with `mismatchedKeys` (`customerIdentity.js`), which the runner's verification now uses too, so both agree on what counts as a difference.
- **What gets compared:** what was written (the payload of the `done` job), not what the identity would map to today. A change to the mapping therefore never shows up as drift.
- **Episodes:** a drift that continues on the same version keeps its episode, so it alerts once. Approving a new identity removes the account from the targets until its job is `done`.
- **Load:** 20 reads a day at most, one at a time. An account that cannot be read is not recorded and is due again the next day.
- **Switches:** the check needs only `DAFTRA_SYNC_ENABLED` and the key, the same reads as the D1 pull. The alerts need the accounting switches, as before.

## Verification

- SQL (local stack, rolled back):
  - `supabase/tests/daftra_operations_guardrails.sql` covers the allowlist, alert episodes, targets, drift episodes, refusals and stale targets. A negative control was run: a wrong expectation makes the test fail.
  - `customer_identity.sql`, `aw_finance_alerts.sql` and `daftra_client_sync.sql` still pass.
- Worker:
  - `daftraOutboxRunner.test.js` covers the allowlist parsing and the claim argument.
  - `daftraIdentityCheck.test.js` covers the window, match, drift, unreadable and stale targets, the switches, and logs that carry no names, numbers or addresses.
  - The adapter contract test now reads the `20261223` migration.
- Staging, after merge:
  - Apply the migration on Staging and run the gate.
  - Re-run the trial write check with `DAFTRA_WRITE_ACCOUNT_IDS` set to the trial account only.
  - Then trigger the identity check by hand: change one field of trial client 7 in Daftra and confirm the drift row and the alert on the next 04:02 firing.

## Production order (each step needs the owner's approval for that exact action)

1. Database: `20261219100000_customer_billing_identity.sql`, then `20261223100000_daftra_operations_guardrails.sql`, after the nightly backup.
2. Worker code from `main`. `DAFTRA_WRITES_ENABLED` stays absent.
3. Approve company identities inside RentIT, without writing to Daftra.
4. ZATCA district: the owner decided on 2026-12-22 that this is not a blocker. BR-KSA-63 is a warning, and today's clients have no district at all (see `docs/superpowers/specs/2026-12-19-daftra-field-mapping.md`). Confirm it on the first real invoice filed for a company written by RentIT: Daftra's ZATCA result must show no BR-KSA-63 warning.
5. Set `DAFTRA_WRITE_ACCOUNT_IDS` to one account and `DAFTRA_WRITES_ENABLED="true"`. Check that client in Daftra after the next cron, then widen the list.

## Still open

- ZATCA district: no longer a blocker (owner decision 2026-12-22). It is still to be confirmed on the first real filed invoice.
- Staging database read-only checks: the Supabase connector refuses the Staging project.
- Claim statement (section 4 of the Staging check): needs a synthetic claim in the E2E seed.

## Staging results (2026-12-22)

- **Gate 51102121914 (main `549d2c71`): success.**
  - Migration `20261223100000` applied, and the advisors passed (`--fail-on error`).
  - Playwright: 72 passed, 3 skipped.
  - The final lock check reached 5 locked answers on attempt 11, inside the new window from #198.
  - The write check approved version 14 (a name change only), queuing outbox #4.
- **Allowlist, negative case:**
  - With `DAFTRA_WRITES_ENABLED="true"` and `DAFTRA_WRITE_ACCOUNT_IDS=999999`, the 16:22Z cron ran with no update line.
  - Trial client 7 was unchanged (Daftra modified time still 18:32:24 Riyadh).
- **Allowlist, positive case:**
  - With `DAFTRA_WRITE_ACCOUNT_IDS=6`, the 16:32Z cron logged `Daftra client update {outboxId: 4, outcome: "done"}`.
  - Client 7 got the new name (modified 19:32:24 Riyadh), and the Saudi address fields were unchanged.
- **Restore:** both secrets deleted (confirmed absent from the secret list), and `STAGING_DAFTRA_WRITE_CHECK` deleted.
- **Drift check, pending:**
  - A hand edit was made on trial client 7 (`address1` set to «شارع تعديل للفحص اليومي», at 19:34:28 Riyadh).
  - The 04:02 Riyadh firing on 2026-12-23 should record a drift for account 6 with `fields = {address1}` and notify the Staging accountant once.
  - Afterwards, restore `address1` to «شارع الاعتماد» (by hand or by approving the identity again). The following daily check should then close the episode.
