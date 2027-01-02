# Database Design and Operations

Last reviewed: 2026-09-06

## Authority and Environments

Supabase Postgres is the operational database. Ordered schema history lives in `supabase/migrations/`; `edge-api/migrations/` is legacy D1 history and must not be treated as the production migration source.

| Environment | Supabase ref | Purpose |
|---|---|---|
| Production | `ebpdlfweiojtqwrragzc` | Live operational data |
| Staging | `vujcasxqmzltfmstijwu` | Isolated project for migration, smoke, and load validation |

The repository should remain linked to Staging during Staging work. Always verify the linked ref before a remote command.

## Domain Tables

### Identity and access

- `users`: numeric application identities, state, roles, and the `auth_user_id` link to Supabase Auth. `must_change_password` is the persistent one-time browser rotation gate and `password_changed_at` records successful completion. After rolling migration or managed account creation succeeds, the legacy password hash is replaced by a non-secret managed marker and is no longer accepted by browser or native-mobile login. Application `status` remains the immediate authorization gate even when Supabase access tokens have not yet expired.
- `user_workspace_roles`: many-to-many workspace roles.
- `audit_logs`: security and operational audit trail.

### Catalog and customer ordering

- `products`, `bookings`.
- `footer_settings`, `home_settings`.

### Service-order operations

- `service_orders`: primary operational aggregate.
- `service_orders.closure_policy`: explicit server-owned policy constrained to `provider_otp` or
  `internal_direct`. Legacy provider/ambiguous rows are conservatively backfilled to OTP; clear manual customer-service
  rows use direct closure. Archives preserve the policy during restoration. Since `20261114104019` (owner decision
  2026-11-14) the insert trigger stores `internal_direct` whenever the row names an explicit non-Zamil source
  (same rule as `zamil_capture_guard_applies`), so Excel imports from customer-service/other-company/project sources
  no longer receive `provider_otp`. The migration also corrects existing open, idle non-Zamil `provider_otp` rows once
  (audited as `closure_policy_corrected`); terminal rows and rows with a provider closure in progress are untouched.
- `service_orders.warehouse_received_at` and `warehouse_received_by_user_id`: optional manager-confirmed physical
  receipt state for an active ordinary service order. It is independent from order status and records the confirming
  application user; every change is also appended to the order and global audit trails.
- `service_order_photos`, `service_order_archives`, `order_messages`.
- `technicians`, `service_time_standards`, `internal_area_clusters`.
- `assignment_settings`, `operations_day_snapshots`, `end_of_day_action_items`, `day_close_notifications`.
- `notifications`, `push_subscriptions`, `fcm_device_tokens`.

Migration `20261022165650_operational_notification_outbox.sql` adds the backend-only invoker RPC
`create_operational_notification(...)` and the invoker trigger `operational_order_notifications` on service-order
inserts/status changes. New open-order arrivals commit an operations inbox notification and an existing
`assignment_push_outbox` delivery intent in the order transaction, including bulk imports. Repeated application
arrival calls serialize on the order and reuse the same user's workspace arrival. Status changes resolve the
assigned top-level technician manager/direct parent manager and notify only an active technician workspace identity.
The migration grants no browser access. It adds a partial arrival lookup index after a local 20,000-row synthetic
probe showed a full scan for the missing-order deduplication query. Existing table RLS and assignment outbox
lease/retry/replay semantics remain in effect. No historical orders are replayed by the migration itself.

### Customer complaints

- `complaint_cases`: independent complaint identity, customer snapshot, optional linked service order, operational
  category/channel/urgency/follow-up fields, assignment pointers, strict status/stage pair, and optimistic `version`.
- `complaint_events`: append-only complaint creation and workflow-transition history.

`create_complaint_case` validates an optional `linked_service_order_id` against `service_orders`, compares normalized
Saudi customer phones, and stores the database-owned SO/request reference. Missing and cross-customer links are
rejected before the complaint, initial event, or audit row is written.

Legacy `service_orders` whose source is `complaint` are copied without deletion and linked through
`legacy_service_order_id`; new complaint intake never creates a service order. The active sequence is
`open/customer_service -> assigned_to_manager/technician_manager`, followed by the existing field-handling sequence
`assigned_to_technician/technician -> pending_manager_review/technician_manager -> closed/closed`.
Migration `20261115194026_complaint_operations_owned_workflow` adds the missing regional-assignment-to-handling edge.
The transition RPC rechecks an active admin/operations/customer-service workspace, version, and non-blank bounded note.
Regional managers track only; the historical `technician_manager` stage name does not grant them closure rights.
Row locking serializes competing transitions; the winner writes its event and audit atomically, while a stale writer
receives a conflict without another event.
Manager assignment is not represented by a stage-only frontend update: it persists the exact top-level manager
technician foreign key with optimistic concurrency and appends its event, audit row, and notification atomically.

### Customer engagement

The customer-engagement foundation owns four Supabase tables:

- `customer_interactions` is append-only history for an actual completed contact attempt. It records channel,
  direction, outcome, bounded public/internal notes, the acting user, occurred time, and a per-actor idempotency key
  plus canonical request fingerprint. It is not written when a client merely opens a communication channel.
- `customer_follow_ups` is current workflow state. It owns due time, reason, priority, assignee, open/completed/canceled
  status, completion actor/time, and an optimistic `version`. Partial unique indexes permit at most one open follow-up
  for each order, complaint, or project school. Automatic tasks also carry a stable `automation_rule` and unique
  `automation_key`, preserving provenance and making cron/manual retries idempotent.
- `customer_feedback` is append-only rating history. Corrections append another row through
  `supersedes_feedback_id`; prior feedback is not updated or deleted.
- `project_site_coordination` is one mutable, optimistic-versioned current coordination record per project school,
  including appointment/readiness facts, obstacles, escalation, and next follow-up time.

The shared subject fields enforce exactly one subject: a service order, a complaint case, or a project-site
pair. Project subject columns must both be null or both be present, and composite foreign keys prove that the site
belongs to that project. The fixed `project_site_type='school'` value plus the composite school foreign key prevents
other project-site types from entering this domain. All subject and actor/assignee links use restrictive deletion so
engagement history cannot be orphaned by deleting its operational identity.

Interaction history is read with a keyset cursor ordered by `occurred_at DESC, id DESC`. Dedicated partial indexes
cover that exact order separately for service orders, complaints, and `(project_id, project_site_id)` schools; the
adapter reads one extra row to derive `hasMore` without an unbounded scan. Follow-up indexes cover each subject plus
the current open-assignee/team due queues. Feedback history and project coordination have corresponding subject,
recorded-time, next-follow-up, and escalation indexes.
The service-order history index retains the stable `customer_interactions_subject_history` name; redundant composite
indexes spanning every nullable subject column are removed. Database `timestamptz` text, including six-digit
fractional precision and its offset, is preserved exactly in the interaction DTO and keyset cursor.

All four tables have RLS enabled. `PUBLIC`, `anon`, and `authenticated` have no table or sequence privileges. The
backend `service_role` receives `SELECT, INSERT` only for append-only `customer_interactions` and `customer_feedback`,
and `SELECT, INSERT, UPDATE` for current-state `customer_follow_ups` and `project_site_coordination`; none receives
`DELETE`. Identity-sequence usage is backend-only. The Worker performs application authorization before using these
grants, so direct browser Data API access is not part of the contract.

`record_customer_interaction(...)` owns the atomic interaction command: it rechecks the active actor and role,
validates and locks the subject/idempotency scope, replays only an identical fingerprint, optionally completes one
observed follow-up, cancels/replaces the subject's prior open follow-up, inserts the append-only interaction, and
writes the audit entry in one transaction. `update_customer_follow_up(...)` locks an open follow-up, compares its
version, validates the assignee and transition, updates current state, and audits it atomically. Both functions are
`SECURITY INVOKER`; execution is revoked from `PUBLIC`, `anon`, and `authenticated` and granted only to
`service_role`. The named `customerEngagement` Supabase adapter is their only application persistence boundary.
`read_customer_engagement_contact(...)` is a separate backend-only on-demand lookup for active `admin` and
`customer_service` actors. It resolves the currently stored call and WhatsApp numbers for one validated subject;
global timelines and follow-up lists remain masked.
`materialize_customer_engagement_follow_ups(...)` takes a transaction advisory lock, inspects only bounded real
Zamil schedule, complaint follow-up, and school-coordination signals, selects the least-loaded active customer-service
identity for each new task, and appends an audit event. Its stable source fingerprint plus existing open-subject
constraints prevent duplicate tasks across cron and manual retries. Execution remains `service_role` only.
The legacy D1 provider intentionally has no equivalent adapter or storage fallback, so the Worker returns `503`
instead of reporting a successful interaction or follow-up update without Supabase persistence.

### Project planning

- `projects`: project identity, lifecycle, installation window, transport/delivery methodology, and the non-negative `source_revision` advanced by each committed school-registry source.
- `project_areas`: project-scoped operational areas with planned dates, allocated installation-team count, and an optional parallel-work group.
- `project_area_targets`: planned unit and school-allocation counts per area and equipment type. `site_allocation_count` is a planning allocation for that equipment type, not a unique-school count and not a substitute for registered `project_sites` rows.
- `project_sites`: the normalized school/location register. A composite foreign key guarantees that each site belongs to an area in the same project. `project_area_city_id` references the stable project selection of canonical `operational_cities`; `education_office` remains a separate source label and is never inferred from free-text address. `last_seen_import_id`, `source_presence_status`, `source_fingerprint`, and `source_revision` record source provenance separately from the operational `status` (`active|inactive`).

`projects.configuration_catalog_version` is the optimistic token for the mutable project area/equipment catalog. The uniquely ordered `20260825102500_project_configuration_catalog_command.sql` migration reserves the later `20260825103000` version for the execution-action contract. `save_project_configuration_catalog(...)` is an admin-only, service-role-only `SECURITY DEFINER` transaction: it locks the project, checks the expected version, rejects duplicate or cross-project IDs and any omitted existing row, upserts existing stable IDs, allocates IDs for new rows, increments the version, and writes the catalog audit plus an optional idempotency receipt atomically. Catalog receipts store a nullable 64-hex `command_fingerprint` so earlier command rows remain valid; a catalog replay returns only when the stored and supplied fingerprints match, otherwise it raises `PROJECT_IDEMPOTENCY_KEY_REUSED` before stale-version evaluation. Catalog audit metadata records the bounded Worker request ID. The transaction never deletes `project_areas` or `project_equipment_types`; callers explicitly set areas to `canceled` and equipment to `inactive`, preserving historical configuration and execution foreign keys. Once an equipment type is referenced by a source/site or configuration target, its code, bilingual labels, unit, and semantic metadata cannot change; only status and sort order remain mutable and audited, and they describe current catalog state rather than a historical version fact. Historical inclusion is derived from `project_configuration_targets`/`project_configuration_site_targets`, not the current catalog status. Published area labels, dates, team/capacity, grouping, and ordering belong to immutable `project_configuration_areas` snapshots and do not change when the mutable area catalog is edited.

Every newly created project receives stable `window` and `split` equipment identities in the same project transaction through the backend-only default-catalog trigger. The repair migration also backfills either missing identity for existing projects idempotently. This preserves compatibility with the current school workbook columns while additional project-specific equipment types remain admin-managed through the catalog command.

`project_sites.project_id` also has the validated `project_sites_project_fkey` ownership constraint in addition to its area-scoped composite key. The direct relationship keeps bounded technician task reads explicit and lets PostgREST embed the owning project without an ambiguous or nonexistent inferred path.

The school-registry import lifecycle adds four tables:

- `project_site_imports`: project-scoped preview/commit history, whole-file SHA-256, captured/committed revision, counters, optional variance reason, actors, and preview/expiry/commit timestamps. A preview expires after 24 hours. The partial unique index on `(project_id, content_sha256)` applies only to `preview` and `committed` rows; creation first marks elapsed previews `expired`, rejects another active preview of the same bytes, and rejects content with an existing committed row for that project.
- `project_site_import_rows`: immutable normalized valid rows owned by an import. `(import_id, row_number)` is the primary key, school code is unique within the import, the area foreign key is restrictive, and each row stores a SHA-256 `row_fingerprint`.
- `project_site_import_issues`: safe row-level error/warning history owned by an import. It stores the row, severity/code/field, diagnostic message, and `safe_value`; raw workbook rows and contact fields are not part of issue-list responses.
- `project_site_equipment_targets`: normalized `window` and `split` quantities for one registered site and source import. `(project_site_id, equipment_type_code)` is unique, the project/site composite foreign key prevents cross-project ownership, and the source import is restrictive.

The row fingerprint is SHA-256 over the normalized school code, school name, area code, window/split quantities, address, coordinates, contact name/phone, and notes. The whole-file hash controls duplicate preview/commit content; the row fingerprint controls database-authoritative classification. School codes are matched case-insensitively after trimming: a missing code is `added`, a present row with a different fingerprint or prior `missing_from_latest` presence is `updated`, an equal fingerprint already marked `present` is `unchanged`, and an existing project site absent from the import is `missing`.

Each preview reconciles imported window/split sums against `project_area_targets.unit_count` for every area represented by either side. The result records imported/planned totals, deltas, and `match|mismatch`; any mismatch requires a trimmed variance reason of at least 10 characters at commit. A supplied non-blank reason shorter than 10 characters is rejected even when totals match. This reconciliation does not reinterpret `site_allocation_count` as unique schools.

Preview creation snapshots the current `projects.source_revision`. Commit locks the project row and requires the client's expected revision to equal both the current project revision and the preview revision; otherwise it raises a serialization conflict. A successful commit increments the revision exactly once, assigns it to the project, import, and affected site source metadata, then writes a project-school-import audit event in the same transaction.

Committed imports never delete `project_sites`. With reconciliation `20261112124018` applied (as in the tested Staging-shaped chain), they retain the presence state and quantities of schools absent from the workbook and upsert imported rows as `present`; automatic source revisions/update timestamps may advance, while prior school identity and business fields remain intact; an existing site's operational `status` is deliberately absent from the conflict-update list, so source refreshes do not reactivate or deactivate it. Per-site source quantities are upserted only for schools in the import. The registry remains independent from `service_orders`, and no import mutates an order or execution state.

Project planning and school execution remain independent from `service_orders`; no existing order is migrated or linked.

The versioned configuration and controlled-change domain adds:

- `project_equipment_types`: stable project-scoped equipment identities with bilingual labels, unit, status, ordering, and immutable semantics after first reference.
- `project_configuration_versions`: optimistic `draft -> proposed -> published|rejected` versions; replacing a publication marks the former version `superseded` without changing its snapshot.
- `project_configuration_areas`, `project_configuration_targets`, and `project_configuration_site_targets`: immutable area, area/equipment, and school/equipment facts owned by one configuration version. Composite keys prevent cross-project or cross-version targets.
- `project_change_requests`: versioned draft/proposal/decision/application records referencing source and resulting configuration versions.
- `project_site_baseline_adjustments`: append-only before/after quantity history for the dedicated system-owner command, including the executed minimum, source revisions, reason, actor, and request correlation.
- `project_uploader_access`: optimistic active/revoked links between one project and an active `excel_uploader`, with grant/revoke actors and timestamps.
- `project_command_receipts`: project/command/idempotency records with canonical payload fingerprints and recorded responses. A key may replay only the same fingerprint.

The fixed-type migration maps populated legacy `window` and `split` source targets to stable `equipment_type_id` values and builds configuration baselines without deleting legacy codes during the compatibility window. A later compatibility repair fills only a NULL mutable source baseline whose own same-project import is already `committed`, from the existing non-null/non-negative `planned_unit_count`; it never changes target provenance/status/configuration binding or any published snapshot. New configuration, execution, and reporting writes use stable IDs. Published snapshots are immutable through triggers, and approved changes create a new publication rather than updating an older row.

The versioned planning lifecycle adds three tables:

- `project_planning_profiles`: one mutable, optimistic-versioned profile per project containing the working calendar, non-working dates, mobilization, risk buffer, available-team capacity, required dates, and committed productivity. Database checks constrain the official baseline to window `[7,8]` and split `[4,5]`; values other than the conservative 7 window / 4 split defaults require a recorded reason. The 8 window / 5 split opportunity is calculated from the immutable proposal and is not an automatic profile update.
- `project_plan_versions`: immutable proposal snapshots keyed by project/version. Each row owns the exact school source revision/import, profile version, assumptions JSON, official expected completion, separate opportunity completion, required deadline, risk/reason codes, total team-days, approval actor/reason, and lifecycle status. A partial unique index permits only one `approved` row per project; approving a replacement changes the previous row to `superseded` in the same transaction.
- `project_area_plan_items`: immutable per-area load, wave, proposed dates, slack, and risk belonging to a plan version. Approval may record manager-reviewed team/date values on the candidate item, but never assigns individual schools to teams.

The planning engine is outside Postgres and deterministic; Postgres owns snapshots and concurrency. Profile writes compare `version`. Proposal creation locks the project/profile and rejects a school source or profile changed since calculation. Approval locks the candidate and project, rejects a stale `source_revision`, and the `trg_project_plan_current_profile` trigger locks the current profile row, rejects a stale `profile_version`, and prevents an older candidate from replacing a newer approved/superseded version. It then supersedes the old approved version, applies bounded documented overrides, and writes the audit entry atomically. Source, plan, and execution tables remain separate, so these rows contain no delivery/installation/inspection/closure percentage.

The school execution lifecycle adds `project_execution_teams`, `project_execution_team_members`, `project_site_executions`, append-only `project_execution_events`, and `project_execution_evidence`. Composite foreign keys prevent cross-project team/site/event links. `project_site_executions.assigned_user_id` is the individual field assignee selected by the active project-team lead; it is separate from `team_id`, which remains the project crew ownership boundary. The service-role-only `assign_project_site_technician` RPC locks the execution, verifies its version and `assigned` stage, verifies the actor's top-level technician-manager hierarchy and lead membership, restricts the target to that operational team, activates its project-team membership, persists an optional real `scheduled_installation_date`, and writes the assignment event and audit atomically. Bulk team assignment requires every school to resolve to a real scheduled installation date, supplied per school or through the shared request value. Optimistic versions and row locks protect team updates, bulk assignment, individual distribution, and the strict `unassigned -> assigned -> delivered -> installed -> inspected -> closed` transition order. Evidence metadata points to private R2 objects and records content type, size, SHA-256, kind, and `internal|client` visibility; database rows never make the bucket public.

`execute_project_site_action(...)` is the service-role-only action state machine. It locks the site execution and published baseline, validates actor/team/assignee scope and expected version, enforces quantity chains and action prerequisites, supports the intermediate `correction_required` state, stores equipment execution facts, appends execution/evidence/audit rows, and records the idempotent result in one transaction. `PUBLIC`, `anon`, and `authenticated` execution are revoked. The older transition RPC remains only behind the deprecated Worker compatibility route until the planned retirement migration.

`read_project_progress(project_id, scope)` is a service-role-only, `SECURITY INVOKER` reporting RPC over the current published `project_configuration_site_targets` and matching `project_site_equipment_executions`. The additive geography read-model migration enriches those same server-projected rows through `project_area_cities` and `operational_cities` with canonical city code/bilingual names and the site's education-office label; it does not create a second report population. It returns the project summary, reconciled area/team/equipment breakdowns, milestones, generic blockers, and at most 100 safe report rows from one aggregation contract. It clamps each execution quantity to the published baseline and predecessor quantity, returns zero percentages for zero denominators, and verifies active `project_customer_access` whenever `customerUserId` is supplied. Execution is revoked from `PUBLIC`, `anon`, and `authenticated`; browser and mobile clients use the Worker route.

`operational_regions` and `operational_cities` are the only canonical Saudi geography catalogs. Project ownership is additive: `projects` owns scope metadata, `project_areas` owns execution-area identity and its canonical region, `project_area_cities` owns the active/inactive project-city relation, and `project_sites` references that stable relation while keeping `education_office` as a non-canonical label. `save_project_configuration_catalog(...)` is the only catalog command for retiring an area: it retains referenced rows and records `canceled`; `save_project_geography(...)` is the only geography command for scope/region/city changes. Both lock and version-check the project, audit before/after state, and bind idempotency receipts to SHA-256 fingerprints. Explicit `service_role` grants remain required even where the Supabase Data API exposes a schema; automatic exposure is never an authorization mechanism.

For the release-only `SCHOOL-AC-2026` conversion, the expected project, configuration, geography, and catalog versions are explicit operator pins checked before any RPC is called. `provision_project_eastern_area(...)` first creates missing `EST` or validates the exact existing semantic attributes under a project row lock. It rechecks an active admin identity, requires positive catalog/geography versions, and records before/after audit plus a receipt binding both the fingerprint and normalized command. Default execution is revoked from `PUBLIC`, `anon`, and `authenticated`; only `service_role` can call it. Like the adjacent catalog/geography commands it uses definer rights with an empty search path and explicit application authorization, without broadening any table privileges. Audit and receipt records remain append-only for the backend role.

Provisioning does not advance versions: it only adds the one missing stable identity, while the existing full catalog command rejects omissions and owns the catalog increment. The catalog command then preserves nine western rows as canceled history, resolving exactly one stored code from each group `JED`, `TAI|TIF`, `MED`, `YNB`, `MHD|MAH`, `ULA`, `MAK|MKK`, `QNF`, `LTH` without renaming. Geography then saves the Eastern scope/city graph and owns its version increment. If the process stops between calls, the exact provisioning receipt replays even after downstream version increments, and validated completed downstream states are skipped. A changed replay payload fails even if its supplied fingerprint is unchanged. New commands with stale versions fail closed. Rollback is a separately approved, audited catalog/geography operation and never a delete.

