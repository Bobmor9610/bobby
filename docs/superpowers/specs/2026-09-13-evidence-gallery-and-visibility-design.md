# Evidence Gallery and Visibility Management — Design

## Context

Project execution evidence (photos/files attached to installation/inspection/closure events) currently works end to end but has two gaps flagged by product review:

1. **Customer experience**: evidence is a bare list of `<a>` download links — no in-page preview, no grouping, no indication of how many photos exist for a school before opening it.
2. **Publishing management**: `visibility` (`internal` | `client`) is decided once, at upload time, by whoever performs the site action (manager/admin). There is no way to correct a mistake later — no endpoint or UI to change a file's visibility after upload.

Backend storage (R2-backed, content-addressed object keys, 10MiB/5-file limits, `service_role`-only DB access) is already solid and out of scope for this phase.

This phase closes both gaps with the smallest change that fully addresses them — no server-side thumbnailing, no formal moderation queue (both explicitly deferred; see Rejected Alternatives).

## Goals

- Staff can change an evidence file's visibility (`internal` ↔ `client`) after upload, with an audit trail.
- Customers view evidence as an in-page image gallery with lightbox preview, not raw downloads.
- Customers see how many photos are available for a school before opening it.
- Staff get a lightweight upload experience improvement (preview + progress) while attaching evidence.

## Non-goals

- Server-side image resizing/thumbnail generation (Approach B, deferred — revisit if gallery load times become a real problem at higher volume).
- A formal moderation/approval queue before evidence can be marked client-visible (Approach C, deferred — the immediate-decision-plus-later-correction model covers the actual need).
- Changing the upload size/type/count limits, storage provider, or object key scheme.
- Grouping the project-wide activity feed by school (out of scope; the per-school detail page already groups evidence by school, which is what matters for this phase).

## Architecture

### 1. Backend: visibility change endpoint

New route: `PATCH /api/projects/:id/execution/evidence/:evidenceId/visibility`

- Role gate: `admin`, `operations_manager` (same roles that can already mark evidence client-visible at upload time in `ProjectActionDialog`).
- Request body: `{ "visibility": "internal" | "client" }`.
- Handler location: `edge-api/src/services/projectExecutionService.js`, alongside the existing `getEvidence`/`executeSiteAction` functions — new function `setEvidenceVisibility(request, projectId, evidenceId, env)`.
- Behavior:
  1. Validate `projectId`/`evidenceId` are positive integers and `visibility` is one of the two allowed values; 400 otherwise.
  2. Load the evidence row scoped to `project_id` (404 if not found or belongs to a different project).
  3. Update `visibility`, write an `audit_logs` row (`event_type: 'project_execution_evidence'`, `action: 'visibility_changed'`, `before_json`/`after_json` carrying the old/new visibility, actor identity) — same pattern already used by `execute_project_configuration_publication` and the customer-access RPCs.
  4. Return the updated evidence DTO (`{ id, visibility }` is sufficient — the caller already has the rest).
- No schema migration needed: `visibility` already exists with a check constraint on `project_execution_evidence`.
- Route registration: add to `routeMatcher.js` (pattern with `paramNames: ["id", "evidenceId"]`) and `routeHandlers.js`, following the same wiring used for the recently-added `customerProjectSchool` route — **and this is exactly the class of bug the last code review caught**, so the route/dispatcher param-forwarding must be exercised by an integration-style test (real matcher → real dispatcher → handler), not just a handler-level unit test with params supplied directly.

### 2. Shared frontend component: `EvidenceGallery`

