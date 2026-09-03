# Customer Engagement Persistence Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the secure, auditable persistence and Worker API foundation for recording customer interactions and follow-ups against service orders, complaint cases, and project schools.

**Architecture:** Add append-only interaction records plus versioned current follow-ups behind service-role-only Supabase RPCs. Expose them through one focused Worker service and named database adapter boundary; React UI, engagement queues, feedback writes, school coordination mutation, and system-owner rescheduling are separate implementation plans built on this foundation.

**Tech Stack:** Supabase Postgres migrations and `SECURITY INVOKER` RPCs, Cloudflare Worker JavaScript, PostgREST adapter, Node 24 `node:test`, ESLint.

**Spec:** `docs/superpowers/specs/2026-09-03-unified-customer-communications-design.md`

## Global Constraints

- Work from the clean branch rooted at `567ab38dbe08fc0185b0bbf48b409b7519b9305b` plus the approved specification commit; do not recover the old root stash into this work.
- Production ref `ebpdlfweiojtqwrragzc` is forbidden without a separate exact approval and verified backup.
- Any later remote validation must resolve only to Staging ref `dfxmvsydcjabmlkzmsru`; this plan itself ends with local verification and a reviewable commit.
- Browser code receives no Supabase backend key and receives no direct table access.
- `customer_interactions` is append-only; there is no update or delete API.
- A subject is exactly one service order, complaint case, or project school. Project-school ownership uses the composite `(project_id, project_site_id)` foreign key.
- Opening `tel:` or `wa.me` is not a recorded interaction. Only an explicit POST after the user reports the outcome creates a row.
- `admin` and `customer_service` may record interactions. `operations_manager` may read them but may not record or complete customer follow-ups in this phase.
- All instants use `timestamptz`; all IDs use `bigint`; all foreign-key access columns are indexed.
- List APIs use bounded keyset cursors, never unbounded reads or deep `OFFSET` pagination.
- Multi-row effects are atomic, short, idempotent, version-checked, and never hold a database lock across an external request.

---

## Planned File Structure

- `supabase/migrations/20260903103000_customer_engagement_foundation.sql`: tables, constraints, indexes, RLS, grants, and append-only privilege boundary.
- `supabase/migrations/20260903104500_customer_engagement_commands.sql`: atomic interaction/follow-up RPCs and immutable audit writes.
- `edge-api/test/customerEngagementMigration.test.js`: SQL schema and security contract tests.
- `edge-api/test/customerEngagementCommandsMigration.test.js`: SQL RPC, locking, idempotency, and audit contract tests.
- `edge-api/src/services/customerInteractionPolicy.js`: pure normalization, subject validation, cursor parsing, and request fingerprint input.
- `edge-api/test/customerInteractionPolicy.test.js`: pure policy tests.
- `edge-api/src/services/customerInteractionService.js`: authorization and HTTP mapping for history, interaction creation, and follow-up updates.
- `edge-api/test/customerInteractionService.test.js`: service behavior and authorization tests with fake dependencies.
- `edge-api/src/db/supabaseAdapter.js`: named `customerEngagement` PostgREST/RPC adapter only.
- `edge-api/test/supabaseAdapter.test.js`: exact request-shape tests for the new adapter.
- `edge-api/src/routeMatcher.js`: three bounded customer-engagement route patterns.
- `edge-api/src/routeHandlers.js`: forwarding only.
- `edge-api/src/services/applicationService.js`: compose the focused service into the existing Worker dependency graph.
- `edge-api/test/routeMatcher.test.js`: route recognition tests.
- `edge-api/test/routeHandlers.test.js`: handler forwarding tests.
- `API.md`, `ARCHITECTURE.md`, `DATABASE.md`: canonical contract and ownership documentation.

---

### Task 1: Create the customer-engagement schema

**Files:**
- Create: `supabase/migrations/20260903103000_customer_engagement_foundation.sql`
- Create: `edge-api/test/customerEngagementMigration.test.js`

**Interfaces:**
- Consumes: existing `service_orders(id)`, `complaint_cases(id)`, `project_sites(project_id,id)`, and `users(id)` keys.
- Produces: `customer_interactions`, `customer_follow_ups`, `customer_feedback`, and `project_site_coordination` with exact-one-subject constraints and backend-only privileges.

