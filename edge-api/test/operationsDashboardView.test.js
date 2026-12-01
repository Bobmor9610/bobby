import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createOperationsReadService } from "../src/services/operationsReadService.js";
import { createOperationsDashboardService } from "../src/services/operationsDashboardService.js";
import { createServiceOrdersService } from "../src/services/ordersService.js";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const D = "2026-12-01";
const at = (clock, date = D) => new Date(Date.parse(`${date}T${clock}:00+03:00`)).toISOString();
const json = (data, status) => ({ data, status });
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function legacyDeps(role, calls) {
  return {
    json,
    requireRoles: async (_request, _env, roles) => (roles.includes(role) ? { sub: "42", role } : null),
    readActiveUser: async () => (role ? { sub: "42", role } : null),
    readDashboardSummary: async () => ({ total: 1 }),
    readDashboardServiceOrders: async () => [{ id: "ORD-1" }],
    readTechnicians: async () => [{ id: "7" }],
    readServiceTimeStandards: async () => [{ key: "split" }],
    readInternalAreaClusters: async () => [{ areaKey: "a" }],
    readDashboardView: async (_env, query) => { calls.push(query); return { schemaVersion: 1, view: query.view, date: query.operationalDate }; },
    now: () => at("10:00"),
  };
}

describe("GET /api/operations/dashboard views", () => {
  it("keeps the legacy contract byte-for-byte when no view is requested", async () => {
    for (const query of ["?includeOrders=true", "?includeOrders=true&date=2026-12-01", ""]) {
      const calls = [];
      const service = createOperationsReadService(legacyDeps("excel_uploader", calls));
      const response = await service.getOperationsDashboard(new Request(`https://local.test/api/operations/dashboard${query}`), {});
      assert.equal(response.status, 200);
      assert.equal(JSON.stringify(response.data), JSON.stringify({
        orders: query.includes("includeOrders") ? [{ id: "ORD-1" }] : [],
        summary: { total: 1 },
        technicians: [{ id: "7" }],
        timeStandards: [{ key: "split" }],
        areaClusters: [{ areaKey: "a" }],
        currentUser: { sub: "42", role: "excel_uploader" },
      }));
      assert.equal(calls.length, 0);
    }
  });

  it("serves the operations view to operations managers and admins, the executive view to admins only", async () => {
    const cases = [
      ["operations_manager", "operations", 200],
      ["admin", "operations", 200],
      ["admin", "executive", 200],
      ["operations_manager", "executive", 403],
      ["excel_uploader", "operations", 403],
      ["excel_uploader", "executive", 403],
      ["customer_service", "operations", 403],
      ["technician", "operations", 403],
      ["", "operations", 401],
    ];
    for (const [role, view, status] of cases) {
      const calls = [];
      const service = createOperationsReadService(legacyDeps(role, calls));
      const response = await service.getOperationsDashboard(new Request(`https://local.test/api/operations/dashboard?view=${view}&date=${D}`), {});
      assert.equal(response.status, status, `${role || "anonymous"} ${view}`);
      assert.equal(calls.length, status === 200 ? 1 : 0);
      if (status === 200) assert.deepEqual(calls[0], { view, operationalDate: D, requestId: "" });
    }
  });

  it("rejects an invalid date, view or query key with 400", async () => {
    for (const query of [`view=operations&date=2026-12-02`, `view=executive&date=2027-01-01`, `view=operations&date=2026-02-30`, `view=operations&date=yesterday`, `view=board&date=${D}`, `view=operations&date=${D}&includeOrders=true`]) {
      const calls = [];
      const service = createOperationsReadService(legacyDeps("admin", calls));
      const response = await service.getOperationsDashboard(new Request(`https://local.test/api/operations/dashboard?${query}`), {});
      assert.equal(response.status, 400, query);
      assert.equal(calls.length, 0);
    }
  });

  it("defaults the date to today in Riyadh and forwards the request id", async () => {
    const calls = [];
    const service = createOperationsReadService({ ...legacyDeps("admin", calls), now: () => "2026-11-30T21:30:00.000Z" });
    const request = new Request("https://local.test/api/operations/dashboard?view=operations", { headers: { "X-Request-ID": "req-1" } });
    assert.equal((await service.getOperationsDashboard(request, {})).status, 200);
    assert.deepEqual(calls[0], { view: "operations", operationalDate: D, requestId: "req-1" });
  });
});

