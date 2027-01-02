# API Contract

Last reviewed: 2026-09-24

The executable route inventory is `edge-api/src/routeMatcher.js`; this document explains the stable families and security conventions.

## Base URLs

- Local: `http://127.0.0.1:8787`
- Production API: `https://api.trkeebpro.app`
- Production same-origin gateway: `https://trkeebpro.app/api/*`
- Staging: `https://api-staging.trkeebpro.app` (isolated Worker and resources; kept fail-closed until readiness checks pass).
- Staging same-origin gateway: `https://staging.trkeebpro.app/api/*` through the isolated frontend Worker Service Binding.

## Common Conventions

- JSON request bodies use `Content-Type: application/json` unless the endpoint uploads a file.
- Authenticated browser requests use HttpOnly access and refresh cookies. The native Android application uses the dedicated mobile session contract and sends its access token as a bearer token; legacy non-browser clients may continue to use `/api/auth/login` during migration.
- `X-Workspace-Role` selects one of the roles already assigned to the authenticated user; it does not grant a role.
- On `401`, the browser performs one single-flight refresh attempt and retries the original request once. A rejected refresh invalidates the browser session. `403` means the current identity lacks access; compatibility clients revalidate `/api/auth/session` before treating a legacy `403` response as an expired session.
- Responses expose `X-Request-ID`, `Server-Timing`, and `Retry-After` where applicable.
- API responses are private/no-store by default.
- `429` indicates a rate limit; clients should honor `Retry-After`.

## Gateway Credentials

| Flow | Credential |
|---|---|
| Frontend Worker to API Worker | `X-Tarkeeb-Pro-Proxy-Secret` |
| Provider order synchronization | bearer token or `X-Provider-Sync-Token` |
| VPS automatic assignment | `X-VPS-Automation-Token` |
| Technician application | `X-Technician-App-Key` or supported bearer session |

These values are secrets and must never be embedded in public JavaScript.

## Rate Limits

Configured one-minute policies:

- Authentication: 10 requests per IP.
- General API: 100 requests per actor/IP.
- Excel upload/preview: 5 requests per actor/IP.
- Customer school photo/complaint submission: 5 requests per actor/IP.
- Technician routes: 90 requests per actor/IP.

Cloudflare bindings are authoritative in deployed environments. KV is only the fallback path.

## Health and Authentication

- `GET /api/health`
- `POST /api/auth/register` — legacy direct-client registration; blocked by the browser gateway and not used by the current React application.
- `POST /api/auth/browser/login` — cookie-only React login; the JSON response contains the safe user object and never contains access or refresh tokens.
- `POST /api/mobile/auth/login` — Supabase-only native Android login; returns `accessToken`, the rotating `refreshToken`, `expiresAt`, and the safe user object without setting cookies.
- `POST /api/mobile/auth/refresh` — exchanges `{ "refreshToken": "..." }` for a rotated access/refresh pair; invalid sessions return `401` with `X-Auth-Invalidated: true`, while provider/network failures return `503` without invalidating the client session.
- `POST /api/mobile/auth/logout` — accepts the current refresh token in JSON, uses the bearer access token to request Supabase session revocation, and always permits local client cleanup.
- `POST /api/auth/login` — legacy custom/Supabase bearer-token compatibility contract; blocked by the browser gateway and no longer used by the current Android application.
- `GET /api/auth/session`
- `POST /api/auth/password` — one-time password rotation for an authenticated managed account, from a browser or a native Bearer session. When `AUTH_BEARER_PASSWORD_CHANGE_ENFORCED=true`, Bearer sessions with a required change receive `403 PASSWORD_CHANGE_REQUIRED` on every other API route except session, refresh and logout; the flag is off until native clients are tested. Requires matching `newPassword` and `confirmPassword` values that satisfy the strong-password policy. A successful response persists the Supabase Auth password, clears `users.must_change_password`, revokes refresh sessions, clears both browser cookies, and requires login with the new password.
- `POST /api/auth/refresh`
- `POST /api/auth/logout`

Example login body:

```json
{
  "email": "user@example.com",
  "password": "replace-with-user-input"
}
```

Successful browser authentication sets `tarkeeb_session` as an HttpOnly access cookie and `tarkeeb_refresh` as an HttpOnly, `SameSite=Strict` refresh cookie scoped to `/api/auth`. The browser JSON response is `{ "user": ... }`; React never receives either token. The access-cookie lifetime follows Supabase `expires_in` with a one-day safety cap; the refresh cookie has a seven-day browser lifetime. Supabase remains authoritative for the token's actual validity. Never log passwords or raw tokens.

Cross-site protection (local B10): a `POST`/`PUT`/`PATCH`/`DELETE` that carries the `tarkeeb_session` cookie and no bearer token is refused with `403 CROSS_SITE_REQUEST_REJECTED` when its `Origin` is not in `CORS_ALLOWED_ORIGINS`, or when it has no `Origin` and `Sec-Fetch-Site` is `cross-site`/`same-site`. The frontend gateway forwards `Origin` and `Sec-Fetch-Site`. Bearer clients (mobile, tools) and non-browser callers without either header are unaffected.

The legacy `/api/auth/login` response continues to expose bearer fields only for explicitly identified compatibility clients. The frontend Worker rejects both legacy `/api/auth/login` and `/api/auth/register`, preventing browser code from reaching token-bearing responses. Browser and native Android login never fall back to a custom JWT. `AUTH_ROLLING_MIGRATION_ENABLED=true` allows an unlinked application user with valid legacy credentials to be created in Supabase Auth once, linked through `users.auth_user_id`, and issued a normal Supabase session. Linked users never fall back to the legacy password hash. Legacy application-user, workspace-role, and technician-link reads are provider-neutral through the `identity` database adapter; route code does not select D1 SQL or Supabase PostgREST.

With `AUTH_ACCOUNT_LIFECYCLE_ENABLED=true`, `POST /api/admin/users`, `PUT /api/admin/users/:id`, and `DELETE /api/admin/users/:id` create, update/ban, and delete the Supabase Auth identity together with the application profile. Managed updates atomically change the application profile, increment `session_version`, and replace workspace roles before updating Supabase Auth; a provider rejection restores the previous profile and roles. The operations technician create/update/delete routes use the same backend lifecycle. Creation compensates by removing a newly created Auth identity if the application record fails; deletion marks the application user inactive before removing the Auth identity and database profile.

Technician account creation and profile updates use named identity operations. Supabase creates the application user, workspace roles, and technician profile through one service-role-only transaction; updates atomically preserve `manager_technician_id` and `team_role` for regional managers and their members while revoking old application sessions. Email/code uniqueness checks and hierarchy/order deletion guards are also provider-neutral adapter operations. These lifecycle routes do not depend on the generic `execute_compat` SQL bridge; equivalent D1 statements remain only inside the explicitly selected local D1 adapter.

Audit and notification routes use named database-adapter operations rather than SQL text: audit writes and filtered reads, notification creation and role recipients, task summaries, FCM/Web Push subscriptions, and notification read state are scoped through PostgREST in Supabase environments. The residual SQL compatibility binding is temporary, explicitly controlled by `SUPABASE_SQL_COMPAT_ENABLED`, and is not a permitted persistence path for new code.

Service-order routes also use the named `serviceOrders` adapter boundary. Supabase-backed order reads, field updates, inserts, provider/mobile reference matching, closure transitions, and photo metadata use scoped PostgREST requests; D1 SQL remains isolated in the explicit D1 fallback adapter. `ordersService` must not access `env.DB` or `execute_compat` directly.

Android stores the mobile access token, rotating refresh token, expiry, and user session in an AES-GCM value protected by Android Keystore. It sends the access token only on protected requests. A protected-request `401` triggers one serialized refresh operation and one retry; concurrent failures reuse the newly rotated token. Only an explicit invalid-session response clears local state. Login and refresh never carry a previous bearer token, and mobile auth responses are `no-store`.

The React application initializes authentication through `GET /api/auth/session`. If only the access token expired, it calls `POST /api/auth/refresh`, rotates both cookies, and retries session initialization once. A missing, expired, revoked, or inactive session returns `401`; invalid refresh state expires both cookies. Concurrent browser failures share one refresh request.

`POST /api/auth/logout` asks Supabase Auth to revoke the current Supabase session when provider cookies are present, then expires both browser cookies. The mobile logout route performs the equivalent revocation using its bearer/JSON credentials. The transitional custom JWT path remains compatible but has no refresh token; its logout is cookie-local and its JWT lifetime remains seven days.

## Operations

### Project workspace

- `GET /api/projects`: bounded project list for `admin` and `operations_manager`; an `excel_uploader` sees only actively linked projects.
- `POST /api/projects`: requires an authenticated `admin` or `operations_manager` workspace role and a non-empty `Idempotency-Key` of at most 200 characters. The JSON body is bounded at 256 KiB by both declared and actual UTF-8 size before parsing; malformed, non-object, invalid, or duplicate area/target input returns `400` (oversize returns `413`) without partial writes. The Worker normalizes the command, fingerprints the project and areas, and passes server-derived actor/request metadata to the backend-only atomic creation RPC. An exact retry returns the original project identity; reusing a key for a different normalized command returns `409 PROJECT_IDEMPOTENCY_KEY_REUSED`, and duplicate project codes return `409`.
- New project creation is source-neutral: `scopeType` defaults to `national`, `countryCode` defaults to `SA`, and the setup page builds areas only from active canonical Saudi regions returned by `GET /api/projects/geography/reference-data`. National creation may select all or a subset of those regions; `regional` creation requires exactly its selected canonical region. Every generated area has a stable uppercase code, `regionCode`, and zero `window`/`split` equipment target placeholders and zero team allocation; source quantities are introduced only by a later committed source import. Unknown or inactive regions and regional ownership mismatches are rejected atomically.
- `GET /api/projects/:id`: project overview including `project.sourceRevision`, area plans, equipment-type targets, team allocation, parallel-work groups, and separately reported planned school allocations versus registered sites.

The React setup workflow loads canonical reference data through the established frontend service/repository layer before rendering the form. Loading and reference-data failures are bounded and fail closed; installation dates, team counts, parallel groups, and transport methodology remain explicit operational inputs. Project editing and service-order linkage remain deferred.

#### Project geography

Project geography is a Worker-owned boundary over the canonical `operational_regions` and `operational_cities` catalogs. All three routes require an active authenticated workspace role. Reference and project reads allow `admin` and `operations_manager`; the save route allows only `admin`. Other roles receive `403 { "message": "Project geography access required" }`. A project id must be a positive integer or the response is `400`.

- `GET /api/projects/geography/reference-data` returns `200 { regions }`, with at most 50 active canonical regions. Each region contains `{ code, nameAr, nameEn, sortOrder, cities }`; `cities` contains at most 500 active canonical city rows across the response, each shaped as `{ code, regionCode, nameAr, nameEn, sortOrder }`. Results are ordered by canonical sort order and code. Inactive catalog entries are never returned.
- `GET /api/projects/:projectId/geography` returns the current active planning geography as `{ project, areas, registrySummary, cityBreakdown }`. `project` contains `{ id, projectCode, name, scopeType, countryCode, scopeRegionCode, geographyVersion }`. At most 50 non-canceled areas are returned; each area contains its stable identity, code, name, status, canonical `regionCode`, sort order, and bounded project-city rows. Project-city rows include their stable identity, canonical city/region codes and bilingual labels, active/inactive status, sort order, optimistic version, and whether the underlying canonical city remains active. `registrySummary` is server-owned and counts `{ uniqueSchoolCount, windowSchoolCount, windowDeviceCount, splitSchoolCount, splitDeviceCount }` from current committed school/equipment baselines. `cityBreakdown` is bounded and reports those same counts with canonical city and education-office labels. An unknown project returns `404 PROJECT_NOT_FOUND`. Canceled areas remain available through project audit history rather than this active planning read.
- `PUT /api/projects/:projectId/geography` accepts `{ expectedVersion, scopeType, countryCode, scopeRegionCode, areas }`. `expectedVersion` is the last observed positive `geographyVersion`. `scopeType` is `national` or `regional`; a regional command requires a non-empty canonical `scopeRegionCode`, while a national command requires it to be null or absent. `countryCode` is a two-letter code. `areas` contains at most 50 unique `{ projectAreaId, regionCode, cityCodes }` rows, with at most 500 city-code rows in total. Region and city codes are non-empty canonical strings of at most 64 characters; duplicate area identities and duplicate normalized city codes are rejected. The actual UTF-8 JSON body and declared `Content-Length` are capped at 256 KiB. Oversized input returns `413`; malformed or invalid bounded input returns `400`.

Every geography save requires a non-empty `Idempotency-Key` of at most 200 characters. The Worker normalizes casing and whitespace, deterministically sorts the area/city arrays, creates a SHA-256 fingerprint over the project, expected version, scope, and normalized rows, and supplies only server-derived actor identity, role, and bounded request metadata. The browser has no direct Supabase write path: the adapter invokes only the audited `save_project_geography` RPC, which repeats active-admin authorization, locks the project, validates canonical region/city ownership and complete non-canceled area coverage, updates non-destructively, increments `geographyVersion`, and writes the audit event and idempotency receipt atomically.

An exact idempotent replay returns the original result. Reusing the key for a different normalized command returns `409 PROJECT_IDEMPOTENCY_KEY_REUSED`; a stale `expectedVersion` returns `409 PROJECT_GEOGRAPHY_VERSION_CONFLICT`; incomplete active-area coverage returns `409 PROJECT_GEOGRAPHY_AREAS_INCOMPLETE`. Clients must refresh the project geography before retrying a conflict. Successful saves return the RPC-owned geography snapshot with the incremented version. Provider details and database messages are never returned in generic failures.

#### Guarded `SCHOOL-AC-2026` Eastern conversion

`npm run project:scope-eastern -- --target staging|production --project-code SCHOOL-AC-2026 [--apply]` is an operator command, not a browser route and not a grant of release authority. It is dry-run-first. It accepts only the exact project code and known target ref, verifies the locally linked ref and pinned project/configuration/geography/catalog versions before its first write, and prints only target-ref suffixes, versions, counts, and approved codes. Credentials, request headers, RPC results, and environment values are never emitted.

The secure operator environment supplies `SCHOOL_AC_2026_EXPECTED_PROJECT_ID`, `SCHOOL_AC_2026_EXPECTED_CONFIGURATION_VERSION`, `SCHOOL_AC_2026_EXPECTED_GEOGRAPHY_VERSION`, and `SCHOOL_AC_2026_EXPECTED_CATALOG_VERSION`; apply also requires the numeric `SCHOOL_AC_2026_CONVERSION_ACTOR_USER_ID`. These are pins, not defaults: a missing or stale value aborts before a write. The backend credential remains in the existing target-scoped Supabase environment variable and must never be passed as a command-line argument.

On `--apply`, the command first calls the service-role-only `provision_project_eastern_area` RPC to create missing `EST` with name `المنطقة الشرقية`, planned status, no dates, zero teams, empty parallel group, and sort order after the existing areas. Existing `EST` attributes are preserved and compared atomically with the requested semantic payload. This admin-authorized command locks the project, requires the original catalog/geography pins, and stores one before/after audit plus an exact-command-bound receipt. Provisioning leaves both versions unchanged; the following catalog/geography commands own their increments. Exact provisioning receipts can replay after those downstream increments, but a new key cannot bypass stale pins.

Next, `save_project_configuration_catalog` marks exactly nine stored western identities as `canceled`, accepting exactly one code per group `JED`, `TAI|TIF`, `MED`, `YNB`, `MHD|MAH`, `ULA`, `MAK|MKK`, `QNF`, `LTH`. Ambiguous, missing, duplicate, or additional areas fail closed. The actual stored codes are retained without renaming or deletion. Finally, `save_project_geography` sets `EST` to regional `eastern` and activates only `dammam,ahsa,qatif,khobar,abqaiq,khafji,jubail,ras_tanura`. All three commands carry distinct deterministic fingerprint-bound idempotency keys; the script rereads after provisioning and skips completed downstream steps only after exact post-state validation. It never sends direct table inserts, updates, or deletes. A Production apply additionally requires exact approved-SHA, Staging-gate-SHA, and backup-checksum guard evidence; those inputs are checked mechanically and never imply owner authorization. Task 10 still requires separate approval for the exact SHA.

#### Project school registry imports

Commit, site listing and import history require an authenticated `admin` or `operations_manager` workspace role. Preview and issue listing also permit an active project-linked `excel_uploader`, who cannot commit or browse the full registry/history. A caller without either role receives `403 { "message": "Project workspace access required" }`. `:id` must be a positive integer or the response is `400`. List endpoints use `page` and `pageSize` (the alias `limit` is also accepted), default to 1 and 50, and clamp the page size to 1-200.

- `POST /api/projects/:id/site-imports/preview` accepts `multipart/form-data` with one `file` part whose name ends in `.xlsx`. The file is limited to 5 MiB; the separate request `Content-Length` ceiling is 5 MiB plus 256 KiB for multipart framing. ZIP metadata is first checked for at most 256 entries, 16 MiB for any one original entry, and 32 MiB total original size. A bounded streaming validation then counts actual decompressed bytes without retaining entry contents, enforces the same size ceilings, and rejects declared/actual size mismatches before workbook parsing. The workbook must contain exactly one worksheet and at most 5,000 non-empty data rows. Required bilingual column aliases cover school code/name, an area code or name that resolves to this project, and non-negative PostgreSQL-range integer window/split quantities with at least one positive quantity; an aggregate quantity that would exceed that integer range is a blocking validation issue. Active project cities are resolved from `city_code`/`city_name`; East and West Dammam resolve to `dammam` while retaining their separate `education_office` labels. Missing city is allowed only for a single active project city; ambiguous, unknown, and out-of-scope cities are blocking issues. Address, coordinates, contact name/phone, notes, and education office are optional. A successful validation is `200` with `{ importId, projectId, status: "preview", sourceRevision, hasBlockingErrors, requiresVarianceReason, summary, areaReconciliation, issues }`. `summary` contains `rowCount`, `validRowCount`, error/warning and added/updated/unchanged/missing counts, `uniqueSchoolCount`, `windowUnitCount`, and `splitUnitCount`. Each reconciliation item contains the project area identity, imported and planned window/split totals, their deltas, and `status: "match"|"mismatch"`; each issue contains only `rowNumber`, `severity`, `code`, `fieldName`, `message`, and `safeValue`. Normalized rows, including stable project-area-city identity and education office, are persisted server-side and are not returned. Row validation errors still produce a persisted `200` preview with `hasBlockingErrors: true`; malformed multipart/XLSX/sheet input returns `400`, an unknown project returns `404`, duplicate active or already committed file content returns `409`, and request/file/archive/row-limit violations return `413`. This dynamic preview route uses the dedicated Excel rate-limit policy of five requests per minute.
- `POST /api/projects/:id/site-imports/commit` accepts JSON `{ "importId": "<uuid>", "expectedSourceRevision": 0, "varianceReason": "" }`; the reason is trimmed, may be blank when reconciliation matches, and otherwise must contain 10-2,000 characters. A mismatched reconciliation requires at least 10 characters. `expectedSourceRevision` must be a non-negative integer and must equal both the project's current revision and the revision captured by the preview. Success is `200` with `{ importId, projectId, status: "committed", sourceRevision, addedCount, updatedCount, unchangedCount, missingCount, uniqueSchoolCount, windowUnitCount, splitUnitCount }`. Invalid identifiers/revision or a reason longer than 2,000 characters return `400`; a reason of 1-9 characters returns `422`; a missing project or preview returns `404`; a stale revision, expired or already-consumed preview, or duplicate committed content returns `409`; blocking preview errors or a missing/short variance reason when area equipment totals differ from the plan return `422`.
- `GET /api/projects/:id/sites` accepts optional `areaId`, `cityCode`, `educationOffice`, `presence=present|missing_from_latest`, `status=active|inactive`, and a `q` search (trimmed to 200 characters) in addition to pagination. City and office predicates are applied in Supabase before `limit`/`offset`, so `total` is not a current-page aggregation. Success is `200 { sites, page, pageSize, total, totalPages }`. Each site has `{ id, projectId, projectAreaId, projectAreaCityId, cityCode, cityName, educationOffice, siteCode, name, status, sourcePresenceStatus, sourceRevision, lastSeenImportId, equipmentTargets, windowUnitCount, splitUnitCount }`; each equipment target includes its stable type id/code, planned and published-baseline quantities, source import, and source-presence status. Invalid area, city, presence, or status filters return `400`.
- `GET /api/projects/:id/site-imports` accepts pagination and returns `200 { imports, page, pageSize, total, totalPages }`. Each history item contains `{ id, projectId, fileName, status, sourceRevision, rowCount, validRowCount, errorCount, warningCount, addedCount, updatedCount, unchangedCount, missingCount, uniqueSchoolCount, windowUnitCount, splitUnitCount, previewedAt, expiresAt, committedAt }`.
- `GET /api/projects/:id/site-import-issues` requires a UUID `importId` query parameter plus optional pagination and returns `200 { issues, page, pageSize, total, totalPages }`. Each issue contains `{ id, importId, rowNumber, severity, code, fieldName, message, safeValue }`; the database query scopes the import through the requested project. An invalid or missing `importId` returns `400`.

Preview `sourceRevision` is an optimistic-concurrency token, not a client-selected revision. After a commit, clients refresh `GET /api/projects/:id`, the registry, and import history before presenting the new revision. A file absent from the newest committed source is retained and marked `missing_from_latest`; this API does not delete a school or overwrite its operational `status`.

#### Project configuration catalog

- `GET /api/projects/:id/configuration` returns the project configuration DTO with `project.catalogVersion`, the current bounded equipment catalog, and the selected/latest configuration snapshot. `configurationVersionId`, when supplied, must be canonical positive base-10 text; an invalid value is `400` and a valid scoped ID that does not exist is `404`.
- `PUT /api/projects/:id/configuration/catalog` is admin-only. It accepts `{ expectedCatalogVersion, areas, equipmentTypes }`, where the version is an explicit positive JSON integer and both arrays contain at most 200 items. An existing item carries its stable positive `projectAreaId` or `equipmentTypeId`; a new item uses a null or absent ID and receives its allocated stable ID in the response. Area text is capped at code 80, name 160, and parallel-group code 40 characters; equipment code/name/unit caps are 80/160/40. Dates, non-negative integer counts/order, and catalog statuses are validated. The complete payload must include every existing item. Omitted records are never deleted: callers explicitly use area `canceled` or equipment `inactive`. Success returns the allocated catalog plus its incremented `catalogVersion`.
- `POST /api/projects/:id/configuration/baseline-adjustments` is restricted to an active `admin` holding the active `system_owner` authority. It requires `Idempotency-Key` and `{ siteId, equipmentTypeId, expectedSourceRevision, expectedBaselineUnits, newBaselineUnits, reason }`, with non-negative integer quantities and a trimmed reason of at least 10 characters. The database locks the project/site/target, rejects stale source or baseline values and any decrease below delivered, installed, or accepted facts, advances the source revision, and appends adjustment history and a global audit event atomically. The UI then saves a new configuration draft; delivered execution still requires the normal quantity change-request path before publication.

Catalog, configuration-draft save, and configuration validation requests are read through an actual-byte stream cap of 5 MiB. A declared oversized body is rejected early, while an absent, chunked, or understated `Content-Length` cannot bypass the same `413` limit; malformed bounded JSON returns `400`. Duplicate payloads return `400`, unauthorized roles including `operations_manager` return `403`, an unknown project or cross-project/nonexistent item ID returns `404`, and stale/incomplete full payloads return `409`. Once an equipment type is referenced by a source/site or configuration target, changing its code, bilingual labels, or unit returns `409`; semantic metadata is not accepted by this command. Its status and sort order may still change and describe only the current catalog. Historical configuration inclusion comes from that version's targets, never the current catalog status. The optional `Idempotency-Key` is bound to a Worker-generated SHA-256 fingerprint of the normalized project/version/catalog command: a semantically identical replay returns the original result, while reuse with a different command returns `409 PROJECT_IDEMPOTENCY_KEY_REUSED` without a write. Configuration-draft `equipmentTypes` are validation/reference context for the snapshot matrix; they do not mutate the equipment catalog. Catalog changes use only the catalog command.

#### Project planning and command center

All six planning operations require an authenticated `admin` or `operations_manager` role. Other authenticated roles receive `403 { "message": "Project planning access required" }`. A project id must be a positive integer. The Worker is authoritative for calculations; browser clients must not derive completion dates, wave capacity, or risk.

- `GET /api/projects/:id/planning-profile` returns `{ profile }`. When no row exists, the non-persisted profile uses conservative defaults of 7 window units and 4 split units per team-day, a Sunday-Thursday ISO calendar, one mobilization working day, and a 15% risk buffer. Team count and dates remain unset.
- `PUT /api/projects/:id/planning-profile` accepts `{ expectedVersion, windowUnitsPerTeamDay, splitUnitsPerTeamDay, workingIsoWeekdays, nonWorkingDates, mobilizationWorkingDays, riskBufferPercent, availableTeamCount, planStartDate, requiredCompletionDate, productivityChangeReason }`. `expectedVersion` is the last observed optimistic profile version. Productivity is restricted to integer window `[7,8]` and split `[4,5]`; any baseline above 7/4 requires a trimmed reason of at least 10 characters. A lost version race returns `409` with `code: "PROJECT_PROFILE_VERSION_CONFLICT"`; invalid data returns `400`.
- `POST /api/projects/:id/plans/propose` takes no browser-supplied plan. It snapshots the latest committed school source and saved profile, applies the deterministic working-day/wave engine, and returns `201 { planVersionId, versionNumber, status: "proposed", plan }`. Missing source/profile readiness returns `422` with bounded `reasonCodes`; a concurrent source/profile change returns `409`.
- `GET /api/projects/:id/plans?page=1&pageSize=20` returns `{ plans, pagination }`. Each immutable version includes its exact source/profile versions, official and opportunity dates, risk/reason codes, and area items. Status is `proposed`, `approved`, or `superseded` for exposed lifecycle rows.
- `POST /api/projects/:id/plans/approve` accepts `{ planVersionId, expectedSourceRevision, overrides, approvalReason }`. An override contains `projectAreaId`, approved team count, start, and completion. A changed area requires at least 10 characters of approval reason. Approval rejects stale school sources, a proposal built from an older planning-profile version, or a candidate older than an already approved/superseded version with `409`; it atomically supersedes the previous approval and leaves one approved plan.
- `GET /api/projects/:id/command-center` returns `{ project, source, profile, approvedPlan, latestProposal, decisions, areaRows, waves }`. The approved plan remains the operational commitment; a newer source sets `source.isNewerThanApprovedPlan` and emits `source_variance` until a replacement is approved. The DTO contains no execution percentage.

The official plan always uses the saved baseline, initially 7 window and 4 split units per team-day. The 8 window / 5 split opportunity scenario is displayed separately and is never approved automatically. Decision/reason codes are `missing_source`, `missing_productivity`, `plan_approval_required`, `source_variance`, `deadline_miss`, `team_shortage`, `deadline_buffer_thin`, and `manual_parallel_constraint`; clients render unknown future codes safely. This contract calculates planning waves only. It does not create a team, assign a school, mutate a service order, or claim that delivery, installation, inspection, or closure occurred.

#### School execution and project customers