`project_customer_access` is the only customer-to-project authorization link. It accepts only active or revoked state and records whether client-visible evidence may be read. `set_project_customer_access` validates that the target application user is active and owns the customer workspace role, upserts the link, and appends an audit row in one service-role-only call. All new tables have RLS enabled and no direct `anon` or `authenticated` grants; the Worker service role reads them and returns reduced DTOs.

Technician site problems (`20261112160000_order_site_issues.sql`, owner decision 2026-11-12) are stored in `order_site_issues`: order, the order's technician at report time, reporter and `reporter_role` (`technician` or `technician_manager`), one of eight categories, a note (required for `other`, at most 1000), `open`/`resolved` with resolver, role, time and a required resolution note, and a per-reporter unique idempotency key. A guard trigger forbids deletes and allows only the open-to-resolved transition. RLS is enabled, browser roles have no grants, and `service_role` has select/insert/update. `report_order_site_issue` re-checks the actor with the closure rule (the assigned technician, or the top-level manager of the assigned direct `member`), refuses closed orders, replays an exact retry, and writes the issue, a `system` line in `order_messages` and an `audit_logs` entry in one transaction without touching `service_orders`. Reports serialize the reporter/key pair with a transaction advisory lock and lock the order while checking its current status and assignment. Inbox notifications and `assignment_push_outbox` intents for active management recipients are written in the same transaction, once per user across primary/workspace roles. `site_issue_delivery_outbox_ids` returns pending internal handles on creation and replay; the Worker strips these handles from the public response and dispatches them through the existing leased queue. Queue failure leaves the intent recoverable. Notification text uses the Arabic category label from `site_issue_category_label` (`20261113090000_site_issue_notification_labels.sql`, local only; not yet applied to Staging or Production). `resolve_order_site_issue` (admin, operations_manager, customer_service) records the resolution the same way. `read_order_site_issues` and `read_open_site_issues` are bounded reads. Checks: `supabase/tests/order_site_issues.sql` via `run_order_site_issue_checks.sh` (local container, rolled back).

Additional works (`20261111130000_additional_works_foundation.sql`) use a three-price model: the accountant-owned `additional_work_catalog_items` holds reference prices, the technician proposes a price per line (`price_source` `catalog`, `override` with a mandatory reason, or `custom` without a catalog item), and the accountant sets `approved_unit_price` with a mandatory reason when it differs. All prices exclude VAT; `additional_work_requests.vat_rate` is snapshotted and `proposed_*`/`approved_*` subtotal, VAT, and total columns are checked arithmetically, while generated line totals are reconciled to the request subtotals by deferred constraint triggers at commit. The state machine is `submitted -> approved | rejected | returned_for_correction`, `returned_for_correction -> submitted`, and `approved -> voided`; every update must advance `version` by one, deciders and voiders can never be the submitter, at most one request per service order is open, and approved, rejected, or voided requests and their lines and files are immutable except the audited void. Catalog items are never deleted (status `inactive`), catalog and request events and file metadata are append-only, RLS is enabled on every table, browser roles have no grants, and `service_role` receives only the listed privileges (no delete on requests or catalog). `additional_work_catalog_state.vat_rate` (default `0.15`) is the rate snapshotted onto new requests.

`20261111140000_additional_works_commands.sql` adds the only write path, all `SECURITY INVOKER`, `search_path=''`, revoked from browser roles, and executable only by `service_role`: `submit_additional_work_request` (locks the service order, replays an exact `(submitter, Idempotency-Key, fingerprint)` retry or raises `ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED`, accepts only `in_transit`/`completed` orders assigned to the actor or, for a top-level technician manager, a direct team member with `team_role = 'member'` (the same rule as closure authorization; a sub-manager is never inside another manager's scope), and validates every line against the active catalog), `resubmit_additional_work_request` (from `returned_for_correction`, re-priced against the current catalog but keeping the original VAT rate), `decide_additional_work_request` (`accountant` or `admin`, never the submitter; approve sets every line's final price, requires a reason for each change and a photo for `requires_photo` items; reject/return require a reason), `void_additional_work_request` (`admin`, approved only), `attach_additional_work_request_file` (idempotent per object key, open requests only, at most 20; each new file advances the request `version`, so a decision prepared before the upload fails with `ADDITIONAL_WORK_VERSION_CONFLICT`), `save_additional_work_catalog` (`accountant` or `admin`, optimistic `catalog_version`, upsert without deletes, one catalog event per changed item), and the scoped reads `read_additional_work_catalog`, `read_additional_work_requests` (keyset pagination, at most 100 rows; technicians see their own and direct-team requests, `accountant`/`admin`/`operations_manager` see all), and `read_additional_work_request` (lines, files, events; out-of-scope requests are reported as not found). Failures are stable `ADDITIONAL_WORK_*` codes listed at the top of the migration. `supabase/tests/additional_works_foundation.sql` and `supabase/tests/additional_works_commands.sql` hold rolled-back behavioural checks; the command checks also run as `service_role`, which needs `SELECT` on `users`, `user_workspace_roles`, and `technicians` and `UPDATE` on `service_orders` (row lock).

State: the fifteen `20261209*` migrations of phase 1 are applied to Staging by the Staging Release Gate; Production applied them, with `20261212090000`, on 2026-12-12 with the owner's approval (`docs/AW_FINANCE_CUTOVER_RUNBOOK.md`), one transaction per file through psql because `supabase db push` refuses the five Production history versions that have no repository file (`docs/audits/2026-11-04-assignment-migration-reconciliation.md`). The Worker flags are `"true"` in both environments.

Additional works accounting, phase 1 (`20261209090000_aw_finance_parties.sql`, `20261209091000_aw_requests.sql`, `20261209092000_aw_finance_ledger.sql`) is schema only. Parties: `finance_supplier_profiles`, `finance_settings`, `customer_accounts`, `customer_account_branches`, `customer_account_events`, `finance_files`, `aw_command_log` and `finance_events`. Requests: `aw_requests`, `aw_request_lines`, `aw_pricing_decisions`, `aw_company_approvals`, `aw_execution_reports`, `aw_quantity_corrections`, `aw_external_invoices` and `aw_request_events`. Ledger: `finance_bank_transactions`, `finance_customer_receipts`, `finance_allocations`, `finance_refunds`, `contractor_custody_entries`, `contractor_remittances`, `contractor_payables`, `contractor_payable_adjustments`, `contractor_payout_batches`, `contractor_payout_batch_items`, `contractor_receivables` and `contractor_receivable_offsets`. The November `additional_work_*` tables are unchanged and become read-only at cut-over. Money is `numeric(12,2)` with the rounding rules fixed by the plan; versioned rows must advance `version` by one, rows that carry history (events, command log, finance events, files, supplier profiles) are append-only through guard triggers, and receipts, refunds, payables, payout batches and receivables move only along explicit status edges. After `price_locked_at` the request totals, customer account and branch are frozen, and lines cannot be inserted or changed on locked or terminal requests. `aw_command_log` stores idempotency keys and request fingerprints for the later command functions. `contractor_payables.rule` is fixed to `net_of_vat_v1` (contractor pay is net of VAT). There are no tax-document tables (owner decision 15): invoicing is external and `aw_external_invoices` only stores the reference of the invoice issued elsewhere, checked against the request's customer account. RLS is enabled on every table, browser roles have no grants, `service_role` receives only the listed privileges and has no delete grant on any of them. Local behavioural checks run through `supabase/tests/run_aw_finance_checks.sh <check.sql>` (container `supabase_db_rentit` only, one always-rolled-back transaction; it first applies any repository migration the local stack lacks, never `20261119120000`) with `supabase/tests/aw_finance_schema.sql`.

Additional works accounting, phase 1, commands and reads (`20261209093000_aw_helpers.sql` through `20261209101500_aw_finance_reads.sql`): every function is `security invoker` with an empty `search_path`, a per-function `lock_timeout` of 3s on write commands, and `execute` for `service_role` only. The Worker is the only caller and passes the authenticated actor id. Command groups: parties (`fin_save_customer_account`, `fin_save_customer_branch`, `fin_save_supplier_profile`, `fin_save_settings`, `fin_attach_file`); pricing (`aw_submit_request`, `aw_decide_pricing`, `aw_confirm_customer_price`); buyer (`aw_assign_buyer`, `aw_record_company_approval`, `aw_decline_cancellation`); collection (`fin_record_contractor_collection`, `fin_record_bank_transaction`, `fin_match_contractor_remittance`, `fin_verify_direct_transfer`); settlement (refunds, credit refunds, installation offsets, `fin_verify_contractor_refund`, `fin_allocate`); execution (`aw_report_execution`, `aw_review_execution`, `aw_record_quantity_correction`, `aw_request_cancellation`, `aw_cancel_request`); billing (`aw_record_external_invoice`, `aw_close_request`); payouts (`fin_mark_payable_ready`, `fin_create_payout_batch`, `fin_confirm_payout_transfer`, `fin_cancel_payout_batch`); reads (`aw_read_*`, `fin_read_*`, `fin_read_invariants`). Errors use stable code prefixes `AW_` and `FIN_` in the message: SQLSTATE `P0001` means invalid input or a missing precondition, `PT409` means a state or concurrency conflict (stale `expectedVersion` is `AW_VERSION_CONFLICT`, only `aw_report_execution`, `aw_review_execution`, `aw_record_external_invoice`, `fin_allocate`, `fin_approve_credit_refund`, `aw_record_quantity_correction` and `aw_close_request` map lock timeouts and deadlocks (55P03, 40P01) and serialization failures (40001) to `AW_REQUEST_BUSY` themselves; every other write command can surface the raw SQLSTATE 55P03 or 40P01, so the Worker must map SQLSTATE 55P03, 40P01 and 40001 to HTTP 409 `AW_REQUEST_BUSY`); the Worker maps `P0001` to 400/422 and `PT409` to 409. Idempotency: each write takes `(actor, idempotency key, fingerprint)` and records the result in `aw_command_log` under an advisory lock keyed on actor and key; a retry with the same key and fingerprint returns the stored result with `replayed: true`, the same key with another command or fingerprint raises `AW_IDEMPOTENCY_KEY_REUSED`. Commands that touch several rows lock in one global order, checked against every command: source rows (bank transactions, credit-note invoices) first; then `aw_requests`, then its lines; then receipts, refunds and external invoices; then payables, receivables and payout batches. `fin_verify_direct_transfer`, `fin_match_contractor_remittance` and `fin_execute_company_refund` lock the bank transaction, then the request (then the receipt or refund); `fin_confirm_payout_transfer` locks the bank transaction, the batch, then its payables. No command locks a request before a bank transaction, so there is no cycle. `fin_allocate` and `fin_approve_credit_refund` never lock request rows: they lock sources by id (bank transactions, then credit notes), then target invoices by id. `aw_recompute_request_totals` owns the request `version` bump. A technician's cancellation request is a flag on a `ready_to_execute` request (it blocks execution reports and increases): `aw_decline_cancellation` (accountant, mandatory reason, expected version) clears the flag, keeps the status and writes one `cancellation_declined` event, after which the technician can report execution or ask again. An increase keeps the account of its root request (`aw_assign_buyer` refuses another account with `AW_BUYER_ROOT_MISMATCH`). Money in event metadata and timelines is a two-decimal string, never a JSON number. `fin_allocate` and the automatic credit-note allocation store a server-generated `allocationGroup` (returned in the result), not the idempotency key. Rounding: a share is `round(total * part / whole, 2)` and the last part takes the remainder so the parts always sum to the total. Contractor pay is net of VAT (`net_of_vat_v1`). Payout confirmation (decision 12, rule 7): with two or more active accountants the confirmer must differ from the batch creator (the system owner included, `FIN_SECOND_CONFIRMATION_REQUIRED`); with one accountant and a transfer above `finance_settings.payout_owner_threshold` only the system owner confirms (`FIN_OWNER_CONFIRMATION_REQUIRED` for anyone else) and the owner is refused as confirmer when the owner created the batch (`FIN_SECOND_CONFIRMATION_REQUIRED`, which is also the refusal in case (a)); with one accountant and a transfer at or below the threshold that accountant may confirm alone. The threshold defaults to 0.00, so by default the system owner confirms every transfer when there is one accountant. Close prerequisites (`aw_close_request`): the request is `execution_approved` (`AW_INVALID_STATE`); a request with supply needs an external invoice (`AW_EXTERNAL_INVOICE_REQUIRED`), and the net of invoices and credit notes must equal the final gross total (`AW_EXTERNAL_INVOICE_TOTAL_MISMATCH`, also checked for a zero-supply request that still has references); an individual request needs a verified receipt (`AW_RECEIPT_NOT_VERIFIED`) and no refund that is not executed (`AW_REFUND_PENDING`); a company request needs the invoice fully allocated (`AW_INVOICE_UNPAID`); a company request with zero supply must have no receipt (`AW_RECEIPT_EXISTS`), and a zero-supply individual request closes without an invoice once every refund is executed. Requests whose price is 100% discounted (zero total) are refused in phase 1 (`AW_TOTAL_INVALID`, owner-delegated decision; SQLSTATE P0001 in both `aw_submit_request` and `aw_decide_pricing`); free work is not modelled. Roles: `fin_save_supplier_profile` and `fin_save_settings` require the system owner (`FIN_OWNER_REQUIRED`); `aw_submit_request`, `aw_confirm_customer_price`, `aw_report_execution`, `aw_request_cancellation`, `fin_record_contractor_collection` and `fin_record_refund_proof` require a technician (each locks the request and checks it belongs to the actor's team through `aw_lock_request_for_technician`); `fin_attach_file` accepts a technician only for purpose `refund_proof` and an accountant otherwise; `aw_cancel_request` accepts `accountant` or `admin`; `fin_confirm_payout_transfer` accepts an accountant or the system owner (the owner needs no accountant role); every other command requires `accountant`. `aw_read_order_summary` and `aw_read_queue_counts` take no actor: the Worker must restrict them to `accountant`, `admin` and `operations_manager` before calling them (technicians get 403; that route test belongs to the Worker routes PR). Local checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_commands.sql` (and `aw_finance_schema.sql`) run in one rolled-back transaction; `sh supabase/tests/aw_finance_concurrency.sh` runs two real sessions per race (same-request collections, idempotent replay, decision versus collection, payout batches, allocations) in a throwaway `aw_conc_<pid>` database cloned schema-only inside the same local container, drops it on exit and on INT, TERM and HUP, requires the second session to be seen waiting on a lock (so a race cannot pass without overlap), asserts the loser's SQLSTATE and message and the resulting row counts, and proves the local database is unchanged (exit 3 otherwise). Neither script touches a remote database.

Additional works accounting, phase 1, accountant alerts (`20261209110000_aw_accountant_alerts.sql`): the migration adds `'accountant'` to the role list that `create_operational_notification` accepts. It is a guarded replacement of that one line of the live function body (`CREATE OR REPLACE` keeps owner, ACL, security mode and `search_path`); it refuses to run unless the reviewed line occurs exactly once, and a rerun on the new body is a no-op. The quality plan adds its own role on top of this body, so its notification migration must be restamped after `20261209110000` and rebased on this body. `finance_alert_claims` (`kind`, `subject_id`, `claimed_at`, unique on `(kind, subject_id)`) is append-only through `guard_aw_finance_append_only`, has RLS enabled, no browser grants, and `select, insert` for `service_role` only. `fin_claim_accountant_alerts(p_limit default 50, clamped to 1..200)` is `security invoker`, `service_role` only, with a 3s `lock_timeout`. It claims each pending item once per episode and writes one in-app notification (kind `aw_finance`, target role `accountant`, with its push intent) per active accountant, then returns `{claimed, notified, recipients}`. With no active accountant it claims nothing and returns `{claimed: 0, notified: 0, recipients: 0}`, so every pending item still alerts once an accountant exists. There are nine alert kinds here (the table check lists all nine; `20261223100000` adds two Daftra kinds, see "Daftra operations guardrails"): `pricing_pending`, `execution_review`, `cancellation_requested`, `late_collection`, `refund_pending_verification`, `awaiting_external_invoice`, `awaiting_credit_note_refund`, `awaiting_credit_note_correction` and `unremitted_custody_24h`. A claim is made per episode: for the request-state kinds (`pricing_pending`, `execution_review`, `cancellation_requested`) the `subject_id` is the id of the latest `aw_request_events` row that entered the state, so a request that re-enters the state alerts again; the other kinds use their own row id (receipt, refund, quantity correction, request for the invoice kind). A missing credit note is its own kind per refund or quantity correction. The backlog is taken oldest first across kinds, and the chosen batch is inserted in `(kind, subject_id)` order so two concurrent sweeps take the unique-index locks in the same order and wait instead of deadlocking. The sweep is an unaudited system action: it writes no `audit_logs` or `finance_events` row, because `finance_alert_claims` is itself the append-only record of what was alerted and when. Local checks: `supabase/tests/aw_finance_alerts.sql`.

Additional works accounting, phase 1, follow-up reads (`20261209111000_fin_phase1_followup_reads.sql`): read side only, every function `stable`, `security invoker`, `search_path`-pinned and `service_role` only; the redefinitions keep their parameter lists. `fin_read_receivables_page(contractor, open_only, cursor_id, limit)` is a keyset page (id descending, limit 1..100, default 50) returning `{items, nextCursor}` with `requestId` and `requestNumber` per row; the unpaged `fin_read_receivables` stays because the contractor statement embeds it. `fin_read_customer_statement` credits gain `purpose` (the bank purpose, or `credit_note`) and the totals split in two: `unallocated` sums only the usable sources (credit notes and `customer_receipt` bank lines), while `unclassified` sums the available balance of every other listed incoming line, meaning listed but not usable as a customer source (allocation and credit refunds accept a bank line only with purpose `customer_receipt`). `aw_read_order_summary` `paymentState` is `company_approved` for a company request whose price is locked, and `paid` now means an individual request that was collected. `fin_batch_json` offsets gain `requestId` and `requestNumber`; a canceled batch keeps every item and offset with its stored totals, with items flagged `removedByCancel` and offsets flagged `releasedByCancel`. `fin_read_known_file_keys(p_keys text[])` returns `{keys: [...]}`, the subset of the given object keys that have a `finance_files` row (used by the R2 orphan cleanup). Local checks: `supabase/tests/aw_finance_followup_reads.sql`.

Additional works accounting, phase 1, row-lock grants (`20261212090000_fin_service_role_lock_grants.sql`): every accounting command is `security invoker`, so it runs as `service_role`, and PostgreSQL requires `UPDATE` on at least one column of every table a statement reads with `FOR UPDATE`, `FOR NO KEY UPDATE`, `FOR SHARE` or `FOR KEY SHARE`. Staging gate run 48857248485 failed with SQLSTATE 42501 on `finance_bank_transactions` (`fin_match_contractor_remittance`, `fin_allocate`); the local checks ran as a superuser and did not see it. Tables locked by the 20261209 functions and the `service_role` privilege that covers the lock: `finance_settings`, `customer_accounts`, `customer_account_branches`, `aw_requests`, `aw_request_lines`, `finance_customer_receipts`, `finance_refunds`, `contractor_payables`, `contractor_payout_batches`, `contractor_receivables`, `additional_work_catalog_state`, `additional_work_catalog_items` and `service_orders` already had table `UPDATE`; `finance_bank_transactions` and `aw_external_invoices` had only `SELECT, INSERT` and now get `UPDATE (id)` only, the smallest grant that allows a row lock. Both stay append-only: a data column is refused by privilege, `UPDATE ... SET id = DEFAULT` (the only statement the column grant admits) is refused by `finance_bank_transactions_append_only` and `aw_external_invoices_append_only` (`guard_aw_finance_append_only`), `DELETE` and `TRUNCATE` are not granted, and `service_role` is not a superuser and cannot set `session_replication_role`, so the triggers always fire. The migration refuses to finish if either trigger is missing or disabled or if a browser role holds `UPDATE`. The same migration redefines `fin_save_supplier_profile` (identical signature, `security invoker`, empty `search_path`, 3s `lock_timeout`, `service_role`-only execute and behaviour): it ran `LOCK TABLE public.finance_supplier_profiles IN SHARE ROW EXCLUSIVE MODE`, and LOCK TABLE checks table-level privilege only (that mode needs `UPDATE`, `DELETE`, `TRUNCATE` or `MAINTAIN`; `service_role` has `SELECT, INSERT`), so saving the company profile failed with 42501. It now serialises concurrent saves with `pg_advisory_xact_lock(hashtextextended('fin_save_supplier_profile', 0))`; the unique `version` stays the backstop and `finance_supplier_profiles` gains no privilege. It was the only `LOCK TABLE` in the accounting functions and the helpers they call; the only `ON CONFLICT` is `DO NOTHING` (needs `INSERT` only). Nothing is granted to `anon` or `authenticated`. Local check, run as `service_role` after superuser fixtures: `supabase/tests/aw_finance_privileges.sql` (scans the function bodies for row-locked, `LOCK TABLE`d, read, inserted and updated tables and asserts the matching `service_role` privilege, saves the company profile twice, runs the commands of every group, and re-proves append-only); it fails with the Staging error without this migration. Like `additional_works_commands.sql`, it grants `SELECT` on `users`, `user_workspace_roles` and `technicians` to `service_role` inside its rolled-back transaction, because hosted Supabase is expected to have that default and the local stack does not (it reports the gap as a warning first). The runbook's read-only privilege pre-check verifies it per environment. `aw_finance_concurrency.sh` adds a `supplier_profile` race (two concurrent saves: versions 1 and 2).

Customer school intake is stored in `project_customer_submissions` and `project_customer_submission_files`. Each submission is bound by composite foreign key to one active school in one explicitly linked project and by customer identity plus UUID idempotency key; file rows contain only private-object metadata. Complaint submissions create a linked `complaint_cases` row through the optional `(project_id, project_site_id)` school foreign key and append the initial complaint event in the same transaction. `submit_project_customer_school(...)` rechecks the active customer role, active project link, school scope, payload fingerprint, and file metadata before atomically inserting the complaint, submission, files, and audit row or replaying the exact prior result. RLS is enabled, direct `PUBLIC`, `anon`, and `authenticated` access is absent, and only the backend `service_role` receives narrow table/sequence privileges and RPC execution after Worker authorization.

### Import and provider integration

- `import_jobs`, `import_job_chunks`, `import_previews`.
- `zamil_orders`, `order_source_connections`.
- `sync_runs`, `sync_run_items`, `source_raw_orders`.
- `whatsapp_messages`.

### Application and license control

- `desktop_license_apps`, `desktop_license_devices`.
- `app_runtime_flags`, `kumeeltech_app_control`, `kumeeltech_app_devices`.
- `tarkib_pro_app_control`, `tarkib_pro_app_devices`, `tarkib_pro_app_events` hold the independent Tarkib Pro Android switch, registered installations/users, and bounded operational audit feed. Device heartbeats retain only the latest runtime decision and create events on registration or decision transitions, not on every check. Browser roles have no direct table grants; the authorized Worker is the persistence boundary.
- `technician_app_audit_events`, `technician_app_sync_queue`.

## Database Functions

`get_system_owner_order_date_health()` is a service-role-only aggregate used by the system-owner control page. It returns counts only, does not expose order rows, and is revoked from browser database roles.

- `operations_summary()`: bounded dashboard summary read.
- `apply_auto_assignment_batch(...)`: transactional assignment batch.
- `list_assignment_candidate_orders(...)`: bounded effective-task-date read for unassigned, assigned, or all actionable orders; executable only by the backend role.
- `apply_manual_order_assignment(...)`: optimistic manual/regional assignment transaction that requires the expected current technician and atomically writes the order audit entry, global audit row, notifications, and assignment push outbox.
- `apply_auto_unassignment_batch(...)`: guarded transactional removal of automatic assignments; it requires both the expected technician and exact latest automatic-assignment audit entry.
- `restore_archived_service_order(...)`: locks one archive row and atomically restores its complete stored payload under the original order ID, clears terminal active-workflow timestamps, and deletes the archive only after insertion succeeds.
- `replace_service_orders_for_date(...)`: service-role-only transactional cleanup for one operational date; it locks
  stale orders and removes dependent photos, notifications, and archive remnants with them. Before any delete, it
  rejects an omitted order referenced by interaction, follow-up, or feedback history with
  `SERVICE_ORDER_REPLACEMENT_ENGAGEMENT_CONFLICT`, preserving the all-or-nothing refresh contract and restrictive
  engagement foreign keys.
- `complete_internal_service_order(...)`: locks one active internal order, proves the exact active technician/user
  assignment, completes it without a provider call, and writes order/global audit entries in the same transaction.
- `create_complaint_case(...)`: creates one independent complaint, its initial event, and its global audit row in one
  service-role-only transaction.
- `transition_complaint_case(...)`: locks one complaint, checks the observed version and the exact next workflow
  state, then updates it and appends the event and audit row atomically.
- `assign_complaint_case_manager(...)`: locks one open complaint, checks the observed version, proves the target is
  an active top-level regional technician manager, sets the manager-owned queue state, clears any stale field
  technician pointer, and appends the event, global audit row, and manager notification in the same transaction.
- `record_customer_interaction(...)`: service-role-only atomic append/idempotent replay command that may complete and
  replace follow-up state for the same subject and writes one customer-engagement audit record.
- `update_customer_follow_up(...)`: service-role-only optimistic update of one open current-state follow-up with an
  atomic customer-engagement audit record.
- `read_customer_engagement_summary(actor_user_id, actor_role)`: service-role-only stable aggregate of open
  follow-ups using `Asia/Riyadh` day boundaries. It returns independent actor and workspace counts without exposing
  customer rows.
- `list_customer_engagement_follow_ups(...)` and `list_customer_engagement_timeline(...)`: service-role-only bounded
  read models using `(due_at,id)` and `(occurred_at,id)` keyset cursors. Their list records contain masked phone
  suffixes and subject labels; no deep `OFFSET` pagination or browser table access is used. Follow-up work queues
  apply bounded `zamil`, `school`, or `complaint` subject filters plus literal reference/name/phone search inside
  the database before keyset pagination.
- `guard_customer_follow_up_assignee()`: trigger guard that rejects inactive identities and roles outside active
  administration/customer-service workspaces before any follow-up insert or reassignment.
- `create_import_job(...)`: validates row/chunk bounds and creates the job, all chunks, and preview consumption in one transaction.
- `claim_import_job_chunk(...)`, `complete_import_job_chunk(...)`, and `fail_import_job_chunk(...)`: service-role-only, `SECURITY INVOKER` import lifecycle operations. Claims use row locking with `SKIP LOCKED`; completion validates the claim token and increments job counters transactionally so concurrent Queue workers cannot claim the same chunk or overwrite each other's totals.
- `update_managed_user_profile(...)`: service-role-only, `SECURITY INVOKER` managed identity mutation. It validates the primary/workspace roles, updates the application profile, increments `session_version`, and optionally replaces all workspace roles in one transaction. Migration `20261111120000_accountant_workspace_role.sql` adds `accountant` to its role allow-list and rejects workspace-role sets that combine `accountant` with `technician`; technician lifecycle RPCs keep their original allow-list, so a technician account cannot receive the accountant role.
- `create_managed_technician_account(...)`: service-role-only, `SECURITY INVOKER` creation of the application user, workspace roles, and technician profile in one transaction.
- `update_managed_technician_account(...)`: service-role-only, `SECURITY INVOKER` update or rollback of the application identity and technician profile. It increments `session_version` and preserves the regional manager/member relationship transactionally. The Worker now rechecks `system_authority_grants` against the linked numeric application user before invoking this RPC or the paired Supabase Auth mutation from the technician update/delete routes, so the active owner technician cannot be changed or removed by a non-owner lifecycle caller.
- `create_project_workspace(...)`: service-role-only, `SECURITY INVOKER` creation of a project, its areas, and allocation targets in one transaction. Any invalid row or uniqueness conflict rolls back the complete project plan.
- `save_project_configuration_catalog(...)`: admin-only full catalog upsert with a project-scoped optimistic version, stable ID allocation, no-delete completeness checks, bounded request-correlated auditing, and optional fingerprint-bound atomic idempotency replay. Default execution is revoked; only `service_role` may call it after Worker authorization.
- `save_project_configuration_draft(...)`, `propose_project_configuration(...)`, and `publish_project_configuration(...)`: version-checked configuration lifecycle commands. Publication is admin-only, immutable, audited, and fingerprint-idempotent.
- `adjust_project_site_baseline(...)`: active-admin-and-system-owner-only source adjustment. It locks and version-checks the registry, prevents reductions below persisted execution facts, advances the project and school source revision, writes append-only adjustment/audit rows, and binds replay to a SHA-256 command fingerprint. It does not rewrite a published snapshot; the caller creates a new draft and follows the existing publication/change-request lifecycle.
- `save_project_change_request_draft(...)`, `propose_project_change_request(...)`, `decide_project_change_request(...)`, and `apply_project_change_request(...)`: controlled change lifecycle; application publishes a new snapshot and preserves every prior baseline.
- `set_project_uploader_access(...)`: admin-only optimistic grant/revoke command validating the target uploader and writing structured project audit metadata atomically.
- `upsert_project_execution_team(...)`, `assign_project_sites_to_team(...)`, `assign_project_site_technician(...)`, and `execute_project_site_action(...)`: service-role-only project execution commands with project-consistent keys, role scope, row locks, optimistic versions, append-only events, and audit.
- `read_project_progress(...)`: bounded published-baseline report for internal roles or an explicitly linked customer; it produces the shared school/equipment percentages and safe rows.
- `submit_project_customer_school(...)`: service-role-only idempotent customer school submission transaction that revalidates customer/project/school ownership, optionally creates the linked complaint, and writes private file metadata plus audit history atomically.
- `create_project_site_import_preview(jsonb, jsonb, jsonb)`: service-role-only, narrow `SECURITY DEFINER` transaction owned by `postgres` with `search_path=''`. It locks and validates the target project, validates submitted area and active project-area-city ownership, invokes the private legacy preview insertion, and atomically attaches the guarded canonical city code and education office to exactly those persisted rows before returning summary-only JSON. Default `PUBLIC`, `anon`, and `authenticated` execution is revoked and only `service_role` may execute it; `service_role` still has no direct `UPDATE` privilege on immutable `project_site_import_rows`. The legacy preview entry point is private and has no execute grant to `service_role` or public roles, so it cannot bypass the project/area/city/lock protections.
- `commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)`: the only executable service-role-only school-import commit RPC. Its final restricted wrapper preserves project/city locking and legacy reconciliation/audit/idempotency behavior, then stamps mutable source equipment targets with stable identities, the current source import, presence, and `baseline_unit_count = planned_unit_count`. It never rewrites published configuration snapshots. The renamed `commit_project_site_import_legacy`, `commit_project_site_import_city_validated`, and `commit_project_site_import_city_locked` implementations have `EXECUTE` revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`; they are callable only from the final database wrapper, preventing a backend caller from skipping city or baseline guards.
- `create_project_plan_proposal(bigint, integer, integer, uuid, jsonb, jsonb, bigint, jsonb)`: service-role-only, `SECURITY INVOKER` proposal transaction that locks and verifies the exact source/profile revisions, assigns the next project version, persists its immutable summary/area snapshot, and appends the proposal audit record.
- `approve_project_plan(bigint, bigint, integer, jsonb, text, bigint, jsonb)`: service-role-only, `SECURITY INVOKER` approval transaction that rejects a non-proposed, stale-source, or stale-profile candidate, applies justified area overrides, supersedes an existing approval, approves the candidate, and appends the approval audit record.
- `append_order_message(...)`: service-role-only, `SECURITY INVOKER` append of one internal order message and its service-order audit entry in the same transaction.
- `get_technician_manager_team_summary(bigint)`: stable, `SECURITY INVOKER` aggregate for one verified top-level
  technician manager. It returns only that manager and directly linked active members with bounded ordinary-order,
  follow-up, and open project-school counts. `PUBLIC`, `anon`, and `authenticated` execution are revoked; only the
  Worker's backend `service_role` may execute it after route authorization.