function dashboardDatabase(overrides = {}) {
  const reads = [];
  const rows = [
    { id: 1, external_order_id: "SO-1", status: "scheduled", scheduled_date: D, scheduled_time: "09:00", created_at: at("08:00", "2026-11-30"), updated_at: at("08:00"), technician_id: 11, priority: "normal", source: "manual" },
    { id: 2, external_order_id: "SO-2", status: "scheduled", scheduled_date: "2026-11-25", created_at: at("08:00", "2026-11-20"), updated_at: at("08:00", "2026-11-25"), technician_id: 10, priority: "normal", source: "manual" },
  ];
  const operations = {
    listDashboardOrderRows: async (query) => { reads.push(["orders", query]); return { rows: structuredClone(rows), truncated: false }; },
    listTechnicianTeamRows: async () => [{ id: 10, name: "Ali", team_role: "manager", manager_technician_id: null }, { id: 11, name: "Omar", team_role: "member", manager_technician_id: 10 }],
    listRecentOrderMessageTimes: async (query) => { reads.push(["messages", query]); return { messages: [], truncated: false }; },
    readDailyManagerPerformanceInput: async () => ({ orders: [
      { id: 1, status: "scheduled", scheduledDate: D, taskDate: D, managerTechnicianId: 10, managerName: "Ali", technicianId: 11 },
    ] }),
    readLastSuccessfulSync: async () => ({ finished_at: at("17:50") }),
    listDayClosesInRange: async () => [],
    listEndOfDayActionItems: async () => [{ status: "open" }],
    listDashboardTrendSnapshots: async (query) => { reads.push(["trends", query]); return []; },
    listPerformanceSnapshotsInRange: async () => [],
    listDashboardTrendOrderRows: async (query) => { reads.push(["trendOrders", query]); return { rows: [], truncated: false }; },
    ...overrides,
  };
  return { reads, database: { provider: "supabase", operations } };
}

