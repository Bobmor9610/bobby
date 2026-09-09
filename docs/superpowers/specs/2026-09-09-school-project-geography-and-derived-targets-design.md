# School Project Geography and Derived Targets Design

**Status:** Approved direction, pending written-spec review  
**Date:** 2026-09-09  
**Scope:** School project geography, Eastern-only conversion of `SCHOOL-AC-2026`, source-driven school/device totals, and national defaults for future projects

## Goal

Make the current `SCHOOL-AC-2026` project an Eastern Region project with explicit cities and education offices, while making future school projects national by default and able to select any Saudi region and its cities. School and device totals must come from the committed school registry rather than manual planning fields.

## Decisions

1. The current project is Eastern-only. Existing Jeddah, Taif, Madinah, Yanbu, Mahd, Al Ula, Makkah, Qunfudhah, and Al Lith project areas are retired as `canceled`; they are not deleted.
2. The central `operational_regions` and `operational_cities` catalogs remain the canonical Saudi geography. The project domain references them instead of creating another country/city catalog.
3. `project_areas` remain execution and scheduling units. Each area receives a nullable canonical `region_code`; the current `EST` area links to `eastern`.
4. A project-specific `project_area_cities` relation controls which canonical cities are enabled under each execution area. This relation has stable identity, active/inactive status, ordering, optimistic versioning, and audit history.
5. Each school stores a canonical project-area city identity and an optional education-office label. City and education office are separate concepts.
6. Future projects default to `scope_type = 'national'` and `country_code = 'SA'`. A regional project is an explicit choice. National means the administrator may select any canonical Saudi region/city; it does not pre-create fake targets or schools.
7. Aggregate device quantities and school counts are derived from the current committed registry and immutable configuration site baselines. They are never accepted as authoritative browser input.

## Existing Problem

The original project template mixes execution areas, cities, and manually entered planning counts. `project_sites` currently has only `project_area_id` and a free-text address. The Eastern workbook's education-office value is therefore written into `address`, and every row is assigned to the single `EST` area. The configuration UI then displays `targetSchools` as an editable number even though validation requires it to equal the count of committed schools with a positive baseline for that equipment type.

This produces three misleading outcomes:

- western cities remain visible after adding Eastern because the catalog mutation was additive;
- Eastern cities cannot be filtered or managed as structured data;
- an administrator is asked to type a value that the backend later derives and validates independently.

## Data Model

### Projects

Add to `projects`:

- `scope_type text not null default 'national'` with `national|regional` constraint;
- `country_code text not null default 'SA'` with a bounded uppercase country-code constraint;
- `scope_region_code text null references operational_regions(code)`; required only for regional projects.

The current project becomes `regional`, `SA`, `eastern`. New projects default to `national`, `SA`, with no single scope region.

### Project areas

Add `region_code text null references operational_regions(code)` to `project_areas`. New area creation requires a canonical region code. Existing rows can remain null only during migration; active/planned rows in newly saved catalogs must have one.

The current `EST` area links to `eastern`. The nine western rows transition to `canceled` through the audited catalog command after Staging verification. No physical deletion is allowed.

### Project cities

Create `project_area_cities`:

- `id bigint identity primary key`;
- `project_id bigint not null`;
- `project_area_id bigint not null`;
- `city_code text not null references operational_cities(code)`;
- `status text not null` with `active|inactive`;
- `sort_order integer not null default 0`;
- `version integer not null default 1`;
- timestamps;
- composite foreign key to the owning project area;
- unique `(project_id, project_area_id, city_code)`;
- indexes for area/status/sort and city lookup.

The database command verifies that the selected city belongs to the area's canonical region. City activation/deactivation is audited and uses optimistic locking and idempotency.

### Schools

Add to `project_sites`:

- `project_area_city_id bigint null` referencing `project_area_cities` with `on delete restrict`;
- `education_office text not null default ''`;

The import command, not React, resolves the workbook city code against the active project-area city list. It verifies that the city belongs to the selected area and persists the stable identity. Existing rows remain readable while backfill is incomplete.

## Eastern Source Mapping

The supplied files contain 406 reconciled schools. Their office labels map as follows:

| Source label | Canonical city | Education office |
|---|---|---|
| `شرق الدمام` | `dammam` | شرق الدمام |
| `غرب الدمام` | `dammam` | غرب الدمام |
| `الشرقية والاحساء / الاحساء` | `ahsa` | الأحساء |
| `القطيف` | `qatif` | القطيف |
| `الخبر` | `khobar` | الخبر |
| `بقيق` | `abqaiq` | بقيق |
| `الخفجي` | `khafji` | الخفجي |
| `الجبيل` | `jubail` | الجبيل |
| `راس تنورة` | `ras_tanura` | رأس تنورة |