New file: `frontend/src/components/EvidenceGallery.jsx` (+ `EvidenceGallery.css` or scoped styles added to an existing shared stylesheet — decide during implementation based on what's already imported where this is used).

- Props: `items` (array of `{ id, fileName, contentType, url, visibility? }`), `lang`, and an optional `onChangeVisibility(evidenceId, nextVisibility)` callback — **only passed by the staff-facing caller**, absent (and the toggle UI hidden) for the customer-facing caller.
- Renders:
  - A responsive grid of thumbnails for `image/jpeg`, `image/png`, `image/webp` items — plain `<img>` tags pointing at the existing evidence-streaming URL (no new image-serving path; the browser fetches the same bytes it would have downloaded).
  - `application/pdf` items render as a distinct "document" card (icon + file name) with a direct download link — never inside the image grid.
  - Clicking an image thumbnail opens an in-page modal (lightbox): larger view, prev/next navigation across the gallery's image items, `Escape`-to-close, focus trap for accessibility.
  - If `onChangeVisibility` is provided, each item shows a small visibility toggle/badge (e.g., "Internal" / "Visible to customer") wired to that callback.
- No new HTTP calls of its own for rendering — it's a pure presentational component driven by whatever evidence list its caller already fetched. `onChangeVisibility` is the only thing that triggers a network call, and that's the caller's `PATCH` invocation, not something buried in the component.

### 3. Customer-facing wiring

- `CustomerPortal.jsx` school detail view: replace the current `<a>`-list evidence section with `<EvidenceGallery items={evidence} lang={lang} />` (no `onChangeVisibility`).
- School list cards (`.customer-school-card`): add a small photo-count badge. The count comes from the same per-site data already returned by `getCustomerProjectSchool`/the sites page — if the paginated sites list (`read_project_customer_sites` RPC) doesn't currently return an evidence count per site, add one column to that RPC's result (a `count(*)` subquery against client-visible evidence for that site) rather than issuing N+1 requests from the frontend. This is the one place this phase touches the RPC from the previous phase, and only additively (one new integer column).

### 4. Staff-facing wiring

- `ProjectSchoolPage.jsx` evidence/history section: replace the raw link list with `<EvidenceGallery items={...} lang={lang} onChangeVisibility={handleVisibilityChange} />`, where `handleVisibilityChange` calls the new `PATCH` endpoint via `coreRepository.projects.setEvidenceVisibility(projectId, evidenceId, visibility)` and refetches (or optimistically updates) the execution data on success.
- Upload UX (`ProjectActionDialog`, `TechnicianProjectTasks`):
  - After file selection, render a row of thumbnail previews (`URL.createObjectURL`, revoked on unmount/replacement) with a per-file remove control, replacing the bare native file-input label.
  - During submission, show a progress indicator. Since these forms submit as a single `multipart/form-data` request, use `XMLHttpRequest` with `upload.onprogress` (fetch cannot report upload progress) for a real percentage; fall back to an indeterminate spinner if the request path doesn't go through XHR in a given call site.

## Data flow

Upload (unchanged): staff picks files → client-side preview shown → submit → existing `executeSiteAction` upload path → R2 storage + `project_execution_evidence` row (`visibility` set at this point as today).

Visibility change (new): staff clicks toggle in `EvidenceGallery` on a school page → `PATCH .../visibility` → row updated + audit log → UI reflects new state (optimistic or refetch, implementation's choice, but must reconcile with the server response, not just assume success).

Customer view (changed presentation, same read path): customer opens school detail → existing `getCustomerProjectSchool` call returns `evidence` (already filtered to `visibility='client'`) → rendered via `EvidenceGallery` instead of a link list. A visibility change made by staff takes effect on the customer's *next* load of that school (no realtime push in this phase — consistent with how the rest of the customer portal already works, no need to introduce a new consistency model here).

## Error handling

- Visibility PATCH failure (network, 403, 404, validation): surface an inline error near the toggle, leave the item in its last-known-good state, allow retry — no silent failures, no optimistic update left stranded if the server rejects it.
- Gallery image fails to load (deleted object, expired auth on the streaming URL, transient network error): show a broken-image placeholder tile with the file name, not a blank hole or a broken native browser icon; the rest of the grid keeps working.
- Upload preview: if `URL.createObjectURL` throws or the browser blocks it (rare), fall back to showing the file name only — never blocks the actual upload.

## Testing

- Backend: unit tests for `setEvidenceVisibility` (role gate, cross-project isolation, audit log write, invalid `visibility` value rejected) in the existing `projectExecutionService.test.js` style; a route-matcher + dispatcher integration test for the new pattern (mirroring the fix just made for `customerProjectSchool`) so a param-forwarding regression is caught here too.
- Frontend: `EvidenceGallery.test.jsx` covering grid rendering, PDF exclusion from the image grid, lightbox open/close/navigate, and the visibility toggle calling `onChangeVisibility` with the right arguments (and not rendering the toggle when the prop is absent).
- `CustomerPortal.test.jsx`: assert the school detail view renders `EvidenceGallery` and that a photo-count badge appears on a school card when the site data includes a count.
- `ProjectSchoolPage.test.jsx`: assert clicking the visibility toggle calls the new repository method and reflects a successful response.

## Rejected alternatives

- **Server-side thumbnails** (resize-on-upload, e.g. via Cloudflare Images): real infrastructure and cost addition; current file-size cap (10MiB) and moderate school counts don't justify it yet. Revisit if gallery load times become a measured problem.
- **Formal moderation/approval queue**: explicitly ruled out — the product decision is "immediate decision by the manager performing the action, correctable later," not a separate review step before anything can go client-visible.
