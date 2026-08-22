# School Project Execution and Customer Access Specification

## Objective

Turn the committed school registry into an auditable field-execution lifecycle, then expose a project-scoped, read-only customer view built from the same persisted records.

## Binding Rules

- Production is out of scope. Every remote database or Cloudflare command must resolve to Staging ref `dfxmvsydcjabmlkzmsru` and Staging Workers only.
- Planning, source imports, and execution remain separate. A source refresh never resets execution history.
- A school advances only through persisted transitions: `unassigned -> assigned -> delivered -> installed -> inspected -> closed`.
- `delivered`, `installed`, `inspected`, and `closed` each require at least one evidence file in the same operation.
- Assignment and stage transitions are optimistic and atomic. A stale `version` returns conflict and writes no partial event.
- Execution events and evidence metadata are append-only. Operational rows keep the current stage and timestamps.
- Files are private R2 objects. Access is always proxied through the authenticated Worker; the database stores metadata and object keys, never public URLs.
- Evidence accepts JPEG, PNG, WebP, and PDF; at most 5 files per transition, 10 MiB per file, and 25 MiB for the complete multipart request.
- Administrators and operations managers may create teams, assign schools, and transition any assigned school.
- Only a top-level technician manager who is an active lead on the requested project may read the execution dashboard and roster; that response is restricted to the manager's led project teams and linked operational technicians.
- An ordinary technician cannot read the execution dashboard or roster. The technician may use only the transition and private-evidence routes for a school assigned individually to that technician; another ordinary project-team member remains out of scope.
- A customer may read only projects explicitly linked through `project_customer_access`. Customers cannot create teams, assign schools, transition stages, or read internal notes/evidence.
- Client-visible percentages are calculated from the current persisted execution stage. No planned or missing record counts as completed.
- Client-visible evidence is limited to evidence marked `client`; internal evidence never appears in customer responses.

## Data Model

### `project_execution_teams`

Project-scoped logical field teams with `id`, `project_id`, optional `project_area_id`, unique normalized `team_code`, `name`, `status`, optimistic `version`, audit actors, and timestamps.

### `project_execution_team_members`

Active or inactive membership linking one application `user_id` to a project team. `member_role` is `lead` or `member`. The composite project/team foreign key prevents cross-project membership.

### `project_site_executions`

One current execution row per registered school. It stores project/area/site ownership, optional team, current `stage`, optimistic `version`, assignment actor/time, one timestamp per completed stage, and update actor/time. The row is not the history.

### `project_execution_events`

Append-only assignment and transition history with `from_stage`, `to_stage`, event type, public note, internal note, actor, team snapshot, request metadata, and occurrence time.

### `project_execution_evidence`

Append-only metadata owned by one execution event: private R2 object key, safe file name, MIME type, byte size, SHA-256, evidence kind, `internal|client` visibility, actor, and creation time.

### `project_customer_access`

Project/user link with `active|revoked` status, evidence visibility flag, creator, timestamps, and a unique `(project_id,user_id)` key. The linked application user must have the `customer` workspace role; the Worker rechecks active user state on every request.

## Atomic Database Operations

- `upsert_project_execution_team(...)`: create/update a team and replace its active member set under one project lock.
- `assign_project_sites_to_team(...)`: validate the team and every school, compare expected versions, upsert current rows, and append assignment/reassignment events in one transaction.
- `transition_project_site_execution(...)`: lock the execution row, compare version, validate the exact next stage and evidence metadata, update the current row, append the transition event/evidence, and audit in one transaction.
- `grant_project_customer_access(...)`: validate project/customer ownership and atomically activate or revoke a project link with an audit record.

All RPCs are `SECURITY INVOKER`, use an empty search path, revoke `PUBLIC`/`anon`/`authenticated`, and grant execution only to the backend role.

## Worker API

- `GET /api/projects/:id/execution`: admin/operations-manager summary or top-level project-lead manager dashboard, with team-scoped identities and paginated/filterable schools; ordinary technicians receive `403` without roster data.
- `POST /api/projects/:id/execution/teams`: admin/operations manager team create/update.
- `POST /api/projects/:id/execution/assign`: admin/operations manager atomic assignment batch.
- `POST /api/projects/:id/execution/transition`: authorized manager or individually assigned technician multipart transition with evidence.
- `GET /api/projects/:id/execution/evidence?evidenceId=`: authorized private evidence stream, including only the individually assigned ordinary technician.
- `GET /api/projects/:id/customer-access`: admin/operations manager access list and eligible customer accounts.
- `POST /api/projects/:id/customer-access`: admin-only grant/revoke operation.
- `GET /api/customer/projects`: projects linked to the active customer.
- `GET /api/customer/projects/:id`: customer-safe summary, stage counts, area progress, schools, milestones, and client-visible evidence.
- `GET /api/customer/projects/:id/evidence?evidenceId=`: authorized client-visible private evidence stream.

## User Interface

The project `execution` tab becomes a real operations board with stage KPIs, team creation/membership, school filters, bulk assignment, stage transition dialog, evidence upload, and event history. It never manufactures progress.

The customer portal lists linked projects and renders overall/area/stage progress, milestone timestamps, school rows, and client-visible evidence. It contains no mutation controls.

## Acceptance Evidence

- Migration and RPC contract tests fail before implementation and pass afterward.
- Worker service tests prove 403 project isolation, 409 stale version, strict next-stage ordering, evidence requirement, technician team scope, and customer read-only scope.
- React tests prove Arabic RTL execution/customer screens and absence of customer mutation controls.
- Staging migration parity and Supabase security/performance advisors pass or have explicitly explained pre-existing findings.
- Authenticated Staging E2E creates an isolated project team, assigns one school, moves it through all four evidence-backed stages, confirms percentages, verifies a linked customer can read but cannot mutate, and leaves Staging enabled for the owner's requested review.