describe("operations dashboard service", () => {
  it("returns the read contract of proposal section 5 for the operations view", async () => {
    const { database, reads } = dashboardDatabase();
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("18:00")), logger: { error() {} } });
    const body = await service.readView({}, { view: "operations", operationalDate: D, requestId: "req-9" });
    assert.deepEqual(Object.keys(body), [
      "schemaVersion", "view", "date", "timezone", "asOf", "requestId", "policyVersion", "sectionStatus",
      "command", "counters", "actionQueue", "actionQueueTotal", "flow", "teams", "trends", "dayClose",
    ]);
    assert.equal(body.asOf, at("18:00"));
    assert.equal(body.requestId, "req-9");
    assert.deepEqual(body.sectionStatus, { orders: "ok", facts: "ok", command: "ok", trends: "ok", dayClose: "ok" });
    assert.equal(body.command.minutesSinceSync, 10);
    assert.equal(body.command.syncState, "fresh");
    assert.deepEqual(body.counters.map((counter) => counter.key), ["at_risk", "late_execution", "forgotten", "zamil_return", "unassigned_today", "open_emergency"]);
    assert.deepEqual(body.actionQueue.map((item) => [item.orderId, item.category]), [[2, "forgotten"], [1, "late_execution"]]);
    assert.equal(body.dayClose.awaitingReason, 1);
    assert.equal(body.dayClose.openFollowUps, 1);
    assert.equal(body.dayClose.state, "open");
    assert.deepEqual(reads.find(([name]) => name === "orders")[1], { operationalDate: D, limit: 5000 });
    assert.deepEqual(reads.find(([name]) => name === "trends")[1], { fromDate: "2026-11-02", toDate: D });
    assert.deepEqual(reads.find(([name]) => name === "trendOrders")[1], { fromDate: "2026-11-02", toDate: D, limit: 5000 });
    // Only the order untouched for 3+ days needs the internal-message lookup.
    assert.deepEqual(reads.find(([name]) => name === "messages")[1].orderIds, [2]);
  });

  it("flags a full message page as a partial order read, for the view and the list", async () => {
    const { database } = dashboardDatabase({ listRecentOrderMessageTimes: async () => ({ messages: [], truncated: true }) });
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("18:00")), logger: { error() {} } });
    assert.equal((await service.readView({}, { view: "operations", operationalDate: D })).sectionStatus.orders, "partial");
    assert.equal((await service.resolveCategory({}, { category: "forgotten", operationalDate: D })).truncated, true);
  });

  it("names a failed section and keeps the rest", async () => {
    const { database } = dashboardDatabase({
      listDashboardTrendSnapshots: async () => { throw new Error("down"); },
      listDashboardOrderRows: async () => { throw new Error("down"); },
    });
    const errors = [];
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("18:00")), logger: { error: (...args) => errors.push(args) } });
    const body = await service.readView({}, { view: "operations", operationalDate: D });
    assert.equal(body.sectionStatus.orders, "unavailable");
    assert.equal(body.sectionStatus.trends, "unavailable");
    assert.equal(body.trends, null);
    assert.ok(body.counters.every((counter) => counter.value === null));
    assert.equal(body.command.syncState, "fresh");
    assert.equal(errors.length, 2);
  });

  it("returns only the shared fields and the executive summary for the executive view", async () => {
    const { database } = dashboardDatabase();
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("18:00")), logger: { error() {} } });
    const body = await service.readView({}, { view: "executive", operationalDate: D });
    assert.deepEqual(Object.keys(body), ["schemaVersion", "view", "date", "timezone", "asOf", "requestId", "policyVersion", "sectionStatus", "executive"]);
    assert.equal(body.executive.status, "needs_intervention");
    // One order gives the manager low confidence: no reliable team score yet.
    assert.equal(body.executive.teamScore.state, "insufficient_data");
    assert.equal(body.executive.teamScore.rule, "workload_weighted_team_managers");
    assert.deepEqual(body.executive.topCategories.map((item) => item.key), ["forgotten", "late_execution", "at_risk"]);
    assert.equal(body.executive.dayClose.awaitingReason, 1);
  });

  it("shows the saved score after the day is closed", async () => {
    const { database } = dashboardDatabase({
      listDayClosesInRange: async () => [{ operational_date: D, created_at: at("21:40"), created_by_user_id: 3, created_by_role: "operations_manager", created_by_name: "Sara" }],
      listPerformanceSnapshotsInRange: async () => [{ operational_date: D, performance_json: { managerPerformance: [
        { managerKey: "10", score: 88, label: "on_track", workload: { total: 4 } },
        { managerKey: "unowned", score: 20, label: "intervention_required", workload: { total: 6 } },
      ] } }],
    });
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("22:30")), logger: { error() {} } });
    const body = await service.readView({}, { view: "executive", operationalDate: D });
    assert.deepEqual(body.executive.teamScore, { score: 88, sample: 4, managersScored: 1, rule: "workload_weighted_team_managers", state: "saved", closedAt: at("21:40") });
    assert.equal(body.executive.dayClose.state, "closed_on_time");
  });

  it("computes a list at the counter's asOf when the target carries it", async () => {
    const { database } = dashboardDatabase();
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("18:00")), logger: { error() {} } });
    assert.deepEqual((await service.resolveCategory({}, { category: "late_execution", operationalDate: D, asOf: at("16:59") })).ids, []);
    assert.deepEqual((await service.resolveCategory({}, { category: "late_execution", operationalDate: D })).ids, [1]);
  });

  it("resolves the ids behind a category with the counters' membership", async () => {
    const { database } = dashboardDatabase();
    const service = createOperationsDashboardService({ getDatabase: () => database, now: () => Date.parse(at("18:00")), logger: { error() {} } });
    assert.deepEqual((await service.resolveCategory({}, { category: "forgotten", operationalDate: D })).ids, [2]);
    assert.deepEqual((await service.resolveCategory({}, { category: "late_execution", operationalDate: D, team: "10" })).ids, [1]);
    assert.deepEqual((await service.resolveCategory({}, { category: "late_execution", operationalDate: D, team: "unowned" })).ids, []);
  });
});

function ordersService(role, resolveOperationsCategory, listByIds) {
  return createServiceOrdersService({
    json,
    requireRoles: async () => ({ id: 7, role }),
    readInternalAreaClusters: async () => [],
    readServiceOrderReferenceIds: () => ({}),
    readImportedTechnicianAssignment: () => ({}),
    parseJsonArray: () => [],
    deriveOrderAssignmentPresentation: () => ({}),
    extractImportReferenceValue: () => "",
    resolveInternalAreaCluster: () => ({}),
    extractExcelStatusFromNotes: () => "",
    normalizeDeliveryType: (value) => value || "standard",
    normalizeServiceItems: (value) => value,
    getDatabase: () => ({ provider: "supabase", serviceOrders: { listByIds }, operations: { listServiceOrderPhotoRows: async () => ({ results: [] }) } }),
    resolveOperationsCategory,
    now: () => new Date(at("18:00")),
  });
}

