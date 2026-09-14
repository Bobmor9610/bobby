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

**Layout — matches the customer-supplied reference template
(`ملخص تركيب مكيفات السبلت بالمنطقة الشرقية.xlsx`) rather than the
project-wide-CSV shape originally sketched here:**

- **One sheet per equipment type**, not one sheet with pivoted columns — e.g. a
  "سبلت" (split) sheet and a "شباك" (window) sheet, generated dynamically from
  whichever equipment types the project actually has (not hardcoded to these
  two names, though that's what exists today).
- Each sheet, matching the reference file's structure exactly:
  - Row 1: merged title across all columns (e.g. "حالة تركيب مكيفات السبلت —
    [project name]").
  - Row 2: column headers — م (row number), الرقم الوزاري (school code),
    اسم المبنى (school name), القطاع (education office), تم تركيبها (installed
    count for this type), تاريخ التركيب (installed date for this type) — then
    three more header cells this phase adds beyond the reference template:
    صور السريال نمبر, صور التركيب, صور الوحدات القديمة (evidence hyperlink
    columns, scoped to this equipment type's own installation evidence where
    the evidence itself is type-specific, otherwise the school's shared
    evidence — see note below).
  - Row 3: a totals row, with the "تم تركيبها" cell holding a live formula
    (`SUM(...)` over the data rows), exactly like the reference file's
    `SUM(E4:E998)` — not a precomputed static number, so the workbook stays
    self-consistent if a reviewer edits a cell.
  - Data rows, one per school that has a target for this equipment type,
    numbered sequentially in column 1. (Cell background shading, as in the
    reference file's zebra striping, is a styling feature the community
    edition of SheetJS does not write — content and structure match the
    template; row coloring does not. Column widths, merges, formulas, and
    hyperlinks — everything that carries information rather than decoration —
    are all supported and used.)
- Evidence hyperlinks: serial-number and old-unit evidence are recorded at the
  school level (not per equipment type in today's data model), so those two
  columns repeat the same school-level links on every equipment-type sheet
  that school appears on. Installation-evidence links, where more than one
  exists for a school, link to the *first* photo and state the count in the
  label (e.g. "Installation Photos (3)") — viewing every photo stays in the
  dashboard/gallery; this is the one place the export intentionally
  simplifies, since a spreadsheet cell can only carry one hyperlink.
- Links point at the existing authenticated evidence-stream endpoint
  (`/api/customer/projects/:id/evidence?evidenceId=...`) — same URLs the
  gallery already uses, so no new streaming path and no change to evidence
  access control.
- Response: `Content-Type` for `.xlsx`, `Content-Disposition: attachment;
  filename="installation-report-<project-code>.xlsx"`, matching the existing
  CSV export's header conventions (`csvResponse` in
  `projectReportingService.js`).
- Triggered by a plain "Export report" button/link in the customer portal —
  no confirmation dialog, no background job (project sizes here are hundreds
  of schools at most, well within a single synchronous request).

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

- No active `project_customer_access` row → the adapter returns `null` and both
  endpoints respond 404 "Project access not found" — matching the existing
  convention on every other customer dashboard endpoint (`getMyProject`,
  `getMySchool`), which deliberately doesn't distinguish "project doesn't
  exist" from "you don't have access to it."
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
- Backend service tests for the `.xlsx` endpoint: role gate, one sheet per
  equipment type with the right sheet names, correct row count and hyperlink
  targets per sheet, the totals-row cell holds a formula (not a static number),
  evidence-hidden-when-`can_view_evidence`-false case, empty project produces a
  valid empty workbook (one sheet per known equipment type, header row only).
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
