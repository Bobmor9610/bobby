# Return State Machine Design

Status: **Approved — phase 1 (Migration + API) implemented**  
Date: 2026-07-02

## Scope

This document defines the order and return state machines, transition ownership, and the intended migration/API/UI contract. It does not authorize or include a schema, API, or UI change.

The central rule is that `status` describes the order lifecycle, while `return_phase` describes the return workflow. Resolving a return must not change the order to `completed`.

Target resolved state:

```text
status = return_request
return_phase = resolved
```

## Current Repository Facts

- D1 already has `return_phase`, `return_started_at`, `return_deadline`, and `return_source` through `edge-api/migrations/0046_service_order_return_sla.sql` and the consolidated D1 schema.
- The current D1 values are `''`, `open`, `closed`, and `overdue`; current synchronization code generally writes `open` or `closed`.
- `overdue` is currently declared as a return status, but runtime overdue checks are already derived from an open return and `return_deadline`.
- The base Supabase migration does not define the return fields, although the Supabase adapter selects them. This is schema drift that the implementation migration must reconcile.
- The existing status endpoint is `PUT /api/operations/orders/:id/status`.
- The phase-two UI currently closes a return by sending `status = completed`. This is temporary behavior and must be replaced atomically when this design is implemented.

## Allowed `status` Values

| Value | Meaning | Terminal |
| --- | --- | --- |
| `pending` | Order is accepted but not scheduled | No |
| `scheduled` | Order has an agreed execution date/time | No |
| `in_transit` | Assigned technician is travelling or execution has started | No |
| `suspended` | Execution is paused and requires operational action | No |
| `completed` | The original service order was completed | Yes, except opening a later return |
| `canceled` | The original service order was canceled | Yes |
| `return_request` | The order is in the return domain; `return_phase` carries its workflow state | No |

`rescheduled` is an API command used by a technician, not a persisted `status`. It is normalized to `suspended` until an operations manager schedules the order again.

No endpoint may persist an arbitrary status outside this list.

## Allowed `return_phase` Values

| Value | Meaning |
| --- | --- |
| `none` | No return workflow exists for the order |
| `open` | A return is awaiting processing |
| `resolved` | The return was processed successfully |
| `canceled` | The return request itself was withdrawn or rejected without canceling the original order record |

Rules:

- `overdue` is not persisted. It is derived when `return_phase = open` and `return_deadline` is earlier than the current operational date/time.
- Legacy empty values map to `none`.
- Legacy `closed` values map to `resolved` during migration.
- `return_phase` values other than `none` require `status = return_request`.
- `status = return_request` requires `return_phase` to be `open`, `resolved`, or `canceled` after migration.
- `return_started_at` is set when entering `open` for the first time and is retained for audit/history.
- `return_deadline` is meaningful only for `open`; resolving or canceling a return does not need to erase it.

## Order Status Transitions

Roles used below:

- **Admin**: unrestricted operational correction, with mandatory audit entry.
- **Customer service**: customer-originated requests and cancellation.
- **Operations manager**: scheduling, dispatch, and operational control.
- **Assigned technician**: execution updates only for an order assigned to that technician.
- **Provider sync**: trusted synchronization, not an interactive user.

| From | To | Allowed actors | Conditions |
| --- | --- | --- | --- |
| `pending` | `scheduled` | Operations manager, Admin | Valid schedule is present |
| `pending` | `canceled` | Customer service, Operations manager, Admin | Cancellation reason required |
| `pending` | `return_request` | Customer service, Operations manager, Admin, Provider sync | Opens `return_phase = open` atomically |
| `scheduled` | `in_transit` | Assigned technician, Operations manager, Admin | Technician must own the order when actor is technician |
| `scheduled` | `suspended` | Assigned technician, Operations manager, Admin | Suspension/reschedule reason required |
| `scheduled` | `canceled` | Customer service, Operations manager, Admin | Cancellation reason required |
| `scheduled` | `return_request` | Customer service, Operations manager, Admin, Provider sync | Opens `return_phase = open` atomically |
| `in_transit` | `completed` | Assigned technician, Operations manager, Admin | Existing completion requirements remain enforced |
| `in_transit` | `suspended` | Assigned technician, Operations manager, Admin | Suspension reason required |
| `in_transit` | `canceled` | Customer service, Operations manager, Admin | Cancellation reason required |
| `in_transit` | `return_request` | Customer service, Operations manager, Admin, Provider sync | Opens `return_phase = open` atomically |
| `suspended` | `scheduled` | Operations manager, Admin | New schedule required |
| `suspended` | `canceled` | Customer service, Operations manager, Admin | Cancellation reason required |
| `suspended` | `return_request` | Customer service, Operations manager, Admin, Provider sync | Opens `return_phase = open` atomically |
| `completed` | `return_request` | Customer service, Operations manager, Admin, Provider sync | A post-completion return is valid; opens the return atomically |
| `return_request` | `return_request` | See return-phase transitions | Order status stays unchanged while return phase changes |

