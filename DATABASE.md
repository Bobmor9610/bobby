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

- `users`: application identities, password hashes, state, and session version.
- `user_workspace_roles`: many-to-many workspace roles.
- `audit_logs`: security and operational audit trail.

### Catalog and customer ordering

- `products`, `bookings`.
- `footer_settings`, `home_settings`.

### Service-order operations

- `service_orders`: primary operational aggregate.
- `service_order_photos`, `service_order_archives`, `order_messages`.
- `service_order_export_events`: append-only technician export audit events with actor, format, selected tab, and view position at export time.
- `technicians`, `service_time_standards`, `internal_area_clusters`.
- `assignment_settings`, `operations_day_snapshots`.
- `notifications`, `push_subscriptions`, `fcm_device_tokens`.

The operations task-list read is a bounded raw-row contract: its default page size is 40 and its maximum is 100. Ordinary browsing does not request an exact PostgREST count and returns `total = null`; callers that genuinely render an exact total must opt in with `includeTotal=true`. Continuation uses the primary sort value plus immutable `id` in the same direction. Effective task-date pagination is an operations-only opt-in that merges three mutually exclusive, fixed `pageSize + 1` reads (`scheduled_date`, then `preferred_date`, then `created_at`); generic service-order consumers remain on the single-column read path.

Server filters are composed rather than overwritten: date, search, SLA-risk, region/city, technician/unassigned, authorization, and cursor predicates all remain conjunctive. Region keys expand to the configured city aliases before persistence. Search is bounded to 2–80 characters and only checks order references, phones, and customer names using exact/prefix-compatible predicates. Safe punctuation is preserved inside quoted PostgREST values, while raw wildcard controls (`*`, `%`, `_`) are rejected with HTTP 400 so D1, PostgREST, and the compatibility fallback share one meaning. Leading-wildcard customer substring search is disabled until a representative Staging query plan proves it safe. Do not add an index for this path without measured `EXPLAIN` evidence.

The operations aggregate and list database-query acceptance budget is p95 at or below 250 ms for each query shape, with neither allowed to regress more than 10% from its own comparable baseline. The local evaluator enforces those numbers but does not measure Postgres. Representative isolated-Staging query plans and advisor evidence are still required before claiming the database performance is verified; see `docs/operations-performance-evidence.md`.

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
- `record_service_order_export(...)`: atomically appends an export event and updates the denormalized export summary on `service_orders`.
- `execute_compat(text)`: restricted compatibility bridge for legacy SQL-shaped code; callable only by the backend role.
- `set_updated_at()`: shared timestamp trigger helper with a fixed search path.

Privileged functions must revoke default `PUBLIC` execution and grant only the intended backend role. Do not introduce `SECURITY DEFINER` as a shortcut around authorization.

`service_orders.export_count` and the `last_export_*` fields are read-optimized summaries. `service_order_export_events` remains the audit source of truth. View positions are deliberately historical snapshots and must never replace SO/WO as an order identifier.

Release order matters for compatibility: apply and verify the database migration first, then deploy the API Worker, and finally the frontend. The previous application version safely ignores the additive columns, while the new Worker requires them in its order projection.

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