`العديد` is not mapped automatically until its intended canonical city/governorate is confirmed. `الجنوبية / جازان` is outside the Eastern project scope and becomes a blocking import issue. Neither row may be silently assigned to Eastern.

The generated workbook adds `city_code`, `city_name`, and `education_office` columns. `address` returns to being an address field; it is not used as a city/office surrogate. Older workbooks without city columns remain previewable only when the project area resolves to exactly one active city; otherwise preview reports a blocking `city_required` issue.

## Source-Driven Counts

The committed school registry is the source of truth:

- **Unique schools:** count of current `project_sites` rows, counted once per school.
- **Schools with window units:** count of schools where the window baseline is greater than zero.
- **Schools with split units:** count of schools where the split baseline is greater than zero.
- **Device totals:** sums of the corresponding current site/equipment baselines.

Because one school may contain both equipment types, the two equipment-specific school counts must not be summed and labelled as unique schools.

The configuration API derives `targetUnits` and `targetSchools` from `siteTargets` before validation and persistence. Browser-supplied values for these fields are ignored or rejected when they differ. The UI renders both as read-only source values. Administrators edit only operational assumptions such as teams, productivity, dates, risk buffer, and sequencing.

Before the first registry import, derived counts are zero and are valid for a draft. A proposal or published baseline requires a committed source revision and a complete site/equipment matrix.

## Backend Commands and Authorization

Add a focused project-geography service and named Supabase adapter operations. Do not extend the legacy application monolith.

Admin-only commands:

- save project scope;
- save project-area region mapping;
- activate/deactivate project cities;
- retire old project areas.

Admin and operations-manager reads:

- list available canonical regions/cities;
- read project geography and derived registry totals.

Every mutation requires:

- backend role authorization;
- bounded JSON parsing;
- `Idempotency-Key`;
- expected integer version;
- database row locking;
- immutable before/after audit entry;
- no direct React writes to Supabase.

## User Experience

### Current project

The configuration page shows:

- scope badge: `إقليمي — المنطقة الشرقية`;
- one active execution area: `المنطقة الشرقية`;
- a city-management section with active Eastern cities;
- schools and devices as calculated cards and a city breakdown;
- western areas only inside the audit/history view as canceled records, not in active planning filters.

### Future project wizard

The wizard defaults to `مشروع وطني`. The administrator selects one or more Saudi regions, then cities. Selecting a region never invents schools or device quantities. A `مشروع إقليمي` option restricts selection to one region.

The old hard-coded western quantities are removed from the default template. New projects start with zero derived counts until a source workbook is committed.

### Registry and reporting

Registry filters become Region → City → Education office. Preview reconciliation shows unique schools and per-equipment school/device counts by city. Execution, customer portal, and project reports use the same resolved city identity and never parse location from free text.

## Migration and Release Safety

1. Add schema and RPCs as additive migrations with RLS enabled and service-role-only mutation access.
2. Deploy code and migrations to Staging while locked.
3. Seed a Staging project fixture and test national project creation, Eastern city selection, import preview/commit, derived counts, filtering, and audit history.
4. Run migration parity, Supabase advisors, frontend/Worker tests, and all five Staging gates.
5. Take and verify a Production backup before any Production migration or project-data mutation.
6. Apply additive migrations to Production.
7. Run the audited Eastern-scope operation: set project scope, map `EST`, activate approved Eastern cities, and cancel the nine western areas.
8. Do not import the two source workbooks automatically. Produce a corrected one-sheet registry, surface the two unresolved source labels, and require explicit preview/commit review.
9. Verify Production API/frontend health, project geography, audit rows, counts, and SLO monitor.

Rollback never deletes imported or historical data. Application rollback tolerates nullable new columns. Data rollback reactivates prior areas through the same audited command if the owner explicitly requests it.

## Tests and Acceptance Criteria

- A national project can select cities across multiple canonical Saudi regions.
- A regional project rejects cities outside its selected region.
- A city cannot be attached to an area whose canonical region differs.
- East and West Dammam schools resolve to `dammam` while keeping distinct education-office labels.
- Jazan and an unknown location block Eastern import rather than being silently accepted.
- A workbook row without a city blocks when more than one active project city exists.
- The current project exposes only Eastern in active planning after the audited conversion.
- Existing western areas remain queryable in audit history as canceled.
- Unique-school totals count each school once even when it has both window and split units.
- Per-equipment school and unit totals exactly match committed site baselines.
- React cannot override derived unit or school counts.
- Registry, execution, customer portal, and reports display the same city and office values.
- All schema tables have RLS; all mutations fail closed without the correct role, version, idempotency key, and project scope.

## Out of Scope

- Changing technician coverage semantics.
- Automatically assigning teams from city selection.
- Publishing a project baseline without an approved source import.
- Treating education offices as canonical Saudi cities.
- Importing the unresolved `العديد` or out-of-scope Jazan row without review.