All other transitions are rejected by default. In particular:

- `return_request -> completed` is not a valid way to resolve a return.
- `canceled` has no normal outgoing transition.
- Admin correction of an erroneous terminal state requires an explicit correction reason and a before/after audit record; it is not part of normal UI actions.

## Return Phase Transitions

| From | To | Allowed actors | Conditions |
| --- | --- | --- | --- |
| `none` | `open` | Customer service, Operations manager, Admin, Provider sync | Set `status = return_request`; set start/deadline/source atomically |
| `open` | `resolved` | Operations manager, Admin | Resolution reason/note required; `status` remains `return_request` |
| `open` | `canceled` | Customer service, Operations manager, Admin | Withdrawal/rejection reason required; `status` remains `return_request` |
| `resolved` | `open` | Operations manager, Admin | Reopen reason required; keep original start timestamp and create audit entry |
| `canceled` | `open` | Customer service, Operations manager, Admin | Reopen reason required and deadline recalculated explicitly |

All other return-phase transitions are rejected. A provider sync may open or confirm an already open return, but it may not resolve or cancel an internally managed return unless a separately approved provider-authority rule is added later.

## API Contract for the Implementation Phase

Reuse the existing endpoint; do not add a route:

```http
PUT /api/operations/orders/:id/status
Content-Type: application/json
```

Proposed request shapes:

```json
{ "status": "scheduled" }
```

```json
{
  "status": "return_request",
  "returnPhase": "open",
  "reason": "Customer requested return"
}
```

```json
{
  "returnPhase": "resolved",
  "reason": "Returned equipment received"
}
```

The API must:

1. Read the current `status` and `return_phase`.
2. Authorize the actor for the exact transition, including assigned-technician ownership.
3. Validate the transition against the tables above.
4. Update status/phase/timestamps and append the audit record atomically.
5. Return the updated order.
6. Reject invalid transitions with `409`; reject invalid values with `400`; reject unauthorized actors with `403`.

The frontend must not infer authorization as a security control. It may hide unavailable actions, but the API remains authoritative.

## Migration Plan — One Migration After Approval

The migration must be created only after this document is approved. It must be idempotent across the repository's current schema drift and must not recreate or drop `service_orders`.

Planned data normalization:

```text
'' / NULL  -> none
open       -> open
closed     -> resolved
overdue    -> open    (overdue remains derived from deadline)
```

The single migration should:

1. Add missing return columns to the target Postgres/Supabase schema without changing existing D1 columns.
2. Normalize legacy values as above.
3. Backfill `return_phase = open` where `status = return_request` and the phase is empty/none.
4. Preserve `return_started_at`, `return_deadline`, and `return_source`.
5. Add a database constraint for the allowed `return_phase` values only after backfill succeeds.
6. Add or retain an index supporting open/overdue return queries.
7. Avoid a database constraint coupling `status` and `return_phase` until all import/sync paths have been updated and verified in the same release; API validation is the first enforcement layer.

Because D1 already has the columns while Supabase does not, implementation must explicitly identify the deployment target before generating the migration. No migration should be applied to production until schema inventory and backup checks pass.

## API and UI Cutover

The migration, API validation, and frontend action must ship as one coordinated release:

1. Apply the migration and verify backfill counts.
2. Deploy API support for `returnPhase` transitions.
3. Change the Returns UI action from `status = completed` to `returnPhase = resolved`.
4. Keep optimistic removal, but rollback on API failure and use the returned order/refetch as the source of truth.
5. Update open/overdue selectors to require `return_phase = open`; overdue remains derived.
6. Add transition, authorization, backfill, API, and UI tests before production rollout.

## Required Tests

- Every allowed and rejected order-status transition.
- Every allowed and rejected return-phase transition.
- Role matrix, including technician assignment ownership.
- Atomic `none -> open` and `open -> resolved` updates.
- Reopening requires a reason.
- Legacy `closed` and `overdue` normalization.
- Existing open returns remain visible after migration.
- Resolved returns disappear from the open/overdue views without becoming completed orders.
- Completed-order KPIs do not increase when a return is resolved.
- Provider sync cannot overwrite `resolved` or `canceled` with `open` without an explicit conflict rule.

## Approval Decisions

The following decisions were approved on 2026-07-02:

1. Use exactly `none`, `open`, `resolved`, and `canceled` for `return_phase`.
2. Treat `overdue` as derived, never persisted.
3. Keep `status = return_request` after a return is resolved or canceled.
4. Allow customer service to open/cancel/reopen a return, but allow only operations manager/admin to resolve it.
5. Reuse `PUT /api/operations/orders/:id/status` with `returnPhase`; do not add a route.
6. Treat the next migration as Supabase schema reconciliation because D1 already contains the return columns.
