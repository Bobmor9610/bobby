import assert from "node:assert/strict";
import test from "node:test";

import { createCustomerEngagementAutomationService } from "../src/services/customerEngagementAutomationService.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function setup(overrides = {}) {
  const calls = [];
  const store = {
    materializeFollowUps: async (payload) => {
      calls.push(payload);
      return {
        outcome: "materialized",
        created_count: 3,
        skipped_no_assignee_count: 0,
        limit: payload.limit,
        generated_at: "2026-09-06T10:00:00.000Z",
      };
    },
    ...overrides.store,
  };
  const service = createCustomerEngagementAutomationService({
    json,
    requireRoles: overrides.requireRoles ?? (async () => ({ sub: 8, role: "customer_service" })),
    readActiveUser: overrides.readActiveUser ?? (async () => ({ id: 8 })),
    getDatabase: overrides.getDatabase ?? (() => ({ customerEngagement: store })),
  });
  return { service, calls };
}

test("manual materialization is authorized and maps the provider result", async () => {
  const { service, calls } = setup();
  const response = await service.materialize(new Request("https://example.test/api/customer-service/engagement/follow-ups/materialize", { method: "POST" }), {});

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    outcome: "materialized",
    createdCount: 3,
    skippedNoAssigneeCount: 0,
    limit: 100,
    generatedAt: "2026-09-06T10:00:00.000Z",
  });
  assert.deepEqual(calls, [{ requestedByUserId: 8, requestedByRole: "customer_service", limit: 100 }]);
});

test("scheduled materialization uses the system identity and a bounded larger batch", async () => {
  const { service, calls } = setup();
  const result = await service.materializeScheduled({});

  assert.equal(result.createdCount, 3);
  assert.deepEqual(calls, [{ requestedByUserId: null, requestedByRole: "system", limit: 250 }]);
});

test("manual materialization denies unauthenticated and unscoped callers", async () => {
  const unauthenticated = setup({ requireRoles: async () => null, readActiveUser: async () => null });
  const unauthorized = setup({ requireRoles: async () => null, readActiveUser: async () => ({ id: 2 }) });
  const request = new Request("https://example.test/api/customer-service/engagement/follow-ups/materialize", { method: "POST" });

  assert.equal((await unauthenticated.service.materialize(request, {})).status, 401);
  assert.equal((await unauthorized.service.materialize(request, {})).status, 403);
  assert.equal(unauthenticated.calls.length, 0);
  assert.equal(unauthorized.calls.length, 0);
});

test("malformed provider results fail closed", async () => {
  const { service } = setup({ store: { materializeFollowUps: async () => ({ created_count: -1 }) } });
  const response = await service.materialize(new Request("https://example.test/materialize", { method: "POST" }), {});

  assert.equal(response.status, 502);
  assert.equal((await response.json()).code, "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID");
});
