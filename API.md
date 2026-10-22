# API Contract

Last reviewed: 2026-10-15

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
- `POST /api/auth/password` — one-time browser password rotation for an authenticated managed account. Requires matching `newPassword` and `confirmPassword` values that satisfy the strong-password policy. A successful response persists the Supabase Auth password, clears `users.must_change_password`, revokes refresh sessions, clears both browser cookies, and requires login with the new password.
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

- `GET /api/projects`: bounded project list for `admin` and `operations_manager` workspaces.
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

All five school-registry endpoints require an authenticated `admin` or `operations_manager` workspace role. A caller without either role receives `403 { "message": "Project workspace access required" }`. `:id` must be a positive integer or the response is `400`. List endpoints use `page` and `pageSize` (the alias `limit` is also accepted), default to 1 and 50, and clamp the page size to 1-200.

- `POST /api/projects/:id/site-imports/preview` accepts `multipart/form-data` with one `file` part whose name ends in `.xlsx`. The file is limited to 5 MiB; the separate request `Content-Length` ceiling is 5 MiB plus 256 KiB for multipart framing. ZIP metadata is first checked for at most 256 entries, 16 MiB for any one original entry, and 32 MiB total original size. A bounded streaming validation then counts actual decompressed bytes without retaining entry contents, enforces the same size ceilings, and rejects declared/actual size mismatches before workbook parsing. The workbook must contain exactly one worksheet and at most 5,000 non-empty data rows. Required bilingual column aliases cover school code/name, an area code or name that resolves to this project, and non-negative PostgreSQL-range integer window/split quantities with at least one positive quantity; an aggregate quantity that would exceed that integer range is a blocking validation issue. Active project cities are resolved from `city_code`/`city_name`; East and West Dammam resolve to `dammam` while retaining their separate `education_office` labels. Missing city is allowed only for a single active project city; ambiguous, unknown, and out-of-scope cities are blocking issues. Address, coordinates, contact name/phone, notes, and education office are optional. A successful validation is `200` with `{ importId, projectId, status: "preview", sourceRevision, hasBlockingErrors, requiresVarianceReason, summary, areaReconciliation, issues }`. `summary` contains `rowCount`, `validRowCount`, error/warning and added/updated/unchanged/missing counts, `uniqueSchoolCount`, `windowUnitCount`, and `splitUnitCount`. Each reconciliation item contains the project area identity, imported and planned window/split totals, their deltas, and `status: "match"|"mismatch"`; each issue contains only `rowNumber`, `severity`, `code`, `fieldName`, `message`, and `safeValue`. Normalized rows, including stable project-area-city identity and education office, are persisted server-side and are not returned. Row validation errors still produce a persisted `200` preview with `hasBlockingErrors: true`; malformed multipart/XLSX/sheet input returns `400`, an unknown project returns `404`, duplicate active or already committed file content returns `409`, and request/file/archive/row-limit violations return `413`. This dynamic preview route uses the dedicated Excel rate-limit policy of five requests per minute.
- `POST /api/projects/:id/site-imports/commit` accepts JSON `{ "importId": "<uuid>", "expectedSourceRevision": 0, "varianceReason": "" }`; the reason is trimmed, may be blank when reconciliation matches, and otherwise must contain 10-2,000 characters. A mismatched reconciliation requires at least 10 characters. `expectedSourceRevision` must be a non-negative integer and must equal both the project's current revision and the revision captured by the preview. Success is `200` with `{ importId, projectId, status: "committed", sourceRevision, addedCount, updatedCount, unchangedCount, missingCount, uniqueSchoolCount, windowUnitCount, splitUnitCount }`. Invalid identifiers/revision or a reason longer than 2,000 characters return `400`; a reason of 1-9 characters returns `422`; a missing project or preview returns `404`; a stale revision, expired or already-consumed preview, or duplicate committed content returns `409`; blocking preview errors or a missing/short variance reason when area equipment totals differ from the plan return `422`.
- `GET /api/projects/:id/sites` accepts optional `areaId`, `cityCode`, `educationOffice`, `presence=present|missing_from_latest`, `status=active|inactive`, and a `q` search (trimmed to 200 characters) in addition to pagination. City and office predicates are applied in Supabase before `limit`/`offset`, so `total` is not a current-page aggregation. Success is `200 { sites, page, pageSize, total, totalPages }`. Each site has `{ id, projectId, projectAreaId, projectAreaCityId, cityCode, cityName, educationOffice, siteCode, siteCodeProvisional, version, name, status, sourcePresenceStatus, sourceRevision, lastSeenImportId, equipmentTargets, windowUnitCount, splitUnitCount }`; each equipment target includes its stable type id/code, planned and published-baseline quantities, source import, and source-presence status. Invalid area, city, presence, or status filters return `400`.
- `GET /api/projects/:id/site-imports` accepts pagination and returns `200 { imports, page, pageSize, total, totalPages }`. Each history item contains `{ id, projectId, fileName, status, sourceRevision, rowCount, validRowCount, errorCount, warningCount, addedCount, updatedCount, unchangedCount, missingCount, uniqueSchoolCount, windowUnitCount, splitUnitCount, previewedAt, expiresAt, committedAt }`.
- `GET /api/projects/:id/site-import-issues` requires a UUID `importId` query parameter plus optional pagination and returns `200 { issues, page, pageSize, total, totalPages }`. Each issue contains `{ id, importId, rowNumber, severity, code, fieldName, message, safeValue }`; the database query scopes the import through the requested project. An invalid or missing `importId` returns `400`.

