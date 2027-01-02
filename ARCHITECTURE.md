# System Architecture

Local phase-B3 acceptance follow-up, 2026-11-14 (not deployed): active HTTP source writes
and closure observations now share database capture ordering with the VPS runner. HTTP ingestion
re-reads the provider instead of treating arrival of client/file data as a new source revision.
The backend RPC seals, claims, compares and writes in one transaction; provider side effects
follow a successful local preflight and bounded submission lease. Archive restoration and
controlled identity-correction compatibility remain rollout gates. No remote service changed.

Earlier phase-B2 acceptance follow-up (historical): the candidate VPS ingestion path
uses a database-issued capture lease before fetching Zamil (bulk cycles only; single-order HTTP captures lease just their own identities since local B8) and seals immutable input together
with its import job. Row application advances a transaction-bound per-WO watermark, including
when new source content is unchanged. A database guard rejects unstamped protected source
writes from legacy writers. This is a coordinated-rollout candidate, not a compatible drop-in
migration: HTTP ingestion and closure needed the phase-B3 adaptation described above.
It orders local observations and does not assert a Zamil revision or atomic upstream snapshot.

Last reviewed: 2026-09-03

## Purpose

RentIT manages service orders from intake through planning, technician execution, customer follow-up, audit, and operational reporting. It is a modular monolith at the application layer with managed edge and database infrastructure.

## Runtime Topology

```text
Browser / Electron / Android client
                  |
                  v
Cloudflare frontend Worker and static assets
                  |
          same-origin /api proxy
                  |
                  v
Cloudflare API Worker (edge-api)
  |          |          |          |
  v          v          v          v
Supabase   Cloudflare  Cloudflare  External providers
Postgres   KV/Rate     Queue       Zamil/WhatsApp/FCM
Storage    Limiting    + retries
```

The frontend is not a trusted security boundary. Authentication, authorization, validation, rate limiting, and provider credentials belong in the API Worker.

## Deployable Components

### Frontend

Production frontend domains are `trkeebpro.app` and `www.trkeebpro.app`, matching the Cloudflare configuration read on 2026-11-13. `frontend/wrangler.toml` binds the frontend to `tarkeeb-pro-edge-api`, declares `CANONICAL_ORIGIN=https://trkeebpro.app`, and sets the explicit upload fallback to `https://api.trkeebpro.app`. Staging retains its own domains and API binding. Excel uploads require an explicitly configured origin; without one the gateway returns 503 without making a network request. The retired domain is not an implicit fallback. This local reconciliation does not deploy or change remote routing.

`frontend/` is a React application. `frontend/cloudflare/worker.js` serves its assets and proxies `/api/*` through the protected backend path. The official Production and Staging hostnames always use this same-origin gateway even if a build-time API URL is misconfigured. HTML responses receive a unique CSP nonce so Cloudflare's injected Precursor bootstrap can run without enabling `unsafe-inline`. Production builds disable source maps and run a hardening step.

The public root is an entrance to a private operations workspace, not a sales surface. Its philosophical identity is documented in `BRAND_IDENTITY.md`; it uses sign-in and methodology actions and excludes customer data and public contact CTAs. The identity may name the system and code owner, while operational-data ownership and contractual rights remain separate and are stated only in the legal boundary copy.

The technician and team-manager workspace uses `/technician` for the operations overview and
`/technician?scope=today|tomorrow|week` for distinct dated task views. The overview alone renders the
operations board; dated views send their own date range to the existing paged orders API. Their
readiness, team-load and week-plan figures describe the loaded page and show a partial-data notice
when more pages exist; they do not replace authoritative workspace totals. The shared page guide
positions its compact-layout launcher below the measured header height so wrapped mobile headers
cannot cover the control.

The owner's approved replacement domain for local contact defaults is `trkeebpro.app`: `info@`, `customerservice@`, `bookings@`, and `hashimaldrweish@` retain their local parts. Footer/legal defaults and the API's inbound-address defaults use those addresses. This source change does not provision mailboxes, alter deployed email settings, or establish delivery readiness; those provider checks remain separate.

### API Worker

`edge-api/` owns HTTP routing, authentication, workspace authorization, orders, technicians, assignment, imports, notifications, monitoring, settings, licensing, and provider integrations.

The technician workspace keeps paged order reads separate from exact dashboard aggregation. The Worker resolves the
authenticated technician or top-level manager/direct-team scope before invoking the backend-only
`get_technician_workspace_summary` function. React therefore does not present counts inferred from its current
50-row page as complete totals. Technician and regional-manager screens use SO ID as their primary visible identity.

The Worker exports:

- `fetch`: HTTP API and desktop-license endpoints.
- `queue`: import, source-sync, and push-notification jobs.
- `scheduled`: periodic provider/source synchronization.
- `scheduled` (every cron expression, including the Staging-only alert cron): the flag-gated day-close reminder
  (21:30 Riyadh, operations managers) and general-manager summary (22:00 if not closed, or on the first close).
  It does no I/O before 21:30 Riyadh and claims each (kind, day) once in `day_close_notifications`; see API.md.
- `scheduled` (alert cron `2-59/10` only, behind `AW_V2_HTTP_ENABLED` + `AW_V2_WRITES_ENABLED` + `FINANCE_HTTP_ENABLED`): accountant alert claims every 10 minutes, and once at 03:02 Riyadh the ledger invariants and (with `FINANCE_FILE_CLEANUP_ENABLED`) the R2 orphan finance-file cleanup; see "Scheduled accounting work".
- `email`: guarded inbound-email forwarding when bindings are configured.

### Database and Storage

Supabase Postgres is the source of truth for operational records. Schema history lives in `supabase/migrations/`. RLS is enabled on exposed public tables; normal application writes use backend-only credentials.

Technician order exports use an append-only audit event plus an atomic denormalized summary on the order. The event captures the actor, format, selected task tab, and one-based view position without mutating workflow status. The position supports review of a historical screen state; SO/WO remains the stable business identity.

Service photos and generated objects use the configured Supabase Storage S3 endpoint or Cloudflare R2 path. Both Production and Staging access R2 through environment-specific native `FILES_BUCKET` bindings, so the Worker does not keep an R2 account token at runtime. Supabase Storage S3 credentials remain backend-only for the primary storage path. Clients must not receive storage or service-role credentials.

### Edge State and Async Work

- KV stores license and operational fallback state.
- A SQLite-backed `MonitoringCounter` Durable Object is sharded by UTC day and owns atomic incident counters. KV retains short-lived incident details and the legacy counter baseline during the transition, but new counter increments never use KV read-modify-write.
- Native Cloudflare Rate Limiting protects auth, general API, Excel, and technician traffic.
- Queue processing keeps imports, source sync, and assignment pushes outside interactive request latency.
- Workers Logs persist sampled, structured request-completion events containing the request ID, method, path, status, and duration. Query strings and request bodies are not copied into these application events, and automatic invocation logs are disabled.
- Desktop-license clients use `X-App-Password`; administration uses bearer or `X-Admin-Token` headers. Production temporarily accepts the legacy query-string transport and emits only value-free accepted/rejected metadata; Staging rejects it. Set `LEGACY_QUERY_CREDENTIALS_ENABLED=false` in Production only after a clean observation window confirms all installed clients use headers.
- Automatic Workers Traces remain disabled while that compatibility path exists because Cloudflare trace attributes include `url.query`. Remove the fallback and rotate affected credentials before enabling sampled Production traces.
- Firebase FCM HTTP v1 uses a Staging-only service account secret for mobile notifications; Web Push remains independently configured through VAPID keys.

Operational notification arrival is database-owned: `operational_order_notifications` runs after a new open
`service_orders` row, including bulk ingestion that suppresses application per-row announcements. It resolves active
operations recipients from primary/workspace roles, classifies same-day urgency using Riyadh calendar time, and
commits the inbox row plus push intent with the new order. Application intake calls share the same arrival identity
under the order row lock, preventing a second inbox arrival for the same order/user/workspace.
Status changes notify the active assigned manager or a member's direct manager through the persisted technician
hierarchy. Unchanged statuses do not notify. Other Worker-created notifications persist inbox and delivery intent
atomically through `create_operational_notification`; existing assignment transaction RPCs keep their own contracts.
The existing `assignment_push_outbox` table, queue consumer, leases, bounded retries and scheduled replay are reused
for these payloads. Its historical name does not restrict it to assignment events. Push delivery remains at least
once; provider acceptance followed by a lost database acknowledgement can cause a repeated device alert.

The Worker explicitly routes `assignmentPushOutbox` messages to the leased outbox handler before import-job
handling. The Supabase operations adapter owns pending-list, enqueue-record, claim and finish RPC calls;
malformed pending-list responses fail instead of appearing empty. The scheduled entry registers bounded outbox
replay in its execution context for the supported Supabase/Postgres runtime. Legacy `assignmentPush` messages
retain their separate compatibility handler. Queue acceptance, persisted completion and handset receipt are
separate observations.

New orders already containing an assignee also persist an English `task_received` inbox/outbox receipt for the
active assignee and its direct top-level manager, including notification-suppressed bulk imports. The receipt RPC
deduplicates these initial receipts independently of subsequent reassignment events. Task notification system text
is English; user-authored names/reasons and historical records are retained.
The technician task-list and authoritative-summary hooks subscribe to operational notification invalidation,
cross-tab update events, focus, and visibility restoration with debouncing. They do not poll. Previously only
announcements consumed `operations-updated`, leaving an open task list stale until search/manual refresh.

The installation-team file reloads the selected operational day's orders and the current technician hierarchy,
then shows nonterminal orders for the selected technician and, for a manager, direct members. It refreshes every
minute and after operational updates. It displays SO identity and copy controls on every loaded order instead of a
five-order preview; the existing paged day read is bounded to 5,000 rows, and an incomplete read is labelled partial.
This view uses the existing authorized operations read API and does not add a browser database path.

## Application Boundaries

- `routeMatcher.js`: HTTP contract and parameter extraction.
- `routeHandlers.js`: transport-level orchestration.
- `services/`: business use cases and provider integrations.
- `db/supabaseAdapter.js`: PostgREST/RPC persistence boundary.
- `modules/securityGateway.js`: gateway trust, application kill switch, CORS, headers, and rate limiting.
- `frontend/src/services/`: browser-facing API clients.

New behavior should enter through these boundaries rather than extending the historical `applicationService.js` monolith indefinitely.

Complaint processing and closure belong to operations, customer service, and administration. Regional technician
managers follow assigned complaints without workflow mutation rights. Regional assignment advances through technical
handling and operations/customer-service review before closure; legacy stage identifiers remain compatible.

