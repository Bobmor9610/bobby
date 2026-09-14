# Customer Installation Report & Dashboard — Design

## Context

This is the first of several sub-projects reshaping the school-projects area into a
self-service customer experience:

1. **This phase**: rich installation report — self-service Excel export and a visual
   dashboard, both built on evidence photos (serial number + installation) and
   equipment completion data that already exist in the system.
2. **Later, separate phase**: a PDF completion certificate per school.
3. **Later, separate phase**: an engineering workflow change — closing a school
   (`close_site`) moves from `operations_manager`/`admin` to the assigned technician,
   because the current operations-manager-closes model isn't matching how the team
   actually works.

Today, when the customer wants a report, they ask a staff member, who manually
pulls data. A CSV export already exists (`GET /api/projects/:id/reports/progress?format=csv`,
customer-accessible), but it's an equipment-quantity report — one row per
school/equipment-line, no photo references, no completion picture beyond numbers.
The customer explicitly wants installation photos, serial-number photos, and a
richer picture of each school in the file or a dashboard, without needing to ask a
person for it.

## Goals

- Customer can export a self-service Excel report: one row per school, covering
  equipment completion and hyperlinks to the school's serial-number and
  installation photos.
- Customer can see the same information as a visual dashboard inside the existing
  customer portal — no new route, no separate product surface.
- Both surfaces (Excel, dashboard) are powered by one backend data source, so they
  never drift apart and the certificate phase (later) can reuse the same query.

## Non-goals

- PDF completion certificates (separate phase).
- Changing who can close a school / the `close_site` role gate (separate phase).
- Embedding actual image bytes in the spreadsheet — links only, per the customer's
  stated preference (lighter file, works in any Excel viewer, no format headaches).
- A new dedicated route/section for reports — this extends the existing customer
  portal (`CustomerPortal.jsx`).
- Real-time/streaming report data — the report reflects the data at the moment of
  export/view, consistent with how the rest of the customer portal already works
  (no push updates elsewhere either).

## Architecture

### 1. One new customer-scoped RPC: the shared data source

`read_project_customer_installation_report(p_project_id bigint, p_customer_user_id bigint)`

Unlike `read_project_customer_sites` (paginated, for browsing), this returns
**every** school in the project in one payload — it's a report, not a list view.
Access-gated identically to the existing customer read paths: requires an active
`project_customer_access` row; `can_view_evidence` gates whether evidence
arrays are populated (mirrors `read_project_customer_sites`'s existing gate,
closing the same disclosure gap that migration already fixed for counts).

Per school, returns:
- Identity: `school_code`, `school_name`, city (code/nameAr/nameEn), `education_office`.
- Execution (school-level): `stage`, `assigned_at`, `delivered_at`, `installed_at`,
  `inspected_at`, `closed_at` — when the school as a whole crossed each stage.
- Equipment **by type**, not summed: one entry per equipment type the school has
  (today that's `split` and `window`/`شباك`, but the report doesn't hardcode the
  set — it reflects whatever `project_equipment_types` the project actually uses),
  each `{code, nameAr, nameEn, baselineUnitCount, deliveredUnitCount,
  installedUnitCount, acceptedUnitCount, installedAt}`. `installedAt` here is the
  per-equipment-type installation date/time — already tracked today on
  `project_site_equipment_executions.installed_at` (set whenever that type's
  installed count is recorded) but never previously surfaced to the customer. This
  is what answers "how many split vs. window units, and on which day" — the
  customer's actual question — so the report must not collapse this into a
  project-wide sum or a single school-level date.
- Evidence: three arrays — `serialNumberEvidence`, `installationEvidence`,
  `oldUnitEvidence` — each `[{id, fileName}]`, filtered to `visibility = 'client'`,
  empty for every school when `can_view_evidence` is false.

This is a `security invoker` function following the existing pattern (e.g.
`read_project_customer_sites`), `set search_path = ''`, no writes, no audit log
needed (a read).

### 2. Excel export endpoint

`GET /api/customer/projects/:id/installation-report.xlsx`

- Role gate: `customer`, scoped to their own linked project (same authorization
  shape as every other `/api/customer/*` route).
- Calls the new RPC, then renders a real `.xlsx` workbook server-side using
  SheetJS (`xlsx` npm package, community edition) — pure JS, writes to an
  `ArrayBuffer` via `XLSX.write(wb, { type: "array" })`, no filesystem or
  Node-only APIs, so it runs on Cloudflare Workers like the rest of `edge-api`.
- One row per school. Fixed columns: School code, School name, City, Education
  office, Stage, Assigned/Delivered/Inspected/Closed dates (school-level).
  Then, **per equipment type present in the project** (dynamically derived from
  the report payload — not hardcoded to split/window, though that's what exists
  today), a repeated column group: "`<Type>` Baseline", "`<Type>` Delivered",
  "`<Type>` Installed", "`<Type>` Accepted", "`<Type>` Installed Date" — this is
  what directly answers "how many split vs. window units, and on which day."
  Finally, three hyperlink cells: "Serial Number Photos (N)", "Installation
  Photos (N)", "Old Unit Photos (N)". Since a cell can carry only one hyperlink,
  when a school has multiple photos in a category the link opens the *first* one
  and the label states the count; viewing every photo still happens in the
  dashboard/gallery — this is the one place the design intentionally simplifies.