- `get_technician_workspace_summary(bigint, date)`: stable, `SECURITY INVOKER` aggregate for one technician user and
  operational date. It derives self or top-level-manager/direct-team scope, includes the established imported-return
  exception ownership rule, and returns exact task/device/receipt counters. `PUBLIC`, `anon`, and `authenticated`
  execution are revoked; only the Worker backend role may execute it after route authorization.
- `set_service_order_warehouse_receipt(bigint, bigint, boolean)`: service-role-only, `SECURITY INVOKER` atomic receipt update. It locks the order, proves that the actor is a top-level manager and that the current assignee is that manager or a direct active member, rejects terminal work, and appends the receipt event without a read-modify-write race.
- `complete_user_password_change(bigint, uuid)` and `require_user_password_change(bigint, uuid)`: service-role-only, `SECURITY INVOKER` transitions for the persistent password-rotation state. Both bind the numeric application identity to the exact Supabase Auth UUID and increment `session_version`.
- `execute_compat(text)`: temporary restricted bridge for the remaining SQL-shaped provider-integration and desktop-control paths. `ordersService` and the Excel import lifecycle are no longer consumers. The Worker creates its compatibility binding only when `SUPABASE_SQL_COMPAT_ENABLED=true`; remove the flag and function after the remaining callers are migrated.
- `set_updated_at()`: shared timestamp trigger helper with a fixed search path.

Privileged functions must revoke default `PUBLIC` execution and grant only the intended backend role. Do not introduce `SECURITY DEFINER` as a shortcut around authorization.

Archive rows include the provider identifiers and return-workflow fields present on active orders. Legacy references are backfilled from structured `SO ID`/`WO ID` note lines where available; bounded lookup and restore preserve the original operational identity.

Order intake uses backend-owned reference catalogs: `operational_regions`, `operational_cities`, `order_sources`,
`order_intake_channels`, and `order_import_methods`. `service_orders` stores the stable catalog codes separately as
`city_code`, `order_source_code`, `intake_channel_code`, and `import_method_code`; the legacy `city`, `source`, and
`import_source` fields remain temporarily for display and old-client compatibility. Catalog tables are RLS-enabled,
backend-only, and changes are recorded in append-only `reference_catalog_audit_events`. Archive triggers preserve
the four codes across archive and restore. Catalog rows are disabled instead of deleted once referenced.
Provider spelling variants remain aliases of one stable city code (for example, `Ras Tanurah` maps to
`ras_tanura`) so technician coverage, filters, and assignment eligibility use the same operational identity.
The manual-intake operations view uses partial `service_orders` indexes for each effective task-date branch
(`scheduled_date`, then `preferred_date`, then `created_at`) where `import_method_code = 'manual'`. This keeps the
dedicated customer-service queue bounded without adding a redundant order table or changing existing order identity.

Managed account, technician, legacy identity-read, and Excel import lifecycle routes are not consumers of `execute_compat`. The `identity` adapter reads application users, workspace roles, and technician linkage for login/session/admin flows. Audit logging, audit-list reads, notification records, notification recipients, task summaries, push subscriptions, and service-order reads and mutations use explicit adapter operations backed by scoped PostgREST requests or purpose-specific RPCs. This includes provider/mobile order matching, technician assignment, closure state, and order-photo metadata. The D1 SQL implementations remain behind the explicitly selected D1 provider.

## Access Model

- Public-schema tables have RLS enabled.
- `zamil_orders` is a legacy backend-only compatibility table. Its historical
  anonymous read/write policies are removed and `PUBLIC`, `anon`, and
  `authenticated` have no table privileges. Current Zamil ingestion is owned by
  the Worker and writes operational records to `service_orders`; the backend
  role retains only `SELECT`, `INSERT`, and `UPDATE` on the legacy table.
