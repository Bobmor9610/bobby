# Daftra billing identity: runbook

For the owner and whoever operates RentIT. This runbook covers how approved company identities reach Daftra, what the accountant sees, and what to do when something stops. The design is in `docs/superpowers/specs/2026-12-19-billing-identity-design.md`, and the guardrails are in `docs/superpowers/plans/2026-12-23-daftra-operations-guardrails.md`.

## How it works

1. The accountant approves a company's identity in RentIT, on the account's identity card. If the account is linked to a Daftra client, the approval queues one update in `daftra_outbox`.
2. Every 10 minutes the Worker sends at most 5 queued updates, one at a time, but only when all of these hold:
   - `DAFTRA_WRITES_ENABLED` is exactly `"true"`;
   - `DAFTRA_WRITE_ACCOUNT_IDS` names the account, or is `*`;
   - Daftra sync is on and configured.
3. For each update it:
   - reads the client from Daftra;
   - stops if the client was changed by hand since the approval;
   - writes the whole record;
   - reads the client back to verify.
4. Every day at 04:02 Riyadh time, the Worker reads each client written this way and compares it with what was written. A difference is a drift.

Nothing here creates Daftra clients or invoices, and nothing files with ZATCA.

## Switches (Worker secrets, never in `wrangler.toml`)

| Secret | Values | Effect |
| --- | --- | --- |
| `DAFTRA_WRITES_ENABLED` | `"true"` or absent | Anything other than `"true"` means no writes. |
| `DAFTRA_WRITE_ACCOUNT_IDS` | `*` or comma-separated customer account ids, e.g. `12,40` | The accounts that may be written. If it is absent, empty or malformed, no account is written. |
| `DAFTRA_SYNC_ENABLED` and the Daftra key | existing D1 switches | Needed for every Daftra read, including the daily check. |

Set a secret through stdin, never as a command argument:

```bash
printf '12' | npx wrangler secret put DAFTRA_WRITE_ACCOUNT_IDS --env <env> --config wrangler.toml
printf 'true' | npx wrangler secret put DAFTRA_WRITES_ENABLED --env <env> --config wrangler.toml
```

On Production, every change to these secrets needs the owner's approval for that exact change.

## Switching writes on, step by step

1. Pick one account whose identity is approved and linked to its Daftra client.
2. Set `DAFTRA_WRITE_ACCOUNT_IDS` to that account's id, then set `DAFTRA_WRITES_ENABLED`.
3. After the next firing (minute 2, 12, 22 and so on), open the client in Daftra. Check the name, the VAT and CR numbers, and the address fields: building number, street, additional number, short address, district, city and postal code.
4. Widen the list a few accounts at a time. Use `*` only once several accounts have been checked by eye.

## Stopping

```bash
echo y | npx wrangler secret delete DAFTRA_WRITES_ENABLED --env <env> --config wrangler.toml
```

After this, no new write starts. An update already in progress finishes its verification. A row left in `sending` for 15 minutes goes back to `retry` and is read again before any write. Queued updates wait; nothing is lost.

To undo a single write, each outbox row keeps `before`, the Daftra record as read at approval. Restore those fields by hand in Daftra, then approve the identity again if the approved one was wrong.

## What the accountant sees

Statuses on the identity card: queued, sending, done, «إعادة محاولة مجدولة» (retry), «يحتاج متابعة» (needs attention), «استُبدل» (superseded by a newer approval).

Accountant alerts, in-app and push, one per episode:

- «تحديث بيانات عميل في دفترة يحتاج مراجعة»: an update stopped and needs a decision.
- «بيانات عميل في دفترة تختلف عن الهوية المعتمدة»: the daily check found that the Daftra client no longer holds what was written.

## Error codes and what to do

| Code | Meaning | Action |
| --- | --- | --- |
| `DAFTRA_CHANGED_IN_DAFTRA` | The client was edited by hand in Daftra after the approval. Nothing was written. | Compare «في دفترة الآن» with «سيُكتب» on the card. If the manual edit is right, update the identity and approve again. If the approved identity is right, press «استبدال التعديل اليدوي في دفترة بالهوية المعتمدة». |
| `DAFTRA_VERIFY_MISMATCH` | The write was sent, but the read-back differs. | Open the client in Daftra. Check whether a Daftra rule changed a value (for example a required field). Fix it, then press «إعادة المحاولة». The job is never resent automatically. |
| `DAFTRA_PAYLOAD_STALE` | The update was approved before the Saudi address mapping (#196) and was never sent. | Approve the identity again. |
| `DAFTRA_CLIENT_SUSPENDED` | The client is suspended in Daftra. | Reactivate it in Daftra if that is right, then «إعادة المحاولة». |
| `DAFTRA_LINK_NOT_PRIMARY` | The link changed after the approval. | Review the link in the Daftra screen, then approve the identity again. |
| `DAFTRA_TIMEOUT`, `DAFTRA_NETWORK`, `DAFTRA_RESPONSE_INVALID`, `DAFTRA_HTTP_429`, `DAFTRA_HTTP_5xx` | Temporary. | Nothing: it retries after 5 min, 15 min, 1 h, 6 h and 6 h, and after six attempts it becomes «يحتاج متابعة». |
| `DAFTRA_CLIENT_GONE` | The client was deleted in Daftra. | Re-link the account to the right client in the Daftra screen, then approve the identity again. |
| Other `DAFTRA_HTTP_4xx` | Daftra refused the request (for example a key without permission). | Check the Daftra API key and its permissions. Then press «إعادة المحاولة». |
| `DAFTRA_SENDING_STALE` | A run stopped mid-way. | Nothing: it returns to retry, and Daftra is read again first. |

### Drift found by the daily check

1. Open the account's identity card and the client in Daftra.
2. If the change in Daftra is correct (a new address, for example), update the identity in RentIT with evidence and approve it. That writes it back consistently.
3. If the change is wrong, approve the same identity again. The new job's baseline is the current Daftra record, so it writes the approved values.
4. The next daily check that finds a match closes the drift. No further alert is sent while the same drift continues.

## Checks

- Worker logs, `wrangler tail` (ids, counts and codes only):
  - `Daftra client update` / `Daftra client update not done`: one line per job.
  - `Daftra identity check`: the daily counts (`targets`, `match`, `drift`, `newDrift`, `cleared`, `stale`, `unreadable`).
  - `Daftra identity drift`: account id, client id and the changed Daftra keys.
- Database (read-only):
  - `select status, last_error, count(*) from daftra_outbox group by 1, 2;`
  - `select result, count(*) from daftra_identity_checks group by 1;`