- [ ] **Step 1: Write the failing migration contract test**

Create `edge-api/test/customerEngagementMigration.test.js` with focused assertions:

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260903103000_customer_engagement_foundation.sql", import.meta.url),
  "utf8"
);

test("customer engagement tables use enforceable subjects and RLS", () => {
  for (const table of [
    "customer_interactions",
    "customer_follow_ups",
    "customer_feedback",
    "project_site_coordination",
  ]) {
    assert.match(sql, new RegExp(`create table public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, "i"));
  }
  assert.match(sql, /foreign key \(project_id, project_site_id\)[\s\S]*references public\.project_sites\(project_id, id\)/i);
  assert.match(sql, /customer_interactions_subject_exactly_one/i);
  assert.match(sql, /customer_follow_ups_subject_exactly_one/i);
});

test("interaction history is append-only and idempotency-aware", () => {
  assert.match(sql, /request_fingerprint text not null/i);
  assert.match(sql, /unique[\s\S]*actor_user_id[\s\S]*idempotency_key/i);
  assert.doesNotMatch(sql, /grant[^;]*(?:update|delete)[^;]*customer_interactions/i);
  assert.doesNotMatch(sql, /grant[^;]*(?:update|delete)[^;]*customer_feedback/i);
});

test("open follow-up access paths are bounded and indexed", () => {
  assert.match(sql, /customer_follow_ups_assignee_open_due_idx[\s\S]*assigned_user_id[\s\S]*due_at[\s\S]*id/i);
  assert.match(sql, /where status = 'open'/i);
  assert.match(sql, /customer_interactions_subject_history/i);
});
```

- [ ] **Step 2: Run the migration contract test and verify it fails**

Run:

```bash
node --test edge-api/test/customerEngagementMigration.test.js
```

Expected: FAIL with `ENOENT` for `20260903103000_customer_engagement_foundation.sql`.

- [ ] **Step 3: Add the schema migration**

Create the four tables using `bigint generated by default as identity`, `timestamptz`, text values with explicit checks, and `on delete restrict`. Use this exact subject invariant in the three subject-bearing tables:

```sql
constraint customer_interactions_project_subject_pair check (
  (project_id is null) = (project_site_id is null)
),
constraint customer_interactions_subject_exactly_one check (
  (service_order_id is not null)::integer
  + (complaint_case_id is not null)::integer
  + (project_site_id is not null)::integer = 1
)
```

For `customer_interactions`, include:

```sql
channel text not null check (channel in ('call','whatsapp','sms','email','onsite','other')),
direction text not null check (direction in ('outbound','inbound')),
outcome text not null check (outcome in (
  'answered','no_answer','busy','wrong_number','confirmed',
  'reschedule_requested','information_provided','escalated','other'
)),
contact_person_name text not null default '',
contact_phone_last4 text not null default '' check (contact_phone_last4 = '' or contact_phone_last4 ~ '^[0-9]{4}$'),
internal_note text not null default '' check (char_length(internal_note) <= 4000),
public_note text not null default '' check (char_length(public_note) <= 2000),
actor_user_id bigint not null references public.users(id) on delete restrict,
idempotency_key text not null check (char_length(idempotency_key) between 16 and 160),
request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
occurred_at timestamptz not null,
created_at timestamptz not null default now(),
unique (actor_user_id, idempotency_key)
```

For `customer_follow_ups`, include `due_at`, `reason`, `priority in ('normal','urgent')`, `status in ('open','completed','canceled')`, actor fields, completion fields, and `version bigint not null default 0`. Create one partial unique index per subject type so only one open follow-up can exist for a subject.

For `customer_feedback`, create the append-only shape from the approved spec, including score checks and `supersedes_feedback_id` with `on delete restrict`; do not create write RPCs yet.

For `project_site_coordination`, use `unique(project_id,project_site_id)`, readiness booleans, coordination appointment, escalation state, next follow-up, `version`, and the composite project-site foreign key; do not create mutation routes yet.

Enable RLS on all four tables. Revoke all privileges from `public`, `anon`, and `authenticated`. Grant the backend role only the exact table/sequence permissions needed: interaction and feedback tables get `select,insert`; follow-up and coordination current-state tables get `select,insert,update`; no table receives `delete`.

- [ ] **Step 4: Run the migration test and verify it passes**

Run:

```bash
node --test edge-api/test/customerEngagementMigration.test.js
```

Expected: all three tests PASS.

- [ ] **Step 5: Run formatting checks for the new files**

Run:

```bash
git diff --check -- supabase/migrations/20260903103000_customer_engagement_foundation.sql edge-api/test/customerEngagementMigration.test.js
```

Expected: no output and exit code 0.

- [ ] **Step 6: Commit the schema foundation**

```bash
git add supabase/migrations/20260903103000_customer_engagement_foundation.sql edge-api/test/customerEngagementMigration.test.js
git commit -m "feat: add customer engagement schema"
```

---

### Task 2: Add atomic interaction and follow-up commands

**Files:**
- Create: `supabase/migrations/20260903104500_customer_engagement_commands.sql`
- Create: `edge-api/test/customerEngagementCommandsMigration.test.js`

**Interfaces:**
- Consumes: Task 1 tables and constraints.
- Produces: `record_customer_interaction(...)` and `update_customer_follow_up(...)`, returning JSON objects with `outcome`, row IDs, and resulting versions.

- [ ] **Step 1: Write failing RPC contract tests**

Create `edge-api/test/customerEngagementCommandsMigration.test.js`:

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260903104500_customer_engagement_commands.sql", import.meta.url),
  "utf8"
);

test("record interaction is idempotent, subject-safe, and atomic", () => {
  assert.match(sql, /create or replace function public\.record_customer_interaction/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /INTERACTION_IDEMPOTENCY_CONFLICT/i);
  assert.match(sql, /insert into public\.customer_interactions/i);
  assert.match(sql, /insert into public\.customer_follow_ups/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

test("follow-up mutation rejects stale versions", () => {
  assert.match(sql, /create or replace function public\.update_customer_follow_up/i);
  assert.match(sql, /FOLLOW_UP_VERSION_CONFLICT/i);
  assert.match(sql, /where id = p_follow_up_id[\s\S]*version = p_expected_version/i);
});

test("engagement commands are callable only by the backend role", () => {
  for (const routine of ["record_customer_interaction", "update_customer_follow_up"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${routine}[\\s\\S]*from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${routine}[\\s\\S]*to service_role`, "i"));
  }
});
```

- [ ] **Step 2: Run the RPC contract tests and verify failure**

Run:

```bash
node --test edge-api/test/customerEngagementCommandsMigration.test.js
```

Expected: FAIL with `ENOENT` for the commands migration.

- [ ] **Step 3: Implement `record_customer_interaction`**

Use explicit scalar parameters, not an unchecked JSON command:

```sql
public.record_customer_interaction(
  p_service_order_id bigint,
  p_complaint_case_id bigint,
  p_project_id bigint,
  p_project_site_id bigint,
  p_channel text,
  p_direction text,
  p_outcome text,
  p_contact_person_name text,
  p_contact_phone_last4 text,
  p_internal_note text,
  p_public_note text,
  p_occurred_at timestamptz,
  p_actor_user_id bigint,
  p_actor_role text,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_complete_follow_up_id bigint,
  p_complete_follow_up_version bigint,
  p_next_follow_up_due_at timestamptz,
  p_next_follow_up_reason text,
  p_next_follow_up_priority text,
  p_request_metadata jsonb
) returns jsonb
```

Inside one short transaction/function call:

1. Validate the actor is active and `p_actor_role in ('admin','customer_service')` matches an active primary/workspace role.
2. Validate exactly one subject and lock the referenced subject row with `for key share`.
3. Look up `(actor_user_id,idempotency_key)`. If the fingerprint matches, return the original IDs with `outcome='replayed'`; if it differs, raise `INTERACTION_IDEMPOTENCY_CONFLICT`.
4. If completing a follow-up, lock it, verify the same subject and expected version, then mark it completed.
5. Insert the append-only interaction.
6. If a next due date is supplied, close/supersede the existing open follow-up for the same subject and insert exactly one new open follow-up assigned to the actor.
7. Insert a bounded `audit_logs` event without accepting before/after history from the browser.
8. Return `{outcome:'created', interaction_id, completed_follow_up_id, next_follow_up_id}`.

- [ ] **Step 4: Implement `update_customer_follow_up`**

Use this exact contract:

```sql
public.update_customer_follow_up(
  p_follow_up_id bigint,
  p_expected_version bigint,
  p_status text,
  p_due_at timestamptz,
  p_reason text,
  p_priority text,
  p_assigned_user_id bigint,
  p_actor_user_id bigint,
  p_actor_role text,
  p_request_metadata jsonb
) returns jsonb
```

Lock the row, enforce actor role, compare `version`, validate status transitions (`open -> completed|canceled`; completed/canceled are terminal), validate a future due time when status stays open, update with `version = version + 1`, and append audit. Return `version_conflict`, `not_found`, or `updated` as explicit outcomes.

- [ ] **Step 5: Apply routine privileges and run tests**

Both functions must be `SECURITY INVOKER SET search_path = ''`; revoke execution from `public`, `anon`, and `authenticated`, and grant only to `service_role`.

Run:

```bash
node --test edge-api/test/customerEngagementCommandsMigration.test.js edge-api/test/customerEngagementMigration.test.js
```

Expected: all tests PASS.

- [ ] **Step 6: Commit the atomic commands**

```bash
git add supabase/migrations/20260903104500_customer_engagement_commands.sql edge-api/test/customerEngagementCommandsMigration.test.js
git commit -m "feat: add atomic customer interaction commands"
```

---

### Task 3: Add pure request and cursor policy

**Files:**
- Create: `edge-api/src/services/customerInteractionPolicy.js`
- Create: `edge-api/test/customerInteractionPolicy.test.js`

**Interfaces:**
- Consumes: HTTP path/query/body primitives.
- Produces: `normalizeEngagementSubject(kind,id,projectId)`, `normalizeInteractionCommand(body)`, `normalizeFollowUpCommand(body)`, `encodeInteractionCursor(row)`, `decodeInteractionCursor(value)`, and `buildInteractionFingerprintInput(command)`.

- [ ] **Step 1: Write failing policy tests**

Cover exact behavior:

```js
import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeInteractionCursor,
  encodeInteractionCursor,
  normalizeEngagementSubject,
  normalizeInteractionCommand,
} from "../src/services/customerInteractionPolicy.js";

test("project-school subjects require both IDs", () => {
  assert.deepEqual(normalizeEngagementSubject("project-site", "18", "7"), {
    kind: "project-site", id: 18, projectId: 7,
  });
  assert.throws(() => normalizeEngagementSubject("project-site", "18", ""), /projectId/i);
});

test("interaction input never infers success from opening a channel", () => {
  assert.throws(() => normalizeInteractionCommand({ channel: "whatsapp" }), /outcome/i);
  assert.equal(normalizeInteractionCommand({
    channel: "whatsapp", direction: "outbound", outcome: "no_answer",
    idempotencyKey: "engagement-attempt-0001", occurredAt: "2026-09-03T09:00:00.000Z",
  }).outcome, "no_answer");
});

test("history cursors round-trip occurrence time and id", () => {
  const cursor = encodeInteractionCursor({ occurredAt: "2026-09-03T09:00:00.000Z", id: 44 });
  assert.deepEqual(decodeInteractionCursor(cursor), { occurredAt: "2026-09-03T09:00:00.000Z", id: 44 });
});
```

Also test invalid subject kinds, unsafe IDs, invalid enum values, notes over limits, malformed cursors, follow-up version requirements, and due times that are not valid ISO instants.

- [ ] **Step 2: Run policy tests and verify failure**

Run:

```bash
node --test edge-api/test/customerInteractionPolicy.test.js
```

Expected: FAIL because the policy module does not exist.

- [ ] **Step 3: Implement strict normalization**

Use allowlists matching the migration. Return camelCase command objects only. Do not hash inside the policy; return stable fingerprint input with keys in fixed order:

```js
export function buildInteractionFingerprintInput(command) {
  return JSON.stringify({
    subject: command.subject,
    channel: command.channel,
    direction: command.direction,
    outcome: command.outcome,
    contactPersonName: command.contactPersonName,
    contactPhoneLast4: command.contactPhoneLast4,
    internalNote: command.internalNote,
    publicNote: command.publicNote,
    occurredAt: command.occurredAt,
    completeFollowUpId: command.completeFollowUpId,
    completeFollowUpVersion: command.completeFollowUpVersion,
    nextFollowUp: command.nextFollowUp,
  });
}
```

Cursor encoding must use URL-safe base64 JSON and reject any decoded object missing both a valid ISO `occurredAt` and positive integer `id`.

- [ ] **Step 4: Run policy tests and lint**

```bash
node --test edge-api/test/customerInteractionPolicy.test.js
npm --prefix edge-api run lint
```

Expected: policy tests PASS and lint exits 0.

- [ ] **Step 5: Commit the policy**

```bash
git add edge-api/src/services/customerInteractionPolicy.js edge-api/test/customerInteractionPolicy.test.js
git commit -m "feat: validate customer interaction commands"
```

---

### Task 4: Add the Supabase customer-engagement adapter

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/test/supabaseAdapter.test.js`

**Interfaces:**
- Consumes: normalized subject, cursor, and command objects from Task 3.
- Produces: `database.customerEngagement.listInteractions(input)`, `.recordInteraction(input)`, and `.updateFollowUp(input)`.

- [ ] **Step 1: Add failing adapter request-shape tests**

Add tests that stub `globalThis.fetch` and assert:

```js
const page = await adapter.customerEngagement.listInteractions({
  subject: { kind: "order", id: 42 },
  before: { occurredAt: "2026-09-03T09:00:00.000Z", id: 90 },
  limit: 25,
});
assert.equal(captured.url.pathname, "/rest/v1/customer_interactions");
assert.equal(captured.url.searchParams.get("service_order_id"), "eq.42");
assert.equal(captured.url.searchParams.get("limit"), "26");
assert.equal(captured.url.searchParams.get("order"), "occurred_at.desc,id.desc");
assert.equal(page.hasMore, false);
```

For `recordInteraction`, assert POST to `/rest/v1/rpc/record_customer_interaction` with every scalar `p_*` field. For `updateFollowUp`, assert POST to `/rest/v1/rpc/update_customer_follow_up`.

- [ ] **Step 2: Run the focused adapter tests and verify failure**

Run the exact named tests with Node's test-name filter:

```bash
node --test --test-name-pattern="customer engagement" edge-api/test/supabaseAdapter.test.js
```

Expected: FAIL because `adapter.customerEngagement` is undefined.

- [ ] **Step 3: Implement the named adapter boundary**

Add one sibling object next to `orderControl`:

```js
customerEngagement: {
  listInteractions: async ({ subject, before = null, limit = 25 } = {}) => {},
  recordInteraction: async (payload = {}) => {},
  updateFollowUp: async (payload = {}) => {},
},
```

`listInteractions` must request `limit + 1`, apply the exact subject filter, apply keyset ordering with `(occurred_at,id)` semantics, remove the lookahead row, and return `{results,hasMore}`. Project-site filters must include both `project_id` and `project_site_id`.

For a descending cursor, build the PostgREST disjunction from already validated values:

```js
const cursorFilter = before
  ? `(occurred_at.lt.${before.occurredAt},and(occurred_at.eq.${before.occurredAt},id.lt.${before.id}))`
  : null;
```

Pass it as the value of the adapter's existing `or` parameter only after validating the ISO instant in Task 3; let `URLSearchParams` encode it, and do not concatenate arbitrary query input.

RPC methods must translate camelCase to exact `p_*` names and return the RPC body without inventing success.

- [ ] **Step 4: Run adapter tests**

```bash
node --test --test-name-pattern="customer engagement" edge-api/test/supabaseAdapter.test.js
node --test edge-api/test/supabaseAdapter.test.js
```

Expected: focused and complete adapter tests PASS.

- [ ] **Step 5: Commit the adapter boundary**

```bash
git add edge-api/src/db/supabaseAdapter.js edge-api/test/supabaseAdapter.test.js
git commit -m "feat: add customer engagement database adapter"
```

---

### Task 5: Implement the authorized interaction service

**Files:**
- Create: `edge-api/src/services/customerInteractionService.js`
- Create: `edge-api/test/customerInteractionService.test.js`

**Interfaces:**
- Consumes: Task 3 policy functions and `database.customerEngagement` from Task 4.
- Produces: `createCustomerInteractionService(deps)` returning `listInteractions`, `recordInteraction`, and `updateFollowUp` handlers.

- [ ] **Step 1: Write failing service tests**

Create fakes for `requireRoles`, `readActiveUser`, `readJson`, `getDatabase`, and `json`. Cover:

- unauthenticated read returns `401`;
- unrelated role returns `403`;
- `operations_manager` may list but POST returns `403`;
- `customer_service` may list and record;
- malformed body returns `400` without calling the adapter;
- a database provider without `customerEngagement` returns fail-closed `503` rather than falling back to local memory or D1 SQL;
- idempotency conflict maps to `409`;
- follow-up version conflict maps to `409` and returns the current version;
- project-site requests require and pass `projectId`;
- successful list returns a next cursor only when `hasMore` is true.

Representative assertion:

```js
const response = await service.recordInteraction(
  new Request("https://api.example.test/api/customer-service/subjects/order/42/interactions", {
    method: "POST",
    body: JSON.stringify({
      channel: "call",
      direction: "outbound",
      outcome: "no_answer",
      occurredAt: "2026-09-03T09:00:00.000Z",
      idempotencyKey: "engagement-attempt-0001",
      nextFollowUp: { dueAt: "2026-09-04T06:00:00.000Z", reason: "Retry call", priority: "normal" },
    }),
  }),
  "order",
  "42",
  new URL("https://api.example.test"),
  env
);
assert.equal(response.status, 201);
assert.equal(recorded.actorRole, "customer_service");
```

- [ ] **Step 2: Run service tests and verify failure**

```bash
node --test edge-api/test/customerInteractionService.test.js
```

Expected: FAIL because the service module does not exist.

- [ ] **Step 3: Implement service authorization and hashing**

Implement:

```js
export function createCustomerInteractionService({
  json, readJson, requireRoles, readActiveUser, getDatabase,
}) {
  async function listInteractions(request, subjectKind, subjectId, url, env) {}
  async function recordInteraction(request, subjectKind, subjectId, url, env) {}
  async function updateFollowUp(request, followUpId, env) {}
  return { listInteractions, recordInteraction, updateFollowUp };
}
```

Use read roles `admin`, `customer_service`, `operations_manager`; use write roles `admin`, `customer_service`. Distinguish `401` from `403` using `readActiveUser`, matching existing services.

Resolve the store once per request and fail closed:

```js
function storeFor(env) {
  const store = getDatabase(env)?.customerEngagement;
  if (!store) {
    const error = new Error("Customer engagement storage is unavailable");
    error.status = 503;
    throw error;
  }
  return store;
}
```

Compute SHA-256 with Web Crypto from `buildInteractionFingerprintInput(command)`. Derive `contactPhoneLast4` only from the submitted normalized phone and never persist the complete phone in the interaction table. Pass actor ID/role and bounded request metadata from trusted session/request values.

Map known RPC outcomes/errors:

- `replayed` -> `200` with the original IDs;
- `created` -> `201`;
- `INTERACTION_IDEMPOTENCY_CONFLICT` -> `409`;
- `FOLLOW_UP_VERSION_CONFLICT` or `version_conflict` -> `409`;
- missing subject -> `404`;
- role/subject mismatch -> `403`;
- validation -> `400`.

- [ ] **Step 4: Run service tests and lint**

```bash
node --test edge-api/test/customerInteractionService.test.js
npm --prefix edge-api run lint
```

Expected: all service tests PASS and lint exits 0.

- [ ] **Step 5: Commit the service**

```bash
git add edge-api/src/services/customerInteractionService.js edge-api/test/customerInteractionService.test.js
git commit -m "feat: add customer interaction service"
```

---

### Task 6: Wire bounded HTTP routes and canonical documentation

**Files:**
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `API.md`
- Modify: `ARCHITECTURE.md`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: handlers from Task 5.
- Produces: authenticated HTTP routes for interaction history/recording and follow-up mutation.

- [ ] **Step 1: Add failing route matcher cases**

Add these exact cases to `edge-api/test/routeMatcher.test.js`:

```js
["GET", "/api/customer-service/subjects/order/42/interactions", "customerInteractionsList", { kind: "order", id: "42" }],
["POST", "/api/customer-service/subjects/project-site/18/interactions", "customerInteractionCreate", { kind: "project-site", id: "18" }],
["PUT", "/api/customer-service/follow-ups/9", "customerFollowUpUpdate", { id: "9" }],
```

Also assert invalid kinds, zero IDs, and extra path segments return no match.

- [ ] **Step 2: Add failing route-handler forwarding tests**

Inject fakes into `createRouteHandlers` and verify the list/create handlers receive `(request,kind,id,url,env)` while follow-up receives `(request,id,env)`.

- [ ] **Step 3: Run route tests and verify failure**

```bash
node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
```

Expected: new route assertions FAIL.

- [ ] **Step 4: Add route patterns and forwarding**

Add before broad catch-all patterns:

```js
{ id: "customerInteractionsList", method: "GET", pattern: /^\/api\/customer-service\/subjects\/(order|complaint|project-site)\/([1-9]\d{0,15})\/interactions$/ },
{ id: "customerInteractionCreate", method: "POST", pattern: /^\/api\/customer-service\/subjects\/(order|complaint|project-site)\/([1-9]\d{0,15})\/interactions$/ },
{ id: "customerFollowUpUpdate", method: "PUT", pattern: /^\/api\/customer-service\/follow-ups\/([1-9]\d{0,15})$/ },
```

Map regexp groups to `{kind,id}` in the same style as existing multi-capture routes. Add forwarding entries to `routeHandlers.js`.

In `applicationService.js`, import `createCustomerInteractionService`, compose it with existing `json`, `readJson`, `requireRoles`, `readActiveUser`, and `getDatabase`, then export the three handler functions through the existing application-service export object. Do not place business logic in `applicationService.js`.

- [ ] **Step 5: Run route and service tests**

```bash
node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js edge-api/test/customerInteractionService.test.js
```

Expected: all tests PASS.

- [ ] **Step 6: Update canonical documentation**

Document in `API.md`:

- the three routes;
- role differences between read and write;
- required `projectId` query for `project-site` subjects;
- POST idempotency and `409` behavior;
- the rule that opening a channel is not a persisted interaction.

Document in `ARCHITECTURE.md` that communication is a Worker-mediated domain boundary and not part of operations status mutation. Document in `DATABASE.md` the four tables, append-only/current-state distinction, RLS/grants, subject constraints, cursor indexes, and RPC ownership.

Document explicitly that the legacy D1 provider has no customer-engagement fallback and receives `503`; this prevents an environment from appearing to save communication data when it is not connected to Supabase.

- [ ] **Step 7: Run complete Worker verification**

```bash
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```

Expected: all Worker tests pass, lint exits 0, the local Staging configuration gate passes, and Wrangler dry-run succeeds without a remote mutation.

- [ ] **Step 8: Commit route integration and docs**

```bash
git add edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js API.md ARCHITECTURE.md DATABASE.md
git commit -m "feat: expose customer interaction API"
```

---

## Final Review Gate

Before declaring this plan complete, collect and report:

```bash
git status --short --branch
git log --oneline --decorate -8
git diff --check HEAD~6..HEAD
```

The work is acceptable only when:

- the worktree contains no unrelated or uncommitted files;
- every new migration contract, policy, service, adapter, matcher, and handler test passes;
- the complete Worker suite and lint pass;
- the Staging config and dry-run gates pass;
- no remote database migration or Cloudflare deployment has occurred;
- the next plan can consume the documented `customerEngagement` adapter and HTTP contracts without changing their names.