Customer complaints use the focused `complaintsService` and named `db.complaints` adapter operations. New complaint
intake does not manufacture a split-AC service order. `complaint_cases` owns the current workflow and optimistic
version; `complaint_events` is append-only. Creation plus its initial event and each allowed workflow transition plus
its event and global audit row commit atomically through service-role-only RPCs. The migration copies legacy
`source='complaint'` service orders into the new lifecycle while retaining and linking the original rows.
When intake links a complaint to a service order, the creation RPC resolves the authoritative order reference and
requires the complaint phone to match one of that order's normalized customer phones. Browser-supplied references
cannot attach a complaint to another customer. Customer-file searches first resolve one matching order/customer and
then rebuild the bounded file by that customer's phone, rather than mixing broad name/reference search results.
Operations assigns an open complaint to one active top-level regional technician manager through a dedicated atomic
command; the database verifies the target hierarchy, observed version, and current state before writing the manager
pointer, manager-queue state, append-only event, global audit row, and notification together. The regional queue
derives its manager filter from the authenticated user's technician profile in the Worker, never from a browser
supplied manager identifier. Ordinary technicians cannot open that queue.

Customer communication is a separate Worker-mediated domain boundary. The bounded subject routes enter through
`routeMatcher.js` and `routeHandlers.js`, delegate to `customerInteractionService`, and persist only through the named
Supabase `db.customerEngagement` adapter. The Worker authorizes the selected workspace, validates the order,
complaint, or project-school subject, and owns the public DTO; React never writes engagement tables directly.
Opening a call, WhatsApp, SMS, email, onsite, or other channel is not a database event. Only a completed attempt with
an outcome becomes an append-only interaction. Interaction/follow-up commands may atomically complete or replace a
follow-up, but they do not mutate `service_orders` status, complaint workflow status/stage, or project execution
stage. Those operational lifecycles remain behind their existing dedicated commands and concurrency rules.

There is deliberately no legacy D1 implementation for customer engagement. If the selected database provider does
not expose `customerEngagement`, the service fails closed with `503`; it never acknowledges communication data that
was not persisted to Supabase.

The customer-service workspace reads its daily summary, open follow-up queue, and global interaction timeline from
purpose-built database RPCs through `customerEngagementReadService`. These reads use Riyadh calendar boundaries and
bounded keyset pagination; React never calculates complete workload totals from complaint or order pages. List DTOs
contain masked contact details. Full customer contact continues to come only from an explicitly opened, authorized
on-demand subject lookup when the contact dialog opens; it never enters the queue or timeline payload. The dialog
opens the external call or WhatsApp channel without claiming success, then commits the reported outcome, current
follow-up completion, and optional next follow-up through one idempotent interaction command. The visible workspace
exposes only backed workflows; Zamil attention, school coordination, and
feedback tabs are added only with their dedicated read and command contracts.

Follow-up discovery is server-owned rather than inferred in React. The Worker cron and the authenticated manual
refresh endpoint call the same bounded Supabase materializer. It converts upcoming Zamil installation appointments,
due complaint follow-up dates, and school-coordination deadlines into idempotent current-state tasks, balances new
work across active customer-service identities, and records each creation in the audit trail. The list DTO carries
only a bounded automation rule; contact data remains masked until the on-demand contact lookup.

The project-planning flow follows this boundary through a focused `projectsService`, named `db.projects` adapter operations, and a shared React project workspace for admin and operations-manager routes. It treats projects as operational context inside the existing workspaces, not as new authentication tenants or workspace roles. Creation validates at the Worker boundary and commits the project, areas, and allocation targets through one service-role-only transaction.

Project catalog mutation is a separate backend-only command, never an implicit side effect of saving a configuration draft and never a direct browser table write. The Worker admits only admins, reads catalog/draft/validation JSON through an actual-byte 5 MiB stream cap, applies bounded parsing, fingerprints the normalized project/version/catalog command with SHA-256, and calls `save_project_configuration_catalog`; the database locks the project catalog version, preserves stable area/equipment identities, rejects omissions and cross-project IDs, binds any idempotency receipt to that fingerprint, records the bounded request ID in audit metadata, and commits the complete upsert atomically. Reusing a command key for another fingerprint is a conflict rather than a stale successful replay. Areas are retired explicitly as `canceled` and equipment types as `inactive`; neither catalog is deleted. Published configuration rows own their area labels and planning attributes as immutable snapshot data. Once equipment is referenced, its code, bilingual labels, unit, and semantic metadata cannot drift; only audited current status and sort order remain mutable. Historical version inclusion is derived from snapshot targets rather than current catalog status. Draft `equipmentTypes` remain reference context for matrix validation rather than a catalog persistence channel.

The school-registry flow uses `projectSiteImportService`, a Worker-only XLSX parser, named `db.projectImports` PostgREST operations, and two service-role-only transactional RPCs. React uploads the original `.xlsx` and renders only the bounded preview DTO; it does not parse the workbook, supply authoritative counts, or receive normalized preview rows. The Worker uses the ZIP central directory only for a fast entry-count and declared-size rejection, then performs a bounded streaming decompression pass that counts actual output without retaining entries, enforces per-entry and total-expanded-size ceilings, and rejects metadata mismatches before workbook parsing. It also enforces file/sheet/row and PostgreSQL-integer limits. It then resolves bilingual columns and project areas, normalizes values, calculates whole-file and row fingerprints, and sends rows/issues to the preview RPC. The database derives the authoritative added/updated/unchanged/missing classifications and area reconciliation against the complete project registry, avoiding a capped client or Worker snapshot.

Project data has three deliberately separate meanings:

- Source registry: `project_sites`, source presence/revision/fingerprint metadata, and `project_site_equipment_targets` describe the latest committed school workbook. A missing school is retained as `missing_from_latest`; source refresh does not delete the site or overwrite its operational `active|inactive` status.
- Planning: `project_area_targets`, dates, teams, parallel groups, and transport methodology describe intended area delivery. `site_allocation_count` is an equipment-type allocation, never a unique registered-school count. Preview reconciliation compares imported equipment totals with this plan but does not rewrite it.
- Execution: `project_site_executions`, append-only execution events, private evidence metadata, and project teams describe the real school lifecycle. It remains independent from `service_orders`; school imports do not create assignments or mutate execution rows.

Preview and commit are separate transactions joined by the preview UUID and optimistic `sourceRevision`. A preview expires after 24 hours; commit locks the project and rejects stale revisions, consumed/expired previews, blocking errors, duplicate committed bytes, and unexplained plan variance. A successful commit advances the revision once and records an audit event atomically.

The project planning lifecycle begins only after a school source revision is committed. `projectPlanningService` reads the latest source and a versioned planning profile through named `db.projectPlanning` adapter operations, then calls the pure `projectPlanningEngine`. The engine uses the configured working calendar, mobilization, available teams, risk buffer, and area constraints to produce deterministic area team-days, parallel waves, dates, slack, and reason codes. The committed baseline defaults to 7 window units and 4 split units per team-day. The 8 window / 5 split scenario is an explicitly labelled opportunity date; it never replaces the baseline automatically. Raising committed productivity within those bounds requires a recorded reason.

Canonical Saudi geography remains owned solely by `operational_regions` and `operational_cities`. `projects.scope_type/country_code/scope_region_code`, `project_areas.region_code`, and `project_area_cities` describe a project's allowed operational geography; a project area is a scheduling/execution unit, not a city. `project_sites.project_area_city_id` stores the canonical city identity and `education_office` is a distinct source label. Technician coverage remains a workforce-scoping concept and must never be inferred from project geography. Registry and configuration counts are derived only from active, present, school rows in the latest committed import and their equipment baselines; browser counts and manual planning totals are not authoritative.

The sole manual exception is the audited system-owner school-baseline command. The Worker and database both require an active admin with the active `system_owner` grant; the database locks the expected source revision, refuses a decrease below delivered, installed, or accepted facts, advances source revision, and records append-only history. React exposes one-unit increase/decrease controls with a mandatory reason and immediately creates a new derived configuration draft. Published snapshots remain immutable, and projects with delivered execution still use the existing quantity change-request approval before publication.

The one-off `SCHOOL-AC-2026` Eastern conversion is an operational script outside the Worker request path. It validates the exact local target ref and immutable version pins before calling only three audited RPCs. First, `provision_project_eastern_area` creates a missing `EST` identity or proves an existing semantic match. Next, the catalog call retains the nine western execution-area identities as `canceled`; the following geography call retains only the approved Eastern city identities under `EST`. Exactly one stored code must resolve per semantic group: `JED`, `TAI|TIF`, `MED`, `YNB`, `MHD|MAH`, `ULA`, `MAK|MKK`, `QNF`, `LTH`. Codes are preserved, never renamed. The script has no direct table mutation path. Provisioning replays its exact receipt; completed catalog/geography steps are skipped only after validating their pinned post-command state. It must run dry first, then only inside the guarded Staging/Production release sequence; a successful local test or dry-run never opens Staging or authorizes Production.

Planning persistence separates mutable assumptions from immutable results. A profile update uses its integer `version` as an optimistic-concurrency token. A proposal snapshots the exact profile version, school source revision/import, assumptions, summary, and area rows. Approval locks the project and candidate version, rejects a stale source revision, and a database trigger locks the current profile row and rejects a candidate whose profile snapshot is no longer current. It then supersedes the prior approved plan, applies documented area overrides, and approves exactly one version atomically. The React planning panel does not calculate operational dates; it presents the Worker result, exposes source/profile version metadata, and disables stale or internally invalid approvals. The project command center prefers the approved plan, exposes stale-source and deadline decisions, and labels a proposal as unapproved.

Real school execution enters through `projectExecutionService` and named `db.projectExecution` operations. Admin and operations managers create project teams and atomically assign versioned school rows. A top-level technician manager discovers and reads only projects where it is the active team lead and can distribute a school still at `assigned` to itself or one of its linked technicians; eligible identities and returned teams stay inside that manager's project and operational-team scope. Ordinary technicians cannot read the manager execution dashboard or its team identities, but the explicit transition and evidence routes still authorize an individually assigned technician; once an individual assignee exists, a different ordinary member cannot transition that school, while the team lead retains oversight. Dashboard school filters, 50-row default/100-row maximum pagination, exact stage counts, and bounded page-event reads execute in PostgREST before rows reach the Worker. Ordinary service orders remain in the existing technician workspace and are not mixed into this project portfolio. The exact state machine is `unassigned -> assigned -> delivered -> installed -> inspected -> closed`. Every post-assignment transition requires one to five validated private R2 evidence objects before the database RPC locks the row, checks its version and next stage, appends the public/internal event, stores evidence metadata, updates timestamps, and audits the transition. A failed transaction removes newly uploaded objects. Customer project access is an explicit, revocable project/user link. Customer DTOs are read-only and omit internal notes, contact details, team identities, request metadata, object keys, and non-client evidence.