- The four school-import tables have RLS enabled; `anon` and `authenticated` have no table privileges. After revoking inherited/default table access, the backend `service_role` receives `SELECT, INSERT, UPDATE` on `project_site_imports` and `project_site_equipment_targets`, but only `SELECT, INSERT` on immutable `project_site_import_rows` and `project_site_import_issues`. It receives sequence `USAGE` only for the two identity-backed tables. No school-import table grants `DELETE`; isolated Staging E2E cleanup uses an exact linked-database transaction after proving the live project prefix rather than broadening the Worker Data API role.
- Both public school-import RPCs revoke execution from `PUBLIC`, `anon`, and `authenticated` and grant it only to `service_role`. Every renamed preview/commit implementation is also explicitly revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`; only its final public boundary can invoke it internally.
- Configuration, controlled-change, uploader-access, execution, evidence, command-receipt, and customer-access tables have RLS enabled. They grant no direct `anon` or `authenticated` access; only narrowly required table/sequence privileges and RPC execution are granted to the backend `service_role` after Worker authorization.
- The three planning tables have RLS enabled and no direct `anon` or `authenticated` privileges. Planning table access and both planning RPCs are backend-only; the Worker authorizes `admin` and `operations_manager` before using its Supabase secret role.
- Direct browser table access is not part of the current application flow.
- Complaint tables have RLS enabled with no `anon` or `authenticated` privileges. The Worker backend role has only
  the table/sequence privileges needed for bounded reads and the three atomic RPCs; it receives no complaint delete
  privilege, and all three RPCs revoke default `PUBLIC` execution.
- Customer-engagement tables have RLS enabled and no `PUBLIC`, `anon`, or `authenticated` privileges. Append-only
  interaction/feedback tables grant the backend no update or delete privilege; mutable follow-up/coordination tables
  grant only the update access their current-state role requires. Both engagement RPCs are backend-only.
- The API Worker uses the modern backend-only Supabase secret key and performs application authorization before persistence. New deployments do not use legacy `service_role` keys.
- If direct authenticated Data API access is introduced, add table-specific ownership policies; `TO authenticated` alone is insufficient authorization.
- Storage buckets have their own policies and are separate from table RLS.

## Migration Workflow

1. Confirm the target ref.
2. Create a descriptive migration using the Supabase CLI.
3. Apply/test locally where practical.
4. Run a Staging dry-run.
5. Push to Staging only.
6. Verify local/remote migration parity.
7. Run security and performance advisors.
8. Exercise the affected API path against Staging.
9. Request separate approval before any production migration.

Never edit an already-applied migration to change deployed history. Add a forward migration instead.

## Data Design Rules

- Use foreign keys for lifecycle ownership and document delete behavior.
- Use `timestamptz` for instants and `date` for business calendar dates.
- Use `jsonb` only when the value is structurally variable; promote frequently queried attributes to typed columns.
- Store normalized provider identifiers separately from provider payloads.
- Preserve idempotency keys/external IDs for imports and webhooks.
- Index foreign keys and measured filter/sort patterns; verify with query plans under representative volume.
- Do not store plaintext passwords, API tokens, OTPs, or provider secrets.

## Concurrency and Background Work

- Multi-row assignment changes use the transactional batch RPC.
- Import workers claim bounded chunks and record retries.
- Queue delivery is at-least-once in practice; database effects must be idempotent.
- Uniqueness constraints, guarded updates, and transactional RPCs are preferred over process-local locks.

## Storage

Staging has an isolated `rentit-files-staging` Supabase Storage bucket and an isolated Cloudflare R2 bucket with the same environment suffix. The active Staging object path uses the Worker-native `FILES_BUCKET` R2 binding; Supabase Storage S3 credentials are not reused or substituted with R2 credentials. Production objects must never be referenced by Staging configuration.

Public object URLs are allowed only for content intentionally classified as public. Sensitive customer or technician evidence should use private objects and signed/proxied access.

`service_order_photos.image_url` stores only an owned object-storage reference, never image bytes or a `data:` URL.
The storage-reference check is initially `NOT VALID`: it blocks new inline rows while preserving legacy inline
records for a separately approved, backup-backed object-storage backfill. Validate the constraint only after that
backfill reports zero inline rows and every migrated object has passed a read-back check.

## Verification Commands

Supabase CLI changes over time; confirm flags with `--help`. Typical Staging checks are:

```bash
npx supabase projects list -o json
npx supabase migration list --linked
npx supabase db push --linked --dry-run --yes
npx supabase db advisors --linked --type security --level warn
npx supabase db advisors --linked --type performance --level warn
```

The repository contains production database credentials in local ignored files. Never print these files. Rotate any credential that has appeared in logs or chat.
## Central service-device catalog

`service_device_types` is the shared source of truth for order-intake device choices. `service_device_catalog_state` supplies optimistic revision control, while changes are recorded in `reference_catalog_audit_events`. Browser roles have no direct table or function privileges; the Worker uses the backend service credential and the guarded `replace_service_device_catalog` RPC.

## System-owner order control foundation

`service_orders.control_version` is a non-negative server-owned optimistic token. A `BEFORE UPDATE` trigger advances
it for every mutation, so provider synchronization and ordinary operational writes invalidate stale privileged
dialogs as well as concurrent owner commands. `service_order_archives` carries the same field for the future
lossless archive/restore command contract.

`service_order_control_events` is the append-only before/after trail for the nine approved system-owner actions. It
stores the stable order identity without a lifecycle foreign key so its history survives archival. RLS is enabled;
`PUBLIC`, `anon`, and `authenticated` have no privileges, and `service_role` receives only `SELECT`, `INSERT`, and
sequence usage. No update or delete privilege is granted to the application backend.

`apply_system_owner_order_command` is an invoker-rights RPC executable only by `service_role`. It rechecks the active
admin identity and `system_owner` grant inside the transaction, locks the order, compares `control_version`, validates
the exact confirmation reference and action payload, and writes the order mutation plus both audit records atomically.
It supports seven dependency-safe actions. Archive and restore fail closed until all order-owned records and files have
a lossless transaction/outbox contract.

## Inactive multi-manager assignment policies

`20261031002951_assignment_policy_foundation.sql` adds RLS-enabled backend-only tables: `assignment_policy_state`, `assignment_area_policies`, `assignment_manager_limits`, `assignment_area_managers`, `assignment_policy_events`, and `assignment_capacity_ledger`. Policies use canonical `operational_cities.code` and an optional normalized district key, inclusive date ranges, balanced/priority strategy, and an optional Excel preference/match-only mode (default disabled). Each policy has multiple unique manager memberships, independent enabled flags, priorities, order limits and device limits. Global manager limits apply across areas in the future engine. Zero is a valid blocking limit; missing limits are rejected.

`save_assignment_area_policy` locks the singleton catalog version, rejects stale commands and overlapping enabled policies for the same exact city/district scope, validates active top-level manager identities, replaces only that policy's memberships, and records a full immutable snapshot in the same transaction. A district override and city default may coexist; the future engine must resolve the more specific scope. Global-limit changes are catalog-wide and invalidate every prior snapshot. Editing existing memberships retains historical state in the audit snapshot. The service role has no audit update/delete or ledger write privilege. Both RPCs are invoker-rights with empty search paths and revoked public/browser execution.

The ledger is seeded from existing non-canceled dated positive-quantity assignments, rolling direct members up to their top-level managers, and cannot claim continuously reconciled capacity: its readiness flag is constrained false. No order mutation triggers are installed in this phase. `read_assignment_capacity_snapshot(date,date)` aggregates current manager/team orders and devices by calendar task date, canonical city and district over at most 31 days, includes completed work, excludes canceled work, and reports incompleteCount for missing dates, quantities, cities or hierarchy (undated assigned work is conservatively reported regardless of the requested window). scheduled_date takes precedence over preferred_date; no created_at fallback is used. Canonical district alias resolution, coverage eligibility, continuous ledger reconciliation, and atomic capacity reservations remain prerequisites to activation. The SQL test harness uses a disposable synthetic database inside the exact local `supabase_db_rentit` container, not Staging or Production:

```bash
node edge-api/scripts/test-assignment-policy-foundation.mjs
```

This harness verifies actual PostgreSQL RPC transactions and grants against a minimal dependency schema; it does not substitute for migration parity/advisors or full-schema integration on Staging.

### Assignment geography compatibility

The assignment geography service uses the active city catalog through the existing named adapter; there is no new migration or backfill in this step. Compatibility aliases include `hofuf -> ahsa`, `bqaiq -> abqaiq`, `al_kharj -> kharj`, `al_ula -> ula`, `unaizah -> unayzah`, and `al_baha -> baha`, and observed Zamil spelling variants. An alias is usable only when its destination exists in the supplied active catalog. Alias collisions fail closed. Existing city fields, coverage settings, and catalog rows are preserved.

### Capacity consumption in the pure policy engine

The policy engine reads the live capacity snapshot rather than the shadow ledger. Global usage includes all cities for the manager and work date; a city policy counts all its districts, while an exact district policy counts its own district. Both area/global order and device limits are hard, with zero blocking assignments. Snapshot duplicates, invalid counts, incomplete facts, and a date outside the bounded snapshot window produce review rather than assumed zero usage. Batch projections are local copies only and require database revalidation at commit.

### Atomic assignment policy previews

`20261031005136_assignment_preview_atomic_commit.sql` adds RLS-protected backend-only `assignment_policy_previews` with UUID identity, actor, policy version, entries, ten-minute expiry, and a unique actor/idempotency key plus saved result. Both RPCs use SECURITY INVOKER with empty search_path and revoke browser/PUBLIC execution. Execution requires READ COMMITTED, takes a coarse write-conflicting order-table lock with a three-second lock timeout, revalidates facts and capacity directly from orders, and invokes the existing assignment/outbox transaction. Domain conflicts roll back the whole batch and return reason codes; infrastructure errors propagate without partial writes. Shadow ledger readiness remains false.

A disposable local SQL concurrency harness is available as `node edge-api/scripts/test-assignment-atomic-commit.mjs`. It uses the real historical assignment RPC against synthetic dependency tables and tests overlapping PostgreSQL sessions, idempotency and rollback. Full-schema Staging migration parity, advisors, legacy-writer integration and load evidence are still required before deployment/activation.

### Shared policy manager facts and candidate workflow

`20261031005844_assignment_policy_manager_facts.sql` adds RLS/backend-read-only `assignment_coverage_region_cities`, explicit compatibility memberships for the four legacy coverage groups, shared `assignment_manager_coverage_city_codes`, a manager/code-context fingerprint, `read_assignment_manager_facts`, and cursor-bounded `list_assignment_policy_candidates`. Facts include canonical available coverage codes and account/hierarchy status; notes and customer details are not returned to HTTP clients. Invalid legacy availability JSON yields no coverage.

The forward migration replaces create/commit preview functions to require/check the manager-context fingerprint and use the same coverage resolver for proposals and transactional revalidation. Old previews without this context become stale. All new helpers are invoker-rights with empty search paths and no browser/PUBLIC execution. The subsequent legacy-writer guard migration supplies database-wide quota checks; source-row conflict handling is described in API.md, and operational validation still gates write activation. See `docs/audits/2026-10-31-assignment-policy-workflow-integration.md`.

### Disabled-by-default legacy writer guard

`20261031011449_assignment_legacy_writer_guard.sql` adds write_guard_enabled=false to assignment_policy_state, statement-level order write triggers, team ownership lifecycle triggers and the admin-only set_assignment_write_guard RPC. All helper functions are SECURITY INVOKER with empty search paths and browser/PUBLIC execute revoked. No existing assignment row or deployed flag is changed by the migration.

After-statement transition tables are reduced to capacity fields only; final consumption and net changes are compared against current area/global order/device limits. Cancellations/deletes/unassignment free usage, completed work still counts, and an existing overload may be reduced without allowing a further increase. Team reparenting/relink/deletion with non-canceled order ownership is blocked pending a history-preserving workflow.

Guard state is row-locked before writes even while disabled to prevent activation races with stale transaction snapshots. Enabled writers require READ COMMITTED and use NOWAIT coarse lock upgrades; contention returns an explicit retry conflict rather than waiting in a lock-upgrade deadlock. This is a correctness-first implementation awaiting full-schema Staging and load evidence, not a scalability claim. Commit of policy previews now requires the guard to be active. Activation verifies complete existing assignment facts, increments policy version, and appends an audit snapshot; production activation remains separately owner-approved.

The disposable PostgreSQL harness now tests real legacy manual/automatic RPCs, direct imports, batch updates, rescheduling, quantities, global cross-city caps, hierarchy ownership, activation races and mixed old/new commit contention in both orders. See `docs/audits/2026-10-31-assignment-legacy-write-guard.md` for exact scope and remaining integration work.

### Explicit automation delegation foundation

`20261031020000_assignment_automation_identity.sql` adds the RLS/backend-only singleton assignment_automation_identity and immutable assignment_automation_identity_events. Default identity is unconfigured/disabled; no account is chosen. An active admin may version an explicit delegation to an active admin/operations_manager account with finite future expiry and a reason. Each change records a snapshot transactionally. The new nullable preview automation_identity_version references its immutable delegation event.

Automation preview/commit RPCs derive the account on the server and revalidate delegation/version/expiry. The ordinary commit also checks automation-marked previews, preventing bypass through its existing signature; human previews remain compatible. Cached same-key results remain reads for otherwise authorized owners after delegation revoke. New assignment audit metadata identifies the real delegated actor and delegation version. This identity migration alone does not implement a scheduler run lease or expose activation/configuration routes; the later run-coordination migration below adds leases without activating scheduling. Local synthetic PostgreSQL evidence is documented in `docs/audits/2026-10-31-assignment-automation-identity.md`.

### Durable automation runs and page fencing

`20261031160453_assignment_automation_runs.sql` adds backend-only RLS-protected assignment_automation_runs, assignment_automation_run_state and assignment_automation_run_pages, plus nullable preview automation_run_id. A singleton coordinator serializes claims; each run freezes its delegated identity/version and Riyadh date scope. A 120-second UUID lease fences new writes and changes on takeover. Settings/cadence and today/today_tomorrow scope are derived in SQL; old settings status/cursor fields do not grant ownership.

`claim_assignment_automation_run`, `prepare_assignment_automation_run_page`, `commit_assignment_automation_run_page` and `release_assignment_automation_run` use invoker rights, empty search paths and backend-only grants. Preparation validates the exact canonical first-500 candidates and 501st-row continuation signal. Decision journals retain order/SO IDs, action, numeric manager ID and reason codes only. Empty and review-only pages have a page ID without an assignment preview.

The original policy commit delegates to a shared core. Run-bound previews require the current run/lease even through generic or identity-only commit entry points. Assignment/audit/outbox writes and page result/cursor advancement share one transaction; domain conflicts retain the cursor and permit replanning. Durable successful page replay also handles concurrent duplicate requests after waiting for the orders lock. Review-only pages revalidate policy, identity, settings and lease before a new commit. Lease expiry or late journal failure rolls back assignment effects. Claim locks coordinator then run only; assignment commit keeps orders/principals/policy/preview/identity/run order and never locks coordinator at completion.

The disposable minimal-schema PostgreSQL harness covers claim races, takeover, fencing, 500-row continuation, concurrent review/empty/assignment replay, late assignment/audit/outbox rollback and permission checks. It does not establish full-schema migration parity or operational load readiness. No real identity is selected and no guard/settings/Worker flag is enabled by this migration. See `docs/audits/2026-10-31-assignment-automation-runs.md`.


### Canonical order cities and explicit historical repair

Migration `20261104000100_service_order_canonical_city.sql` adds a database persistence trigger for service orders, covering Worker, import and external backend writers. Missing city codes are derived only from one active catalog city matched by normalized code/name/alias. Unknown, ambiguous and inactive labels remain unresolved. The original Qassim exclusion is superseded by the owner-confirmed operational-city forward migration below. A changed city label recomputes an unchanged inherited code; an explicitly different nonempty code is preserved for the existing assignment resolver to reject if conflicting. Status-only updates do not silently repair historical rows. No historical backfill runs during migration.

The backend-only `repair_service_order_city_codes(bigint,uuid,text,jsonb)` maintenance RPC fills at most500 missing codes, requires an active primary admin/operations-manager actor, a reason, exact order/version/city/code snapshots and a unique active destination. The assignment write guard must be closed. An operation UUID fences replay through the existing audit log; audit failure rolls back the whole batch. Assigned technician, work date, status and quantities are not edited, and the normal order-version trigger still runs. No public/client execution grant or new table is introduced. This migration is source work; deployment and historical repair state are recorded in the audit report.

### Assignment release provenance and offline preparation

The 2026-11-04 assignment release review records cross-environment history differences in `docs/handoffs/2026-11-04-assignment-release-package.json`. Recovered Production SQL is archived under `docs/migration-provenance/production-2026-11-04/`, outside executable migrations; it must not be replayed as a batch or used to rewrite Staging history. `scripts/prepare-assignment-release-artifacts.mjs <new-directory>` prepares only eight hash-checked SQL review artifacts offline. It neither connects to a database nor approves execution. Empty historical SQL records still require effective-definition comparison; object presence and matching migration names alone do not establish parity.

The original 2026-11-04 assignment release history rehearsal used an append-only explicit eight-migration allowlist: preserve each environment's historical identities and exclude unrelated school migrations. `scripts/test-assignment-release-history.mjs` rehearses actual new SQL and atomic DDL/history registration in disposable local PostgreSQL, including failure rollback and preserved historical metadata. `scripts/sql/inspect-legacy-migration-contract.sql` and `scripts/test-legacy-migration-contract.mjs` support catalog comparison for empty historical SQL entries. This evidence does not authorize remote migration/history repair or establish full legacy parity; see `docs/audits/2026-11-04-assignment-history-contract-and-rehearsal.md` for classified differences and release prerequisites.

The forward migration `20261104000200_assignment_city_resolver_compatibility.sql` aligns SQL city resolution with the existing JavaScript compatibility vocabulary (including Al-hassa -> ahsa), without adding/activating catalog cities or rewriting provider labels. Ambiguous and inactive destinations remain unresolved. The PostgreSQL city regression script compares the complete SQL and JavaScript vocabularies in both directions. The current release contains six policy migrations plus the two city migrations; the original applied city migration remains unchanged.

Migration `20261105210334_assignment_operational_qassim_city.sql` recognizes the existing active `qassim` catalog city independently from `buraidah`, adds `QAS` as a compatibility spelling, and removes only the hardcoded Qassim rejection in SQL city resolution, the statement-level assignment guard and atomic preview commit core. It creates or activates no catalog city, policy or scheduling switch and repairs no historical orders. Active-city uniqueness, permissions, coverage, identity/lease fencing, optimistic versions and hard capacity checks remain required. Historical migrations are preserved. The current assignment review set is the prior eight pinned migrations plus this ninth forward migration; the old eight-file preparation script remains explicitly historical.

The current nine-file review manifest and no-code Dammam pilot contract are documented in `docs/handoffs/2026-11-06-assignment-dammam-activation-review.md`; Qassim correction evidence is in `docs/handoffs/2026-11-06-assignment-operational-qassim-fix.md`. These review artifacts authorize no Production execution.


## Production assignment activation — 2026-11-06

Owner-approved R7 was deployed to Production with all nine reviewed assignment migrations and five active city policies (Dammam, Riyadh, Jeddah, Makkah, Yanbu). This first window covers 2026-11-06 only, with automation delegation expiring at 2026-11-06T21:00:00Z. Periodic VPS execution retains the 60-minute cadence; `runOnNewOrders=false` fences immediate intake paths for this bounded pilot. Shared device caps remain hard and Excel matching is disabled. See `docs/handoffs/2026-11-06-assignment-production-five-city-activation.md` for exact deployment IDs, database/audit evidence, existing advisor findings, closure semantics and rollback. Historical inactive/review sections above describe earlier stages, not the current deployment. The deployment preserves live Production domains, CORS and Web Push values through an isolated deployment configuration; do not overwrite them with historical Wrangler values.


## Reactive assignment candidate — 2026-11-06

The next candidate adds `assignmentAutomationQueueService.js` behind `ASSIGNMENT_POLICY_QUEUE_ENABLED` (false by default in both configurations). Worker Excel/desktop/Android intake now reports `action=queued` after source persistence; this is not a completed assignment and does not increment assigned counts. Disabled/unavailable queues produce audited assignment review without turning source persistence into failure. The queue payload contains only `type=assignmentAutomationWake`, `trigger=interval|new_orders`, and a delegation version; it contains no credentials, caller identity, manager choice or order data. Existing authenticated VPS HTTP calls remain compatible and use the same durable runner directly. No public internal-execution route or forged HTTP token was added.

The queue consumer and five-minute cron enqueue path share enabled/settings/delegation checks. Delayed or old-version wakes are acknowledged without assignment; infrastructure failures, contention, cooldown and partial pages retry deliberately. SQL leases and atomic page results remain the source of deduplication, continuation, cap validation, audit and push-outbox effects. The first minute after a completed run may be coalesced by the existing new-order cooldown; this is prompt queued work, not a guaranteed zero-latency SLA. If publication fails, periodic recovery rescans pending orders. The cron runs every five minutes in Production configuration; activation must explicitly set `automationIntervalMinutes=5`, enable `runOnNewOrders`, and enable the queue flag after validation. Stage bootstrap cron remains empty outside an exclusive rehearsal.

Migration `20261106120948_assignment_reactive_automation_fence.sql` adds backend-only, invoker-rights `claim_assignment_automation_wake(text,integer)`: a delegation-version mismatch rolls back the claim atomically. It also strengthens the existing run assertion so disabling new-order automation rejects already-prepared new-order pages at commit. It activates no policy, changes no operational limit, and provisions no database scheduler or account. The original nine migration files remain unchanged. Production applied these two reviewed forward migrations on 2026-11-06 under explicit owner approval; the original nine migration hashes and all prior history were preserved.

Migration `20261106122558_assignment_revoked_intake_run_recovery.sql` is a forward follow-up: when immediate intake is disabled mid-cycle, the next claim fails that intake cycle and clears its lease so periodic recovery is not stuck resuming a forbidden page. It preserves the original claim lock order, existing cadence and backend-only grants. The reactive candidate therefore adds two forward migrations to the nine-migration Production baseline; applied history is not edited.


Production release evidence (2026-11-06): API version `890ed04d-ddbc-451d-9b80-37ac6b7a0bfd` enables the tested reactive queue, `runOnNewOrders=true` and `automationIntervalMinutes=5`, preserving the five-city policy version 11 and existing limits. Delegation expiry remains `2026-11-06T21:00:00Z`; deployment does not extend it. Existing frontend version `12781259-d58c-4d05-8dc8-fecc40354522` includes the reviewed closure monitor, technician workspaces and operational guide; all 13 served build assets matched the saved Production build. These are dated release facts, not source defaults. See `docs/handoffs/2026-11-06-assignment-reactive-production-release.md` for rollback, live checks and limits.

Owner-approved Production extension at 2026-11-06T12:57:19Z supersedes the earlier expiry: delegation version 2 expires at `2026-11-07T21:00:00Z` (00:00 start of 8 November, Asia/Riyadh), and the same five active city policies are valid through 7 November, policy version 16. Manager caps, priority, disabled Excel mode, five-minute cadence and published runtime versions are unchanged. No automatic renewal. See `docs/handoffs/2026-11-06-assignment-production-extension.md`.


Read-only Production security verification (2026-11-06): `kumeel-media` and `rentit-files` Storage buckets are public; no object contents were read or bucket settings changed. `rls_auto_enable()` is an event_trigger SECURITY DEFINER with anon/authenticated EXECUTE; `execute_compat(text)` has neither public role grant. A private-file access migration is required before closing existing public URLs; no database migration was made in this security phase. See `docs/security/2026-11-06-security-hardening-phase-1.md`.

## Manual assignment exception — local candidate, 2026-11-07

`20261107052819_manual_assignment_operational_override.sql` separates authorized manual intent from automatic policy enforcement. The backend-only invoker RPC verifies the active actor and workspace role, requires a reason, acquires the existing order serialization lock with NOWAIT before updating, and installs a transaction-local context scoped to exactly one order. The statement guard verifies actor, row scope, unchanged assignment facts, target manager and coverage, then permits the manual capacity/scope exception. The context is restored before subsequent work; transactional errors roll back writes and context. Unmarked writers continue through `assignment_guard_check_automatic_changes`, preserving hard automatic limits. This is not a role grant or a globally disabled guard.

Review-only automation pages no longer take an order-table write lock. They retain principal, policy, settings, identity and run fencing; a run-row lock and durable page reread serialize duplicate completion. Pages that actually assign orders retain the existing serialized capacity checks. Manual contention produces a retryable conflict rather than waiting for a statement timeout.

No order data, policy activation, delegation expiry, grants to browser roles, or deployment state is changed by this local candidate. The long VPS import transaction and provider history/chat mapping are separate outstanding repairs. A verified backup and exact owner approval remain required before applying this migration to Production.

## Assignment guard scope

`assignment_guard_check_changes` governs who receives work. A write that keeps an order with the same team (a date, city or device change) skips policy and daily-limit checks, because moving owned work is an operational decision; it still rejects facts that would block capacity checks for the team. Giving an order to a different team, outside the manual assignment path, keeps every check. `reconcile_zamil_export(jsonb)` is read-only and compares export rows with stored orders.

### Local task-date ownership follow-up — 2026-11-13, not remotely applied

`20261113162751_manual_order_task_date_ownership.sql` replaces only the existing
`get_technician_workspace_summary(bigint,date)` body: explicit `internal_direct` orders
prefer `scheduled_date`, then `preferred_date`, before historical note dates. Other orders
retain the existing provider-note precedence. Actor/direct-team scope, terminal-status
classification, RLS ownership, SECURITY INVOKER, empty search_path and backend-only EXECUTE
remain unchanged. No rows are backfilled or copied. Existing applied migrations are untouched.
The forward change passed a real local Postgres test of manager/member scope, provider versus
local date ownership, repeat application and grants; it was also exercised after the full
148-file local schema chain. No Staging/Production migration or advisor run is implied.
Before any approved remote rollout, verify history, function provenance and remote advisors.

### Local import-preview consumption follow-up — 2026-11-14, not remotely applied

`20261113204556_atomic_import_preview_consumption.sql` replaces `create_import_job(jsonb,jsonb,text)`.
When a preview ID is supplied, its row is deleted/locked before inserting the job and chunks;
no matching row raises `PT409 IMPORT_PREVIEW_UNAVAILABLE`. A failed job/chunk transaction
restores the preview. It preserves the optional preview-less contract, validation, return
shape, invoker security, empty search_path and backend-only grants; no new table or data
backfill. A real PostgreSQL regression demonstrates two jobs with the old function, one
with the replacement, and rollback/retry recovery. The migration was applied only to the
isolated local fixture after the prior 149 files. Remote parity/advisors remain rollout gates.

### Local Zamil capture-order candidate — not remotely applied

Migration `20261113212513_zamil_capture_ordering_fence.sql` adds backend-only, RLS-enabled
`zamil_capture_cycles`, `zamil_capture_control`, `zamil_capture_items` and
`zamil_source_watermarks`. `begin_zamil_capture(integer)` serializes source capture ownership
before any fetch, using database time and a bounded lease. Expired owners cannot seal.
`seal_zamil_capture(bigint,jsonb)` freezes normalized per-WO input (SO only when WO is absent);
duplicate identities are rejected. It participates in the runner's job/chunk transaction.
`abort_zamil_capture(bigint)` releases a failed capture without relabeling its data.
Since `20261114105052_zamil_identity_capture_leases.sql` (local B8) that global lease is used only by bulk runner
cycles (`zamil_capture_cycles.kind = 'bulk'`). Single-order HTTP captures call
`begin_zamil_identity_capture(jsonb,integer)` and lease only the identities they observe (at most four; TTL up to
600 s) in `zamil_capture_identity_leases`: different orders proceed in parallel, the same order returns
`ZAMIL_CAPTURE_BUSY`, and a single capture may seal only its leased identities. Because bulk and single windows can
now overlap, `claim_zamil_capture_item` returns `stale` when the previous watermark's capture sealed after the
current capture started; the stored observation is kept (HTTP writers get 409 and retry, the runner records
`SOURCE_CAPTURE_STALE`). `20261114105713_zamil_captured_write_bounded_lock.sql` makes the three captured HTTP
writers wait up to `lock_timeout = 3s` for the `service_orders` share-row-exclusive lock (the assignment commands'
existing pattern) instead of failing immediately with NOWAIT; the runner keeps NOWAIT with chunk retry.

`claim_zamil_capture_item(bigint,jsonb)` validates immutable JSONB content and atomically
advances a per-identity watermark in the order-write transaction. Older/replayed claims do
not authorize another write. The current transaction ID and a database-generated nonce
bound to transaction-local context bind the order guard to a real claim; a setting alone
does not authorize it. The nonce also prevents historical transaction-ID collisions after
a restore from accidentally authorizing a write. Captured input is immutable; watermarks
cannot be rewound. RLS has no direct-client policy; all new functions use SECURITY INVOKER,
an empty search_path and backend-only EXECUTE. Existing applied migrations are untouched.

The service_orders guard covers inserts and changes to provider identity/source, appointment
dates, zamil_status, zamil_history_json and closure classification for Zamil records, including
legacy provider_otp records without a populated provider_id. Since `20261114102526`, classification goes through
`zamil_capture_guard_applies(provider_id,source,import_source,closure_policy)`: a literal `zamil` in any of the three
source fields is always guarded; `provider_otp` is guarded unless one of those fields names an explicit non-Zamil
`order_sources` code or alias (or `other_company:<name>`). Live Excel imports store `provider_otp` for every row
without a policy, including customer-service sources, so without this rule every non-Zamil Excel import failed with
`ZAMIL_CAPTURE_REQUIRED`. Blank-source legacy rows and unrecognised labels such as `excel` stay guarded. It deliberately permits local
assignment/status/time-slot/coordination changes; this is not a replacement for API role,
terminal-order or closure authorization. SQL administrators remain trusted. Capture ordering
is local observation ordering, not an upstream Zamil revision or proof of consistent source
pages. Historical rows are not assigned invented versions. No remote advisor result is claimed.

Do not apply this migration remotely until all protected HTTP/closure writers have a compatible
contract, old workers and queued jobs have an explicit transition plan, and rollback is approved.
Snapshots retain backend-only source data; retention/pruning and measured storage/load limits
remain release work. Removing the guard alone would remove ordering guarantees.

### Local captured HTTP writes — phase B3, not remotely applied

Migration `20261113215632_zamil_captured_api_writes.sql` adds no table. Its backend-only
`apply_zamil_captured_write(bigint,jsonb)` seals a server-fetched observation and applies its
whitelisted source patch under the same transaction-bound claim. It locks the order-write
table consistently with the VPS writer, validates identity and observed status/date/assignment/
timestamp/version, and rejects conflicting creation rather than duplicating a WO. Timestamp
expectations use timestamptz comparison, preserving PostgREST precision. A replay returns the
saved row; a no-op advances the fence without audit churn. Failure rolls back seal, watermark
and order changes. Unrecognized patch keys cannot set arbitrary columns or server versions.

`guard_zamil_closure_source_date()` protects date changes during a recent installed/OTP
submission lease. It does not block local completion evidence or replace authorization.
The original capture migration is unchanged; both new functions are SECURITY INVOKER with
empty search_path and backend-only EXECUTE. Active HTTP/queue ingestion and closure were tested
on the full 152-file local schema using real PostgREST. Remote migration parity/advisors,
archive/reference-control compatibility, retention and measured concurrency remain release gates.
No historical terminal order is reopened to repair a prior Installed/completion mismatch.

### Local B4 migration — archive snapshot and captured owner references

`20261114092324_zamil_archive_and_reference_capture.sql` adds immutable `snapshot_json` / `snapshot_version` to `service_order_archives`. New snapshots omit the cached provider OTP. Existing legacy archives remain version 0; missing historical fields are not reconstructed. A dependency guard refuses deletion during archiving when a current single-column foreign-key child exists, preserving the parent and children by rolling back. It does not archive an entire relationship graph; owner archive/restore controls stay disabled.

`restore_zamil_captured_archive` verifies the actor and exact archive snapshot, consumes the captured source claim, restores the original identifier/business snapshot, invalidates old command versions and consumes the archive in one transaction. Terminal status, completion and historical dates remain unchanged; OTP is cleared. Failure after insertion rolls back the inserted order, capture claims and archive consumption. The Worker supplies one `archive_restored` audit entry in the restore patch. No Supabase product writer creates archive rows today; existing rows predating `20261114092324` carry `snapshot_version = 0` and are routed to review. `guard_order_archive_dependencies` also counts cascading children such as `notifications.related_order_id`, so an order with its automatic notification cannot be archived.

`apply_zamil_reference_correction` requires an active system owner and wraps the existing audited command. A narrowly scoped nonce-bound claim permits the reference update. The old source identity receives a detach watermark; the new source identity supplies current history and, for open orders, the source date. Provider closure/OTP proof is cleared when the work-order identity changes. Closed orders retain historical dates. Both rejected commands and stale versions must leave the order and control journal unchanged. Functions remain invoker-security with explicit backend grants.

A synthetic PostgreSQL 17 dump/restore rehearsal is local evidence only, not a verified Production backup or rollback plan. See the B4 audit report for scope and remaining acceptance gaps.

## Operational archive — local B11 (not deployed)

Migration `20261114164405_operational_order_archive.sql` adds nullable `archived_at timestamptz`, `archived_by_user_id` (users FK) and `archive_reason` to `service_orders`. A coherence/terminal constraint and backend-only invoker trigger protect the fields. `apply_system_owner_order_command` performs archive/restore on the same parent row under owner authorization, row/version locks, reason and reference checks; it changes only archive metadata, version, timestamp and audit. No parent move/delete or child rewiring occurs. A failed audit rolls back the change. Raw metadata edits and deletion of archived parents are refused. Ordinary business fields of an archived parent are read-only; captured provider status/history, update timestamp and audit may refresh.

Operational list predicates and both `operations_summary` and `operations_dashboard_analytics` exclude hidden rows. Already saved day snapshots are unchanged. Source identity and reference lookups retain archived rows to prevent duplicate creation and automatic unhiding. The legacy `service_order_archives` table and its snapshot/review rules remain separate. No speculative index was added; measure the visible/archive list queries on Staging before choosing one.

Local rehearsal applied Staging's 148 named migrations plus the 12 B10 package files and this migration (161 files) on a fresh synthetic PostgreSQL 17 instance. This is not a remote migration or Production backup. The package now has 13 proposed migrations, awaiting review/explicit remote authorization.

### C1 local geography conflict repair

Migration `20261114173133_project_geography_nonretryable_version_conflict.sql` redefines the existing `save_project_geography(bigint,integer,jsonb,jsonb,bigint,text,jsonb,text,text)` with only its explicit domain-conflict error changed from SQLSTATE 40001 to PT409. Its existing SECURITY DEFINER context, owner, search path, locks and backend-only grants are unchanged; this is not a new privilege elevation. A permanent real-Postgres regression compares full definitions except that code and verifies authority metadata and zero stale-command writes. Local PostgREST HTTP returns bounded 409. The original migration is unchanged.

The local reconstructed Staging chain now has 162 files / 14 proposed new migrations. School import omission preserves absent-site quantities/presence as reconciled in the three already-applied Staging migrations; a fresh environment must include that complete baseline, not infer equality from migration counts. No remote change occurred.


### Local C2 snapshots, 2026-11-14

No schema migration. New end-of-day snapshot `orders_json`/issue JSON preserves the explicit report-export projection (source, address, original appointment slots, closure policy, device/service detail). Prior stored snapshots stay unchanged and can still lack previously omitted fields. Daily report SLA-risk counting is aligned in Worker code with the existing `operations_analytics` delayed/suspended-or-recorded-exceedance predicate; analytics SQL is unchanged.


### C4 local message window and home content, 2026-11-15

No schema migration. order_messages uses the existing order_id filter and newest200 (created_at DESC,id DESC), reversed for chronological presentation; previous rows remain stored. Existing append_order_message still writes message plus audit in one transaction. Homepage writes to home_settings.stats_json now tag contentVersion4, matching the existing read threshold; existing version2/3 rows are not silently upgraded or copied. Approved-owner functional portal acceptance is not evidence of applied migrations or a Production change.

## Internal message event transaction — C5 local candidate

Migration `20261115085420_internal_order_message_notifications.sql` replaces `append_order_message(bigint,text,bigint,text,text,jsonb)`, preserving SECURITY INVOKER, empty search_path and service_role-only execution. It locks the service order, validates active actor/workspace and technician scope, then writes message, audit, inbox and outbox atomically. Any notification failure rolls the entire transaction back. No exposed table, RLS policy or index is added. `deliveryOutboxIds` is added to the returned JSON so the Worker can dispatch after commit.

Migration `20261129190000_order_message_idempotency.sql` adds the nullable `order_messages.client_message_id uuid` with the partial unique index `uq_order_messages_actor_client_message (actor_user_id, client_message_id) where client_message_id is not null`, and replaces `append_order_message` with `append_order_message(bigint,text,bigint,text,text,jsonb,uuid default null)`. The body is the `20261115085420` function plus one step after the actor and access checks: with a key, an advisory lock per actor and key, then the stored message for the same order and text is returned with `replayed: true` and no new notification, and any other reuse raises `ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED`. Six-argument calls still resolve. It supersedes the recovery branch's `20261119120000_order_message_idempotency.sql`, which was never applied to Production and would have dropped the 2026-11-15 recipients and push intents.

Recipients follow the owner decision recorded in API.md; each message produces one inbox row and push intent per distinct active recipient, excluding its author. The outbox payload records messageId; previews contain the order reference rather than private note contents. Repeated HTTP note creation remains separate from replaying a durable delivery intent. Apply this migration before deploying the updated Worker, after reviewing current remote history. This local package has15 proposed migrations and the full synthetic chain has163 files; no remote migration or advisor run is implied.

## WhatsApp audit findings — C6, no schema change

Before C7, whatsapp_messages had no unique provider-message constraint, used receipt time for window decisions and overwrote status without source ordering. C6 reproduced those defects on a fresh163-file schema. The C7 migration and contract below correct new processing while retaining historical rows. No automatic historical cleanup or relinking is authorized.

## WhatsApp integrity migration — C7 local candidate

New migration20261115093509_whatsapp_event_integrity.sql adds source_timestamp/status_timestamp (timestamptz) and ingest_version (default0) to whatsapp_messages. Existing rows, duplicates and order links remain untouched. A partial unique index on (phone_number_id,wa_message_id) covers version1 nonempty identities only, so historical duplicates do not break upgrade.

New whatsapp_webhook_events stores immutable-through-processing event keys, provider/source identity and JSON evidence with received_at; RLS is enabled and browser roles receive no grants/policies. The migration grants backend SELECT/INSERT only on this event table. Backend-only SECURITY INVOKER functions ingest_whatsapp_event(text,jsonb), record_whatsapp_outbound(jsonb), reconcile_whatsapp_status(text,text) have empty search_path and explicit public/anon/authenticated execute revocation. Message-level transaction advisory locks serialize inbound replay and status-vs-outbound recording; failed writes roll back the event receipt too. No historical migration is edited, and there is no automatic cleanup or backfill.

Reconciliation derives outbound state from retained source events. Valid read wins over delivered/sent/failed; delivered wins over failed/sent; failed is terminal against sent. Invalid/future source times do not advance state. Repeated status evidence is keyed by business phone/message/state/source timestamp. Unknown statuses remain evidence without promoting delivery. The local package is16 proposed migrations, fresh chain164 files. Apply SQL before the matching Worker under a separately approved release; browser grants/RLS, function ownership, definitions and remote advisors remain deployment gates.

## WhatsApp C8 send/triage persistence — local candidate

Migration20261115100917_whatsapp_send_workflow.sql creates whatsapp_send_intents and whatsapp_link_commands (RLS, no browser grants), and adds link_version/link_origin to whatsapp_messages. Old rows/links are preserved. Seven invoker functions with empty search_path and backend-only execute own authorization, public-result projection, begin/finish/list recovery, phone normalization and link commands. No SQL-text compatibility is added.

The claim is inserted directly as sending in one transaction after validation (there is no persisted prepared gap). A key is unique per business phone/actor; effective provider transport determines the unresolved guard fingerprint, while stable requested-content identity determines key reuse. Transaction advisory locks serialize keys/fingerprints; order locks recheck actor scope/phone. Accepted finish writes C7 outbound row, intent and one audit entry atomically. Known provider acceptance evidence is retained even when final persistence fails; list recovery reuses it inside database transactions, never recontacts Meta. Unknown attempts without evidence cannot reset/retry.

Manual link commands lock a message then affected orders in ascending order, compare version, verify same phone/account/version1 and active admin/operations actor, and store command receipt plus order audit atomically. Old version0 rows and trusted context links are not silently reassigned. Event/message tables retain their existing evidence; no history cleanup/deletion migration is included. The proposed package is17 migrations and the fresh local chain165 files; SQL must precede the matching Worker/frontend after approved remote preflight. Remote parity/advisors and release approval remain outstanding.


### Complaint assignment ownership (owner decision, 2026-11-15)

Technician assignment and field visits belong to the linked service order; the complaint tracks handling only.
Create or select the service order before registering a complaint that needs a visit, and use `linkedOrderId` at intake.
The creation RPC checks customer identity and supplies the canonical order reference. Complaint transitions neither
assign technicians nor change the linked order status, dates, or assignment. Operations/customer service/admin retain
complaint processing and closure; the assigned regional manager follows the queue only. Historical
`assigned_to_technician`/`technician` identifiers describe complaint tracking stages, not a dispatch command.
The legacy complaint technician field is retained for migrated records and is not a new assignment workflow.


### R05 publication re-binds execution facts

`20261116212606_project_publication_rebinds_execution_facts.sql` (Supabase CLI 2.116.0) re-creates
`execute_project_configuration_publication` from its R06 definition, guarded by that body's fingerprint. On every
publication it refuses a baseline below recorded delivered/installed/accepted counts (`PROJECT_EQUIPMENT_BASELINE_EXCEEDED`)
and re-binds `project_site_equipment_executions` to the published configuration, mirroring
`execute_project_site_action`. Before, facts stayed on the superseded version until the school's next action, and the
progress/installation reports (which join on the published version) dropped them, permanently for closed schools. A
one-time repair in the same migration re-binds facts already orphaned when the published baseline covers them (counts,
dates and actors untouched) and reports the number in a NOTICE. Security, search_path, owner and grants are unchanged.
The validation-context count probe on `project_sites` now keeps its `project_site_imports!inner` embed (PostgREST
rejected the committed-import filter without it, PGRST108), which had made every configuration draft save/validate fail.

### R06 project business-conflict correction

`20261116093000_project_business_conflicts_nonretryable.sql` re-creates 22 public project functions (21 names, one
overload) from their reviewed definitions with only the SQLSTATE of 35 deterministic conflict raises changed from 40001
to PT409. A guard first compares each target body's md5 with the reviewed chain and refuses to run on drift; a final
check fails if any public business RPC still raises 40001. Signatures, SECURITY DEFINER/invoker, search_path, owners and
grants are unchanged (verified locally by ACL comparison). `repair_service_order_city_codes` keeps 40001 because it is
called only by direct-SQL operator scripts, not through PostgREST. Fresh (168 files) and upgraded (167 + 1, with
synthetic data) public schema dumps are identical.

### Backup and restore must keep grants

A `public` dump/restore with `--no-privileges` loses every narrowed grant: tables end with no grants (the backend
`service_role` cannot read them) and function ACLs fall back to PostgreSQL's default `EXECUTE` for `PUBLIC`, which
exposes SECURITY DEFINER RPCs to `anon`. `scripts/supabase-backup.mjs` and `scripts/staging-backup-restore-rehearsal.mjs`
therefore keep privileges. The rehearsal uses `scripts/restore-verification.mjs`: it captures the manifest before and
after the dump (and stops if the source changed in between), then compares the restore with that backup point by row
content per table, sequence state, definitions (policy USING/WITH CHECK, full constraint/FK definitions with actions,
indexes, triggers, function bodies and security settings), effective grants with grant options including schema
grants, and owners through an explicit `RESTORE_OWNER_MAPPING`. After a `--no-owner` restore it returns schema `public`
to `pg_database_owner` with PUBLIC usage. One reviewed textual equivalence is listed (pg_dump flattens a nested AND in
`project_planning_profiles_weekdays_valid`). Storage objects are compared by key, bytes (SHA-256) and content type
together with the database references and their access scope.

### R03 follow-up conflict correction

`20261116081230_customer_interaction_nonretryable_follow_up_conflict.sql` replaces
`record_customer_interaction` with the same signature, invoker/search-path settings, grants and transaction logic.
Only its two explicit `FOLLOW_UP_VERSION_CONFLICT` exception SQLSTATEs change from40001 toPT409. Previous migrations
remain unchanged. Existing follow-ups, interaction identities, audit rows and atomic completion/replacement are preserved.
Both engagement list cursors retain the full database timestamp rather than round it through JavaScript Date.
Local acceptance used source-defined RLS/ACLs: interactions remain SELECT/INSERT-only for the backend, follow-ups
SELECT/INSERT/UPDATE, and direct browser roles have no table privileges. Remote parity/advisors remain a deployment gate.

Migration `20261129200000_operations_day_snapshots_service_role_select.sql` grants `SELECT` on `operations_day_snapshots` to `service_role` explicitly. The table relied on default privileges: Production has them (service_role all privileges), Staging did not, so listing snapshots failed with `permission denied` while saving still worked through the `SECURITY DEFINER` function `create_end_of_day_performance_snapshot`. The Worker no longer treats a permission error as missing storage.

### End-of-day follow-up items (daily report completion, 2026-11-29 design)

Migration `20261130100000_end_of_day_action_items.sql` adds `end_of_day_action_items`: one follow-up item per management
action saved at day closing that has a corrective action or a follow-up date.

- Columns: `id bigint generated always as identity primary key`; `snapshot_id bigint not null` references
  `operations_day_snapshots(id)` (the closing snapshot owns the item); `operational_date date not null` (the closed day);
  `manager_technician_id bigint` references `technicians(id)` (null when the action named no existing manager);
  `explanation`, `corrective_action` (`text not null default ''`, at most 2,000 characters each);
  `responsible_person` (`text not null default ''`, at most 200 characters); `follow_up_date date`;
  `status text not null default 'open'` constrained to `open` or `done`; `created_at timestamptz not null default now()`;
  `created_by_user_id bigint` references `users(id)`; `closed_at timestamptz`; `closed_by_user_id bigint` references
  `users(id)`; `closing_note text not null default ''` (at most 1,000 characters).
- Indexes: `(status, follow_up_date)` for the open-items read and `(snapshot_id)`. The three other foreign keys
  (`manager_technician_id`, `created_by_user_id`, `closed_by_user_id`) are unindexed; the advisor finding is accepted
  until a measured query or a parent delete needs them.
- Access: RLS is enabled with no policies; `ALL` is revoked from `public`, `anon` and `authenticated`; `service_role`
  receives explicit `SELECT`, `INSERT`, `UPDATE` (no `DELETE`, no reliance on default privileges). Only the Worker reads
  and closes items.
- Reads: the daily report for date D lists open items created on or before D whose follow-up date is on or before D (or
  unset), plus items closed on D (Riyadh day). Closing is a conditional update `where id = ? and status = 'open'`;
  when it matches no row the Worker reads the row to answer 404 (missing) or 409 with the current item (already done).

The same migration replaces `create_end_of_day_performance_snapshot(...)` with its prior body unchanged except for one
added statement: after the idempotency replay check and the snapshot insert, it inserts the follow-up items from
`p_management_actions_json` in the same transaction. An exact replay returns the stored snapshot before any insert, so
no duplicate items are created; a concurrent replay that hits the unique idempotency key rolls back with the failed
insert and returns the stored snapshot. Manager IDs that do not match an existing technician are stored as null.

### Daily scoring policy v3 (2026-12-01 design)

No schema migration. Policy version 3 is Worker code only (`edge-api/src/services/dailyPerformanceEngine.js`,
`dailyOrderFacts.js`, `dailyDayClose.js`); `read_daily_manager_performance_input` already supplies `statusAtEnd`,
`completedAt` and `completedOnDate`. New snapshots store `policy_json.version = 3`; version-2 snapshots are never
re-scored. Day-close punctuality reads `operations_day_snapshots` (`operational_date`, `created_at`,
`created_by_user_id`, `created_by_role`) for D−6..D in one range query ordered by `operational_date, created_at`
(served by `idx_operations_day_snapshots_date_created`), keeps the first row per date, and reads the closers' names
with one `users` `id=in.(...)` query, because `created_by_user_id` has no foreign key to `users`.

### Day-close reminder and summary claims (gap 8, owner decision 2026-12-01)

Migration `20261201100000_day_close_notifications.sql` adds `day_close_notifications`, the exactly-once claim for the
21:30 day-close reminder and the general-manager summary sent by the Worker
(`edge-api/src/services/dayCloseNotifications.js`).

- Columns: `kind text` constrained to `day_close_reminder` or `day_close_summary`; `operational_date date` (Riyadh day D);
  `status text default 'claimed'` constrained to `claimed` or `sent`; `trigger_source text` (at most 40 characters:
  `cron`, `cron_closed`, `cron_not_closed` or `close`); `recipient_count`, `delivered_count` (`integer >= 0`);
  `claimed_at timestamptz default now()`; `sent_at timestamptz`. Primary key `(kind, operational_date)`.
- Access: RLS is enabled with no policies; `ALL` is revoked from `public`, `anon`, `authenticated` and `service_role`;
  `service_role` then receives explicit `SELECT`, `INSERT`, `UPDATE`, `DELETE`. No browser access.
- Use: the Worker inserts with `on_conflict=kind,operational_date` and `resolution=ignore-duplicates`; only the call whose
  insert returns a row sends. After sending it marks the row `sent` with counts. When no recipient could be reached (or
  the recipients/message could not be read) it deletes the row only while it is still `claimed`, so a later cron run
  retries. A Worker crash between claim and send leaves a `claimed` row that is never retried (at most once, by design).
- The notifications themselves use the existing `create_operational_notification(...)` (in-app row plus push outbox):
  kind `day_close_reminder` with target role `operations_manager`, kind `day_close_summary` with an empty target role.
  System owners are read from `system_authority_grants` (`authority = 'system_owner'`, `revoked_at is null`) joined to
  active `users`.


### E-invoice persistence, step 1 (local candidate, 2026-12-12)

`20261212150000_einvoice_persistence.sql` (design: `docs/einvoice/persistence-design.md`) adds four tables, RLS on, no browser grants, no delete grant for `service_role`:

- `einvoice_units`: one signing unit (EGS) per row with its chain head (`last_icv`, `last_hash`; the first PIH is the SDK constant, base64 of hex sha256("0")). One active unit per environment (`sandbox|simulation|production`). A trigger lets the head move only one step onto an existing document whose PIH is the old head; identity fields are fixed; retiring is final. No deletes.
- `einvoice_issue_jobs`: one row per document key from `documentPlan.js` (`AWR-…:386` etc.); status `pending → issued|failed|blocked`, `failed|blocked → pending`; `issued` is final and needs the matching document. No deletes.
- `einvoice_documents`: insert only (update, delete and truncate refused, also for the superuser). A trigger checks the unit is active, `icv = last_icv + 1` and `pih = last_hash`, the job is pending with the same request and type, `xml_sha256` is the SHA-256 of `signed_xml`, and a 381 references a 386/388 of the same request (a 388 may reference only a 386, or nothing for a company invoice).
- `einvoice_submissions`: insert only, one row per reporting or clearance attempt; the result must match the kind; the cleared XML is stored only for `CLEARED*`.

Functions (`security invoker`, empty `search_path`, `service_role` only): `einv_open_unit`, `einv_read_chain_head`, `einv_enqueue_issue_job` (idempotent per key) and `einv_commit_document` (locks unit then job; refuses a moved head with `PT409 EINV_CHAIN_HEAD_MOVED` and stores nothing; a retry of an issued key with the same hash returns `replayed: true`). Checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/einvoice_persistence.sql` (as `service_role`, rolled back) and race `einvoice_chain` in `supabase/tests/aw_finance_concurrency.sh`. Not applied to Staging or Production.