- Links point at the existing authenticated evidence-stream endpoint
  (`/api/customer/projects/:id/evidence?evidenceId=...`) — same URLs the gallery
  already uses, so no new streaming path and no change to evidence access
  control.
- Response: `Content-Type` for `.xlsx`, `Content-Disposition: attachment;
  filename="installation-report-<project-code>.xlsx"`, matching the existing CSV
  export's header conventions (`csvResponse` in `projectReportingService.js`).
- Triggered by a plain "Export report" button/link in the customer portal —
  no confirmation dialog, no background job (project sizes here are hundreds of
  schools at most, well within a single synchronous request).

### 3. Dashboard: extend the existing customer portal

`CustomerPortal.jsx`'s `customer-analytics` section already shows stage counts and
a closure-rate progress bar (from the existing progress report). This phase adds an
"installation coverage" block fed by the new RPC's payload (fetched once per
project view, same lifecycle as the existing dashboard data):

- Coverage stats: % of schools with at least one serial-number photo, % with at
  least one installation photo — two more `<progress>` bars alongside the existing
  ones, same visual language.
- An installed-units-by-type summary: total installed count per equipment type
  across the whole project (e.g. "Split: 340 installed", "Window: 210 installed"),
  answering the same split-vs-window question at a glance before drilling into
  any one school.
- A per-school breakdown: reuse the existing school list (`customer-school-card`)
  and add small icon/count badges for each evidence category (extending the
  photo-count badge already shipped in the evidence-gallery phase, which currently
  shows one combined count — this phase splits it into the three per-category
  counts using data already available per school). The school detail view's
  existing per-type equipment table (`equipmentLines`, already showing
  baseline/delivered/installed/accepted per type) gains an "Installed date"
  column. This needs one small additive change outside the new report RPC:
  `getCustomerSite`'s existing `project_site_equipment_executions` select (used
  by the school-detail page today) currently omits `installed_at` — this phase
  adds it there too, so the per-school page and the project-wide report/export
  agree on the same date without a second round trip.
- The "Export report" button lives here, next to the coverage summary.

No new page, no new route: this is additive JSX inside the existing project-detail
view.

## Data flow

Customer opens their project in the portal → existing dashboard load fires (as
today) → a new call fetches the installation-report payload once → dashboard
renders coverage stats and per-school badges from it → clicking "Export report"
hits the `.xlsx` endpoint directly (browser download), independent of whatever
is currently rendered (always fetches fresh).

## Error handling

- RPC access-denied (`PROJECT_CUSTOMER_ACCESS_REQUIRED`) → existing 403 pattern,
  matching every other customer route.
- Empty project (no schools yet) → valid empty report: dashboard shows 0%
  everywhere, Excel export still generates a valid (headers-only) workbook rather
  than erroring — consistent with how an empty CSV export already behaves.
- Excel generation failure (unexpected) → 500 with the same generic error
  envelope every other endpoint uses; nothing user-specific to expose.
- Dashboard fetch failure → same retry affordance already used elsewhere in
  `CustomerPortal.jsx` (inline error + retry button), not a page-level crash.

## Testing

- Migration content test for the new RPC (mirrors the pattern used for
  `read_project_customer_sites`): access gate present, `can_view_evidence` gate on
  evidence arrays, additive/new function (not a body-only replace of anything
  existing).
- Backend service tests for the `.xlsx` endpoint: role gate, correct row count and
  hyperlink targets, per-equipment-type columns and installed dates are not
  collapsed into a project-wide sum, evidence-hidden-when-`can_view_evidence`-false
  case, empty project produces a valid empty workbook.
- Frontend: `CustomerPortal.test.jsx` — coverage stats render from the new payload,
  per-school badges show the three category counts, "Export report" triggers the
  right request/link.

## Rejected alternatives

- **Embed images directly in the spreadsheet**: heavier file, slower to generate,
  and the customer explicitly asked for links. Rejected per their stated
  preference.
- **Separate new route/section for reports** (e.g. a dedicated "reports" area
  outside the current customer portal): more product surface to maintain for no
  clear benefit here — the customer's underlying ask was "the *information*
  I need," not "a new place to go." Rejected in favor of extending the existing
  portal.
- **Client-side (browser) Excel generation** from already-fetched data: would
  avoid a new backend endpoint, but breaks the "one shared data source" principle
  (the dashboard and export would independently re-derive the same aggregates,
  risking drift) and doesn't set up cleanly for the certificate phase, which will
  need server-side rendering regardless. Rejected in favor of a server-side
  endpoint reusing the same RPC payload.