Project progress and exports enter through `projectReportingService` and the backend-only `read_project_progress` RPC. The read model joins only the current published configuration site targets with persisted execution facts, enriches each row through the stable project-area/canonical-city relation with bilingual city identity and education office, derives project/area/team/equipment totals from that one fact set, clamps delivered/installed/accepted quantities to their baseline chain, and uses bounded row pagination. The Worker passes customer identity into the RPC for an active `project_customer_access` check, then applies an explicit safe projection before either JSON or CSV serialization. CSV is therefore an alternate representation of the same server-projected rows, not a separate reporting query.

The unified project domain is one project-context workspace with server-owned capabilities, not a new tenant or a parallel order system. Admin owns catalog mutation, configuration publication, uploader grants, and the project audit view. Operations can draft/propose configuration, create and assign project teams, close inspected schools, and manage customer links. A linked top-level technician manager sees only led project teams and performs inspection/correction decisions; an ordinary technician sees only individually assigned project tasks. A customer sees only explicitly linked safe progress. An `excel_uploader` sees only projects with active `project_uploader_access`, can preview XLSX content and read that preview's issues, and can never commit, read configuration/execution/audit, or infer another project. This access check runs before multipart bytes are loaded.

Configuration uses immutable `project_configuration_versions` with area, area/equipment, and site/equipment snapshots. Draft, proposal, publication, change approval, and change application use optimistic versions and backend-only RPCs. Command routes requiring replay protection carry a UUID `Idempotency-Key`; the receipt stores a SHA-256 payload fingerprint, so an exact retry returns the recorded outcome and reuse with a different payload returns `409`. Publication never rewrites an older baseline. Execution uses the backend-only `execute_project_site_action` RPC and the explicit states `unassigned`, `assigned`, `delivered`, `installed`, `correction_required`, `inspected`, and `closed`. The database rechecks role/team scope, assignment, version, quantities, evidence prerequisites, and allowed action in the same transaction that appends events, evidence metadata, and audit.

Project evidence is private throughout its lifecycle. The Worker rejects an oversized declared multipart request before parsing, validates actual file bytes, stores content-addressed R2 objects, and records only metadata in `project_execution_evidence`. Exact retries reuse the same object. A failed or conflicting attempt removes only objects created by that attempt; it never removes a prior successful command's evidence. Authorized reads stream through Worker routes, and customer reads additionally require `visibility=client` plus active evidence permission.

The legacy `/api/projects/:id/execution/transition` route is a temporary compatibility window for already deployed clients. New React and Android work uses `/api/projects/:id/execution/actions`; compatibility responses include deprecation metadata and the successor link. Rollback restores a previously captured Worker version while retaining forward-compatible database migrations and immutable project history. Database down-migrations, baseline deletion, evidence-bucket publication, and copying Production data into Staging are not rollback mechanisms.

Archived-order lookup and restoration also stay behind named database adapters. Reads are bounded to incoming business references; restoration locks the archive row, recreates the active order with its original ID and complete stored payload, resets only terminal workflow fields, and removes the archive in the same transaction. Regional managers and ordinary technicians cannot invoke this import-driven lifecycle.

The modern operations and technician workspaces are route-driven read shells. Operations analytics, reference
data, bounded order pages, and one numeric order detail use separate Worker contracts; no dashboard response carries
the complete order history. Technician ordinary orders use a 50-row paginated self/direct-team scope, while the
top-level manager team summary is a bounded aggregate RPC and project schools remain in the independent project
execution lifecycle. React keeps search as draft state until submit, cancels stale page reads, does not poll, and
does not auto-open one search result. Manager project and team endpoints are disabled until their routes are active;
the ordinary technician never receives those navigation entries or permissions. Legacy technician date routes are
normalized to inline query scopes so they do not restore the removed eager daily/weekly workspaces.

The operations all-orders route and regional technician-manager list push multi-value status, city, technician, and
AC-type filters plus warehouse-receipt state into the bounded Worker query before pagination. Regional search is a
separate submitted query across only that manager's direct-team scope; it does not inherit the visible list filters.
Warehouse receipt is a persisted, audited service-order field and can be changed only by the owning top-level
technician manager. Every service order has a server-owned `closure_policy`: provider/Zamil orders use
`provider_otp`, while manual customer-service orders and every explicitly non-Zamil source (including Excel imports) use `internal_direct`. The generic status route rejects direct
`completed` writes; the dedicated OTP and internal-completion commands reject the opposite policy. Internal closure
is an assigned-technician-only atomic database command with order and global audit entries. Technician dispatch Excel/PDF and manager
warehouse Excel exports page through the same authorized list contract with a hard 1,000-order ceiling instead of
loading global order history.

Task, order-list, and technician-dispatch PDF exports download directly in the browser using
`frontend/src/utils/downloadTextPdf.js`. The renderer writes selectable text and vector table borders
with a locally served jsPDF runtime and embedded Arabic/Latin font under `frontend/public/pdf/`;
`prepare:pdf` refreshes the runtime assets before development/build. It does not rasterize report text
or send report contents to an external PDF service. Individual task export is available in the
admin/operations detail actions and retains the task date, SO identity, and equipment breakdown.

Supabase services use named adapter operations backed by scoped PostgREST requests or purpose-specific RPCs. The SQL-text compatibility binding is a temporary migration boundary, is created only when `SUPABASE_SQL_COMPAT_ENABLED=true`, and must not be used by new services. Audit, notification, `ordersService`, order conversations, assignment lifecycle, managed identity and technician lifecycle reads/writes, and the complete Excel import lifecycle now live outside that boundary. Internal order-message creation and its audit entry commit in one transaction. Assignment candidate reads are bounded by the effective task date. Automatic assignment/review and automatic unassignment use guarded batch RPCs; coverage-derived automatic assignment targets top-level technician managers and leaves member distribution to an explicit Excel technician code or the manager's later manual delegation. Manual assignment or regional delegation commits the order assignment, audit rows, notifications, and push outbox records together while checking the previously observed technician. Technician conversation access is limited to the assigned technician; a regional technician manager may also access orders assigned to members linked to that manager. A normal technician cannot delegate orders, while a regional manager can delegate only an order already owned by that manager or a linked team member and only to that same team. The `identity` adapter owns application-user lookup, workspace-role lookup, technician linkage and constraints, managed-profile deletion, and role replacement. Managed technician creation writes the user, workspace roles, and technician profile in one transaction; updates preserve regional-manager/member ownership while updating both profiles and incrementing `session_version`. Before any technician update or delete DB/Auth mutation, the Worker rechecks the database-backed `system_owner` grant against the numeric application user linked to that technician profile. Non-owners therefore cannot rename, re-email, password-reset, deactivate, or delete the active owner through the technician lifecycle, while non-owner technicians remain manageable by admin and operations-manager routes. Supabase Auth mutation remains in the orchestration layer and restores the previous database state with a newer session version if the provider rejects the change. Import preview/read operations use named adapter methods; job plus chunk creation is one transaction; claim/completion/failure use service-role-only RPCs so Queue concurrency cannot duplicate a claim or lose aggregate counters. Remaining provider-integration and desktop-control callers are migrated in bounded stages before the compatibility RPC is dropped. D1 keeps equivalent SQL inside the explicitly selected D1 adapter.

Manual assignment forms share `frontend/src/constants/manualAssignmentReasons.js`: users select a required reason
instead of typing one. The operations detail panel, operations confirmation dialog, legacy dashboard and system-owner
assignment command persist the selected Arabic reason text through the existing audit contract, with English labels
available in the English UI. Other order-control reasons remain free text. The assignment form uses a single column at every viewport width
so the reason field cannot collapse the team selector inside an order drawer. Production release evidence is in
`docs/audits/2026-11-11-order-82810394637-assignment.md`; backend reason validation, authorization and transactional
assignment rules remain unchanged.

Customer engagement also lives outside the SQL-text compatibility boundary. Unlike the older provider-neutral domains,
it has no equivalent SQL in the explicitly selected D1 adapter; absence of the Supabase adapter is a `503`, not a
fallback write.

## Request Flow

1. Cloudflare receives the request and supplies edge bindings.
2. The security gateway handles CORS, trusted proxy rules, the kill switch, and rate limits.
3. Authentication resolves the session and selected workspace role.
4. The route matcher selects a handler.
5. The handler validates input and delegates to a focused service.
6. The service reads/writes Supabase or enqueues bounded background work.
7. The response includes security headers and a request ID; failures are classified for monitoring.

Order-intake screens load their city/source/channel catalogs through the Worker. Customer service receives a
catalog-only response, while the operations reference route may additionally return bounded technicians and
assignment areas. The frontend submits stable catalog codes; the Worker keeps human-readable legacy fields only as
a compatibility projection. Source identifies who originated the order, intake channel identifies how it arrived,
and import method identifies the technical ingestion path; these concepts must not be collapsed into one field.
The dedicated customer-service order workspace is a projection over the bounded operations list, filtered server-side
by `import_method_code=manual`. It does not duplicate order storage, and it retains source as an independent filter so
later manual channels or business sources can be added without mixing them with provider synchronization.

## Security Model

- The public health endpoint is intentionally minimal.
- Production-like runtimes require the internal frontend-to-API proxy secret for ordinary browser API traffic.
- Provider sync, VPS automation, and technician clients use distinct scoped tokens.
- Workspace roles are checked server-side; a client header selects context but does not grant a role.
- Browser authentication uses `/api/auth/browser/login` and receives Supabase access and refresh tokens only through HttpOnly cookies; its JSON response contains no tokens. Native Android uses `/api/mobile/auth/login|refresh|logout` through the same-origin frontend proxy, receives a Supabase session as JSON, and protects it with Android Keystore. The API Worker owns provider exchange, refresh-token rotation, and revocation for both clients. React and Android each serialize refresh attempts and retry a failed protected request at most once. Invalid provider sessions clear client state; transient provider/network failures preserve it. The frontend Worker blocks the historical browser-reachable token login and registration paths. The custom JWT remains a compatibility path only and is not used by the current React or Android login flows.
- Managed browser accounts with `users.must_change_password=true` receive only the password-change workspace after login. The Worker permits their HttpOnly session only on session, refresh, logout, and password-change routes until Supabase Auth accepts the new password and the database records completion. Existing native Bearer sessions remain compatible; the browser rotation does not interrupt an installed Android client before its own password-change UI is released.
- Rate-limit identities use the client IP for authentication and a credential hash for authenticated actors.
- `APP_ENABLED=false` is the release kill switch. Technician-control routes have separate guarded behavior where required.
- Tarkib Pro (`com.tarkibpro.operations`) and Kumeeltech (`com.example.kumeeltech`) have separate control tables, routes, and administration surfaces. Every active `admin` workspace account can reach those surfaces, while the Worker revalidates the administrative role and audits mutations. Tarkib Pro checks its switch through the same-origin frontend proxy, remains fail-closed when no trusted decision is available, and preserves an explicit blocked decision during temporary network loss.
- Database RLS blocks unintended direct Data API access.