Preview `sourceRevision` is an optimistic-concurrency token, not a client-selected revision. After a commit, clients refresh `GET /api/projects/:id`, the registry, and import history before presenting the new revision. Import commit is additive: a school absent from the newest committed workbook keeps its presence and quantities, and `missingCount` is informational only. This API does not delete a school or overwrite its operational `status`; removal is manual deactivation (below). The registry UI requests `status=active` unless the operator shows inactive schools.

#### Project schools (manual entry)

Schools can be created and maintained without a workbook. All routes require an authenticated workspace role; `:id` and `:siteId` must be positive integers (`:siteId` is matched numerically, so `/sites/form-options` never collides with a school). Writes require `Content-Type: application/json` (otherwise `415`), a body of at most 32 KiB (`413`), and an `Idempotency-Key` header matching `^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$` (`400`). Unknown body fields are rejected with `400 PROJECT_SCHOOL_FIELD_NOT_ALLOWED`.

| Route | Roles | Body |
| --- | --- | --- |
| `GET /api/projects/:id/sites/form-options` | admin, operations_manager | — returns `{ equipmentTypes: [{ id, code, nameAr, nameEn, unitName }], areas: [{ id, code, name, cities: [{ id, cityCode, nameAr, nameEn }] }] }` (active types, planned/active/on-hold areas, active cities). |
| `GET /api/projects/:id/sites/:siteId` | admin, operations_manager | — returns the school details, `version`, `siteCodeProvisional`, `stage`, `quantities: [{ equipmentTypeId, units, executedMinimum }]`, and `hasExecution`. |
| `POST /api/projects/:id/sites` | admin | `{ name, siteCode?, projectAreaId, projectAreaCityId?, educationOffice?, address?, latitude?, longitude?, contactName?, contactPhone?, engineerName?, engineerPhone?, supervisorName?, supervisorPhone?, guardName?, guardPhone?, notes?, quantities: [{ equipmentTypeId, units }], reason }` |
| `PATCH /api/projects/:id/sites/:siteId` | admin, operations_manager | `{ expectedVersion, name, siteCode?, projectAreaCityId?, ...same optional detail fields }` — the area is fixed after creation. |
| `PUT /api/projects/:id/sites/:siteId/quantities` | admin | `{ expectedVersion, quantities, reason }` |
| `POST /api/projects/:id/sites/:siteId/deactivate` | admin | `{ expectedVersion, reason }` |
| `POST /api/projects/:id/sites/:siteId/reactivate` | admin | `{ expectedVersion, quantities, reason }` |

`reason` is 10-1,000 characters. Names are 1-300 characters, ministry codes up to 80, phones up to 40 characters of digits, spaces, `+`, `(`, `)`, `-`; latitude and longitude are both present or both absent. Quantities are 1-50 unique `{ equipmentTypeId, units }` pairs with integer units 0-100,000. An empty ministry code on create assigns a provisional numeric code (from `90001` upward per project) with `siteCodeProvisional: true`; saving a real code clears the flag.

Every write returns `200 { siteId, siteCode, siteCodeProvisional, status, version, configurationVersionId, changeRequestId }`. When the project has a published configuration, create, quantity, deactivate, and reactivate commands publish a new configuration version through an automatically approved and applied change request in the same transaction; otherwise both ids are `null`. Errors: validation `400` (`PROJECT_SCHOOL_*_INVALID`, `*_REQUIRED`); role `403 PROJECT_SCHOOL_ACCESS_DENIED`; missing project/school `404`; `409` for `PROJECT_SCHOOL_VERSION_CONFLICT`, `PROJECT_SCHOOL_CODE_DUPLICATE`, `PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED`, `PROJECT_SCHOOL_HAS_EXECUTION`, `PROJECT_SCHOOL_ASSIGNED`, `PROJECT_SCHOOL_ALREADY_ACTIVE|INACTIVE`, `PROJECT_SCHOOL_CONFIGURATION_DRIFT` (an Excel import is not yet published), and `PROJECT_IDEMPOTENCY_KEY_REUSED`. Replaying the same key with the same body returns the original result.

