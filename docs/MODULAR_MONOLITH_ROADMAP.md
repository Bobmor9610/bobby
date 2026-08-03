# Modular Monolith Roadmap

## Decision

The project should move as a modular monolith now, with service extraction later only after module contracts are stable.

Do not start with microservices. The current priority is one deployable backend with strict internal module boundaries, one frontend/PWA, and one Supabase PostgreSQL data model that supports operations reliably.

## Current Baseline

- Frontend: React PWA.
- Backend: Cloudflare Worker style API with service modules under `edge-api/src/services`.
- Database: Supabase PostgreSQL, currently using the Opsio-style core tables (`orders`, `order_status`, `users`, `roles`, `technicians`).
- Import flow: already moving toward import jobs/chunks instead of one long request.

The safest path is to formalize these boundaries before any backend rewrite.

## Target Shape

```text
Frontend Web / PWA
        |
API Gateway / Backend
        |
Supabase PostgreSQL
        |
Internal Modules
```

## Backend Modules

### 1. Orders

Responsibilities:
- Import Excel.
- Create and update orders.
- Normalize external statuses.
- Detect duplicates.
- Maintain order status history.
- Expose stable order contracts to the frontend.

Initial work:
- Make `orders` the canonical table for the active Supabase schema.
- Keep compatibility mapping from legacy `service_orders` only as a fallback.
- Add a clear status normalization table, including `check shipment -> pending / warehouse review`.

### 2. Operations

Responsibilities:
- Assignment suggestions.
- Technician/team capacity.
- Region and area rules.
- Daily schedule.
- Routing suggestions.

Initial work:
- Keep assignment logic isolated under operations utilities/services.
- Store assignment decisions and reasons in an explicit history/audit model.

### 3. Customer Service

Responsibilities:
- Customer profile lookup.
- Complaint intake and tracking.
- Call notes.
- WhatsApp/SMS history.
- Follow-up tasks.

Initial work:
- Use `orders.customer_phone` plus metadata as the current customer file source.
- Add real `customers`, `complaints`, and `follow_up_tasks` tables only after the current customer-service flow is stable.

### 4. Technicians

Responsibilities:
- Today tasks.
- Route start.
- On the way / arrived / completed.
- Problem report.
- Photo upload.
- Customer signature.

Initial work:
- Keep technician workspace focused on assigned orders.
- Normalize Opsio technician schema to app contract in one adapter layer.

### 5. Notifications

Responsibilities:
- New order notifications.
- Status change notifications.
- WhatsApp templates.
- SMS.
- Push notifications.

Initial work:
- Keep notification side effects out of order write functions where possible.
- Later extract as a worker/queue consumer.

### 6. Users And Roles

Responsibilities:
- Admin.
- Operations Manager.
- Customer Service Agent.
- Technician.
- Viewer.

Initial work:
- Treat Supabase Auth as authentication.
- Treat `users + roles` as app authorization profile.
- Map special profiles like customer service explicitly, not by accident through `team_manager`.

### 7. Reports And Analytics

Responsibilities:
- Completed orders.
- Delayed orders.
- Team performance.
- Customer complaints.
- Region load.
- Daily summary.

Initial work:
- Build reports from read models/views.
- Do not mix report-specific queries into write services.

## Import Job Rule

Excel import must not process large files inside a single request.

Required flow:

```text
Upload Excel
  -> create import job
  -> split into chunks
  -> background worker processes rows
  -> progress is visible to the UI
  -> final report lists created, updated, skipped, failed
```

This is mandatory for 5,000+ row files.

## Database Direction

Canonical active tables for the current Supabase schema:
- `users`
- `roles`
- `technicians`
- `orders`
- `order_status`
- `import_jobs` / `opsio_import_jobs`
- `audit_logs`

Recommended next tables after stabilizing current flow:
- `customers`
- `customer_contacts`
- `complaints`
- `follow_up_tasks`
- `order_status_history`
- `assignments`
- `messages`
- `attachments`
- `problem_reports`

## Migration Strategy

1. Keep current production schema working.
2. Add adapters for compatibility instead of forcing one schema prematurely.
3. Add new tables only when a workflow needs durable data that cannot cleanly live in `orders.metadata`.
4. Move repeated metadata fields into first-class columns when they become query-critical.
5. Add indexes with the query path, not in advance.

## Stack Direction

Now:
- React PWA.
- Existing backend, reorganized as modular monolith.
- Supabase PostgreSQL.

Later:
- NestJS backend when module contracts are stable or the Worker limits become the bottleneck.
- Redis/BullMQ for import and notification jobs if deployed on VPS/Render/Railway.
- Supabase Storage or Cloudflare R2 for attachments.

## First Implementation Phase

1. Stabilize auth and roles against the actual Supabase schema.
2. Stabilize order status normalization, especially external statuses like `Check Shipment`.
3. Make customer service intake reliable.
4. Make import jobs the only production import path.
5. Add order history and assignment history as durable tables.
6. Add reports based on read-only projections.

## Rule For Future Extraction

Only extract a service when all are true:
- The module has a stable API contract.
- It has independent scaling needs.
- It has a clear data ownership boundary.
- The monolith boundary has already been enforced in code.

Likely first extraction candidates:
- Import Service.
- Notifications Service.
- Reports Service.
