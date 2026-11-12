# Database Design and Operations

Last reviewed: 2026-09-06

## Authority and Environments

Supabase Postgres is the operational database. Ordered schema history lives in `supabase/migrations/`; `edge-api/migrations/` is legacy D1 history and must not be treated as the production migration source.

| Environment | Supabase ref | Purpose |
|---|---|---|
| Production | `ebpdlfweiojtqwrragzc` | Live operational data |
| Staging | `dfxmvsydcjabmlkzmsru` | Persistent preview branch `staging`; isolated migration, smoke, and load validation |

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
  rows use direct closure. Archives preserve the policy during restoration.
- `service_orders.warehouse_received_at` and `warehouse_received_by_user_id`: optional manager-confirmed physical
  receipt state for an active ordinary service order. It is independent from order status and records the confirming
  application user; every change is also appended to the order and global audit trails.
- `service_order_photos`, `service_order_archives`, `order_messages`.
- `technicians`, `service_time_standards`, `internal_area_clusters`.
- `assignment_settings`, `operations_day_snapshots`.
- `notifications`, `push_subscriptions`, `fcm_device_tokens`.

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
`assigned_to_technician/technician -> pending_manager_review/technician_manager -> closed/closed` as applicable.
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

Committed imports never delete `project_sites`. They first mark prior rows `missing_from_latest`, then upsert imported rows as `present`; an existing site's operational `status` is deliberately absent from the conflict-update list, so source refreshes do not reactivate or deactivate it. Per-site source quantities are upserted only for schools in the import. The registry remains independent from `service_orders`, and no import mutates an order or execution state.

Project planning and school execution remain independent from `service_orders`; no existing order is migrated or linked.

The versioned configuration and controlled-change domain adds:

- `project_equipment_types`: stable project-scoped equipment identities with bilingual labels, unit, status, ordering, and immutable semantics after first reference.
- `project_configuration_versions`: optimistic `draft -> proposed -> published|rejected` versions; replacing a publication marks the former version `superseded` without changing its snapshot.
- `project_configuration_areas`, `project_configuration_targets`, and `project_configuration_site_targets`: immutable area, area/equipment, and school/equipment facts owned by one configuration version. Composite keys prevent cross-project or cross-version targets.
- `project_change_requests`: versioned draft/proposal/decision/application records referencing source and resulting configuration versions.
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

Additional works (`20261111130000_additional_works_foundation.sql`) use a three-price model: the accountant-owned `additional_work_catalog_items` holds reference prices, the technician proposes a price per line (`price_source` `catalog`, `override` with a mandatory reason, or `custom` without a catalog item), and the accountant sets `approved_unit_price` with a mandatory reason when it differs. All prices exclude VAT; `additional_work_requests.vat_rate` is snapshotted and `proposed_*`/`approved_*` subtotal, VAT, and total columns are checked arithmetically, while generated line totals are reconciled to the request subtotals by deferred constraint triggers at commit. The state machine is `submitted -> approved | rejected | returned_for_correction`, `returned_for_correction -> submitted`, and `approved -> voided`; every update must advance `version` by one, deciders and voiders can never be the submitter, at most one request per service order is open, and approved, rejected, or voided requests and their lines and files are immutable except the audited void. Catalog items are never deleted (status `inactive`), catalog and request events and file metadata are append-only, RLS is enabled on every table, browser roles have no grants, and `service_role` receives only the listed privileges (no delete on requests or catalog). `additional_work_catalog_state.vat_rate` (default `0.15`) is the rate snapshotted onto new requests.

`20261111140000_additional_works_commands.sql` adds the only write path, all `SECURITY INVOKER`, `search_path=''`, revoked from browser roles, and executable only by `service_role`: `submit_additional_work_request` (locks the service order, replays an exact `(submitter, Idempotency-Key, fingerprint)` retry or raises `ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED`, accepts only `in_transit`/`completed` orders assigned to the actor or, for a top-level technician manager, a direct team member with `team_role = 'member'` (the same rule as closure authorization; a sub-manager is never inside another manager's scope), and validates every line against the active catalog), `resubmit_additional_work_request` (from `returned_for_correction`, re-priced against the current catalog but keeping the original VAT rate), `decide_additional_work_request` (`accountant` or `admin`, never the submitter; approve sets every line's final price, requires a reason for each change and a photo for `requires_photo` items; reject/return require a reason), `void_additional_work_request` (`admin`, approved only), `attach_additional_work_request_file` (idempotent per object key, open requests only, at most 20; each new file advances the request `version`, so a decision prepared before the upload fails with `ADDITIONAL_WORK_VERSION_CONFLICT`), `save_additional_work_catalog` (`accountant` or `admin`, optimistic `catalog_version`, upsert without deletes, one catalog event per changed item), and the scoped reads `read_additional_work_catalog`, `read_additional_work_requests` (keyset pagination, at most 100 rows; technicians see their own and direct-team requests, `accountant`/`admin`/`operations_manager` see all), and `read_additional_work_request` (lines, files, events; out-of-scope requests are reported as not found). Failures are stable `ADDITIONAL_WORK_*` codes listed at the top of the migration. `supabase/tests/additional_works_foundation.sql` and `supabase/tests/additional_works_commands.sql` hold rolled-back behavioural checks; the command checks also run as `service_role`, which needs `SELECT` on `users`, `user_workspace_roles`, and `technicians` and `UPDATE` on `service_orders` (row lock).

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