## Environment Isolation

| Resource | Production | Staging |
|---|---|---|
| Frontend Worker | `tarkeeb-pro-frontend` | `tarkeeb-pro-frontend-staging` |
| Frontend domain | `trkeebpro.app` (`www.trkeebpro.app`) | `staging.trkeebpro.app` |
| API Worker | `tarkeeb-pro-edge-api` | `tarkeeb-pro-edge-api-staging` |
| Supabase ref | `ebpdlfweiojtqwrragzc` | `vujcasxqmzltfmstijwu` |
| Queue | `tarkeeb-import-jobs` | `tarkeeb-import-jobs-staging` |
| R2 bucket | `rentit-files` | `rentit-files-staging` |
| App switch | enabled | disabled until verification |

KV namespace IDs, Durable Object namespaces, and all secrets are also separate. The Staging frontend uses a Service Binding to `tarkeeb-pro-edge-api-staging`; its Excel fallback is restricted to `api-staging.trkeebpro.app`. Build verification rejects embedded Production Supabase/API identifiers.

## Reliability and Scale

- Stateless request handlers scale horizontally on Workers.
- Supabase remains the main capacity and query-efficiency dependency.
- Large imports are bounded, chunked, queued, and retryable.
- Queue handlers must remain idempotent because messages may be retried.
- Cloudflare rate limits absorb abusive bursts; they are not a substitute for database query limits and indexes.
- The Production observability gate requires persisted structured logs at a 25% head-sampling rate and rejects automatic URL-bearing invocation logs. Staging records the same safe events at 100% while isolated. Sampling is a diagnostic stream, not the source of truth for exact SLO counters.
- Readiness requires remote load tests at expected concurrency, p95/p99 latency review, database advisor checks, queue-depth monitoring, and failure-recovery testing.
- Operations dashboard and task-list changes have a deterministic local budget evaluator (`npm run ops:performance:check`) for request/row/byte/DOM and Worker/database latency thresholds. Local evaluator tests only validate the contract; runtime performance remains unverified until comparable baseline/candidate measurements and query-plan evidence pass in approved isolated Staging. See `docs/operations-performance-evidence.md`.
- The `Staging Load Gate` records bounded HTTP p95/p99 evidence for both the API Worker and the frontend Service Binding, then verifies assignment batching and duplicate-request idempotency directly against isolated Staging data. It runs while the application kill switch remains closed.
- The `Staging Resource Recovery Gate` deploys the tested Worker while locked, verifies isolated KV and R2 write/read/delete lifecycles, and sends a Staging-only Queue probe that deliberately retries once before recording a short-lived KV receipt and acknowledging. Cleanup and the final locked-state check run even after failure.
- The `Staging Resilience Gate` keeps the kill switch closed while sampling the direct API, frontend Service Binding, Supabase connection, and realtime Queue backlog. It runs every six hours and on demand, enforces explicit availability and latency thresholds, uploads sanitized SLO evidence, and opens one GitHub issue on failure that is updated on repeated failures and closed after recovery.
- The `Staging Backup Restore Rehearsal` creates a PostgreSQL 17 logical archive of Staging's `public` schema and data and destructively refreshes only the dedicated Free-plan Restore Lab. It restores pre-data, data, and post-data separately so nullable references to `auth.users` can be satisfied by identifier-only, non-login placeholders without copying emails, password hashes, sessions, or tokens. The gate compares source/restored table-count fingerprints, Auth-link counts, orphan-link counts, and RLS coverage. The archive is deleted on the runner and is never uploaded. Supabase Auth credentials and Storage object bytes are outside this logical-database scope.
- The read-only `Production Readiness Gate` requires the Release, Load, Resource Recovery, Resilience, and Backup Restore gates to have succeeded on the exact `main` candidate within 24 hours. The production deployment workflow repeats this check before accepting deployment authorization; readiness never deploys or mutates Production.

## Release Sequence

Cloudflare Workers Builds is intentionally disconnected from all four application Workers. GitHub Actions is the single deployment control plane so environment protection, safety gates, mandatory Staging relocking, and explicit Production authorization cannot be bypassed by a second Git-triggered deploy path.

1. Apply and verify migrations on isolated Staging.
2. Run unit tests, lint, the local safety gate, and Wrangler dry-run.
3. Bootstrap or redeploy the Staging Worker from `edge-api/` with the explicit `wrangler.toml`; the committed
   Staging value is always `APP_ENABLED=false`.
4. Install Staging-only secrets and run the remote safety gate.
5. Run health, smoke, concurrency, queue, storage, and log checks.
6. Before candidate mutation, capture the single 100%-traffic API/frontend versions and prove the captured API is
   locked. Enable Staging only through a temporary `--var APP_ENABLED:true` test-window deployment. On success,
   deploy the candidate's locked default; on any earlier or relock failure, restore both exact captured versions.
   Finally, without another deployment, prove five consecutive direct and proxied API `503` responses.
7. Keep Production unchanged until a separate, explicit production approval.

Rollback uses a prior Worker version plus a compatible database migration strategy. Destructive database rollback must never be assumed.
The administration and order-intake workspaces share device types through the Worker-backed central catalog. React does not persist administrative device definitions in local storage; revision-guarded updates and audit history are owned by Supabase.

System-owner order control is an additive authority layer rather than a broader `admin` role. Focused order detail
reads return only backend-derived capabilities. Provider/Zamil, manual customer-service, and project-school
lifecycles are classified separately; the general order control policy cannot act on project execution rows. The
generic order update route rejects server-owned workflow, proof, closure, reference, source, and audit fields. A
server-owned `control_version` advances on every service-order update so future privileged commands can detect races
with operators, technicians, and provider synchronization before committing.

Privileged writes enter through `POST /api/admin/orders/:id/control-actions` and
`apply_system_owner_order_command`. Authorization is checked independently at the Worker and transaction layers.
The transaction locks the current row, rejects stale versions, enforces source-specific action rules, applies exactly
one mutation, and appends immutable control history plus the global audit. The current phase intentionally excludes
archive/restore and UI buttons; no fallback to the generic update route is permitted.

## Assignment policy foundation (inactive)

The additive assignment policy foundation separates canonical-city/district scopes, multiple manager memberships, and global manager limits from the legacy assignment settings. `assignmentPolicies` in the Supabase adapter uses named invoker RPCs with a catalog-wide optimistic version and atomic audit snapshots. The guarded policy workflow routes consume these policies; the legacy assignment runner remains unchanged. City defaults and district overrides are separate scopes; the future resolver must choose the district scope first. School project areas are not reused.

The capacity ledger is a protected migration-time shadow table with `ledger_ready=false` enforced by a check constraint. It is seeded only from existing valid dated assignments at migration time and cannot be enabled or mutated by the application backend in this phase. A separate bounded RPC reads live capacity from orders and reports incomplete facts rather than guessing dates, quantities, or cities. Existing assignments remain the only operational truth until reconciliation and every assignment writer are integrated in the atomic-capacity phase.

### Assignment geography boundary

`edge-api/src/services/assignmentGeographyService.js` resolves assignment geography from the active `operational_cities` catalog. Its compatibility vocabulary maps provider spellings and legacy coverage keys to existing canonical codes; it never creates cities or rewrites provider fields. `readAssignmentGeographyContext(database)` reads the active catalog and policy snapshot for the future policy engine. The guarded policy preview workflow consumes this boundary; it is not wired into the legacy assignment runner. Region coverage keys are explicitly distinguished from city identities, without changing existing regional coverage behavior.

### Pure assignment policy decision and preview

`assignmentPolicyEngine.js` and `assignmentCapacityService.js` implement the inactive policy decision boundary. The engine consumes server-owned policy and live-capacity snapshots plus verified canonical manager coverage facts. It applies district-before-city policy selection, hard area/global order and device limits, optional Excel preference/match-only behavior, and deterministic balanced/priority selection. A bounded batch preview projects preceding decisions into copied loads. It neither reserves capacity nor changes existing assignment routes. Atomic commit and migration of existing callers remain prerequisites to activation.

### Inactive atomic assignment preview commit

The policy preview commit RPC adds ten-minute, actor-owned, version/fingerprint-bound previews and replay-safe results. It revalidates live policy, identity, explicit city coverage and area/global daily capacity, then calls the existing assignment batch RPC for transactional audit/notification/outbox writes. Initial correctness uses a bounded coarse service_orders write lock under READ COMMITTED, not the stale shadow ledger. Existing entry points are unchanged and still require integration before enabling the new engine; old standalone writers do not acquire new policy-limit checks merely because this RPC exists. See `docs/audits/2026-10-31-assignment-atomic-commit.md` for limitations.

### Guarded policy workflow routes and shared coverage

`assignmentPolicyWorkflowService.js` orchestrates server-owned catalogs, policy versions, candidate cursors, canonical manager facts, the pure engine, persisted previews, atomic commit and post-commit outbox dispatch. New HTTP routes use the standard security gateway and admin/operations-manager authorization, reject actor/candidate injection, and remain disabled by explicit HTTP/write flags in both Worker environments. Legacy intake/delegation/sync paths remain independent and must be guarded or migrated before write activation.

The database coverage resolver is shared by manager-fact reads and commit, including an explicit compatibility table for existing regional coverage groups. This preserves their old membership without assigning regional-manager priority or treating broad legacy groups as administrative regions. Preview creation and commit bind a manager/code-context fingerprint, invalidating stale Excel mappings as well as changed manager facts.

### Opt-in guard for every legacy order writer

`20261031011449_assignment_legacy_writer_guard.sql` adds a disabled-by-default database guard around service_orders INSERT/UPDATE/DELETE, with transition-table checks of final global/area daily consumption. It covers legacy manual, Excel, provider/import and reschedule/quantity mutations without relying on every Worker caller to invoke the pure engine. Completed work remains consumed, cancellation/unassignment frees usage, and decreases/metadata edits may proceed under an existing overload. Hierarchy changes with non-canceled work require review instead of silently moving capacity ownership.

Guard activation is admin-only, versioned, audited, serialized with order writes and blocked by incomplete assignment facts. New policy commit requires this database guard as well as the Worker flags. Initial correctness uses coarse locks and NOWAIT conflict/retry behavior; no throughput readiness is claimed. Legacy selection/conflict handling, full-schema Staging verification and UI work remain separate from the database quota guarantee.