#### Project configuration catalog

- `GET /api/projects/:id/configuration` returns the project configuration DTO with `project.catalogVersion`, the current bounded equipment catalog, and the selected/latest configuration snapshot. `configurationVersionId`, when supplied, must be canonical positive base-10 text; an invalid value is `400` and a valid scoped ID that does not exist is `404`.
- `PUT /api/projects/:id/configuration/catalog` is admin-only. It accepts `{ expectedCatalogVersion, areas, equipmentTypes }`, where the version is an explicit positive JSON integer and both arrays contain at most 200 items. An existing item carries its stable positive `projectAreaId` or `equipmentTypeId`; a new item uses a null or absent ID and receives its allocated stable ID in the response. Area text is capped at code 80, name 160, and parallel-group code 40 characters; equipment code/name/unit caps are 80/160/40. Dates, non-negative integer counts/order, and catalog statuses are validated. The complete payload must include every existing item. Omitted records are never deleted: callers explicitly use area `canceled` or equipment `inactive`. Success returns the allocated catalog plus its incremented `catalogVersion`.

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
- Live daily report: `GET /api/operations/daily-report` with a required `date`, `mode=monitoring|end_of_day`, bounded legacy issue pagination (`cursor`), bounded carry-forward pagination (`carryForwardCursor`), and optional complete export rows. The additive response preserves `summary`, `issues`, and legacy breakdowns while adding `executive`, `workload`, `managerPerformance`, `trend`, `carryForward`, versioned `policy`, and `dataQuality`. Scores and totals are calculated over the complete bounded Worker read and do not change with evidence pagination.
- Daily snapshots: `GET|POST /api/operations/end-of-day-snapshots`
- Orders: `GET|POST /api/operations/orders`, `GET /api/orders`
- Order update: `PUT /api/operations/orders/:id`, `PATCH /api/orders/:id`
- Status and lifecycle: `/status`, `/close-request`, `/close-otp`, `/close-approve`, `/cancel`
- Assignment: `/auto-assign`, `/auto-unassign`, `/assignment-review`, `/rematch-excel-codes`
- Assignment configuration: `GET|PUT /api/operations/assignment-settings`
- Planning reference data: `GET|PUT /api/operations/time-standards`, `GET|PUT /api/operations/area-clusters`
- Announcements: `POST /api/operations/announcements`
- Internal messages and WhatsApp chat: `/api/operations/orders/:id/messages` and `/whatsapp-chat`

Internal message creation atomically appends both `order_messages` and the service-order audit entry. Technicians may read or write only conversations for orders assigned to their own technician profile. A regional technician manager may additionally access orders assigned to members whose `manager_technician_id` points to that manager; unrelated technicians receive `403`.

`GET /api/operations/orders` supports bounded pagination plus `search`, `dateFrom`, `dateTo`, comma-separated
`status`, `cities`, `technicianIds`, `acTypes`, and `importMethods`, single `city`, `technicianId`, `source`, `warehouseReceipt`
(`received|not_received`), `sortBy`, and `sortDir`. The `search` value matches the request number, external SO/WO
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

- Excel preview/upload: `POST /api/operations/excel-import/preview-upload` and `/upload`
- Import job creation/status/process: `/api/operations/orders/import-jobs...`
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
`operationalDate`, and `slaRisk`. Search is submitted independently from the manager's list filters and still stays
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
technician and reject the opposite policy. Direct generic status updates to `completed` return `409`. Only a top-level technician manager may update warehouse
receipt, and the database RPC locks the order and revalidates current direct-team ownership before changing receipt
state and appending its order audit entry. Unassigned, cross-team, completed, and canceled orders are rejected.

Closure date rule (`edge-api/src/services/orderClosureDatePolicy.js`): an order can be closed only when its
`scheduled_date` equals today's calendar date in `Asia/Riyadh`. The rule applies to `/close-request`, `/close-otp`,
`/complete-internal`, `/close-approve`, generic `/status` updates to `completed`, and the technician Zamil middleware
`installed`/OTP routes. A rejection returns `409` with `code` `ORDER_SCHEDULE_DATE_NOT_TODAY` or
`ORDER_SCHEDULE_DATE_MISSING`, an Arabic `message` asking the user to update the order date first, and
`scheduledDate`, `today`, and `dateSource` (`zamil` or `local`). Zamil is the source of truth for provider order dates:
the Worker reads the live work order from Zamil before deciding, stores a changed date locally with a
`zamil_date_sync` audit entry, and falls back to the stored date only when Zamil cannot be read. A Zamil record
without a real installation, delivery, or pickup date counts as missing. No interactive user, including an active
system owner, can override the closure-date rule. Provider sync and desktop batch-status imports are exempt because they mirror
closures that already happened at the provider. The scheduled Zamil source sync also treats a real Zamil date as
authoritative for open orders, including orders that already have a technician or coordination note.
The browser proof-photo route accepts its optimized raster data URL, decodes it at the API boundary, and stores the
image bytes in the configured Supabase Storage or R2 service-photo area before saving photo metadata. Historical
raster data URLs already stored in photo metadata remain readable through the authenticated photo-view route; they
are never treated as external storage URLs.