describe("GET /api/operations/orders?category=", () => {
  it("pages the dashboard membership and reads only that page", async () => {
    const resolved = [];
    const requested = [];
    const service = ordersService("operations_manager", async (_env, query) => {
      resolved.push(query);
      return { ids: [3, 5, 8], asOf: at("18:00"), truncated: false };
    }, async (ids) => {
      requested.push(ids);
      return { results: ids.map((id) => ({ id, status: "scheduled", customer_name: `C${id}` })) };
    });
    const url = new URL(`https://api.example.test/api/operations/orders?category=late_execution&date=${D}&team=10&page=2&pageSize=2`);
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(response.status, 200);
    assert.deepEqual(resolved, [{ category: "late_execution", operationalDate: D, team: "10", hour: null, asOf: null }]);
    assert.deepEqual(requested, [[8]]);
    assert.equal(response.data.total, 3);
    assert.equal(response.data.items.length, 1);
    assert.equal(response.data.hasMore, false);
    assert.deepEqual(response.data.category, { key: "late_execution", date: D, team: "10", hour: null, asOf: at("18:00"), truncated: false });
  });

  it("accepts the action_needed and day_orders categories (with a team)", async () => {
    const resolved = [];
    const service = ordersService("operations_manager", async (_env, query) => { resolved.push(query); return { ids: [], asOf: at("18:00") }; }, async () => ({ results: [] }));
    for (const query of ["category=action_needed", "category=day_orders&team=unowned"]) {
      const url = new URL(`https://api.example.test/api/operations/orders?${query}&date=${D}`);
      const response = await service.listServiceOrders(new Request(url), url, {});
      assert.equal(response.status, 200, query);
    }
    assert.deepEqual(resolved.map((item) => [item.category, item.team]), [["action_needed", null], ["day_orders", "unowned"]]);
  });

  it("defaults the date to today and accepts an hour only for hourly categories", async () => {
    const resolved = [];
    const service = ordersService("admin", async (_env, query) => { resolved.push(query); return { ids: [], asOf: at("18:00") }; }, async () => ({ results: [] }));
    const ok = new URL("https://api.example.test/api/operations/orders?category=planned_hour&hour=9");
    assert.equal((await service.listServiceOrders(new Request(ok), ok, {})).status, 200);
    assert.deepEqual(resolved[0], { category: "planned_hour", operationalDate: D, team: null, hour: 9, asOf: null });
    for (const query of [`category=at_risk&date=2026-12-02`, `category=at_risk&asOf=${encodeURIComponent(at("18:30"))}`,
      `category=at_risk&date=${D}&asOf=${encodeURIComponent(at("23:00", "2026-11-30"))}`, "category=at_risk&asOf=yesterday", "category=at_risk&hour=9", "category=planned_hour&hour=24", "category=bogus", "category=at_risk&team=abc", "category=at_risk&date=2026-13-01"]) {
      const url = new URL(`https://api.example.test/api/operations/orders?${query}`);
      await assert.rejects(service.listServiceOrders(new Request(url), url, {}), (error) => error.status === 400, query);
    }
  });

  it("uses the target's asOf so the list shares the counter's time boundaries", async () => {
    const resolved = [];
    const service = ordersService("admin", async (_env, query) => { resolved.push(query); return { ids: [], asOf: query.asOf }; }, async () => ({ results: [] }));
    const url = new URL(`https://api.example.test/api/operations/orders?category=awaiting_pickup&date=${D}&asOf=${encodeURIComponent(at("12:59"))}`);
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(resolved[0].asOf, at("12:59"));
    assert.equal(response.data.category.asOf, at("12:59"));
  });

  it("refuses category lists to roles without the operations dashboard", async () => {
    for (const role of ["excel_uploader", "customer_service", "technician"]) {
      for (const query of ["category=forgotten", "category=bogus&hour=99"]) {
        let resolved = false;
        const service = ordersService(role, async () => { resolved = true; return { ids: [] }; }, async () => ({ results: [] }));
        const url = new URL(`https://api.example.test/api/operations/orders?${query}`);
        assert.equal((await service.listServiceOrders(new Request(url), url, {})).status, 403, `${role} ${query}`);
        assert.equal(resolved, false);
      }
    }
  });
});

