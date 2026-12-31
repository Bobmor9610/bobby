# Installation projects module (AC installation company), design

Status: design discussed with the owner in chat on 2026-12-31; screens approved from the mockups
(`mockups-v1.html`, four screens: project home, planning board, site page, technician phone).
Written 2026-12-31. Not yet approved as a whole document. Owner answers to the builder check added 2026-12-31.

## 1. Purpose and the why

RentIT has a projects section (schools for Zamil), but in practice the owner never used it to run
a project. Projects were built in the local desktop apps (Tarkeeb Pro, School Certificate Tracker)
and then uploaded to the site by an AI agent. The owner's words: the web section is hard to use,
hard to add schools, sites or a project to, has no planning board, and "is not smart": it does not
make the operations manager's job easier.

The goal is a projects module that the **operations manager** can run a whole installation project
from, every day, the way the local apps work, and that the technician managers and technicians use
from their phones. Communication about a site moves from WhatsApp into the system, with a
notification.

"Smart" means, concretely (owner's list):
- tracking the project: planned vs actual, what is late, the forecast finish;
- telling the technician manager or technician about problems and notes;
- site location and contact numbers on the site;
- a clear project and an orderly system;
- a good visual interface (the approved mockups).

## 2. Owner decisions (2026-12-31, chat)

1. Site types: schools, buildings and other things. Schools are the main case today.
2. Approach: a **new projects module inside RentIT**, whose logic comes from Tarkeeb Pro
   (`/home/bob/school/app`, see §4). Not a patch of the current section.
3. Everyone uses it; the operations manager is the intensive user. **All operations managers
   manage all projects and can create projects**; there is no per-project manager list.
4. Technicians and technician managers record what they installed. The operations manager approves
   the inspection. The exact inspection mechanism is to be decided later; this design ships a
   simple first version (§7.6) that can change.
5. Communication: inside the system, with a notification (replacing WhatsApp for site matters).
6. **No admin approval for project changes.** The operations manager manages the project: adds,
   edits and cancels sites and changes quantities alone. Every change carries a reason and is
   recorded. (This deliberately drops today's draft → proposed → published versions and the
   admin-only quantity rule.)
7. Teams: the plan assigns a site to a **technician manager (and their team)**. The technician
   manager distributes the work to their own technicians. Technician managers add their own
   technicians in RentIT today, and many have not added all of them yet, so the module must work
   when the manager records for the whole team.
8. The four mockup screens were approved as they are ("أعجبني كل شيء").

## 3. Goals, non-goals, anti-goals

Goals
- Create a project, add sites (one by one, from Excel, or from the local apps' export) and
  equipment lines, edit and cancel them, without any approval step.
- Plan sites onto technician-manager teams by day, with a system suggestion the manager approves.
- Record installation per equipment type from the phone; corrections are traceable.
- Show, from the same records: progress, the daily screen, "needs your decision now", per-area
  progress, required daily run rate and forecast finish.
- A thread per site for problems and notes, with push notifications; blockers with reason, owner
  and due date.
- Operations-manager inspection per equipment type, and a printable completion certificate per
  AC type from the existing Word template.

Non-goals (this design)
- Billing or Daftra invoicing from projects. The installed quantity is recorded so it can later
  be the basis for billing Zamil, but nothing financial is built here.
- The customer (Zamil) view of projects. The current `project_customer_access` portal pieces stay
  as they are and are not connected to the new module in this phase.
- Supply/warehouse management beyond a per-site "supply confirmed" readiness check.
- A native mobile app. The phone screen is the existing web app on a phone.
- WhatsApp sending. Notifications use the existing push/in-app channel only.

Anti-goals (would make this a failure even if it works)
- Numbers that disagree between screens (home, board, daily, reports).
- Any hard delete of a site, equipment line, install record or message.
- An approval queue or waiting step for the operations manager's own changes.
- A suggestion engine that changes an approved plan without the manager.
- Touching Production data, flags or schema without the owner's approval for that exact action.

## 4. What exists (verified on `origin/main` 96b3c0c0 and Production read-only, 2026-12-31)

Current projects domain (about 59 migrations): `projects`, `project_areas`, `project_sites`
(only `site_type = school` is used), `project_site_imports` (+ rows/issues),
`project_site_equipment_targets`, `project_configuration_versions` (draft → proposed →
published) with targets, change requests and command receipts, `project_plan_versions`,
`project_execution_teams` (+ members), `project_site_executions`, `project_execution_events`,
`project_execution_evidence`, `project_site_equipment_executions`, `project_site_contacts`,
`project_site_coordination`, `project_customer_access`. RPC `manage_project_school` creates a
draft, change request, approval and publication for a single school. There is also a separate,
unapplied "school operations" model, so the code carries two parallel designs.

Production (read-only check): 9 projects, 6 cancelled and 3 drafts (ids 10, 11, 12), none
published; 18 areas; 955 sites, all schools; 31 Excel imports, 0 manual entries; 11 configuration
versions; 244 execution rows. Last project created 2026-09-21. Execution rows per project: 6: 38 (5 installed), 7: 6 (2), 10: 61 (59 installed, last change 2026-11-22), 11: 17 (8); none inspected. Project 10 was used for recording as recently as 2026-11-22, so the
current section has real installation history that §9 must handle.

People and roles: `USER_ROLES` = admin, customer, customer_service, operations_manager,
excel_uploader, accountant, technician, provider_sync. A technician manager is a `technicians`
row with `team_role = 'manager'`; members have `team_role = 'member'` and `manager_technician_id` pointing at
their manager (`atomic_managed_technician_lifecycle`). Not every technician has a login.

Notifications: `edge-api/src/services/notificationsService.js` (push subscriptions + in-app).

Tarkeeb Pro logic to port (`/home/bob/school/app`, TypeScript domain modules): capacity,
planning and planningAllocation, schoolProximity/distance (Haversine), readiness, forecasting,
recovery, issueResolution, completionCertificate, serialNumbers, managementReports. Defaults:
4 split or 7 window units per team per day, 20-day target, installation mostly after school
hours.

School Certificate Tracker (`/run/media/bob/A4C9-7B30/installationDone`): one certificate per AC
type per school; statuses Not started, In preparation, Ready for signature, Awaiting school
signature, Blocked, Completed; Completed needs signing date and confirmer; Blocked needs reason,
next action, owner and due date; certificate generated from the original Word template; the
documents-receipt acknowledgment (up to 8 rows) uses the actual installed quantity.

Local apps export format (`/home/bob/school/RENTIT_SCHOOLS_EXPORT.md`): school_code, school_name,
area_name, window_units, split_units, address, latitude, longitude, contact_name, contact_phone,
notes. Parsed today by `edge-api/src/services/projectSiteImportParser.js`.

## 5. Approaches considered

1. **New module beside the old one, Tarkeeb Pro logic (chosen by the owner).** New tables and
   routes, a single source of truth per fact, no versions/approval chain. Old section hidden and
   kept read-only after the three drafts are moved. Cost: a migration set and a new UI; the old
   code stays until retired.
2. Rework the current section in place. Keeps the tables, but the version/publication chain,
   admin-only quantities and the two parallel models are exactly what makes it hard to use;
   removing them in place touches ~59 migrations and their RPCs, with higher risk for less gain.
3. Keep the local desktop apps as the tool and only sync to RentIT. Keeps what works for one
   person, but technicians cannot record from the field, there are no notifications and the
   operations manager stays the single point of data entry.

## 6. Data model

Naming: new tables use the prefix `work_` (my call) so they never collide with the old
`project_*` tables. All in `public`, RLS enabled, no direct client policies (the Worker reads and
writes with the backend key). `timestamptz` for instants, `date` for work days.

Core
- `work_projects`: id, name, customer_account_id (nullable FK), status (`active`, `completed`,
  `cancelled`), start_date, target_date, timezone (default Asia/Riyadh), created_by, created_at,
  cancelled_at/by/reason.
- `work_areas`: id, project_id, name, sort_order. Sites belong to an area (Qatif sectors etc.).
- `work_equipment_types`: id, project_id, code (`split`, `window`, others the manager adds),
  label_ar, default_daily_capacity_per_team. Seeded per project with split (4) and window (7).
- `work_sites`: id, project_id, area_id, site_type (`school`, `building`, `other`), site_code
  (unique per project; ministry code when known, else system number from a per-project sequence
  starting at 90001 as today), name, address, latitude, longitude, location_precision (`exact`,
  `approximate`, `unknown`), work_window (text, e.g. "14:00–20:00", plus optional allowed days),
  notes, lifecycle (`open`, `cancelled`, `closed`), cancelled/closed at/by/reason, created_by,
  created_at, source (`manual`, `excel`, `local_export`, `migrated`).
- `work_site_contacts`: id, site_id, role label (مدير المدرسة, مشرف, حارس …), name, phone (E.164
  normalized + display), sort_order. Several per site.
- `work_site_lines`: id, site_id, equipment_type_id, planned_qty (int ≥ 0), cancelled_qty
  (int ≥ 0). Unique (site_id, equipment_type_id).
- `work_site_readiness`: site_id + check code (`access_confirmed`, `appointment_agreed`,
  `supply_confirmed`, `old_units_removal_permitted`, `materials_available`), state (`ok`,
  `missing`, `n_a`), set_by, set_at, note.

Teams and plan
- `work_project_teams`: id, project_id, manager_technician_id (FK `technicians`, team_role
  manager), daily capacity override per equipment type (jsonb or child rows), active.
  Members are **not** copied: the team is the manager's current members in `technicians`.
- `work_plan_items`: id, project_id, site_id, team_id, work_date, equipment_type_id, qty,
  part_no / part_count (for a site split across teams or days), status (`draft`, `approved`,
  `withdrawn`), created_by, approved_by/at, source (`manual`, `suggested`). Only `approved` items
  are shown to teams.

Facts (append-only)
- `work_install_records`: id, project_id, site_id, equipment_type_id, team_id, work_date, qty
  (positive), recorded_by_user_id, recorded_for_technician_ids (int[], optional, may be empty),
  note, client_request_id (unique, for idempotency), created_at, voided_at/by/reason,
  replaces_record_id. A correction is a void plus a new record; nothing is updated in place.
- `work_inspections`: id, site_id, equipment_type_id, decision (`approved`, `returned`), qty
  approved, note, decided_by, decided_at.
- `work_certificates`: id, site_id, equipment_type_id, status (the six tracker statuses),
  signed_on, confirmer_name, blocked fields, generated_file_ref, updated_by/at.
- `work_threads` are per site; `work_messages`: id, site_id, author_user_id, kind (`note`,
  `problem`, `blocker`, `system`), body, attachments (storage refs), created_at; blocker fields
  (reason, owner_user_id, due_date, resolved_at/by/resolution).
- `work_site_events`: id, site_id (or project_id), actor, action (`site_added`,
  `site_edited`, `qty_changed`, `site_cancelled`, `site_restored`, `site_closed`, `plan_approved`,
  `install_recorded`, `install_voided`, …), before/after jsonb, reason, created_at. This is the
  site history shown on the site page and the audit trail.

Derived, never typed by a person
- installed_qty = sum of non-voided `work_install_records.qty` per site line.
- inspected_qty = latest approved inspection per site line.
- remaining_qty = planned_qty − cancelled_qty − installed_qty.
- site status (for display): `cancelled` / `closed` from lifecycle; else `inspected` when every
  active line is inspected; `installed` when installed = planned − cancelled for every line;
  `in_progress` when any install exists; `planned` when an approved future plan item exists;
  `ready` when all readiness checks are ok or n/a; else `new`. `blocked` is an overlay when an
  unresolved blocker message exists. Certificate states shown alongside.
- Project figures (home and daily screen) come from one read model (a SQL view or RPC) over these
  tables, so every screen reads the same numbers.

Invariants (enforced in the database, not only in the UI)
- planned_qty − cancelled_qty ≥ installed_qty for every line, at all times.
- An install record cannot be added to a cancelled or closed site, or for a qty that would exceed
  the remaining qty.
- No DELETE grants on any `work_*` table for application roles.

## 7. Behaviour

### 7.1 Creating a project
The operations manager (or admin) enters name, customer, start and target dates, areas and teams.
No per-area unit counts, school counts or parallel groups up front (that was part of what made the
old form hard); totals come from the sites. Equipment types are seeded with split and window.

### 7.2 Adding sites
Three entry paths, one validation function in the Worker:
1. Single site form on the project's sites page.
2. Excel upload: parse → preview table with errors, warnings and duplicates per row → the manager
   ticks what to save → commit in one transaction. Nothing is saved before the commit.
3. Local apps export (the RENTIT_SCHOOLS_EXPORT columns), through the same preview and commit.
   Reuse `projectSiteImportParser.js` for parsing.

Validation: name and area required; at least one equipment line with qty > 0; phone normalized;
coordinates inside Saudi Arabia bounds or flagged; duplicates detected first by site_code within
the project, then by same normalized name + area, then by distance < 150 m to an existing site
(warning, not a block). Missing code gives the next system number.

### 7.3 Editing
Contacts, location, notes, work window and readiness can change at any time. Quantity can be
raised at any time and lowered down to the installed quantity, never below. Every change requires a
reason for quantity changes (free text, short) and is written to `work_site_events` with before
and after. No approval. The admin can see the history; no notification to the admin is required
by this design (the owner chose "no admin approval"; a later digest is possible).

### 7.4 Cancelling
- Site with no installs: lifecycle → cancelled with reason; its draft and approved future plan
  items are withdrawn; the affected teams get a notification. It can be restored (lifecycle back
  to open, plan items not restored automatically).
- Site with installs: "close with installed quantity": cancelled_qty = remaining on each line,
  lifecycle → closed. Installed records stay; certificates for installed quantities still apply.
- Project cancel: applies the site rules to every open site, then status → cancelled. Project
  complete: allowed when every site is closed, cancelled or inspected.
- Nothing is ever hard-deleted.

### 7.5 Planning
- The board shows teams as rows and days as columns; unplanned sites listed above with readiness.
- Drag a site to a team/day creates a draft plan item. A big site can be split into parts across
  teams or days.
- "Suggest plan" ports Tarkeeb Pro's planningAllocation: only ready sites, respect team capacity
  per equipment type per day, group nearby sites (Haversine) for the same team on the same day,
  respect work windows, aim at the target date, never move approved items. Output is draft items
  only.
- "Approve plan" turns drafts into approved items and notifies each technician manager of their
  new tasks. Warnings (not blocks): over capacity, not-ready site, approved work on a blocked site.
- Moving an approved item creates a new approved item and withdraws the old one, and notifies the
  team.

### 7.6 Recording, the daily screen and inspection
- A technician manager sees their team's approved tasks for today and coming days. A technician
  with a login sees the tasks of their manager's team (they cannot see other teams).
- Recording: choose site and equipment type, enter quantity, optionally choose which of the
  manager's technicians did it, optional photos (existing storage path pattern). One record per
  submit; `client_request_id` makes a double tap safe.
- Correction: the recorder may void their own record on the same work day; after that only the
  technician manager or the operations manager, with a reason.
- When a site's lines are all installed, the site appears in the operations manager's inspection
  list. Inspection v1: per equipment type, approve or return with a note; a return notifies the
  team and the site goes back to in-progress view. Approval sets the certificate to
  "Ready for signature".
- Certificates: generated per AC type from the existing Word template (port from the tracker);
  status updates follow the tracker rules (Completed needs signed_on and confirmer).
- The daily screen and home page compute: planned vs actual today and to date, required daily run
  rate to finish by target date, last-3-days average, forecast finish date (Tarkeeb Pro
  forecasting), teams working today, per-area progress, and the "needs your decision" list
  (open blockers, tomorrow's planned sites not ready, sites awaiting inspection, teams far below
  plan today with their recorded reason).

### 7.7 Problems, notes and notifications
- Each site has one message thread. Kinds: note, problem, blocker. A blocker needs reason, owner
  and due date and stays on "needs your decision" until resolved.
- Who is notified: messages on a site notify **every operations manager** (owner, 2026-12-31: all
  operations managers manage all projects, no per-project membership) and the
  technician manager of every team with an approved plan item on that site, plus anyone mentioned;
  never the author. Plan approval/withdrawal and inspection returns notify the team's manager.
- Delivery uses `notificationsService` (push + in-app list). A notification failure never blocks
  the write.

## 8. Permissions

| Action | admin | operations_manager | technician (manager) | technician (member) |
|---|---|---|---|---|
| Create/cancel/complete project | yes | yes | no | no |
| Add/edit/cancel sites, change qty | yes | yes | no | no |
| Readiness checks | yes | yes | yes, own team's sites | no |
| Plan and approve plan | yes | yes | no | no |
| See tasks | all | all | own team | own manager's team |
| Record install | yes | yes | own team's planned sites | own manager's team's planned sites |
| Void own record same day | — | — | yes | yes |
| Void any record | yes | yes | own team | no |
| Inspect, certificates | yes | yes | no | no |
| Post messages | yes | yes | sites of own team | sites of own team |

All writes go through new Worker routes (`routeMatcher.js` → handlers → a `workProjectsService`),
with `securityGateway`, rate limits, request size limits, request IDs and audit events.

## 9. Old section and data

- Build the new module behind `WORK_PROJECTS_HTTP_ENABLED` (Worker) and a matching frontend
  switch; Staging first, off in Production.
- **No data migration** (owner, 2026-12-31): all earlier projects are fully completed. The new
  module starts empty; the old projects' records (including the partial install history in
  projects 6, 7, 10, 11) stay where they are, read-only, as an archive.
- When the new module is switched on, hide the old projects UI (an archive link for admin is
  enough) and keep its tables read-only. No drops in this design.

## 10. Constraints

- Hard rules from `AGENTS.md`/`CLAUDE.md`: no Production deploy, migration, flag change or DB write
  without the owner's approval for that exact action; Staging isolated; secrets never in arguments.
- Arabic RTL UI, CRA React 18 frontend, Cloudflare Worker, Supabase Postgres.
- Phone screen must work on a mid-range Android phone over mobile data.
- Required verification lists in `AGENTS.md` for Worker and frontend changes; Supabase advisors
  after Staging schema changes.

## 11. Left to the builder

- Exact column types, indexes (from measured queries), and whether the read model is a view or an
  RPC.
- Splitting the work into PRs (suggested: schema + site CRUD/import → planning → recording and
  daily screen → messages/notifications → inspection/certificates → migration of drafts).
- How much of Tarkeeb Pro's TypeScript can be copied into the Worker versus rewritten in JS.
- Map provider for the site location (a link to Google Maps from coordinates is enough for v1).
- UI component structure, following the approved mockups.

## 12. Builder-check answers (my calls, 2026-12-31; owner may override)

1. **Inspection "return" is a rework flag, not a quantity change.** Returning keeps installed
   records; the site line shows "returned for rework" with the note until the team marks it
   "fixed", which puts it back in the inspection list. If the count itself was wrong, the
   operations manager or technician manager voids the wrong record (§7.6) so the team can record
   again. `work_inspections.qty_approved` always equals installed at decision time.
2. **Readiness checks start as `not_checked`.** Only an explicit `missing` blocks; the suggestion
   includes `not_checked` sites with a warning. The sites page has a bulk "mark checks" action
   for selected sites. Technician managers may set readiness on any site of the project they have
   a team in.
3. **Capacity belongs to the technician manager across all projects.** Suggestion and approval
   warnings count approved plan items of the same manager on the same day in every active project.
4. **Recording rule.** A team may record on a site where it has any approved plan item (any date,
   early or late), up to the site line's remaining quantity, even above that item's planned qty.
   Admin and operations manager may record on any open site. "Planned vs actual" for a day uses
   the work_date of the record against plan items of that date.
5. **Certificates.** Templates are copied from the tracker's `src/assets/completionCertificateTemplate.docx`
   and the receipt template into the frontend assets (after owner approval of this design), and
   filled in the browser as the tracker does. Certificates exist for split and window only in v1;
   other equipment types have none. The documents-receipt sheet selects up to 8 completed
   certificate rows from any sites of the project, as in the tracker, using actual installed
   quantity.

## 13. Field-practice additions (owner approved 2026-12-31: items 1–6 in v1, 7–9 later)

These come from comparing the design with Tarkeeb Pro (`src/domain/types.ts`, `readiness.ts`,
`serialNumbers.ts`) and common split/window commissioning and handover checklists. Where they
conflict with earlier sections, this section wins.

1. **Deliveries.** New `work_deliveries`: id, site_id, equipment_type_id, qty, planned_date,
   delivered_at, status (`scheduled`, `in_transit`, `delivered`, `partial`, `problem`), vehicle,
   driver, reference_number, receiving_person, note, created_by. delivered_qty per line is
   derived (sum of delivered/partial). The site page "المورَّد" column reads it. Readiness check
   `ac_delivered` is derived: delivered_qty ≥ remaining planned for the plan item's quantity.
   Recording an install above delivered_qty is a warning, not a block.
2. **Serial numbers.** New `work_unit_serials`: id, site_id, equipment_type_id, unit_part
   (`split_indoor`, `split_outdoor`, `window`), serial (normalized key unique per project),
   model, photo_ref, install_record_id (nullable), recorded_by, created_at, voided_at/by/reason.
   A split unit has an indoor and an outdoor serial; window has one. Capture from the phone with a
   label photo; port `serialSuggestions` / `validateReviewedSerial` for OCR text suggestions
   (OCR itself may be a later step; manual entry plus photo is enough for v1). Serials are
   optional per record but the inspection checklist shows "serials captured X / installed Y".
   Export per project (port `serialExport`).
3. **Richer daily record.** `work_install_records` gains removed_old_qty (int ≥ 0), start_time,
   finish_time. A team-day note `work_team_days` (team_id, work_date, delay_minutes, delay_reason
   from the fixed list: delivery_delay, school_access, school_coordination, material_shortage,
   electrical_issue, drainage_issue, technical_issue, vehicle_transport, team_absence,
   client_instruction, additional_work, other, plus free note). "Teams far below plan" on the home
   page shows this reason; reports group delays by reason.
4. **Inspection checklist.** Per equipment type the project has a checklist (seeded: test run OK,
   drain test with water OK, no leaks, site clean, remote/controller works, unit labelled, photos
   of indoor and outdoor unit). Items are editable per project; no hard-coded pressure or vacuum
   values (they vary by manufacturer). `work_inspections` stores the checklist result as jsonb with
   each item ok/not ok/n_a and photos; approve requires all mandatory items ok or n_a.
5. **Readiness = Tarkeeb Pro's eight conditions.** access_confirmed, install_date_agreed,
   ac_delivered (derived, item 1), qty_available, location_understood, removal_permitted,
   materials_available, no_blocking_issue (derived from open blockers). The project chooses which
   are mandatory. The operations manager may override a missing mandatory condition with a reason;
   the override stays visible on the site and the board. §12.2 (`not_checked` does not block)
   still applies.
6. **Offline recording on the phone.** Install records, serials and messages written while
   offline are queued in the browser (IndexedDB) with their `client_request_id` and sent when the
   connection returns; the server treats a repeated id as the same write. The phone shows
   "waiting to send (n)". Photos upload with the queued item.

Later (not v1): 7. post-handover complaints and warranty cases linked to site and serial;
8. materials consumed per site, including extra copper, later linked to the accounting copper
claims; 9. a per-site difficulty factor (floor height, crane) that lowers team capacity.