## Customer Service, Products, and Bookings

- Customer file: `GET /api/customer-service/customer-file`. Phone searches return only that phone's bounded order and
  complaint context. Name or order-reference searches resolve one matching customer first, then reload that
  customer's orders and complaints by normalized phone; the browser does not load global lists and filter them.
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
  `complaintStatus`, `complaintStage`, and the last observed integer `version`; stale versions return `409`.
  New complaints are persisted independently from service orders. The response retains the existing complaint DTO
  shape during the frontend compatibility window.
- Regional complaint assignment: `PUT /api/operations/complaints/:id/manager-assignment` requires `admin` or
  `operations_manager` and accepts `{ managerTechnicianId, version, note }`. The selected technician must be an
  active top-level regional manager. The non-blank note and last observed version are mandatory; stale writes return
  `409`, an ineligible manager returns `422`, and the database commits the assignment, event, audit row, and manager
  notification atomically.
- Regional complaint queue: `GET /api/technician/complaints` is available only to an authenticated top-level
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
notification menu and allow the browser prompt. Browser activation renews a stored subscription when its
VAPID public key differs from the current key or cannot be verified. Native FCM registration uses the backend-only
`FIREBASE_SERVICE_ACCOUNT_JSON` plus the signed-in device's token-registration route. Verify an actual assignment,
a member's suspended task, and a new same-day order with separate Staging role accounts/devices; a successful
subscription response or Queue enqueue alone does not prove device receipt.

## Settings and Administration

Public reads include `GET /api/footer` and `GET /api/home-settings`. Administrative routes under `/api/admin/*` cover users, products, settings, audits, monitoring, order-source control, bookings, and technician-app controls. They require authenticated administrative authorization, not merely the `/admin` path.

`GET /api/admin/system-control/overview` is additionally restricted to an active database-backed `system_owner` grant. It is read-only and returns monitoring counters, Zamil synchronization health, and aggregate order-date quality without exposing order rows.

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

Managed user routes are `GET|POST /api/admin/users` and `PUT|DELETE /api/admin/users/:id`. Account deletion rejects the currently authenticated administrator, technician managers with members, and technicians with active orders.

### Tarkib Pro Android control

Tarkib Pro (`com.tarkibpro.operations`) is controlled independently from the older Kumeeltech application (`com.example.kumeeltech`).

- `POST /api/tarkib-pro/app-status` is the bounded runtime heartbeat. Device and version metadata are sent in a JSON body, never a query string. Production accepts it only through the trusted same-origin frontend proxy; the APK does not embed an administrative secret.
- `GET|PUT /api/admin/tarkib-pro/app-control` reads or updates the global switch, minimum version, disabled message, and check interval.
- `GET /api/admin/tarkib-pro/devices` and `PUT /api/admin/tarkib-pro/devices/:id` list, allow, or block individual installations.
- `GET /api/admin/tarkib-pro/logs` returns a bounded application event log.

The administrative endpoints require an active authenticated `admin` workspace role. The Worker is the authorization boundary; hiding a link in React is never sufficient. Every global switch or device-allowlist mutation records the authenticated administrator in the audit/event feed. A failed runtime-control read is fail-closed and returns `503`; it must never silently enable the Android application.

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

Push delivery is consumed by the Worker `assignmentPushOutbox` Queue branch and recovered
by the scheduled handler every five minutes. The Supabase adapter must expose the four
outbox dispatch/claim/finish RPCs; creating durable rows alone does not send a notification.
Apply `20261022225854_expire_stale_push_outbox.sql` before the runtime repair: pending push
attempts older than 24 hours, and expired leases of that age, become `failed_permanent`
with an expiry reason while inbox records remain unchanged. Active leases are preserved.
Assignment delivery resolves the canonical SO ID from the linked order; database IDs remain
routing metadata. Legacy queued assignment text is normalized to English on delivery.
The guarded Staging E2E waits for real cron/Queue consumption and a truthful terminal result,
not merely inbox creation or Queue enqueue. Provider acceptance still requires a phone test
for visible lock-screen receipt.
