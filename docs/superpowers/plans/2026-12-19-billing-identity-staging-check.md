# Billing identity: Staging walk-through and trial-account write check

Plan: `docs/superpowers/plans/2026-12-19-billing-identity.md`, Task 9. Production is out of scope.
Every step that deploys, writes to the Staging database, changes a Staging secret or writes to the Daftra trial account needs the owner's approval for that action first.
Results are filled in as each step runs. "Pending" means not run yet.

## 1. Gate

| Check | Result |
|---|---|
| PR A (#190) merged to `main` | Done: `7bd0a2ad`, 2026-12-19 |
| `npm run ops:staging-gate:remote` from `main` | Done: run 50413889549 succeeded at `7bd0a2ad` (applied the migration, deployed, ran E2E, relocked Staging) |
| Staging migration history includes `20261219100000` | Partial: the gate step "Preview and apply Staging migrations" succeeded; a direct history read is pending (the Supabase connector was refused access to the Staging ref on 2026-12-22) |
| Supabase security and performance advisors on the Staging ref: nothing new above INFO | Pending: read-only check |
| `customer_identity_versions` and `daftra_outbox`: RLS on, no browser grants (`pg_class.relrowsecurity`, `has_table_privilege('anon', …)`) | Pending: read-only check |
| PR B (screens) merged, then the gate run from `main` | Pending: owner approval |

## 2. Writes off (Staging)

`DAFTRA_WRITES_ENABLED` absent. Signed in as the Staging accountant E2E account on `staging.trkeebpro.app`:

1. Create the synthetic company `[CHECK] شركة تجريبية`.
2. Upload a synthetic PDF as evidence.
3. Fill in the identity, preview it, and approve it.

Expected:
- The card shows «معتمدة».
- A history row shows the file name.
- An outbox row is `queued`, but only when a Daftra link exists.
- `wrangler tail` shows no `Daftra client update`.

Result: Pending.

## 3. Refusals in the browser

| Case | Expected | Result |
|---|---|---|
| Invalid VAT | Red row; Preview disabled | Pending |
| Reason of 2 characters | Approve disabled | Pending |
| A second tab approves with the old version | «تعارض في النسخة» | Pending |

## 4. Claim statement

1. Issue a synthetic statement after an approval. Its heading shows the approved name.
2. Approve a version 2 afterwards. The statement already issued does not change.

Result: Pending.

## 5. Trial-account write check (separate owner approval)

1. Set the Staging secrets `DAFTRA_SUBDOMAIN` and `DAFTRA_API_KEY` to the trial account. The owner saves the key in a mode-600 file, we run `wrangler secret put … < file`, then delete the file.
2. Run a pull, link the Task 1 test client (trial client 7), and approve an identity.
3. Set `DAFTRA_WRITES_ENABLED=true` on Staging only.

Expected within one alert-cron firing:
- The outbox row is `done`.
- The trial client shows the new values.
- Its other fields are unchanged.

Then:
- Approve a version 2. Then, after the approval and before the cron sends the row, edit the client by hand in the trial account. Expected: `needs_attention` with `DAFTRA_CHANGED_IN_DAFTRA`, and both versions shown field by field.
  - A hand edit made before Preview is simply included in the diff.
  - A hand edit made between Preview and Approve gets `DAFTRA_CHANGED_SINCE_PREVIEW` (409), and the accountant previews again.
- Rejected data: try a VAT number the trial account refuses. If it refuses none, record that.
- The duplicate test client was never modified: its `modified` time is unchanged.

Result: Pending.

## 6. Restore

1. Remove `DAFTRA_WRITES_ENABLED` from Staging.
2. Restore the Staging Daftra secrets to their previous state. Record which secrets were restored, never their values.

Result: Pending.

## Known follow-ups (from task reviews, not blockers)

- In the identity card, a Primary button is shown for a linked duplicate source, and the server rejects it.
- The preview and outbox panels show raw field keys and error codes.
- The Daftra source label is Arabic only, field errors lack `aria-describedby`, and mixed RTL strings have no `dir="auto"`.
- The card's refresh swallows read errors.
- The list badge has no border and no gap from the account name.
- Missing tests: the admin read-only path in CustomerAccounts, and the address patterns in the card.
