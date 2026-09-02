# System-owner order control center

Status: backend foundation, seven atomic write commands, and the capability-driven React control center are
implemented locally; archive/restore remain gated.

## Authority boundary

`system_owner` remains an additive, database-backed authority on an authenticated `admin` account. React never
decides whether an action is allowed. The Worker derives the available capabilities from the active authority grant,
the server-owned order source, and the current lifecycle state.

The capability registry is:

- `order.edit_core`
- `order.assign`
- `order.change_status`
- `order.cancel`
- `order.restore`
- `order.archive`
- `order.approve_proof`
- `order.override_closure`
- `order.correct_references`

There is no hard-delete capability.

## Workflow separation

- Zamil/provider orders use `closure_policy=provider_otp`. A future owner override must be a dedicated, audited
  exception and must never rewrite an OTP through the generic editor.
- Manual customer-service orders use `closure_policy=internal_direct`. They use the internal completion contract and
  do not accept a provider-OTP override.
- Project schools remain in `project_site_executions`. The general service-order control center returns no project
  capabilities and cannot skip delivery, installation, inspection, or closure stages.

## Command safety contract

Every owner write command requires all of the following:

1. An active `admin` session and an active database `system_owner` grant.
2. A capability derived again in the Worker from the current database row.
3. A reason between 10 and 1,000 characters.
4. An exact typed confirmation of the current order reference.
5. The last observed `control_version`.
6. One atomic database transaction that locks the order, compares the version, mutates the row, and appends the
   before/after control event.

The browser cannot supply audit history. The generic order editor rejects workflow, proof, provider-closure,
reference, source, and audit fields with `ORDER_CONTROL_ROUTE_REQUIRED`. The owner control route never falls back to
those legacy mutations.

## Persistence foundation

`service_orders.control_version` is server-owned and increments on every update, including provider synchronization.
This makes a stale control dialog fail even when the competing write came from another workflow. The append-only
`service_order_control_events` table stores the actor, action, domain, reason, expected/resulting versions, immutable
before/after snapshots, and bounded request metadata. Browser database roles have no access; the backend role has
only `SELECT` and `INSERT`.

The Worker exposes `POST /api/admin/orders/:id/control-actions`; Postgres performs the final authority, lock, version,
source, payload, mutation, and audit checks in `apply_system_owner_order_command`. Seven actions are enabled:
`edit_core`, `assign`, `change_status`, `cancel`, `approve_proof`, `override_closure`, and `correct_references`.
`archive` and `restore` remain rejected and absent from derived capabilities until dependency-safe persistence exists.

## React control center

The order-detail page renders the system-owner control center only when `GET /api/operations/orders/:id` returns at
least one recognized `orderControl.capabilities` entry. React neither synthesizes missing capabilities nor exposes
archive, restore, or hard delete. When `order.assign` is present, the owner control replaces the older generic
assignment panel so there is one mutation path.

Every dialog displays the server-derived `confirmationReference`, requires a ten-character reason and its exact typed
confirmation, and submits the mapped server `controlVersion`. Core-field, assignment, status, and reference commands
send only fields changed in that dialog. A version conflict closes the stale dialog, blocks further actions, and
requires a fresh order read before the control center becomes actionable again. Successful commands also re-read the
order so both its version and capability list reflect the new lifecycle state.
