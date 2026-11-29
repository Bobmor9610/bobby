# Isolated release candidate — built locally 2026-11-13

**Status: local candidate for review and an approved Staging rehearsal. Not deployed, not pushed. The Production deploy guard is unchanged.**

- Branch: `release/site-issues-candidate-20261113` (local only), worktree `.worktrees/site-issues-candidate`
- Candidate HEAD: `41a15f7df106bd837df27afdcbc5d695e4c9af63`
- Lockfile SHA-256: root `72b393a5…6f03` (same as main), frontend `94160125…d228` (same as main), edge-api `bae06b63…b172` (the live deploy tree's own lock; main's differs only by `jspdf` for excluded Additional Works). edge-api and frontend dependencies were installed inside the candidate from these locks with `npm ci --offline --ignore-scripts`; root tests reuse main's `node_modules` (identical lock).

## Baseline

`ce3040e` replaces `edge-api/` and `frontend/` from checkpoint `4da882c` with `.superpowers/standing-release-2026-11-07/deploy`. That is the tree the live Production API `a6302045` was uploaded from (recorded in `docs/handoffs/2026-11-12-repository-recovery-and-reconciliation.md`). After the replacement, a recursive compare against the deploy tree showed no differences (node_modules, build output and env files excluded). Relative to the checkpoint, this removes the unreleased Additional Works/accountant integration (32 files deleted, 24 integration edits reverted). `supabase/`, root `scripts/` and `tests/` come from the checkpoint; they are not part of either Worker bundle.

The live frontend `04b07afe` is the deploy-tree bundle plus byte-range edits equivalent to `7a11347` (reason choices), applied as `ee7c3e4`. The candidate frontend is therefore a source rebuild, not the live bytes. Behavior must be compared on Staging (RUNBOOK section 3).

## Commits and provenance

| Candidate | Source | Content | Resolution notes |
|---|---|---|---|
| `ce3040e` | new | Live baseline | — |
| `ee7c3e4` | `7a11347` | Reason choices (live frontend) | clean |
| `99ad94a` | `848a97f` | Deploy guard, DB-target guard | clean; adds runtime `assertSupabaseTargetMatchesMode` (passes for `SUPABASE_API_MODE=production` + Production URL) |
| `e62888f` | `6950309` | Zamil owns dates; technician reschedule refused | `applyTechnicianStatusCommand` (G1–G8 only) **not** imported; the guard at the top of the live general status route applies; G1–G8 command test dropped; API.md sentence about that command removed |
| `61b2cb6` | `1d79243` | Customer-service reschedule panel | clean |
| `1ab2615` | `9c0eff9` | Site issues feature | conflicts with School Operations/Additional Works insertion points; kept live lines plus site-issue lines only (4 routes, 4 handlers, adapter block, service wiring, technician card) |
| `58368dd` | `07c89e3` | Transactional delivery, retry, Arabic labels migration | kept `dispatchAssignmentPushOutbox` wiring without Additional Works |
| `db86eee` | `5e6b51f` | Customer-service order detail and catalogs | clean |
| `8bd4f4c` | `a9c68c4` | Retired-domain defaults | clean |
| `4d2b716` | `14ed8db` | Frontend routes/upload origin | adds live `CANONICAL_ORIGIN` only (the deploy tree already had the trkeebpro.app routes and fallback) |
| `1d7152c` | `077500e` | Approved trkeebpro.app contact defaults | dropped an ARCHITECTURE.md paragraph about the excluded technician workspace views |
| `72a16ec` | new | Live assignment flags `true` in Production config | `fd5725a` deliberately **not** used (it adds the excluded IP limiter) |
| `fd63951` | new | **Defect fix**, see below | — |
| `a435c38` | `fdf0be1` | Test-only Zamil sync-mode alignment | clean |
| `41a15f7` | `a732e00` | Test-only: remove leaking virtual `react-router-dom` mocks | clean; without it one React suite fails to load when run with the others |

## Defect found while building: `service_orders.project_id`

`6950309` added `project_id` to the raw `SELECT` that `PUT /api/operations/orders/:id` uses to read the existing order. That query runs through the SQL-compat binding (`execute_compat`). The recorded Production `service_orders` catalog (85 columns, 2026-11-13) has no `project_id`, and no migration adds it. On Production, every scheduling and field edit through this route would therefore fail, including the new customer-service reschedule. The column was removed; project orders are still classified through `order_source_code`/`source`. A new contract test checks every column of that SELECT against the recorded Production list (it fails on `project_id` before the fix).

The same fix is on the main branch as `d596901`. **The Staging API `dd23f52f` was built from the affected commits.** Unless Staging's `service_orders` has a `project_id` column, order edits there fail too. This is unverified (no Staging access in this session) and should be checked first in the next Staging window.

## Contracts

- API routes: 230 matcher entries = live deploy tree (226) + exactly the four site-issue routes. Every one of the contract's 229 `expected_isolated_candidate_route_ids` is present. The single extra is `notFound`, the fallback the live tree also has. The duplicate IDs `technicianOrders`/`technicianOrderGet` exist in live and in the contract.
- No Additional Works, School Operations/baseline, G1–G8, photo, device-binding, report, system-control or customer-portal date routes. No IP admission limiter.
- Production `[vars]` equal the live version `a6302045` plain-text bindings exactly. Rate-limit namespaces, routes (`api.trkeebpro.app`), cron `*/5 * * * *`, queue, KV and R2 match. `env.staging` is the deploy-tree section (bootstrap `APP_ENABLED=false`, assignment flags false): use explicit overrides for the open Staging, as RUNBOOK says.
- Added runtime SQL/RPC references: only the four site-issue RPCs created by `20261112160000` and `20261113090000`.

## Local verification

| Check | Result |
|---|---|
| Worker `node --test` (serial, candidate lockfile, at `fd63951`) | 1,418/1,418, no skips (fewer than HEAD because excluded features' tests are absent). Later commits are test-only; the one Worker test they touch passes at `41a15f7` |
| Worker lint / `staging:gate` / `staging:dry-run` | pass / pass / pass, upload 3,855 KiB (gzip 772 KiB), no upload performed |
| Root tests | 168/168 |
| Frontend Worker tests, lint, `staging:gate` | 11/11, pass, pass |
| React `test:ci` (`41a15f7`) | 654/654, 129 suites |
| Frontend `staging:build:verify` | pass: 22 files scanned, no Production findings |
| Local SQL checks (rolled back) | pass |

## Still open before any deployment

1. Approved Staging rehearsal of **this** SHA (RUNBOOK section 3). Replacing Staging with this narrower candidate removes G1–G8 APIs that the Android Staging app uses, so it needs an impact plan or a separate Staging Worker.
2. Check `PUT /api/operations/orders/:id` on the current Staging API (the `project_id` defect).
3. Mail provider and mailbox setup with delivery proof (MX/SPF/DMARC absent, Email Routing off).
4. Verified backup and restore evidence with an approved data-handling policy.
5. Explicit owner approval for the exact Production migration and deployment actions, naming this SHA, config and bundle hashes.