### Installation pricing and accruals, phase 2 (local candidate, 2026-12-12)

`20261212160000_installation_pricing_accruals.sql` (plan: `docs/superpowers/plans/2026-12-12-installation-accounting-implementation-plan.md`; findings and owner decisions: `docs/superpowers/plans/2026-12-12-installation-accounting-phase1-findings.md`) adds five tables, RLS on, no browser grants, no delete grant:

- `installation_settings`: one row; `start_date` (default 2026-12-01). Orders that qualified before it get no accrual.
- `installation_entity_sources`: maps a source key (Zamil, or another order source) to a company `customer_accounts` row. An unmapped source blocks the claim with `ENTITY_UNMAPPED`.
- `installation_price_rules`: versioned price per side (`claim` to the entity, `pay` to the contractor), work type (`Installation|Delivery`), optional city and, for `pay`, an optional top-level contractor; basis `per_unit` (times `ac_count`) or `per_order`; `effective_from`; `auto_approve` (off by default). One active rule per scope and date. Only status (retire, final), `auto_approve` and `version` may change. Priority: contractor-specific, then city, then general; ties go to the latest `effective_from`.
- `installation_accruals`: one row per order and side (`unique (service_order_id, side)`). Status `blocked → suggested → approved`, any to `reversed`, and `reversed` back to `blocked|suggested` when the order qualifies again. The contractor (top-level manager via `aw_contractor_for_technician`) is captured once and kept. An approved row's amounts, rule and contractor never change; a later price rule affects only open rows.
- `installation_accrual_events`: insert only; `captured`, `repriced`, `approved`, `auto_approved`, `manual_priced`, `reversed`, `requalified`.