describe("Supabase operations dashboard adapter", () => {
  it("reads D's orders and open orders in two bounded branches with narrow columns", async () => {
    const urls = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      return Response.json(url.searchParams.get("status") ? [{ id: 9 }, { id: 1 }] : [{ id: 1 }, { id: 2 }]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.operations.listDashboardOrderRows({ operationalDate: D, limit: 5000 });
    assert.deepEqual(result, { rows: [{ id: 1 }, { id: 2 }, { id: 9 }], truncated: false });
    const day = urls.find((url) => url.searchParams.get("or")).searchParams;
    const open = urls.find((url) => url.searchParams.get("status")).searchParams;
    assert.equal(day.get("archived_at"), "is.null");
    assert.equal(day.get("or"), `(scheduled_date.eq.${D},and(scheduled_date.is.null,preferred_date.eq.${D}),and(created_at.gte.${D}T00:00:00+03:00,created_at.lt.2026-12-02T00:00:00+03:00),and(completed_at.gte.${D}T00:00:00+03:00,completed_at.lt.2026-12-02T00:00:00+03:00))`);
    assert.equal(day.get("order"), "id.asc");
    assert.equal(open.get("archived_at"), "is.null");
    assert.equal(open.get("status"), "not.in.(completed,canceled,cancelled,returned,refunded)");
    assert.equal(open.get("order"), "id.desc");
    for (const params of [day, open]) {
      assert.doesNotMatch(params.get("select"), /audit_log_json|zamil_otp_code|notes|phone/);
      assert.equal(params.get("limit"), "1000");
    }
  });

  it("keeps every order of D when the cap is hit and flags the read partial", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      return Response.json(url.searchParams.get("status") ? [{ id: 50 }, { id: 40 }, { id: 30 }] : [{ id: 1 }, { id: 2 }]);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.operations.listDashboardOrderRows({ operationalDate: D, limit: 3 });
    assert.deepEqual(result, { rows: [{ id: 1 }, { id: 2 }, { id: 50 }], truncated: true });
  });

  it("reads the trend window's orders by effective task date with narrow columns", async () => {
    const urls = [];
    globalThis.fetch = async (input) => { urls.push(new URL(String(input))); return Response.json([]); };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    assert.deepEqual(await adapter.operations.listDashboardTrendOrderRows({ fromDate: "2026-11-02", toDate: D }), { rows: [], truncated: false });
    const params = urls[0].searchParams;
    assert.equal(params.get("select"), "id,city,status,scheduled_date,preferred_date,created_at,completed_at");
    assert.equal(params.get("archived_at"), "is.null");
    assert.equal(params.get("or"), `(and(scheduled_date.gte.2026-11-02,scheduled_date.lte.${D}),and(scheduled_date.is.null,preferred_date.gte.2026-11-02,preferred_date.lte.${D}),and(scheduled_date.is.null,preferred_date.is.null,created_at.gte.2026-11-02T00:00:00+03:00,created_at.lt.2026-12-02T00:00:00+03:00))`);
  });

  it("reads the last completed Zamil sync and the narrow trend snapshot columns", async () => {
    const urls = [];
    globalThis.fetch = async (input) => { urls.push(new URL(String(input))); return Response.json([]); };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    await adapter.operations.readLastSuccessfulSync({ sourceId: "zamil" });
    await adapter.operations.listDashboardTrendSnapshots({ fromDate: "2026-11-02", toDate: D });
    assert.deepEqual(await adapter.operations.listRecentOrderMessageTimes({ orderIds: [4, 2], since: at("00:00") }), { messages: [], truncated: false });
    assert.equal(urls[0].searchParams.get("source_id"), "eq.zamil");
    assert.equal(urls[0].searchParams.get("status"), "eq.completed");
    assert.equal(urls[0].searchParams.get("limit"), "1");
    assert.equal(urls[1].searchParams.get("select"), "id,operational_date,created_at,workload:performance_json->workload,summary_json");
    assert.equal(urls[2].searchParams.get("order_id"), "in.(4,2)");
  });
});
