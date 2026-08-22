# School Project Execution Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build persistent project teams, atomic school assignment, evidence-backed stage transitions, and the administrative execution board.

**Architecture:** Supabase owns current state, immutable events, evidence metadata, and concurrency through service-role-only invoker RPCs. The Worker owns application-role and team-membership authorization plus private R2 file access. React renders only persisted stage totals and uses optimistic versions supplied by the API.

**Tech Stack:** Supabase Postgres/RLS/RPC, Cloudflare Worker/R2, React 18, Node test runner, Jest, Playwright.

**Spec:** `docs/superpowers/specs/2026-08-20-school-project-execution-and-customer-access.md`

## Global Constraints

- Production ref `ebpdlfweiojtqwrragzc` is never read or mutated.
- Staging ref is exactly `dfxmvsydcjabmlkzmsru`.
- Exact stage order is `unassigned -> assigned -> delivered -> installed -> inspected -> closed`.
- Every operational transition after assignment requires persisted private evidence metadata.
- Browser roles receive no direct table or RPC access.
- Evidence objects are private and served only through authorized Worker routes.
- Source refreshes never delete or reset execution rows/events.

---

### Task 1: Execution schema and atomic RPCs

**Files:**
- Modify: `supabase/migrations/20260820074429_project_execution_lifecycle.sql`
- Create: `edge-api/test/projectExecutionMigration.test.js`

**Interfaces:**
- Produces tables `project_execution_teams`, `project_execution_team_members`, `project_site_executions`, `project_execution_events`, `project_execution_evidence`.
- Produces RPCs `upsert_project_execution_team`, `assign_project_sites_to_team`, and `transition_project_site_execution`.

- [ ] Write contract tests that execute the migration text expectations for ownership foreign keys, stage checks, RLS/grants, indexes, invoker RPCs, optimistic guards, ordered transitions, evidence insertion, and audit insertion.
- [ ] Run `node --test edge-api/test/projectExecutionMigration.test.js` and confirm it fails because the generated migration is empty.
- [ ] Implement the five tables with identity primary keys, composite ownership keys, restrictive lifecycle foreign keys, RLS, narrow service-role grants, and indexes on project/team/stage/site/event access paths.
- [ ] Implement `upsert_project_execution_team` to lock the project, create/update the versioned team, validate active technician users, replace active memberships, and append one audit row.
- [ ] Implement `assign_project_sites_to_team` to lock the team/sites/execution rows in deterministic ID order, compare each supplied expected version, reject inactive/missing schools, upsert assignment state, and append one event per school atomically.
- [ ] Implement `transition_project_site_execution` to require the exact next stage, non-empty bounded evidence JSON, a matching optimistic version, update stage timestamps, append one event plus evidence rows, and append an audit row in one transaction.
- [ ] Run the focused migration test and all migration contract tests.

### Task 2: Worker persistence and execution service

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Create: `edge-api/src/services/projectExecutionService.js`
- Create: `edge-api/test/projectExecutionService.test.js`
- Create: `edge-api/test/projectExecutionAdapter.test.js`

**Interfaces:**
- Produces `createProjectExecutionService(deps)` with `getExecution`, `upsertTeam`, `assignSites`, `transitionSite`, and `getEvidence`.
- Consumes the three Task 1 RPCs and private `FILES_BUCKET` operations.

- [ ] Write failing service tests proving that only a top-level technician manager who actively leads the project can read its team-scoped dashboard/roster, while an ordinary technician receives no dashboard or roster and may use transition/evidence only for a school assigned individually to that technician; also cover forbidden customer access, pagination/filter bounds, stale conflict mapping, exact next-stage validation, MIME/size/count limits, evidence rollback on RPC failure, and private evidence authorization.
- [ ] Write failing adapter tests for project-scoped PostgREST filters, exact totals, bounded limits, and exact RPC payloads.
- [ ] Run both focused test files and confirm missing-service/adapter failures.
- [ ] Add a focused `projectExecution` adapter with summary/team/site/event/evidence reads and the three RPC calls.
- [ ] Implement service authorization and DTO mapping: admin/operations managers retain the administrative dashboard, only a top-level manager with active project-lead membership receives the team-scoped technician dashboard, and ordinary technicians receive no dashboard/roster while transition/evidence authorization requires individual site assignment. Upload R2 objects before the transition RPC under `project-execution/{projectId}/{siteId}/{uuid}-{safeName}` and delete uploaded objects if the database transaction fails.
- [ ] Map stale versions/state to `409`, validation to `400/413/415/422`, absent entities to `404`, unauthenticated to `401`, and authenticated out-of-scope users to `403`.
- [ ] Run focused and full Worker tests.

### Task 3: Routes and browser client

**Files:**
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `edge-api/test/routeMatcher.test.js`

**Interfaces:**
- Exposes the five `/api/projects/:id/execution*` routes from the spec.
- Produces repository methods `getExecution`, `upsertExecutionTeam`, `assignExecutionSites`, `transitionExecutionSite`, and `getExecutionEvidenceUrl`.

- [ ] Add failing route matcher tests for list, teams, assign, transition, and evidence.
- [ ] Run the route test and confirm `notFound` failures.
- [ ] Register route definitions, handlers, application-service wiring, and remote API/repository methods.
- [ ] Run matcher, Worker, and frontend service tests.

### Task 4: Administrative execution board

**Files:**
- Create: `frontend/src/pages/ProjectExecutionPanel.jsx`
- Create: `frontend/src/pages/ProjectExecutionPanel.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`

**Interfaces:**
- Consumes `coreRepository.projects.getExecution(projectId, filters)` and execution mutations from Task 3.
- Produces the real `execution` project tab.

- [ ] Write failing React tests for Arabic RTL KPIs, zero-safe percentages, team creation, selected-school assignment, strict next-stage action, evidence-required validation, filtered rows, and event history.
- [ ] Run the focused test and confirm the placeholder screen fails the expectations.
- [ ] Implement stage KPI cards, filters, paginated school table, team form, bulk assignment, transition/evidence dialog, and event/evidence history.
- [ ] Replace the placeholder execution section in `ProjectWorkspace` with `ProjectExecutionPanel`.
- [ ] Run the focused test, frontend CI tests, lint, and build.

### Task 5: Documentation and execution E2E

**Files:**
- Modify: `ARCHITECTURE.md`
- Modify: `API.md`
- Modify: `DATABASE.md`
- Create: `tests/staging-project-execution.spec.js`

**Interfaces:**
- Documents exact tables, routes, roles, transition order, evidence rules, and private storage.
- Produces an isolated Staging flow prefixed `E2E-PROJECT-EXECUTION-`.

- [ ] Add a guarded E2E test that reads the Staging-only account configuration, creates isolated data through the approved seed path, assigns one school, uploads tiny generated PNG evidence at each stage, verifies stage totals, and cleans only the exact E2E prefix.
- [ ] Update canonical documentation in the same change as the public contracts.
- [ ] Run documentation-related contract tests and a local Playwright collection check.
