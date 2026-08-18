# Database Design and Operations

Last reviewed: 2026-08-03

## Authority and Environments

Supabase Postgres is the operational database. Ordered schema history lives in `supabase/migrations/`; `edge-api/migrations/` is legacy D1 history and must not be treated as the production migration source.

| Environment | Supabase ref | Purpose |
|---|---|---|
| Production | `ebpdlfweiojtqwrragzc` | Live operational data |
| Staging | `dfxmvsydcjabmlkzmsru` | Persistent preview branch `staging`; isolated migration, smoke, and load validation |

The repository should remain linked to Staging during Staging work. Always verify the linked ref before a remote command.

## Domain Tables

### Identity and access

- `users`: numeric application identities, state, roles, and the `auth_user_id` link to Supabase Auth. After rolling migration or managed account creation succeeds, the legacy password hash is replaced by a non-secret managed marker and is no longer accepted by browser or native-mobile login. Application `status` remains the immediate authorization gate even when Supabase access tokens have not yet expired.
- `user_workspace_roles`: many-to-many workspace roles.
- `audit_logs`: security and operational audit trail.

### Catalog and customer ordering

- `products`, `bookings`.
- `footer_settings`, `home_settings`.

### Service-order operations

- `service_orders`: primary operational aggregate.
- `service_order_photos`, `service_order_archives`, `order_messages`.
- `technicians`, `service_time_standards`, `internal_area_clusters`.
- `assignment_settings`, `operations_day_snapshots`.
- `notifications`, `push_subscriptions`, `fcm_device_tokens`.

### Project planning

- `projects`: project identity, lifecycle, installation window, and transport/delivery methodology.
- `project_areas`: project-scoped operational areas with planned dates, allocated installation-team count, and an optional parallel-work group.
- `project_area_targets`: planned unit and school-allocation counts per area and equipment type. These allocations are not a substitute for unique school records.
- `project_sites`: the normalized school/location register. A composite foreign key guarantees that each site belongs to an area in the same project.

Project planning is currently independent from `service_orders`; no existing order is migrated or linked in the foundation phase.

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

- `operations_summary()`: bounded dashboard summary read.
- `apply_auto_assignment_batch(...)`: transactional assignment batch.
- `list_assignment_candidate_orders(...)`: bounded effective-task-date read for unassigned, assigned, or all actionable orders; executable only by the backend role.
- `apply_manual_order_assignment(...)`: optimistic manual/regional assignment transaction that requires the expected current technician and atomically writes the order audit entry, global audit row, notifications, and assignment push outbox.
- `apply_auto_unassignment_batch(...)`: guarded transactional removal of automatic assignments; it requires both the expected technician and exact latest automatic-assignment audit entry.
- `create_import_job(...)`: validates row/chunk bounds and creates the job, all chunks, and preview consumption in one transaction.
- `claim_import_job_chunk(...)`, `complete_import_job_chunk(...)`, and `fail_import_job_chunk(...)`: service-role-only, `SECURITY INVOKER` import lifecycle operations. Claims use row locking with `SKIP LOCKED`; completion validates the claim token and increments job counters transactionally so concurrent Queue workers cannot claim the same chunk or overwrite each other's totals.
- `update_managed_user_profile(...)`: service-role-only, `SECURITY INVOKER` managed identity mutation. It validates the primary/workspace roles, updates the application profile, increments `session_version`, and optionally replaces all workspace roles in one transaction.
- `create_managed_technician_account(...)`: service-role-only, `SECURITY INVOKER` creation of the application user, workspace roles, and technician profile in one transaction.
- `update_managed_technician_account(...)`: service-role-only, `SECURITY INVOKER` update or rollback of the application identity and technician profile. It increments `session_version` and preserves the regional manager/member relationship transactionally.
- `create_project_workspace(...)`: service-role-only, `SECURITY INVOKER` creation of a project, its areas, and allocation targets in one transaction. Any invalid row or uniqueness conflict rolls back the complete project plan.
- `append_order_message(...)`: service-role-only, `SECURITY INVOKER` append of one internal order message and its service-order audit entry in the same transaction.
- `execute_compat(text)`: temporary restricted bridge for the remaining SQL-shaped provider-integration and desktop-control paths. `ordersService` and the Excel import lifecycle are no longer consumers. The Worker creates its compatibility binding only when `SUPABASE_SQL_COMPAT_ENABLED=true`; remove the flag and function after the remaining callers are migrated.
- `set_updated_at()`: shared timestamp trigger helper with a fixed search path.

Privileged functions must revoke default `PUBLIC` execution and grant only the intended backend role. Do not introduce `SECURITY DEFINER` as a shortcut around authorization.

Managed account, technician, legacy identity-read, and Excel import lifecycle routes are not consumers of `execute_compat`. The `identity` adapter reads application users, workspace roles, and technician linkage for login/session/admin flows. Audit logging, audit-list reads, notification records, notification recipients, task summaries, push subscriptions, and service-order reads and mutations use explicit adapter operations backed by scoped PostgREST requests or purpose-specific RPCs. This includes provider/mobile order matching, technician assignment, closure state, and order-photo metadata. The D1 SQL implementations remain behind the explicitly selected D1 provider.

## Access Model

- Public-schema tables have RLS enabled.
- Direct browser table access is not part of the current application flow.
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