Zamil closure-date synchronization uses the shared `assignmentWriteConflict.js` classifier. A rejected schedule update stops the closure path before provider mutation and records a required audit event; it never substitutes the stored date to continue closure after a known conflict. `writeAuditLog` supports an opt-in server-side `required` event flag that propagates persistence failure. Existing best-effort audit callers retain their behavior. No new persistence boundary or remote activation is introduced by this change.

The existing automatic-assignment HTTP action selects the shared policy workflow only under the explicit policy HTTP flag. Preview and automatic execution share planning code; commit and the automatic action share the atomic commit/outbox path. The legacy Excel rematch is blocked in that mode, and VPS execution uses explicit delegation and the durable scheduler described below. Both policy flags remain false by default; explicit configuration and operational checks still gate activation.

Policy-mode Excel and desktop intake now separate source persistence from automatic assignment. New orders are inserted unassigned; the shared internal intake seam loads the stored row and, in the reactive candidate, enqueues a delegation-version-fenced wake rather than committing under the uploader identity. The durable runner selects server-owned pending candidates and revalidates identity, policy and capacity at atomic commit. Assignment-only reviews are required audit records independent of import success. New city codes are resolved from active catalog facts before insertion; existing missing codes are not silently repaired. The independent Android writer follows the policy-mode contract below; explicit scheduler account configuration and operational validation remain required before activation.

The independent Android synchronization writer now follows the shared persisted-order policy intake seam when policy mode is enabled. It omits technician_id from source updates, resolves new/explicitly changed cities on the server, validates task-day/device facts before defaults, and treats code/name data as optional policy hints. Source persistence and atomic assignment remain separate transactions; response items distinguish assignment uncertainty from source failure. Explicit scheduler account configuration and operational rollout checks remain outstanding.

Automation identity now has a separate database delegation foundation, with an explicit existing account, expiry, version and immutable change history. Automation-owned previews bind to that version, and the ordinary atomic commit rechecks it so a revoked delegation cannot be bypassed by another commit entry point. Human workflow ownership remains distinct. No account is provisioned or selected; the later durable scheduler uses this delegation only when explicitly configured and enabled.

### Durable policy scheduler

`assignmentAutomationService.js` owns policy-mode orchestration for the existing VPS action. It authenticates the automation token, checks both exact opt-in flags, accepts only a bounded trigger, claims SQL-owned scope/identity/lease, then reuses a prepared page or invokes the shared policy workflow planner without creating a human preview. The runner prepares and commits one page through named adapter methods; it never synthesizes an administrative actor or uses settings JSON as a lock/cursor. Private lease tokens and manager fingerprints stay within backend calls.

The database serializes claims, fences old owners inside the assignment transaction, and journals page decisions/results and cursor advancement atomically with assignment/audit/outbox effects. Both review-only and assignment-bearing pages are recoverable and idempotent, including concurrent retries after an orders-lock wait. A run may remain partial; the next external invocation continues its stored scope before completion cadence applies. Required outbox rows are transactional; queue dispatch follows commit and can remain pending independently. The external VPS runner still has local request cadence and must be verified during legacy cleanup and Staging rollout.

All scheduler tables/functions remain backend-only; defaults remain disabled, no real delegate is configured, and no configuration/activation HTTP route is added. Local tests and dry-run are separate from full-schema Staging parity, advisors, smoke/concurrency/load evidence and owner-approved activation.

### Assignment policy draft lifecycle

The assignment policy editor reports dirty state to its workspace. Switching assignment-section tabs asks for discard confirmation before removing a dirty editor; declining keeps its fields intact. An assignment workspace refresh retains its mounted editor when a snapshot or dirty policy draft exists, including viewport page-size changes after an initial workspace read failure; initial loading without either still shows the loading shell. Browser unload and explicit editor cancellation retain their existing warnings. This UI behavior does not save a policy or trigger assignment.


Canonical service-order geography is enforced at persistence by the ordered canonical-city migration, rather than depending on the assignment feature flag or individual intake clients. Exact active catalog resolution fills missing city_code values; unresolved names stay available for review without guessing. Existing explicit code/name conflicts remain assignment rejections. Historical metadata repair is a separate backend maintenance command with bounded scope, optimistic versions, operation replay, the closed assignment guard and atomic audit. Its implementation does not activate policies or change assignments.

Technician order-list results belong to a specific submitted query and normalized route/day scope. Switching scope hides previous rows, pagination and selections during loading or failure; retrying the same scope can retain its last successful results. Late responses are fenced by generation. The workspace tags its local editable payload with that ownership so it cannot redisplay another day’s rows under a new title.


## Reactive assignment candidate — 2026-11-06

The next candidate adds `assignmentAutomationQueueService.js` behind `ASSIGNMENT_POLICY_QUEUE_ENABLED` (false by default in both configurations). Worker Excel/desktop/Android intake now reports `action=queued` after source persistence; this is not a completed assignment and does not increment assigned counts. Disabled/unavailable queues produce audited assignment review without turning source persistence into failure. The queue payload contains only `type=assignmentAutomationWake`, `trigger=interval|new_orders`, and a delegation version; it contains no credentials, caller identity, manager choice or order data. Existing authenticated VPS HTTP calls remain compatible and use the same durable runner directly. No public internal-execution route or forged HTTP token was added.

The queue consumer and five-minute cron enqueue path share enabled/settings/delegation checks. Delayed or old-version wakes are acknowledged without assignment; infrastructure failures, contention, cooldown and partial pages retry deliberately. SQL leases and atomic page results remain the source of deduplication, continuation, cap validation, audit and push-outbox effects. The first minute after a completed run may be coalesced by the existing new-order cooldown; this is prompt queued work, not a guaranteed zero-latency SLA. If publication fails, periodic recovery rescans pending orders. The cron runs every five minutes in Production configuration; activation must explicitly set `automationIntervalMinutes=5`, enable `runOnNewOrders`, and enable the queue flag after validation. Stage bootstrap cron remains empty outside an exclusive rehearsal.

Migration `20261106120948_assignment_reactive_automation_fence.sql` adds backend-only, invoker-rights `claim_assignment_automation_wake(text,integer)`: a delegation-version mismatch rolls back the claim atomically. It also strengthens the existing run assertion so disabling new-order automation rejects already-prepared new-order pages at commit. It activates no policy, changes no operational limit, and provisions no database scheduler or account. The original nine migration files remain unchanged. Production applied these two reviewed forward migrations on 2026-11-06 under explicit owner approval; the original nine migration hashes and all prior history were preserved.

Migration `20261106122558_assignment_revoked_intake_run_recovery.sql` is a forward follow-up: when immediate intake is disabled mid-cycle, the next claim fails that intake cycle and clears its lease so periodic recovery is not stuck resuming a forbidden page. It preserves the original claim lock order, existing cadence and backend-only grants. The reactive candidate therefore adds two forward migrations to the nine-migration Production baseline; applied history is not edited.


Production release evidence (2026-11-06): API version `890ed04d-ddbc-451d-9b80-37ac6b7a0bfd` enables the tested reactive queue, `runOnNewOrders=true` and `automationIntervalMinutes=5`, preserving the five-city policy version 11 and existing limits. Delegation expiry remains `2026-11-06T21:00:00Z`; deployment does not extend it. Existing frontend version `12781259-d58c-4d05-8dc8-fecc40354522` includes the reviewed closure monitor, technician workspaces and operational guide; all 13 served build assets matched the saved Production build. These are dated release facts, not source defaults. See `docs/handoffs/2026-11-06-assignment-reactive-production-release.md` for rollback, live checks and limits.

Owner-approved Production extension at 2026-11-06T12:57:19Z supersedes the earlier expiry: delegation version 2 expires at `2026-11-07T21:00:00Z` (00:00 start of 8 November, Asia/Riyadh), and the same five active city policies are valid through 7 November, policy version 16. Manager caps, priority, disabled Excel mode, five-minute cadence and published runtime versions are unchanged. No automatic renewal. See `docs/handoffs/2026-11-06-assignment-production-extension.md`.


Security hardening candidate (local only, 2026-11-06): the API adds a separate ingress IP rate-limit binding before credential-derived limits, preserving individual office-session budgets while bounding token rotation. Business summary authorization moved into the focused operations read service. Production has not received this candidate. Public attachment-storage migration and session/secret hardening remain separate work; see `docs/security/2026-11-06-security-hardening-phase-1.md`.

Local phase-A acceptance follow-up (2026-11-13, not deployed): explicit internal orders use
the current saved local appointment in task-date mapping, dated queries, UI/exports and
exact workspace summaries. Historical `Installation date:` notes remain source evidence
but no longer override an internal reschedule. Provider orders retain their source-date
precedence and local-date-edit prohibition. Summary parity on an existing database requires
the separate forward migration `20261113162751_manual_order_task_date_ownership.sql`.

Local phase-B runner follow-up (2026-11-14, not deployed): the SQL runner's date normalization
rejects source-created/fallback/unknown dates as appointments and does not substitute the
clock or order creation date. Missing appointments persist as SQL NULL, while an already
known date survives an incomplete source snapshot. The operational runner writes through
`zamil-import-persistence.mjs`; the provider-sync HTTP route is a separate intake path and
cannot stand in for verifying the running SQL writer. Row locks/CAS prevent concurrent
lost writes; they do not establish chronological source revisions for delayed snapshots.
Read-only VPS inspection found a different deployed policy that still retains local dates
for assigned orders. Applying the owner-approved source-date policy requires a separately
approved, versioned runner rollout; no such remote change occurred in this phase.

### Local B4 safety boundary (not deployed)