An order qualifies when its work type is `Installation` or `Delivery`, and: for Zamil, `status = 'completed'` and `zamil_closure_status = 'closed'` (date `coalesce(zamil_closed_at, completed_at)`); for other sources, a `completed_at`. Time columns are read through `inst_parse_ts(text)` because `service_orders` time columns are `text` on Production but `timestamptz` in the migrations and locally (schema drift, not changed here).

Functions (`security invoker`, empty `search_path`, `service_role` only): `inst_capture_accruals(p_limit)` (new accruals up to the limit, then reversal, re-pricing, requalification and auto approval; idempotent, safe to run concurrently), `inst_save_entity_source`, `inst_create_price_rule` (idempotent), `inst_update_price_rule` (`retire|auto_approve_on|auto_approve_off`), `inst_approve_accruals` (up to 500 `{id, version}`; stale versions are skipped), `inst_set_manual_price` (reason of at least 3 characters) and `inst_read_exception_groups`. The Worker sweep is described in ARCHITECTURE.md, "Scheduled accounting work". Checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_accruals.sql` and race `installation_capture` in `supabase/tests/aw_finance_concurrency.sh`. Not applied to Staging or Production.

### Installation claim statements, phase 3 (local candidate, 2026-12-16)

`20261216100000_installation_claim_statements.sql` (owner approval 2026-12-16) bills approved claim accruals to their company account. RLS on, no browser grants, no delete grant:

- `installation_settings.vat_rate` (new column, default `0.1500`). Claim prices are before VAT; VAT is computed per line, rounded to the halala, then summed.
- `installation_claim_accounts`: cycle per account, `weekly` (Sunday-Saturday), `semimonthly` (1-15, 16-end) or `monthly` (default when no row).
- `installation_claim_counters`: locked yearly counters for `CLM-YYYY-NNNNNN` (statements) and `CLC-YYYY-NNNNNN` (corrections).
- `installation_claim_statements`: `regular` (one per account and period start, at most one open draft per account) or `correction` (linked to the regular statement it corrects). A draft is a header only. Issuing writes the lines, number, VAT rate, totals and `content_sha256` in one transaction; a trigger checks that the totals equal the lines. An issued statement never changes, except that its invoice (or credit note) number is recorded once (unique per kind).
- `installation_claim_lines`: insert only, written only into a draft being issued (a deferred trigger refuses a line left in a draft at commit). A `charge` bills one approval of an accrual (`approval_event_id`, the accrual event that approved it; one charge per approval). A `reversal` cancels one charge with the exact negated amounts, in a correction statement of the charge's statement.
- `installation_claim_deliveries`: insert only; every attempt (`sent|failed`) carries the statement's content hash, so a retry resends the same document.

Billing rules: a regular statement takes the approved claim accruals executed on or before its period end that have no live charge (earlier ones roll forward; approvals after the issue wait for the next cycle). A charge whose approval no longer holds (the order was reopened; reversed, or reversed and approved again) is listed as a pending correction of its statement; the accrual is billed again only after that correction is issued.

Functions (`security invoker`, empty `search_path`, `service_role` only): `inst_prepare_claim_drafts()` (system, opens the draft of the last completed cycle when it has something to bill), `inst_set_claim_cycle`, `inst_issue_claim_statement` (needs the line count and gross total the accountant previewed, else `PT409 INST_STATEMENT_CHANGED`; refuses a period that has not ended with `INST_PERIOD_OPEN`; idempotent per key), `inst_issue_claim_correction` (same confirmation, credited amount positive), `inst_record_claim_invoice`, `inst_record_claim_delivery`, `inst_read_claim_statement` (a draft is computed live; pages of lines by accrual id) and `inst_read_claim_overview`. The same migration redefines `inst_capture_accruals` to clear `block_reason` on reversal: before it, reopening an order with a blocked side broke `installation_accruals_blocked` and made every capture sweep fail. Checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_claims.sql` and race `claim_issue` in `supabase/tests/aw_finance_concurrency.sh`. Not applied to Staging or Production.

### Installation proof of collection, phase 4 (local candidate, 2026-12-16)

`20261216120000_installation_collections.sql` (owner approval 2026-12-16) proves which claim lines a company paid, from the company's bank statements (Al Rajhi). RLS on, no browser grants, no update or delete grant except the import profile:

- `installation_settings.auto_match_enabled` (new column, default `false`).
- `finance_bank_import_profiles`: named column mapping per bank (`alrajhi|other`), versioned.
- `finance_bank_imports`: insert only; one row per file (`file_sha256` unique), its period, opening and closing balance, line counts (`new_count`, `existing_count`) and `balance_check` (`ok`: opening + lines = closing; `mismatch` with `balance_difference`; `unavailable` without balances).
- `finance_bank_import_lines`: insert only; every file line and the `finance_bank_transactions` row it created (`new`) or found (`existing`). Imported transfers use the existing duplicate key (direction, value date, amount, normalised reference), so an overlapping file never doubles a transfer; a line with no reference gets `AUTO` + 24 hex characters derived from its date, direction, amount, description and balance.
- `installation_bank_assignments`: insert only; which company account an unknown incoming transfer belongs to (the latest row wins; refused with `INST_SOURCE_IN_USE` once anything is allocated from it).
- `installation_collection_allocations`: insert only. `allocate` ties part of an incoming transfer to one live claim charge of the same company account; `release` exactly negates one allocation (at most one per allocation). Live allocated = allocations minus releases.
- `installation_claim_line_adjustments`: insert only; `dispute`, `dispute_cleared` (amount and reason of at least 3 characters) and `write_off` (manual, with a reason only).

Rules: a transfer's available amount is shared with additional works (`fin_source_available` is redefined, same signature, to subtract live installation allocations as well). An allocation without explicit lines pays the statement's lines oldest execution first (`execution_date, service_order_id, id`); anything left over refuses with `INST_ALLOCATION_EXCEEDS_DUE`. A line's collection status (`inst_line_collection`): `reversed`, `collected`, `written_off`, `partial` or `unpaid`; due = gross − allocated − written off; disputed amounts stay due. `inst_order_collection_status` gives the order-level status for phase 5 (`not_billed` without a live charge). `inst_issue_claim_correction` is redefined (same signature): issuing a correction releases the live allocations of the credited charges (`credited by <number>`), so the money returns to the transfer's available amount for the same company.

