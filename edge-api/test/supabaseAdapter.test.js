import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Supabase adapter", () => {
  it("prefers the modern secret key and never sends it as a bearer token", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { input, init };
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_preferred",
      SUPABASE_SERVICE_ROLE_KEY: "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature",
    });

    await adapter.operations.listTechnicianRows();

    assert.equal(captured.init.headers.apikey, "sb_secret_preferred");
    assert.equal(captured.init.headers.Authorization, undefined);
  });

  it("retains bearer transport for a legacy service-role JWT", async () => {
    let captured;
    const legacyKey = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature";
    globalThis.fetch = async (_input, init = {}) => {
      captured = init;
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: legacyKey,
    });

    await adapter.operations.listTechnicianRows();

    assert.equal(captured.headers.apikey, legacyKey);
    assert.equal(captured.headers.Authorization, `Bearer ${legacyKey}`);
  });

  it("reads active centralized order reference catalogs with bounded table requests", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push(url);
      const rows = {
        operational_cities: [{ code: "riyadh", region_code: "central", name_ar: "الرياض", name_en: "Riyadh", aliases: ["riy"] }],
        order_sources: [{ code: "customer_service", name_ar: "خدمة العملاء", name_en: "Customer service" }],
        order_intake_channels: [{ code: "phone", name_ar: "هاتف", name_en: "Phone" }],
        order_import_methods: [{ code: "manual", name_ar: "يدوي", name_en: "Manual" }],
        service_device_types: [{ code: "split", name_ar: "مكيف سبليت", name_en: "Split AC", ac_type: "split", aliases: [], sort_order: 10, version: 1 }],
      }[url.pathname.split("/").pop()] || [];
      return Response.json(rows);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const catalogs = await adapter.referenceCatalogs.listActive();

    assert.equal(requests.length, 5);
    assert(requests.every((url) => url.searchParams.get("is_active") === "eq.true"));
    assert(requests.every((url) => url.searchParams.get("limit") === "500"));
    assert.deepEqual(catalogs.cities, [{ code: "riyadh", regionCode: "central", nameAr: "الرياض", nameEn: "Riyadh", aliases: ["riy"] }]);
    assert.deepEqual(catalogs.orderSources, [{ code: "customer_service", nameAr: "خدمة العملاء", nameEn: "Customer service" }]);
    assert.equal(catalogs.deviceTypes[0].code, "split");
  });

  it("persists normalized location, source, channel, and import method codes on new orders", async () => {
    let insertBody;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders") && init.method === "POST") {
        insertBody = JSON.parse(init.body);
        return Response.json([{ id: 81, ...insertBody }]);
      }
      if (url.pathname.endsWith("/service_orders")) return Response.json([]);
      throw new Error(`Unexpected request ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    await adapter.operations.createOrder({
      requestNumber: "CS-81", customerName: "Customer", phone: "0500000081",
      city: "الرياض", cityCode: "riyadh", district: "العليا", addressText: "العليا",
      mapLink: "https://maps.example/81", primaryAcType: "split", serviceSummary: "Installation",
      preferredDate: "2026-08-27", preferredTime: "09:00", totalQuantity: 1,
      orderSourceCode: "customer_service", intakeChannelCode: "whatsapp", importMethodCode: "manual",
    }, { id: 7, role: "customer_service" });

    assert.equal(insertBody.city_code, "riyadh");
    assert.equal(insertBody.order_source_code, "customer_service");
    assert.equal(insertBody.intake_channel_code, "whatsapp");
    assert.equal(insertBody.import_method_code, "manual");
    assert.equal(insertBody.source, "customer_service");
  });

  it("reads technician detail through one exact service-order ID request", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input)); requests.push(url);
      return new Response(JSON.stringify([{ id: 71, technician_id: 12 }]), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const row = await adapter.serviceOrders.getById(71);
    assert.equal(row.id, 71);
    assert.equal(requests.filter((url) => url.pathname === "/rest/v1/service_orders").length, 1);
    assert.equal(requests[0].pathname, "/rest/v1/service_orders");
    assert.equal(requests[0].searchParams.get("id"), "eq.71");
    assert.equal(requests[1].pathname, "/rest/v1/technicians");
    assert.equal(requests[1].searchParams.get("id"), "eq.12");
  });

  it("reads archived references and restores one order through the atomic RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: init.body ? JSON.parse(init.body) : null });
      const body = url.pathname.endsWith("/restore_archived_service_order")
        ? { outcome: "restored", order_id: 47 }
        : [{ id: 9, original_order_id: 47, customer_name: "Archive Customer", request_number: "SO-47", external_order_id: "SO-47", external_work_order_id: "WO-47", notes: "" }];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const archived = await adapter.orderArchives.listReferenceRows({ references: ["SO-47", "WO-47"] });
    const restored = await adapter.orderArchives.restoreById(9);
    assert.equal(archived.results[0].original_order_id, 47);
    assert.deepEqual(restored, { outcome: "restored", order_id: 47 });
    assert.equal(requests[0].url.pathname, "/rest/v1/service_order_archives");
    assert.match(requests[0].url.searchParams.get("or"), /request_number\.in\./);
    assert.equal(requests[1].url.pathname, "/rest/v1/rpc/restore_archived_service_order");
    assert.deepEqual(requests[1].payload, { p_archive_id: 9 });
  });

  it("executes a system-owner order command only through the atomic RPC", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), payload: JSON.parse(init.body || "{}") };
      return Response.json({ outcome: "updated", order_id: 42, control_version: 4, event_id: 9 });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const result = await adapter.orderControl.applyCommand({
      orderId: 42,
      action: "order.cancel",
      expectedVersion: 3,
      actorUserId: 52,
      reason: "Customer cancellation approved by owner",
      confirmationReference: "SO-42",
      payload: {},
      actor: { id: 52, name: "Owner", email: "owner@example.test", role: "admin" },
      requestMetadata: { requestId: "ray-1" },
    });

    assert.deepEqual(result, { outcome: "updated", order_id: 42, control_version: 4, event_id: 9 });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/apply_system_owner_order_command");
    assert.deepEqual(captured.payload, {
      p_order_id: 42,
      p_action: "order.cancel",
      p_expected_version: 3,
      p_actor_user_id: 52,
      p_reason: "Customer cancellation approved by owner",
      p_confirmation_reference: "SO-42",
      p_payload: {},
      p_actor: { id: 52, name: "Owner", email: "owner@example.test", role: "admin" },
      p_request_metadata: { requestId: "ray-1" },
    });
  });

  it("lists customer engagement history with strict subject filters and lookahead pagination", async () => {
    const requests = [];
    const responses = [
      [{ id: 7, service_order_id: 42, occurred_at: "2026-09-03T08:30:00.000Z" }],
      [{ id: 11, project_id: 7, project_site_id: 18, occurred_at: "2026-09-03T07:30:00.000Z" }],
    ];
    let responseIndex = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      return Response.json(responses[responseIndex++] || []);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const orderPage = await adapter.customerEngagement.listInteractions({
      subject: { kind: "order", id: 42 },
      before: { occurredAt: "2026-09-03T09:00:00.123456+00:00", id: 90 },
      limit: 25,
    });
    const projectSitePage = await adapter.customerEngagement.listInteractions({
      subject: { kind: "project-site", id: 18, projectId: 7 },
      limit: 1,
    });

    assert.deepEqual(orderPage.results, [{ id: 7, service_order_id: 42, occurred_at: "2026-09-03T08:30:00.000Z" }]);
    assert.equal(orderPage.hasMore, false);
    assert.equal(requests[0].pathname, "/rest/v1/customer_interactions");
    assert.equal(requests[0].searchParams.get("service_order_id"), "eq.42");
    assert.equal(requests[0].searchParams.get("limit"), "26");
    assert.equal(requests[0].searchParams.get("order"), "occurred_at.desc,id.desc");
    assert.equal(
      requests[0].searchParams.get("or"),
      "(occurred_at.lt.2026-09-03T09:00:00.123456+00:00,and(occurred_at.eq.2026-09-03T09:00:00.123456+00:00,id.lt.90))"
    );
    assert.deepEqual(projectSitePage.results, [{ id: 11, project_id: 7, project_site_id: 18, occurred_at: "2026-09-03T07:30:00.000Z" }]);
    assert.equal(projectSitePage.hasMore, false);
    assert.equal(requests[1].pathname, "/rest/v1/customer_interactions");
    assert.equal(requests[1].searchParams.get("project_id"), "eq.7");
    assert.equal(requests[1].searchParams.get("project_site_id"), "eq.18");
    assert.equal(requests[1].searchParams.get("limit"), "2");
    assert.equal(requests[1].searchParams.get("order"), "occurred_at.desc,id.desc");
    assert.equal(requests[1].searchParams.get("or"), null);
  });

  it("uses bounded customer engagement workspace read RPCs", async () => {
    const calls = [];
    const responses = [
      { generated_at: "2026-09-06T09:00:00.000Z" },
      { results: [], has_more: false },
      { results: [], has_more: false },
    ];
    globalThis.fetch = async (input, init = {}) => {
      calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(init.body || "{}") });
      return Response.json(responses.shift());
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    await adapter.customerEngagement.getSummary({ actorUserId: 8, actorRole: "customer_service" });
    await adapter.customerEngagement.listFollowUps({
      actorUserId: 8, actorRole: "customer_service", scope: "workspace", due: "today",
      subjectType: "zamil", search: "65910042",
      before: { timestamp: "2026-09-06T10:00:00.000Z", id: 41 }, limit: 25,
    });
    await adapter.customerEngagement.listTimeline({
      actorUserId: 8, actorRole: "customer_service",
      before: { timestamp: "2026-09-06T09:00:00.000Z", id: 40 }, limit: 10,
    });

    assert.deepEqual(calls, [
      { path: "/rest/v1/rpc/read_customer_engagement_summary", body: { p_actor_user_id: 8, p_actor_role: "customer_service" } },
      { path: "/rest/v1/rpc/list_customer_engagement_follow_ups", body: {
        p_actor_user_id: 8, p_actor_role: "customer_service", p_scope: "workspace", p_due: "today",
        p_subject_type: "zamil", p_search: "65910042",
        p_before_due_at: "2026-09-06T10:00:00.000Z", p_before_id: 41, p_limit: 25,
      } },
      { path: "/rest/v1/rpc/list_customer_engagement_timeline", body: {
        p_actor_user_id: 8, p_actor_role: "customer_service",
        p_before_occurred_at: "2026-09-06T09:00:00.000Z", p_before_id: 40, p_limit: 10,
      } },
    ]);
  });

  it("materializes customer follow-ups through the backend-only RPC", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { path: new URL(String(input)).pathname, body: JSON.parse(init.body || "{}") };
      return Response.json({ outcome: "materialized", created_count: 2 });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    await adapter.customerEngagement.materializeFollowUps({
      requestedByUserId: 8,
      requestedByRole: "customer_service",
      limit: 100,
    });

    assert.deepEqual(captured, {
      path: "/rest/v1/rpc/materialize_customer_engagement_follow_ups",
      body: {
        p_requested_by_user_id: 8,
        p_requested_by_role: "customer_service",
        p_limit: 100,
      },
    });
  });

  it("loads full customer contact only through the scoped contact RPC", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { path: new URL(String(input)).pathname, body: JSON.parse(init.body || "{}") };
      return Response.json({ subject_reference: "65910042", contact_phone: "0500004567" });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.customerEngagement.getContact({
      actorUserId: 8,
      actorRole: "customer_service",
      subject: { kind: "project-site", id: 18, projectId: 7 },
    });
    assert.equal(result.subject_reference, "65910042");
    assert.deepEqual(captured, {
      path: "/rest/v1/rpc/read_customer_engagement_contact",
      body: {
        p_actor_user_id: 8,
        p_actor_role: "customer_service",
        p_service_order_id: null,
        p_complaint_case_id: null,
        p_project_id: 7,
        p_project_site_id: 18,
      },
    });
  });

  it("rejects malformed successful customer engagement list bodies", async () => {
    const malformedBodies = [null, {}, "not-an-array"];
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    for (const body of malformedBodies) {
      globalThis.fetch = async () => Response.json(body);
      await assert.rejects(
        adapter.customerEngagement.listInteractions({ subject: { kind: "order", id: 42 } }),
        (error) => error?.code === "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID",
      );
    }
  });

  it("translates customer interaction commands into the exact record RPC payload", async () => {
    let captured;
    const response = { outcome: "created", interaction_id: 31, completed_follow_up_id: 77, next_follow_up_id: 88 };
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), payload: JSON.parse(init.body || "{}") };
      return Response.json(response);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const result = await adapter.customerEngagement.recordInteraction({
      subject: { kind: "order", id: 42 },
      channel: "whatsapp",
      direction: "outbound",
      outcome: "answered",
      contactPersonName: "Mona",
      contactPhoneLast4: "4567",
      internalNote: "Internal note",
      publicNote: "Public note",
      occurredAt: "2026-09-03T09:00:00.000Z",
      idempotencyKey: "engagement-attempt-0001",
      requestFingerprint: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      completeFollowUpId: 77,
      completeFollowUpVersion: 2,
      nextFollowUp: {
        dueAt: "2026-09-04T09:00:00.000Z",
        reason: "Retry call",
        priority: "urgent",
      },
      actorUserId: 8,
      actorRole: "customer_service",
      requestMetadata: { requestId: "ray-2", source: "ui" },
    });

    assert.deepEqual(result, response);
    assert.equal(captured.url.pathname, "/rest/v1/rpc/record_customer_interaction");
    assert.deepEqual(captured.payload, {
      p_service_order_id: 42,
      p_complaint_case_id: null,
      p_project_id: null,
      p_project_site_id: null,
      p_channel: "whatsapp",
      p_direction: "outbound",
      p_outcome: "answered",
      p_contact_person_name: "Mona",
      p_contact_phone_last4: "4567",
      p_internal_note: "Internal note",
      p_public_note: "Public note",
      p_occurred_at: "2026-09-03T09:00:00.000Z",
      p_actor_user_id: 8,
      p_actor_role: "customer_service",
      p_idempotency_key: "engagement-attempt-0001",
      p_request_fingerprint: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      p_complete_follow_up_id: 77,
      p_complete_follow_up_version: 2,
      p_next_follow_up_due_at: "2026-09-04T09:00:00.000Z",
      p_next_follow_up_reason: "Retry call",
      p_next_follow_up_priority: "urgent",
      p_request_metadata: { requestId: "ray-2", source: "ui" },
    });
  });

  it("translates follow-up commands into the exact update RPC payload", async () => {
    let captured;
    const response = { outcome: "updated", follow_up_id: 77, version: 4 };
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), payload: JSON.parse(init.body || "{}") };
      return Response.json(response);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const result = await adapter.customerEngagement.updateFollowUp({
      followUpId: 77,
      expectedVersion: 3,
      status: "open",
      dueAt: "2026-09-04T09:00:00.000Z",
      reason: "Retry call",
      priority: "normal",
      assignedUserId: 8,
      actorUserId: 8,
      actorRole: "customer_service",
      requestMetadata: { requestId: "ray-3" },
    });

    assert.deepEqual(result, response);
    assert.equal(captured.url.pathname, "/rest/v1/rpc/update_customer_follow_up");
    assert.deepEqual(captured.payload, {
      p_follow_up_id: 77,
      p_expected_version: 3,
      p_status: "open",
      p_due_at: "2026-09-04T09:00:00.000Z",
      p_reason: "Retry call",
      p_priority: "normal",
      p_assigned_user_id: 8,
      p_actor_user_id: 8,
      p_actor_role: "customer_service",
      p_request_metadata: { requestId: "ray-3" },
    });
  });

  it("replaces one operational date through a bounded atomic RPC", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), payload: JSON.parse(init.body || "{}") };
      return new Response(JSON.stringify({ date: "2026-08-20", retained_count: 2, removed_count: 3 }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.operations.replaceOrdersForDate({ date: "2026-08-20", retainedRequestNumbers: ["SO-1", "SO-2"] });
    assert.equal(result.removed_count, 3);
    assert.equal(captured.url.pathname, "/rest/v1/rpc/replace_service_orders_for_date");
    assert.deepEqual(captured.payload, { p_date: "2026-08-20", p_retained_request_numbers: ["SO-1", "SO-2"] });
  });

  it("reads complaint cases from the independent bounded complaint table", async () => {
    let captured;
    globalThis.fetch = async (input) => {
      captured = new URL(String(input));
      return new Response(JSON.stringify([{ id: 4, reference: "CMP-4", status: "open", stage: "customer_service", version: 1, assigned_manager_technician: { name: "Regional Lead" }, assigned_technician: { name: "Field Tech" } }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const result = await adapter.complaints.listCases({ phone: "966500000001", limit: 25 });

    assert.equal(result.results[0].reference, "CMP-4");
    assert.equal(result.results[0].assigned_technician_name, "Field Tech");
    assert.equal(result.results[0].assigned_manager_technician_name, "Regional Lead");
    assert.equal(captured.pathname, "/rest/v1/complaint_cases");
    assert.equal(captured.searchParams.get("customer_phone"), "eq.966500000001");
    assert.equal(captured.searchParams.get("limit"), "25");
    assert.match(captured.searchParams.get("select"), /version/);
    assert.match(captured.searchParams.get("select"), /assigned_technician:technicians/);
    assert.match(captured.searchParams.get("select"), /assigned_manager_technician:technicians/);
  });

  it("scopes a regional manager queue and assigns through the dedicated atomic RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: init.body ? JSON.parse(init.body) : null });
      const body = url.pathname.endsWith("/assign_complaint_case_manager")
        ? { outcome: "updated", complaint: { id: 4, reference: "CMP-4", version: 2 } }
        : [{ id: 4, reference: "CMP-4", assigned_manager_technician_id: 31, version: 2 }];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    await adapter.complaints.listCases({ managerTechnicianId: 31, limit: 50 });
    await adapter.complaints.assignManager({
      complaintId: 4,
      expectedVersion: 1,
      managerTechnicianId: 31,
      note: "Escalated for regional field handling.",
      actor: { id: 8, role: "operations_manager" },
    });

    assert.equal(requests[0].url.searchParams.get("assigned_manager_technician_id"), "eq.31");
    assert.equal(requests[0].url.searchParams.get("limit"), "50");
    assert.equal(requests[1].url.pathname, "/rest/v1/rpc/assign_complaint_case_manager");
    assert.deepEqual(requests[1].payload, {
      p_complaint_id: 4,
      p_expected_version: 1,
      p_manager_technician_id: 31,
      p_note: "Escalated for regional field handling.",
      p_actor_user_id: 8,
      p_actor_role: "operations_manager",
    });
  });

  it("creates and transitions complaints only through atomic RPCs", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: JSON.parse(init.body || "{}") });
      const body = url.pathname.endsWith("/create_complaint_case")
        ? { outcome: "created", complaint: { id: 4, reference: "CMP-4", version: 1 } }
        : { outcome: "updated", complaint: { id: 4, reference: "CMP-4", version: 2 } };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    await adapter.complaints.createCase({ caseData: { reference: "CMP-4" }, actor: { id: 8, role: "customer_service" } });
    await adapter.complaints.transitionCase({ complaintId: 4, expectedVersion: 1, status: "assigned_to_technician", stage: "technician", note: "Assigned", actor: { id: 8, role: "customer_service" } });

    assert.deepEqual(requests.map(({ url }) => url.pathname), [
      "/rest/v1/rpc/create_complaint_case",
      "/rest/v1/rpc/transition_complaint_case",
    ]);
    assert.deepEqual(requests[0].payload, {
      p_case: { reference: "CMP-4" },
      p_actor_user_id: 8,
      p_actor_role: "customer_service",
    });
    assert.deepEqual(requests[1].payload, {
      p_complaint_id: 4,
      p_expected_version: 1,
      p_status: "assigned_to_technician",
      p_stage: "technician",
      p_note: "Assigned",
      p_actor_user_id: 8,
      p_actor_role: "customer_service",
    });
  });

  it("uses one bounded database read for canonical city/office search, stage counts, and customer pages", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const resource = url.pathname.split('/').at(-1);
      if (resource === 'project_customer_access') return Response.json([{ id: 1, project_id: 7, user_id: 17, status: 'active', can_view_evidence: false }]);
      if (resource === 'projects') return Response.json([{ id: 7, project_code: 'SCH-7', name: 'Schools' }]);
      if (resource === 'project_areas') return Response.json([{ id: 11, code: 'EST', name: 'Eastern', sort_order: 1 }]);
      if (resource === 'read_project_customer_sites_scheduled') return Response.json({
        rows: [{ id: 20, school_code: 'SCH-20', school_name: 'Dammam school', project_area_id: 11, city: { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' }, education_office: 'شرق الدمام', execution: { stage: 'unassigned' } }],
        stageCounts: { unassigned: 3, assigned: 4, delivered: 5, installed: 6, correction_required: 7, inspected: 8, closed: 9 },
        page: { limit: 20, offset: 40, total: 1 },
      });
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'secret' });
    const dashboard = await adapter.projectCustomers.getCustomerDashboard(17, 7, { query: 'Dammam', stage: 'assigned', limit: 20, offset: 40 });
    assert.deepEqual(dashboard.summary, { total: 42, unassigned: 3, assigned: 4, delivered: 5, installed: 6, correction_required: 7, inspected: 8, closed: 9, completionPercentage: 21 });
    assert.deepEqual(dashboard.page, { limit: 20, offset: 40, total: 1 });
    assert.equal(dashboard.sites[0].city.code, 'dammam');
    assert.equal(dashboard.sites[0].education_office, 'شرق الدمام');
    assert.equal(requests.some(({ url }) => url.pathname.endsWith('/project_execution_events')), false);
    assert.equal(requests.some(({ url }) => url.pathname.endsWith('/project_sites')), false);
    const pageRequest = requests.find(({ url }) => url.pathname.endsWith('/rpc/read_project_customer_sites_scheduled'));
    assert.deepEqual(JSON.parse(pageRequest.init.body), {
      p_project_id: 7, p_customer_user_id: 17, p_query: 'Dammam', p_stage: 'assigned', p_limit: 20, p_offset: 40,
      p_installed_from: null, p_installed_to: null, p_scheduled_date: null,
    });
  });

  it("forwards a valid installed-date range and drops a malformed one", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const resource = url.pathname.split('/').at(-1);
      if (resource === 'project_customer_access') return Response.json([{ id: 1, project_id: 7, user_id: 17, status: 'active', can_view_evidence: false }]);
      if (resource === 'projects') return Response.json([{ id: 7, project_code: 'SCH-7', name: 'Schools' }]);
      if (resource === 'project_areas') return Response.json([]);
      if (resource === 'read_project_customer_sites_scheduled') return Response.json({ rows: [], stageCounts: {}, page: { limit: 20, offset: 0, total: 0 } });
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'secret' });
    await adapter.projectCustomers.getCustomerDashboard(17, 7, { installedFrom: '2026-09-01', installedTo: 'not-a-date' });
    const pageRequest = requests.find(({ url }) => url.pathname.endsWith('/rpc/read_project_customer_sites_scheduled'));
    const body = JSON.parse(pageRequest.init.body);
    assert.equal(body.p_installed_from, '2026-09-01');
    assert.equal(body.p_installed_to, null);
  });

  it("forwards a valid installed-date range and drops a malformed one for the installation report", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const resource = url.pathname.split('/').at(-1);
      if (resource === 'project_customer_access') return Response.json([{ id: 1, project_id: 7, user_id: 17, status: 'active', can_view_evidence: false }]);
      if (resource === 'projects') return Response.json([{ id: 7, project_code: 'SCH-7', name: 'Schools' }]);
      if (resource === 'read_project_customer_installation_report') return Response.json({ schools: [] });
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'secret' });
    await adapter.projectCustomers.getCustomerInstallationReport(17, 7, { installedFrom: '2026-09-01', installedTo: 'not-a-date' });
    const reportRequest = requests.find(({ url }) => url.pathname.endsWith('/rpc/read_project_customer_installation_report'));
    const body = JSON.parse(reportRequest.init.body);
    assert.deepEqual(body, { p_project_id: 7, p_customer_user_id: 17, p_installed_from: '2026-09-01', p_installed_to: null });
  });

  it("reads customer activity independently from the current school page", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const resource = url.pathname.split('/').at(-1);
      if (resource === 'project_customer_access') return Response.json([{ id: 1, project_id: 7, user_id: 17, status: 'active', can_view_evidence: true }]);
      if (resource === 'project_execution_events') {
        return new Response(JSON.stringify([{ id: 12, project_site_id: 20, event_type: 'closed', from_stage: 'inspected', to_stage: 'closed', public_note: 'Closed', project_sites: { site_code: 'SCH-20', name: 'Dammam school', education_office: 'East', project_area_cities: { city_code: 'dammam', operational_cities: { code: 'dammam', name_ar: 'الدمام', name_en: 'Dammam' } } } }]), { headers: { 'content-type': 'application/json', 'content-range': '0-0/41' } });
      }
      if (resource === 'project_execution_evidence') return Response.json([{ id: 88, event_id: 12, file_name: 'closure.pdf', visibility: 'client' }]);
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'secret' });
    const activity = await adapter.projectCustomers.getCustomerActivity(17, 7, { limit: 20, offset: 40 });
    assert.equal(activity.items[0].project_sites.project_area_cities.city_code, 'dammam');
    assert.equal(activity.items[0].evidence[0].id, 88);
    assert.deepEqual(activity.page, { limit: 20, offset: 40, total: 41 });
    const eventRequest = requests.find(({ url }) => url.pathname.endsWith('/project_execution_events')).url;
    assert.equal(eventRequest.searchParams.get('project_site_id'), null);
    assert.equal(eventRequest.searchParams.get('limit'), '20');
    assert.equal(eventRequest.searchParams.get('offset'), '40');
    assert.equal(eventRequest.searchParams.get('project_sites.status'), 'eq.active');
    assert.equal(requests.find(({ url }) => url.pathname.endsWith('/project_execution_events')).init.headers.Prefer, 'count=exact');
    const evidenceRequest = requests.find(({ url }) => url.pathname.endsWith('/project_execution_evidence')).url;
    assert.equal(evidenceRequest.searchParams.get('event_id'), 'in.(12)');
    assert.equal(evidenceRequest.searchParams.get('visibility'), 'eq.client');
  });

  it("reads project planning through bounded named PostgREST operations", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const table = url.pathname.split("/").at(-1);
      const body = table === "projects"
        ? [{ id: 7, project_code: "SCHOOL-AC-2026", source_revision: 2 }]
        : table === "project_areas"
          ? [{ id: 11, project_id: 7, code: "JED" }]
          : table === "project_area_targets"
            ? [{ id: 21, project_id: 7, project_area_id: 11, unit_count: 800 }]
            : [{ id: 31 }];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "content-type": "application/json",
          ...(table === "project_sites" ? { "content-range": "0-0/1426" } : {}),
        },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const list = await adapter.projects.listRows();
    const project = await adapter.projects.getById(7);
    const areas = await adapter.projects.listAreaRows(7);
    const targets = await adapter.projects.listAreaTargetRows(7);
    const siteCount = await adapter.projects.countSiteRows(7);

    assert.equal(list.results[0].id, 7);
    assert.equal(project.project_code, "SCHOOL-AC-2026");
    assert.equal(project.source_revision, 2);
    assert.equal(areas.results[0].code, "JED");
    assert.equal(targets.results[0].unit_count, 800);
    assert.equal(siteCount, 1426);
    assert.deepEqual(requests.map(({ url }) => url.pathname), [
      "/rest/v1/projects",
      "/rest/v1/projects",
      "/rest/v1/project_areas",
      "/rest/v1/project_area_targets",
      "/rest/v1/project_sites",
    ]);
    assert.equal(requests[0].url.searchParams.get("limit"), "100");
    assert.equal(requests[0].url.searchParams.get("status"), "neq.canceled");
    assert.match(requests[0].url.searchParams.get("select"), /source_revision/);
    assert.match(requests[1].url.searchParams.get("select"), /source_revision/);
    assert.equal(requests[2].url.searchParams.get("project_id"), "eq.7");
    assert.equal(requests[4].init.headers.Prefer, "count=exact");
  });

  it("creates a complete project workspace through one transactional RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      requests.push({ url: new URL(String(input)), init, payload: JSON.parse(init.body || "{}") });
      return new Response(JSON.stringify({ project_id: 7 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const input = {
      project: { projectCode: "SCHOOL-AC-2026", name: "School AC" },
      areas: [{ code: "JED", name: "Jeddah", targets: [] }],
      createdByUserId: 9,
      actor: { role: "admin" },
      actorMetadata: { requestId: "req-1" },
      idempotencyKey: "create-key",
      commandFingerprint: "a".repeat(64),
    };

    const result = await adapter.projects.createWorkspace(input);

    assert.equal(result.project_id, 7);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/create_project_workspace");
    assert.deepEqual(requests[0].payload, {
      p_project: input.project,
      p_areas: input.areas,
      p_created_by_user_id: 9,
      p_actor: { requestId: "req-1", role: "admin" },
      p_actor_role: "admin",
      p_idempotency_key: "create-key",
      p_command_fingerprint: "a".repeat(64),
    });
  });

  it("uses bounded configuration reads, baseline quantities, and exact command RPCs", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const payload = init.body ? JSON.parse(init.body) : null;
      requests.push({ url, payload });
      const resource = url.pathname.split("/").at(-1);
      let body = [];
      if (resource === "projects") body = [{ id: 5, source_revision: 8, configuration_catalog_version: 3 }];
      if (resource === "project_configuration_versions") body = [{ id: 17, project_id: 5, version_number: 3, status: "draft", version: 3 }];
      if (resource === "project_equipment_types") body = [{ id: 7, project_id: 5, code: "cassette" }];
      if (resource === "project_configuration_areas") body = [{ id: 12, project_id: 5, configuration_version_id: 17 }];
      if (resource === "project_configuration_targets") body = [{ id: 20, project_id: 5, configuration_version_id: 17 }];
      if (resource === "project_configuration_site_targets") body = [{ id: 30, baseline_unit_count: 8 }];
      if (/^(save|propose|publish|decide|apply)_project_/.test(resource)) body = { status: "ok" };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "content-range": "0-0/1" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const configuration = await adapter.projectConfiguration.getConfiguration({ projectId: 5, configurationVersionId: 17 });
    const validationContext = await adapter.projectConfiguration.getValidationContext({ projectId: 5 });
    const payloads = [["saveCatalog", { p_project_id: 5, p_expected_catalog_version: 3, p_command_fingerprint: "a".repeat(64), p_actor: { requestId: "req-catalog-5" } }], ["saveDraft", { p_project_id: 5 }], ["proposeDraft", { p_project_id: 5 }], ["publishVersion", { p_project_id: 5 }], ["saveChangeRequest", { p_project_id: 5 }], ["proposeChangeRequest", { p_project_id: 5 }], ["decideChangeRequest", { p_project_id: 5 }], ["applyChangeRequest", { p_project_id: 5 }]];
    for (const [method, payload] of payloads) await adapter.projectConfiguration[method](payload);

    assert.equal(configuration.siteTargets[0].baseline_unit_count, 8);
    assert.equal(configuration.project.configuration_catalog_version, 3);
    assert.match(requests.find(({ url }) => url.pathname.endsWith("/projects")).url.searchParams.get("select"), /configuration_catalog_version/);
    assert.equal(requests.find(({ url }) => url.pathname.endsWith("/project_equipment_types")).url.searchParams.get("status"), null);
    assert.equal(validationContext.project.source_revision, 8);
    assert.equal(validationContext.sites.length, 0);
    const validationSiteRead = requests.find(({ url }) => url.pathname.endsWith("/project_sites") && url.searchParams.get("limit") === "1000");
    assert.equal(validationSiteRead.url.searchParams.get("status"), "eq.active");
    assert.equal(validationSiteRead.url.searchParams.get("source_presence_status"), "eq.present");
    assert.equal(validationSiteRead.url.searchParams.get("site_type"), "eq.school");
    assert.equal(validationSiteRead.url.searchParams.get("project_site_imports.status"), "eq.committed");
    // PostgREST rejects a filter on an embedded resource missing from select (PGRST108), including the count probe.
    for (const { url } of requests.filter(({ url }) => url.pathname.endsWith("/project_sites") && url.searchParams.has("project_site_imports.status"))) {
      assert.match(url.searchParams.get("select"), /project_site_imports!inner/);
    }
    assert.equal(validationSiteRead.url.searchParams.get("limit"), "1000");
    assert.match(validationSiteRead.url.searchParams.get("select"), /project_area_id/);
    assert.match(validationSiteRead.url.searchParams.get("select"), /last_seen_import_id/);
    assert.match(validationSiteRead.url.searchParams.get("select"), /project_site_imports!inner/);
    assert.match(validationSiteRead.url.searchParams.get("select"), /project_site_equipment_targets/);
    assert.match(validationSiteRead.url.searchParams.get("select"), /baseline_unit_count/);
    const siteRead = requests.find(({ url }) => url.pathname.endsWith("/project_configuration_site_targets"));
    assert.match(siteRead.url.searchParams.get("select"), /baseline_unit_count/);
    assert.match(siteRead.url.searchParams.get("select"), /project_sites!inner\(site_code,name\)/);
    assert.equal(siteRead.url.searchParams.get("limit"), "1000");
    assert.deepEqual(requests.filter(({ url }) => url.pathname.includes("/rpc/")).map(({ url, payload }) => [url.pathname, payload]), [
      ["/rest/v1/rpc/save_project_configuration_catalog", { p_project_id: 5, p_expected_catalog_version: 3, p_command_fingerprint: "a".repeat(64), p_actor: { requestId: "req-catalog-5" } }],
      ["/rest/v1/rpc/save_project_configuration_draft", { p_project_id: 5 }], ["/rest/v1/rpc/propose_project_configuration", { p_project_id: 5 }],
      ["/rest/v1/rpc/publish_project_configuration", { p_project_id: 5 }], ["/rest/v1/rpc/save_project_change_request_draft", { p_project_id: 5 }],
      ["/rest/v1/rpc/propose_project_change_request", { p_project_id: 5 }], ["/rest/v1/rpc/decide_project_change_request", { p_project_id: 5 }],
      ["/rest/v1/rpc/apply_project_change_request", { p_project_id: 5 }],
    ]);
  });

  it("detects authoritative area and equipment overflow before bounded configuration validation reads", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const resource = url.pathname.split("/").at(-1);
      const body = resource === "projects" ? [{ id: 5, source_revision: 8 }] : [];
      const total = resource === "project_areas" || resource === "project_equipment_types" ? 201 : 0;
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "content-range": `0-0/${total}` } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const context = await adapter.projectConfiguration.getValidationContext({ projectId: 5 });

    assert.equal(context.areasOverflow, true);
    assert.equal(context.equipmentTypesOverflow, true);
    assert.deepEqual(context.areas, []);
    assert.deepEqual(context.equipmentTypes, []);
    for (const resource of ["project_areas", "project_equipment_types"]) {
      const reads = requests.filter(({ url }) => url.pathname.endsWith(`/${resource}`));
      assert.equal(reads.length, 1);
      assert.equal(reads[0].url.searchParams.get("limit"), "1");
      assert.equal(reads[0].init.headers.Prefer, "count=exact");
    }
  });

  it("reads bounded project execution data and preserves exact atomic RPC payloads", async () => {
    const requests = [];
    const stageCount = {
      unassigned: 0,
      assigned: 1,
      delivered: 2,
      installed: 4,
      correction_required: 1,
      inspected: 5,
      closed: 6,
    };
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const payload = init.body ? JSON.parse(init.body) : null;
      requests.push({ url, payload });
      const resource = url.pathname.split("/").at(-1);
      let body = [];
      if (resource === "projects") body = [{ id: 7, name: "Schools" }];
      if (resource === "project_areas") body = [{ id: 11, project_id: 7, name: "Jeddah" }];
      if (resource === "project_execution_teams") body = [{ id: 20, project_id: 7, status: "active" }];
      if (resource === "read_project_execution_sites_scheduled") body = {
        rows: [{
          id: 101,
          project_id: 7,
          project_area_id: 11,
          site_code: "SCH-1",
          name: "School One",
          project_area_cities: { city_code: "dammam" },
          execution: {
          id: 30,
          team_id: 20,
          stage: "assigned",
          version: 1,
          },
          equipment: [{ equipment_type_id: 71, baseline_unit_count: 8, delivered_unit_count: 0, installed_unit_count: 0, accepted_unit_count: 0 }],
          project_site_equipment_targets: [{ equipment_type_id: 71, equipment_type_code: "window", baseline_unit_count: 8 }],
        }],
        stageCounts: stageCount,
        page: { limit: 50, offset: 25, total: 1426 },
      };
      if (resource === "users") body = [
        { id: 14, name: "Lead", email: "lead@example.test", status: "active", role: "technician" },
        { id: 15, name: "Member", email: "member@example.test", status: "active", role: "technician" },
      ];
      if (resource === "project_execution_events") body = [{ id: 40, project_site_id: 101 }];
      if (resource === "upsert_project_execution_team") body = { teamId: 20, version: 1 };
      if (resource === "assign_project_sites_to_team") body = { assignments: [{ siteId: 101, version: 1 }] };
      if (resource === "transition_project_site_execution") body = { siteId: 101, stage: "delivered", version: 2 };
      if (resource === "execute_project_site_action") body = { siteId: 101, action: "confirm_delivery", stage: "delivered", version: 2 };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const dashboard = await adapter.projectExecution.getDashboard({
      projectId: 7,
      teamIds: [20],
      eligibleUserIds: [14, 15],
      includeEligibleTechnicians: true,
      areaId: 11,
      teamId: 20,
      stage: "assigned",
      query: "School One",
      cityCode: "Dammam",
      limit: 50,
      offset: 25,
      siteId: 101,
    });
    const teamPayload = { p_project_id: 7, p_team_id: null, p_expected_version: 0 };
    const assignmentPayload = { p_project_id: 7, p_team_id: 20, p_assignments: [{ siteId: 101, expectedVersion: 0 }] };
    const transitionPayload = { p_project_id: 7, p_project_site_id: 101, p_next_stage: "delivered" };
    const actionPayload = { p_project_id: 7, p_project_site_id: 101, p_action: "confirm_delivery" };
    await adapter.projectExecution.upsertTeam(teamPayload);
    await adapter.projectExecution.assignSites(assignmentPayload);
    await adapter.projectExecution.transitionSite(transitionPayload);
    await adapter.projectExecution.executeAction(actionPayload);

    assert.deepEqual(dashboard.stageCounts, stageCount);
    assert.equal(dashboard.totalSites, 19);
    assert.equal(dashboard.sites[0].execution.stage, "assigned");
    assert.equal(dashboard.sites[0].project_area_cities.city_code, "dammam");
    const siteRequest = requests.find(({ url }) => url.pathname.endsWith("/rpc/read_project_execution_sites_scheduled"));
    assert.deepEqual(siteRequest.payload, {
      p_project_id: 7, p_site_id: 101, p_area_id: 11, p_team_ids: [20],
      p_stage: "assigned", p_query: "School One", p_city_code: "dammam", p_limit: 50, p_offset: 25,
      p_assigned_user_id: null, p_scheduled_date: null,
    });
    assert.equal(dashboard.sites[0].equipment[0].equipment_type_id, 71);
    assert.equal(requests.some(({ url }) => url.pathname.endsWith("/project_sites")), false);
    const eventRequest = requests.find(({ url }) => url.pathname.endsWith("/project_execution_events"));
    assert.equal(eventRequest.url.searchParams.get("limit"), "250");
    const eligibleRequest = requests.find(({ url }) => url.pathname.endsWith("/users"));
    assert.equal(eligibleRequest.url.searchParams.get("id"), "in.(14,15)");
    assert.equal(dashboard.filteredTotal, 1426);
    assert.deepEqual(requests.slice(-4).map(({ url, payload }) => [url.pathname, payload]), [
      ["/rest/v1/rpc/upsert_project_execution_team", teamPayload],
      ["/rest/v1/rpc/assign_project_sites_to_team", assignmentPayload],
      ["/rest/v1/rpc/transition_project_site_execution", transitionPayload],
      ["/rest/v1/rpc/execute_project_site_action", actionPayload],
    ]);
  });

  it("counts explicit unassigned execution rows together with sites without an execution", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: init.body ? JSON.parse(init.body) : null });
      const resource = url.pathname.split("/").at(-1);
      if (resource === "projects") return Response.json([{ id: 7, name: "Schools" }]);
      if (resource === "project_areas") return Response.json([]);
      if (resource === "project_execution_teams") return Response.json([]);
      if (resource === "read_project_execution_sites_scheduled") return Response.json({
        rows: [{ id: 101, execution: { stage: "unassigned" }, project_area_cities: { city_code: "dammam" }, equipment: [] }],
        stageCounts: { unassigned: 2, assigned: 0, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 0 },
        page: { limit: 20, offset: 0, total: 2 },
      });
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const dashboard = await adapter.projectExecution.getDashboard({ projectId: 7, stage: "unassigned", query: "School", cityCode: "Dammam", limit: 20, offset: 0 });
    assert.equal(dashboard.stageCounts.unassigned, 2);
    assert.equal(dashboard.sites[0].execution.stage, "unassigned");
    const read = requests.find(({ url }) => url.pathname.endsWith("/rpc/read_project_execution_sites_scheduled"));
    assert.deepEqual(read.payload, {
      p_project_id: 7, p_site_id: null, p_area_id: null, p_team_ids: null,
      p_stage: "unassigned", p_query: "School", p_city_code: "dammam", p_limit: 20, p_offset: 0,
      p_assigned_user_id: null, p_scheduled_date: null,
    });
  });

  it("reads one action scope and bounded technician project tasks at the database boundary", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/project_site_executions")) {
        return new Response(JSON.stringify([{
          id: 30,
          project_id: 7,
          project_site_id: 101,
          team_id: 20,
          assigned_user_id: 15,
          stage: "delivered",
          version: 3,
          project_sites: {
            id: 101,
            site_code: "SCH-1",
            name: "School One",
            projects: { id: 7, project_code: "SCH-7", name: "Schools" },
            project_site_equipment_targets: [
              { equipment_type_id: 8, baseline_unit_count: 2 },
            ],
            project_site_equipment_executions: [
              { equipment_type_id: 8, baseline_unit_count: 2, delivered_unit_count: 2, installed_unit_count: 0 },
            ],
          },
        }]), {
          status: 200,
          headers: { "content-type": "application/json", "content-range": "0-0/1" },
        });
      }
      if (url.pathname.endsWith("/project_execution_team_members")) {
        return new Response(JSON.stringify([{ member_role: "member" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const scope = await adapter.projectExecution.getSiteActionScope(7, 101, 15);
    const tasks = await adapter.projectExecution.listTechnicianTasks({
      userId: 15,
      assignedUserId: 15,
      teamIds: null,
      stage: "delivered",
      query: "School One",
      limit: 50,
      offset: 25,
    });

    assert.deepEqual(scope, {
      executionId: 30,
      teamId: 20,
      assignedUserId: 15,
      stage: "delivered",
      version: 3,
      membershipRole: "member",
    });
    assert.equal(tasks.total, 1);
    assert.equal(tasks.results[0].execution.stage, "delivered");
    assert.equal(tasks.results[0].project.project_code, "SCH-7");
    assert.equal(tasks.results[0].baseline[0].baseline_unit_count, 2);
    assert.equal(tasks.results[0].equipment[0].delivered_unit_count, 2);
    const taskRequest = requests.filter((url) => url.pathname.endsWith("/project_site_executions")).at(-1);
    assert.equal(taskRequest.searchParams.get("assigned_user_id"), "eq.15");
    assert.equal(taskRequest.searchParams.get("stage"), "eq.delivered");
    assert.equal(taskRequest.searchParams.get("limit"), "50");
    assert.equal(taskRequest.searchParams.get("offset"), "25");
    assert.match(taskRequest.searchParams.get("project_sites.or"), /site_code\.ilike.*name\.ilike/);
    assert.match(taskRequest.searchParams.get("select"), /projects!project_sites_project_fkey!inner/);
  });

  it("allows only the individual project assignee or its team lead to transition a distributed school", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/project_site_executions")) {
        const siteId = Number(String(url.searchParams.get("project_site_id") || "").replace("eq.", ""));
        return new Response(JSON.stringify([{
          team_id: 20,
          assigned_user_id: siteId === 101 ? 15 : null,
        }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/project_execution_team_members")) {
        const userId = Number(String(url.searchParams.get("user_id") || "").replace("eq.", ""));
        return new Response(JSON.stringify([{
          id: 80 + userId,
          member_role: userId === 14 ? "lead" : "member",
        }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    assert.equal(await adapter.projectExecution.isUserAssignedToSite(7, 101, 15), true);
    assert.equal(await adapter.projectExecution.isUserAssignedToSite(7, 101, 14), true);
    assert.equal(await adapter.projectExecution.isUserAssignedToSite(7, 101, 16), false);
    assert.equal(await adapter.projectExecution.isUserAssignedToSite(7, 102, 15), false);
    assert.equal(await adapter.projectExecution.isUserAssignedToSite(7, 102, 14), true);
  });

  it("reads legacy identity data through scoped PostgREST requests with column fallbacks", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      const select = url.searchParams.get("select") || "";
      if (url.pathname.endsWith("/users") && select.includes("auth_user_id")) {
        return new Response(JSON.stringify({ message: "column users.auth_user_id does not exist" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/users")) {
        return new Response(JSON.stringify([{ id: 7, email: "legacy@example.com", role: "technician" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/user_workspace_roles")) {
        return new Response(JSON.stringify([{ role: "technician" }, { role: "team_manager" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 11, user_id: 7, team_role: "member" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const user = await adapter.identity.getLegacyUserByEmail("legacy@example.com");
    const roles = await adapter.identity.listWorkspaceRoles(7);
    const technician = await adapter.identity.getTechnicianByUserId(7);

    assert.equal(user.id, 7);
    assert.deepEqual(roles.results.map((row) => row.role), ["technician", "team_manager"]);
    assert.equal(technician.id, 11);
    assert.equal(requests.filter((url) => url.pathname.endsWith("/users")).length, 2);
    assert.equal(requests[0].searchParams.get("email"), "eq.legacy@example.com");
    assert.equal(requests.at(-1).searchParams.get("user_id"), "eq.7");
    assert.equal(requests.at(-1).searchParams.get("limit"), "1");
  });

  it("updates a managed identity and its roles through one transactional RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init, payload: JSON.parse(init.body || "{}") });
      return new Response(JSON.stringify({ id: 7, session_version: 4 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const updated = await adapter.identity.updateManagedProfile({
      id: 7,
      name: "Managed User",
      passwordHash: "managed-by-supabase-auth",
      role: "technician",
      status: "active",
      workspaceRoles: ["technician", "operations_manager"],
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/update_managed_user_profile");
    assert.equal(requests[0].init.method, "POST");
    assert.deepEqual(requests[0].payload, {
      p_user_id: 7,
      p_name: "Managed User",
      p_password_hash: "managed-by-supabase-auth",
      p_role: "technician",
      p_status: "active",
      p_roles: ["technician", "operations_manager"],
    });
    assert.equal(updated.session_version, 4);
  });

  it("creates and updates a technician account through transactional RPCs", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: JSON.parse(init.body || "{}") });
      const body = url.pathname.endsWith("/create_managed_technician_account")
        ? { user_id: 7, technician_id: 11 }
        : { user_id: 7, technician_id: 11, session_version: 5 };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const input = {
      name: "Managed Technician",
      email: "tech@example.com",
      passwordHash: "managed-hash",
      role: "technician",
      userStatus: "active",
      authUserId: "00000000-0000-0000-0000-000000000007",
      workspaceRoles: ["technician"],
      phone: "0500000000",
      zone: "riyadh",
      coverageKeys: ["riyadh"],
      technicianStatus: "available",
      notes: "",
      excelTechnicianCode: "QAZ-A",
      teamRole: "manager",
    };

    const created = await adapter.identity.createManagedTechnicianAccount(input);
    const updated = await adapter.identity.updateManagedTechnicianAccount({
      ...input,
      userId: 7,
      technicianId: 11,
      passwordHash: "",
    });

    assert.deepEqual(created, { user_id: 7, technician_id: 11 });
    assert.equal(updated.session_version, 5);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/create_managed_technician_account");
    assert.equal(requests[1].url.pathname, "/rest/v1/rpc/update_managed_technician_account");
    assert.equal(requests[0].payload.p_auth_user_id, input.authUserId);
    assert.deepEqual(requests[0].payload.p_coverage, ["riyadh"]);
    assert.equal(requests[1].payload.p_password_hash, null);
    assert.equal(requests[1].payload.p_remove_technician, false);
  });

  it("uses scoped RPCs for atomic import chunk claims, completion, and failure", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const payload = JSON.parse(init.body || "{}");
      requests.push({ url, init, payload });
      const outcome = url.pathname.endsWith("/claim_import_job_chunk")
        ? { outcome: "claimed", chunk: { chunk_index: 2 } }
        : url.pathname.endsWith("/complete_import_job_chunk")
          ? { outcome: "completed", job: { id: "job-1", status: "processing" } }
          : { outcome: "retry", attempts: 1, job: { id: "job-1", status: "processing" } };
      return new Response(JSON.stringify(outcome), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const claim = await adapter.imports.claimChunk({
      jobId: "job-1",
      staleBefore: "2026-08-15T01:00:00.000Z",
      claimToken: "2026-08-15T02:00:00.000Z",
    });
    const completion = await adapter.imports.completeChunk({
      jobId: "job-1",
      chunkIndex: 2,
      claimToken: "2026-08-15T02:00:00.000Z",
      processedCount: 10,
      remainingOrders: [{ requestNumber: "SO-1" }],
      report: { importedCount: 10 },
    });
    const failure = await adapter.imports.failChunk({
      jobId: "job-1",
      chunkIndex: 2,
      claimToken: "2026-08-15T02:00:00.000Z",
      error: "temporary",
      maxAttempts: 3,
    });

    assert.deepEqual(requests.map(({ url }) => url.pathname), [
      "/rest/v1/rpc/claim_import_job_chunk",
      "/rest/v1/rpc/complete_import_job_chunk",
      "/rest/v1/rpc/fail_import_job_chunk",
    ]);
    assert.equal(requests.every(({ init }) => init.method === "POST"), true);
    assert.equal(requests[1].payload.p_processed_count, 10);
    assert.deepEqual(requests[1].payload.p_remaining_orders, [{ requestNumber: "SO-1" }]);
    assert.equal(claim.outcome, "claimed");
    assert.equal(completion.outcome, "completed");
    assert.equal(failure.outcome, "retry");
  });

  it("creates an import job and its chunks through one transactional RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init, payload: JSON.parse(init.body || "{}") });
      return new Response(JSON.stringify({ id: "job-atomic", status: "pending", total_rows: 2 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const job = { id: "job-atomic", file_name: "orders.xlsx", total_rows: 2 };
    const chunks = [{ job_id: "job-atomic", chunk_index: 0, row_count: 2, orders_json: [{ id: 1 }, { id: 2 }] }];

    const created = await adapter.imports.createJob({ job, chunks, previewId: "preview-1" });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/create_import_job");
    assert.equal(requests[0].init.method, "POST");
    assert.deepEqual(requests[0].payload, {
      p_job: job,
      p_chunks: chunks,
      p_preview_id: "preview-1",
    });
    assert.equal(created.id, "job-atomic");
  });

  it("updates service orders through scoped PostgREST fields without SQL compatibility", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      if (init.method === "PATCH") {
        return new Response(JSON.stringify([{ id: 12 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify([{ id: 12, status: "completed", technician_id: null }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const updated = await adapter.serviceOrders.updateById(12, {
      status: "completed",
      audit_log_json: JSON.stringify([{ type: "status" }]),
    }, { onlyIfUnassigned: true });

    assert.equal(requests[0].url.pathname, "/rest/v1/service_orders");
    assert.equal(requests[0].url.searchParams.get("id"), "eq.12");
    assert.equal(requests[0].url.searchParams.get("technician_id"), "is.null");
    assert.equal(requests[0].init.method, "PATCH");
    assert.deepEqual(JSON.parse(requests[0].init.body).audit_log_json, [{ type: "status" }]);
    assert.equal(requests.some((request) => request.url.pathname.includes("execute_compat")), false);
    assert.equal(updated.id, 12);
  });

  it("keeps the latest200 messages visible in chronological order", async () => {
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      const rows = Array.from({ length: 205 }, (_, i) => ({ id: i + 1, order_id: 12, body: `Note ${i + 1}` }));
      if (url.searchParams.get("order").startsWith("created_at.desc")) rows.reverse();
      return Response.json(rows.slice(0, Number(url.searchParams.get("limit"))));
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const { results } = await adapter.serviceOrders.listMessages(12);
    assert.equal(results.length, 200);
    assert.equal(results[0].id, 6);
    assert.equal(results.at(-1).id, 205);
  });

  it("reads messages and appends a message with its audit entry atomically", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const payload = init.body ? JSON.parse(init.body) : null;
      requests.push({ url, init, payload });
      if (url.pathname.endsWith("/order_messages")) {
        return new Response(JSON.stringify([{ id: 21, order_id: 12, body: "Existing" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: 22, order_id: 12, body: "New note" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const auditEntry = { type: "internal_order_message", actor: "technician" };

    const listed = await adapter.serviceOrders.listMessages(12);
    const inserted = await adapter.serviceOrders.appendInternalMessage({
      orderId: 12,
      body: "New note",
      actorUserId: 7,
      actorName: "Regional Manager",
      actorRole: "technician",
      auditEntry,
    });

    assert.equal(listed.results[0].id, 21);
    assert.equal(inserted.id, 22);
    assert.equal(requests[0].url.searchParams.get("order_id"), "eq.12");
    assert.equal(requests[0].url.searchParams.get("limit"), "200");
    assert.equal(requests[1].url.pathname, "/rest/v1/rpc/append_order_message");
    assert.equal(requests[1].init.method, "POST");
    assert.deepEqual(requests[1].payload, {
      p_order_id: 12,
      p_body: "New note",
      p_actor_user_id: 7,
      p_actor_name: "Regional Manager",
      p_actor_role: "technician",
      p_audit_entry: auditEntry,
    });
    // The newest 200 are requested, then returned oldest first.
    assert.equal(requests[0].url.searchParams.get("order"), "created_at.desc,id.desc");

    await adapter.serviceOrders.appendInternalMessage({
      orderId: 12, body: "Keyed", actorUserId: 7, actorName: "Tech", actorRole: "technician", auditEntry,
      clientMessageId: "5f0b6a3e-8c1d-4e2f-9a7b-1c2d3e4f5a6b",
    });
    assert.equal(requests[2].payload.p_client_message_id, "5f0b6a3e-8c1d-4e2f-9a7b-1c2d3e4f5a6b");
  });

  it("returns the newest 200 order messages oldest first", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify([{ id: 30 }, { id: 29 }, { id: 28 }]), {
      status: 200, headers: { "content-type": "application/json" },
    });
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const listed = await adapter.serviceOrders.listMessages(12);
    assert.deepEqual(listed.results.map((row) => row.id), [28, 29, 30]);
  });

  it("applies an automatic assignment batch in one RPC request", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify({ assignments: [{ orderId: 7 }], reviews: [], skipped: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const payload = {
      assignments: [{ orderId: 7, technicianId: 3 }],
      reviews: [{ orderId: 8 }],
      actor: { name: "VPS", role: "system" },
      requestContext: { ipAddress: "127.0.0.1" },
    };

    const result = await adapter.operations.applyAutoAssignmentBatch(payload);

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/apply_auto_assignment_batch");
    assert.equal(requests[0].init.method, "POST");
    assert.deepEqual(JSON.parse(requests[0].init.body), {
      p_assignments: payload.assignments,
      p_reviews: payload.reviews,
      p_actor: payload.actor,
      p_request_context: payload.requestContext,
    });
    assert.deepEqual(result.assignments, [{ orderId: 7 }]);
  });

  it("reads date-scoped assignment candidates through the service-role RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init, payload: JSON.parse(init.body || "{}") });
      return new Response(JSON.stringify([{ id: 7, request_number: "WO-7" }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.operations.listAssignmentCandidateRows({
      assignmentState: "assigned",
      dateFrom: "2026-08-15",
      dateTo: "2026-08-16",
      limit: 501,
    });

    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/list_assignment_candidate_orders");
    assert.deepEqual(requests[0].payload, {
      p_assignment_state: "assigned",
      p_date_from: "2026-08-15",
      p_date_to: "2026-08-16",
      p_limit: 501,
    });
    assert.equal(result.results[0].id, 7);
  });

  it("applies automatic unassignment through the guarded batch RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: JSON.parse(init.body || "{}") });
      return new Response(JSON.stringify({ unassignments: [{ orderId: 7 }], skipped: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const payload = {
      unassignments: [{ orderId: 7, expectedTechnicianId: 3 }],
      actor: { id: 1, role: "operations_manager" },
      requestContext: { requestId: "request-7" },
    };

    const result = await adapter.operations.applyAutoUnassignmentBatch(payload);

    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/apply_auto_unassignment_batch");
    assert.deepEqual(requests[0].payload, {
      p_unassignments: payload.unassignments,
      p_actor: payload.actor,
      p_request_context: payload.requestContext,
    });
    assert.equal(result.unassignments[0].orderId, 7);
  });

  it("applies a manual regional delegation atomically and refreshes the assigned row", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init, payload: init.body ? JSON.parse(init.body) : null });
      if (url.pathname.endsWith("/rpc/apply_manual_order_assignment")) {
        return new Response(JSON.stringify({ outcome: "updated", notifications: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify([{ id: 7, request_number: "WO-7", technician_id: 3 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 3, user_id: 13, name: "Team member" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected request ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const input = {
      orderId: 7,
      expectedTechnicianId: 2,
      technicianId: 3,
      auditEntry: { type: "assignment", source: "manual" },
      actor: { id: 12, role: "technician" },
      requestContext: { requestId: "regional-7" },
      notifications: [{ userId: 13, title: "Assigned", body: "WO-7" }],
    };

    const result = await adapter.operations.applyManualOrderAssignment(input);

    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/apply_manual_order_assignment");
    assert.deepEqual(requests[0].payload, {
      p_order_id: 7,
      p_expected_technician_id: 2,
      p_technician_id: 3,
      p_audit_entry: input.auditEntry,
      p_actor: input.actor,
      p_request_context: input.requestContext,
      p_notifications: input.notifications,
    });
    assert.equal(result.outcome, "updated");
    assert.equal(result.order.technician_name, "Team member");
  });

  it("marks only a role-visible notification as read", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      if (init.method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify([{ id: 15, target_role: "technician" }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.notifications.markReadForUser({
      notificationId: 15,
      userId: 77,
      role: "technician",
    });

    assert.equal(result.changed, true);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].init.method, "PATCH");
    assert.equal(requests[1].url.searchParams.get("id"), "eq.15");
    assert.equal(requests[1].url.searchParams.get("user_id"), "eq.77");
  });

  it("lists audit rows through bounded PostgREST filters with an exact total", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([{ id: 9, event_type: "login", metadata_json: {} }]), {
        status: 200,
        headers: { "content-type": "application/json", "content-range": "0-0/17" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.audit.listLogs({
      pageSize: 20,
      offset: 40,
      eventType: "login",
      targetType: "user",
      q: "admin, unsafe(*)",
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/audit_logs");
    assert.equal(requests[0].url.searchParams.get("limit"), "20");
    assert.equal(requests[0].url.searchParams.get("offset"), "40");
    assert.equal(requests[0].url.searchParams.get("event_type"), "eq.login");
    assert.equal(requests[0].url.searchParams.get("target_type"), "eq.user");
    assert.doesNotMatch(requests[0].url.searchParams.get("or") || "", /unsafe\(\*\)/);
    assert.match(requests[0].url.searchParams.get("or") || "", /actor_email\.ilike\.\*admin unsafe \*/);
    assert.equal(requests[0].init.headers.Prefer, "count=exact");
    assert.equal(result.total, 17);
    assert.equal(result.results[0].id, 9);
  });

  it("builds technician notification summaries from date-scoped PostgREST rows", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      return new Response(
        JSON.stringify([
          { status: "scheduled", ac_count: 2, scheduled_date: "2026-08-15", preferred_date: null, created_at: "2026-08-01T00:00:00Z" },
          { status: "pending", ac_count: 1, scheduled_date: null, preferred_date: "2026-08-16", created_at: "2026-08-01T00:00:00Z" },
        ]),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const summary = await adapter.notifications.getTechnicianTaskSummary({
      technicianId: 44,
      today: "2026-08-15",
      tomorrow: "2026-08-16",
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.get("technician_id"), "eq.44");
    assert.match(requests[0].searchParams.get("or") || "", /scheduled_date\.eq\.2026-08-15/);
    assert.match(requests[0].searchParams.get("or") || "", /preferred_date\.eq\.2026-08-16/);
    assert.deepEqual(summary, {
      today: "2026-08-15",
      tomorrow: "2026-08-16",
      todayOrders: 1,
      todayDevices: 2,
      tomorrowOrders: 1,
      tomorrowDevices: 1,
    });
  });

  it("upserts assignment settings through PostgREST", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([{ id: 1 }]), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await adapter.settings.upsertAssignmentSettingsRow({ settingsJson: JSON.stringify({ enabled: true }) });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/assignment_settings");
    assert.equal(requests[0].url.searchParams.get("on_conflict"), "id");
    assert.equal(requests[0].init.method, "POST");
    assert.equal(requests[0].init.headers.Prefer, "resolution=merge-duplicates,return=representation");
    assert.equal(JSON.parse(requests[0].init.body).id, 1);
  });

  it("updates home/footer content only when updated_at still matches and only for those tables", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      requests.push({ url: new URL(String(input)), init });
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const row = await adapter.settings.updateContentSettingsRowIfCurrent({
      table: "footer_settings",
      values: { about_text: "x", useful_links_json: [{ label: "a", url: "/" }] },
      expectedUpdatedAt: "2026-11-17T08:00:00.123456+00:00",
    });
    assert.equal(row, null);
    assert.equal(requests[0].init.method, "PATCH");
    assert.equal(requests[0].url.pathname, "/rest/v1/footer_settings");
    assert.equal(requests[0].url.searchParams.get("updated_at"), "eq.2026-11-17T08:00:00.123456+00:00");
    assert.deepEqual(JSON.parse(requests[0].init.body).useful_links_json, [{ label: "a", url: "/" }]);
    await assert.rejects(() => adapter.settings.updateContentSettingsRowIfCurrent({ table: "users", values: {}, expectedUpdatedAt: "x" }));
  });

  it("updates assignment settings only when updated_at still matches", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const row = await adapter.settings.updateAssignmentSettingsRowIfCurrent({
      settingsJson: JSON.stringify({ enabled: false }),
      expectedUpdatedAt: "2026-11-16T09:20:40.024397+00:00",
    });

    assert.equal(row, null);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].init.method, "PATCH");
    assert.equal(requests[0].url.searchParams.get("id"), "eq.1");
    assert.equal(requests[0].url.searchParams.get("updated_at"), "eq.2026-11-16T09:20:40.024397+00:00");
    assert.equal(requests[0].init.headers.Prefer, "return=representation");
    assert.equal(JSON.parse(requests[0].init.body).settings_json, JSON.stringify({ enabled: false }));
  });

  it("pushes dated API reads to Supabase instead of loading all orders", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });

      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("limit"), "200");
        assert.equal(url.searchParams.get("offset"), "0");
        const booleanFilters = `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`;
        assert.match(booleanFilters, /scheduled_date\.gte\.2026-07-11/);
        assert.equal(init.headers?.Prefer, "count=exact");
        return new Response(
          JSON.stringify([
            {
              id: 7,
              request_number: "SO-7",
              customer_name: "Customer",
              status: "scheduled",
              city: "الرياض",
              scheduled_date: "2026-07-11",
              preferred_date: "2026-07-11",
              notes: "Zamil status: Shipped",
              technician_id: 3,
            },
          ]),
          {
            status: 200,
            headers: { "content-type": "application/json", "content-range": "0-0/1" },
          }
        );
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 3, name: "Tech", user_id: 30 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.operations.listServiceOrderRowsForApi({
      filters: {
        dateFrom: "2026-07-11",
        dateTo: "2026-07-11",
        status: "pending,scheduled",
        city: "riyadh",
      },
      sort: { by: "scheduledDate", direction: "asc" },
      pagination: { pageSize: 200, offset: 0 },
      includeTotal: true,
      user: { role: "operations_manager" },
    });

    assert.equal(requests.filter((request) => request.url.pathname.endsWith("/service_orders")).length, 1);
    assert.equal(result.total, 1);
    assert.equal(result.hasMore, false);
    assert.equal(result.results[0].id, 7);
    assert.equal(result.results[0].technician_name, "Tech");
  });

  it("reads dashboard summary through the summary RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/rpc/operations_summary")) {
        return new Response(
          JSON.stringify([
            {
              total_orders: 3,
              pending_orders: 1,
              active_orders: 0,
              completed_orders: 1,
              in_transit_orders: 0,
              canceled_orders: 0,
              return_request_orders: 1,
              return_overdue_orders: 1,
              total_devices: 3,
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const summary = await adapter.operations.getOperationsSummaryRow();

    assert.equal(requests.length, 1);
    assert.equal(summary.total_orders, 3);
    assert.equal(summary.pending_orders, 1);
    assert.equal(summary.completed_orders, 1);
    assert.equal(summary.return_request_orders, 1);
    assert.equal(summary.return_overdue_orders, 1);
    assert.equal(summary.total_devices, 3);
  });

  it("fails safely without loading orders when the summary RPC is missing", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/rpc/operations_summary")) {
        return new Response(
          JSON.stringify({ message: "Could not find the function public.operations_summary in the schema cache" }),
          { status: 404, headers: { "content-type": "application/json" } }
        );
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      () => adapter.operations.getOperationsSummaryRow(),
      (error) => {
        assert.equal(error.code, "SUPABASE_OPERATIONS_SUMMARY_RPC_MISSING");
        assert.match(error.message, /20260717045500_operations_summary_rpc\.sql/);
        return true;
      }
    );
    assert.equal(requests.length, 1);
    assert.equal(requests.some((url) => url.pathname.endsWith("/service_orders")), false);
    assert.equal(requests.some((url) => url.pathname.endsWith("/orders")), false);
  });

  it("caps dashboard order reads at 500 rows without fetching another page", async () => {
    const requests = [];
    const orders = Array.from({ length: 500 }, (_, index) => ({
      id: index + 1,
      request_number: `SO-${index + 1}`,
      customer_name: "Customer",
      status: "scheduled",
      city: "Riyadh",
      technician_id: null,
    }));

    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("limit"), "500");
        assert.equal(url.searchParams.get("offset"), "0");
        assert.equal(url.searchParams.get("status"), "not.in.(completed,canceled)");
        return new Response(JSON.stringify(orders), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.operations.listDashboardServiceOrderRows();

    assert.equal(result.results.length, 500);
    assert.equal(requests.filter((url) => url.pathname.endsWith("/service_orders")).length, 1);
  });

  it("reads a technician profile directly by user id", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/technicians")) {
        assert.equal(url.searchParams.get("user_id"), "eq.42");
        assert.equal(url.searchParams.get("limit"), "1");
        return new Response(
          JSON.stringify([
            {
              id: 9,
              user_id: 42,
              name: "Technician",
              phone: "050",
              zone: "Riyadh",
              coverage_json: [],
              status: "available",
              notes: null,
              excel_technician_code: null,
              manager_technician_id: null,
              team_role: "manager",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.pathname.endsWith("/users")) {
        assert.equal(url.searchParams.get("id"), "eq.42");
        return new Response(JSON.stringify([{ id: 42, email: "tech@example.com" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const technician = await adapter.operations.getTechnicianRowForUser(42);

    assert.equal(requests.length, 2);
    assert.equal(technician.id, 9);
    assert.equal(technician.email, "tech@example.com");
    assert.equal(technician.notes, "");
    assert.equal(technician.excel_technician_code, "");
  });

  it("filters technician team orders without exact totals", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });

      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("technician_id"), "in.(9,10)");
        assert.match(url.searchParams.get("select") || "", /(?:^|,)phone(?:,|$)/);
        assert.equal(url.searchParams.get("status"), "in.(completed)");
        assert.equal(url.searchParams.get("limit"), "501");
        assert.equal(url.searchParams.get("offset"), "0");
        assert.equal(init.headers?.Prefer, undefined);
        return new Response(
          JSON.stringify([
            {
              id: 11,
              request_number: "SO-11",
              customer_name: "Customer",
              phone: "0500000098",
              status: "completed",
              city: "Riyadh",
              technician_id: 9,
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 9, name: "Tech", user_id: 42 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [9, 10], status: "completed" },
      sort: { by: "id", direction: "desc" },
      pagination: { pageSize: 500, offset: 0 },
      includeTotal: false,
      user: { role: "technician", technicianIds: [9, 10] },
    });

    assert.equal(requests.filter((request) => request.url.pathname.endsWith("/service_orders")).length, 1);
    assert.equal(page.total, null);
    assert.equal(page.hasMore, false);
    assert.equal(page.results[0].id, 11);
    assert.equal(page.results[0].phone, "0500000098");
  });

  it("calls the bounded operations analytics RPC with normalized arguments", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), payload: JSON.parse(init.body || "{}") };
      return new Response(JSON.stringify({ totals: { orders: 3 }, byStatus: [], byDate: [], byTechnician: [], byArea: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const analytics = await adapter.operations.getDashboardAnalytics({
      dateFrom: "2026-08-09",
      dateTo: "2026-08-15",
      statuses: ["pending"],
      technicianId: 7,
      cityValues: [" Riyadh ", "Riyadh", "Jeddah"],
      slaRisk: true,
    });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/operations_dashboard_analytics");
    assert.deepEqual(captured.payload, {
      p_date_from: "2026-08-09", p_date_to: "2026-08-15", p_statuses: ["pending"],
      p_technician_id: 7, p_unassigned: false, p_city_values: ["Riyadh", "Jeddah"], p_sla_risk: true,
    });
    assert.equal(analytics.totals.orders, 3);
  });

  it("keeps an unfiltered operations read bounded in PostgREST", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        requests.push({ url, init });
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: {}, sort: { by: "id", direction: "desc" },
      pagination: { pageSize: 50, offset: 0 }, includeTotal: false,
      user: { role: "operations_manager" },
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.searchParams.get("limit"), "51");
    assert.equal(requests[0].url.searchParams.get("offset"), "0");
    assert.equal(requests[0].init.headers?.Prefer, undefined);
  });

  it("reads only technicians referenced by the bounded order page", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify([
          { id: 1, customer_name: "A", technician_id: 7 },
          { id: 2, customer_name: "B", technician_id: 8 },
          { id: 3, customer_name: "C", technician_id: 7 },
        ]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/technicians")) {
        assert.equal(url.searchParams.get("id"), "in.(7,8)");
        assert.equal(url.searchParams.get("limit"), "2");
        return new Response(JSON.stringify([
          { id: 7, name: "T7", user_id: 70 },
          { id: 8, name: "T8", user_id: 80 },
        ]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: {}, sort: { by: "id", direction: "asc" },
      pagination: { pageSize: 3, offset: 0 }, includeTotal: false,
      user: { role: "operations_manager" },
    });
    assert.equal(requests.filter((url) => url.pathname.endsWith("/technicians")).length, 1);
    assert.deepEqual(page.results.map((row) => row.technician_name), ["T7", "T8", "T7"]);
  });

  it("pushes focused filters and a stable cursor before bounded PostgREST pagination", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        requests.push(url);
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: {
        cityValues: ["Dammam", "الدمام", "Khobar", "الخبر"],
        sources: ["zamil", "customer_service"],
        importMethods: ["manual"],
        technicianId: "unassigned",
        dateFrom: "2026-08-09",
        dateTo: "2026-08-10",
        search: "SO-42",
        slaRisk: true,
      },
      sort: { by: "customerName", direction: "asc" },
      cursor: { sortBy: "customerName", direction: "asc", value: "Mona", id: 9 },
      pagination: { pageSize: 50, offset: 0 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });
    assert.equal(requests.length, 1);
    const url = requests[0];
    assert.equal(url.searchParams.get("limit"), "51");
    assert.equal(url.searchParams.get("technician_id"), "is.null");
    const booleanFilters = `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`;
    assert.match(booleanFilters, /city\.ilike\."Dammam"/);
    assert.match(booleanFilters, /order_source_code\.in\.\("zamil","customer_service"\)/);
    assert.match(booleanFilters, /request_number\.ilike\."SO-42\*"/);
    assert.equal(url.searchParams.get("import_method_code"), 'in.("manual")');
    assert.match(booleanFilters, /scheduled_date\.gte\.2026-08-09/);
    assert.match(booleanFilters, /status\.in\.\(delayed,suspended\)/);
    assert.match(booleanFilters, /customer_name\.gt/);
  });

  it("uses effective task-date branch pagination for scheduled-date cursors", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        requests.push(url);
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: {}, sort: { by: "scheduledDate", direction: "asc" },
      cursor: { sortBy: "scheduledDate", direction: "asc", value: "2026-08-08T00:00:00.000Z", id: 6 },
      pagination: { pageSize: 50, offset: 0 }, includeTotal: false,
      useEffectiveTaskDatePagination: true, user: { role: "operations_manager" },
    });
    assert.equal(requests.length, 3);
    assert.deepEqual(requests.map((url) => url.searchParams.get("limit")), ["51", "51", "51"]);
    assert.deepEqual(requests.map((url) => url.searchParams.get("offset")), ["0", "0", "0"]);
    assert.ok(requests.some((url) => url.searchParams.get("scheduled_date") === "not.is.null"));
    assert.ok(requests.some((url) => url.searchParams.get("preferred_date") === "not.is.null"));
    assert.ok(requests.some((url) => url.searchParams.get("preferred_date") === "is.null"));
    assert.ok(requests.every((url) => `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`.includes("id.gt.6")));
  });

  it("pushes technician manager scope, location, queue and operational date before pagination", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret",
    });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: {
        technicianIds: [10, 11], search: "05", source: "zamil", status: "return_request",
        cityValues: ["Riyadh", "Jeddah"], district: "Olaya", acTypes: ["split", "window"], warehouseReceipt: "not_received", dateFrom: "2026-08-01", dateTo: "2026-08-20",
        workQueue: "follow-up", operationalDate: "2026-08-20", slaRisk: true,
      },
      sort: { by: "id", direction: "desc" }, pagination: { pageSize: 50, offset: 0 },
      includeTotal: false, user: { role: "technician", technicianIds: [10, 11] },
    });
    assert.equal(requests.length, 1);
    const url = requests[0];
    assert.equal(url.searchParams.get("technician_id"), "in.(10,11)");
    assert.equal(url.searchParams.get("district"), "eq.Olaya");
    assert.equal(url.searchParams.get("source"), "eq.zamil");
    assert.equal(url.searchParams.get("status"), "in.(return_request)");
    assert.equal(url.searchParams.get("ac_type"), 'in.("split","window")');
    assert.equal(url.searchParams.get("warehouse_received_at"), "is.null");
    assert.equal(url.searchParams.get("limit"), "51");
    assert.equal(url.searchParams.get("offset"), "0");
    const predicates = `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`;
    assert.match(predicates, /request_number\.ilike\."05\*"/);
    assert.match(predicates, /city_code\.in\.\("riyadh","jeddah"\)/);
    assert.match(predicates, /city\.ilike\."Riyadh"/);
    assert.match(predicates, /city\.ilike\."الرياض"/);
    assert.match(predicates, /city\.ilike\."Jeddah"/);
    assert.match(predicates, /city\.ilike\."جدة"/);
    assert.match(predicates, /return_phase\.eq\.open/);
    assert.match(predicates, /scheduled_date\.lte\.2026-08-20/);
    assert.match(predicates, /status\.in\.\(delayed,suspended\)/);
  });

  it("intersects work queues with an explicit status instead of broadening the status filter", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret",
    });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [10], status: "scheduled", workQueue: "active", operationalDate: "2026-08-20" },
      sort: { by: "id", direction: "desc" }, pagination: { pageSize: 50, offset: 0 },
      includeTotal: false, user: { role: "technician", technicianIds: [10] },
    });
    const url = requests[0];
    assert.equal(url.searchParams.get("status"), "in.(scheduled)");
    const predicates = `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`;
    assert.match(predicates, /status\.not\.in\.\(completed,canceled,cancelled\)/);
    assert.doesNotMatch(predicates, /scheduled_date\.lte\.2026-08-20/);
  });

  it("pushes the canonical open-return semantics before technician pagination", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input)); requests.push(url);
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [12], workQueue: "returns" },
      sort: { by: "id", direction: "desc" }, pagination: { pageSize: 50, offset: 0 },
      includeTotal: false, user: { role: "technician", technicianIds: [12] },
    });
    const predicates = `${requests[0].searchParams.get("or") || ""} ${requests[0].searchParams.get("and") || ""}`;
    assert.match(predicates, /status\.in\.\(return_request,return,returned\)/);
    assert.match(predicates, /return_phase\.eq\.open/);
    assert.match(predicates, /zamil_status\.ilike\.\*return request\*/);
    assert.equal(requests[0].searchParams.get("limit"), "51");
  });

  it("scopes the closure queue to today's open orders and every order waiting for an OTP", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input)); requests.push(url);
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [12], workQueue: "closure", operationalDate: "2026-10-31" },
      sort: { by: "id", direction: "desc" }, pagination: { pageSize: 50, offset: 0 },
      includeTotal: false, user: { role: "technician", technicianIds: [12] },
    });
    const predicates = `${requests[0].searchParams.get("or") || ""} ${requests[0].searchParams.get("and") || ""}`;
    assert.match(predicates, /status\.not\.in\.\(canceled,cancelled,suspended\)/);
    assert.match(predicates, /zamil_closure_status\.in\.\(requested,otp_submitted\)/);
    assert.match(predicates, /scheduled_date\.gte\.2026-10-31/);
    assert.match(predicates, /scheduled_date\.lte\.2026-10-31/);
  });

  it("treats an explicitly empty technician scope as deny-empty instead of profile fallback", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("technician_id"), "eq.0");
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret",
    });
    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [] }, sort: { by: "id", direction: "desc" },
      pagination: { pageSize: 50, offset: 0 }, includeTotal: false,
      user: { role: "technician", technicianIds: [], sub: 42 },
    });
    assert.deepEqual(page.results, []);
    assert.equal(requests.some((url) => url.pathname.endsWith("/technicians")), false);
  });

  it("reads imported exceptions through normalized team tokens and calls the summary RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: init.body ? JSON.parse(init.body) : null });
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/rpc/get_technician_manager_team_summary")) {
        return new Response(JSON.stringify([{ technician_id: 10 }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/rpc/get_technician_workspace_summary")) {
        return new Response(JSON.stringify({ activeOrders: 12 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/rpc/set_service_order_warehouse_receipt")) {
        return new Response(JSON.stringify({ orderId: 96, changed: true, received: true }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret",
    });
    const exceptions = await adapter.operations.listTechnicianImportedExceptionRows({
      matchTokens: [{ excelCode: " t-11 ", techId: "T-11", techCode: "11" }],
      filters: { technicianIds: [11], district: "Olaya", search: "05", workQueue: "follow-up" },
      limit: 1000,
    });
    const summary = await adapter.operations.getTechnicianManagerTeamSummary(42);
    const workspaceSummary = await adapter.operations.getTechnicianWorkspaceSummary({ userId: 42, operationalDate: "2026-08-28" });
    const receipt = await adapter.operations.setTechnicianWarehouseReceipt({ orderId: 96, managerUserId: 42, received: true });
    const exceptionUrl = requests[0].url;
    assert.equal(exceptionUrl.searchParams.get("technician_id"), "is.null");
    assert.equal(exceptionUrl.searchParams.get("district"), "eq.Olaya");
    assert.equal(exceptionUrl.searchParams.get("limit"), "1000");
    assert.match(`${exceptionUrl.searchParams.get("or") || ""} ${exceptionUrl.searchParams.get("and") || ""}`, /Tech ID: T-11/);
    assert.deepEqual(exceptions, { results: [], hasMore: false });
    assert.deepEqual(summary, { results: [{ technician_id: 10 }] });
    assert.equal(requests[1].url.pathname, "/rest/v1/rpc/get_technician_manager_team_summary");
    assert.deepEqual(requests[1].payload, { p_manager_user_id: 42 });
    assert.deepEqual(workspaceSummary, { activeOrders: 12 });
    assert.equal(requests[2].url.pathname, "/rest/v1/rpc/get_technician_workspace_summary");
    assert.deepEqual(requests[2].payload, { p_user_id: 42, p_operational_date: "2026-08-28" });
    assert.deepEqual(receipt, { orderId: 96, changed: true, received: true });
    assert.equal(requests[3].url.pathname, "/rest/v1/rpc/set_service_order_warehouse_receipt");
    assert.deepEqual(requests[3].payload, { p_order_id: 96, p_manager_user_id: 42, p_received: true });
  });

  it("reads authoritative project progress through one bounded RPC", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), init, payload: JSON.parse(init.body) };
      return Response.json({ scope: { projectId: 5 }, rows: [] });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const result = await adapter.projectReporting.readProgress({
      projectId: 5,
      scope: { areaId: 2, teamId: 3, equipmentTypeId: 4, customerUserId: 17, limit: 900, offset: -5 },
    });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/read_project_progress");
    assert.equal(captured.init.method, "POST");
    assert.deepEqual(captured.payload, {
      p_project_id: 5,
      p_scope: { areaId: 2, teamId: 3, equipmentTypeId: 4, customerUserId: 17, limit: 100, offset: 0 },
    });
    assert.deepEqual(result, { scope: { projectId: 5 }, rows: [] });
  });

  it("uses atomic uploader access and filters audit rows by structured project metadata", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, payload: init.body ? JSON.parse(init.body) : null });
      if (url.pathname.endsWith("/rpc/set_project_uploader_access")) {
        return Response.json({ id: 4, projectId: 5, version: 2 });
      }
      if (url.pathname.endsWith("/audit_logs")) {
        return new Response(JSON.stringify([{ id: 8, action: "publish" }]), {
          headers: { "content-type": "application/json", "content-range": "0-0/1" },
        });
      }
      return Response.json([]);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const command = { p_project_id: 5, p_user_id: 51, p_status: "active", p_expected_version: 1 };

    const updated = await adapter.projectAccess.setUploaderAccess(command);
    const audit = await adapter.projectAccess.listProjectAudit({
      projectId: 5,
      action: "publish",
      limit: 100,
      offset: 0,
    });

    assert.deepEqual(updated, { body: { id: 4, projectId: 5, version: 2 } });
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/set_project_uploader_access");
    assert.deepEqual(requests[0].payload, command);
    assert.equal(requests[1].url.pathname, "/rest/v1/audit_logs");
    assert.equal(requests[1].url.searchParams.get("metadata_json->>projectId"), "eq.5");
    assert.equal(requests[1].url.searchParams.get("action"), "eq.publish");
    assert.equal(requests[1].url.searchParams.has("or"), false);
    assert.deepEqual(audit, { results: [{ id: 8, action: "publish" }], total: 1 });
  });
});


it("persists the notification and delivery intent through one RPC", async () => {
  let captured;
  globalThis.fetch = async (input, init) => {
    captured = { path: new URL(String(input)).pathname, body: JSON.parse(init.body) };
    return Response.json({ notificationId: 7, outboxId: 8 });
  };
  const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "test-only" });
  const result = await adapter.notifications.createRow({ userId: 5, title: "Today task", body: "SO-7", kind: "new_order_today", relatedOrderId: 7, targetRole: "operations_manager" });
  assert.equal(captured.path, "/rest/v1/rpc/create_operational_notification");
  assert.deepEqual(captured.body, { p_user_id: 5, p_title: "Today task", p_body: "SO-7", p_kind: "new_order_today", p_related_order_id: 7, p_target_role: "operations_manager" });
  assert.deepEqual(result, { lastRowId: 7, outboxId: 8 });
});


it("retains unread same-day alerts outside the recent notification window", async () => {
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    return Response.json(url.searchParams.get('kind') ? [
      { id: 7, kind: 'new_order_today', target_role: 'operations_manager', is_read: false },
    ] : [{ id: 100, kind: 'new_order', target_role: 'operations_manager', is_read: false }]);
  };
  const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'test-only' });
  const result = await adapter.notifications.listRowsForUser({ userId: 5, role: 'operations_manager' });
  assert.deepEqual(result.results.map((row) => row.id), [7, 100]);
  assert.equal(requests.length, 2);
  for (const url of requests) {
    assert.equal(url.searchParams.get('user_id'), 'eq.5');
    assert.equal(url.searchParams.get('or'), '(target_role.eq."operations_manager",target_role.eq."")');
    assert.equal(url.searchParams.get('limit'), '40');
  }
});

describe("end-of-day history and action reads", () => {
  function recordingAdapter(responder) {
    const calls = [];
    globalThis.fetch = async (input, init = {}) => {
      calls.push({ url: String(input), method: init.method || "GET", body: init.body });
      return Response.json(responder(calls.length - 1));
    };
    const { operations } = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_test",
    });
    return { operations, calls };
  }

  it("reads version-2 snapshots in a date range and open action items", async () => {
    const { operations, calls } = recordingAdapter(() => []);
    await operations.listPerformanceSnapshotsInRange({ fromDate: "2026-11-23", toDate: "2026-11-28" });
    await operations.listEndOfDayActionItems({ onOrBefore: "2026-11-29" });
    assert.match(calls[0].url, /operations_day_snapshots\?/);
    const first = decodeURIComponent(calls[0].url);
    assert.match(first, /and=\(operational_date\.gte\.2026-11-23,operational_date\.lte\.2026-11-28\)/);
    assert.match(calls[0].url, /report_version=gte\.2/);
    assert.match(calls[1].url, /end_of_day_action_items\?/);
    assert.match(decodeURIComponent(calls[1].url), /or=\(and\(status\.eq\.open,operational_date\.lte\.2026-11-29,or\(follow_up_date\.lte\.2026-11-29,follow_up_date\.is\.null\)\),and\(status\.eq\.done,closed_at\.gte\.2026-11-29T00:00:00\+03:00,closed_at\.lt\.2026-11-30T00:00:00\+03:00\)\)/);
    assert.match(calls[1].url, /closed_at\.gte\.2026-11-29T00%3A00%3A00%2B03%3A00/);
    assert.match(decodeURIComponent(calls[1].url), /select=[^&]*manager:technicians\(name\)/);
  });

  it("reads the first snapshot per date with its creator's name for day-close punctuality", async () => {
    const { operations, calls } = recordingAdapter((index) => index === 0
      ? [
        { id: 3, operational_date: "2026-11-28", created_at: "2026-11-28T18:00:00+00:00", created_by_user_id: 5, created_by_role: "operations_manager" },
        { id: 4, operational_date: "2026-11-28", created_at: "2026-11-28T20:00:00+00:00", created_by_user_id: 6, created_by_role: "admin" },
        { id: 7, operational_date: "2026-11-29", created_at: "2026-11-29T10:00:00+00:00", created_by_user_id: null, created_by_role: "" },
      ]
      : [{ id: 5, name: "Sara" }]);
    const rows = await operations.listDayClosesInRange({ fromDate: "2026-11-23", toDate: "2026-11-29" });
    const first = decodeURIComponent(calls[0].url);
    assert.match(first, /operations_day_snapshots\?/);
    assert.match(first, /select=id,operational_date,created_at,created_by_user_id,created_by_role&/);
    assert.match(first, /and=\(operational_date\.gte\.2026-11-23,operational_date\.lte\.2026-11-29\)/);
    assert.match(first, /order=operational_date\.asc,created_at\.asc,id\.asc/);
    assert.match(decodeURIComponent(calls[1].url), /users\?select=id,name&id=in\.\(5\)/);
    assert.equal(calls.length, 2);
    assert.deepEqual(rows.map((row) => [row.id, row.created_by_name]), [[3, "Sara"], [7, ""]]);
  });

  it("limits open actions to those created on or before the report date", async () => {
    const { operations, calls } = recordingAdapter(() => []);
    await operations.listEndOfDayActionItems({ onOrBefore: "2026-11-20" });
    const decoded = decodeURIComponent(calls[0].url);
    const openBranch = decoded.slice(decoded.indexOf("and(status.eq.open"), decoded.indexOf("and(status.eq.done"));
    assert.ok(openBranch.includes("operational_date.lte.2026-11-20"));
    assert.ok(!decoded.slice(decoded.indexOf("and(status.eq.done")).includes("operational_date"));
  });

  it("reads every snapshot of a performance period without a row cap and keeps the latest per date", async () => {
    // 62 dates (two months) with many re-closes: 1,002 rows, more than one 1,000-row page.
    const dates = Array.from({ length: 62 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 10, 1 + index));
      return date.toISOString().slice(0, 10);
    });
    const narrow = Array.from({ length: 1002 }, (_, index) => ({
      id: index + 1,
      operational_date: dates[index % dates.length],
      created_at: new Date(Date.UTC(2026, 10, 1 + (index % dates.length), 15, 0, Math.floor(index / dates.length))).toISOString(),
      created_by_user_id: index < dates.length ? 7 : 8,
      created_by_role: "operations_manager",
    }));
    const calls = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      calls.push(decodeURIComponent(url.search));
      if (url.pathname.endsWith("/users")) return Response.json([{ id: 7, name: "Sara" }]);
      if (url.searchParams.get("select").includes("performance_json")) {
        const ids = url.searchParams.get("id").replace(/^in\.\(|\)$/g, "").split(",").map(Number);
        return Response.json(ids.map((id) => ({ id, operational_date: narrow[id - 1].operational_date, report_version: 2, policy_json: { version: 3 }, performance_json: {} })));
      }
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit"));
      return Response.json(narrow.slice(offset, offset + limit));
    };
    const { operations } = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" });
    const { snapshots, closes } = await operations.listPerformancePeriodSnapshots({ fromDate: dates[0], toDate: dates[61] });
    assert.match(calls[0], /select=id,operational_date,created_at,created_by_user_id,created_by_role&/);
    assert.match(calls[0], /and=\(operational_date\.gte\.2026-11-01,operational_date\.lte\.2027-01-01\)/);
    assert.match(calls[0], /limit=1000&offset=0/);
    assert.match(calls[1], /limit=1000&offset=1000/);
    // One snapshot per date, and it is the highest id of that date.
    assert.equal(snapshots.length, 62);
    const latest = new Map();
    for (const row of narrow) latest.set(row.operational_date, Math.max(latest.get(row.operational_date) || 0, row.id));
    for (const row of snapshots) assert.equal(row.id, latest.get(row.operational_date));
    // The first close of each date, with the creator's name from one users read.
    assert.equal(closes.length, 62);
    assert.ok(closes.every((row) => row.id <= 62 && row.created_by_name === "Sara"));
    assert.equal(calls.filter((call) => call.includes("select=id,name")).length, 1);
  });

  it("throws on a failed read instead of returning an empty list", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: "boom" }), { status: 500 });
    const { operations } = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_test",
    });
    await assert.rejects(() => operations.listEndOfDayActionItems({ onOrBefore: "2026-11-29" }));
    await assert.rejects(() => operations.listPerformanceSnapshotsInRange({ fromDate: "2026-11-23", toDate: "2026-11-28" }));
  });

  it("closes an action only from open", async () => {
    const { operations, calls } = recordingAdapter(() => []);
    const row = await operations.closeEndOfDayActionItem({ id: 5, note: "done", userId: 3 });
    assert.equal(row, null);
    assert.equal(calls[0].method, "PATCH");
    assert.match(calls[0].url, /end_of_day_action_items\?/);
    assert.match(calls[0].url, /id=eq\.5/);
    assert.match(calls[0].url, /status=eq\.open/);
    const body = JSON.parse(calls[0].body);
    assert.equal(body.status, "done");
    assert.equal(body.closed_by_user_id, 3);
    assert.equal(body.closing_note, "done");
  });

  it("bounds the closed-on-day clause at month boundaries", async () => {
    const { operations, calls } = recordingAdapter(() => []);
    await operations.listEndOfDayActionItems({ onOrBefore: "2026-11-30" });
    const decoded = decodeURIComponent(calls[0].url.replace(/\+/g, " "));
    assert.ok(decoded.includes("closed_at.gte.2026-11-30T00:00:00+03:00,closed_at.lt.2026-12-01T00:00:00+03:00"));
  });

  it("reads one action item by id", async () => {
    const { operations, calls } = recordingAdapter(() => [{ id: 5, status: "done" }]);
    const row = await operations.getEndOfDayActionItem({ id: 5 });
    assert.deepEqual(row, { id: 5, status: "done" });
    assert.equal(calls[0].method, "GET");
    assert.match(calls[0].url, /end_of_day_action_items\?/);
    assert.match(calls[0].url, /id=eq\.5/);
    assert.match(calls[0].url, /limit=1/);
  });

  it("returns the closed row when an open action was updated", async () => {
    const { operations } = recordingAdapter(() => [{ id: 5, status: "done" }]);
    const row = await operations.closeEndOfDayActionItem({ id: 5, note: "ok", userId: 3 });
    assert.deepEqual(row, { id: 5, status: "done" });
  });
});
