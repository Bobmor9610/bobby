# Direct selectable PDF repair — 2026-11-09

Owner requested restoration of the missing task PDF action, selectable Arabic PDF text, direct downloads, and deployment.

## Cause and implementation

The live operations detail component omitted the task export action, and the generic/dispatch exporters rendered report DOM into raster images. Restore the action for the existing admin/operations assignment-management roles. Export the selected task, its effective date, SO identity, and device model/capacity breakdown.

`frontend/src/utils/downloadTextPdf.js` writes actual text and vector table borders with the existing installed jsPDF runtime, an embedded locally served DejaVu font, Arabic shaping, pagination, repeated table headers, and page numbers. Reports download with `doc.save`; no print window is required. Vendor/font licenses are served beside the assets. `frontend/scripts/prepare-pdf-assets.mjs` prepares runtime assets before development/build. No external PDF service or API/database changes are involved.

## Verification

- Browser: restored desktop/mobile action; actual task and end-of-day PDF downloads; no popup/print window. Synthetic authenticated API fixtures only; no customer data was read or written.
- Downloaded task PDF: A4 portrait, Arabic visibly shaped, SO/model and normalized Arabic extracted with `pdftotext`; no raster images (`pdfimages -list`).
- Dispatch: 45 unique SO fixtures, three landscape pages, all SO values present in extracted text; continuation table visually inspected.
- End-of-day PDF first page visually inspected; selectable text retained.
- Focused component/export tests pass; lint, production build, Worker tests, staging gate and staging build verification pass.
- Full frontend suite: 124 suites pass, 632 tests pass; two existing unrelated suites fail to resolve `react-router/dom` (OrdersAttentionPanel and ZamilExportReconcilePanel).

## Isolated release

Baseline: `7ab69e4b-459d-4a42-9f39-eed192ae5552` (includes the approved historical end-of-day reporting repair).
Candidate: `ef2fd32e-e6df-4d40-8cbf-88df25168cc1`.
Main asset: `/static/js/main.selectable-75c1a3ce532a.js`.
SHA256: `75c1a3ce532a65312cb02268e4936e8a1dee54a531eb0991e3cfcd94d1174695`.

The worktree contains extensive unrelated changes. The release preserves the live main bundle outside three AST-delimited PDF/export-detail ranges, all other live lazy chunks, and the frontend Worker source. New PDF resources are added; runtime bindings and compatibility settings match baseline. Source changes are retained for the next normal build. No API deployment, migrations, domain synchronization, or non-versioned settings synchronization.

Release procedure: `wrangler versions upload`, config-free `versions deploy` baseline100/candidate0, wait at least60seconds, check all assets on both hosts through version override and exercise actual downloads, then candidate100 only after checks pass. Wait at least60seconds again and check both public hosts. Rollback target is the baseline above.

Status: override checks passed on both hosts (38 asset responses); actual browser task/daily downloads and mobile action passed. Candidate promoted to 100% at 2026-11-09 18:43:53 UTC; public verification passed after the minimum60second wait: 38 asset responses across both hosts; actual browser direct task/daily downloads, mobile action, no popup, Arabic/SO/model extraction, and zero embedded images. Focused32tests and lint were repeated successfully after execution restart. Evidence is retained under ignored `backups/releases/selectable-direct-pdf-20261109/`. Temporary files from the earlier verification session were lost when the execution environment restarted; source and uploaded candidate persisted, and checks were reconstructed and repeated before promotion.