Archived Zamil imports restore an immutable full snapshot only through a fresh captured source transaction. Owner reference corrections share that capture fence and the existing authorization/control journal. Historical terminal dates remain immutable; missing legacy archive evidence goes to review. Archiving with dependent rows (including an order's automatic notification) is refused pending a complete relationship-preserving design. Stale owner commands are rejected before any provider read. Activation order (local B6 evidence): stop the deployed VPS runner first (after migration it can no longer write but keeps fetching and queuing uncaptured jobs that block captured cycles), apply the migrations, deploy the Worker, then start the captured runner. The previous Worker remains closure-compatible with the new schema and fails closed for Zamil ingest, so it is a valid Worker rollback target while the schema stays. Existing archive/restore UI controls remain disabled. Local synthetic backup restoration does not authorize remote migrations or establish Production recovery readiness.

Local B10 (2026-11-14): cookie-authenticated browser writes must come from an allowed origin (`securityGateway.isCrossSiteCookieWrite`, enforced in `workerFetch.js`); additional works and the accountant role are part of the Staging package; Production keeps them off pending a separate decision.

## Operational archive — local B11 (not deployed)

The owner-approved archive purpose is operational hiding of ordinary terminal orders, preserving every relationship in place. A single audited owner command changes archive metadata and control version, without changing the order identity, status, source appointment or completion evidence. Lists, totals and current operational analytics use the same visible set; saved historical snapshots remain fixed. Authorized detail links and source identity lookup continue to resolve the same row. A fresh Zamil observation may update provider history but cannot unhide or reopen the order.

Only the owner/admin workspace exposes the archived list and archive/restore controls. Legacy moved archives keep their separate restoration/review contract; no incomplete historical archive is fabricated. Earlier local B4/B7 statements that all archive controls remain disabled describe the earlier state and are superseded for this in-place lifecycle only. No remote environment or Android has changed.

### Local C1 project foundations (not deployed)

Project creation and geography, real-XLSX school imports, source-version fencing, retained absent-school quantities and linked uploader/customer boundaries now have local HTTP evidence. Browser evidence includes owner import and uploader preview-only behavior. Geography domain version conflicts use PT409 rather than the engine serialization-retry code; no engine errors, authorization rules or underlying workflow are suppressed. This establishes the tested foundations, not every planning/execution path. The owner accepted the project module functionally on 2026-11-14; technical and deployment evidence remains separately recorded. Android stays deferred.


### Local C2 report export contract, 2026-11-14

The daily-report projection is also the export/snapshot input, so it must retain explicit export fields instead of only card fields. The backend uses an allowlist, preserving original scheduling fields and closure policy without exposing an entire order object. Excel receives textual smart addresses; Arabic/English suspended and delayed states are labelled. Customer-service source is labelled as manual customer service. Existing stored snapshots remain immutable; absent historical fields are not fabricated. Daily SLA risk matches the existing analytics predicate, separately from confirmed exceedance issues. No remote deployment or schema change is included.

Weekly and monthly performance (`GET /api/operations/performance-periods`) is a read model over the immutable end-of-day snapshots, not a second scoring engine. `edge-api/src/services/performancePeriods.js` is pure: it takes the latest snapshot per date (read uncapped by `listPerformancePeriodSnapshots` in the Supabase adapter), sums each component's numerator and denominator across the period, and weighs the result with the helpers exported by `dailyPerformanceEngine.js` (`redistributeComponentWeights`, `weightedComponentScore`), so a one-day period reproduces the daily score exactly. Unclosed days are gaps, never recalculated; days of an older policy version are listed apart. Day-close punctuality reuses `dailyDayClose.js` over the period. No schema change.

Return deadlines are compared as calendar dates; live countdowns use Asia/Riyadh and historical report exports use the report period date. This avoids UTC-midnight rounding and historical output drifting with export time.


### Local weekly export completeness (2026-11-14)

Weekly UI and exports share the selected multi-value filters. Exports start from the first cursor and traverse all matching pages within their configured bound; hitting that bound or a broken/looping cursor fails the export before any file download instead of returning partial rows. Range metadata is carried separately from the original appointment dates (`fileDate`, optional `fileDateTo`, period label and filename period). Return age is evaluated at period end for range exports. This is local frontend work only; other dispatch/warehouse export walkers still require their own runtime acceptance.


### Local export collection boundary, 2026-11-14

`frontend/src/utils/orderExportPages.js` collects an entire bounded export before file generation. Operations cursor traversal and technician numbered traversal share completeness checks and translated failures. Technician reads retain their1000-row merge window; exports refuse an ambiguous full final window rather than labelling it complete. This is a conservative UI guard, not increased API capacity or an atomic database snapshot. Concurrently changing data can require a fresh retry/filter. Dispatch/warehouse metadata follows the submitted query; receipt instants are labelled explicitly in Riyadh time. No server/DB/Android change.

Selectable table PDF output retains safe HTTP/HTTPS anchor annotations so a printed map label remains usable as a link in the digital PDF. Unsafe non-web schemes are omitted; file generation does not call the target.


### C4 local acceptance, 2026-11-15

Order conversations retain a bounded latest200 window selected in reverse index order and returned chronologically; stored history is never deleted by reads. The UI labels the bound. Actor identity remains server-derived, team scope remains enforced before reads/writes, and message/audit persistence stays in the existing atomic command. Homepage persistence now emits the existing modern version4 rather than a legacy version that readHomeSettings discards. No route, schema, environment configuration or Android change is included. Customer portal/report owner signoff is recorded separately from unperformed technical/remote checks.

## Internal notes and durable delivery — C5 local candidate

The supported Supabase path commits note, audit, inbox and delivery intents together, then attempts queue dispatch without changing the committed note result on transport failure. Existing leases and terminal-status checks prevent a duplicate queue delivery from sending twice; transient failure remains retryable. A direct queued delivery now also refuses an intent older than24 hours before contacting providers, even if the scheduled expiry scanner has not run. This requires claim_assignment_push_outbox to return createdAt, a contract to verify during remote preflight.

Current mixed-channel semantics remain: acceptance by at least one Web Push/FCM provider marks the intent delivered even if another channel fails. It does not retry the failed channel independently. “Delivered” therefore proves provider acceptance, not every device or physical receipt. Real provider/device delivery, remote advisors, concurrency/load acceptance and deployment remain separate gates. Inbox/Web Push links use actual role-specific order detail routes; FCM/Android integration is unchanged.

## External communications acceptance status — C6 local review

WhatsApp Cloud API remains unconnected and unaccepted for external activation. The C6 local review exposed replay, timestamp, order-scoping, status-ordering and business-phone gaps; C7 below records their local corrections. Account provisioning, an approved template, scoped backend credentials, a chosen-environment callback and authorized receipt evidence remain later steps. No provider settings were changed.

Email routing uses the Worker's email event, not an order-email delivery engine. No usable forward or alert path now causes explicit rejection. SEND_EMAIL.send must be callable for an alert-only route to count as configured. Local synthetic forwarding tests cannot prove verified destinations, MX/SPF/DKIM/DMARC, provider routing or actual receipt. Historical DNS/provider observations have not been refreshed in this phase.

## WhatsApp C7 safety boundary — local only

The five C6 replay/time/order-scope/status-ordering/business-phone findings are corrected locally using named Supabase persistence methods and transactional event receipts, scoped reads and verified reply linkage. No client, route or workspace permission is expanded. An incoming phone match is insufficient to infer an order; unlinked inbound is stored without exposing it through an arbitrary order's chat. Version0 history is preserved for explicit review. Legacy D1 is not supported for these revised WhatsApp operations.

Upgrade and fresh164-file schemas are both tested; local real Postgres/PostgREST, actual Worker entry HTTP requests, synthetic signed callbacks and fake outbound provider responses prove the stated contracts. No browser, account provisioning, real provider call, device receipt, remote advisor or load result is implied. C8 below adds a durable local attempt/recovery contract and the operations workflow; physical provider/remote acceptance remains a separate gate. Android and Production stay outside this phase.

## WhatsApp C8 recovery boundary — local only

The external provider call cannot share a PostgreSQL transaction. Instead, durable claim precedes one call; network ambiguity never causes a lease replay/new call. A trusted server-received provider identity can restore accepted persistence/audit, while truly unknown outcomes remain held. This gives local retry safety under the tested failures, not a provider exactly-once or physical-delivery guarantee. Callback correlation is not guessed from customer phone/text/time.

The shared send workflow replaces both handlers' stale read/replace audit code with an atomic append, and a dedicated service handles scoped attempts and manual triage. New frontend routes reuse securityGateway/auth; only admin/operations can triage, and the existing technician send scope stays assignment-based. The previously unmounted WhatsApp panel is now reachable on authorized order-detail views. Stable client metadata contains no message body or token; async scope/generation checks prevent old responses overwriting a different order. No provider provisioning, Cron/Queue resource, Android integration or remote rollout was performed.


### Complaint assignment ownership (owner decision, 2026-11-15)

Technician assignment and field visits belong to the linked service order; the complaint tracks handling only.
Create or select the service order before registering a complaint that needs a visit, and use `linkedOrderId` at intake.
The creation RPC checks customer identity and supplies the canonical order reference. Complaint transitions neither
assign technicians nor change the linked order status, dates, or assignment. Operations/customer service/admin retain
complaint processing and closure; the assigned regional manager follows the queue only. Historical
`assigned_to_technician`/`technician` identifiers describe complaint tracking stages, not a dispatch command.
The legacy complaint technician field is retained for migrated records and is not a new assignment workflow.


### Engagement replay and queue consistency (R03, local)

The customer-contact dialog snapshots each unchanged interaction command, including occurrence time and key, for
network-response-loss replay. A replay may recover an already committed transaction without another interaction or
next task. Opening a contact link remains separate from saving an outcome. The workspace loads bounded cursor pages,
deduplicates IDs and guards asynchronous reads/materialization against a newer scope/filter. Database cursor precision
is retained end-to-end. Explicit stale follow-up conflicts use PT409 while keeping the existing domain error and
transaction rollback semantics. No direct React database access or new public route was added.


R03 also closes the residual bulk-data route: `GET /api/operations/dashboard` now returns403 for the
customer-service workspace before reading any team or summary data. Existing admin, operations-manager and
Excel-uploader behavior is retained. The handler lives in `operationsReadService`; customer service continues to use
its dedicated engagement/customer-file reads and catalog-only intake reference data. This is a local correction,
not a statement about the currently deployed environment.

## Additional works accounting phase 1 (Worker routes behind flags)

State: phase 1 is delivered in PRs 1-7 (database layer in migrations `20261209*`, Worker routes, finance screens, accountant alerts, follow-up reads, Staging E2E fixtures and specs). Every flag stays `"false"` in Production; the Staging flip and each Production step need the owner's approval (`docs/AW_FINANCE_CUTOVER_RUNBOOK.md`). This section describes the Worker side. The ordered Staging enablement and Production cut-over steps, with rollback, are in `docs/AW_FINANCE_CUTOVER_RUNBOOK.md`. The route list, bodies and error codes are in API.md ("Additional works accounting phase 1"); a test fails when a route defined in `routeMatcher.js` is not documented there. The November additional-works service (`additionalWorksService.js`) and its tables are unchanged and remain readable.

### Layers

- Database: v2 tables (`aw_requests`, `aw_request_lines`, pricing decisions, company approvals, execution reports, quantity corrections, external invoices, events, command log) and finance tables (customer accounts and branches, bank transactions, receipts, allocations, refunds, contractor custody, remittances, payables, payout batches, receivables and offsets, files, settings, supplier profile). Every command is a `security invoker` RPC executed by `service_role` only; it locks the request, re-checks actor role and scope, applies the money rules and writes an idempotency record in one transaction. Reads are separate RPCs.
- Worker adapters: `awV2` and `finance` groups in `supabaseAdapter.js`, one function per RPC with a fixed parameter list (a contract test compares them to the SQL).
- Worker services (`edge-api/src/services/`): `awV2Common.js` (flags, role gate, bounded JSON, idempotency header, canonical fingerprint, error classification), `awV2Normalizers.js`, `awV2TechnicianRoutes.js`, `awV2AccountingRoutes.js`, `financeRoutes.js`, `awFinanceReports.js` (XLSX), `awV2Receipt.js` (receipt PDF), composed by `awV2Service.js` and wired through `routeHandlers.js` and `applicationService.js`. `awMoney.js` supplies the money and quantity string patterns (and a reference of the SQL rules used by tests); the Worker never computes an amount, it forwards strings.
- Browser code never touches these tables. Money crosses every boundary as an exact decimal string.

### Three independent money records

Customer receipt (money the customer paid, held by the contractor or received by the company), contractor remittance (custody the contractor passes to the company) and company payout (what the company pays the contractor, in batches) are separate records with their own state, bank-line matching and audit events. An external invoice or credit note is a reference to a document issued elsewhere; RentIT issues no tax document in phase 1, and the payment receipt PDF says so.

### Roles

The accountant writes every command. Admin is read-only except a full cancel, and the system owner (an admin with the system-owner grant) additionally confirms payout transfers and alone saves the supplier profile and finance settings. Operations manager sees only the per-order summary. Technicians reach only `/api/technician/` v2 routes within their team scope. The Worker re-checks the exact role after `requireRoles`, because that helper also admits admin to operations-manager routes; actor-less SQL reads (queue counts, order summary, finance lists and reports) rely on this Worker check, and SQL re-checks the actor for every command and scoped read.

### Flags

Four independent flags, all `"false"` in Production and Staging `wrangler.toml` until the owner approves each step (the Staging flip and the Production steps are in `docs/AW_FINANCE_CUTOVER_RUNBOOK.md`):

- `AW_V2_HTTP_ENABLED`: request routes (`503 AW_V2_DISABLED` when off).
- `AW_V2_WRITES_ENABLED`: request mutations (`503 AW_V2_WRITES_DISABLED`); also the November cutover switch below.
- `FINANCE_HTTP_ENABLED`: finance, report, file, supplier-profile and settings routes (`503 FINANCE_DISABLED`).
- `FINANCE_WRITES_ENABLED`: finance mutations (`503 FINANCE_WRITES_DISABLED`); the refund-proof upload needs both write flags.

Daftra client matching routes (`/api/accounting/daftra/*`, `daftraRoutes.js`, area `daftra` in `awV2Common.js`) need `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED` and `DAFTRA_SYNC_ENABLED` (`503 DAFTRA_DISABLED`); their commands need `FINANCE_WRITES_ENABLED`. The Daftra connection is the Worker secret `DAFTRA_API_KEY` and the variable `DAFTRA_SUBDOMAIN`. None of the three is in `wrangler.toml` (a test keeps them out); `GET /api/aw/status` reports the switch as `daftraSync`. Daftra stays the invoice and ZATCA issuer: D1 only sends `GET /api2/clients.json` (`daftraClients.js`) and never writes to Daftra.

Installation accounting routes (`/api/accounting/installations/*`, `installationRoutes.js`, area `installation` in `awV2Common.js`) need `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED` and a fifth switch, `INSTALLATION_HTTP_ENABLED` (`503 INSTALLATION_DISABLED`), and their commands need `FINANCE_WRITES_ENABLED`. `INSTALLATION_HTTP_ENABLED` is absent from `wrangler.toml` (owner decision 2026-12-16; a test keeps it out) and is reported by `GET /api/aw/status` as `installationHttp`. Creating a price rule there starts one `inst_capture_accruals` in `ctx.waitUntil` only when `INSTALLATION_ACCRUALS_ENABLED` is `"true"`; the route never turns capture on.

Zamil copper claim routes (`copperRoutes.js`, area `copper` in `awV2Common.js`; API.md, "Zamil copper claims (copper A)") need the four installation switches plus `INSTALLATION_COPPER_ENABLED` (`503 INSTALLATION_COPPER_DISABLED`); it is a Cloudflare secret or variable per environment, off by default, absent from `wrangler.toml` (a test keeps it out) and reported by `GET /api/aw/status` as `installationCopper`. The technician route validates the receipt, runs the read-only SQL preflight, and only then stores the file in R2 and attaches it (`copper_receipt`); its upload uses the `customerUpload` rate limit, as the other uploads do. A copper reimbursement enters the contractor settlement as an addition, so a settlement net is now pay + additions - deductions and the paid totals include copper; a settlement may have no pay lines.

`npm run staging:gate` fails if the four differ in Production (`aw_finance_flags_together_in_production`; all four are `"true"` there since 2026-12-12) or not declared in Staging (`aw_finance_flags_declared_in_staging`). `GET /api/aw/status` reports the four flags and whether the caller is the system owner so the frontend renders v2 screens only when the Worker serves them.

### November read-only cutover

The cutover is `AW_V2_WRITES_ENABLED` itself (owner-approved, no extra flag). While it is `"false"` the November additional-works writes behave as before. When it is `"true"`, every November write except the shared catalog save is refused with `409 ADDITIONAL_WORKS_LEGACY_READ_ONLY` and November data stays readable; there is no automatic migration of November requests. Enabling it in any environment needs separate owner approval; it is on in Staging (2026-12-11) and Production (2026-12-12).

Independently of every flag, deploying this Worker changes the November provisional-receipt and final-certificate PDFs: the external-invoice notice appears on them as soon as the Worker is deployed, in Production too. State this in the pull request and the Production release note.

### Error and conflict handling

Database failures are classified in `awV2Common.failure()`: a deliberate `AW_`/`FIN_` code keeps its mapped status; `55P03`, `40P01` and `40001` (which PostgREST returns as HTTP 500) become `409 AW_REQUEST_BUSY`; a `PT409` or unique/foreign-key violation without a code becomes `409 AW_CONFLICT`; SQLSTATE class `22` and `23514` become `400 AW_PAYLOAD_INVALID` (bad input, not retryable; no message text is trusted); anything else is a logged `503 AW_V2_UNAVAILABLE`. Request-scoped commands return the current request row with a version or state conflict; finance-entity commands do not (documented deviation, the client re-lists).

### Uploads and exports

Refund proofs (technician) and evidence files (accountant) are validated completely, then stored in private R2 under a deterministic key and registered through `fin_attach_file`; both use the `customerUpload` rate-limit policy. The five `.xlsx` report routes use the `excel` policy, build workbooks of text cells only, and refuse above 5000 rows rather than truncate. `/api/aw/status` sits outside `/api/technician/`, so it is not reachable bearer-only from the Android gateway; web clients reach it through the frontend proxy.

### Scheduled accounting work

Source: `edge-api/src/services/awFinanceAlerts.js`, `awFinanceFileCleanup.js`, `monitoringAlertService.js`. All of it runs inside the monitoring-alert cron (`2-59/10 * * * *`, the same expression in the default and Staging `wrangler.toml` `crons`) and nowhere else. The scheduled handler does nothing for this work unless `AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED` and `FINANCE_HTTP_ENABLED` are all `"true"`; with any of them off nothing is read, prepared or called, so Production behaviour is unchanged. The work runs in `ctx.waitUntil` and never rejects.

- Every firing (every 10 minutes): `fin_claim_accountant_alerts` with a limit of 50, which writes the accountant notifications (DATABASE.md, alerts migration `20261209110000`). With no active accountant it claims nothing (so the items alert once an accountant exists) and the Worker logs the warning `AW finance alerts: no active accountant` with counts only. A firing that claimed anything, and every 03:02 firing, logs one `AW finance alerts` line with counts and status words only (`claimed`, `notified`, `skipped`, `invariants`, `files`).
- Once a day, in the 03:02 Riyadh firing (the only firing of `2-59/10` inside 03:00-03:09 Riyadh): the ledger invariants read (`fin_read_invariants`; a failure is logged with row ids only), then the R2 orphan cleanup.
- Orphan cleanup also needs `FINANCE_FILE_CLEANUP_ENABLED` set to exactly `"true"`. It is off by default and is deliberately absent from `wrangler.toml`; the owner sets it as a Worker variable. Deleting an R2 object cannot be undone, so every doubt keeps the file. Only keys of the exact stored shape under `finance/` that are older than 24 hours are candidates, and `fin_read_known_file_keys` is asked about each one: a key with a `finance_files` row is never deleted, and any error or odd answer from that read deletes nothing. A ratio brake stops the run when more than 20% of the checked keys are unknown to SQL and there are more than 10 of them (a mass deletion looks like a fault, not like orphans). Each object is read again with `head` right before its delete and skipped if it vanished or its etag or upload time changed. Caps per run: 400 `head` calls and 200 deletes; the listing stops after 10 pages of 1000 and the log then says `truncated: true`. The first R2 error ends the run. Database rows are never touched, and logs hold counts only.
- Keep the cleanup off during any database restore: while `finance_files` is missing rows, every object looks orphaned. The ratio brake is a second guard, not a substitute.
- Accepted edge case: a retry of the same upload (same user, idempotency key and bytes) more than 24 hours after a failed attach rewrites the same key, and if that lands between the `head` and the delete the retried file is lost.
- There is no catch-up. If the 03:02 firing is dropped (a failed or skipped invocation), the invariants and cleanup simply wait for the next night; the 10-minute alert claims are unaffected.
- Installation accrual capture (`installationAccrualCapture.js`) also runs on every firing of this cron, but under its own switch: `INSTALLATION_ACCRUALS_ENABLED` set to exactly `"true"` (absent from `wrangler.toml`; the owner sets it), independent of the three flags above. It calls `inst_capture_accruals` with a limit of 500 (DATABASE.md, "Installation pricing and accruals") and, when that succeeded, `inst_prepare_claim_drafts`, which opens claim statement drafts for completed cycles and never issues one (DATABASE.md, "Installation claim statements"). After the drafts it calls `inst_auto_match_collections` with a limit of 200, a no-op unless the accountant turned automatic matching on (DATABASE.md, "Installation proof of collection"). Last it calls `inst_prepare_settlement_drafts`, which suggests deductions for paid pay that was reversed and opens contractor settlement drafts for completed cycles; it never reserves or pays (DATABASE.md, "Installation contractor settlements"). Counts are kept per step, so a failure in a later step still reports the earlier counts. It logs counts only, skips `55P03`/`40P01`, logs other errors by SQLSTATE only, and never rejects.
- Zamil sync stale alert (`zamilSyncStaleAlert.js`) also runs on every firing of this cron, under its own switch `SYNC_STALE_ALERT_ENABLED` set to exactly `"true"` (`"false"` in the Staging `wrangler.toml`, absent from the default section). It reads the newest `completed` zamil row of `sync_runs` (read-only). When that run is older than 30 minutes, or there is none, it emails `OPS_ALERT_EMAIL_TO` through the `OPS_ALERT_EMAIL` `send_email` binding (sender `OPS_ALERT_EMAIL_FROM`) and notifies admins in the app; it repeats at most once an hour and sends one "resumed" notice when runs return. Its state is one KV key (`monitoring:zamil-stale:state`). A database read failure sends nothing, because the counter alert covers database errors. If both channels fail, the state is not saved, so the next firing retries. The counter-based alert above cannot catch a stopped runner, because a stopped runner records no failures (the 2026-12-29 VPS outage). The destination address must be verified in Cloudflare Email Routing before the binding can send. On the same firing and switch, a second check reads the newest completed Full audit: a whole-export `full` run, or the final window of a windowed sweep (`metadata_json.sweep.final`). When it is older than 26 hours, or there is none, it alerts on the same two channels, repeats at most every 6 hours and sends one notice when a Full audit completes again (KV key `monitoring:zamil-full-overdue:state`). Smart runs can succeed while every Full audit fails, as happened from 2026-11-27 to 2027-01-02 without any alert.
- Lock timeout (`55P03`) and deadlock (`40P01`) on the claim are skipped and retried by the next firing. Database errors are logged by SQLSTATE only, never message text, because some messages echo user input.
- The Daftra client pull (`daftraClientSync.js`) runs on this cron once in each 6-hour Riyadh window (the firings at 00:02, 06:02, 12:02 and 18:02), only when `DAFTRA_SYNC_ENABLED` is exactly `"true"` and the key and subdomain are set. It opens a run, reads every page (100 clients a page, at most 50 pages), ingests each page, closes the run as complete only when the last page was reached, then applies the matching rules. A run already open is skipped. Logs carry counts and codes only, never names, VAT numbers or the key. The accountant's «جلب الآن» (`POST /api/accounting/daftra/pull`) opens the run in the request and reads Daftra in `ctx.waitUntil`.
- The Daftra outbox (billing identity, `daftraOutboxRunner.js`) runs on this cron only when the Worker secret `DAFTRA_WRITES_ENABLED` is exactly `"true"`, the Worker secret `DAFTRA_WRITE_ACCOUNT_IDS` names the customer accounts that may be written (`*` for all; absent or malformed means none), and Daftra sync is on and configured: one job at a time, at most 5 per firing. Each job reads the Daftra record, compares it with the stored `before`, writes the full record and reads it back to verify. Logs carry ids and codes only.
- The daily Daftra identity check (`daftraIdentityCheck.js`) runs in the 04:02 Riyadh firing of this cron when Daftra sync is on and configured. For up to 20 accounts written through the outbox, it reads the client from Daftra (`GET` only) and compares it with what was written. The result goes to `daftra_identity_checks`, and a new drift alerts the accountants through the accountant alert sweep. It never writes to Daftra.

Frontend shared helpers for the finance screens (`frontend/src/components/awFinance/` and `frontend/src/utils/`): `useFinanceCommand` (wraps `useAwCommand` with a per-owner lock, so a retry-kind failure keeps the frozen `{Idempotency-Key, body}` and the panel in place until its own input changes or it succeeds), `useUncertainEdit` (re-read and warning after an uncertain failure, used by the credit refund, the installation offset, bank-line recording and the two owner settings forms) and `utils/riyadhDate.js` (`riyadhDate(instant)` and `riyadhToday()`, the single Asia/Riyadh calendar-date helper).

### Finance frontend routes

Source: `frontend/src/App.js`, `pages/FinanceWorkspace.jsx`, `pages/FinanceSettingsPage.jsx`, `components/awFinance/`, `utils/workspaceNavigation.js`. The screen-to-Worker-route table is in API.md ("Screens and the Worker routes they call").

| Route | Roles | Screen |
|---|---|---|
| `/accountant/requests` | accountant | request queues (`FinanceWorkspace view="requests"`) |
| `/accountant/requests/:requestId` | accountant | request file (`view="request"`) |
| `/accountant/customers` | accountant | customer accounts, branches, statements |
| `/accountant/bank` | accountant | bank lines, remittance matching, allocations |
| `/accountant/contractors` | accountant | contractor settlement: ready payables, batches, receivables, refunds |
| `/accountant/reports` | accountant | finance reports and `.xlsx` exports |
| `/admin/accounting` and `/admin/accounting/additional-works` | admin | the existing November `AccountantWorkspace`, wrapped in `FinanceAdminGate` |
| `/admin/accounting/{requests, requests/:requestId, customers, bank, contractors, reports}` | admin | the same six screens, with `readOnly` and `basePath=/admin/accounting` |
| `/admin/finance-settings` | admin who is the system owner | company profile versions and accounting settings |
| `/accountant/daftra-clients` and `/admin/accounting/daftra-clients` | accountant (admin read-only) | Daftra client matching (`view="daftra"`, `DaftraClients`): last pull, «جلب الآن», six lists, confirm/reject/unlink/accept, «إنشاء حساب» from a Daftra company. Shown only when `daftraSync` is also on. |
| `/accountant/installations[/:section]` and `/admin/accounting/installations[/:section]` | accountant (admin read-only; the system owner may also confirm a settlement transfer) | installation accounting (`pages/InstallationAccounting.jsx`, `components/installationAccounting/`): five sections `exceptions`, `rules`, `claims`, `collections`, `settlements` (an unknown section shows `exceptions`), under one summary bar, plus a sixth section `copper` («النحاس»; `CopperSection`, `CopperClaimPanel`, `CopperInvoicePanel`, `copperClaimsRepository.js`) listed only while `installationCopper` is on (otherwise a copper URL shows `exceptions`): claims by status, submit to Zamil, Zamil's decision, the final decision, and Zamil copper invoices. The settlement file lists copper reimbursements under «إضافات» and its footer is pay + additions - deductions = net; the contractor pay tab lists «تعويضات النحاس» (ready, or reserved in a settlement); the settlements overview shows the ready copper count beside the ready count. Needs `installationHttp` plus `awHttp`, `awWrites` and `financeHttp`; the accountant's write controls also need `financeWrites` (else the writes-off notice and the read-only view). |
| technician order detail (`pages/TechnicianWorkspace.jsx`) | technician | the technician copper section (`components/copper/TechnicianCopperSection.jsx`, `copperClaimsRepository.js`): on the technician's own Zamil order only (`providerId` or `orderSourceCode` is `zamil`), record extra copper metres with the receipt, list this order's claims, and cancel one while it is `recorded`. Shown only while `installationCopper` is on; recording and cancelling also need `financeWrites`. |

`/accountant` and `/accountant/additional-works` still serve the November workspace and are unchanged.

Gating:

- `FinanceWorkspace` renders its screens only when `GET /api/aw/status` reports `awHttp && awWrites && financeHttp` (one switch; the flags are flipped together). Otherwise it shows "This screen is not enabled yet." Writes inside a screen also need the matching writes flag: `financeWrites` for customers, bank and contractors, `awWrites` for the request-file commands. A missing writes flag disables the buttons and shows a hint.
- Every `/admin/accounting*` and `/admin/finance-settings` route is wrapped in `FinanceAdminGate`. While `awHttp && awWrites && financeHttp` is not true it renders `ProgramControlWorkspace`, the page the `/admin/*` catch-all gives today, so Production with the flags off is unchanged. `/admin/finance-settings` additionally needs `isSystemOwner` and `financeHttp`; its saves need `financeWrites`.
- The sidebar shows the accounting group only when `awHttp && awWrites && financeHttp` (`financeEnabled` in `WorkspaceSidebar.jsx` and `workspaceNavigation.js`); the finance settings link is also system-owner only.
- `useAwStatus` makes one cached request per page session and user; an absent route (404) is all off, a failure or a 5 s timeout is all off for that render.

Roles:

- Accountant has read-write access to every finance screen.
- Admin gets the same screens with `readOnly`: no write panels, except the full cancel of a request before execution (`CancelPanel`) and, only for an admin who is the system owner, the payout transfer confirmation in contractor settlement (`canConfirm`). The November screens under `/admin/accounting` and `/admin/accounting/additional-works` (`AccountantWorkspace readOnly`) are read-only too: no price catalog editor and no November decision or void controls; the queue, the request and the downloads stay readable. The Worker re-checks every role; the frontend gating is convenience, not security.
- The system owner alone saves the company profile and the accounting settings.

Operations order chip: `AwOrderFinanceSummary` is mounted under an order in `OperationsOrderPage` only for `operations_manager`, `admin` and `accountant` (`FINANCE_CHIP_ROLES`). It reads `GET /api/operations/orders/:orderId/aw-summary` and renders only when `awHttp && awWrites` and the order has requests. It is read-only and shows no bank data.

Retry rules for finance writes:

- One user intent is one command with one frozen `{Idempotency-Key, body}` (`useAwCommand`; the finance screens wrap it in `useFinanceCommand`). A retry after a network failure, `503` or `429` reuses both, so the server never records the action twice. Any input change (`touch`) drops the pair and the next send gets a new key.
- After an uncertain failure the first attempt may still have landed. Five writes re-read before the next send, all through `useUncertainEdit`: the credit refund (`CreditRefundForm`, in Bank and in Customer accounts), the installation offset (`SettlementReceivables`, which walks the receivable pages until it finds the row, at most 50 pages), recording a bank line (`BankReconciliation`, a strict re-read of the open lines; «قد تكون الحركة السابقة سُجّلت؛ راجع قائمة الحركات قبل الحفظ», also backed by the SQL unique (reference, date, amount, direction) guard), and the two owner settings forms (`CompanyProfileForm`, `FinanceSettingsForm`). If the person edits the input, the form re-reads the credit, the receivable, the open lines or the stored settings, keeps submit disabled until that read succeeds (a failed or superseded read shows «إعادة التحقق»), and keeps the warning until a success.
- Every other write relies on the frozen key while it is unchanged, and on the server's guards once it changes: `expectedVersion` for the request commands, batch transfer and cancel, and refund execute and verify; the SQL duplicate guards for external invoices and credit notes, remittance matches, allocations and batch creation.
- In Customer accounts a credit refund with a pending retry or an uncertain state locks account selection, the branch tabs, «تعديل» and «حساب جديد», so in-screen navigation cannot drop the frozen key or the warning (Bank and contractor settlement hold the same per-owner locks). A route change still drops the key.
- A `409` or other reload-kind failure drops the key and rebuilds the form from fresh data. A `400` is never retried.
