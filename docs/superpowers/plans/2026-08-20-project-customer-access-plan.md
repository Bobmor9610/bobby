# Project Customer Access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Link customer accounts to projects and deliver a read-only portal backed solely by persisted execution records.

**Architecture:** A project/user access table is controlled through a service-role-only RPC. The Worker authorizes active customer sessions and returns customer-safe projections with only client-visible evidence. React replaces the generic customer placeholder with linked-project summaries and details without mutation controls.

**Tech Stack:** Supabase Postgres/RLS/RPC, Cloudflare Worker/R2, React 18, Node test runner, Jest, Playwright.

**Spec:** `docs/superpowers/specs/2026-08-20-school-project-execution-and-customer-access.md`

## Global Constraints

- Customer access is explicit per project and defaults to no access.
- Customers are read-only and cannot call any execution mutation.
- Customer payloads exclude contact phones, internal notes, internal evidence, team-member identities, and request metadata.
- Percentages come only from persisted `project_site_executions` stages.
- Production is out of scope; remote validation targets Staging ref `dfxmvsydcjabmlkzmsru` only.

---

### Task 1: Customer-access schema and atomic grant/revoke

**Files:**
- Modify: `supabase/migrations/20260820074432_project_customer_access.sql`
- Create: `edge-api/test/projectCustomerAccessMigration.test.js`

**Interfaces:**
- Produces `project_customer_access` and `grant_project_customer_access(...)`.

- [ ] Write a failing migration contract test for project/user uniqueness, status check, RLS/grants, customer-role validation, audit insertion, and invoker-only execution.
- [ ] Run it and confirm failure against the empty generated migration.
- [ ] Implement the table, indexes, restrictive foreign keys, RLS, narrow grants, and atomic activate/revoke RPC.
- [ ] Run focused and complete migration tests.

### Task 2: Worker customer authorization and safe projections

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Create: `edge-api/src/services/projectCustomerService.js`
- Create: `edge-api/test/projectCustomerService.test.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`

**Interfaces:**
- Produces admin methods `listCustomerAccess` and `setCustomerAccess`.
- Produces customer methods `listCustomerProjects`, `getCustomerProject`, and `getCustomerEvidence`.

- [ ] Write failing tests proving explicit project scope, active-user checks, read-only behavior, field redaction, internal-evidence exclusion, and zero-safe stage/area percentages.
- [ ] Run focused tests and confirm missing implementation failures.
- [ ] Implement project-scoped adapter reads, grant/revoke RPC call, customer-safe DTO mapping, and private client evidence streaming.
- [ ] Register the five customer-access/customer-project routes from the spec.
- [ ] Run focused and full Worker tests.

### Task 3: Account management and customer portal UI

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `frontend/src/pages/AdminSettings.jsx`
- Modify: `frontend/src/pages/CustomerPortal.jsx`
- Create: `frontend/src/pages/CustomerPortal.test.jsx`
- Create: `frontend/src/pages/ProjectCustomerAccessPanel.jsx`
- Create: `frontend/src/pages/ProjectCustomerAccessPanel.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`

**Interfaces:**
- Adds project-customer access management to the project workspace and account guidance to administration.
- Replaces the generic `/customer` placeholder with linked projects and a read-only project detail.

- [ ] Write failing tests for selecting an existing customer account, grant/revoke state, Arabic RTL project cards, stage/area progress, client evidence links, empty access state, and absence of mutation controls.
- [ ] Run focused tests and confirm current placeholder failures.
- [ ] Implement the project customer-access panel and add it to project navigation/settings guidance.
- [ ] Implement customer project list/detail UI using customer-safe APIs only.
- [ ] Run focused tests, frontend CI, lint, Worker tests, and build.

### Task 4: Documentation, Staging migration, deployment, and authenticated proof

**Files:**
- Modify: `ARCHITECTURE.md`
- Modify: `API.md`
- Modify: `DATABASE.md`
- Modify: `tests/staging-project-execution.spec.js`

**Interfaces:**
- Extends the execution E2E with one linked customer and forbidden mutation proof.

- [ ] Update canonical documentation for customer scope, payload redaction, and private evidence access.
- [ ] Verify `.temp/project-ref` equals `dfxmvsydcjabmlkzmsru`, run linked dry-run, push both new migrations to Staging, verify parity, and run security/performance advisors.
- [ ] Run required Worker/frontend tests, lint, builds, staging gates, and dry-runs.
- [ ] Deploy the Staging API and frontend only, keep `APP_ENABLED=false` during deployment, then run locked smoke checks.
- [ ] Enable Staging after all gates, run the authenticated execution/customer E2E, confirm login/reload/logout, and leave Staging enabled for the owner's requested review.