Functions (`security invoker`, empty `search_path`, `service_role` only): `inst_save_bank_profile`, `inst_import_bank_statement` (idempotent per key; the same file again replies `alreadyImported: true`), `inst_assign_bank_transaction`, `inst_allocate_collection` (locks the transfer, then the statement; assigns an unknown transfer to the statement's account), `inst_record_line_adjustment`, `inst_suggest_collection_matches` (candidates with `numberHit`, `amountHit` and an `ambiguous` flag), `inst_auto_match_collections(p_limit)` (no-op unless `auto_match_enabled`; allocates only on exactly one statement number hit whose due equals the amount, marked `automatic`), `inst_read_statement_collection`, `inst_read_open_receipts` and `inst_read_bank_imports`. The Worker parses the CSV file (`edge-api/src/services/bankStatementCsv.js`: UTF-8, UTF-16LE or Windows-1256; comma, semicolon or tab; Arabic or English headers by alias; day-month-year by default, Hijri refused; balance chain in file or reversed order) and sends only parsed lines; the Al Rajhi alias profile is provisional until a header row from the company's export is confirmed. Checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_collections.sql` and race `collection_allocate` in `supabase/tests/aw_finance_concurrency.sh`. Not applied to Staging or Production.

### Installation contractor settlements, phase 5 (local candidate, 2026-12-16)

`20261216140000_installation_contractor_settlements.sql` (owner approval 2026-12-16) pays contractors their approved installation and delivery pay once the order is collected, net of deductions. RLS on, no browser grants, no delete grant:

- `installation_settlement_contractors`: cycle per contractor, `weekly` by default (Sunday-Saturday), or `semimonthly`/`monthly`.
- `installation_settlements`: one per contractor and period (canceled ones excepted), at most one draft per contractor. `draft` (header only, its plan computed live) → `reserved` (number `STL-YYYY-NNNNNN` from the claim counters, totals written) → `paid` (an outgoing transfer equal to the net) or `canceled` (before the transfer, with a reason); a net of 0 goes from `draft` straight to `offset_settled`. Totals always equal the active lines.
- `installation_settlement_lines`: one per pay accrual approval (`unique (accrual_id, approval_event_id) where active`), with pay, deduction and net; written only into a draft being reserved; a cancel only deactivates.
- `installation_contractor_deductions`: `manual` (recorded and effective by the accountant, positive amount, reason, optional order whose pay belongs to the same contractor) or `reversal_after_payment` (`suggested` by the system with exactly the paid amount when a paid line's approval no longer holds; `approved` or `dismissed` by the accountant). Open = amount − adjustments − active shares.
- `installation_deduction_adjustments`: insert only; counter entries that lower a deduction's open balance (never edits).
- `installation_settlement_deductions`: deduction shares per line, from a deduction or from an AW `contractor_receivables` row.
- `installation_pay_releases`: insert only; a pay released by hand (with a reason) although its order is not fully collected.

Rules: a pay is ready when its accrual is approved, its order's live claim charge is `collected` (`inst_order_collection_status`, phase 4) or it was released, and no active line covers it (a line whose approval no longer holds keeps covering it until its suggested deduction is approved; a dismissed suggestion means the earlier payment stands). Deductions: one linked to an order goes to that order's line first; then each remaining deduction, oldest first, goes to the lines, oldest approval first; any excess stays open for the next settlement. AW receivables share one balance with AW batches: `fin_receivable_remaining` and `fin_refresh_receivable` are redefined (same signatures) to count installation shares (consumed while reserved, applied once paid or offset-settled). An outgoing transfer pays one thing: `inst_confirm_settlement_transfer` refuses one used by an AW batch, and a trigger on `contractor_payout_batches` refuses one used by a settlement; `fin_read_bank_transactions` (same signature) no longer lists it as open. Confirmation follows AW payout rule 7 (a second accountant with two or more; the system owner above `payout_owner_threshold` with one).

Functions (`security invoker`, empty `search_path`, `service_role` only): `inst_prepare_settlement_drafts()` (system: suggested deductions, then drafts for the last completed cycle), `inst_set_settlement_cycle`, `inst_reserve_settlement` (needs the line count and net the accountant previewed, else `PT409 INST_SETTLEMENT_CHANGED`; refuses an open period; idempotent per key), `inst_confirm_settlement_transfer`, `inst_cancel_settlement`, `inst_record_deduction`, `inst_decide_deduction`, `inst_adjust_deduction`, `inst_release_pay`, `inst_read_settlement` (draft computed live, net per work type, transfer candidates with a number hit), `inst_read_contractor_pay` (each pay's status: `awaiting_collection`, `ready`, `reserved`, `paid`, `covered`) and `inst_read_settlement_overview`. Lock order: settlement, contractor advisory lock, pay accruals, deductions, AW receivables; confirmation: bank transaction, settlement, receivables. Checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_settlements.sql` and race `settlement_reserve` in `supabase/tests/aw_finance_concurrency.sh`. Not applied to Staging or Production.

### Installation accountant reads, phase 6 (local candidate, 2026-12-16)

`20261216160000_installation_accountant_reads.sql` (owner approval 2026-12-16) adds what the accountant screens read. No table holding money changes and no claim, collection or payout rule changes.

- Admin reads: the ten phase 2-5 read functions (`inst_read_exception_groups`, `inst_read_claim_overview`, `inst_read_claim_statement`, `inst_read_statement_collection`, `inst_read_open_receipts`, `inst_read_bank_imports`, `inst_suggest_collection_matches`, `inst_read_settlement`, `inst_read_contractor_pay`, `inst_read_settlement_overview`) accept `accountant` or `admin`. The migration redefines each from its own current definition with only the actor check widened, and stops if a function does not hold exactly one such check. Every command still accepts the accountant only.
- `installation_settings` gains `alert_reserved_days` (default 3), `alert_bank_gap_days` (7), `alert_exception_days` (7) and `alert_claim_overdue_days` (2), each 1-60. `service_role` may update only these columns, `version` and `updated_at`. `inst_read_settings(p_actor_user_id)` (accountant, admin) and `inst_save_settings(p_expected_version, p_settings, p_actor_user_id)` (accountant; any subset of the four keys as whole numbers; version-checked, `INST_VERSION_CONFLICT`). The start date and VAT rate stay migration decisions.
- Reads (accountant, admin):
  - `inst_list_price_rules(actor, side, status, after_id, limit)`: id descending, with `usedCount` (suggested and approved accruals priced by the rule).
  - `inst_list_accruals(actor, filter, after_id, limit)`: open accruals only (`blocked` or `suggested`). The filter keys are `side`, `status`, `reason`, `workType`, `sourceKey`, `cityCode` (null = no city) and `contractorTechnicianId`; an unknown key is `INST_PAYLOAD_INVALID`. Results come with the order reference (SO); limit 500.
  - `inst_read_lookups(actor)`: active company accounts, top-level contractors (technicians without a manager) and the saved bank import profiles with their mapping. The Worker's CSV parser uses the mapping.
  - `inst_read_exception_box(actor)`: six kinds, always present, each with its count, oldest Riyadh date and age in days:
    - blocked accruals;
    - suggested deductions;
    - inbound bank money not yet allocated;
    - settlements reserved for at least `alert_reserved_days`;
    - issued statements with pending corrections;
    - statements whose last delivery failed.
  - `inst_read_summary(actor, from, to)`: covers the last 7 Riyadh days by default, at most 366 days. It returns:
    - claimed (issued gross), collected (allocations net of releases), paid (net of paid settlements) and deducted, all within the period;
    - the unallocated inbound money;
    - the bank coverage, from the earliest `period_from` to the latest `period_to`, with the gaps between imports;
    - the imports whose `balance_check` is `mismatch`, with their difference (opening + movements − closing);
    - the oldest exception's age.
- `inst_preview_price_rule(p_rule, p_actor_user_id)` (accountant):
  - It calls `inst_create_price_rule` with the same validation and duplicate check, inside a subtransaction.
  - It evaluates the open accruals of that side and work type with `inst_evaluate`, the function the sweep uses, so the preview and the sweep cannot disagree. It reads the stored accrual inputs; the sweep refreshes them from the order.
  - It keeps the counts in variables and rolls the subtransaction back with a private exception. Nothing persists, not even the idempotency record.
  - It returns `resolves` (blocked accruals that would be priced: count and total), `changes` (suggested accruals whose price would change: count, old and new totals), `unchanged`, and up to 20 sample orders.
  - A rule with the same scope and date returns `duplicate: true` and no counts. Above 5000 open accruals it refuses with `INST_PREVIEW_TOO_LARGE`.

All new functions are `security invoker`, have an empty `search_path`, and are executable by `service_role` only. The Worker routes are listed in API.md, "Installation accounting (phase 6)".

`20261217120000_installation_settlement_read_sources.sql` (read-only): `inst_read_settlement` also returns each line's `pricingSource` (`rule` or `manual`) and `manualReason`, and each deduction share's `reason` (the deduction's reason, or the AW receivable's `reason_kind`). Same signature and roles.

### Zamil copper claims, copper A (local candidate, 2026-12-17)

`20261218100000_installation_copper_claims.sql` (design: `docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md`) lets a technician record extra copper metres on a Zamil order, tracks Zamil's decision, and pays the reimbursement through the contractor settlement. RLS on, no browser grants, `service_role` only, no delete or truncate grant. The invoices, invoice lines and settlement additions also have a `guard_aw_finance_append_only` truncate trigger; the claims and claim events have none, so only the missing privilege blocks truncate there:

- `installation_copper_claims`: one per recorded receipt (`unique (receipt_file_id) where status <> 'cancelled'`). Fields: order, contractor technician, customer account, recorder, `meters` (above 0, at most 500), `receipt_amount` (above 0, at most 100000), `receipt_file_id`, `note`, `version`. Status `recorded` → `submitted` (with `zamil_request_number`) → `zamil_approved`, `zamil_partial` or `zamil_rejected` (with `zamil_approved_amount`) → `final`; `cancelled` only while `recorded` (a later claim closes through finalize). A partial or rejected claim may be resubmitted unless it is on an active invoice line. Recording refuses a cancelled order (`service_orders.status` `canceled`, or the legacy `cancelled`) with `INST_COPPER_ORDER_CLOSED`. Final fields are set if and only if the status is `final`: `final_outcome` (`approved`, `partial`, `rejected`), `reimbursement_amount` (0 up to the receipt amount; equal to it when approved), `bearer` (`none`, `company`, `technician`), `final_reason` (3+ characters unless approved), `finalized_at`, `finalized_by_user_id`.
- `installation_copper_claim_events`: append-only log (`recorded`, `submitted`, `resubmitted`, `decision`, `final`, `cancelled`) with actor, amount and note.
- `installation_copper_invoices` and `installation_copper_invoice_lines`: a separate invoice to Zamil, `draft` → `issued` (the accountant records the Daftra number, unique) or `cancelled` (drafts only). Lines carry net, VAT and gross (VAT = round(net x `installation_settings.vat_rate`, 2), the rate stored on the invoice); a claim has at most one active line. Only a billable claim gets a line: status `zamil_approved`, or `final` with `zamil_approved_amount` above 0, and no active line already (ruling C13: a `zamil_partial` claim stays open for appeal and is billed only after it is approved on appeal or finalized). The invoice totals are the sums of the lines and are fixed at creation.
- `installation_settlement_additions`: one active row per final claim (`unique (copper_claim_id) where active`), written only into a draft settlement being reserved; a cancel only deactivates. `installation_settlements.addition_total` is new; `line_count` and `pay_total` may now be 0, `net_total` = pay + additions - deductions, and a reserved settlement still needs `net_total > 0`. A claim becomes an addition when it is `final`, has a reimbursement above 0 and was finalized (Riyadh date) on or before the period end (`inst_copper_additions_ready`).
- `finance_files.purpose` also allows `copper_receipt`.
- `20261218120000_installation_settings_vat_read.sql` (ruling C20): `inst_settings_json` also returns `vatRate` (`installation_settings.vat_rate` as four-decimal text), so `inst_read_settings` gives the copper invoice preview its rate. The rate is still not saved through `inst_save_settings`.

Functions (`security invoker`, empty `search_path`, `service_role` only): `inst_copper_record_preflight` (read-only checks, no writes), `inst_record_copper_claim` (technician), `inst_cancel_copper_claim`, `inst_submit_copper_claim`, `inst_record_copper_decision`, `inst_finalize_copper_claim`, `inst_create_copper_invoice`, `inst_record_copper_invoice_number`, `inst_cancel_copper_invoice` (accountant), and the reads `inst_read_copper_claims`, `inst_read_copper_claim`, `inst_read_technician_copper_claims`, `inst_read_copper_invoices`, `inst_read_copper_invoice`. Redefined with the same signatures: `guard_installation_settlement`, `inst_reserve_settlement` (an additions-only reserve is allowed; `expectedLineCount` may be 0; the claims are locked last), `inst_cancel_settlement` (releases the additions), `inst_read_settlement` (adds `additionTotal` and `additions`), `inst_prepare_settlement_drafts` (also drafts for contractors with only copper additions), `inst_read_settlement_overview` (lists contractors whose only money is copper; adds `copperReadyCount` and `copperReadyTotal`), `inst_read_contractor_pay` (adds `copper`, the unpaid final reimbursements) and `fin_attach_file` (a technician may attach `copper_receipt`; other purposes unchanged). Checks: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_copper_claims.sql`. Not applied to Staging or Production. The Worker routes are in API.md, "Zamil copper claims (copper A)".

### Daftra client matching, D1 (local candidate, 2026-12-17)

`20261217100000_daftra_client_sync.sql` (design: `docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md`; plan: `docs/superpowers/plans/2026-12-17-daftra-client-sync-d1.md`) mirrors Daftra's clients and links them to `customer_accounts`. Daftra stays the invoice and ZATCA issuer; D1 only reads it. Four tables, RLS on, `service_role` grants only:

- `daftra_sync_runs`: one row per pull (`running`, `complete`, `incomplete`, `failed`), with pages, rows seen, inserted and updated. A partial unique index allows one `running` run.
- `daftra_clients`: the mirror, keyed by the Daftra client id. Identity fields only (type 2 individual or 3 business, names, VAT and CR when valid, address as `jsonb`, a normalised name and a SHA-256 fingerprint), plus `first_seen_run_id`, `last_seen_run_id` and `missing_in_daftra`. No email, phone, balance or notes.
- `daftra_client_links`: one row per (Daftra client, RentIT account) pair. `match_rule` is `M1`-`M4` or `created`; `status` is `linked`, `conflict`, `suggested`, `needs_review`, `rejected`, `unlinked` or `superseded`. Partial unique indexes allow at most one `linked`/`conflict` link per Daftra client and per account. A link keeps `daftra_vat_at_link` and `daftra_cr_at_link`, so a later Daftra change is a conflict only when it matches neither that snapshot nor the account.
- `daftra_sync_events`: append-only log of every link change (actor, from/to status, reason).

Functions (all `security invoker`, empty `search_path`, `service_role` only):

- Pull: `daftra_start_pull(p_triggered_by_user_id)` closes a run left `running` for over 30 minutes (`DAFTRA_PULL_STALE`) and refuses a second running run (`DAFTRA_PULL_RUNNING`) or a manual run within 5 minutes of the last one (`DAFTRA_PULL_TOO_SOON`), both `PT409`. `daftra_ingest_clients(p_run_id, p_rows)` upserts up to 1000 rows per call. `daftra_finish_pull(p_run_id, p_complete, p_error_code)` marks clients not seen as `missing_in_daftra` only after a complete run.
- Matching, `daftra_apply_matching()` under an advisory lock: M1 same VAT and CR links automatically; M2 same VAT with CR missing on one side, VAT unique on both sides, links automatically with `cr_missing`; M3 a VAT number shared by several records goes to `needs_review`; M4 equal normalised names with no VAT on either side is a suggestion only; otherwise nothing. Individuals (type 2) are never matched.
- Reads (accountant, admin): `daftra_read_status(actor)` and `daftra_read_queue(actor, list, after_id, limit)` for `suggested`, `needs_review`, `linked`, `conflict`, `unmatched` (business clients with no open link) and `missing`.
- Commands (accountant): `daftra_decide_link(link_id, expected_version, decision, reason, actor)` with `confirm`, `reject`, `unlink` or `accept` (a reason of 3-500 characters except to confirm; confirming supersedes the other open suggestions for both sides; `accept` takes the new Daftra VAT/CR as the snapshot). `daftra_create_account(daftra_client_id, payload, key, fingerprint, actor, worker_request_id)` creates a company account through `fin_save_customer_account` and links it with rule `created`; it is replay-safe.

Local check: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/daftra_client_sync.sql`. The Worker routes are listed in API.md, "Daftra client matching (D1)".

### Billing identity (2026-12-19)

`20261219100000_customer_billing_identity.sql` (design: `docs/superpowers/specs/2026-12-19-billing-identity-design.md`):

- `customer_identity_versions`: append-only (update and delete are refused by trigger). One row per approved identity of a company account: legal name (Arabic, English), trade name, VAT, optional tax-group VAT, CR, national address (`jsonb`, validated), invoice branch, Daftra client, source keys, `evidence_file_id`, reason, approver, `previous_version_id`; unique per (account, `version_no`).
- `customer_accounts` gains `trade_name`, `national_address` and `identity_version_id` (the current version).
- `daftra_client_links.role` is `primary` or `duplicate`.
- `daftra_outbox`: the queue of Daftra client updates, one row per identity version. Statuses `queued`, `sending`, `done`, `retry`, `needs_attention`, `superseded`; a partial unique index allows at most one `sending` row; `attempts` 0-20, `next_attempt_at` follows the back-off 5 min, 15 min, 1 h, 6 h, 6 h, and six attempts before `needs_attention`; `before` and `payload` are the Daftra record read at approval and the full update; `daftra_after` is the verified result; `last_error` holds a code only. RLS on, `service_role` grants only.
- `installation_claim_statements.identity_version_id` records the identity a statement was issued with (set when it moves from draft to issued, immutable afterwards, `INST_FIELDS_IMMUTABLE`).
- `finance_files.purpose` accepts `identity_evidence` (accountant only in `fin_attach_file`).
- Functions: `cust_read_identity(account, actor)`, `cust_approve_identity(account, expected_version, payload, daftra_before, key, fingerprint, actor, worker_request_id)` (creates the version, updates the account, links duplicates and queues the outbox row, replay-safe), `daftra_outbox_claim()` (replaced by `daftra_outbox_claim_accounts`, see below) and `daftra_outbox_record(...)` (runner only), `daftra_outbox_retry(outbox, expected_version, new_before, key, fingerprint, actor, worker_request_id)`. The Worker routes are listed in API.md, "Billing identity of a company account".

### Daftra operations guardrails (2026-12-23)

`20261223100000_daftra_operations_guardrails.sql` (plan: `docs/superpowers/plans/2026-12-23-daftra-operations-guardrails.md`):

- `daftra_outbox_claim_accounts(p_account_ids bigint[])` replaces `daftra_outbox_claim()`, which is dropped. The body is the same, plus one filter: it hands out only jobs of the listed customer accounts; `null` means every account and an empty array means none. The sweeps that park stale `sending` rows and rows whose link is no longer a linked primary still cover every account, because they never write. A Worker built before this migration gets an error from the claim and writes nothing.
- `daftra_identity_checks`: one row per customer account, holding the result of the last daily check (`match` or `drift`), the changed Daftra keys (`fields`, at most 20, required for a drift and empty for a match) and `drift_event_id`, the `daftra_sync_events` row (`identity_drift`) that opened the current drift episode. RLS on, `service_role` grants only.
- `daftra_identity_check_targets(p_limit)` lists accounts whose current identity version has a `done` outbox job through a linked primary link and that were not checked on that version in the last 20 hours, least recently checked first. The limit is clamped to 1..50, default 20. Each item includes the written `payload`.
- `daftra_identity_check_record(account, identity_version, daftra_client, result, fields)` records one check:
  - A drift opens an episode, logged as an `identity_drift` event, unless the account is already drifting on the same version.
  - A match after a drift closes the episode (`identity_drift_cleared`).
  - A target that changed since it was handed out returns `{result: 'stale'}` and changes nothing.
  - Invalid input raises `DAFTRA_CHECK_INVALID`.
- `daftra_sync_events.action` accepts `identity_drift` and `identity_drift_cleared`.
- `finance_alert_claims.kind` and `fin_claim_accountant_alerts` (same parameter list and body, plus two branches) add two alert kinds, for eleven in all:
  - `daftra_update_needs_attention`: the episode is the latest `write_needs_attention` event of the job's link.
  - `daftra_identity_drift`: the episode is `drift_event_id`.

  Each episode notifies the accountants once.
- Local checks: `supabase/tests/daftra_operations_guardrails.sql`. `customer_identity.sql` now calls the new claim.

Regression coverage includes a real disposable PostgreSQL database and a cached local PostgREST 14.4 container. Run `RUN_SCHOOL_IMPORT_REST_TESTS=true npm --prefix edge-api test` with the documented Node PATH; it uses no remote credentials or targets. Without the opt-in, the HTTP container test is explicitly skipped, while the ordinary SQL regression still runs. The HTTP test reproduces the old timeout, then proves PT409/HTTP 409 and concurrent 200/409 after applying the candidate locally. The Staging function and migration history remain unchanged pending approval for this new named migration. See `docs/verification/staging-parity-2026-11-12/IMPORT-CONFLICT-FIX.md`.

### Customer order guest verification

Migration `20261225100000_customer_order_access.sql` adds backend-only RLS tables for verified beneficiary grants and per-recipient send budgets. One grant holds the SHA-256 digest of a random 32-byte link, a specific order, an attested international number, verifier and validity window. The recipient is one of the phone numbers stored on the order (owner decision 2026-12-23: for Zamil orders the synced order phone is the reference number; the Zamil sync restores it on every run, so staff do not substitute another number). The issuer still attests that the selected number belongs to the beneficiary. Reissue by replacing the grant. Contact/name changes and physical order removal revoke access, and such an automatic revocation writes an audit_logs row (`event_type` customer_order_access, `action` revoke_contact_changed, `actor_role` system, the revoked grant version). Archival or restoration does not reissue a link.

The start RPC reserves a send under row locks, with one-minute spacing and five sends per hourly window shared by orders for the same recipient. The verify RPC atomically consumes a five-minute challenge or increments its failed-attempt count (maximum five). Send-budget rows whose window ended more than a day earlier are pruned when another recipient starts a challenge. Challenge-bound keyed digests and session token digests are stored; successful re-verification replaces the single active session for that order. The read RPC derives the order reference from the grant. Browser roles have no direct table or RPC access, and service_role has only SELECT, INSERT, UPDATE and DELETE on the three tables (no TRUNCATE, REFERENCES or TRIGGER).

The next migration `20261225110000_customer_order_link_management.sql` adds a public grant version distinct from the credential. Its backend-only RPC locks the order, verifies active workspace authority, derives eligible phone numbers from current order contacts, and checks the observed grant and a separate per-order UUID revision in customer_order_link_revisions. A status read creates the initial revision. Issuance and revocation rotate it. A contact change or physical order deletion removes it. Audit retention cannot reset it. The restricted can_manage_customer_order_link predicate checks active workspace membership without granting the backend general read access to identity tables. Each successful staff issue/revoke writes its actor and grant version to audit_logs in the transaction. Issuance is limited to one outstanding grant per order, valid for 365 days from issue (migration `20270101130000_customer_order_link_one_year.sql`; it was 30 days before), to match the QR on the installation certificate; every visit still needs a fresh five-minute WhatsApp code. Revocation deletes the grant and its associated challenge/session. Reissue requires a fresh read and attestation.

### Work projects, foundation (plan 1, Staging, 2026-12-31)

`20261231120000_work_projects_foundation.sql` (tables, invariant triggers, RLS, grants) and `20261231121000_work_projects_site_commands.sql` (commands and reads); design: `docs/superpowers/specs/2026-12-31-installation-projects-module-design.md`. A new module for AC installation projects, separate from the older `projects`/`project_sites` tables. Applied to Staging with the flag on (PRs #208/#209, gate 53060031642, 2026-12-31); not applied to Production. The Worker routes are in API.md, "Work projects, foundation (plan 1, 2026-12-31)".

Tables (every foreign key is `on delete restrict`). All have a `bigint` identity key except `work_site_readiness` (primary key `(site_id, condition_key)`) and `work_command_receipts` (text `request_id`). `work_areas`, `work_equipment_types` and `work_sites` are also unique on `(id, project_id)`, so composite foreign keys keep related rows in one project: `work_sites` has `(area_id, project_id)` to its area, and `work_install_records` has `(site_id, project_id)` to its site and `(equipment_type_id, project_id)` to its equipment type. `work_site_contacts`, `work_site_lines` and `work_site_readiness` have no `project_id`; a line's site and equipment type are kept in one project by the `work_site_lines_project_guard` trigger:

- `work_projects`: `name` (1-200), optional `customer_account_id`, `status` (`active`, `completed`, `cancelled`), `start_date`/`target_date` (`date`, target not before start), `timezone` (default `Asia/Riyadh`), `next_site_code` (default 90001), `version`, creator, and who cancelled, when and why.
- `work_areas`: per project, `name` (1-120) unique per project, `sort_order`.
- `work_equipment_types`: per project, `code` (`^[a-z][a-z0-9_]{1,31}$`, unique per project), `label_ar`, `default_daily_capacity` (> 0). `create_work_project` seeds `split` («سبليت», 4) and `window` («شباك», 7).
- `work_sites`: area (same project), `site_type` (`school`, `building`, `other`), `site_code` (1-40, unique per project), `name` (1-200) and `normalized_name` (`work_normalize_name`, for duplicate checks), `address`, `latitude`/`longitude` (`numeric(9,6)`, both or neither), `location_precision` (`exact`, `approximate`, `unknown`), `work_window` (≤ 120), `notes` (≤ 2000), `lifecycle` (`open`, `cancelled`, `closed`) with `lifecycle_at`, `lifecycle_by`, `lifecycle_reason`, `source` (`manual`, `excel`, `local_export`), `version`, creator.
- `work_site_contacts`: per site, `role_label` (1-60), `name` (≤ 120), `phone_e164` (check `^\+966(5\d{8}|1\d{8})$|^\+(?!966)[1-9]\d{7,14}$`), `phone_display` (as typed, ≤ 40), `sort_order`.
- `work_site_lines`: one per (site, equipment type), `planned_qty` ≥ 0, `cancelled_qty` between 0 and `planned_qty`.
- `work_site_readiness`: written only by plan 2 (below): (site, `condition_key`), `state` (`not_checked`, `ok`, `missing`, `n_a`), who, when, note.
- `work_install_records`: (site, equipment type, `work_date`, `qty` > 0, recorder, unique `client_request_id`), voided at most once (`voided_at`, `voided_by`, `void_reason`). No route writes them in plan 1; they exist so the cancel, close and quantity rules hold from the start.
- `work_site_events`: the history. `project_id`, optional `site_id` (null for project events), actor, `action`, `before`/`after` (`jsonb`), `reason`, `created_at`. Actions: `site_added`, `site_edited` (only the changed keys), `qty_changed`, `site_cancelled`, `site_closed`, `site_restored`, `project_cancelled`, `project_completed`.
- `work_command_receipts`: idempotency receipts. `request_id` (8-100 characters, primary key), actor, `command`, `body_hash` (md5 of the command name and its arguments), `result` (`jsonb`).

Invariants (triggers):

- `work_site_lines_guard`: `planned_qty - cancelled_qty` never falls below the installed quantity (`work_line_installed_qty`, the sum of non-voided records); else `WORK_QTY_BELOW_INSTALLED`. Equal is allowed.
- `work_site_lines_project_guard`, `work_sites_project_fixed`, `work_equipment_types_project_fixed`: a line's site and type are in one project, and sites and types never change project (`WORK_INPUT_INVALID`).
- `work_install_records_guard`: no install on a site that is not `open` (`WORK_SITE_NOT_OPEN`) or above the remaining quantity (`WORK_QTY_BELOW_INSTALLED`); it locks the site, then the line.
- `work_install_records_void_guard`: the only update is a single void with who and a 1-500 character reason.
- `work_events_immutable` on `work_site_events` and `work_command_receipts`: update and delete are refused.

Access: RLS is enabled on all ten tables, with no policies. `PUBLIC`, `anon`, `authenticated` and `service_role` are first revoked, then `service_role` gets `select, insert` on every table, `update` on projects, areas, equipment types, sites, contacts and readiness, `update (planned_qty, cancelled_qty)` on lines and `update (voided_at, voided_by, void_reason)` on install records. No role is granted `delete` or `truncate`. The functions are `security definer` (they run as the owner; `update_work_site` replaces a site's contacts that way), so the Worker uses the RPCs, not the tables.

Functions (all `security definer`, `set search_path = ''`). Each command and read first calls `work_actor_is_manager(actor)`: an active user whose role, or one of whose `user_workspace_roles`, is `admin` or `operations_manager`, else `WORK_ACTOR_INVALID`. Errors are raised with the code as the message. Only these are executable, by `service_role` only:

- Commands: `create_work_project(actor, name, customer_account_id, start_date, target_date, areas text[], request_id)`, `add_work_areas(actor, project, names text[], request_id)`, `add_work_sites(actor, project, sites jsonb, source, request_id)` (1-500 sites, all or nothing; a blank code takes the next free system code from `next_site_code`, skipping codes used in the project or in the same call; constraint and cast failures become `WORK_INPUT_INVALID`), `update_work_site(actor, site, expected_version, changes jsonb, request_id)` (`WORK_REQUEST_CONFLICT` on a stale version), `set_work_site_line(actor, site, expected_version, equipment_type_code, planned_qty, reason, request_id)` (`WORK_REQUEST_CONFLICT` on a stale version; inserts the line if missing), `cancel_work_site(actor, site, reason, request_id)`, `restore_work_site(actor, site, reason, request_id)`, `cancel_work_project(actor, project, reason, request_id)`, `complete_work_project(actor, project, request_id)`.
- Reads: `read_work_projects(actor)`, `read_work_project(actor, project)`, `read_work_sites(actor, project)`, `read_work_site(actor, site)` (the last 200 events, newest first, with the actor's name).
- Helpers, not executable by any API role: `work_receipt`, `work_normalize_name`, `work_area_names`, `work_project_json`, `work_site_json`, `work_site_status`, `work_site_lines_json`, `work_site_contacts_json`, `work_lock_site`, `work_cancel_site`, `work_project_totals`. The trigger and check functions of the first migration (`work_actor_is_manager`, `work_line_installed_qty`, the guards) are revoked from `PUBLIC`, `anon` and `authenticated` and granted to `service_role`.

Rules the commands hold:

- Idempotency: `work_receipt` takes a transaction advisory lock on the request id, so a double tap waits for the first call. A receipt with the same actor, command and body hash returns its stored `result`; any difference is `WORK_REQUEST_CONFLICT`. The receipt is written in the same transaction as the change, so a failed command leaves none.
- Versioning: `work_sites.version` goes up by one on every edit (`update_work_site`), quantity change (`set_work_site_line`), cancel or close (`work_cancel_site`, also when a project is cancelled) and restore. `work_projects.version` goes up only when the project is cancelled or completed, or its settings are saved (plan 2); `add_work_areas` and `add_work_sites` (which advances `next_site_code`) leave it unchanged. `update_work_site` and `set_work_site_line` compare `expected_version` (part of the receipt hash) and return the new version (`siteVersion` for a line), so a client chains its edit and quantity saves; cancel and restore take none and return the new site version.
- Locking: `set_work_site_line`, `cancel_work_site` and `restore_work_site` go through `work_lock_site`, which locks the project `for share` and the site `for no key update` and refuses a project that is not `active` (`WORK_PROJECT_NOT_ACTIVE`); then a quantity change locks its line and a cancel locks all the site's lines (`for update`). `update_work_site` takes the same project and site locks but does not use `work_lock_site` and locks no lines; it reads the project status in its `for share` select and refuses area, type, code and name on a completed or cancelled project (`WORK_PROJECT_NOT_ACTIVE`) and on a cancelled or closed site (`WORK_SITE_NOT_OPEN`); contacts, address, coordinates, precision, work window and notes stay editable (design §7.3). A code already used in the project is `WORK_SITE_CODE_TAKEN`. Project commands, adding areas and sites included, lock the project `for no key update`.
- Site status (`work_site_status`): the lifecycle when not `open`; else `installed` when every line with a quantity is fully installed, `in_progress` with any install, otherwise `new` (plan 2 adds `ready` between the last two, below).
- Cancel (`work_cancel_site`, used by both cancel commands): with no installs the site becomes `cancelled`; with installs it becomes `closed` and each line's `cancelled_qty` is set to planned minus installed, so the installed records stay. `cancel_work_site` returns `outcome`. Only a `cancelled` site can be restored (a `closed` one is `WORK_SITE_NOT_OPEN`).
- Complete: refused (`WORK_PROJECT_NOT_ACTIVE`, detail `مواقع غير مكتملة: N`) while any site is not `installed`, `cancelled` or `closed`.
- Totals (`work_project_totals`): all sites, open sites, planned units (planned minus cancelled, cancelled sites left out) and installed units (non-voided records).

Local checks (local Docker database only): `sh supabase/tests/run_work_projects_checks.sh` runs `supabase/tests/work_projects_foundation.sql` in a rolled-back transaction.

### Work projects, readiness, teams and deliveries (plan 2, 2027-01-01)

`20270101120000_work_projects_readiness_teams_deliveries.sql` (columns, tables, guards, indexes, grants) and `20270101121000_work_projects_readiness_commands.sql` (commands and reads), on top of plan 1. Applied to Staging through the release gate; not applied to Production. The Worker routes are in API.md, "Work projects, readiness, teams and deliveries (plan 2, 2027-01-01)".

New columns and checks:

- `work_projects.readiness_mandatory`: `text[]`, not null, default `{access_confirmed,install_date_agreed,ac_delivered,qty_available,no_blocking_issue}` (existing projects get it too); only the eight condition keys, each at most once.
- `work_sites.readiness_override_reason` (1-500), `readiness_override_by`, `readiness_override_at`: all three set or all null.
- `work_site_readiness` (created in plan 1) now holds data; `condition_key` is limited to the six manual keys.

New tables (foreign keys `on delete restrict`):

- `work_project_teams`: `project_id`, `manager_technician_id` (`technicians`), `active`, `version`, creator, `deactivated_at`/`deactivated_by`/`deactivate_reason` (1-500). Unique on `(project_id, manager_technician_id)` and `(id, project_id)`. An inactive team has all three deactivation values (`work_project_teams_deactivated_check`); reactivating clears them. Members are not stored: they are the `technicians` with `manager_technician_id` = the manager and `status <> 'inactive'`.
- `work_team_capacities`: primary key `(team_id, equipment_type_id)`, `daily_capacity` 1-100. Rows are overrides only; without one the type's `default_daily_capacity` applies.
- `work_deliveries`: `project_id`, `site_id`, `equipment_type_id` (composite foreign keys keep all in one project), `qty` 1-10000, `received_qty`, `planned_date`, `delivered_at`, `status` (`scheduled`, `in_transit`, `delivered`, `partial`, `problem`, `cancelled`), `vehicle` (≤ 60), `driver` (≤ 120), `reference_number` (≤ 60), `receiving_person` (≤ 120), `note` (≤ 1000), `status_reason` (1-500), `version`, creator and last updater. Checks: `delivered` has `received_qty = qty` and `delivered_at`; `partial` has `1 ≤ received_qty < qty` and `delivered_at`; other statuses have neither; `problem` and `cancelled` have a reason.

Indexes: `work_project_teams_manager_idx` (`manager_technician_id`), `work_deliveries_site_idx` (`site_id`), `work_deliveries_project_status_idx` (`project_id, status`), `work_deliveries_project_planned_idx` (`project_id, planned_date desc nulls first, id desc`).

Guards and access: `work_project_teams_project_fixed` (a team never changes project) and `work_team_capacities_project_guard` (team and equipment type are in one project). RLS is enabled on the three tables with no policies; after a revoke from all roles, `service_role` gets `select, insert, update`, and no `delete` (removing a capacity override happens inside the `security definer` function).

Derived, never stored:

- `delivered_qty` of a line (`work_line_delivered_qty`): the sum of `received_qty` of the site and type's deliveries in `delivered` or `partial`.
- `ac_delivered`: `not_checked` while the site has no non-cancelled delivery; else `ok` when every line has `delivered_qty ≥ planned_qty - cancelled_qty`, otherwise `missing`.
- `no_blocking_issue`: always `ok` until blockers exist.
- Readiness (`work_site_readiness_json`): `ready` when an override exists or every mandatory condition is `ok` or `n_a`; `blocked` when there is no override and a mandatory condition is `missing`.
- Site status (`work_site_status_with`): lifecycle when not `open`, then `installed`, `in_progress`, `ready`, `new` (plan 3 adds `planned`, below).

New `work_site_events.action` values: on a site `readiness_set` (changed conditions only), `readiness_override_set`, `readiness_override_cleared`, `delivery_added`, `delivery_updated` (changed keys only); on the project (`site_id` null) `settings_changed`, `team_added`, `team_updated`, `team_deactivated`, `team_reactivated`.

Functions (`security definer`, `set search_path = ''`, executable by `service_role` only): commands `set_work_site_readiness`, `set_work_site_readiness_override`, `update_work_project_settings`, `add_work_team`, `update_work_team`, `set_work_team_active`, `add_work_delivery`, `update_work_delivery`; reads `read_work_teams`, `read_work_team_candidates`, `read_work_deliveries`, and new versions of `read_work_project`, `read_work_sites`, `read_work_site`. Helpers are executable by no API role, except the guard function `work_guard_capacity_project`, which the first plan 2 migration grants to `service_role`. All require `work_actor_is_manager`, except `set_work_site_readiness`, which also admits `work_actor_team_manager(actor, project)`: an active technician manager with an active team in the project. Commands use plan 1's receipts.

Versioning: project settings compare and bump `work_projects.version`; teams and deliveries carry their own `version` and compare `expected_version` on change (`WORK_REQUEST_CONFLICT`). Readiness writes are per condition, last writer wins, and bump no version.

Local checks: `run_work_projects_checks.sh` (above) also applies these two migrations and runs `supabase/tests/work_projects_plan2.sql` in the same rolled-back transaction.

### Work projects, planning board (plan 3, 2027-01-02)

`20270103120000_work_plan_items.sql` (table, checks, indexes, grants) and `20270103121000_work_plan_commands.sql` (commands, reads and replaced functions), on top of plans 1 and 2. Staging only, applied through the Staging release gate after merge; not applied to Production. The Worker routes are in API.md, "Work projects, planning board (plan 3, 2027-01-02)".

`work_plan_items`: `project_id`, `site_id`, `team_id`, `equipment_type_id` (composite foreign keys keep all in one project), `work_date`, `qty` 1-10000, `status` (`draft`, `approved`, `withdrawn`), `source` (`manual`, `suggested`), `replaces_item_id` (the item a move replaced, same project, at most one successor), `version`, and who created, approved, withdrew (with `withdraw_reason`, 1-500) and last updated it. Checks: a draft is not approved; an approved item has `approved_by`/`approved_at`; a withdrawn item says who and when, plus a reason if it had been approved. Indexes: unique `replaces_item_id`, and partial indexes on non-withdrawn rows by `(project_id, work_date)`, `(team_id, work_date)` and `site_id`. RLS is enabled with no policies; after a revoke from all roles, `service_role` gets `select, insert, update`, and no `delete`.

Rules held by the functions:

- Site status (`work_site_status_with`): lifecycle when not `open`, then `installed`, `in_progress`, `planned` (an approved item dated project today or later), `ready`, `new`.
- Site cancel and close (`work_cancel_site`, also used by project cancel) withdraws drafts and approved items dated today or later with «إلغاء الموقع: <reason>» and sends each affected team one «سحب مهمة». Past approved items stay; restore brings nothing back.
- `set_work_team_active` refuses to deactivate a team with draft or approved items dated today or later: `WORK_TEAM_HAS_PLAN`.
- Quantity: planned - cancelled - installed - draft and approved items dated today or later; going over is `WORK_PLAN_QTY_EXCEEDED`, checked under the site's lock and again at approval. Warnings (`over_capacity`, `not_ready`, `blocked`, `over_remaining`) and split-site parts are derived at read, never stored.
- Notices are written by `create_operational_notification` (kind `work_plan`) in the same transaction; a notice that cannot be created does not fail the write.
- New `work_site_events.action` values: `plan_approved` (one per site per approve call), `plan_moved`, `plan_withdrawn`. Drafts write no history.

Functions (`security definer`, `set search_path = ''`, executable by `service_role` only, manager role required): commands `create_work_plan_item`, `create_work_plan_drafts`, `update_work_plan_item`, `approve_work_plan`, `move_work_plan_item`, `withdraw_work_plan_item`, `set_work_team_active` (replaced); reads `read_work_plan`, `read_work_plan_inputs`, `read_work_plan_drafts_receipt` (the stored result of a suggestion, asked before suggesting again), and new versions of `read_work_sites` and `read_work_site`. Commands use plan 1's receipts; the drafts receipt hashes the request, not the suggested items. `update`, `move` and `withdraw` compare `expected_version`. The other functions of the migration are helpers executable by no API role.

Local checks: `run_work_projects_checks.sh` (above) also applies these two migrations and runs `supabase/tests/work_projects_plan3.sql` in the same rolled-back transaction.

### Customer-paid installation orders, foundation (local candidate, 2027-01-01)

`20270102100000_customer_paid_orders_foundation.sql`; design: `docs/superpowers/specs/2027-01-01-customer-paid-installation-orders-design.md`. Applied to Staging (Staging Release Gate 53185213525, 2027-01-01); not applied to Production.

- `order_sources` gains `customer_paid` («تركيب مدفوع»), inactive and without aliases: the intake form and source filters list active sources only, and no import matches it. Paid orders write the code directly.
- `service_orders.source_service_order_id` (nullable, `on delete restrict`, partial index) links a paid order to its delivery order. The migration sets `lock_timeout = '5s'`; the index is built without `concurrently` (one transaction), a brief lock on `service_orders`, short because the column is new and the partial index holds no row yet.
- `additional_work_catalog_items` gains `kind` (`extra` default, or `installation`) and `ac_type` (text, 1-60; required for `installation`, null for `extra`). Existing rows are extras. `read_additional_work_catalog` returns `kind` and `acType`; `save_additional_work_catalog` accepts them (same signature, `ADDITIONAL_WORK_CATALOG_ITEM_INVALID` on a bad pair). A new item without `kind` is an extra; an update without `kind` keeps the stored kind and type. The Worker catalog route forwards both.
- `customer_paid_order_lines`: the price quote of a paid order. Each line is either a `catalog_item_id` or a `custom_label`, with `kind`, `ac_type`, `quantity` (> 0), `unit_price` (excluding VAT, snapshot) and `discount` (≥ 0). A discounted or custom line needs a `reason` of 3-500 characters. RLS is enabled with no policies; `service_role` has `select, insert` only.

Check: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_paid_orders_schema.sql`. That runner now applies the missing repository migrations and the accounting ones together in filename order: applying every other migration first failed once later migrations depended on `customer_accounts`.

### Customer-paid installation orders, commands (local candidate, 2027-01-01)

`20270102101000_customer_paid_orders_commands.sql`. Applied to Staging (Staging Release Gate 53185213525, 2027-01-01); not applied to Production. All functions are `security invoker`, `search_path = ''`, `service_role` only; writes take `(actor, idempotency key, fingerprint)` through `aw_idempotency_begin/finish` and are open to `customer_service`, `operations_manager` and `admin` (`AW_ACTOR_INVALID` otherwise). Errors: `P0001` invalid input, `PT409` state conflict.

- `cpo_create_order` inserts the paid order (`request_number` `CPO-YYYY-NNNNNN` from `cpo_order_number_seq`, `order_source_code` and `source` `customer_paid`, `closure_policy 'internal_direct'`, `delivery_type 'none'`, `status 'scheduled'` (like any manual order with a date, so the technician may go `in_transit` before payment; completion stays refused until paid), `work_type` `Installation` or `Extras`, `ac_type` of the first installation line, `ac_count` = installation units, or 1 for an extras-only order so it can be assigned; `Extras` never accrues pay) and its quote lines. Line kind and AC type come from the catalog item; a custom line is an extra. Prices are the catalog price at creation. From a source order, the source must be `completed` and not itself paid (`CPO_SOURCE_NOT_ELIGIBLE`), and installation units per AC type may not exceed the source's `ac_count` for its `ac_type` (0 for other types) minus installation units on its other non-canceled paid orders (`CPO_QUANTITY_EXCEEDS_DELIVERED`); creations per source are serialised by an advisory lock, then the source is read `for share`. `buyerKind 'company'` is refused (`CPO_COMPANY_NOT_SUPPORTED`). Other codes: `CPO_PAYLOAD_INVALID`, `CPO_LINES_INVALID`.
- `customer_paid_order_requests` (insert-only, RLS, `service_role` `select, insert`) links each request that `cpo_submit_for_payment` created to its order. The order's quote request (`cpo_quote_request_id`) is the latest linked one that is not `canceled_before_payment` / `canceled_refunded`; the payment gate, the resubmit check, the cancel check and the reassignment guard look at it alone. A `before insert` trigger on `aw_requests` (`cpo_guard_quote_request`) refuses any other root request on a paid order (`CPO_QUOTE_REQUEST_ONLY`, so a technician cannot open one with `aw_submit_request`); the submit lets its own insert through with the transaction-local setting `rentit.cpo_quote_submit`. Increases on the quote request stay open to the technician.
- `cpo_submit_for_payment` needs an assigned technician (`CPO_TECHNICIAN_REQUIRED`) and no current quote request (`CPO_ALREADY_SUBMITTED`). It writes one `aw_requests` row (`buyer_kind 'individual'`, submitter = the office actor) and its lines from the quote: a catalog line is a `list` line at the quote's price with its discount `pending`; a custom line is a `custom` line for the accountant to price (the quoted price and reason are a proposal: in the `submitted` event metadata and in `cpo_read_order` as `customLineProposals`). Status `pricing_pending` when any discount or custom line, else `awaiting_payment`.
- `cpo_confirm_customer_price` (spec call 8) lets the office record the customer's acceptance of the accountant's price on the quote request: `awaiting_customer_confirmation` to `awaiting_payment`, event `customer_price_confirmed`, same as the technician's `aw_confirm_customer_price` (`AW_VERSION_CONFLICT`, `AW_INVALID_STATE`; `CPO_INVALID_STATE` without a quote request).
- `cpo_cancel_order` cancels a paid order before submit only; after it, `aw_cancel_request` comes first. `cpo_read_order` returns the order, a source summary, the quote (`lines`, `totals` at the current VAT rate, `needsPricing`), the quote request (else the latest canceled one), `customLineProposals` and `paymentCleared`. `cpo_payment_cleared` is true when the quote request is `ready_to_execute`, `execution_reported`, `execution_approved` or `closed`.
- Triggers on `service_orders`, whose `WHEN` clauses skip every row that is not `customer_paid`: `cpo_guard_reassign` refuses a `technician_id` change while a quote request is current (`CPO_REASSIGN_AFTER_SUBMIT`); `cpo_guard_completion` (update) and `cpo_guard_completion_insert` refuse `status 'completed'` before payment (`CPO_PAYMENT_REQUIRED`); `cpo_guard_cancel` refuses a change to `status 'canceled'`/`'cancelled'` while a quote request is current (`CPO_ALREADY_SUBMITTED`, as `cpo_cancel_order` does), so the legacy order update and order control cannot cancel a paid order without its refund or free its delivered units for a second paid order: the accountant cancels the request first (`aw_cancel_request`; after payment, once the refund is executed and the request is `canceled_refunded`). They apply to every writer; the Worker answers each code with 409 and its Arabic message on any order route.

Check: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_paid_orders_commands.sql`.

### Customer-paid installation orders, money (local candidate, 2027-01-01)

`20270102102000_customer_paid_orders_money.sql` (design §10 answer 1). Applied to Staging (Staging Release Gate 53185213525, 2027-01-01); not applied to Production. On a paid order's quote request (`customer_paid_order_requests`), a line is an installation line when its quote line snapshot (`customer_paid_order_lines.kind`, matched by position: request `line_no` = quote line order by id, `cpo_request_line_kind`) is `installation`, so a later catalog kind change does not move it; custom lines, extra items and every line of an increase (child request) are extras. Installation lines are paid to the contractor by the installation pay rule only, extras by the additional works payable only.

- `aw_contractor_payable_basis(request_id)` returns `(net, vat, gross)`: the extra lines of a quote request, the request totals for every other request. `fin_record_contractor_collection` and `fin_verify_direct_transfer` build the `contractor_payables` row from it (an installation-only quote gets a `canceled` payable of 0.00). Custody and the receipt stay the full gross.
- `fin_apply_reduction` refunds the whole cut to the customer as before, but on a quote request the payable shrinks by the extras share only: the net of the cut lines that are not installation lines (`scope_detail.lines` from `aw_review_execution`), or for a full cancel what is left of the payable. Other requests are unchanged.
- `inst_capture_accruals`: a `customer_paid` order accrues side `pay` only and is never selected again for a missing claim. Its quantity is `cpo_installation_quantity(order)`: installation units on the current quote request (ordered minus canceled at execution minus corrected), so a refunded installation unit lowers an open pay accrual. It qualifies through the non-Zamil branch of `inst_order_qualification` (its own `completed_at`); an `Extras` order never accrues. The pay side is never blocked by entity mapping.
- While the quote request is not yet `execution_approved` or `closed` (`cpo_pay_awaiting_review`), the pay accrual is kept `blocked` with the new block reason `AWAITING_EXECUTION_REVIEW` (added to `installation_accruals_block_reason_check`). `inst_approve_accruals` skips it, because only suggested accruals are approved, and `inst_set_manual_price` refuses it (`INST_ACCRUAL_NOT_PRICEABLE`). After the review the sweep prices it with the final installation quantity and applies the rule's automatic approval as usual. So an installation unit refunded at the review is never paid.
- Whatever the rule basis, a `customer_paid` pay accrual whose quantity is null or below 1 is kept `blocked` `QUANTITY_INVALID` with no rule or amount, in capture and re-pricing (`inst_evaluate` checks the quantity for `per_unit` only, so a `per_order` rule would otherwise price it). Every installation unit cut at the review (quantity 0) therefore leaves it blocked `QUANTITY_INVALID` for the accountant, not reversed (the order still qualifies); so does a quote request with no current row (quantity null). `20270102104000_customer_paid_orders_manual_price_units.sql` (owner decision 2027-01-01) makes `inst_set_manual_price` refuse such an accrual (`INST_ACCRUAL_NOT_PRICEABLE`): with no installation units left there is nothing to pay, so the accountant cannot price it by hand either. Ordinary orders keep the existing manual pricing.
- `inst_order_collection_status` (used by `inst_pay_status`, `inst_pay_ready`, `inst_settlement_plan`): a `customer_paid` order has no claim; it is `collected` once its current quote request has a `verified` receipt (a verified direct transfer, or contractor cash after the remittance match), else `not_billed`. So cash not yet remitted keeps the approved pay `awaiting_collection`; every other order is unchanged.
- If the quote request ends `canceled_refunded` after the order was completed, the order stays completed (the completion guard fires only on the transition) and `cpo_payment_cleared` is false. The existing rules apply: nothing is reversed because the order still qualifies; a cancel is only possible before execution is reported, so the pay accrual is still waiting for the review and cannot have been approved. With no current quote request it has no quantity and is blocked `QUANTITY_INVALID` for the accountant, also under a `per_order` rule.

Check: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_paid_orders_money.sql`. `aw_finance_concurrency.sh` now applies migrations in one pass in filename order, as `run_aw_finance_checks.sh` does (the two-pass order failed on `customer_accounts`).

### Customer-paid installation orders, reads and installation-item guard (local candidate, 2027-01-01)

`20270102103000_customer_paid_orders_reads.sql`. Applied to Staging (Staging Release Gate 53185213525, 2027-01-01); not applied to Production. Copies of the latest definitions with one change each; same signatures and `service_role`-only execute.

- `aw_request_list_item` (technician list and accounting queues) also returns `orderSourceCode`; the accounting queue labels `customer_paid` requests «تركيب مدفوع».
- `aw_read_quote_context` offers only catalog items with `kind 'extra'`.
- `aw_submit_request` (root requests and increases) refuses a catalog item with `kind 'installation'` with `AW_ITEM_NOT_ALLOWED` (`P0001`, HTTP 422), so installation is never billed a second time as extra work. `cpo_submit_for_payment` writes its request lines itself and is not affected. Its exemption for the setting `rentit.cpo_quote_submit` is unused: nothing calls `aw_submit_request` with it set (the quote submit sets it only around its own `aw_requests` insert), so it is kept only for a quote submit that would build its lines through `aw_submit_request`. An increase therefore holds extras only. The guard covers catalog items only: a technician's custom line has no kind, carries no price, and is billed only at what the accountant decides, so accountant pricing is the sole control over what it contains.
- The November (v1) submit (`/api/technician/orders/:id/additional-works`, refused once `AW_V2_WRITES_ENABLED` is on) is unchanged in SQL; its form hides installation items.

Check: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_paid_orders_commands.sql`.

Staging E2E data (`tests/staging-customer-paid-orders.spec.js`, seeded by `scripts/seed-staging-e2e.mjs`): the `E2E-CPO-SOURCE` deliveries, the `[E2E]` catalog items `e2e_cpo_install_split` and `e2e_cpo_bracket`, and one completed `[E2E]` paid order with a closed request and a `ready` 40.00 payable on the `[E2E]` contractor per gate run. None of it is a real customer or real money.