- `GET /api/projects/:id/execution` is available to `admin`, `operations_manager`, and a top-level technician manager who is an active lead on that project. It accepts bounded `q`, `siteId`, `areaId`, `teamId`, `stage`, canonical `cityCode`, `limit`, and `offset` filters, with 50 rows by default and 100 maximum, and applies those bounds in PostgREST before returning persisted stage counts, teams, schools, execution equipment quantities, and bounded event history. Each returned school includes its canonical bilingual `city` identity and `educationOffice` label beneath the school identity, plus server-derived `capabilities.actions`; clients must not infer stage authority from the visible role or stage. Technician-manager results are restricted to project teams led by that manager; eligible technician identities are restricted to the manager's linked operational team. Ordinary technicians and managers without an active project lead membership receive `403` and no team identities.
- `POST /api/projects/:id/execution/teams` creates or version-updates a team with `{ teamId?, expectedVersion, teamCode, name, projectAreaId?, status, memberUserIds, leadUserId? }`. `POST /execution/assign` accepts a team and 1-500 `{ siteId, expectedVersion, scheduledInstallationDate }` assignments; one required shared `scheduledInstallationDate` may instead be supplied on the request. Both are manager-only and atomic, and every assignment must resolve to a real ISO calendar date.
- `GET /api/technician/projects` returns only projects where the authenticated technician manager is an active project-team lead. Ordinary technicians receive `403`. `POST /api/projects/:id/execution/assign-technician` accepts `{ siteId, expectedVersion, technicianUserId, scheduledInstallationDate? }` and lets that lead distribute an unstarted assigned school only to itself or a technician linked to the same operational team. The database verifies the manager hierarchy and project-team lead membership, adds the assignee as a project-team member, persists the optional installation date, increments the execution version, and appends an audit/event record atomically. Cross-team assignment is `403`; a stale version is `409`; an execution that already moved beyond `assigned` is `409`.
- `POST /api/projects/:id/execution/actions` is the authoritative multipart command. It accepts `siteId`, `expectedVersion`, an explicit business `action`, JSON `quantities`, notes/reason/visibility, a UUID `Idempotency-Key`, and up to five `evidence` files. The server and database derive the next stage and recheck role, project-team scope, assignment, baseline quantities, prerequisites, and optimistic version; clients cannot select `nextStage`. Declared requests above 25 MiB are rejected before multipart parsing. Evidence keys are content-addressed under the idempotency command so an exact retry does not upload twice, and a conflicting reuse deletes only objects created by that failed attempt. JPEG, PNG, WebP, and PDF are accepted; each file is at most 10 MiB. Role denial is `403`, stale version or idempotency mismatch is `409`, and missing prerequisites are `422`.
- `GET /api/technician/project-tasks` returns a bounded assigned-school queue for an ordinary technician and only the led project-team queues for a top-level technician manager. It accepts the execution `q`, `stage`, `limit`, and `offset` filters and never broadens an empty scope.
- `POST /api/projects/:id/execution/transition` remains temporarily available for compatible clients, but it is deprecated and returns `Deprecation`, `Sunset`, and successor `Link` headers. New clients must use the action route.
- `GET /api/projects/:id/execution/evidence?evidenceId=` streams an authorized private object without exposing its storage key.
- `GET /api/projects/:id/reports/progress` is the authoritative project progress read for `admin`, `operations_manager`, and explicitly linked `customer` accounts. Optional positive `areaId`, `teamId`, and `equipmentTypeId` filters share the same published-baseline aggregation. Report rows include canonical `cityCode`, bilingual city names, and `educationOffice`; `pageSize` defaults to 50 and is capped at 100; `offset` is non-negative. `format=csv` serializes the exact same server-projected safe rows used by JSON, including those geography columns. Percentages use closed schools or accepted equipment over their published baselines, return zero for an empty baseline, and never expose internal notes, actor or technician identities, or storage keys.
- `GET|POST /api/projects/:id/customer-access` lets a manager list eligible active customer accounts and explicitly grant, revoke, or restore one project link. The write accepts `{ userId, status: "active"|"revoked", canViewEvidence }` and is audited atomically.
- `GET /api/customer/projects` and `GET /api/customer/projects/:id` require the `customer` workspace role and return only active explicit links. The project detail accepts bounded `q`, `stage`, `limit` (1-50, default 20), and `offset` filters; site-code/name, canonical city code/names, and education-office search is applied in the database before pagination. Missing and explicitly `unassigned` execution rows are counted together in the server-owned overall stage summary. The response contains the server-owned `summary`, `page`, and paged school rows with safe canonical bilingual city/education-office labels; it does not include activity or evidence from outside that page. `GET /api/customer/projects/:id/activity?limit=&offset=` is an independent bounded project-level feed ordered by occurrence time and id, returning only allowlisted public event fields, canonical school geography, and client-visible evidence metadata. Both routes enforce explicit customer project ownership; internal notes, contacts, team members, request metadata, object keys, and internal evidence are excluded. `GET /api/customer/projects/:id/evidence?evidenceId=` streams only evidence marked `client` when that link permits evidence.
- `GET|POST /api/customer/projects/:id/schools/:siteId/submissions` lists or creates customer-owned school submissions. `POST` requires a UUID `Idempotency-Key` and multipart `kind`, `details`, optional `phone`, and up to five `photos`; kinds are `photos`, `installation_complaint`, and `other_complaint`. Photos must be signature-valid JPG, PNG, or WebP, at most 5 MiB each, and the complete request is capped at 26 MiB. Complaint kinds require at least ten detail characters and a normalized 9-15 digit contact phone. Exact retries reuse deterministic private object keys and return `200`; a new submission returns `201`; uncertain database outcomes return `503` and must be retried with the same request key.
- `GET /api/customer/projects/:id/schools/:siteId/submission-file?fileId=` streams only a file owned by that authenticated customer's submission with `private, no-store`. Internal `admin`, `operations_manager`, and `customer_service` readers use `GET /api/projects/:id/schools/:siteId/customer-submissions` and `/customer-submission-file?fileId=`. No route exposes an R2 object key.

#### Unified project configuration, access, and execution contract

| Capability | admin | operations_manager | technician manager | technician | customer | excel_uploader |
|---|---:|---:|---:|---:|---:|---:|
| Read/draft configuration | yes | yes | no | no | no | no |
| Publish configuration and manage uploader access/audit | yes | no | no | no | no | no |
| Increase/decrease a school baseline | system owner admin only | no | no | no | no | no |
| Assign project teams / close an inspected school | yes | yes | scoped inspection only | no | no | no |
| Execute assigned field work | override only | no | led-team scope | assigned site only | no | no |
| Read safe progress | yes | yes | no | no | linked project only | no |
| Preview school XLSX | yes | yes | no | no | no | linked project only |

Configuration routes accept and return JSON unless stated otherwise:

- `GET /api/projects/:id/configuration[?configurationVersionId=]` returns `{ project, configuration, areas, equipmentTypes, targets, siteTargets }`. `PUT /api/projects/:id/configuration/catalog` is admin-only and accepts `{ expectedCatalogVersion, areas, equipmentTypes }` with `Idempotency-Key`; it allocates stable IDs and never deletes catalog rows.
- `PUT /api/projects/:id/configuration/draft` and `POST /api/projects/:id/configuration/validate` accept a bounded snapshot `{ configurationVersionId, expectedVersion, sourceRevision, reason, impactSummary, areas, equipmentTypes, targets, siteTargets }`. Actual JSON bytes and declared length are capped at 5 MiB. Validation returns `{ valid, issues, draft }`; saving returns the version identity, lifecycle status, and optimistic token.
- `POST /api/projects/:id/configuration/propose` accepts `{ configurationVersionId, expectedVersion }`. `POST /api/projects/:id/configuration/publish` accepts the same body, is admin-only, and requires `Idempotency-Key`. `GET /api/projects/:id/configuration/versions` is paginated; `GET /api/projects/:id/configuration/compare?baseVersionId=&targetVersionId=` returns immutable `{ before, after }` snapshots.
- `GET|POST /api/projects/:id/change-requests`, `POST /api/projects/:id/change-requests/:requestId/propose`, `POST /api/projects/:id/change-requests/:requestId/decision`, and `POST /api/projects/:id/change-requests/:requestId/apply` implement draft, proposal, admin decision, and approved application. Decision/application commands use `Idempotency-Key`; applying an approved change publishes a new version without mutating the historical baseline.

Execution and access routes are:

- `GET /api/projects/:id/execution` returns bounded areas, teams, sites, stage totals, evidence/event summaries, and server-derived actions. `POST /api/projects/:id/execution/teams` accepts a versioned team plus member IDs. `POST /api/projects/:id/execution/assign` accepts `{ teamId, assignments: [{ siteId, expectedVersion }] }`; `POST /api/projects/:id/execution/assign-technician` accepts `{ siteId, technicianUserId, expectedVersion }` and is limited to the linked top-level manager.
- `POST /api/projects/:id/execution/actions` accepts multipart fields `siteId`, `expectedVersion`, `action`, JSON `quantities`, optional reason/notes/visibility/override fields, up to five `evidence` files, and a UUID `Idempotency-Key`. Valid actions include field delivery/installation/resubmission, manager `require_correction`/inspection approval, operations closure, and audited admin override. The backend-only `execute_project_site_action` derives the next state; clients cannot select it.
- `GET /api/projects/:id/execution/evidence?evidenceId=` streams an authorized private file. `GET /api/projects/:id/reports/progress` returns the shared read model; its `schools.percentage` and `equipment.percentage` drive the frontend `schoolPercentage` and `equipmentPercentage` values. Customer projections remove internal notes, identities, request metadata, and object keys.
- `GET|POST /api/projects/:id/customer-access` manages explicit customer links. Admin-only `GET /api/projects/:id/uploader-access` and `PUT /api/projects/:id/uploader-access` list or atomically set `{ userId, status: "active"|"revoked", expectedVersion }`. Admin-only `GET /api/projects/:id/audit?page=1&pageSize=50&action=` filters by structured `metadata_json.projectId`; page size is capped at 100.

Project error mapping is stable: malformed IDs/payloads are `400`, missing scoped entities are `404`, role/project/team denial is `403`, stale versions or `Idempotency-Key` reuse are `409`, unmet workflow/evidence prerequisites are `422`, unsupported evidence is `415`, and declared/actual size overflow is `413`. Database exception text and storage keys are never returned. `/api/projects/:id/execution/transition` is compatibility-only and advertises `/execution/actions` as its successor.

