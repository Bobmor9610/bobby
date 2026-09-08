import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createCustomerEngagementReadService } from "../src/services/customerEngagementReadService.js";

const request = (path) => new Request(`https://api.example.test${path}`);
const json = (data, status) => ({ data, status });
const actor = { sub: 8, role: "customer_service" };

function serviceWith(store, overrides = {}) {
  return createCustomerEngagementReadService({
    json,
    requireRoles: overrides.requireRoles || (async () => actor),
    readActiveUser: overrides.readActiveUser || (async () => null),
    getDatabase: () => ({ customerEngagement: store }),
  });
}

describe("customer engagement read service", () => {
  it("returns authoritative summary counts", async () => {
    const service = serviceWith({
      getSummary: async (input) => {
        assert.deepEqual(input, { actorUserId: 8, actorRole: "customer_service" });
        return {
          generated_at: "2026-09-06T09:00:00.000Z",
          operational_date: "2026-09-06",
          mine: { overdue: 1, today: 2, tomorrow: 3, upcoming: 4, urgent: 1, total: 10 },
          workspace: { overdue: 2, today: 4, tomorrow: 6, upcoming: 8, urgent: 3, total: 20 },
        };
      },
      listFollowUps: async () => ({ results: [], has_more: false }),
      listTimeline: async () => ({ results: [], has_more: false }),
    });
    const response = await service.getSummary(request("/api/customer-service/engagement/summary"), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.mine.today, 2);
    assert.equal(response.data.workspace.total, 20);
  });

  it("lists follow-ups with bounded cursor pagination and masked contact only", async () => {
    let captured;
    const service = serviceWith({
      getSummary: async () => ({}),
      listFollowUps: async (input) => {
        captured = input;
        return { results: [{
          id: 41, version: 2, due_at: "2026-09-06T12:00:00.000Z", reason: "Confirm visit", automation_rule: "zamil_schedule_confirmation", priority: "urgent",
          assigned_user_id: 8, assignee_name: "Agent", service_order_id: 90, complaint_case_id: null,
          project_id: null, project_site_id: null, subject_reference: "SO-90", subject_name: "Customer",
          contact_phone_last4: "6789",
        }], has_more: true };
      },
      listTimeline: async () => ({ results: [], has_more: false }),
    });
    const response = await service.listFollowUps(
      request("/api/customer-service/engagement/follow-ups?scope=workspace&due=today&limit=1"),
      new URL("https://api.example.test/api/customer-service/engagement/follow-ups?scope=workspace&due=today&limit=1"),
      {},
    );
    assert.equal(response.status, 200);
    assert.equal(response.data.results[0].subject.kind, "order");
    assert.equal(response.data.results[0].contactPhoneLast4, "6789");
    assert.equal(response.data.results[0].automationRule, "zamil_schedule_confirmation");
    assert.ok(response.data.nextCursor);
    assert.deepEqual(captured, {
      actorUserId: 8, actorRole: "customer_service", scope: "workspace", due: "today",
      subjectType: "all", search: "", before: null, limit: 1,
    });
  });

  it("keeps Zamil and school work queues filtered inside the database", async () => {
    let captured;
    const service = serviceWith({
      getSummary: async () => ({}),
      listFollowUps: async (input) => {
        captured = input;
        return { results: [], has_more: false };
      },
      listTimeline: async () => ({ results: [], has_more: false }),
    });
    const target = new URL("https://api.example.test/api/customer-service/engagement/follow-ups?scope=workspace&due=all&subjectType=zamil&search=65910042");
    const response = await service.listFollowUps(request(target.pathname + target.search), target, {});
    assert.equal(response.status, 200);
    assert.deepEqual(captured, {
      actorUserId: 8,
      actorRole: "customer_service",
      scope: "workspace",
      due: "all",
      subjectType: "zamil",
      search: "65910042",
      before: null,
      limit: 25,
    });
  });

  it("rejects invalid filters before database access", async () => {
    let called = false;
    const service = serviceWith({
      getSummary: async () => ({}),
      listFollowUps: async () => { called = true; },
      listTimeline: async () => ({ results: [], has_more: false }),
    });
    const target = new URL("https://api.example.test/api/customer-service/engagement/follow-ups?scope=everyone");
    const response = await service.listFollowUps(request(target.pathname + target.search), target, {});
    assert.equal(response.status, 400);
    assert.equal(called, false);
  });

  it("rejects unknown work queues and oversized search before database access", async () => {
    let called = false;
    const service = serviceWith({
      getSummary: async () => ({}),
      listFollowUps: async () => { called = true; },
      listTimeline: async () => ({ results: [], has_more: false }),
    });
    for (const query of ["subjectType=technician", `subjectType=zamil&search=${"x".repeat(121)}`]) {
      const target = new URL(`https://api.example.test/api/customer-service/engagement/follow-ups?${query}`);
      const response = await service.listFollowUps(request(target.pathname + target.search), target, {});
      assert.equal(response.status, 400);
    }
    assert.equal(called, false);
  });

  it("keeps unauthenticated and unauthorized reads distinct", async () => {
    const store = { getSummary: async () => ({}), listFollowUps: async () => ({}), listTimeline: async () => ({}) };
    const unauthenticated = serviceWith(store, { requireRoles: async () => null, readActiveUser: async () => null });
    const forbidden = serviceWith(store, { requireRoles: async () => null, readActiveUser: async () => ({ id: 7 }) });
    assert.equal((await unauthenticated.getSummary(request("/api/customer-service/engagement/summary"), {})).status, 401);
    assert.equal((await forbidden.getSummary(request("/api/customer-service/engagement/summary"), {})).status, 403);
  });

  it("reveals a normalized contact only on demand to customer-service writers", async () => {
    let captured;
    const service = serviceWith({
      getSummary: async () => ({}),
      listFollowUps: async () => ({ results: [], has_more: false }),
      listTimeline: async () => ({ results: [], has_more: false }),
      getContact: async (input) => {
        captured = input;
        return {
          subject_reference: "65910042",
          subject_name: "Customer",
          contact_name: "Customer",
          contact_phone: "050 000 4567",
          whatsapp_phone: "+966 50 000 4567",
        };
      },
    });
    const target = new URL("https://api.example.test/api/customer-service/subjects/order/42/contact");
    const response = await service.getContact(request(target.pathname), "order", "42", target, {});
    assert.equal(response.status, 200);
    assert.equal(response.data.subjectReference, "65910042");
    assert.equal(response.data.contactPhone, "0500004567");
    assert.equal(response.data.contactPhoneE164, "966500004567");
    assert.equal(response.data.whatsappPhoneE164, "966500004567");
    assert.deepEqual(captured, {
      actorUserId: 8,
      actorRole: "customer_service",
      subject: { kind: "order", id: 42 },
    });
  });

  it("blocks operations managers from the on-demand contact lookup", async () => {
    const service = createCustomerEngagementReadService({
      json,
      requireRoles: async () => null,
      readActiveUser: async () => ({ id: 12, role: "operations_manager" }),
      getDatabase: () => ({ customerEngagement: { getContact: async () => { throw new Error("must not run"); } } }),
    });
    const target = new URL("https://api.example.test/api/customer-service/subjects/order/42/contact");
    const response = await service.getContact(request(target.pathname), "order", "42", target, {});
    assert.equal(response.status, 403);
  });
});