- Dashboard and summary: `GET /api/operations/dashboard`, `GET /api/operations/summary`
- Operations dashboard views (2026-12-01 design, `docs/superpowers/specs/2026-12-01-operations-dashboard-design.md`): `GET /api/operations/dashboard?view=operations|executive&date=YYYY-MM-DD`. Without `view` the route keeps its legacy bulk contract unchanged (`orders`, `summary`, `technicians`, `timeStandards`, `areaClusters`, `currentUser`; roles admin, operations_manager, excel_uploader; `date` ignored). With `view`: `operations` for admin and operations_manager, `executive` for admin only; every other role `403`, no session `401`; an unknown view, an invalid date, a date after today (Riyadh) or any other query key `400`. `date` defaults to today in Riyadh. Built by `edge-api/src/services/operationsDashboardModel.js` (pure) and `operationsDashboardService.js` (bounded reads). All counts skip archived orders. `asOf` is the request instant for today and the end of D for a past date (order states are still the current ones). Response: `schemaVersion` 1, `view`, `date`, `timezone` (`Asia/Riyadh`), `asOf`, `requestId`, `policyVersion { dashboard, report }`, `sectionStatus` (`ok` | `partial` | `unavailable` per section; a failed section never reads as zero; `orders` is `partial` when the 5000-row cap or the internal-message lookup was cut, and the cap only ever drops old open orders, never an order of D because D's rows are read in their own branch first), then:
  - `command`: `lastSuccessfulSyncAt` (last `completed` Zamil `sync_runs` row), `minutesSinceSync`, `syncState` (`fresh` < 30 min, `late` < 90, `needs_review`, `unknown`), `closeTargetAt` (22:00 Riyadh), `minutesToClose`, `closeState` (`open` | `close_due` | `closed`), `closedAt`.
  - `counters`: six `{ key, value, severity, target }` in the order `at_risk`, `late_execution`, `forgotten`, `zamil_return`, `unassigned_today`, `open_emergency` (`value: null` when the order read failed). `at_risk` = an open order of D with no pickup signal (`warehouse_received_at`, Zamil status Shipped/Installed/Completed, or `work_started_at`) at or after 13:00; before 13:00 the same orders return `phase: "awaiting_pickup"` (severity `warning`) and stay out of the queue. `late_execution` = an open order of D at or after 17:00. `forgotten` = open with no change (latest of `updated_at`, creation and the latest internal message) for 3 days, or with a task date before D (an order with no scheduled or preferred date uses its creation date and is worded "created N days ago with no appointment", `messageKey: forgotten_unscheduled`). `zamil_return` = open return (`return_phase` open, status `return_request`/`return`, or a Zamil return status) overdue (deadline before D) or due today/tomorrow, with `breakdown.overdue`, `breakdown.dueSoon` and `breakdown.unknownDeadline`. `unassigned_today` = open order of D or same-day emergency with no technician. `open_emergency` = open same-day emergency.
  - `actionQueue` (the full ranked queue, safety cap 200) and `actionQueueTotal`: one row per order under its highest-ranked reason; owner problems (late, forgotten, Zamil return) first, then points = severity × (1 + min(age units, 6)) (late 3/hour since 17:00, forgotten 3/day since the earliest condition, return 3/2/1 for overdue/today/tomorrow with day age for overdue only, at risk 3/hour since 13:00, emergency 2/hour, unassigned 2/hour), then category order, oldest event, order id. Each row: `rank`, `orderId`, `soId`, `category`, `reasons`, `severity`, `points`, `ageUnits`, `ageUnit`, `eventAt`, `messageKey`, `textAr`, `textEn` (a non-Zamil order without a signal reads "بلا إشارة استلام"), `target` (the order) and `listTarget`.
  - `flow`: 24 `hours[] { hour, planned (scheduled_time hour), started (work_started_at), completed (completed_at), targets }`, `unscheduledTime`, `currentHour`. `teams[]`: one card per team (the technician's manager, or the technician when he is a top-level manager; same rule as migration `20261201090000`), `unowned` last: `orders`, `completed` (orders of D completed on D: category `day_completed`), `atRisk`, `noPickupSignal`, `late`, each with a target. The team-card title links to `category=day_orders&team=<teamKey>` (its count equals the card's `orders`). Every counter, breakdown, team-card and flow value equals the length of the category list its target opens (parity test).
  - `trends`: 30 daily `points` (`source` `snapshot` | `snapshot_summary` | `live` (today, not closed) | `unavailable`) and `windows["7"|"30"]` with `completion` and `carryForward` as `{ numerator, denominator, value }` (`value: null` for a zero denominator), `carryForwardReasons`, `delayedCities` (`[{ city, lateOrders }]`, top 5: distinct orders whose task date in the window passed without completion, completed late or still open; canceled and archived excluded; `null` when that read failed), and `returns`.
  - `dayClose`: `state` (`open` | `closed_on_time` | `closed_late` | `not_closed` | `unknown`), `awaitingReason` (the daily report's own facts), `openFollowUps`, `closedAt`, `closedBy`, targets.
  - Executive view: the shared fields plus `executive { status (needs_intervention | under_watch | stable | incomplete), teamScore { score, sample, managersScored, state (provisional | saved | insufficient_data | unavailable), closedAt }, topCategories[3] { key, value, severity, target }, dayClose, targets }`. The team score (`rule: "workload_weighted_team_managers"`, pending owner approval) is the workload-weighted mean of the team-manager scores of the daily report policy, leaving out the `unowned` group and managers labelled `insufficient_data` (`state: insufficient_data` when none remain); after the close it is computed from the saved snapshot.
  - Every `target` is `{ kind, category, date, asOf, team?, hour? }`; `kind: "orders"` opens `GET /api/operations/orders?category=...&date=...&team=...&hour=...`.
  - React consumer (`frontend/src/components/operations/Dashboard/`, `frontend/src/utils/operationsDashboard.js`): `/operations-manager` and `/admin/operations` open the operations view (refresh every 60 s and on `operations-updated`, debounced and coalesced; a failed refresh keeps the last read with its time; non-`ok` sections are named). Targets map to routes: `orders` → `<ops>/orders?category=&date=&team=&hour=&asOf=` (the orders list switches to the category list and reads this endpoint with `page`/`pageSize`), `order` → `<ops>/orders/:id`, `daily_report` → `<base>/operations-date?date=` (`section` → `#awaiting-reason-section`, `#action-items-section`, `#executive-summary-title`), `performance` → `<base>/performance?period=&start=`, `sync_log` → `<base>/system-control`, `dashboard` → `<ops>?date=`. Exceptions to "every number opens its list" (no order list exists for them yet): delayed-city numbers, and the trend figures (completion and carry-forward rates, carry-forward reasons, the Zamil returns trend). They render as plain numbers; the trend blocks carry a separate, differently styled "عرض التفاصيل / View details" link with a caption saying they are period or day figures, not an order list (weekly or monthly performance page for the 7/30-day window, the day's end-of-day report for returns). The UI shows the top 3, expands to every item (20 first when longer than 20, then "عرض الكل") and links "كل الطلبات التي تحتاج إجراء" to `category=action_needed`. On phones (≤ 768px) the page-guide launcher is a round icon button in the bottom corner, clear of the header controls. Each queue row also carries `woId` and `reference` (the exact prefix of its sentence: SO, request number, WO, then `#id`), and each executive `topCategories` item carries the counter's `phase` (`awaiting_pickup` before 13:00). A list opened from a number receives the clicked number in router state; when the list total differs it says "تغيّرت الطلبات منذ القراءة: كان N والآن M". The category list keeps `page` in the URL and its back link returns to the dashboard's date, queue state, trend window and focused number. The former dashboard (analytics and workbench) is the `<ops>/analytics` tab; `<ops>/site-issues` and `<ops>/zamil-reconcile` show those panels on their own (they also stay in assignments). The executive view is a card on the admin home page (`/admin`), admin only.
- Live daily report: `GET /api/operations/daily-report` with a required `date`, `mode=monitoring|end_of_day`, bounded legacy issue pagination (`cursor`), bounded carry-forward pagination (`carryForwardCursor`), and optional complete export rows. The additive response preserves `summary`, `issues`, and legacy breakdowns while adding `executive`, `workload`, `managerPerformance`, `trend`, `carryForward`, versioned `policy`, and `dataQuality`, plus `history` (`points` for the six prior operational days, each with `source` of `snapshot`, `recalculated` or `unavailable`, and a `boundary` flag set when policy versions differ across the window) and `actionItems` (open and recently closed end-of-day follow-ups, with `actionItemsError: true` when they could not be read; a failed history read marks every prior day `unavailable`). Neither field is part of `reportFingerprint`. Scores and totals are calculated over the complete bounded Worker read and do not change with evidence pagination.
  Scoring policy version 3 (owner-approved 2026-11-30; `docs/superpowers/specs/2026-12-01-daily-scoring-policy-v3-design.md`, implemented in `edge-api/src/services/dailyPerformanceEngine.js`): team-manager weights are `daily_commitment_execution` 30, `backlog_recovery` 20, `emergency_response` 15, `carry_forward_discipline` 20 and `closure_quality` 15 (redistributed over scored components when some are `not_applicable`). `carry_forward_discipline` scores each order not completed on D (excluding returned, refunded and other non-cancel terminal outcomes): a customer reason (cancel, defer/reschedule, `[unreachable]`) is 0 points and leaves the execution and backlog denominators, an operational reason 0.5, no reason 1, plus 0.5 when the carried order is prior backlog; score = clamp(100 × (1 − points ÷ manager order count)). The component carries `evidence` (`id`, `requestNumber`, `cohort`, `outcome`, `reasonCategory`, `reasonClass`, `priorBacklog`, `points`, `excludedFromExecution`). A same-day emergency not completed on D with a customer reason is excluded from the `emergency_response` denominator (neither handled nor unhandled; `not_applicable` when none remain); with no reason or an operational reason it stays unhandled. A completion on D at or after 22:00 Riyadh is the `late_closure` risk (closure-quality penalty rate 30, listed in `closure_quality.lateClosures` with `completedAtRiyadh`); a completion after midnight is not completed on D. `awaiting_reason` is no longer a closure-quality penalty. `policy` also returns `carryForwardPoints`. Snapshots saved under version 2 stay version 2; the history `boundary` marks the change.
  In `end_of_day` mode the response also carries `dayClose` (`status` `on_time` | `late` | `not_closed` | `pending`, `closedAt`, `closedAtRiyadh { date, time }`, `closedBy { id, name, role }` or null) from the first end-of-day snapshot of D (on time when created before 22:00 Riyadh on D; `pending` for today or a future date without a snapshot), and `closePunctuality` over D−6..D (`fromDate`, `toDate`, `deadline`, `closers[] { userId, name, role, onTime, late, score }` for operations managers only (role `operations_manager`; owner decision 2026-12-01) where score is the on-time share × 100 excluding pending days, `notClosedDays` shown apart from any person, `otherClosedDays` for days closed by someone else (an admin: the day's `dayClose` badge still shows that closer, but the day counts for or against no operations manager), `pendingDays`, and per-day `days[]`). A failed read returns both as null with `dayCloseError: true`, never as "not closed". Monitoring mode returns them null without reading. Neither field enters team-manager scores or `reportFingerprint`.

  Deployment status (2026-11-09): the frontend payload/loading repair and independent report-date navigation are published as version `7ab69e4b-459d-4a42-9f39-eed192ae5552`. The API remains on `a6302045-9d65-4aea-b36f-fed76e7dcdb6`; technician-ID grouping and normalized device-count changes described above remain a local source candidate. See `docs/handoffs/2026-11-09-end-of-day-report-release.md` for served-asset and UI evidence and its authentication limits.

- Weekly and monthly performance (gap 9; docs/superpowers/specs/2026-12-01-weekly-monthly-performance-design.md): `GET /api/operations/performance-periods?period=week|month&start=YYYY-MM-DD`, admin and operations manager only (`403` otherwise). A week runs Sunday to Saturday and a month is the calendar month; `start` must be the first day of its period, and any other value, a missing or repeated parameter, or an unknown query key answers `400`. Read-only and saved snapshots only: the Worker reads every `operations_day_snapshots` row of the range from the previous period start to the period end (paged, no row cap), keeps the latest snapshot (highest id) per date and the first close per date, and never recalculates a day. Response: `{ period, start, end, today, policyVersion, minScoredDays, thresholds, days[] { date, status closed|not_closed|pending, snapshotId, policyVersion }, team, managers[], dayClose, previous { start, end, policyVersion, teamScore, scoredDays, sufficient }, otherPolicyDays[], generatedAt }`. Aggregation sums each component's numerator and denominator over the scored days (carry-forward points over orders; closure quality as 100 − Σ(count × rate) / Σ orders), then applies the snapshot policy's weights with the engine's redistribution; it never averages daily scores. Only days of the latest policy version present in the period are aggregated; days of an older version are listed in `otherPolicyDays` with their daily manager scores. Per manager: `score`, five (v3) `components`, `orders`, `completed`, `completionRate`, `carried { customer, operational, noReason, total }`, `lateClosures`, `awaitingReason`, `emergency { handled, total, rate }`, `bestDay`, `worstDay`, `scoredDays`, `daily[]` (every date, `score` null for gaps and other-policy days), `sufficient`, `rank` (competition ranking; only with ≥3 scored days in a week or ≥10 in a month; the `unowned` bucket is never ranked), `label` (`insufficient_data` below the minimum), `previousScore`, `delta` (one decimal, previous period of the same type and policy version; null when either side is insufficient) and `deltaDirection` up|down|same. `team` aggregates all managers' sums the same way and adds `closedDays`/`totalDays`. `dayClose` covers the period: `closers[]` (role `operations_manager` only), `onTimeDays`, `lateDays`, `notClosedDays`, `pendingDays`, `otherClosedDays` (admin closes, counted for nobody), `teamScore` (on-time days ÷ (on time + late + not closed) × 100) and per-day `days[]`. A failed read is an error, never an empty period. UI: `/operations-manager/performance` and `/admin/performance`.
- Daily snapshots: `GET|POST /api/operations/end-of-day-snapshots`. `POST` requires a UUID `Idempotency-Key` header and the `reportFingerprint` returned by the daily report; a changed report answers `409 DAILY_REPORT_STALE` with the current fingerprint, a reused key for a different report answers `409 IDEMPOTENCY_CONFLICT`, and an exact replay returns the stored snapshot. Optional `managementActions` (explanation, corrective action, responsible person, follow-up date per manager) are stored with the immutable versioned snapshot; closing never changes an order
- Day-close notifications (gap 8; no new route; Worker var `DAY_CLOSE_NOTIFICATIONS_ENABLED`, "true" in Production and Staging per owner decision 2026-12-01). From 21:30 Riyadh until 22:00, when D has no end-of-day snapshot, every active operations manager receives one notification of kind `day_close_reminder` ("تذكير: إغلاق اليوم"). The system owner receives one `day_close_summary` per day: when `POST /api/operations/end-of-day-snapshots` stores the first close of today (or yesterday), sent in the background after the `201` and never changing it, or from 22:00 Riyadh when D is still not closed. The summary carries the close status (on time or late with time, closer name, or not closed), workload total, completed, carried forward, awaiting reason, and the number of team managers labelled `intervention_required` (below the watch threshold). Both bodies end with `تاريخ التشغيل: D`; push and in-app clicks open `/operations-manager/operations-date?date=D` (operations managers) or `/admin/operations-date?date=D`. Once per kind and day through `day_close_notifications` (DATABASE.md).
- Close a follow-up action: `PATCH /api/operations/end-of-day-action-items/:id` (admin or operations manager) with body `{ "status": "done", "note": "optional, max 1000 chars" }`. Answers `200 { item }`, `400` for a bad id or status, `403` for other roles, and `409 ACTION_ITEM_NOT_OPEN` when the item is not open. The close is audited.
- Orders: `GET|POST /api/operations/orders`, `GET /api/orders`
- Order update: `PUT /api/operations/orders/:id`, `PATCH /api/orders/:id`
- Status and lifecycle: `/status`, `/close-request`, `/close-otp`, `/close-approve`, `/cancel`
- Assignment: `/auto-assign`, `/auto-unassign`, `/assignment-review`, `/attention` (open unassigned orders with the reason each stopped), `/zamil-export/reconcile` (read-only comparison of a Zamil CSV's work orders and statuses), `/rematch-excel-codes`
- Assignment configuration: `GET|PUT /api/operations/assignment-settings`; `GET|PUT /api/operations/assignment-policies`; `GET /api/operations/assignment-runs`
- Planning reference data: `GET|PUT /api/operations/time-standards`, `GET|PUT /api/operations/area-clusters`
- Announcements: `POST /api/operations/announcements`
- Internal messages and WhatsApp chat: `/api/operations/orders/:id/messages` and `/whatsapp-chat`

Local phase-A acceptance fixes (not deployed): general status updates use the canonical
`serviceOrders` writer when available, rather than the legacy `orders/order_status` writer.
Both general `/status` and compact `PATCH /api/orders/:id` reject changes to completed/canceled
orders (`409 ORDER_CLOSED`) and direct completion of provider orders
(`409 ORDER_PROVIDER_CLOSURE_REQUIRED`). Compact completion also rejects return requests
(`409 ORDER_RETURN_REQUIRES_RESOLUTION`), enforces the existing Riyadh appointment-day rule,
and retains the audited system-owner date override for internal orders. Conditional writes
compare the observed status/date/assignment/policy and timestamp where present; a lost write
returns `409 ORDER_STATUS_CONFLICT` before sending status notifications. Repeating an unchanged
open status returns the current order without another write or notification; suspension updates
retain their reason/note handling.

Photo reads for technicians revalidate the current order assignment. The assigned technician
and the top-level manager of that technician's direct team may read its photos; unrelated
teams and a previously assigned technician are refused before storage access. This matches
the current order-detail and closure scope, rather than trusting a stale photo join.
React order normalization preserves the server's `closurePolicy` (including the snake-case
input form); it must not replace an internal-direct order's closure UI with a provider OTP flow.
The internal confirmation and success copy describes RentIT completion without claiming a Zamil operation.

Internal message creation atomically appends both `order_messages` and the service-order audit entry. Technicians may read or write only conversations for orders assigned to their own technician profile. A regional technician manager may additionally access orders assigned to members whose `manager_technician_id` points to that manager; unrelated technicians receive `403`.

`GET .../messages` returns the newest 200 messages, oldest first. `POST .../messages` takes `{ "message": "..." }` and an optional `Idempotency-Key` UUID header (migration `20261129190000_order_message_idempotency.sql`). Without a key the previous behaviour is unchanged (text over 2000 characters is cut). With a key: a new message answers `201`, a resend of the same key by the same user for the same order and text answers `200` with `replayed: true` and adds no row, audit entry or notification, the same key with other text or another order answers `409 ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED`, and text over 2000 characters answers `400 ORDER_MESSAGE_TOO_LONG`. Success bodies carry `messages`, `sent` (the stored row) and `replayed`. A malformed key answers `400 ORDER_MESSAGE_IDEMPOTENCY_INVALID`; storage failures answer `503 ORDER_MESSAGES_UNAVAILABLE` without database text. The KumeelTech app sends a key for every message and resends with the same key after a lost answer. Apply the migration before deploying this Worker: keyed sends need the new function signature, while unkeyed calls work before and after it. A new message returns the push intents it committed and the Worker dispatches them; a replay dispatches nothing.

`GET /api/operations/orders` supports bounded pagination plus `search`, `dateFrom`, `dateTo`, comma-separated
`status`, `cities`, `technicianIds`, `acTypes`, and `importMethods`, single `city`, `technicianId`, `source`, `warehouseReceipt`
(`received|not_received`), `sortBy`, and `sortDir`. With `category` (admin and operations_manager only, otherwise `403`, checked before the filters are validated) it returns the
list behind one dashboard number instead: `category` is one of `at_risk`, `awaiting_pickup`, `no_pickup_signal`, `late_execution`,
`forgotten`, `zamil_return`, `return_overdue`, `return_due_soon`, `open_emergency`, `unassigned_today`, `action_needed` (exactly the orders of the `actionQueue`, same classifier; its count equals `actionQueueTotal`), `day_orders`, `day_completed`,
`completed_today`, `planned_hour`, `started_hour`, `completed_hour`, `unscheduled_time`; optional `date` (default today; a future date is
`400`), `team` (manager technician id or `unowned`), `hour` (0-23, hourly categories only) and `asOf` (the target's ISO instant; must lie
within D and not after now, otherwise `400`). Membership is computed by the dashboard model at `asOf` (or the request instant without
it), so the list matches the counter; other filters are ignored, rows are ordered by id with `page`/`pageSize` pagination, `total` is exact, and
`category { key, date, team, hour, asOf, truncated }` reports when the membership was computed. The `search` value matches the request number, external SO/WO
references, customer name, phone, and city. Browser-wide search must use this endpoint instead of loading the full
order history into memory. The focused operations workspace uses 50 rows by default and accepts at most 100. Its
supporting reads are `GET /api/operations/analytics`, `GET /api/operations/reference-data`, and the numeric-only
`GET /api/operations/orders/:id` detail route. Analytics and reference data are separate from the paginated row
response. Each technician reference includes `teamRole` and `managerTechnicianId` so team membership is preserved
without exposing contact details through the reference endpoint. The frontend starts only the reads owned by the active route. Search text is draft state until the
operator submits the form; a single result is never opened automatically.

Order, technician-dispatch, warehouse, and PDF exports use `SO ID` as the only visible order number. `WO ID`
remains searchable and available to backend provider integrations, but is not rendered as the order identity in
operational reports.

The internal automation endpoint is `POST /api/internal/operations/orders/auto-assign` and requires the VPS token.

Assignment candidate reads are bounded to 500 actionable orders using the effective task date. Automatic assignment and review records are committed through one guarded batch; automatic unassignment succeeds only when the technician and latest automatic-assignment audit entry still match the values reviewed by the caller. Coverage-derived automatic assignment considers only top-level technician managers, so a team member receives an order only through an explicit Excel technician code or a later manual delegation by that manager. Manual assignment uses `PUT /api/operations/orders/:id` with only `{ "technicianId": ... }`. Admin and operations-manager callers may assign an order only to a top-level regional technician manager. A regional technician manager may then delegate an order already held by that manager or a linked member to itself or another member of the same team. Ordinary technicians, cross-team delegation, and complete unassignment by a regional manager return `403`. A concurrent assignment change returns `409` and requires a refresh before retry.

## Imports and Provider Synchronization
Customer-service order drawers may read `GET /api/operations/orders/:id`. For `GET /api/operations/reference-data`, customer service receives only the existing intake catalogs (no technicians or internal areas); admin/operations retain the full normalized reference response. Analytics and operations summary remain restricted. This supports the customer-service site-issue resolution workflow.


- Excel preview/upload: `POST /api/operations/excel-import/preview-upload` and `/upload`
- Import job creation/status/process: `/api/operations/orders/import-jobs...` (processing an unknown job id returns `404 IMPORT_JOB_NOT_FOUND`, not `500`)
- Direct bounded import: `POST /api/operations/orders/import`
- Provider sync: `POST /api/provider-sync/orders`
- Android status reconciliation: `POST /api/operations/orders/status-updates` and `/sync-from-android`

Imports are size- and row-bounded. Background jobs may be retried, so clients should use returned job identifiers instead of assuming a single request completes the import.
In Supabase environments, each processing request atomically claims one available chunk. Completion and failure must present the exact database claim token; job counters are incremented transactionally. A second Queue worker therefore receives a busy/no-progress result instead of processing the same active chunk.
Preview persistence, job reads, chunk progress, and job creation use the named `imports` database boundary. Creating a job, all of its chunks, and consuming an optional preview token is one database transaction; clients cannot observe a partially created import job.
When an incoming business reference matches an archived order, restoration is internal and atomic: the original order ID and stored payload are preserved, terminal timestamps are cleared for active work, and the archive row is removed only after insertion succeeds. Only `admin`, `operations_manager`, `customer_service`, and `excel_uploader` sessions may reach this flow. Regional technician managers and ordinary technicians receive `403`; there is no direct archive endpoint.

## Technicians

- Runtime/config: `GET /api/technician/runtime`
- Assigned orders: `GET /api/technician/orders`, scoped detail `GET /api/technician/orders/:id`, and the legacy alias `GET /api/operations/technician/orders`
- Regional warehouse receipt: `PUT /api/technician/orders/:id/warehouse-receipt` with `{ "received": true|false }`
- Top-level manager summary: `GET /api/technician/team-summary`
- Exact workspace dashboard summary: `GET /api/technician/workspace-summary?operationalDate=YYYY-MM-DD`
- Regional team lifecycle: the existing `POST /api/operations/technicians`, `PUT /api/operations/technicians/:id`, and `DELETE /api/operations/technicians/:id` routes accept a top-level technician-manager session only for direct members of that same team. New and administrator-reset passwords are temporary and require the member to choose a personal password on browser sign-in.
- Manager project portfolio: `GET /api/technician/projects`; individual school distribution: `POST /api/projects/:id/execution/assign-technician`
- Work-order lookup: `GET /api/technician/work-orders/search` and `GET /api/technician/work-orders/:id`
- Installation: `POST .../:id/installed`, `/verify-installation-otp`, `/installation-photos`
- Field-app photo: `POST /api/technician/orders/:id/photos` takes one multipart `photo` (signature-valid JPEG, PNG or WebP, at most 8 MiB; the body is read with a hard cap) and a UUID `Idempotency-Key` that is bound to the uploading account, the order and the content SHA-256. Allowed for the assigned technician and the top-level manager of that member's team; canceled orders and orders holding 10 photos are refused. A new upload returns `201`, a repeat of the same key and content returns `200` with `replayed: true` and the first photo, and the same key with other content or another order returns `409 PHOTO_KEY_CONFLICT`. Concurrent repeats produce one row and one storage object. `503 PHOTO_OUTCOME_UNKNOWN` means the result could not be confirmed; retry with the same key. Error `code`s: `PHOTO_KEY_REQUIRED`, `PHOTO_REQUIRED`, `PHOTO_TYPE_NOT_ALLOWED`, `PHOTO_TOO_LARGE`, `PHOTO_FORBIDDEN`, `ORDER_NOT_FOUND`, `ORDER_INACTIVE`, `PHOTO_LIMIT_REACHED`, `PHOTO_STORAGE_UNAVAILABLE`.
- Internal-order completion: `POST /api/operations/orders/:id/complete-internal`
- Operations management: `POST /api/operations/technicians`, `PUT|DELETE /api/operations/technicians/:id`
- Availability: `PUT /api/operations/technicians/:id/status`

A top-level regional technician manager may create, update, or delete only direct member technicians linked to
that manager. Operations managers can manage both regional managers and their members. New technician creation
writes an audit event containing the acting account, resulting team role, and regional-manager relationship. The
current team owner for existing members remains authoritative through `manager_technician_id`; historical creator
identity is available only where a creation audit event exists. The update and delete routes recheck the active
database-backed `system_owner` grant against the technician profile's numeric application user before any profile,
workspace-role, session-version, or Supabase Auth mutation. A non-owner caller therefore receives stable
`system_owner_protected` denials when targeting the active owner, authority lookup failure returns
`503 system_authority_unavailable`, and non-owner technicians remain manageable through the existing admin and
operations-manager flows.

Photo and closure flows validate order ownership before provider or storage actions. Browser proof uploads use
`multipart/form-data` with one `photo` file, accept image media up to 8 MiB, and persist photo metadata only after
the Worker has received a canonical object-storage reference. JSON URLs, inline `data:` images, and storage-failure
fallback writes are rejected. Authorized photo reads remain proxied through
`GET /api/operations/order-photos/:id/view`; browser clients never receive backend storage credentials.
The technician order list defaults to 50 rows and caps a requested page size at 100. Its submitted query supports
`page`, `pageSize`, `search`, `source`, comma-separated `status`, `technicianIds`, `cities`, and `acTypes`, single
`technicianId`, `assignmentState`, `city`, `district`, `warehouseReceipt`, `dateFrom`, `dateTo`, `workQueue`,
`operationalDate`, and `slaRisk`. `workQueue=closure` backs the technician closure center (`/technician/closure`):
open, non-return orders due on `operationalDate` plus every order whose `zamilClosureStatus` is `requested` or
`otp_submitted`, excluding canceled and suspended orders. The OTP closure action lives in that center; order details
link to it. Search is submitted independently from the manager's list filters and still stays
inside the authenticated manager/direct-team scope. A normal technician is always restricted to the resolved
self scope. A top-level technician manager may request only itself or a directly linked member, and receives the
manager-only team summary; ordinary technicians receive `403` from that summary route. Ordinary service orders,
team aggregates, and project schools are separate route-owned domains and are not merged in one response.
The workspace summary derives its technician or manager/direct-team scope from the authenticated user and never
accepts a browser-provided technician ID. Global order search uses the assigned-order endpoint with an explicit
`search` submission, includes completed work, remains inside that same scope, and never auto-opens a single result.
Technician screens use SO ID as the primary visible order reference; WO ID remains supporting searchable data.
`/technician/today`, `/technician/tomorrow`, and `/technician/week` URLs normalize to submitted inline date scopes.
Installation photos are optional for the closure flow. A server-owned `closurePolicy` selects exactly one path.
`provider_otp` orders change the provider work order to `installed`, then verify `/close-otp`; `internal_direct`
orders use `/complete-internal` and never call the provider or accept an OTP. Both routes require the active assigned
technician and reject the opposite policy. Excel imports whose source is explicitly non-Zamil are stored as
`internal_direct` and therefore close through `/complete-internal` (local B7, `20261114104019`).
Provider OTP closure is idempotent (`edge-api/src/services/zamilClosureEngine.js`): each step first reads the live Zamil
work order. `/close-request` sends `installed` only when Zamil is not already `installed`, and only after an atomic
60-second claim on `zamil_close_requested_at`; a lost claim returns `409` `ZAMIL_CLOSURE_IN_PROGRESS`. When Zamil is
already `completed`, `/close-request` and `/close-otp` close the local order without another provider write
(`closed: true`). A lost `/close-otp` response is re-checked against Zamil before returning `outcomeUnknown`. When Zamil
is no longer `installed`, `/close-otp` resets the local request and returns `409` `ZAMIL_OTP_REQUEST_REQUIRED`. A
canceled Zamil order returns `409` `ZAMIL_ORDER_CANCELED`.
Operations closure monitor (admin and `operations_manager`): `GET /api/operations/closure-monitor` returns up to 200
provider orders whose `zamilClosureStatus` is `requested` or `otp_submitted`, oldest request first.
`POST /api/operations/orders/:id/closure-reconcile` reads the live Zamil work order and never writes to Zamil. It
returns `outcome`: `close` (Zamil completed; closed locally), `reopen_awaiting_otp` (Zamil still `installed`; a
locally completed order returns to `in_transit` with `zamilClosureStatus=requested`), `reset_request` (Zamil no
longer `installed`), `report_canceled` (no change), or `in_sync` (no change). An unreadable Zamil record returns `503`.
Both routes returned `500` for every caller in the base and live source because their handlers were never passed
into the route table; wired locally in B9 (2026-11-14) and covered by `routeHandlerDependencyWiring.test.js`.
Changes are written to the order log and the audit log (`order_closure_reconcile`). Reconciliation mirrors the
provider state, so the closure date rule does not apply to it. The middleware `/installed` route and its sync queue also skip
`installed` when Zamil already reports it. Every import and sync path maps Zamil `installed` to `in_transit` (awaiting the
customer OTP), never to `completed`; only Zamil `completed` or a verified OTP completes a provider order. Direct generic status updates to `completed` return `409`. Only a top-level technician manager may update warehouse
receipt, and the database RPC locks the order and revalidates current direct-team ownership before changing receipt
state and appending its order audit entry. Unassigned, cross-team, completed, and canceled orders are rejected.

Closure date rule (`edge-api/src/services/orderClosureDatePolicy.js`): an order can be closed when its
`scheduled_date` is today or earlier in `Asia/Riyadh`. This lets an assigned technician clear legitimate overdue
work without a mobile-app release, while future-dated orders and orders without a valid date remain blocked. The rule applies to `/close-request`, `/close-otp`,
`/complete-internal`, `/close-approve`, generic `/status` updates to `completed`, and the technician Zamil middleware
`installed`/OTP routes. A rejection returns `409` with `code` `ORDER_SCHEDULE_DATE_NOT_TODAY` or
`ORDER_SCHEDULE_DATE_MISSING`, an Arabic `message` explaining the future or missing date, and
`scheduledDate`, `today`, and `dateSource` (`zamil` or `local`). Zamil is the source of truth for provider order dates:
the Worker reads the live work order from Zamil before deciding, stores a changed date locally with a
`zamil_date_sync` audit entry, and falls back to the stored date only when Zamil cannot be read. A Zamil record
without a real installation, delivery, or pickup date counts as missing. An active system owner may override the rule
on `/close-approve` and on admin `/status` completion; the override is recorded as a `closure_date_override` audit
entry. Technicians cannot override. Provider sync and desktop batch-status imports are exempt because they mirror
closures that already happened at the provider. The scheduled Zamil source sync also treats a real Zamil date as
authoritative for open orders, including orders that already have a technician or coordination note.

Reasons recorded from the end-of-day report: a reason-only `PUT /api/operations/orders/:id` carries `delayReason`
(max 500; a leading `[unreachable]` marks an unreachable customer), `delayNote` (max 1000) or
`customerAction: "defer_requested"`; `rescheduleReason` is capped at 1000. Over-long or non-string values return `422`
(`ORDER_REASON_TOO_LONG`, `ORDER_REASON_INVALID`). These fields change neither status nor schedule and send no notification.

Scheduling authority (owner decision 2026-11-12):
- Operations managers, admins and customer service reschedule orders with the dedicated scheduling update
  (`PUT /api/operations/orders/:id` with `scheduledDate` and only `scheduledTime`, `coordinationNote`, `customerAction`,
  `rescheduleReason` and `status: "scheduled"`), from the reschedule panel in the order details. Senior management is the system-owner
  authority (an admin with an active grant); the plain `admin` role keeps its existing operations powers.
- The source sync (`scripts/zamil-sync-policy.mjs::reconcileZamilOperationalFields`) applies a changed Zamil date to an
  open order even when it is assigned or annotated, keeps the assignment, and stores
  `zamil_history_json.review = { code: "SOURCE_SCHEDULE_CHANGED", proposedDate, localDate, assignmentReview }`. The
  order detail shows this above the Zamil history so the assignment and capacity can be reviewed. The assignment guard
  does not block such a move for work the same manager already owns. A same-day Zamil date keeps the local time slot.
  Closed orders are never re-dated or reopened; a differing Zamil date on them, or a missing Zamil date, is recorded as
  `SOURCE_SCHEDULE_DIFFERS` and the local date is kept.
- No role may change a Zamil order's date locally: `PUT /api/operations/orders/:id` and the system-owner
  `order.edit_core` command return `409` `ZAMIL_DATE_SOURCE_OWNED` (with `field`) for a changed `scheduledDate` or
  `preferredDate`. Time slots and coordination notes stay editable; non-Zamil orders are unaffected.
- Technicians can neither request nor perform rescheduling: `PUT /api/operations/orders/:id/status` with
  `status: "rescheduled"` returns `403` `TECHNICIAN_RESCHEDULE_FORBIDDEN` before any writer, on every path. The
  technician command accepts only `in_transit`, and the technician workspace no longer offers the action.
- A cancel and a reschedule request need a reason from operations (spec 4.5). `PUT /api/operations/orders/:id/status`
  with `status: "canceled"` from admin, operations manager or customer service requires `reason` (1-1000 characters,
  stored as `cancellation_reason`, with `canceled_at`); `PUT /api/operations/orders/:id` with
  `customerAction: "reschedule_requested"` requires `rescheduleReason` from admin, operations manager and customer
  service. A missing reason returns `422` `ORDER_REASON_REQUIRED` with an Arabic message and writes nothing.
  Technician rules are unchanged and the batch status path (`status-updates`) is excluded.

Technician site problems (owner decision 2026-11-12; `edge-api/src/services/orderSiteIssuesService.js`, migration
`20261112160000_order_site_issues.sql`). A report never changes the order's status, date or assignment. Notification inbox rows and durable push intents commit with the report; exact and concurrent retries do not create another report or notification. Queue dispatch failure/partial enqueue returns transient `503 SITE_ISSUES_DELIVERY_PENDING` after persisting the report, so the client retries the same key and recovers pending delivery even without a Staging cron.

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/api/technician/orders/:id/site-issues` | technician (assigned, or the top-level manager of the assigned direct member) | UUID `Idempotency-Key` required. Body `{ category, note? }`; `category` is one of `customer_unreachable`, `site_not_ready`, `access_refused`, `missing_parts`, `customer_refused`, `wrong_address`, `safety_hazard`, `other` (note required). `201` new, `200` exact replay. Notifies admin, operations managers and customer service once. Also used by the Android app. |
| GET | `/api/operations/orders/:id/site-issues` | admin, operations_manager, customer_service | Issues for one order, newest first (at most 50). |
| GET | `/api/operations/site-issues` | admin, operations_manager, customer_service | Open issues with order reference, customer, city, status and date; `limit` 1-200, default 50. |
| POST | `/api/operations/site-issues/:id/resolve` | admin, operations_manager, customer_service | Body `{ resolutionNote }` (required, at most 1000). |

Errors are `{ code, message }`: `403` `SITE_ISSUE_ACTOR_INVALID`; `404` `SITE_ISSUE_ORDER_NOT_FOUND` (also out of scope)
or `SITE_ISSUE_NOT_FOUND`; `409` `SITE_ISSUE_ORDER_CLOSED`, `SITE_ISSUE_ALREADY_RESOLVED`,
`SITE_ISSUE_IDEMPOTENCY_KEY_REUSED`; `400` `SITE_ISSUE_CATEGORY_INVALID`, `SITE_ISSUE_NOTE_REQUIRED`,
`SITE_ISSUE_NOTE_TOO_LONG`, `SITE_ISSUE_IDEMPOTENCY_INVALID`.
The browser proof-photo route accepts its optimized raster data URL, decodes it at the API boundary, and stores the
image bytes in the configured Supabase Storage or R2 service-photo area before saving photo metadata. Historical
raster data URLs already stored in photo metadata remain readable through the authenticated photo-view route; they
are never treated as external storage URLs.

## Customer Service, Products, and Bookings

- Customer file: `GET /api/customer-service/customer-file`. Phone searches return only that phone's bounded order and
  complaint context. Name or order-reference searches resolve one matching customer first, then reload that
  customer's orders and complaints by normalized phone; the browser does not load global lists and filter them.
  An exact order-reference match wins. Otherwise a Saudi mobile search always opens that number's file, even when
  another customer's reference or name contains the same digits.
- Manual order intake: `POST /api/operations/orders`. A customer-service session cannot submit `technicianId`;
  successful intake returns `assignmentStatus: "awaiting_operations_assignment"`, notifies operations managers,
  and persists `closurePolicy: "internal_direct"` for later assignment and direct closure.
- Manual intake list: the customer-service, operations-manager, and admin workspaces expose dedicated order-list
  routes backed by `GET /api/operations/orders?importMethods=manual`. This technical-ingestion filter excludes Zamil
  synchronization while preserving the independent business-source filter inside the list.
- Complaints: `GET|POST /api/customer-service/complaints`
  Complaint creation may include `linkedOrderId`; the database rejects missing or cross-customer order links and
  replaces any browser-supplied linked reference with the order's canonical SO/request reference.
- Order-intake references: `GET /api/order-intake/reference-data` is available to `admin`,
  `operations_manager`, and `customer_service`. It returns only active cities, order sources, intake channels,
  and import methods; it never exposes technician or assignment data. Manual customer-service orders send the
  stable `cityCode`, fixed `orderSourceCode=customer_service`, selected `intakeChannelCode`, and
  `importMethodCode=manual` alongside the legacy display fields during the compatibility window.
- Complaint workflow: `PATCH /api/customer-service/complaints/:id`. The body contains
  `complaintStatus`, `complaintStage`, the last observed positive integer `version`, and a non-blank `note` (at most 4000 characters); stale versions return `409`.
  Active `admin`, `operations_manager`, and `customer_service` workspaces own processing, review, and closure.
  After regional assignment they may advance to technical handling, then review, then closure; direct closure and
  reopening are refused. Regional technician managers track their queue only and cannot mutate the workflow.
  New complaints are persisted independently from service orders. The response retains the existing complaint DTO
  shape during the frontend compatibility window.
- Regional complaint assignment: `PUT /api/operations/complaints/:id/manager-assignment` requires `admin` or
  `operations_manager` and accepts `{ managerTechnicianId, version, note }`. The selected technician must be an
  active top-level regional manager. The non-blank note and last observed version are mandatory; stale writes return
  `409`, an ineligible manager returns `422`, and the database commits the assignment, event, audit row, and manager
  notification atomically.
- Regional complaint queue (always `503` on Supabase before local B9, which checked a service-only method on the store): `GET /api/technician/complaints` is available only to an authenticated top-level
  technician manager. It returns at most 100 complaints whose persisted `assigned_manager_technician_id` matches the
  manager profile resolved from the session. The endpoint accepts no manager-id override; ordinary technicians and
  linked team members receive `403`.

### Customer engagement

- `GET /api/customer-service/subjects/:kind/:id/interactions` returns cursor-paginated interaction history for
  `kind=order|complaint|project-site`. Authenticated `admin`, `customer_service`, and `operations_manager` roles may
  read; the operations-manager role is intentionally read-only for this domain. `limit` defaults to 25 and is capped
  at 100; `cursor` is the opaque value returned as `nextCursor` when `hasMore` is true.
- `POST /api/customer-service/subjects/:kind/:id/interactions` records one completed customer interaction for
  `admin` or `customer_service`. The command includes `channel`, `direction`, `outcome`, `occurredAt`, a 16-160
  character `idempotencyKey`, optional contact/internal/public notes, and optional atomic completion/replacement of a
  follow-up. Repeating the same actor/key and normalized command replays the original result with `200`; reusing that
  key for different content returns `409 INTERACTION_IDEMPOTENCY_CONFLICT`. A new record returns `201`.
- `PUT /api/customer-service/follow-ups/:id` is available to `admin` and `customer_service` and updates one still-open
  follow-up using `expectedVersion`, `status`, `dueAt`, `reason`, `priority`, and `assignedUserId`. A stale version
  returns `409 FOLLOW_UP_VERSION_CONFLICT`; clients must refresh before retrying.
- `GET /api/customer-service/engagement/summary` returns server-derived `mine` and `workspace` counts for overdue,
  today, tomorrow, upcoming, urgent, and total open follow-ups. Day boundaries are calculated in `Asia/Riyadh`.
- `GET /api/customer-service/engagement/follow-ups?scope=mine|workspace&due=all|overdue|today|tomorrow|upcoming&subjectType=all|zamil|school|complaint&search=&cursor=&limit=`
  returns at most 100 open follow-ups ordered by `(due_at,id)` with an opaque keyset cursor. List rows expose only
  the last four contact digits, never a complete phone number. Automatically generated rows also expose their
  bounded `automationRule` so the UI can distinguish them from manually created work. The bounded search and
  subject filter run inside Postgres before pagination; Zamil is derived from the provider-OTP closure policy and
  school coordination from an attached school project site.
- `POST /api/customer-service/engagement/follow-ups/materialize` is available only to authenticated `admin` and
  `customer_service` workspaces. It atomically scans a bounded set of due Zamil appointments, complaint follow-up
  dates, and project-school coordination dates, creates only missing tasks, and returns creation/skip counts. The
  same materializer runs from the Worker cron as the `system` actor with a maximum batch of 250.
- `GET /api/customer-service/engagement/interactions?cursor=&limit=` returns the immutable cross-subject communication
  timeline ordered by `(occurred_at,id)` with an opaque keyset cursor. It exposes the public note and bounded subject
  label but never the internal note.
- `GET /api/customer-service/subjects/:kind/:id/contact` resolves the full call and WhatsApp numbers only when an
  authenticated `admin` or `customer_service` user explicitly opens the contact dialog. Full numbers never enter
  follow-up list or global-timeline payloads. Project-school lookup requires its positive `projectId`.

For a `project-site` subject, the query string must contain its positive parent `projectId` on both GET and POST;
the database verifies the composite project/site identity and restricts engagement to school sites. Order and
complaint subjects do not accept a substitute project identity. Opening a telephone, WhatsApp, SMS, email, onsite,
or other channel is a client action only: it is not persisted as an interaction. The client records an interaction
only after a real attempt has an outcome and the POST command succeeds.

These routes are Supabase-only behind the Worker. The legacy D1 provider has no customer-engagement adapter or
fallback; all customer-engagement routes fail closed with `503 { "message": "Customer engagement storage is unavailable" }`
instead of appearing to save or update communication data locally.

Customer-engagement POST and PUT bodies have a conservative 16 KiB actual UTF-8 JSON limit. The Worker rejects an oversized
declared `Content-Length` before parsing and enforces the same byte ceiling while streaming when the header is
absent, invalid, or understated. Oversized input returns `413 CUSTOMER_ENGAGEMENT_REQUEST_TOO_LARGE`; malformed
bounded JSON returns a safe `400 CUSTOMER_ENGAGEMENT_REQUEST_INVALID` and never reaches persistence.

- Products: `GET|POST /api/products`, `GET|PUT|DELETE /api/products/:id`
- Bookings: `GET|POST /api/bookings`, `GET /api/bookings/:id`, `PUT /api/bookings/:id/cancel`
- Checkout: `POST /api/cart/checkout`

## Notifications

- `GET /api/notifications`
- `GET /api/notifications/config`
- `PUT /api/notifications/read-all`
- `PUT /api/notifications/:id/read`
- `POST /api/notifications/subscribe`
- `POST /api/notifications/fcm-token`
- `POST /api/notifications/push`

Web Push and FCM credentials are server secrets. Expired device tokens are disabled after provider rejection.

Device subscription requires an active authenticated user. New operations arrivals use `new_order_today` when the
persisted scheduled/preferred date equals the actual Riyadh date, otherwise `new_order`; the browser's selected
operational date does not determine alert urgency. Unread same-day arrivals retain a visible alert in the operations
notification menu. `team_status_update` identifies a status change in the receiving manager's persisted direct team.
System-generated task notification titles/bodies are English regardless of the interface language; names and
operator-authored notes retain their original text. Existing historical inbox records are not rewritten.
`task_received` covers an order created with an assignee already present: the active assignee and its direct
top-level manager receive one receipt each. Application import/desktop receipt calls reuse that same identity;
later reassignment events remain separate `assignment` events.
The notification menu exposes device activation even after the initial install/notification banner was dismissed.
The operations inbox merges up to 40 unread same-day alerts with the 40 most recent role-visible notifications, so
an unread urgent arrival is not hidden merely because a later import produced ordinary notifications.

Notification persistence and push intent use one backend-only `create_operational_notification` RPC. The Worker
dispatches the resulting ID through the existing leased push outbox; scheduled replay recovers queue dispatch
outages. Provider acceptance is distinct from a notification being visible on a device. Apply migration
`20261022165650_operational_notification_outbox.sql` before deploying this Worker revision.
Keep application intake and import processing paused across the migration/Worker switch: an old Worker still
inserts inbox rows directly and would bypass the new arrival deduplication RPC during a mixed-version window.
For browser activation, configure the matching `WEB_PUSH_PUBLIC_KEY`/`WEB_PUSH_PRIVATE_KEY` pair and
`WEB_PUSH_CONTACT_EMAIL` in the intended environment, then select **Enable notifications on this device** in the
notification menu and allow the browser prompt. Native FCM registration uses the backend-only
`FIREBASE_SERVICE_ACCOUNT_JSON` plus the signed-in device's token-registration route. Verify an actual assignment,
a member's suspended task, and a new same-day order with separate Staging role accounts/devices; a successful
subscription response or Queue enqueue alone does not prove device receipt.

## Settings and Administration

Public reads include `GET /api/footer` and `GET /api/home-settings`. Administrative routes under `/api/admin/*` cover users, products, settings, audits, monitoring, order-source control, bookings, and technician-app controls. They require authenticated administrative authorization, not merely the `/admin` path.

`GET /api/admin/system-control/overview` is available to an active `operations_manager` or an admin with an active database-backed `system_owner` grant. It is read-only and returns monitoring counters, Zamil synchronization health, and aggregate order-date quality without exposing order rows. Ordinary admins remain denied.

`GET /api/operations/orders/:id` includes `orderControl.capabilities`. The list is derived by the Worker from the
authenticated actor's active database authority and the current order lifecycle; it is empty for ordinary admins and
for project execution context. The order DTO includes the server-owned `controlVersion`.

`POST /api/admin/orders/:id/control-actions` executes one system-owner command. Its body is
`{ action, reason, confirmationReference, expectedVersion, payload }`. The Worker rechecks `admin` plus the active
database authority and validates an action-specific payload; the Postgres RPC repeats the authority check, locks the
order, compares `control_version`, mutates it, and writes both before/after control history and the global audit in one
transaction. Supported commands are core-field edit, top-level regional-manager assignment, non-terminal status
change, cancellation, proof approval, provider-closure override, and reference correction. Project orders are denied.
Archive and restore remain in the approved registry but are not advertised or executable until dependent rows and
files can be preserved losslessly.

The legacy `PUT /api/operations/orders/:id` rejects workflow, proof, provider-closure, reference, source, and audit
fields with `403` and `code: "ORDER_CONTROL_ROUTE_REQUIRED"`. Assignment-only writes retain the existing dedicated
assignment transaction, status uses `/status`, and cancellation uses `POST /cancel` with a required reason. Customer
service is authorized to use that dedicated cancellation route for its manual-order workflow.

`POST /api/admin/order-sources/zamil/sync` accepts `{ "mode": "smart" | "full" }`. The default is `smart`. Smart refresh is available to administration and operations management and queues recent/active reads plus bounded per-WO task reconciliation. Full sync is admin-only, must be requested explicitly, and scans the complete provider history. The chosen mode is persisted in `sync_runs.metadata_json.requestedMode` and propagated through the Cloudflare Queue to the VPS runner.

## Additional works and accounting approval

All routes are served by `edge-api/src/services/additionalWorksService.js` over the service-role RPCs in `20261111140000_additional_works_commands.sql`. They return `503 ADDITIONAL_WORKS_DISABLED` unless `ADDITIONAL_WORKS_HTTP_ENABLED=true`, and every mutation also requires `ADDITIONAL_WORKS_WRITES_ENABLED=true` (`503 ADDITIONAL_WORKS_WRITES_DISABLED`); they are `false` in Production and, by owner decision of 2026-11-14, `true` in Staging together with migrations `20261111120000`–`20261111140000` (local acceptance B10: 34/34). Role lists are exact (an admin is not let into technician routes). JSON bodies are `application/json`, at most 64 KiB, and reject unknown fields. Prices, quantities, and amounts are JSON numbers with at most two decimals, and all prices exclude VAT; the database computes every total and the 15% VAT snapshot.

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/api/additional-works/catalog` | technician, accountant, admin, operations_manager, customer_service (read only) | Active items; `?includeInactive=1` for accountant/admin. Returns `catalogVersion` and `vatRate`. |
| GET | `/api/technician/additional-works` | technician | Own and direct-team requests. Filters below. |
| GET | `/api/technician/additional-works/:id` | technician | Detail with lines, files (without object keys), events. |
| POST | `/api/technician/orders/:orderId/additional-works` | technician | UUID `Idempotency-Key` required. Body `{ lines, collectedAmount, technicianNote? }`. Line: `{ catalogItemId, quantity, proposedUnitPrice?, overrideReason? }` or custom `{ labelAr, unitAr, labelEn?, unitEn?, quantity, proposedUnitPrice, overrideReason? }`. `201` on create, `200` on an exact replay. |
| POST | `/api/technician/additional-works/:id/resubmit` | technician | Body `{ expectedVersion, lines, collectedAmount, technicianNote? }`, only when returned for correction. |
| POST | `/api/technician/additional-works/:id/files` | technician | `multipart/form-data` with one `photo` (JPEG/PNG/WebP, content-verified, at most 5 MiB) and `kind` (`before`/`after`/`other`); UUID `Idempotency-Key`. Stored in private R2 under a deterministic key; a definitive database refusal removes the new object, an uncertain failure keeps it. |
| GET | `/api/additional-works/:id/files/:fileId` | technician (scope), accountant, admin, operations_manager | Streams the photo with `Cache-Control: private, no-store`. |
| GET | `/api/accounting/additional-works` | accountant, admin, operations_manager | Queue. Filters below. |
| GET | `/api/accounting/additional-works/:id` | accountant, admin, operations_manager | Detail including `canDecide`. |
| POST | `/api/accounting/additional-works/:id/decision` | accountant, admin | Body `{ expectedVersion, action: approve|reject|return, note?, linePrices? }`; `note` required for reject/return; `linePrices: [{ lineId, approvedUnitPrice, reason }]` only for approve, reason required when the price differs. |
| POST | `/api/accounting/additional-works/:id/void` | admin | Body `{ expectedVersion, reason }`, approved requests only. |
| PUT | `/api/accounting/additional-works/catalog` | accountant, admin | Body `{ expectedCatalogVersion, items }`; upsert without deletes. Items carry `kind` (`installation` or `extra`; a new item without it is `extra`, an update without it keeps the stored kind) and, for installation items only, `acType` (1-60 characters). The read returns both. |

List filters: `status`, `technicianId`, `from`/`to` (`YYYY-MM-DD`, Asia/Riyadh), `limit` (1-100, default 50), and the keyset pair `cursorSubmittedAt` + `cursorId` taken from `nextCursor`. Unknown parameters return `400 ADDITIONAL_WORK_QUERY_INVALID`.

Errors are `{ code, message }` with stable `ADDITIONAL_WORK_*` codes: `403` actor or self-decision, `404` not found or out of scope, `409` version/state/idempotency/open-request/catalog conflicts and file limits, `422` `ADDITIONAL_WORK_PHOTO_REQUIRED`, `400` validation, `413`/`415` envelope errors, and `503 ADDITIONAL_WORKS_UNAVAILABLE` for an uncertain outcome that is safe to retry with the same `Idempotency-Key`.

Managed user routes are `GET|POST /api/admin/users` and `PUT|DELETE /api/admin/users/:id`. Managed roles are `admin`, `customer_service`, `operations_manager`, `excel_uploader`, `accountant`, `technician`, and `customer`. `accountant` and `technician` cannot be combined on one account (`400`), so the person who submits additional works is never the person who approves them. The `accountant` workspace lands on `/accountant` and uses the additional-works routes in the section above. Account deletion rejects the currently authenticated administrator, technician managers with members, and technicians with active orders.

### Additional works accounting phase 1

State: the routes below are delivered by phase 1 PRs 1-7 and sit behind four flags that stay `"false"` in Production until the owner approves; see `docs/AW_FINANCE_CUTOVER_RUNBOOK.md`.

Source of truth: `edge-api/src/routeMatcher.js` (route ids `aw*` and `finance*`), `edge-api/src/services/awV2*.js`, `financeRoutes.js`, `awFinanceReports.js`, and the RPC adapters in `supabaseAdapter.js`. Every database rule is enforced again in the service-role RPCs of migrations `20261209*`; the Worker checks flags, the exact workspace role, body shape and size, then forwards. `edge-api/test/awV2Flags.test.js` fails when a route defined in `routeMatcher.js` is missing from the tables below.

RentIT issues no tax document in phase 1 (owner decision 15). External invoice and credit-note numbers are references recorded from the external billing system; the receipt PDF is a payment receipt, not a tax invoice. The November additional-works routes above stay in place; see "November read-only cutover" below.

#### Flags and fixed error codes

| Flag (`wrangler.toml` `[vars]`) | Meaning | Refusal when off |
|---|---|---|
| `AW_V2_HTTP_ENABLED` | request routes (`aw*`) | `503 AW_V2_DISABLED` |
| `AW_V2_WRITES_ENABLED` | every `aw*` mutation; also freezes the November writes (below) | `503 AW_V2_WRITES_DISABLED` |
| `FINANCE_HTTP_ENABLED` | finance, report, file, supplier-profile and settings routes (`finance*`) | `503 FINANCE_DISABLED` |
| `FINANCE_WRITES_ENABLED` | every `finance*` mutation; also required by the refund-proof upload | `503 FINANCE_WRITES_DISABLED` |

Exact flags per route family. Request-lifecycle steps that touch finance data run under the AW flags only: the technician `collections` (`fin_record_contractor_collection`) and the accountant `direct-transfer` (`fin_verify_direct_transfer`) need `AW_V2_HTTP_ENABLED` and, as writes, `AW_V2_WRITES_ENABLED`; both receipt routes need `AW_V2_HTTP_ENABLED` (they read the supplier profile). The technician refund-proof upload needs `AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED` and `FINANCE_WRITES_ENABLED` (not `FINANCE_HTTP_ENABLED`). Every `finance*` route needs `FINANCE_HTTP_ENABLED`, and its mutations also `FINANCE_WRITES_ENABLED`. The flags are meant to be flipped together.

All four are `"true"` in Staging (owner approval 2026-12-11) and in Production (owner approval 2026-12-12); the Staging gate checks `aw_finance_flags_together_in_production` (all four equal in Production) and `aw_finance_flags_declared_in_staging`. Flags are checked before authentication. `GET /api/aw/status` needs no flag.

Errors are `{ code, message }` where `message` equals `code`. Statuses come from `STATUS_BY_CODE` in `awV2Common.js` (a test checks that every SQL `PT409` code maps to 409 and every `P0001` code to another 4xx or to an explicit allow-list):

- `400` validation (`AW_PAYLOAD_INVALID`, `AW_LINES_INVALID`, `AW_LINE_INVALID`, `AW_MONEY_FORMAT_INVALID`, `AW_QUANTITY_INVALID`, `AW_QUERY_INVALID`, `AW_IDEMPOTENCY_INVALID`, `AW_ACTION_INVALID`, `FIN_PAYLOAD_INVALID`, `FIN_FILE_INVALID`). A code the Worker does not know falls back to `400` when the database raised it as `P0001`.
- `403` `AW_ACTOR_INVALID` (role not allowed, including an admin on an accountant-only route), `AW_ACTOR_NOT_FOUND`, `AW_SELF_DECISION_FORBIDDEN`, `FIN_OWNER_REQUIRED` (system owner only).
- `404` `AW_REQUEST_NOT_FOUND` (also outside a technician's team scope), `AW_ORDER_NOT_FOUND`, `FIN_*_NOT_FOUND`.
- `409` state and concurrency: `AW_VERSION_CONFLICT`, `AW_INVALID_STATE`, `AW_IDEMPOTENCY_KEY_REUSED` (same key, different payload), `AW_CONFLICT`, `AW_REQUEST_BUSY`, and the other business conflicts (`AW_OPEN_REQUEST_EXISTS`, `AW_PRICE_LOCKED`, `FIN_ALLOCATION_EXCEEDS_SOURCE`, `FIN_CUSTOMER_ACCOUNT_EXISTS`, `FIN_SUPPLIER_PROFILE_REQUIRED`, and the rest of the 409 list). A `PT409` raised without an `AW_`/`FIN_` code, and a unique/foreign-key violation (`23505`, `23503`), are `409 AW_CONFLICT`.
- `409 AW_REQUEST_BUSY` is also returned when PostgREST reports a lock timeout (`55P03`), a deadlock (`40P01`) or a serialization failure (`40001`), which arrive as HTTP 500 with only a SQLSTATE. The same request can be retried with the same `Idempotency-Key`.
- `413` `AW_PAYLOAD_TOO_LARGE` (JSON over 16 KiB), `FIN_FILE_TOO_LARGE` (multipart envelope over 10 MiB + 64 KiB; the global body ceiling for both upload routes is 11 MiB, so larger bodies end earlier as `REQUEST_BODY_TOO_LARGE`), `AW_QUERY_TOO_LARGE` (a customer or contractor statement over 5000 rows), `AW_EXPORT_LIMIT` (queue export over 5000 rows; never truncated). `415` `AW_CONTENT_TYPE_REQUIRED` (JSON routes) and `FIN_MULTIPART_REQUIRED` (uploads).
- `422` money and date semantics (`AW_AMOUNT_MISMATCH`, `AW_TOTAL_INVALID`, `AW_RECEIVED_AT_INVALID`, `AW_SUPPLY_DATE_INVALID`, `FIN_ALLOCATION_UNBALANCED`, and similar).
- Database errors that are not business refusals are classified by SQLSTATE only, never by text in the message: class `22` (data exception, e.g. an impossible date) and `23514` (check violation) are `400 AW_PAYLOAD_INVALID` and not retryable; `PT409`, `23505`, `23503` are `409 AW_CONFLICT`; lock timeout, deadlock and serialization failures are `409 AW_REQUEST_BUSY`. `AW_`/`FIN_` codes are read from the message only for `P0001` and `PT409`. Calendar dates are validated in the Worker too (`2026-02-31` is `400 AW_PAYLOAD_INVALID`).
- `503 AW_V2_UNAVAILABLE` for an outcome that is not a known refusal (network failure, any other unclassified SQLSTATE, `FIN_SETTINGS_MISSING`); the Worker logs it. Only this status is a retry signal; retrying with the same `Idempotency-Key` is safe. Do not retry a `400`.

#### Conflicts: the `current` row (ruling R6)

For request-scoped commands (the technician `customer-confirmation`, `collections`, `execution-report`, `cancellation-request` and every accountant `POST` under `/api/accounting/aw-requests/:id/`), a `409` with code `AW_VERSION_CONFLICT` or `AW_INVALID_STATE` also carries `current`, the request as returned by `GET .../aw-requests/:id` for the same actor and role. If that extra read fails, the plain `{ code, message }` is returned. Other 409 codes never carry `current`.

Documented deviation: finance-entity commands (refunds, payout batches, customer accounts, branches, receivables, bank lines, allocations, and the refund-proof upload) have no single-row read RPC, so their 409 carries the code only; the client re-lists. Technician submit has no request yet and also returns the code only.

#### Common request rules

- JSON bodies: `Content-Type: application/json`, at most 16 KiB, unknown or invalid fields are refused with `400 AW_PAYLOAD_INVALID`; finance-specific payload, nested-item and enum checks use `400 FIN_PAYLOAD_INVALID`. Clients must treat both codes as validation errors. Actor identity is never read from the body: `actorUserId`, `actorRole` and similar are unknown fields and are refused; the actor comes from the token.
- Every mutation (including uploads) needs `Idempotency-Key`, a UUID (versions 1-5, case-insensitive), else `400 AW_IDEMPOTENCY_INVALID`. For JSON commands an exact replay returns the stored result with `replayed: true` and status `200`; a first run that creates a record returns `201` with `replayed: false`. Uploads differ: see the upload rule below.
- `expectedVersion` is a positive JSON integer taken from the last read of the same request, refund, batch, account or settings row. A mismatch is `409 AW_VERSION_CONFLICT`.
- Money is a string `^(0|[1-9]\d{0,9})\.\d{2}$` (`"103.50"`); quantity is a string `^(0|[1-9]\d{0,7})(\.\d{1,2})?$`. A JSON number, a comma, an exponent or a different shape is refused with `400 AW_MONEY_FORMAT_INVALID` / `AW_QUANTITY_INVALID`. The Worker never computes an amount; totals, VAT and shares come from the database and are returned as strings.
- Dates are `YYYY-MM-DD`; instants (`receivedAt`) are ISO 8601 strings (`422 AW_RECEIVED_AT_INVALID` when invalid). Ids are positive integers (JSON numbers, or digit strings in paths and form fields). Order ids in paths accept an optional `ORD-` prefix.
- A request has 1-20 lines (`400 AW_LINES_INVALID` otherwise).
- Lists return `{ items, nextCursor }`; `cursor` is the last id, `limit` is 1-100 (default 50), unknown values are `400 AW_QUERY_INVALID`.
- Uploads (`multipart/form-data`, exactly one `file` part): JPEG, PNG, WebP or PDF, content-verified, at most 10 MiB, stored in private R2 under `finance/<purpose>/<userId>/<key>/<sha256>.<ext>`. Everything is validated before any R2 or database write. An upload answers `201 { id }` (finance-files) or the refund result (refund proof); an exact retry returns the same file `id`, and a key reused with other content registers a new file (the refund-proof command then refuses it with `409 AW_IDEMPOTENCY_KEY_REUSED`).
- Rate limits (`securityGateway.resolveRateLimitPolicy`): the two upload routes use the `customerUpload` policy (5 per minute per client by default); the five `.xlsx` report routes use the `excel` policy; other `/api/technician/` routes use `technician`, the rest `api`.

#### Role matrix

Role lists are exact (the Worker re-checks `actor.role` after `requireRoles`, so an admin does not enter accountant-only routes). Accountant writes every command. Admin reads and may fully cancel a request; an admin who is the system owner may also confirm a payout transfer. Only the system owner saves the supplier profile and settings. Operations manager reads only the per-order summary. Technicians never reach `/api/accounting/` or `/api/admin/finance/`. In the table, "AW" means the `AW_V2_*` flags and "FIN" the `FINANCE_*` flags; writes also need the writes flag.

#### Status

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/api/aw/status` | technician, accountant, admin, operations_manager | No flag. `{ awHttp, awWrites, financeHttp, financeWrites, isSystemOwner }`. The v2 screens render only when `awHttp` is true. Not reachable bearer-only from the Android gateway: the bearer-only exemption in `isTrustedApiRequest` covers `/api/technician/` paths only, so in Production this path needs the frontend proxy (ruling R13). |

#### Technician routes (flag AW, role technician)

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/api/technician/orders/:orderId/aw-quote-context` | technician | Catalog (`extra` items only), VAT rate, existing requests and the open root request for an order in the technician's team scope. |
| POST | `/api/technician/orders/:orderId/aw-requests` | technician | Body `{ buyerKind: individual|company, lines, parentRequestId? }`. Catalog line `{ catalogItemId, quantity, discountRequested?, discountReason? }` (a reason is required with a non-zero discount); custom line `{ labelAr, unitAr, quantity, labelEn?, unitEn? }`. No price field is accepted. An `installation` catalog item is refused (`422 AW_ITEM_NOT_ALLOWED`). A custom line is not checked for installation work: only the accountant's pricing decision controls it. `201` on create, `200` on replay. Result includes `nextAction`. |
| GET | `/api/technician/aw-requests` | technician | Own queue `mine`; `cursor`, `limit`. List items (here and in the accounting queues) carry `orderSourceCode`. |
| GET | `/api/technician/aw-requests/:id` | technician | Detail within the technician's team scope (`404 AW_REQUEST_NOT_FOUND` otherwise). |
| GET | `/api/technician/aw-requests/:id/receipt` | technician | Payment receipt PDF (below). |
| POST | `/api/technician/aw-requests/:id/customer-confirmation` | technician | Body `{ expectedVersion }`; confirms the customer accepted the approved price. |
| POST | `/api/technician/aw-requests/:id/collections` | technician | Body `{ expectedVersion, amount, receivedAt }`; records money collected from the customer into the contractor's custody. |
| POST | `/api/technician/aw-requests/:id/execution-report` | technician | Body `{ expectedVersion, lines: [{ lineId, executedQuantity, shortfallReason? }] }`. |
| POST | `/api/technician/aw-requests/:id/cancellation-request` | technician | Body `{ expectedVersion, reason }` (reason 1-1000 characters). |
| POST | `/api/technician/aw-refunds/:id/proof` | technician | Needs the AW and FIN write flags. `multipart/form-data` with `file`, `expectedVersion` and `requestId` (the request the refund belongs to; the Worker checks the refund against the technician's own request before any storage write, and answers one `404 FIN_REFUND_NOT_FOUND` for unknown and not-yours). Header `Idempotency-Key`. Rate limit `customerUpload`. `200` with the refund result; the storage key is never returned. |
| GET | `/api/technician/aw-custody` | technician | The technician's own contractor statement (custody, payables, receivables). A technician who is not a top-level manager gets `404 AW_REQUEST_NOT_FOUND`. |

`nextAction` in command results and queue items is one of `record_refund_proof`, `await_decision`, `confirm_customer_price`, `collect_after_decision`, `collect_full`, `await_company_approval`, `report_execution`, `await_review`, `none`.

#### Accountant request routes (flag AW)

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/api/accounting/aw-requests` | accountant, admin | `queue` is one of `pricing`, `buyer`, `company_approval`, `execution_review`, `cancellations`, `refunds`, `awaiting_external_invoice`, `ready_to_close`, `late_collections`, `all` (default `all`); `cursor`, `limit`. |
| GET | `/api/accounting/aw-requests/counts` | accountant, admin | Counts per queue name. The SQL read is actor-less; this role check is the only gate. |
| GET | `/api/accounting/aw-requests/:id/receipt` | accountant, admin | Payment receipt PDF (below). |
| GET | `/api/accounting/aw-requests/:id` | accountant, admin | Detail with lines, payable, custody balance, remittance and timeline. |
| POST | `/api/accounting/aw-requests/:id/pricing-decision` | accountant | Body `{ expectedVersion, lines: [{ lineId, discount: approve|reject } or { lineId, customUnitPrice }], note? }`. A line carries exactly one of the two. |
| POST | `/api/accounting/aw-requests/:id/buyer` | accountant | Body `{ expectedVersion, customerAccountId, branchId? }`. |
| POST | `/api/accounting/aw-requests/:id/company-approval` | accountant | Body `{ expectedVersion, representativeName, approvedGross, reference, evidenceFileId? }`. |
| POST | `/api/accounting/aw-requests/:id/execution-review` | accountant | Body `{ expectedVersion, action: approve|return, supplyDate (approve only), invoiceDueDate?, note? }`. |
| POST | `/api/accounting/aw-requests/:id/cancel` | accountant, admin | Full cancel. Body `{ expectedVersion, reason }`. |
| POST | `/api/accounting/aw-requests/:id/cancellation-decline` | accountant | Declines a technician's cancellation request. Body `{ expectedVersion, reason }`. |
| POST | `/api/accounting/aw-requests/:id/quantity-corrections` | accountant | Body `{ expectedVersion, reason, lines: [{ lineId, quantity }] }`. |
| POST | `/api/accounting/aw-requests/:id/external-invoices` | accountant | Records a reference from the external billing system. Body `{ kind: invoice|credit_note, number, issueDate, grossAmount, originalInvoiceId?, refundId?, correctionId?, deliveredTo? }`; no `expectedVersion` (idempotent by key). |
| POST | `/api/accounting/aw-requests/:id/close` | accountant | Body `{ expectedVersion }`. |
| POST | `/api/accounting/aw-requests/:id/direct-transfer` | accountant | Verifies a direct bank transfer. Body `{ expectedVersion, bankTransactionId, receivedAt }`. |
| GET | `/api/operations/orders/:orderId/aw-summary` | operations_manager, admin, accountant | Per-order summary `{ items: [{ requestNumber, status, buyerKind, grossTotal, paymentState }] }`; `paymentState` is `company_approved` for a company request with a locked price and `paid` for an individual request that was collected. The SQL read is actor-less and unscoped, so only that contract leaves the Worker. |

#### Finance routes (flag FIN, accountant writes; reads accountant and admin)

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/api/accounting/customer-accounts` | accountant, admin | `q` (up to 120 characters), `cursor`, `limit`. |
| POST | `/api/accounting/customer-accounts` | accountant | Body `{ payload }`; `201` on create. |
| PUT | `/api/accounting/customer-accounts/:id` | accountant | Body `{ expectedVersion, payload }`. Payload keys: `kind`, `legalName`, `legalNameEn`, `vatStatus`, `vatNumber`, `crNumber`, `taxGroupVatNumber`, `address` (object), `phone`, `invoiceChannel`, `invoiceRecipient`, `paymentTermsDays` (integer 0-365), `status`. Duplicate: `409 FIN_CUSTOMER_ACCOUNT_EXISTS`. |
| POST | `/api/accounting/customer-accounts/:id/branches` | accountant | Company accounts only (`409 FIN_BRANCH_COMPANY_ONLY`). Body `{ branchId?, name, address?, status?: active|inactive }`; an omitted `address` keeps the stored one. |
| GET | `/api/accounting/customer-accounts/:id/statement` | accountant, admin | Optional `branchId`. `413 AW_QUERY_TOO_LARGE` above 5000 rows. Each credit carries `purpose` (the bank purpose, or `credit_note`). `totals.unallocated` counts only usable sources (credit notes and `customer_receipt` bank lines); `totals.unclassified` counts the available balance of every other listed line (listed but not usable as a customer source). |
| GET | `/api/accounting/customer-accounts/:id/open-invoices` | accountant, admin | Open external invoices of the account. |
| GET | `/api/accounting/bank-transactions` | accountant, admin | `purpose` (`customer_receipt`, `contractor_remittance`, `contractor_payout`, `customer_refund`, `unknown`), `open=1`, `cursor`, `limit`. |
| POST | `/api/accounting/bank-transactions` | accountant | Body `{ direction: in|out, valueDate, amount, bankReference, counterparty?, purpose, customerAccountId?, contractorTechnicianId?, evidenceFileId? }`; `bankReference` is at most 200 characters raw and 2-120 after normalization (upper case, letters and digits only; `400 FIN_PAYLOAD_INVALID` otherwise). `201` on create. |
| GET | `/api/accounting/bank-transactions/:id/remittance-candidates` | accountant, admin | Requests a contractor remittance line could match. |
| POST | `/api/accounting/contractor-remittances` | accountant | Body `{ bankTransactionId, requestId }`. |
| POST | `/api/accounting/allocations` | accountant | Body `{ sources: [{ kind: bank_transaction|credit_note, id, amount }] (1-10), invoices: [{ externalInvoiceId, amount }] (1-20) }`. `422 FIN_ALLOCATION_UNBALANCED` when sources and invoices differ. |
| GET | `/api/accounting/aw-refunds` | accountant, admin | `status` (`approved`, `executed_pending_verification`, `executed`), `cursor`, `limit`. |
| POST | `/api/accounting/aw-refunds/:id/verify` | accountant | Verifies a contractor refund. Body `{ expectedVersion }`. |
| POST | `/api/accounting/aw-refunds/:id/execute` | accountant | Executes a company refund. Body `{ expectedVersion, bankTransactionId }`. |
| POST | `/api/accounting/credit-refunds` | accountant | Approves a refund from an unallocated source. Body `{ sourceKind: bank_transaction|credit_note, sourceId, amount, reason }`; `201` on create. |
| GET | `/api/accounting/contractor-payables` | accountant, admin | `contractorId`, `status` (`awaiting_funds`, `ready`, `in_batch`, `paid`, `canceled`), `cursor`, `limit`. |
| GET | `/api/accounting/payout-batches` | accountant, admin | `status` (`draft`, `transferred`, `canceled`), `cursor`, `limit`. |
| POST | `/api/accounting/payout-batches` | accountant | Body `{ contractorTechnicianId, payableIds (1-100, unique), offsets?: [{ receivableId, amount }] (up to 20) }`; `201` on create. |
| POST | `/api/accounting/payout-batches/:id/transfer` | accountant, admin | Confirms the transfer. Body `{ expectedVersion, bankTransactionId }`. An admin must be the system owner (`403 FIN_OWNER_REQUIRED`); the database enforces the owner and second-confirmation rules (`409 FIN_OWNER_CONFIRMATION_REQUIRED`, `FIN_SECOND_CONFIRMATION_REQUIRED`). |
| POST | `/api/accounting/payout-batches/:id/cancel` | accountant | Body `{ expectedVersion, reason }`. |
| GET | `/api/accounting/contractor-receivables` | accountant, admin | `contractorId`, `open=1`, `cursor` (an id from `nextCursor`), `limit` (1-100, default 50). Returns `{ items, nextCursor }`; `nextCursor` is `null` on the last page. Each item has `requestId` and `requestNumber`. |
| POST | `/api/accounting/contractor-receivables/:id/offsets` | accountant | Body `{ amount, externalReference, evidenceFileId? }`. |
| GET | `/api/accounting/contractors/:id/statement` | accountant, admin | Contractor statement (custody, payables, receivables). |
| GET | `/api/accounting/aw-reports/:report.xlsx` | accountant, admin | Same data as the JSON report as a workbook (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`). Rate limit `excel`. Text cells are strings and one starting with a formula character is prefixed with a quote; integer counts are numeric cells. |
| GET | `/api/accounting/aw-reports/:report` | accountant, admin | `:report` is `reconciliation`, `invariants`, `customer-statement` (query `accountId`, optional `branchId`), `contractor-statement` (query `contractorId`) or `awaiting-external-invoice` (queue export, refused with `413 AW_EXPORT_LIMIT` above 5000 rows). An unknown name or a missing id is `400 AW_QUERY_INVALID`. |
| POST | `/api/accounting/finance-files` | accountant | Query `purpose` is `company_approval`, `bank_proof` or `offset_proof` (else `400 FIN_FILE_INVALID`). `multipart/form-data` with `file`; `Idempotency-Key`. Rate limit `customerUpload`. `201` with `{ id }` for use as `evidenceFileId`. |
| GET | `/api/accounting/finance-files/:id` | accountant, admin | Streams the stored file with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`; the database row and object key are never returned. `404 FIN_FILE_NOT_FOUND`. |
| GET | `/api/admin/finance/supplier-profile` | accountant, admin | `{ configured: false }` until saved. The read is open to accountant and admin; only the save is owner only. |
| POST | `/api/admin/finance/supplier-profile` | admin (system owner) | Body keys `legalNameAr`, `legalNameEn`, `addressLine`, `city` (at least 2 characters), `vatNumber` (15 digits, starts and ends with 3) and `crNumber` (10 digits) are required; `brandNameAr`, `postalCode` (empty or 5 digits), `phone` and `email` are optional. |
| GET | `/api/admin/finance/settings` | accountant, admin | Payout owner threshold and late-collection minutes. Open to accountant and admin; only the save is owner only. |
| POST | `/api/admin/finance/settings` | admin (system owner) | Body `{ expectedVersion, payoutOwnerThreshold (money string), lateCollectionMinutes (integer 1-1440) }`. |

Known gap: `GET /api/accounting/finance-files/:id` also serves a `copper_receipt` file. That route is gated by the finance flags, not by `INSTALLATION_COPPER_ENABLED`; it accepts the same roles as the copper receipt route.

Payout batch reads (`GET /api/accounting/payout-batches`, and the batch returned by create, transfer and cancel): each offset carries `requestId` and `requestNumber`. A canceled batch keeps every item and offset with its stored totals; items are flagged `removedByCancel: true` and offsets `releasedByCancel: true`.

Accountant notifications use the existing notification endpoints (the notification list and read routes); no route was added. The alert rows have `kind = 'aw_finance'`, and clicking one in the notification menu opens `/accountant/requests`. They are produced by the monitoring-alert cron (ARCHITECTURE.md, "Scheduled accounting work"), only while `AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED` and `FINANCE_HTTP_ENABLED` are all on.

#### Payment receipt

Both receipt routes read the request with the caller's own scope, then render «إيصال استلام» (payment receipt) as a PDF (`application/pdf`, `Content-Disposition: attachment; filename="<requestNumber>-receipt.pdf"`, `Cache-Control: private, no-store`). The supplier profile is used for the header and is never returned as data. It states that the tax invoice is issued by the approved billing system and carries no QR code or tax fields. `409 AW_INVALID_STATE` when no receipt exists yet, `409 FIN_SUPPLIER_PROFILE_REQUIRED` until the owner saves the profile, `503 AW_V2_UNAVAILABLE` for data the document cannot render.

#### November read-only cutover

While `AW_V2_WRITES_ENABLED` is `"false"` (every environment today) the November additional-works routes behave exactly as described in the section above. When it is `"true"`, every November additional-works write (submit, resubmit, photo upload, decision, void) is refused with `409 ADDITIONAL_WORKS_LEGACY_READ_ONLY`, regardless of `ADDITIONAL_WORKS_WRITES_ENABLED`; reads, downloads and the catalog save (`PUT /api/accounting/additional-works/catalog`, shared with v2) keep working. This is the owner-approved cutover switch: do not enable it without a separate owner approval. Independently of every flag, the November provisional-receipt and final-certificate PDFs carry the external-invoice notice from the moment this Worker is deployed.

#### Screens and the Worker routes they call

Source: `frontend/src/repositories/awV2Repository.js`, `financeRepository.js` and `frontend/src/components/awFinance/`. Routes are defined in `edge-api/src/routeMatcher.js`; the tables above give methods, flags and bodies. Every write carries an `Idempotency-Key`, one per user intent.

| Screen (frontend route) | Worker routes it calls |
|---|---|
| Request queues (`/accountant/requests`, `/admin/accounting/requests`; `AwQueues`) | `GET /api/accounting/aw-requests` (`queue`, `cursor`), `GET /api/accounting/aw-requests/counts` |
| Request file (`.../requests/:requestId`; `AwRequestFile`, `AwRequestPanels`) | `GET /api/accounting/aw-requests/:id`, `GET /api/accounting/aw-requests/:id/receipt`; commands `POST /api/accounting/aw-requests/:id/` `pricing-decision`, `buyer`, `company-approval`, `execution-review`, `quantity-corrections`, `external-invoices`, `close`, `direct-transfer`, `cancellation-decline`, and `cancel` (also for admin). The panels also call `GET /api/accounting/customer-accounts` (buyer picker), `GET /api/accounting/bank-transactions` (direct transfer: open `customer_receipt` lines), `POST /api/accounting/finance-files` (company-approval evidence) and `GET /api/accounting/finance-files/:id` (evidence links) |
| Customer accounts (`/accountant/customers`, `/admin/accounting/customers`; `CustomerAccounts`, `CreditRefundForm`) | `GET` and `POST /api/accounting/customer-accounts`, `PUT /api/accounting/customer-accounts/:id`, `POST` `.../:id/branches`, `GET` `.../:id/statement`, `POST /api/accounting/credit-refunds`, `GET /api/accounting/aw-reports/customer-statement.xlsx` |
| Bank and reconciliation (`/accountant/bank`, `/admin/accounting/bank`; `BankReconciliation`, `BankLinePanels`, `BankPickers`, `CreditRefundForm`) | `GET` and `POST /api/accounting/bank-transactions` (the `GET` also re-reads one open line by id with `cursor` and `limit=1`), `POST /api/accounting/finance-files` (bank proof), `GET /api/accounting/bank-transactions/:id/remittance-candidates`, `POST /api/accounting/contractor-remittances`, `GET /api/accounting/customer-accounts/:id/open-invoices` and `GET` `.../:id/statement` (allocation), `POST /api/accounting/allocations`, `POST /api/accounting/credit-refunds`; pickers use `GET /api/accounting/customer-accounts` and `GET /api/accounting/contractor-payables` |
| Contractor settlement (`/accountant/contractors`, `/admin/accounting/contractors`; `ContractorSettlement`, `Settlement*`) | `GET /api/accounting/contractor-payables` (ready list and contractor picker), `GET` and `POST /api/accounting/payout-batches`, `POST /api/accounting/payout-batches/:id/transfer` (system owner confirms), `POST` `.../:id/cancel`, `GET /api/accounting/contractor-receivables`, `POST /api/accounting/contractor-receivables/:id/offsets`, `GET /api/accounting/contractors/:id/statement`, `GET /api/accounting/aw-refunds`, `POST /api/accounting/aw-refunds/:id/verify`, `POST` `.../:id/execute`, `GET /api/accounting/bank-transactions` (open `contractor_payout` and `customer_refund` lines), `POST /api/accounting/finance-files` (offset proof), `GET /api/accounting/finance-files/:id` (refund proof) |
| Finance reports (`/accountant/reports`, `/admin/accounting/reports`; `FinanceReports`) | `GET /api/accounting/aw-reports/reconciliation` and `.../invariants`; `GET /api/accounting/aw-reports/reconciliation.xlsx`, `.../invariants.xlsx` and `.../awaiting-external-invoice.xlsx`; `GET /api/accounting/aw-requests?queue=awaiting_external_invoice`. No screen calls `contractor-statement` (JSON or `.xlsx`); `customer-statement.xlsx` is called from Customer accounts only |
| Company finance settings (`/admin/finance-settings`, system owner; `CompanyProfileForm`, `FinanceSettingsForm`) | `GET` and `POST /api/admin/finance/supplier-profile`, `GET` and `POST /api/admin/finance/settings` |
| Daftra clients (`/accountant/daftra-clients`, `/admin/accounting/daftra-clients`; `DaftraClients`, `daftraClientsRepository.js`) | `GET /api/accounting/daftra/status`, `GET /api/accounting/daftra/matches` (`list`, `cursor`); commands `POST /api/accounting/daftra/matches/:id/decision`, `POST /api/accounting/daftra/clients/:id/account`, `POST /api/accounting/daftra/pull` |
| Installation accounting (`/accountant/installations[/:section]`, `/admin/accounting/installations[/:section]`; `InstallationAccounting`, `installationAccountingRepository.js`) | `/api/accounting/installations/*` (the table in "Installation accounting (phase 6)"). Every command carries an `Idempotency-Key`; the rule preview (`POST .../price-rules/preview`) and the bank import preview (`POST .../bank/imports/preview`) send none. The settlement file (`SettlementFile`) shows the `additions` of `GET .../settlements/:id` under «إضافات» and a footer of pay + additions - deductions = net; reserve sends `expectedLineCount` (may be `0` for a copper-only settlement) and the `netTotal` including additions. The contractor pay tab (`ContractorPay`) shows the `copper` list of `GET .../contractors/:id/pay` as «تعويضات النحاس»; the settlements overview shows `copperReadyCount` and `copperReadyTotal`. |
| Zamil copper, accountant (`/accountant/installations/copper`, `/admin/accounting/installations/copper`; `CopperSection`, `CopperClaimPanel`, `CopperInvoicePanel`, `copperClaimsRepository.js`; listed only while `installationCopper` is on) | `GET /api/accounting/installations/copper-claims` and `.../copper-claims/:id`, `GET .../copper-claims/:id/receipt`; commands `POST .../copper-claims/:id/` `cancel`, `submit`, `decision`, `finalize`; `GET` and `POST .../copper-invoices`, `GET .../copper-invoices/:id`, `POST .../copper-invoices/:id/invoice-number` and `.../cancel`; `GET .../installations/settings` (`vatRate` for the invoice preview). Every command carries an `Idempotency-Key` |
| Zamil copper, technician (technician order detail; `TechnicianCopperSection`, `copperClaimsRepository.js`; own Zamil orders, only while `copperEnabled` holds: AW, finance and installation HTTP plus `installationCopper`; writes on `financeWrites`) | `POST /api/technician/orders/:orderId/copper-claims` (multipart, with the receipt), `GET /api/technician/copper-claims?orderId=`, `POST /api/technician/copper-claims/:id/cancel`; each command carries an `Idempotency-Key` |
| Operations order chip (order page; operations manager, admin, accountant; `AwOrderFinanceSummary`) | `GET /api/operations/orders/:orderId/aw-summary` |
| Status (`useAwStatus`) | `GET /api/aw/status` (flags and system-owner grant). Callers: the sidebar (`WorkspaceSidebar`) for every admin and accountant session on every page, flags off included; `FinanceAdminGate`, `FinanceWorkspace`, `FinanceSettingsPage` and the finance screens; the order chip (`AwOrderFinanceSummary`, chip roles only); the technician additional-works screens; and the technician order detail (`TechnicianCopperSection`, Zamil orders only; it shows the copper section only when `awHttp`, `financeHttp`, `installationHttp` and `installationCopper` are all on (`copperEnabled`, the Worker's copper area read flags; `awWrites` plays no part) and enables its writes on `financeWrites`). One cached request per page session and user: a `404` (today's Production Worker) is cached as all off; any other failure or the 5 s timeout is all off for that render and is asked again on the next mount |

### Tarkib Pro Android control

Tarkib Pro (`com.tarkibpro.operations`) is controlled independently from the older Kumeeltech application (`com.example.kumeeltech`).

- `POST /api/tarkib-pro/app-status` is the bounded runtime heartbeat. Device and version metadata are sent in a JSON body, never a query string. Production accepts it only through the trusted same-origin frontend proxy; the APK does not embed an administrative secret.
- `GET|PUT /api/admin/tarkib-pro/app-control` reads or updates the global switch, minimum version, disabled message, and check interval.
- `GET /api/admin/tarkib-pro/devices` and `PUT /api/admin/tarkib-pro/devices/:id` list, allow, or block individual installations.
- `GET /api/admin/tarkib-pro/logs` returns a bounded application event log.

The administrative endpoints require an active authenticated `admin` workspace role. The Worker is the authorization boundary; hiding a link in React is never sufficient. Every global switch or device-allowlist mutation records the authenticated administrator in the audit/event feed. A failed runtime-control read is fail-closed and returns `503`; it must never silently enable the Android application.

### Installation accounting (phase 6)

Source: `edge-api/src/services/installationRoutes.js`; SQL in `supabase/migrations/20261212160000_*.sql` through `20261217120000_installation_settlement_read_sources.sql`. Every route needs `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED` and `INSTALLATION_HTTP_ENABLED` set to `"true"` (else `503 INSTALLATION_DISABLED`); commands also need `FINANCE_WRITES_ENABLED` (else `503 FINANCE_WRITES_DISABLED`). `INSTALLATION_HTTP_ENABLED` is not in `wrangler.toml`; the owner sets it. Reads accept accountant and admin; commands and the rule preview accept accountant only (the one exception: the settlement confirm also accepts the system owner as admin). Commands need an `Idempotency-Key` (UUID); the actor always comes from the session, never the body. Money is a two-decimal string. SQL codes (`INST_*`, `AW_*`, `FIN_*`) pass through: not found is `404`, conflicts `409`, validation `400`.

| Method | Path | Roles | Contract |
|---|---|---|---|
| GET | `/api/accounting/installations/lookups` | accountant, admin | `inst_read_lookups`: company accounts and contractors by name, saved bank import profiles. |
| GET | `/api/accounting/installations/summary` | accountant, admin | `inst_read_summary`; query `from`, `to` (ISO dates, default the last 7 Riyadh days, at most 366 days): claimed, collected, paid, deducted, unallocated, bank coverage and gaps, balance mismatches, oldest exception age. |
| GET | `/api/accounting/installations/exceptions` | accountant, admin | `inst_read_exception_box`: six kinds with count, oldest date and age in days. |
| GET | `/api/accounting/installations/exception-groups` | accountant, admin | `inst_read_exception_groups`: blocked accruals grouped by cause. |
| GET | `/api/accounting/installations/accruals` | accountant, admin | `inst_list_accruals`; query `side`, `status` (`blocked` or `suggested`), `reason`, `workType`, `sourceKey`, `cityCode` (empty = no city), `contractorId`, `cursor`, `limit` (1-500, default 100). |
| POST | `/api/accounting/installations/accruals/approve` | accountant | `inst_approve_accruals`; body `{ items: [{ id, version }] }` (1-500). Items that cannot be approved are returned in `skipped` with a reason; the rest are approved. |
| POST | `/api/accounting/installations/accruals/:id/manual-price` | accountant | `inst_set_manual_price`; body `{ expectedVersion, basis, amount, reason }` (reason 3-500 characters). |
| POST | `/api/accounting/installations/accruals/:id/release-pay` | accountant | `inst_release_pay`; body `{ reason }`. |
| GET | `/api/accounting/installations/price-rules` | accountant, admin | `inst_list_price_rules`; query `side`, `status`, `cursor`, `limit`. |
| POST | `/api/accounting/installations/price-rules/preview` | accountant | `inst_preview_price_rule`; body `{ rule }` (same keys as create). Persists nothing; no `Idempotency-Key`. `409 INST_PREVIEW_TOO_LARGE` above 5000 open accruals. |
| POST | `/api/accounting/installations/price-rules` | accountant | `inst_create_price_rule`; body `{ rule: { side, workType, customerAccountId, contractorTechnicianId, cityCode, basis, amount, effectiveFrom, sourceReference, autoApprove } }`. `201`; `repriceAt` is `now` when `INSTALLATION_ACCRUALS_ENABLED` is `"true"` (one capture runs in the background), else `next_sweep`. |
| POST | `/api/accounting/installations/price-rules/:id/actions` | accountant | `inst_update_price_rule`; body `{ expectedVersion, action }`: `retire`, `auto_approve_on`, `auto_approve_off`. |
| POST | `/api/accounting/installations/entity-sources` | accountant | `inst_save_entity_source`; body `{ sourceKey (^[a-z0-9_]{2,40}$), customerAccountId }`. |
| GET | `/api/accounting/installations/settings` | accountant, admin | `inst_read_settings`: start date, the four alert thresholds (days) and `vatRate` (read-only, four decimals as text, e.g. `"0.1500"`; used by the copper invoice preview). |
| PUT | `/api/accounting/installations/settings` | accountant | `inst_save_settings`; body `{ expectedVersion, settings: { alertReservedDays, alertBankGapDays, alertExceptionDays, alertClaimOverdueDays } }` (any subset, whole numbers 1-60). |
| GET | `/api/accounting/installations/claims` | accountant, admin | `inst_read_claim_overview`. |
| GET | `/api/accounting/installations/claims/:id` | accountant, admin | `inst_read_claim_statement`; query `cursor`, `limit`. |
| GET | `/api/accounting/installations/claims/:id/collection` | accountant, admin | `inst_read_statement_collection`. |
| POST | `/api/accounting/installations/claims/accounts/:id/cycle` | accountant | `inst_set_claim_cycle`; `:id` is the customer account; body `{ cycle }`. |
| POST | `/api/accounting/installations/claims/:id/issue` | accountant | `inst_issue_claim_statement`; body `{ expectedVersion, expectedLineCount, expectedGross }`. |
| POST | `/api/accounting/installations/claims/:id/correction` | accountant | `inst_issue_claim_correction`; body `{ expectedLineCount, expectedGross }`. `201`. |
| POST | `/api/accounting/installations/claims/:id/invoice` | accountant | `inst_record_claim_invoice`; body `{ expectedVersion, invoiceNumber }`. |
| POST | `/api/accounting/installations/claims/:id/delivery` | accountant | `inst_record_claim_delivery`; body `{ channel (email, whatsapp, portal, other), recipient, outcome (sent, failed), note }`. |
| POST | `/api/accounting/installations/claim-lines/:id/adjustments` | accountant | `inst_record_line_adjustment`; body `{ kind (dispute, dispute_cleared, write_off), amount (not for dispute_cleared), reason }`. |
| GET | `/api/accounting/installations/bank/imports` | accountant, admin | `inst_read_bank_imports`. |
| POST | `/api/accounting/installations/bank/imports/preview` | accountant | Raw CSV bytes (`text/csv`), at most 5 MiB and 5000 lines; query `profileId`, `fileName`. Parsed in the Worker; nothing is written. |
| POST | `/api/accounting/installations/bank/imports` | accountant | Same body; parsed, then `inst_import_bank_statement`. `400 INST_STATEMENT_INVALID` with `errors` when the file does not parse; `413 INST_STATEMENT_TOO_LARGE`. |
| POST | `/api/accounting/installations/bank/profiles` | accountant | `inst_save_bank_profile`; body `{ name, bank (alrajhi, other), mapping }`. |
| GET | `/api/accounting/installations/bank/receipts` | accountant, admin | `inst_read_open_receipts`; query `cursor`, `limit`. |
| GET | `/api/accounting/installations/bank/receipts/:id/suggestions` | accountant, admin | `inst_suggest_collection_matches`. |
| POST | `/api/accounting/installations/bank/transactions/:id/assign` | accountant | `inst_assign_bank_transaction`; body `{ customerAccountId }`. |
| POST | `/api/accounting/installations/bank/transactions/:id/allocate` | accountant | `inst_allocate_collection`; body `{ statementId, lineIds (1-500), amount }`. |
| GET | `/api/accounting/installations/settlements` | accountant, admin | `inst_read_settlement_overview`. Each `contractors` item also has `copperReadyCount` and `copperReadyTotal`: the final copper reimbursements above 0 that are in no active settlement addition. A contractor whose only money is copper is listed too. |
| GET | `/api/accounting/installations/settlements/:id` | accountant, admin | `inst_read_settlement` (a draft is computed live). Also returns `additionTotal` and `additions` (copper reimbursements, see "Zamil copper claims"); `netTotal` = pay + additions - deductions. Each line carries `pricingSource` and `manualReason`; each deduction share carries its `reason` (the deduction's reason, or the receivable's reason kind). |
| GET | `/api/accounting/installations/contractors/:id/pay` | accountant, admin | `inst_read_contractor_pay`; query `cursor`, `limit`. Also returns `copper`: the contractor's final copper reimbursements above 0 that are not yet paid, each with `claimId`, `serviceOrderId`, `orderReference`, `zamilRequestNumber`, `amount`, `finalizedAt`, `settlementId` and `status` (`ready`: in no settlement yet; `reserved`: in a reserved settlement awaiting the transfer). Unpaged. |
| POST | `/api/accounting/installations/settlements/contractors/:id/cycle` | accountant | `inst_set_settlement_cycle`; `:id` is the contractor; body `{ cycle }`. |
| POST | `/api/accounting/installations/settlements/:id/reserve` | accountant | `inst_reserve_settlement`; body `{ expectedVersion, expectedLineCount, expectedNet }`. `expectedLineCount` may be `0` (a copper-only settlement); a negative, fractional or non-number value is refused. `expectedNet` includes additions. |
| POST | `/api/accounting/installations/settlements/:id/confirm` | accountant; admin only as the system owner (`FIN_OWNER_REQUIRED` otherwise) | `inst_confirm_settlement_transfer`; body `{ expectedVersion, bankTransactionId }`. Rule 7 (four-eyes / owner threshold) applies in SQL. |
| POST | `/api/accounting/installations/settlements/:id/cancel` | accountant | `inst_cancel_settlement`; body `{ expectedVersion, reason }`. |
| POST | `/api/accounting/installations/deductions` | accountant | `inst_record_deduction`; body `{ contractorTechnicianId, serviceOrderId, amount, reason, reference }`. `201`. |
| POST | `/api/accounting/installations/deductions/:id/decision` | accountant | `inst_decide_deduction`; body `{ expectedVersion, decision (approve, dismiss), note }` (a note of 3+ characters to dismiss). |
| POST | `/api/accounting/installations/deductions/:id/adjust` | accountant | `inst_adjust_deduction`; body `{ amount, reason }`. |

### Zamil copper claims (copper A)

Source: `edge-api/src/services/copperRoutes.js`; SQL in `supabase/migrations/20261218100000_installation_copper_claims.sql` (design: `docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md`). A technician records extra copper pipe metres on one of their own Zamil orders with the receipt; the accountant submits the claim to Zamil, records Zamil's decision and finalizes who bears the cost; the final reimbursement enters the contractor's settlement as an addition, and approved claims are billed to Zamil on a separate copper invoice. Every route needs `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED`, `INSTALLATION_HTTP_ENABLED` and `INSTALLATION_COPPER_ENABLED` set to `"true"` (else `503 INSTALLATION_COPPER_DISABLED`); commands also need `FINANCE_WRITES_ENABLED` (else `503 FINANCE_WRITES_DISABLED`). `INSTALLATION_COPPER_ENABLED` is a Cloudflare secret or variable set per environment; it is not in `wrangler.toml` (a test keeps it out) and is off by default. Technician routes accept the technician role; accounting reads accept accountant and admin; accounting commands accept accountant only. Every command, including the cancels, needs an `Idempotency-Key` (UUID, else `400 AW_IDEMPOTENCY_INVALID`); the actor always comes from the session. The other commands replay on a retry with the same key. The two cancels do not: the Worker requires the header but does not pass it to SQL, so a retried cancel (for example after a lost response) returns `409 INST_VERSION_CONFLICT`, not the first result. Re-read the claim or invoice before retrying a cancel. Money is a two-decimal string.

Claim statuses: `recorded`, `submitted`, `zamil_approved`, `zamil_partial`, `zamil_rejected`, `final`, `cancelled`. Final outcomes: `approved`, `partial`, `rejected`. A claim is billable on a copper invoice when its status is `zamil_approved`, or `final` with a Zamil approved amount above 0, and it is not on an active invoice line. A `zamil_partial` claim is not billable: it stays open so the accountant can appeal (resubmit) it; it is billed after Zamil approves it on appeal or after it is finalized. A billed claim cannot be resubmitted.

| Method | Path | Roles | Contract |
|---|---|---|---|
| POST | `/api/technician/orders/:orderId/copper-claims` | technician | `multipart/form-data`: `file` (JPEG, PNG, WebP or PDF), `meters` (`NNN.NN`, above 0 and at most 500), `receiptAmount`, optional `note` (500 characters); needs an `Idempotency-Key`; body limit 11 MiB. `orderId` may carry the `ORD-` prefix. Fields and file are validated, then `inst_copper_record_preflight` checks the order (read-only) before the receipt is stored in R2 and attached (purpose `copper_receipt`); then `inst_record_copper_claim`. `201`; a replay returns `200`. A refused order stores nothing; a cancelled order is `409 INST_COPPER_ORDER_CLOSED`. Rate limit `customerUpload`. |
| GET | `/api/technician/copper-claims` | technician | `inst_read_technician_copper_claims`: only the caller's own claims; query `orderId`. No receipt file, contractor or Zamil amounts. |
| POST | `/api/technician/copper-claims/:id/cancel` | technician | `inst_cancel_copper_claim`; body `{ expectedVersion, reason }` (reason 3-500 characters). Only while the claim is `recorded` (else `409 INST_COPPER_STATE`). |
| GET | `/api/accounting/installations/copper-claims` | accountant, admin | `inst_read_copper_claims`; query `status` (a claim status or `open`), `contractorId`, `orderId`, `billable`, `billed` (`true` or `false`), `cursor`, `limit` (1-100). Returns `{ items, nextCursor }`. |
| GET | `/api/accounting/installations/copper-claims/:id` | accountant, admin | `inst_read_copper_claim`: the claim, `receiptFileId`, note, `settlementId` and `events[]`. The storage path is never returned. |
| GET | `/api/accounting/installations/copper-claims/:id/receipt` | accountant, admin | Streams the receipt (only a `copper_receipt` file) with the same safe headers as the finance file view. `404 FIN_FILE_NOT_FOUND`. |
| POST | `/api/accounting/installations/copper-claims/:id/cancel` | accountant | `inst_cancel_copper_claim`; body `{ expectedVersion, reason }`. Only while the claim is `recorded` (else `409 INST_COPPER_STATE`); a later claim closes through finalize. |
| POST | `/api/accounting/installations/copper-claims/:id/submit` | accountant | `inst_submit_copper_claim`; body `{ expectedVersion, zamilRequestNumber }` (1-60 characters). Also resubmits a `zamil_partial` or `zamil_rejected` claim. |
| POST | `/api/accounting/installations/copper-claims/:id/decision` | accountant | `inst_record_copper_decision`; body `{ expectedVersion, decision (approved, partial, rejected), approvedAmount, note }`. `approvedAmount` is required for `approved` (at least the receipt amount) and `partial` (below it), and must be absent for `rejected`. |
| POST | `/api/accounting/installations/copper-claims/:id/finalize` | accountant | `inst_finalize_copper_claim`; body `{ expectedVersion, choice (receipt, approved, company, technician), reason }`. `zamil_approved` takes `receipt`; `zamil_partial` takes `receipt` (company bears the gap) or `approved` (technician bears it) with a reason of 3+ characters; `zamil_rejected` takes `company` (reimbursed in full) or `technician` (reimbursed 0) with a reason of 3+ characters. Any other pair is `400 INST_PAYLOAD_INVALID`. |
| GET | `/api/accounting/installations/copper-invoices` | accountant, admin | `inst_read_copper_invoices`; query `cursor`, `limit`. |
| GET | `/api/accounting/installations/copper-invoices/:id` | accountant, admin | `inst_read_copper_invoice`, with its lines. |
| POST | `/api/accounting/installations/copper-invoices` | accountant | `inst_create_copper_invoice`; body `{ claimIds (1-200 unique positive numbers), expectedNet }`. All claims must be billable (see above; otherwise `400 INST_PAYLOAD_INVALID`, or `409 INST_COPPER_BILLED` for a claim already on an active line) and of one customer account. VAT per line uses `installation_settings.vat_rate`. `201`. |
| POST | `/api/accounting/installations/copper-invoices/:id/invoice-number` | accountant | `inst_record_copper_invoice_number`; body `{ expectedVersion, invoiceNumber }` (1-60 characters); a draft becomes issued. |
| POST | `/api/accounting/installations/copper-invoices/:id/cancel` | accountant | `inst_cancel_copper_invoice`; body `{ expectedVersion, reason }`. Drafts only; frees the claims. |

Status codes: `INST_COPPER_NOT_FOUND` and `INST_COPPER_INVOICE_NOT_FOUND` are `404`; `INST_COPPER_NOT_YOURS` (the order is not the technician's) is `403`; `INST_COPPER_NOT_ZAMIL`, `INST_COPPER_NO_CONTRACTOR` and `INST_COPPER_NO_ACCOUNT` (the order cannot carry a claim) are `409`, as are the `PT409` codes `INST_COPPER_ORDER_CLOSED` (the order is cancelled), `INST_VERSION_CONFLICT`, `INST_COPPER_STATE` (wrong status for the action), `INST_COPPER_FINAL`, `INST_COPPER_BILLED` (the claim is on an active invoice line), `INST_COPPER_CHANGED` (the computed invoice net differs from `expectedNet`), `INST_COPPER_INVOICE_STATE` and `INST_INVOICE_DUPLICATE`. `INST_PAYLOAD_INVALID` is `400`. The role check raises `AW_ACTOR_INVALID` (`403`).

Settlements: a settlement may now have zero pay lines (copper-only). `POST .../settlements/:id/reserve` accepts `expectedLineCount` `0`; a settlement with no lines and no additions is still `409 INST_SETTLEMENT_EMPTY`. Its net is pay + additions - deductions, and `GET .../summary` `paid` and the settlement `netTotal` therefore include copper. Only a `final` claim with a reimbursement above 0, finalized on or before the period end, becomes an addition; cancelling the settlement releases it.

File storage: `fin_attach_file` lets a technician attach a `copper_receipt` (it still allows `refund_proof` for technician and accountant; every other purpose stays accountant-only).

### Daftra client matching (D1)

Source: `edge-api/src/services/daftraRoutes.js`, `daftraClients.js` and `daftraClientSync.js`; SQL in `supabase/migrations/20261217100000_daftra_client_sync.sql`; design in `docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md`. Every route needs `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED` and `DAFTRA_SYNC_ENABLED` set to `"true"` (else `503 DAFTRA_DISABLED`); commands also need `FINANCE_WRITES_ENABLED`. The Worker secret `DAFTRA_API_KEY` and the variable `DAFTRA_SUBDOMAIN` hold the Daftra connection; none of the three is in `wrangler.toml`. D1 only reads Daftra (`GET /api2/clients.json`); nothing here writes to Daftra. Reads accept accountant and admin; commands accept accountant only and need an `Idempotency-Key` (UUID). A scheduled pull runs on the monitoring-alert cron once in each 6-hour Riyadh window (00:00, 06:00, 12:00, 18:00).

| Method | Path | Roles | Contract |
|---|---|---|---|
| GET | `/api/accounting/daftra/status` | accountant, admin | `daftra_read_status`: the last run, the last complete pull time and a count per list; `configured` says whether the Daftra key and subdomain are set. |
| GET | `/api/accounting/daftra/matches` | accountant, admin | `daftra_read_queue`; query `list` (`suggested` default, `needs_review`, `linked`, `conflict`, `unmatched`, `missing`), `cursor`, `limit` (1-100, default 50). |
| POST | `/api/accounting/daftra/matches/:id/decision` | accountant | `daftra_decide_link`; body `{ expectedVersion, decision (confirm, reject, unlink, accept), reason }` (reason 3-500 characters, except for `confirm`). `409 DAFTRA_LINK_TAKEN` when either side is already linked. |
| POST | `/api/accounting/daftra/clients/:id/account` | accountant | `daftra_create_account`; `:id` is the Daftra client; body `{ payload }` (the customer-account payload, `kind` must be `company`). Creates the RentIT account and links it. `201`. |
| POST | `/api/accounting/daftra/pull` | accountant | `daftra_start_pull` now, then reads Daftra in the background. `202 { runId, status: "running" }`; `409 DAFTRA_PULL_RUNNING` or `DAFTRA_PULL_TOO_SOON` (5 minutes after the last manual run); `503 DAFTRA_NOT_CONFIGURED`. |

### Billing identity of a company account

Source: `edge-api/src/services/customerIdentityRoutes.js` (uses `customerIdentity.js` and `daftraClients.js`); SQL in `supabase/migrations/20261219100000_customer_billing_identity.sql`. The routes need `AW_V2_HTTP_ENABLED` and `FINANCE_HTTP_ENABLED` (area `finance`). Every step that contacts Daftra (preview, approve and retry with a `daftraClientId` or `acceptCurrentDaftra`) also needs `DAFTRA_SYNC_ENABLED` exactly `"true"` and the Daftra key and subdomain; otherwise it answers `503 DAFTRA_DISABLED` (`503 DAFTRA_NOT_CONFIGURED` when sync is on but the key is missing) before any Daftra call. A preview with no Daftra client still works with sync off, and `daftraConfigured` is false then. Approve and retry also need `FINANCE_WRITES_ENABLED` and an `Idempotency-Key` (UUID). JSON bodies are limited to 16 KiB. Nothing here writes to Daftra: the Worker only sends `GET` to Daftra to preview and to compare; writes run only from the outbox runner behind the `DAFTRA_WRITES_ENABLED` secret, and only for the accounts named in the `DAFTRA_WRITE_ACCOUNT_IDS` secret.

| Method | Path | Roles | Contract |
|---|---|---|---|
| GET | `/api/accounting/customer-accounts/:id/identity` | accountant, admin | `cust_read_identity` (account, state, current and past versions, linked Daftra sources, last outbox rows) plus `daftraConfigured`. |
| POST | `/api/accounting/customer-accounts/:id/identity/preview` | accountant | Body `{ identity, invoiceBranchId?, daftraClientId?, duplicateDaftraClientIds?, sourceKeys? }`. Returns `{ fieldErrors, identity, rentit: { changes }, daftra, duplicates }`. Field errors answer `200` with `fieldErrors` set and no Daftra call. When `daftraClientId` is given (it must be this account's linked primary) the Worker reads the live Daftra record and returns `daftra: { clientId, before, after, changes, previewToken }`; `previewToken` is the SHA-256 of the cleaned `before`. |
| POST | `/api/accounting/customer-accounts/:id/identity/approve` | accountant | Body `{ identity, invoiceBranchId, daftraClientId, duplicateDaftraClientIds, sourceKeys, evidenceFileId, reason, expectedVersion, previewToken }`. Re-reads Daftra and refuses with `409 DAFTRA_CHANGED_SINCE_PREVIEW` when the record no longer matches `previewToken`; then calls `cust_approve_identity` once. Returns the `cust_read_identity` JSON plus `replayed`. |
| POST | `/api/accounting/customer-accounts/:id/identity/outbox/:outboxId/retry` | accountant | Body `{ expectedVersion, acceptCurrentDaftra }`. With `acceptCurrentDaftra` the Worker reads Daftra and passes the record as the new baseline. Calls `daftra_outbox_retry`; returns the outbox row. |

Errors: `422 FIN_IDENTITY_INVALID`, `FIN_EVIDENCE_INVALID`, `FIN_BRANCH_INVALID`, `AW_REASON_REQUIRED`, `DAFTRA_DUPLICATE_INVALID`, `DAFTRA_BEFORE_REQUIRED`; `409 FIN_NOT_COMPANY`, `FIN_SOURCE_KEY_TAKEN`, `FIN_CUSTOMER_ACCOUNT_EXISTS`, `AW_VERSION_CONFLICT`, `DAFTRA_NOT_LINKED`, `DAFTRA_WRITE_IN_PROGRESS`, `DAFTRA_CHANGED_SINCE_PREVIEW`, `DAFTRA_OUTBOX_NOT_RETRYABLE`, `DAFTRA_OUTBOX_NOT_SENDING`, `DAFTRA_CLIENT_GONE`; `404 DAFTRA_OUTBOX_NOT_FOUND`, `FIN_ACCOUNT_NOT_FOUND`; `503 DAFTRA_DISABLED`, `DAFTRA_NOT_CONFIGURED`, `DAFTRA_UNREACHABLE`. The evidence file is uploaded with the finance file purpose `identity_evidence`.

### Customer-paid installation orders (2027-01-01)

Source: `edge-api/src/services/customerPaidOrdersService.js` (error codes and input shape in `customerPaidOrdersInput.js`), store `customerPaidOrders` in `edge-api/src/db/supabaseAdapter.js`; SQL in `supabase/migrations/20270102101000_customer_paid_orders_commands.sql`; design in `docs/superpowers/specs/2027-01-01-customer-paid-installation-orders-design.md`.

- Flag: every route answers `404 CPO_DISABLED` unless `CUSTOMER_PAID_ORDERS_HTTP_ENABLED` is exactly `"true"`, except `GET /api/customer-paid-orders/status`, which answers `{ enabled }` either way. The flag is `"false"` in the default `[vars]` (Production) and `"true"` in `[env.staging.vars]`.
- Roles: writes need `customer_service`, `operations_manager` or `admin`; `status` and the read also admit `accountant`. Technicians are refused.
- Every write needs an `Idempotency-Key` header (a UUID) and a JSON body of at most 16 KiB. Money and quantities are strings. A new order answers `201`, a replay `200`.
- Errors are `{ code, message }` with an Arabic message: invalid input `422`, state conflict `409`, `CPO_ORDER_NOT_FOUND` `404`, `AW_ACTOR_INVALID` `403`, lock timeout or deadlock `409 CPO_BUSY`.

| Method | Path | Call and result |
|---|---|---|
| GET | `/api/customer-paid-orders/status` | `{ enabled }`. |
| POST | `/api/customer-paid-orders` | `cpo_create_order`. Body `{ sourceOrderId?, buyerKind? ("individual"), customer: { name, phone, secondaryPhone?, city, district, address, mapLink? }, preferredDate, lines: 1-20 of { catalogItemId, quantity, discountRequested?, discountReason? } or { customLabel, quantity, unitPrice, reason } }`. A `sourceOrderId` must name a delivery-only order (the rule of `isDeliveryOnlyTaskOrder`), else `422 CPO_SOURCE_NOT_ELIGIBLE`; the database also refuses an uncompleted or paid source (`409`). |
| GET | `/api/customer-paid-orders?sourceOrderId=<id>` | `cpo_list_by_source`: `{ orders: [{ orderId, orderNumber, status, preferredDate, requestStatus, paymentCleared, totals }] }`, the paid orders of that source order, newest first. Read roles; a missing or bad id is `422 CPO_PAYLOAD_INVALID`. |
| GET | `/api/customer-paid-orders/:id` | `cpo_read_order`: `{ order, source, request, lines, totals, needsPricing, customLineProposals, paymentCleared, invoice }`. `invoice` is `{ number, issueDate }` of the request's external invoice, else `null` (none recorded, or fully credited). |
| POST | `/api/customer-paid-orders/:id/submit` | `cpo_submit_for_payment`, body `{}`: the additional works request. |
| POST | `/api/customer-paid-orders/:id/cancel` | `cpo_cancel_order`, body `{ reason }`; before submit only. |
| POST | `/api/customer-paid-orders/:id/confirm-price` | `cpo_confirm_customer_price`, body `{ expectedVersion }`: the customer accepted the accountant's price. |

Effects on other routes:

- Completing a paid order before payment, from any order route, answers `409 CPO_PAYMENT_REQUIRED`; changing its technician after submit answers `409 CPO_REASSIGN_AFTER_SUBMIT`; canceling it while its payment request is current answers `409 CPO_ALREADY_SUBMITTED` (cancel the payment request first). Automatic assignment and unassignment skip such orders and report them.
- `customer_paid` is written only by `cpo_create_order`: the manual order create and update routes answer `422 CPO_SOURCE_RESERVED`, and an imported row that carries it is skipped.
- A technician's additional works submit on a paid order answers `409 CPO_QUOTE_REQUEST_ONLY` (extras go as an increase on the paid request).
- The installation accounting `reason` filter accepts `AWAITING_EXECUTION_REVIEW`.

### Work projects, foundation (plan 1, 2026-12-31)

Source: `edge-api/src/services/workProjectsService.js` (input shape in `workProjectsInput.js`, workbook preview in `workSiteImport.js`), store `workProjects` in `edge-api/src/db/supabaseAdapter.js`; SQL in `supabase/migrations/20261231120000_work_projects_foundation.sql` and `20261231121000_work_projects_site_commands.sql`; design in `docs/superpowers/specs/2026-12-31-installation-projects-module-design.md`. Screens: `frontend/src/pages/workProjects/` under `/admin/work-projects` and `/operations-manager/work-projects`, client `frontend/src/services/workProjectsApi.js`.

- Flag: every route answers `503 WORK_DISABLED` unless `WORK_PROJECTS_HTTP_ENABLED` is exactly `"true"`, except `GET /api/work-projects/status`, which answers `{ enabled }` either way. In `edge-api/wrangler.toml` the flag is `"false"` in the default `[vars]` (Production) and `"true"` in `[env.staging.vars]`.
- Roles: `admin` or `operations_manager`; any other role gets `403 WORK_ACTOR_INVALID`. Each database function checks again that the actor is an active user with one of these roles. The one exception is the readiness write of plan 2, which also admits a technician manager with an active team in the project (below).
- Bodies: JSON writes need `Content-Type: application/json` (else `415 WORK_CONTENT_TYPE_REQUIRED`) and at most 1 MiB (else `413 WORK_PAYLOAD_TOO_LARGE`). Unknown keys, wrong types and malformed JSON are `400 WORK_INPUT_INVALID`. Arabic-Indic digits in quantities, coordinates, phones and site codes are read as 0-9.
- Idempotency: every write body carries `clientRequestId` (8-100 of `A-Za-z0-9_-`, required). The same id with the same actor, command and arguments returns the first result and writes nothing; the same id with a different body is `409 WORK_REQUEST_CONFLICT`. A failed command stores nothing and can be retried with the same id.
- Ids in paths are 1-18 digits; an id past JavaScript's safe integer range is `404 WORK_NOT_FOUND`.
- Errors are `{ code, message }`. A database code maps to: `400 WORK_INPUT_INVALID`, `403 WORK_ACTOR_INVALID`, `404 WORK_NOT_FOUND`, `409 WORK_SITE_CODE_TAKEN`, `WORK_QTY_BELOW_INSTALLED`, `WORK_SITE_NOT_OPEN`, `WORK_PROJECT_NOT_ACTIVE`, `WORK_REQUEST_CONFLICT`, `WORK_TEAM_EXISTS`, `WORK_DELIVERY_STATUS_INVALID`. Any other failure is logged and answered `503 WORK_UNAVAILABLE`. When the database adds an Arabic detail (for example the number of unfinished sites on complete), it is the `message`.
- Phones: contacts send `phoneDisplay` (the number as typed) and/or `phoneE164`; the typed text wins. The Worker stores E.164: Saudi `05XXXXXXXX`, `5XXXXXXXX`, `01XXXXXXXX`, `1XXXXXXXX` (a landline Excel stored without its 0) and `966` + 9 digits become `+9665XXXXXXXX` / `+9661XXXXXXXX`; other countries need a `+` or `00` prefix (8-15 digits, not starting with 0).

| Method | Path | Contract |
|---|---|---|
| GET | `/api/work-projects/status` | `{ enabled }`. Needs the role but not the flag. |
| GET | `/api/work-projects` | `read_work_projects`: `{ projects: [{ id, name, status, startDate, targetDate, siteCount, plannedUnits, installedUnits }] }`, newest first. |
| POST | `/api/work-projects` | `create_work_project`. Body `{ name (1-200), customerAccountId?, startDate?, targetDate? (YYYY-MM-DD, target not before start), areas: [1-200 names, 1-120 characters, no repeats], clientRequestId }`. Seeds equipment types `split` («سبليت», capacity 4) and `window` («شباك», capacity 7). `201 { project }` (with `areas` and `equipmentTypes`). |
| GET | `/api/work-projects/:projectId` | `read_work_project`: `{ project (with readinessMandatory), areas, equipmentTypes, totals: { sites, openSites, plannedUnits, installedUnits } }`. Planned units leave out cancelled sites and cancelled quantities. |
| POST | `/api/work-projects/:projectId/cancel` | `cancel_work_project`. Body `{ reason (1-500), clientRequestId }`. Every open site is cancelled, or closed when it has installs; `{ project, cancelledSites, closedSites }`. `409 WORK_PROJECT_NOT_ACTIVE` unless the project is active. |
| POST | `/api/work-projects/:projectId/complete` | `complete_work_project`. Body `{ clientRequestId }`. `409 WORK_PROJECT_NOT_ACTIVE` while a site is not installed, cancelled or closed (message `مواقع غير مكتملة: N`). `{ project }`. |
| POST | `/api/work-projects/:projectId/areas` | `add_work_areas`. Body `{ names, clientRequestId }` (same rules as `areas`; a name already in the project is `400`). `201 { areas }`; `409 WORK_PROJECT_NOT_ACTIVE` unless the project is active. |
| GET | `/api/work-projects/:projectId/sites` | `read_work_sites`: `{ sites: [{ id, siteCode, name, siteType, areaId, lifecycle, status, lines, latitude, longitude, version, readiness: { ready, blocked, missing, unchecked, override } }] }`; `override` is the reason text or null. |
| POST | `/api/work-projects/:projectId/sites` | `add_work_sites`, all or nothing. Body `{ sites: [1-500 sites], source (manual, excel, local_export), clientRequestId }`. A site is `{ areaId, siteType (school, building, other), siteCode?, name, address?, latitude?, longitude? (together), locationPrecision? (exact, approximate, unknown; default unknown), workWindow?, notes?, contacts? (up to 20 of { roleLabel, name?, phoneDisplay?, phoneE164? }), lines: [{ equipmentTypeCode, plannedQty (0-999999) }] }` with at least one quantity above 0. A blank `siteCode` gets the project's next system code (from 90001). `201 { created: [{ id, siteCode, name }], count }`; `409 WORK_SITE_CODE_TAKEN`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| POST | `/api/work-projects/:projectId/site-imports/preview` | Reads only. `multipart/form-data` with one field `file` (one sheet, else `400`; at most 5 MiB and 5000 non-empty rows, else `413`; request limit 6 MiB). Returns `{ rows: [{ rowNumber, site, errors, warnings, duplicateOf }], totals: { rows, valid, withErrors, duplicates, units }, format: "excel" | "local_export", columns: { used, ignored } }`; `site` is null for a row with errors. Headers are matched after the same normalization as site names (أ/إ/آ, ة/ه, spaces, `_`, case), so «إسم المدرسه» and `School_Code` are found; `columns` lists the sheet's headers as written, those it reads and those whose data it drops. Warnings: same name in the same area, another open site within 150 m, coordinates outside latitude 16-33 / longitude 34-56, and «الرقم غير صالح ولم يُحفظ» for a phone that is not valid (the contact is kept without a number). The client commits the rows it keeps through `POST .../sites`, rows with their own site code first, so a system code given to an earlier chunk cannot take a code a later chunk brings. `415` without multipart. |
| GET | `/api/work-sites/:siteId` | `read_work_site`: `{ site (with status), contacts, lines: [{ code, plannedQty, cancelledQty, installedQty, deliveredQty }], readiness, deliveries, events }` (`readiness` and `deliveries` as in plan 2 below); `events` are the last 200 history rows, newest first (`id, action, before, after, reason, actorUserId, actorName, createdAt`). |
| PATCH | `/api/work-sites/:siteId` | `update_work_site`. Body `{ expectedVersion, changes, clientRequestId }`; `changes` holds any of the site fields except `lines` (latitude and longitude together; `siteCode` cannot be blank; `contacts` replaces the list). `409 WORK_REQUEST_CONFLICT` when `expectedVersion` is not the stored version; `409 WORK_SITE_CODE_TAKEN` when another site of the project has the code; `409 WORK_PROJECT_NOT_ACTIVE` for area, type, code or name when the project is completed or cancelled, and `409 WORK_SITE_NOT_OPEN` for them on a cancelled or closed site; contacts, address, coordinates, precision, work window and notes can still be edited in both cases. `expectedVersion` is 1 to 2147483647. `{ site }`. |
| POST | `/api/work-sites/:siteId/lines` | `set_work_site_line`. Body `{ expectedVersion (1-2147483647), equipmentTypeCode, plannedQty (0-999999), reason (1-500), clientRequestId }`. `409 WORK_REQUEST_CONFLICT` when `expectedVersion` is not the stored version, so a quantity is never saved over a change the client has not seen; the result's `siteVersion` is the version for the next command. `409 WORK_QTY_BELOW_INSTALLED` below the installed quantity (equal is allowed), `409 WORK_SITE_NOT_OPEN`. `{ line, siteVersion }`. |
| POST | `/api/work-sites/:siteId/cancel` | `cancel_work_site`. Body `{ reason (1-500), clientRequestId }`. With no installs the site is cancelled; with installs it is closed and the remaining quantity is cancelled. `{ site, outcome: "cancelled" | "closed" }`; `409 WORK_SITE_NOT_OPEN` unless open. |
| POST | `/api/work-sites/:siteId/restore` | `restore_work_site`. Body `{ reason (1-500), clientRequestId }`. Only a cancelled site reopens; a closed site is `409 WORK_SITE_NOT_OPEN`, an open one `400`. `{ site }`. |

Setting a line, cancelling and restoring a site need its project to be active (`409 WORK_PROJECT_NOT_ACTIVE`); `PATCH /api/work-sites/:siteId` needs it only for area, type, code and name.

### Work projects, readiness, teams and deliveries (plan 2, 2027-01-01)

Same flag, body, idempotency and error rules as plan 1 above. SQL in `supabase/migrations/20270101120000_work_projects_readiness_teams_deliveries.sql` and `20270101121000_work_projects_readiness_commands.sql`.

- Codes added: `409 WORK_TEAM_EXISTS` (the project already has a team of that manager, active or not) and `409 WORK_DELIVERY_STATUS_INVALID` (a delivery status move that is not allowed).
- Technician-manager exception: `POST /api/work-projects/:projectId/readiness` also admits the `technician` role. The database accepts it only from an active user who is a technician manager (`team_role = 'manager'`, under no other manager, not `inactive`) with an active team in that project; any other technician is `403 WORK_ACTOR_INVALID`. It is checked on every call, so deactivating the team stops the next write. Technicians reach no other route here, the override included.
- Readiness conditions, in this order: `access_confirmed`, `install_date_agreed`, `ac_delivered`, `qty_available`, `location_understood`, `removal_permitted`, `materials_available`, `no_blocking_issue`. States: `not_checked`, `ok`, `missing`, `n_a`. `ac_delivered` is derived from deliveries and `no_blocking_issue` is always `ok`; neither can be written. A site is `ready` when every mandatory condition is `ok` or `n_a`, or it has an override; `blocked` when a mandatory condition is `missing` and there is no override. A new or existing project's mandatory set is `access_confirmed`, `install_date_agreed`, `ac_delivered`, `qty_available`, `no_blocking_issue`.
- Site `status` order: `cancelled`/`closed`, `installed`, `in_progress`, `ready`, `new` (plan 3 adds `planned`, below).
- The full `readiness` object (site read and override results) is `{ conditions: [{ key, state, source: "manual" | "derived", mandatory, note, setAt, setByName }], ready, blocked, missing, unchecked, override: { reason, byName, at } | null }`; `missing` and `unchecked` list mandatory keys.
- Team: `{ id, projectId, managerTechnicianId, managerName, managerPhone, active, version, deactivateReason, capacities: [{ code, labelAr, dailyCapacity, isOverride }], members: [{ id, name }], otherProjects: [{ id, name }] }`. Members are read live.
- Delivery: `{ id, siteId, siteCode, siteName, code, labelAr, qty, receivedQty, plannedDate, deliveredAt, status, vehicle, driver, referenceNumber, receivingPerson, note, statusReason, version, updatedAt }`. Statuses: `scheduled`, `in_transit`, `delivered`, `partial`, `problem`, `cancelled`. Lists are newest planned date first (no date first), at most 2000.

| Method | Path | Contract |
|---|---|---|
| POST | `/api/work-projects/:projectId/readiness` | `set_work_site_readiness`, all or nothing. Body `{ siteIds (1-500 distinct ids), conditions: { <manual key>: <state> } (1-6), note? (up to 500), clientRequestId }`. Per condition, last writer wins; no version. `{ sites: [{ id, status, ready, blocked }] }` (a summary; read a site for its conditions). A site of another project is `400`; `409 WORK_SITE_NOT_OPEN`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| POST | `/api/work-sites/:siteId/readiness-override` | `set_work_site_readiness_override`. Body `{ reason, clientRequestId }`. `reason` must always be present: a string of 1-500 characters sets or replaces the override, `null` clears it (`400` when there is none). `{ site, readiness }`; `409 WORK_SITE_NOT_OPEN`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| PATCH | `/api/work-projects/:projectId/settings` | `update_work_project_settings`. Body `{ expectedVersion, readinessMandatory?, capacities?, clientRequestId }`; at least one of `readinessMandatory` (a list of condition keys without repeats, may be empty) and `capacities` (`{ <equipment code>: 1-100 }`, the default daily capacity) is required. `expectedVersion` is the project's `version`, which goes up on every save; stale is `409 WORK_REQUEST_CONFLICT`. `{ project (with readinessMandatory), equipmentTypes }`; `409 WORK_PROJECT_NOT_ACTIVE`. |
| GET | `/api/work-projects/:projectId/teams` | `read_work_teams`: `{ teams }`. |
| GET | `/api/work-projects/:projectId/team-candidates` | `read_work_team_candidates`: every valid technician manager, `{ managers: [{ technicianId, name, zone, memberCount, inProject }] }`. |
| POST | `/api/work-projects/:projectId/teams` | `add_work_team`. Body `{ managerTechnicianId, capacities? ({ <code>: 1-100 }), clientRequestId }`. `201 { team }`; `400` for an invalid manager, `409 WORK_TEAM_EXISTS`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| PATCH | `/api/work-teams/:teamId` | `update_work_team`. Body `{ expectedVersion, capacities, clientRequestId }`; `capacities` is required, and a `null` value removes that override. `{ team }`; `409 WORK_REQUEST_CONFLICT`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| POST | `/api/work-teams/:teamId/active` | `set_work_team_active`. Body `{ expectedVersion, active, reason?, clientRequestId }`; `reason` (1-500) is required when `active` is false. The state the team already has is `400`. `{ team }`; `409 WORK_REQUEST_CONFLICT`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| GET | `/api/work-projects/:projectId/deliveries` | `read_work_deliveries`, optional `?status=` (a delivery status, else `400`): `{ deliveries, counts }`; `counts` is per status over the whole project. |
| POST | `/api/work-sites/:siteId/deliveries` | `add_work_delivery`. The body is flat, with no wrapper: `{ equipmentTypeCode, qty (1-10000), status? (default scheduled; not cancelled), plannedDate?, receivedQty?, deliveredAt?, vehicle? (60), driver? (120), referenceNumber? (60), receivingPerson? (120), note? (1000), reason? (500), clientRequestId }`. `delivered` needs `receivedQty` equal to `qty` and `deliveredAt`; `partial` needs `receivedQty` from 1 to `qty - 1` and `deliveredAt`; `problem` needs `reason`; other statuses take neither `receivedQty` nor `deliveredAt`. `deliveredAt` is an ISO time with `Z` or an offset. `201 { delivery, warnings }`; `warnings` is `["over_need"]` when `qty` is more than the remaining need: planned less cancelled, less what the other deliveries received (delivered, partial) and less what they committed and not yet received (scheduled, in_transit, problem). Saved anyway; a warning only (owner decision 2027-01-02). `409 WORK_SITE_NOT_OPEN`, `409 WORK_PROJECT_NOT_ACTIVE`. |
| PATCH | `/api/work-deliveries/:deliveryId` | `update_work_delivery`. Body `{ expectedVersion, changes, clientRequestId }`; `changes` holds any add field except `equipmentTypeCode`, and `null` clears an optional one. `qty` cannot change once `delivered` or `partial`. From `scheduled`, `in_transit` or `problem` to any other status; from `delivered` or `partial` only to `cancelled`; `cancelled` is final (`409 WORK_DELIVERY_STATUS_INVALID`). A move to `problem` or `cancelled` needs `reason`; leaving `delivered`/`partial` clears `receivedQty` and `deliveredAt`. `{ delivery, warnings }`; `409 WORK_REQUEST_CONFLICT`, `409 WORK_SITE_NOT_OPEN`, `409 WORK_PROJECT_NOT_ACTIVE`. |

### Work projects, planning board (plan 3, 2027-01-02)

Same flag, body, idempotency and error rules as plan 1 above. Logic in `workProjectsService.js`, `workProjectsInput.js` and the pure suggestion `workPlanSuggest.js`; SQL in `supabase/migrations/20270103120000_work_plan_items.sql` and `20270103121000_work_plan_commands.sql`. Screen: `WorkPlanBoard.jsx` («لوحة التخطيط», `.../work-projects/:projectId/plan`).

- Roles: `admin` or `operations_manager` only; the technician-manager exception of plan 2 does not apply.
- Codes added: `409 WORK_PLAN_QTY_EXCEEDED` (more than is left to plan), `409 WORK_PLAN_STATUS_INVALID` (the item's status does not allow the command; also moving or withdrawing a past approved item) and `409 WORK_TEAM_HAS_PLAN` (deactivating a team that has draft or approved items dated today or later; `POST /api/work-teams/:teamId/active`).
- Statuses: `draft` to `approved` (approve) or `withdrawn` (discard, no reason, no notice); `approved` to `withdrawn` (reason 1-500, notice); `withdrawn` is final. Only drafts are edited in place; an approved item is moved.
- Dates: "today" is the project's day in its `timezone`. New or changed items are dated today to today + 180 (else `400`). The team must be active and in the project (`400`), the site open (`409 WORK_SITE_NOT_OPEN`) and the project active (`409 WORK_PROJECT_NOT_ACTIVE`).
- Plannable quantity per site and type: planned - cancelled - installed - the quantity of draft and approved items dated today or later, never below 0. Approval re-checks approved future items plus the ones it approves.
- Item: `{ id, siteId, siteCode, siteName, teamId, managerName, code, labelAr, workDate, qty, status, source: "manual" | "suggested", version, part: { no, count } | null, warnings, replacesItemId, withdrawReason }`. `part` is derived when a site has two or more non-withdrawn items.
- Warnings are codes and never block; they are computed for non-withdrawn items dated today or later: `over_capacity` (the manager's load that day is more than one team-day, counting approved items of every active project and this project's drafts), `not_ready`, `blocked`, `over_remaining` (approved future items exceed what is left).
- Notifications (kind `work_plan`, to the technician manager's user when active; a manager without a login gets none and the write still succeeds): approve sends one «خطة عمل جديدة» per team, body `<project>: <n> مهمة من <first date> إلى <last date>`; withdrawing an approved item sends «سحب مهمة», body `<project>: <site> يوم <date> — <reason>`; a move within the team sends «تعديل مهمة», body `<project>: <site> من <old date> إلى <new date> — <reason>` (`يوم <date>` when only the quantity changed), to another team «سحب مهمة» to the old manager and «خطة عمل جديدة» to the new one.
- Site `status` order is now `cancelled`/`closed`, `installed`, `in_progress`, `planned` (an approved item dated today or later), `ready`, `new`. Sites in `read_work_sites` and `read_work_site` also carry `plan: { approvedFuture, nextDate }`, and the site read carries `planItems` (non-withdrawn items).
- Cancelling or closing a site (also through project cancel) withdraws its drafts and its approved items dated today or later with «إلغاء الموقع: <reason>», one notice per affected team. Past items stay; restore brings nothing back.

| Method | Path | Contract |
|---|---|---|
| GET | `/api/work-projects/:projectId/plan` | `read_work_plan`, optional `?from=YYYY-MM-DD` (default today) and `?days=` (1-14, default 7). `{ today, days, teams: [{ id, managerName, active, capacities: [{ code, labelAr, dailyCapacity }], days: { <date>: { load, otherProjectsLoad, items } } }], unplanned: [{ siteId, siteCode, siteName, areaId, areaName, latitude, longitude, workWindow, readiness: { ready, blocked, missing, override }, lines: [{ code, labelAr, unplanned }] }], counts: { draft, approved } }`; `override` is a boolean here, `load` is in team-days. |
| POST | `/api/work-projects/:projectId/plan/items` | `create_work_plan_item`. Body `{ siteId, teamId, equipmentTypeCode, workDate, qty (1-10000), clientRequestId }`, all required. `201 { item }` (a draft); `409 WORK_PLAN_QTY_EXCEEDED`. |
| PATCH | `/api/work-plan-items/:itemId` | `update_work_plan_item`, drafts only. Body `{ expectedVersion, changes: { teamId?, workDate?, qty? } (at least one), clientRequestId }`. `{ item }`; `409 WORK_REQUEST_CONFLICT` on a stale version, `409 WORK_PLAN_STATUS_INVALID`, `409 WORK_PLAN_QTY_EXCEEDED`. |
| POST | `/api/work-plan-items/:itemId/move` | `move_work_plan_item`, approved items only. Body as `PATCH` plus `reason` (1-500, required); changes that change nothing are `400`. The old item is withdrawn and a new approved one replaces it: `{ item, withdrawn }`. Same `409` codes as `PATCH`. |
| POST | `/api/work-plan-items/:itemId/withdraw` | `withdraw_work_plan_item`. Body `{ expectedVersion, reason? (1-500; required for an approved item), clientRequestId }`. `{ item }`; `409 WORK_REQUEST_CONFLICT`, `409 WORK_PLAN_STATUS_INVALID`. |
| POST | `/api/work-projects/:projectId/plan/approve` | `approve_work_plan`, all or nothing. Body `{ itemIds (1-500 drafts), clientRequestId }` or `{ from, to (1-31 days), clientRequestId }` (every draft of the range from today). `{ items, warnings: { <item id>: [codes] }, notified }`; `409 WORK_PLAN_QTY_EXCEEDED`, `409 WORK_PLAN_STATUS_INVALID`, `409 WORK_SITE_NOT_OPEN`, `400` for an item of an inactive team or a past date. |
| POST | `/api/work-projects/:projectId/plan/suggest` | Body `{ fromDate (today or later), days? (1-14, default 7), includeFriday? (default false), clientRequestId }`. Writes drafts only (`source: "suggested"`): earlier suggested drafts of the range are withdrawn first; manual drafts and approved items stay and count toward load and quantity. Fridays are skipped unless `includeFriday`. Blocked sites are left out, ready sites come first, sites within 10 km of a day's first site are grouped, the site's work window caps the site's share of a team-day, at most 500 items. `200 { items, withdrawnCount, unplacedSiteIds, forecast: { remainingTeamDays, workDaysToTarget, onTrack } }`; the last two forecast values are null without a target date. A retry with the same `clientRequestId` returns the stored `{ items, withdrawnCount }` without `unplacedSiteIds` and `forecast`. |

## Desktop License Control

- `GET /app-status` accepts the application password in `X-App-Password`.
- Desktop administration APIs under `/admin/api/*` accept `Authorization: Bearer <token>` or `X-Admin-Token`.
- The static `/admin` page can receive its initial token in the URL fragment (`/admin#token=...`); it moves the token into same-tab `sessionStorage` and removes the fragment immediately.
- Query parameters `password`, `app_password`, and `token` remain temporarily supported for older clients. Their use emits a value-free deprecation event and must be removed after clients are upgraded and credentials are rotated.

Secrets must not be placed in new query strings. Query strings can be copied into browser history, proxy logs, and trace attributes.

## WhatsApp

- Webhook verification/receive: `GET|POST /api/whatsapp/webhook`
- Configuration status: `GET /api/whatsapp/status`
- Operations send: `POST /api/operations/whatsapp/send`

Webhook verification is public by necessity but validates its provider token/signature rules. Access tokens and app secrets remain Worker secrets.
`POST /api/whatsapp/webhook` requires `WHATSAPP_APP_SECRET` and a valid `X-Hub-Signature-256`: without the secret it
returns `503` and processes nothing (local B9; previously an unsigned payload was accepted when the secret was absent).
The secret is not in the `required` lists of `edge-api/wrangler.toml`; provision it before relying on inbound WhatsApp.

## Error Model

Clients should depend on HTTP status and a bounded JSON error message, not provider-specific internal details:

- `400`: invalid input.
- `401`: no valid authentication.
- `403`: authenticated but not authorized, or gateway credential rejected.
- `404`: route/entity not found.
- `409`: state or uniqueness conflict.
- `422`: a valid request cannot commit because preview errors or an unexplained planning variance remain.
- `413`: upload/request too large.
- `429`: rate limited.
- `500`: unexpected internal failure.
- `503`: application disabled or required runtime configuration unavailable.

When adding a route, update `routeMatcher.js`, its tests, and this document in the same change.
### Central device catalog

- `GET /api/order-intake/reference-data` returns the active city, source, intake-channel, import-method, and device-type catalogs to authorized order-intake workspaces.
- `GET /api/admin/order-intake/device-types` returns every device type, the current catalog revision, and recent audit events to administrators.
- `PUT /api/admin/order-intake/device-types` atomically replaces the administrative view using `expectedRevision`; stale writes return `409` and omitted entries are deactivated rather than deleted.

## Assignment policy persistence foundation

The initial persistence phase exposed only the backend adapter; guarded HTTP routes are documented below. The backend-only adapter exposes `assignmentPolicies.readCapacitySnapshot({dateFrom,dateTo})`, `assignmentPolicies.readSnapshot()` and `saveAreaPolicy({expectedVersion, actorUserId, reason, policy, managers, managerLimits})`. Payload rows use database snake_case fields. The save RPC returns `{outcome:"saved",snapshot}` or `{outcome:"conflict",version}` and rechecks an active admin/operations-manager actor. Future HTTP handlers must independently authorize the authenticated actor and derive actorUserId on the server. These methods are Supabase-only; the explicit legacy D1 adapter does not implement them. Existing assignment endpoints keep their behavior.

### Assignment city resolution (internal, no HTTP change)

`createAssignmentCityResolver(cities)` exposes `resolveOrder({city,cityCode,city_code})` and `resolveCoverageCity(key)`. Results contain `{action,cityCode,reasonCode}`. Unknown, absent, colliding aliases, conflicting city codes, and inconsistent code/name pairs return review. Qassim retains its canonical code but returns `CITY_REQUIRES_PRECISION`; it is never silently converted to Buraidah. Legacy region keys return `COVERAGE_NOT_CITY` and must be handled by the future coverage resolver. No public endpoint or existing import behavior changes in this step.

### Internal assignment decision contract

`evaluateAssignment({order,policySnapshot,managers,capacitySnapshot,cityResolver})` returns `{action,managerId,policyKey,policyVersion,reasonCodes,capacityBefore,capacityAfter,rejectedCandidates}`. `previewAssignmentBatch({orders,...context})` returns decisions with orderId for at most 500 unique positive order IDs, sorted by ID. These are internal proposal functions, not HTTP endpoints or a commit API. Manager facts use `id,teamRole,managerTechnicianId,accountStatus,status,coverageCityCodes`; Excel candidates must be resolved on the server. Missing/inconsistent dates, invalid quantities and incomplete loads prevent automatic assignment. No existing API behavior changes in this step.

### Atomic policy preview persistence (backend only)

The guarded workflow below consumes these backend adapter methods. `assignmentPolicies.createPreview({actorUserId,expectedPolicyVersion,assignments})` calls `create_assignment_policy_preview`; each candidate includes orderId, managerId, policyKey and expectedOrderVersion. It returns created/previewId/expiresInSeconds or a conflict. `commitPreview({actorUserId,previewId,idempotencyKey})` calls `commit_assignment_policy_preview` and returns committed/assignments or conflict/reason. The caller must derive actor from the authenticated server session and proposals from the policy engine; the browser may not supply trusted manager candidates. All successful assignment writes and replay results commit together. Queue dispatch must occur after commit using the returned outbox IDs; this adapter does not dispatch.

## Assignments section: area policies, engine settings, run log

The assignments section (`/admin/operations/assignments`, `/operations-manager/assignments`) hosts four tabs selected by
`?tab=`: `orders` (default), `policies`, `settings`, `runs`. Engine settings moved here from `/admin/settings`; the old
`#admin-settings-assignment` anchor redirects to `?tab=settings`. Settings and policies have one source each, and
moving the UI grants no new permission: every route below requires admin or operations_manager, and the policy save RPC
re-checks the actor in the database.

| Method | Route | Body / query | Result |
|---|---|---|---|
| GET | `/api/operations/assignment-policies` | `date=YYYY-MM-DD` | version, writeGuardEnabled, policies, managerLimits, top-level managers with coverageCityCodes, active cities, capacity for that date (per manager, summed across areas, with per-area split and incompleteCount), engine flags |
| PUT | `/api/operations/assignment-policies` | expectedVersion, reason, policy, managers, managerLimits | version and snapshot |
| GET | `/api/operations/assignment-runs` | — | the last 20 durable automation runs; counts are summed from committed pages only |

The save body is strict: unknown keys are rejected, the actor comes from the session, and every limit is a whole number
(zero means not allowed; a missing limit is rejected). Each policy manager must be an active top-level manager, and an
enabled manager must already cover the policy city: choosing a manager never widens coverage. Errors: 422 with `code`
(`INVALID_POLICY*`, `MANAGER_NOT_COVERING_CITY`, `ASSIGNMENT_POLICY_OVERLAP`, `ASSIGNMENT_POLICY_MANAGER_INVALID`,
`ASSIGNMENT_POLICY_MANAGER_REQUIRED`, `ASSIGNMENT_POLICY_LIMITS_REQUIRED`, `ASSIGNMENT_POLICY_CITY_INVALID`), 409
`ASSIGNMENT_POLICY_VERSION_CONFLICT` with the current version, 403 for other roles. Saving a policy never runs or enables
assignment; these routes are not gated by the policy flags, so policies can be prepared before activation.

`GET /api/operations/assignment-settings` also returns `assignmentEngine: { policyModeEnabled, policyWritesEnabled }`.
`PUT /api/operations/assignment-settings` accepts an optional `expectedUpdatedAt` (the `updatedAt` the editor loaded). When
present, the save is a compare-and-set on the singleton row: a stale or losing concurrent save returns 409
`STALE_ASSIGNMENT_SETTINGS` with the current `assignmentSettings` and changes nothing; a malformed value returns 400
`INVALID_ASSIGNMENT_SETTINGS_PRECONDITION`. Clients that omit it keep the previous last-write-wins behavior. The
operations UI always sends it. Run-status fields (`lastAutomaticRun*`) are never writable through this route.
In policy mode the settings tab labels the legacy-only options (mode, strictness, smart coverage, availability,
capacity, over-capacity fallback, uncertain review) as rollback-only, the run log reads durable runs instead of the
legacy `lastAutomaticRun*` fields, and the review panel hides the legacy Excel re-match action. The unused legacy
priority key `selected_city` (no comparator implemented it) is no longer stored. The legacy engine itself stays as the
rollback path while `ASSIGNMENT_POLICY_HTTP_ENABLED` is not `true`.

## Guarded assignment policy workflow

| Method | Route | Authorized roles | Body |
|---|---|---|---|
| POST | `/api/operations/assignment-policy/preview` | admin, operations_manager | dateFrom, dateTo, optional afterOrderId and cityCode |
| POST | `/api/operations/assignment-policy/commit` | admin, operations_manager | previewId, idempotencyKey |

Both routes remain behind `ASSIGNMENT_POLICY_HTTP_ENABLED=false`; commit additionally requires `ASSIGNMENT_POLICY_WRITES_ENABLED=true`, which must stay false until database guard activation, source-row conflict handling and Staging integration checks are complete. Existing securityGateway proxy/session/request-size/rate-limit handling applies. The server derives actor, manager candidates, Excel matches, quantities, versions and capacities. Unknown body fields are rejected (400); access denied is 403; stale snapshots are 409; disabled workflow is 503.

Preview returns decisions with SO ID and before/after capacities, previewId when assignable proposals exist, policyVersion, completionStatus, hasMoreCandidates and nextAfterOrderId. Each page handles at most 500 candidates. No automatic pagination is implied; each persisted preview is its own atomic batch. Missing canonical city codes or order versions produce review. Commit returns the persisted result plus pushDispatch; a pending dispatch does not roll back committed orders.

The backend createPreview assignment entry now also requires expectedFactsFingerprint from readManagerFacts contextFingerprint. This context is checked at creation and commit to reject concurrent manager/code-lookup changes. No client actorUserId or assignments payload is accepted by these HTTP routes.

### Legacy-writer quota guard

The backend adapter now offers `assignmentPolicies.setWriteGuard({actorUserId,expectedVersion,enabled,reason})` for the admin-only versioned RPC. No HTTP activation route is exposed. `readSnapshot` includes writeGuardEnabled; commit rejects new work with ASSIGNMENT_WRITE_GUARD_DISABLED when false even if Worker flags are true.

When enabled, database checks also cover legacy order writes. Domain failures use PT409 (PostgREST HTTP 409), with constant reason messages such as DAILY_ORDER_LIMIT, DAILY_DEVICE_LIMIT, ASSIGNMENT_WRITE_BUSY and TEAM_REASSIGNMENT_REQUIRES_REVIEW. Busy/stale attempts require a fresh read and bounded retry; capacity or policy conflicts require review. The guard does not silently reassign or clear imported assignments. Import persistence now records known terminal PT409 assignment conflicts in skippedOrders with action=assignment_review, reasonCode and safe source provenance; chunk completion retains these entries in the existing job report. Busy/stale and unknown errors retain chunk retry semantics. Archive restoration remains a multi-step failure rather than a rolled-back row review. Import synchronization preserves an existing technician assignment even when Excel has no match or a different match. UI review flows, scheduler identity and full-schema Staging validation remain required before activation; provider-date conflict handling is described below.

Closure flows that synchronize a live Zamil date now return HTTP 409 with code `ZAMIL_SCHEDULE_ASSIGNMENT_CONFLICT` when the database assignment guard rejects that update. The payload includes orderId, localScheduledDate, proposedScheduledDate, reasonCode and retryable. Busy/stale conflicts are retryable after refreshing; capacity/policy conflicts require review. A required `zamil_schedule_sync_conflict` audit event records the proposed source date without claiming a successful local update. No provider closure/OTP mutation follows this rejection, including for a system owner. Audit persistence failure remains an error. This is an audit record, not a new review-queue workflow.

With `ASSIGNMENT_POLICY_HTTP_ENABLED=true`, `POST /api/operations/orders/auto-assign` uses the policy workflow rather than legacy ranking. It accepts required dateFrom/dateTo, optional cityCode/afterOrderId, and boolean previewOnly/dryRun. Legacy mode/Excel overrides and client manager/actor candidates are rejected. Assignment execution additionally requires the writes flag and database guard. The response retains basic counts and previewItems, adds policy decisions/version and partial-page cursor; assignedCount is committed work except during explicit preview. This combined action generates its commit key from its newly saved preview, so replay of a full HTTP request is not replay of an earlier run; use the separate preview/commit contract for that guarantee. Role identity comes from session sub, with id compatibility and mismatch rejection.

In policy mode, legacy Excel rematching returns 409 `ASSIGNMENT_POLICY_EXCEL_OPTION_REQUIRED`. The VPS internal action uses the durable policy scheduler described below; a configured, current automation delegation and database guard are required in addition to both Worker flags. These checks do not activate policy mode; policy-mode intake selection is described below.

In policy mode, Excel import and desktop status-batch intake (source `INPUT_METHODS.DESKTOP_SYNC`) persist source data before assigning the saved order through the internal `assignPersistedOrder` policy workflow. Incoming technician IDs do not bypass area policy on these automatic intake paths. Existing assignments and terminal orders are preserved. New canonical city codes come from the active server catalog; old missing codes require review. Automatic intake additionally requires enabled/runOnNewOrders and an authorized admin/operations-manager actor; uploader/system identities are not promoted.

Excel preview confirmation accepts native Postgres JSONB arrays as well as legacy JSON/compressed storage text. Queued chunks consume their stored JSON arrays. Persisted intake reads the stored control_version for atomic validation; missing versions still require review, and the order update allowlist does not permit clients to write that version.

Direct Excel reports add assignmentResults without counting assignment-only reviews as skipped source rows. Required `assignment_intake_review` audit evidence links the saved order to the source/job; import_jobs does not gain a new persisted assignment-results field. Desktop batch items include assignmentResult; post-persistence infrastructure errors report sourceSaved=true/evidenceSaved=false rather than notFound. Source persistence and assignment are separate transactions, so task retry must reconcile an already-saved source. The separate Android synchronization endpoint follows the policy-mode contract below.

In policy mode, `POST /api/operations/orders/sync-from-android` now persists source data before calling the shared assignment intake workflow for the saved ID. New rows are unassigned initially; updates omit technician_id to preserve current/concurrent ownership. Explicit city changes update canonical city_code with the text. Incoming technician names/codes become stored hints for server policy evaluation, not direct assignments.

Policy-mode Android rows require a valid source task date and a positive safe-integer device count (acCount/devCount, or explicit quantities in device items). Missing/invalid facts produce per-row INVALID_TASK_DATE/INVALID_DEVICE_COUNT before persistence; no current-day or one-device default is used. Response assigned and per-item assignmentResult separate committed assignment, review and infrastructure uncertainty from created/updated/unchanged source results. A post-source assignment error has sourceSaved=true/evidenceSaved=false and requires reconciliation. Off-flag compatibility remains unchanged; the endpoint still requires admin/operations_manager authentication.

Backend-only automation delegation methods now exist on assignmentPolicies: readAutomationIdentity(), setAutomationIdentity({actorUserId,expectedVersion,userId,enabled,expiresAt,reason}), createAutomationPreview({expectedIdentityVersion,expectedPolicyVersion,assignments}), and commitAutomationPreview({previewId,idempotencyKey}). Create/commit derive the operational account in SQL rather than accepting an automation caller's actor ID. Delegation changes are admin-only, versioned, expiring and audited; an automation-marked preview is revalidated even through the general commit RPC. A human preview cannot be submitted to the automation commit RPC. Same-key cached results remain read-only replay for an otherwise authorized owner after delegation revocation.

No HTTP identity configuration or activation route is exposed. Installing the identity/run migrations neither configures a real account nor enables scheduling. Both policy flags remain false by default.

### Policy scheduler page contract

In policy mode, `POST /api/internal/operations/orders/auto-assign` retains its VPS-token boundary. Authentication precedes body/storage work; both `ASSIGNMENT_POLICY_HTTP_ENABLED` and `ASSIGNMENT_POLICY_WRITES_ENABLED` must be literal `true`. Body accepts only optional `trigger` (`interval` by default, or `new_orders`). Actor, dates, candidate/manager IDs, lease tokens, preview IDs and cursors cannot be supplied by the caller. Off-flag behavior remains the legacy path pending cleanup.

Each call claims at most one server-owned page. SQL determines cadence, actual Riyadh day, today/today_tomorrow scope, explicit delegated account, and cursor. A live competing lease or a not-due/disabled configuration is a skipped response, not a completed run. A prepared page is resumed without replacing its preview; otherwise the shared engine plans from current database facts and journals its server-derived proposals. Business conflicts do not advance the cursor. Infrastructure failure permits matching-owner release or expiry recovery; raw database errors and private lease/fingerprint data are not returned.

Success describes the committed page with run/page/preview identifiers, actual assigned/scanned/review counts, date scope and `completionStatus` (`partial` or `complete`), `hasMoreCandidates` and the persisted next cursor. The cursor is informational; the next call derives it from SQL. Post-commit outbox enqueue failure reports pending dispatch without changing a committed database outcome. Successful enqueue does not prove delivery to a device. There is no public route for selecting the automation identity or activating the guard; those operational controls remain separately authorized.

Outbox delivery uses the Worker Queue handler for `assignmentPushOutbox` and the backend-only
`list_pending_assignment_push_outbox`, `record_assignment_push_enqueued`, `claim_assignment_push_outbox` and
`finish_assignment_push_outbox` RPCs. The scheduled Supabase/Postgres entry registers replay of at most 500
pending IDs per invocation; no new HTTP endpoint or cron schedule is created by this wiring. Processing errors
retry the Queue message, and an unrecognized pending-list response fails closed. A `no_recipients` completion
means that no eligible Web Push or FCM recipients were found, not delivery to a device.


### Order city persistence and maintenance

No new HTTP route is added for city repair. Once the canonical-city migration is deployed, existing order writes acquire a canonical city_code from an unambiguous active catalog name/alias when no code is supplied; unknown or ambiguous labels remain unresolved for assignment review. Maintenance uses the backend-only PostgreSQL RPC `repair_service_order_city_codes`, not browser/direct-client access. Its named arguments are `p_actor_user_id`, `p_operation_id` (UUID), `p_reason` and `p_items` (1..500 objects with orderId, expectedVersion, expectedCity, expectedCityCode and targetCityCode). The operation is atomic, refuses stale/conflicting snapshots and records before/after metadata in audit_logs. Repeating the same operation and payload reports replayed without another write; this is not a fresh assertion about later order state. See DATABASE.md for persistence/guard rules and the dated audit for deployment status.

The city resolver’s 20261104000200 forward fix applies the same compatibility spellings as the policy planner (for example Al-hassa -> ahsa), always gated by an existing active catalog identity and unique match. No route or repair-request shape changes.

## Automatic assignment claim contention

A PostgreSQL `55P03` lock timeout during the claim RPC is returned as HTTP 200 with `automatic: true`, `skipped: true`, and `reason: RUN_BUSY`. The claim transaction has rolled back; the caller may defer using the existing bounded retry policy. This handling applies only before a lease is returned. Errors during planning, preparation or commit, and unknown claim errors, retain the unavailable/error path and require reconciliation; they must not be treated as a harmless skipped claim.

Internal failure telemetry records only the scheduler phase and an allowlisted database/protocol code. Raw error messages, request bodies, credentials and order details are excluded. Unknown codes are recorded as `UNKNOWN`; logging failure does not change recovery behavior.

Scheduler failure diagnostics additionally use fixed categories for invalid returned contexts and error types. Categories never contain raw exception messages; the public error response and recovery decisions remain unchanged.

If a database gateway supplies a valid HTTP status without a recognized database code, diagnostics record the numeric upstream status and a fixed category; the response body and exception text remain excluded.

An upstream HTTP 401 during automation claim remains a backend-unavailable HTTP 503 with bounded status-only diagnostics. It is not a caller-authentication response or a RUN_BUSY skip; no automatic claim replay is introduced. See `docs/handoffs/2026-11-05-assignment-upstream-auth-diagnosis.md` for the Staging evidence and remaining provider investigation.

For `PGRST303`, automation failure telemetry preserves the protocol code and optionally classifies exact recognized JWT messages as `ISSUED_IN_FUTURE`, `EXPIRED`, `NOT_YET_VALID`, or `AUDIENCE_INVALID`; all other messages become `UNCLASSIFIED`. Only fixed labels are emitted. Raw JWT diagnostics and credentials remain excluded, and HTTP/recovery behavior is unchanged.

Operational geography follows the active catalog for Qassim and Buraidah as separate identities. City/source label `QAS` resolves to internal `qassim`; it never implies Buraidah. Callers do not need an Excel technician code or a canonical city-code column. Disabled Excel matching uses city policy priority and actual remaining capacity. Recognized Qassim labels no longer trigger a special precision-review requirement; unknown/inactive/ambiguous cities and code/name conflicts still require review. A known city alone does not authorize assignment without its enabled policy, covered manager and available capacity.


## Production assignment activation — 2026-11-06

Owner-approved R7 was deployed to Production with all nine reviewed assignment migrations and five active city policies (Dammam, Riyadh, Jeddah, Makkah, Yanbu). This first window covers 2026-11-06 only, with automation delegation expiring at 2026-11-06T21:00:00Z. Periodic VPS execution retains the 60-minute cadence; `runOnNewOrders=false` fences immediate intake paths for this bounded pilot. Shared device caps remain hard and Excel matching is disabled. See `docs/handoffs/2026-11-06-assignment-production-five-city-activation.md` for exact deployment IDs, database/audit evidence, existing advisor findings, closure semantics and rollback. Historical inactive/review sections above describe earlier stages, not the current deployment. The deployment preserves live Production domains, CORS and Web Push values through an isolated deployment configuration; do not overwrite them with historical Wrangler values.


## Reactive assignment candidate — 2026-11-06

The next candidate adds `assignmentAutomationQueueService.js` behind `ASSIGNMENT_POLICY_QUEUE_ENABLED` (false by default in both configurations). Worker Excel/desktop/Android intake now reports `action=queued` after source persistence; this is not a completed assignment and does not increment assigned counts. Disabled/unavailable queues produce audited assignment review without turning source persistence into failure. The queue payload contains only `type=assignmentAutomationWake`, `trigger=interval|new_orders`, and a delegation version; it contains no credentials, caller identity, manager choice or order data. Existing authenticated VPS HTTP calls remain compatible and use the same durable runner directly. No public internal-execution route or forged HTTP token was added.

The queue consumer and five-minute cron enqueue path share enabled/settings/delegation checks. Delayed or old-version wakes are acknowledged without assignment; infrastructure failures, contention, cooldown and partial pages retry deliberately. SQL leases and atomic page results remain the source of deduplication, continuation, cap validation, audit and push-outbox effects. The first minute after a completed run may be coalesced by the existing new-order cooldown; this is prompt queued work, not a guaranteed zero-latency SLA. If publication fails, periodic recovery rescans pending orders. The cron runs every five minutes in Production configuration; activation must explicitly set `automationIntervalMinutes=5`, enable `runOnNewOrders`, and enable the queue flag after validation. Stage bootstrap cron remains empty outside an exclusive rehearsal.

Migration `20261106120948_assignment_reactive_automation_fence.sql` adds backend-only, invoker-rights `claim_assignment_automation_wake(text,integer)`: a delegation-version mismatch rolls back the claim atomically. It also strengthens the existing run assertion so disabling new-order automation rejects already-prepared new-order pages at commit. It activates no policy, changes no operational limit, and provisions no database scheduler or account. The original nine migration files remain unchanged. Production applied these two reviewed forward migrations on 2026-11-06 under explicit owner approval; the original nine migration hashes and all prior history were preserved.

Migration `20261106122558_assignment_revoked_intake_run_recovery.sql` is a forward follow-up: when immediate intake is disabled mid-cycle, the next claim fails that intake cycle and clears its lease so periodic recovery is not stuck resuming a forbidden page. It preserves the original claim lock order, existing cadence and backend-only grants. The reactive candidate therefore adds two forward migrations to the nine-migration Production baseline; applied history is not edited.


Production release evidence (2026-11-06): API version `890ed04d-ddbc-451d-9b80-37ac6b7a0bfd` enables the tested reactive queue, `runOnNewOrders=true` and `automationIntervalMinutes=5`, preserving the five-city policy version 11 and existing limits. Delegation expiry remains `2026-11-06T21:00:00Z`; deployment does not extend it. Existing frontend version `12781259-d58c-4d05-8dc8-fecc40354522` includes the reviewed closure monitor, technician workspaces and operational guide; all 13 served build assets matched the saved Production build. These are dated release facts, not source defaults. See `docs/handoffs/2026-11-06-assignment-reactive-production-release.md` for rollback, live checks and limits.

Owner-approved Production extension at 2026-11-06T12:57:19Z supersedes the earlier expiry: delegation version 2 expires at `2026-11-07T21:00:00Z` (00:00 start of 8 November, Asia/Riyadh), and the same five active city policies are valid through 7 November, policy version 16. Manager caps, priority, disabled Excel mode, five-minute cadence and published runtime versions are unchanged. No automatic renewal. See `docs/handoffs/2026-11-06-assignment-production-extension.md`.


Local security candidate (not deployed, 2026-11-06): `/api/operations/summary` now uses operationsReadService authorization (admin/operations_manager; unauthenticated 401, other roles 403 before data access). Native `SECURITY_IP_RATE_LIMITER` adds a 600/minute per-source admission budget before existing credential budgets; CF-Connecting-IP is authoritative, not client X-Forwarded-For. `/app-status` is throttled and `/admin/api/*` uses the auth IP limiter. KV fallback is approximate. See `docs/security/2026-11-06-security-hardening-phase-1.md` for rollout and remaining risks.

## Reasoned manual assignment repair — local candidate, 2026-11-07

Operations/admin manual assignment uses the existing order update route with exactly `{ technicianId, assignmentReason }`. Assignment and unassignment require a trimmed reason of 10–1000 characters; unrelated fields cannot accompany the command. Regional technician delegation retains its existing team ownership rules. Missing/invalid reasons return `400 MANUAL_ASSIGNMENT_REASON_REQUIRED`. A known assignment write conflict returns `409` with `code` and `retryable`; unknown infrastructure errors retain their failure semantics.

Manual operations do not depend on automatic engine activation, city-policy enablement, pool membership, or automatic capacity ceilings. The selected manager must remain active, available, a top-level manager, and cover the canonical order city. Terminal orders and concurrent changes remain protected. Manual work stays in the same capacity accounting, so an intentional manual overage prevents further automatic allocation at that capacity. Reasons are retained in the order audit and central audit. System-owner `order.assign` retains its separate authority, confirmation and expected-version contract and records the same scoped manual exception.

The frontend collects reasons in the operations assignment confirmation, order assignment panel and legacy dashboard. This section describes the local candidate; it does not establish deployment. Existing clients without the new reason must refresh after rollout. Database/API/frontend rollout must be coordinated and verified on Staging before owner-approved Production deployment.

Local phase-A follow-up (not deployed, 2026-11-13): dedicated manual scheduling records
old/new appointment date, time and coordination note in the central audit and includes
the supplied note in the order's audit message. Omitted device details and existing extras
are retained during partial edits; extras are recalculated only when serviceItems is supplied.
For explicit internal_direct orders, task dates, dated filtering, UI and dispatch exports
prefer the saved local schedule over stale import-note dates. Provider date precedence and
Zamil local-date-change refusal are unchanged. Exact workspace summaries require forward
migration 20261113162751_manual_order_task_date_ownership.sql before this behavior is
consistent on an existing database. This is a local candidate, without rollout authorization.

Local phase-B acceptance candidate (2026-11-14, not deployed): provider-sync replies retain
completed/canceled records (`skipped_closed`, or `would_skip_closed` during dry-run). Identical
service-item JSON content is compared without JSONB object-key ordering noise; ordinary
non-return records have an empty return deadline. Provider updates compare the observed
status, assignment, schedule and available version/timestamp: a lost write is a failed item
with `PROVIDER_SYNC_ORDER_CONFLICT`, not a successful update. The batch HTTP envelope remains
200 with `success=false`/summary.failed where an individual row failed; clients must inspect it.
Import-job creation consumes an optional preview inside its job/chunk transaction. After
migration 20261113204556_atomic_import_preview_consumption, a concurrent consumer receives
409 `IMPORT_PREVIEW_UNAVAILABLE`; a sequential request whose preview is already gone can be
rejected before the RPC for lacking orders. Later transaction failure restores the preview.
This does not make preview-less imports idempotent and does not enforce source-event order.

Local phase-B ordering follow-up (not deployed): migration
`20261113212513_zamil_capture_ordering_fence.sql` requires a database-issued, sealed capture
claim before inserting a Zamil order or changing its provider-owned appointment, identity,
raw provider status or history. The VPS runner obtains the bulk capture lease before fetching; single-order HTTP writers
(ingest, closure reads, archive restore, reference correction) lease only their own identities, so they are not blocked
by a runner fetch or by writes to other orders (local B8),
then seals normalized input atomically with its import job. Jobs retain `__zamilCaptureId`;
it is an internal envelope field, not a browser/provider credential or a new public API field.
Older captures are consumed as skipped with `SOURCE_CAPTURE_STALE` review evidence. Replays
do not rewrite the order; even identical newer captures advance the database watermark.
Dry-run validates saved input and reads the watermark without claiming it.

**These migrations are not independently deployable.** The phase-B2 compatibility gap for
active HTTP ingestion and closure is addressed by the local phase-B3 contract below. Archive
restoration and controlled reference-correction paths still need separate coverage before
activating the guard remotely. A raw backend PostgREST update remains rejected with PT409
`ZAMIL_CAPTURE_REQUIRED`. Local assignment/status/coordination writes that do not change
protected fields remain allowed. No new public route or remote change is implied. Excel import jobs whose
job-level `sourceChannel` is an explicit non-Zamil source (for example `customer_service`) are not treated as Zamil by the
guard even though their rows are stored with `provider_otp` (local B6, `20261114102526`).

Local phase-B3 follow-up (not deployed): supported Supabase HTTP writers use
`zamilCaptureService.js` and backend-only `apply_zamil_captured_write(bigint,jsonb)` from
`20261113215632_zamil_captured_api_writes.sql`. Provider-sync and active Excel/desktop/existing
tool synchronization read the identified WO from Zamil *after* acquiring a database capture
lease. Client/file dates and supplied capture IDs cannot create a fresh source observation.
The returned source record must match the WO, and a known stored SO must match its source SO.
Missing/ambiguous legacy identifiers require review; they are not guessed or corrected silently.
Other-company/manual intake retains its existing flow. Legacy in-memory/D1 collaborators do
not establish Supabase acceptance; a missing RPC in the supported Supabase runtime fails closed.

The RPC seals the server's frozen observation, claims its source fence, checks observed status,
assignment, date, updated_at and available control_version, then applies a narrow patch in one
transaction. A lost snapshot returns `ZAMIL_CAPTURE_ORDER_CONFLICT`; no-op reads still advance
the watermark without rewriting the order audit. The provider-sync batch envelope remains 200
with failed-item counts where appropriate. Desktop/tool reports use persisted status rather
than echoing stale requested status. A capture ID is internal metadata, never client permission.

Closure reads also commit a source observation before a provider mutation, even on an unchanged
date. Capture unavailability returns 503; known capture/identity/lease conflicts return 409.
The system owner cannot bypass this failure by overriding the appointment-day rule. Existing
assignment-policy conflict auditing remains required. Both installed and OTP submissions compare
the captured order again before their provider POST. A 60-second local submission lease blocks
source-date changes during that interval; a definite OTP rejection releases its submission lease,
while unknown outcomes retain it for reconciliation. This is not a distributed transaction or
proof that Zamil cannot change independently after the preflight.

`Installed` is awaiting customer OTP and maps to `in_transit`, not `completed`, in the shared
API/VPS source status policy. Actual provider completion can reconcile completion. Return request
and accepted-return statuses remain return requests and do not prove warehouse receipt. Existing
terminal rows are not reopened or backfilled by this fix. An unknown/created/fallback date is
not an appointment and is not copied into a `Task date:` note. Assignment-review evidence survives
history refreshes; a date move on an unassigned/uncoordinated order does not create an assignment
review. Its source-date audit still records the move. Database-stamped history follows capture
order, while unstamped history retains its prior clock-based compatibility behavior.

### Local B4/B5: captured reference correction and archived source imports (not deployed)

Zamil `order.correct_references` retains the existing owner capability, confirmation, reason and version checks. It now obtains a fresh provider observation before calling `apply_zamil_reference_correction`; the audited command and source-date update commit together. Open orders follow the observed source date; terminal orders retain their historical date and status. Non-owner administrators receive no additional authority. Replay must not duplicate the control event. A command whose `expectedVersion` already differs from the stored `control_version` returns `409 ORDER_CONTROL_VERSION_CONFLICT` with `controlVersion` before any provider read; the SQL command still re-checks the version under lock. Concurrent owner commands on the same order are serialized by that order's identity lease, so the loser receives `409 ZAMIL_CAPTURE_BUSY` and must refresh and retry.

An import matching a Zamil archive uses `restore_zamil_captured_archive` with the immutable complete snapshot and a fresh captured source observation. Legacy archives lacking that snapshot require review (`skippedOrders[].action = source_review`, `reasonCode = ZAMIL_SOURCE_ARCHIVE_SNAPSHOT_REQUIRED`) without a provider read or a fabricated restoration. Every successful restore appends exactly one `archive_restored` entry (with `archiveId`) to the order audit, even when the fresh source read changes nothing. This does not enable the currently disabled owner archive/restore actions, and the dependency guard still refuses to archive an order that has dependent rows (including its automatic notification). Local HTTP acceptance passed on 2026-11-14 (B5); remote deployment remains outstanding.

## Operational archive — local B11 (not deployed)

This supersedes earlier statements that all owner archive controls are disabled: the in-place lifecycle is implemented locally; legacy moved archives remain separate. `POST /api/admin/orders/:id/control-actions` accepts `order.archive` and `order.restore` with an empty payload, a 10–1000 character reason, exact confirmation reference and expected version. Only an active system owner in the admin workspace may act. Only ordinary terminal orders can be archived; restoring shows the same terminal order rather than reopening it. Projects keep their dedicated lifecycle.

`GET /api/operations/orders` (and the existing general service-order list) excludes in-place archives by default, including pagination/counts. `archive=only` selects archives for the system owner; other users get 403. Invalid archive values get 400. The order DTO includes `archivedAt`, `archivedByUserId` and `archiveReason`. Existing authorized historical detail links continue to work; archiving does not expand their access scope. Identity matching and source imports still find hidden orders.

Archived orders reject business edits; known archive database conflicts return 409. Source status/history observations may continue without unhiding the order or altering terminal status/date. Archive/restore have one control-version step and atomic before/after and global audit events. Retrying an already-used version returns conflict; refresh before retry. No archive metadata is accepted by generic create/edit payloads.

### Local C1 project/registry acceptance (not deployed)

Request bodies have per-route ceilings (`edge-api/src/modules/requestBodyLimit.js`), applied after the security
gateway and rate limiting and before any handler reads: 1 MiB by default, larger only where the contract needs it
(inline import jobs 32 MiB, desktop/runner sync batches and Zamil reconcile 16 MiB, configuration drafts 6 MiB, Excel
preview 26 MiB, project execution evidence 80 MiB, customer school submissions 26 MiB, order photos 9 MiB, installation
photo batches 65 MiB, additional-work files 6 MiB, finance uploads 11 MiB: `awTechnicianRefundProof` and `financeFileUpload`, a 10 MiB file plus multipart overhead). A declared `Content-Length` above the ceiling returns 413
`REQUEST_BODY_TOO_LARGE` before reading, a malformed one 400 `INVALID_CONTENT_LENGTH`; without (or with a misleading)
header the stream itself is counted and the request ends in 413. Bytes pass through unchanged (webhook signatures
still verify). Narrower handler limits (16 KiB engagement JSON, 64 KiB additional works, 8 KiB site issues) still apply.
`GET /api/admin/home-settings` and `GET /api/admin/footer` also return `updatedAt` (the stored row revision; `""` when
no row has been saved yet). The public reads do not include it. `PUT` on both accepts an optional `expectedUpdatedAt`:
a value makes the save a compare-and-set on the row, `""` means "no row yet" and inserts only if none exists; a stale
or losing save returns 409 `STALE_CONTENT_SETTINGS` with the current content and `updatedAt`, and a malformed value 400
`INVALID_CONTENT_SETTINGS_PRECONDITION`. Omitting it keeps last-write-wins; both admin editors always send it.
The `expectedUpdatedAt` precondition on assignment settings protects clients that send it (the operations UI);
older clients that omit it keep last-write-wins, so the protection is not universal until every writer sends it.

`20261116093000_project_business_conflicts_nonretryable.sql` applies the same correction to the remaining project RPCs
(configuration, catalog, change requests, planning, execution teams/assignment/actions, baseline, uploader access, Eastern
area provisioning, school import preview, customer school submission): 35 deterministic conflict raises in 22 functions
now use PT409. Before it, a stale request on these routes never returned (PostgREST retried 40001 indefinitely and the
database stayed busy); now the Worker answers 409 within the request. Responses and messages are otherwise unchanged; the
Worker accepts either code during the transition. `GET /api/projects/:id/reports/progress` for a `customer` now checks
active project access first and answers a foreign or missing project with the same 403
(`Active project customer access is required`) instead of revealing existence or baseline state.

`20261114173133_project_geography_nonretryable_version_conflict.sql` changes only the explicit geography version-conflict SQLSTATE from 40001 to PT409. Signature, authorization, owner, existing SECURITY DEFINER/search-path settings and grants are retained. A stale or losing concurrent geography command returns 409 without changing data; genuine engine serialization errors are not rewritten.

On the tested Staging-shaped chain (including reconciliation `20261112124018`), a school absent from a later workbook keeps its existing source-presence state, identity and quantities. `missingCount` describes absence from that workbook, not a forced missing flag. Automatic source revision/update timestamps may advance. Confirmation copy now states this behavior in Arabic and English. An already-consumed preview returns 409 without duplicating the commit, as documented above. Linked customer/project boundaries and same-session access revocation were verified locally. Planning/execution workflows remain separately unverified.


## C2 local report-export correction (2026-11-14; not deployed)

`GET /api/operations/daily-report?includeOrders=true` retains an explicit allowlist of operational export fields in `orders` and issue rows: source/address, device breakdown, service metadata, original scheduled/preferred/delivery/pickup dates and times, closure policy/date basis, and operational notes. It never spreads the complete order or exposes OTP/internal future fields. Access remains admin/operations manager. Newly saved snapshots retain these fields; historical snapshots are not rewritten or augmented from today's orders.

`summary.slaRisk` now follows the existing analytics definition: delayed/suspended status OR a notes substring matching case-insensitive `Completed exceed SLA:` followed by `yes`. This includes recorded historical completed exceedances. It is not a promise that every risk is an actual SLA breach; the `sla_exceeded` issue still requires an open order and its explicit exceed-SLA flag. No analytics SQL, routes or permissions changed.

Report return-day labels use the selected report date, not the export execution date; live return countdowns use Riyadh calendar days. A deadline before that date is explicitly overdue, not due today.


### Local weekly task exports (C2 follow-up, 2026-11-14; not deployed)

Weekly task reports use the existing `/api/operations/orders` bounded cursor list with the selected date range and filters, not a new endpoint. The frontend range walker now forwards technicianIds/cities/sources/acTypes/warehouseReceipt as well as single-value filters. It refuses to return a partial export when `hasMore` remains at its page limit (`ORDER_EXPORT_LIMIT_EXCEEDED`) or the next cursor is missing/repeats (`ORDER_EXPORT_CURSOR_INVALID`). Weekly UI exports remain capped at ten50-row pages and instruct the user to narrow filters if larger. The UI snapshot preserves every applied export filter; the current display cursor is not used as the first export page.

Export payloads accept optional `fileDateTo`: PDF/Excel period and filename include both dates. Single-date behavior is unchanged. Return countdowns in range exports are relative to the end of the selected period; original order appointments remain untouched. No route, permission, schema or analytics change.


### Local dispatch and warehouse export acceptance (2026-11-14; not deployed)

Operations all-orders schedule exports collect existing `/api/operations/orders` cursor pages with the applied filters. Technician dispatch and manager warehouse exports collect existing `/api/technician/orders` numbered pages with the submitted query. A shared frontend collector refuses incomplete pagination metadata, missing/looping cursors, repeated pages with no progress, and a result still incomplete at the existing20-page bound. The technician API has a1000-row merge window; a full final allowed numbered page is conservatively refused even if `hasMore=false`, because that cannot distinguish exact-window completion from truncation. Narrower filters are required; the backend window and access rules are unchanged.

Technician export period is derived from effective submitted date filters (including today/custom/week), instead of the current tab label. Warehouse receipt uses the stored receipt timestamp only, not completed status; the exported time is explicitly converted to Asia/Riyadh with UTC+03:00 displayed. Export fields and role permissions are unchanged. No migration, new endpoint or Production action.

The selectable PDF renderer now preserves HTTP/HTTPS hyperlink annotations in table cells, including dispatch map links. It ignores non-web schemes and does not fetch map targets while generating or testing the PDF.


### C4 local conversation/content corrections (2026-11-15; not deployed)

Internal order message GET/POST response shapes and role rules are unchanged. The200-row window now selects newest messages (created_at DESC,id DESC) and presents that window chronologically, so a newly saved message remains visible after the history exceeds200. Supabase and explicit legacy D1 adapters use the same ordering. Older database rows are retained; the panel labels the latest200-note limit and does not offer full-history pagination. Sending a note still appends it and its audit atomically; it does not change status/date/assignment. No idempotency guarantee is introduced for repeated POSTs.

Admin homepage saves now write stats_json.contentVersion=4, matching the existing reader/frontend modern-content contract, instead of writing a version the reader immediately ignores. New saves are reflected in admin and public reads. Older legacy-version rows remain subject to the existing fallback; no backfill or restoration of old customizations occurred. Footer/home management permissions are unchanged.

## Internal note notifications (local C5 candidate, 2026-11-15)

Posting an internal order note retains its existing response contract and authorization. On Supabase, message, audit entry, recipient inbox rows and durable push intents are committed in one transaction. Active recipients are the assigned technician, their direct team manager, and users with admin, operations-manager or customer-service workspaces. Exclude the sender across all workspaces; deduplicate by user. Assignment recipients use the technician workspace before management workspaces. The preview says “ملاحظة داخلية جديدة” and includes the SO reference, without exposing the note text. No historical notes are backfilled.

After commit, the Worker attempts outbox dispatch. Queue unavailability keeps the note response successful (201) and the intents pending for replay. This POST has no new idempotency key: retrying a successful note POST can create a second note. Do not turn post-commit dispatch failure into a retryable note error. SQL rechecks actor and assignment authorization under the order lock; denial maps to403. Explicit legacy D1 mode does not gain these new intents.

Inbox/Web Push order links now target `/admin/operations/orders/:id`, `/operations-manager/orders/:id`, `/technician/orders/:id`, or `/customer-service/orders/:id`. The new customer-service frontend detail route uses existing server read/note permissions and exposes no team/assignment management. FCM payload/Android behavior is unchanged. Opening the inbox retains the existing mark-all-read behavior.

## External-channel readiness — local C6 review, 2026-11-15

The owner has not connected WhatsApp Business. The C6 review identified five local integrity defects; C7 below describes their corrections and the remaining activation gates. Configuration presence alone does not prove provider connection or delivery. No Meta account was provisioned or called.

Inbound email requires an allowed destination and a usable path. The email handler now rejects when no forward recipients exist and alert recipients have no callable SEND_EMAIL.send binding, instead of silently returning. Forwarding remains awaited and failures propagate; this does not configure a mailbox, email routing, DNS or outbound customer mail. An alert contains metadata, not a stored copy of the original message.

## WhatsApp C7 local corrections — 2026-11-15, not deployed

This supersedes the five open technical findings described in the C6 review for the local candidate only. Existing route authorization is unchanged (admin/operations_manager/technician; technician conversation scope still checked). No account is connected. The service now uses named Supabase adapter operations, not SQL-text compatibility; explicit legacy D1 WhatsApp persistence is unsupported and fails closed.

Signed webhook processing requires WHATSAPP_PHONE_NUMBER_ID (503 when missing), and validates all extracted events against that account before any writes (403 on mismatch, including mixed batches). Each event commits its receipt evidence and message/status effect atomically and idempotently. Inbound identity is business-phone plus provider message ID; concurrent replay does not duplicate the message. The24h window uses valid non-future provider source time, not HTTP arrival time; missing/malformed/future timestamps remain evidence but do not authorize free-text or advance delivery status.

Order conversation reads now select only the exact service_order_id, configured business phone and ingest_version1, newest100 in chronological display order (bounded to200 for internal callers). Matching the customer's phone alone never grants visibility. Incoming replies link only through context.id referencing a version1 outbound message for that same business/customer; other inbound messages remain unlinked. There is currently no UI for reviewing those unlinked messages. Historical version0 rows are retained but excluded from trusted conversation/window calculations until reviewed.

Provider acceptance of an outbound message is recorded as accepted, not sent/delivered. Status events preserve source evidence and successful progress cannot regress from read/delivered when older sent/failed callbacks arrive. Statuses arriving before outbound recording are reconciled when recording completes. C8 below adds the local durable send-attempt/recovery contract and manual triage. External activation remains pending the provider/remote gates.

## WhatsApp C8 durable send and manual triage — local candidate

Existing POST `/api/operations/orders/:id/whatsapp-chat` and `/api/operations/whatsapp/send` require `Idempotency-Key` UUID (428 before provider access when absent). Existing actor/order authorization remains. A stable key returns its prior result; changed effective requested content/recipient/order with that key returns409. A different key cannot bypass an unresolved identical effective provider payload by changing ignored text/template options. The server validates the current assigned/team scope and current customer phone under the claim transaction lock.

Responses include `attempt` (id/state/idempotencyKey/fingerprint/createdAt/providerMessageId) and existing messages. accepted is200, sending/unknown202, known pre-provider rejected422. accepted is provider acceptance, never delivery proof. Network ambiguity after provider access becomes unknown without automatic retry. Provider evidence received by the server survives a failed acceptance write; a later attempt-list read can atomically complete saved outbound/intent/audit from that trusted evidence without another provider call. Unknown without trusted evidence remains held, with no arbitrary success/reset endpoint. No client-supplied wamid is accepted as evidence.

New routes:
- GET `/api/operations/orders/:id/whatsapp-send-attempts`: admin/operations_manager/technician with existing order scope, actor-own attempts only. Unresolved attempts are prioritized before bounded history (up to200 rows); stale sending becomes unknown after2 minutes and never reclaims for another send.
- GET `/api/operations/whatsapp/unlinked`: admin/operations_manager only, business-phone scoped inbound/version1/unlinked, cursor ID and limit1..100.
- GET `/api/operations/whatsapp/linked`: same roles, manually linked version1 only, for correction.
- POST `/api/operations/whatsapp/messages/:id/link`: orderId, reason, expectedVersion, idempotencyKey UUID.
- POST `/api/operations/whatsapp/messages/:id/unlink`: same command without orderId.

Manual commands recheck active role, account, exact customer phone and unarchived order under locks. Link version loss returns409; key replay is idempotent, changed key payload conflicts; trusted automatic reply links cannot be overwritten. Message link/version and affected order audit append atomically. No date/status/assignment change, deletion, version0 backfill or customer-service/technician triage permission.

Web routes `/admin/operations/whatsapp` and `/operations-manager/whatsapp` expose triage. Order WhatsApp panel is mounted on operations/technician details for API-eligible roles; customer_service gets no panel or triage. Frontend persists only actor/order/mode/content-hash/UUID metadata, blocks unresolved sends after reload and uses an explicit new-message action after accepted/rejected. Callers of both POSTs must be upgraded together; older callers lacking the key fail closed. This source has not been deployed.


### Complaint assignment ownership (owner decision, 2026-11-15)

Technician assignment and field visits belong to the linked service order; the complaint tracks handling only.
Create or select the service order before registering a complaint that needs a visit, and use `linkedOrderId` at intake.
The creation RPC checks customer identity and supplies the canonical order reference. Complaint transitions neither
assign technicians nor change the linked order status, dates, or assignment. Operations/customer service/admin retain
complaint processing and closure; the assigned regional manager follows the queue only. Historical
`assigned_to_technician`/`technician` identifiers describe complaint tracking stages, not a dispatch command.
The legacy complaint technician field is retained for migrated records and is not a new assignment workflow.


### Customer engagement acceptance corrections (R03, 2026-11-16)

The follow-up workspace exposes `Load more` using the server's opaque cursor and retains previously loaded tasks
without duplicate IDs. A filter/scope change discards the previous cursor; late reads and a late source-materialization
response cannot overwrite a newer selection. Summary counts remain server-derived, not the loaded page length.
The contact dialog keeps an unchanged retry's complete command, including `occurredAt` and idempotency key, within
the mounted dialog. Editing the command creates a new attempt; the existing follow-up version check still prevents
two actors from completing it. This is request replay protection, not proof of a call or WhatsApp delivery.
Engagement follow-up and timeline cursors preserve PostgreSQL fractional-second precision and offsets.
Migration `20261116081230_customer_interaction_nonretryable_follow_up_conflict` changes only the two explicit stale
follow-up exception SQLSTATEs in `record_customer_interaction` from40001 toPT409. The Worker still returns409 with
`FOLLOW_UP_VERSION_CONFLICT`, but the business conflict no longer invites PostgREST serialization retries.


R03 also closes the residual bulk-data route: `GET /api/operations/dashboard` now returns403 for the
customer-service workspace before reading any team or summary data. Existing admin, operations-manager and
Excel-uploader behavior is retained. The handler lives in `operationsReadService`; customer service continues to use
its dedicated engagement/customer-file reads and catalog-only intake reference data. This is a local correction,
not a statement about the currently deployed environment.

## Customer order link verification

The guest page at `/customer/access#<random-link>` exchanges an explicitly provisioned beneficiary link through the same-origin frontend gateway. The fragment is removed from the address bar. Existing project customers keep their protected `/customer` workspace.

| Method and path | Input and outcome |
|---|---|
| POST /api/customer/access/challenges | JSON `{link}`. A well-formed link returns 202 with an opaque challengeId. The server selects the attested recipient from the grant. Unknown and throttled links also return 202. Provider acceptance is not proof of delivery. |
| POST /api/customer/access/challenges/verify | JSON `{challengeId,code}`. One successful verification issues a 15-minute Secure, HttpOnly, SameSite=Strict guest cookie. Invalid, exhausted, expired or consumed challenges return 401. |
| GET /api/customer/access/session | Returns only the linked order reference; a missing, expired or revoked guest session returns 401. |

Opt-in via CUSTOMER_ORDER_ACCESS_ENABLED=true and a dedicated high-entropy Worker secret CUSTOMER_ORDER_ACCESS_SECRET (at least 32 characters). Sending requires the existing WhatsApp Cloud settings and the Arabic authentication template selected by WHATSAPP_ACCESS_CODE_TEMPLATE_NAME. Both POSTs require an allowed browser origin and a JSON payload of at most 1 KiB. All three routes use the authentication rate-limit policy. No staff role or project access is issued. Link issuance and beneficiary attestation are prerequisites and are outside these public routes.

### Staff management of guest links

Under `/api/customer-service/orders/:id/access-link`, GET reads the attested order name, eligible normalized contacts, current grant version/expiry and an opaque UUID revision. The client must echo the most recently read revision on mutation. POST requires explicit confirmation, the observed customer name, a selected stored contact and that revision. Success (201) returns the relative guest URL once. POST to the `/revoke` suffix requires the observed grant version and revision. A stale mutation returns 409; refresh the status before taking another action. The interface supports manual delivery of the newly issued link. Each mutation rechecks the active admin/customer_service workspace role and allowed origin. The same CUSTOMER_ORDER_ACCESS_ENABLED flag controls these routes.
