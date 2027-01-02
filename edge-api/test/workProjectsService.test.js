import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createWorkProjectsService } from "../src/services/workProjectsService.js";
import { suggestWorkPlan } from "../src/services/workPlanSuggest.js";

const ENABLED = { WORK_PROJECTS_HTTP_ENABLED: "true" };
const RID = "client-req-0001";
const SITE = { areaId: 3, siteType: "school", name: "مدرسة النور", lines: [{ equipmentTypeCode: "split", plannedQty: "٤" }] };

function harness({ role = "operations_manager", sub = "41", store = {} } = {}) {
  const calls = [];
  const names = ["createWorkProject", "addWorkAreas", "addWorkSites", "updateWorkSite", "setWorkSiteLine",
    "cancelWorkSite", "restoreWorkSite", "cancelWorkProject", "completeWorkProject", "readWorkProjects",
    "readWorkProject", "readWorkSites", "readWorkSite", "setWorkSiteReadiness", "setWorkSiteReadinessOverride",
    "updateWorkProjectSettings", "readWorkTeams", "readWorkTeamCandidates", "addWorkTeam", "updateWorkTeam",
    "setWorkTeamActive", "readWorkDeliveries", "addWorkDelivery", "updateWorkDelivery",
    "readWorkPlan", "readWorkPlanInputs", "readWorkPlanDraftsReceipt", "createWorkPlanItem", "createWorkPlanDrafts", "updateWorkPlanItem",
    "approveWorkPlan", "moveWorkPlanItem", "withdrawWorkPlanItem"];
  const workProjects = Object.fromEntries(names.map((name) => [name, async (input) => {
    calls.push([name, input]);
    if (store[name]) return store[name](input);
    if (name === "readWorkPlanDraftsReceipt") return null;
    if (name === "readWorkPlanInputs") return { today: "2027-01-02", targetDate: null, sites: [], teams: [] };
    return name === "readWorkProject" ? { equipmentTypes: [{ code: "split" }, { code: "window" }] } : { from: name };
  }]));
  const service = createWorkProjectsService({
    json: (body, status) => ({ body, status }),
    requireRoles: async (_request, _env, roles) => (roles.includes(role) || role === "admin" ? { sub, role } : null),
    getDatabase: () => ({ workProjects }),
  });
  return { service, calls };
}

const send = (body, { method = "POST", headers = {} } = {}) => new Request("https://api.test/x", {
  method,
  headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const get = () => new Request("https://api.test/x");

// One valid call per handler: [handler, params, body or null, store method, status].
const PROJECT = { projectId: "7" };
const SITE_ID = { siteId: "9" };
const TEAM = { teamId: "11" };
const DELIVERY = { deliveryId: "13" };
const DELIVERY_ADD = { equipmentTypeCode: "split", qty: "١٢", clientRequestId: RID };
const ITEM = { itemId: "15" };
const PLAN_ITEM = { siteId: 9, teamId: 11, equipmentTypeCode: "split", workDate: "2027-01-04", qty: "٤", clientRequestId: RID };
const CALLS = [
  ["workProjectsList", {}, null, "readWorkProjects", 200],
  ["workProjectCreate", {}, { name: "مشروع", areas: ["شمال"], clientRequestId: RID }, "createWorkProject", 201],
  ["workProjectRead", PROJECT, null, "readWorkProject", 200],
  ["workProjectCancel", PROJECT, { reason: "سبب", clientRequestId: RID }, "cancelWorkProject", 200],
  ["workProjectComplete", PROJECT, { clientRequestId: RID }, "completeWorkProject", 200],
  ["workProjectAreasAdd", PROJECT, { names: ["جنوب"], clientRequestId: RID }, "addWorkAreas", 201],
  ["workSitesList", PROJECT, null, "readWorkSites", 200],
  ["workSitesAdd", PROJECT, { sites: [SITE], source: "manual", clientRequestId: RID }, "addWorkSites", 201],
  ["workSiteRead", SITE_ID, null, "readWorkSite", 200],
  ["workSiteUpdate", SITE_ID, { expectedVersion: 2, changes: { name: "اسم" }, clientRequestId: RID }, "updateWorkSite", 200],
  ["workSiteLineSet", SITE_ID, { expectedVersion: 4, equipmentTypeCode: "split", plannedQty: 3, reason: "سبب", clientRequestId: RID }, "setWorkSiteLine", 200],
  ["workSiteCancel", SITE_ID, { reason: "سبب", clientRequestId: RID }, "cancelWorkSite", 200],
  ["workSiteRestore", SITE_ID, { reason: "سبب", clientRequestId: RID }, "restoreWorkSite", 200],
  ["workSitesReadinessSet", PROJECT, { siteIds: [9], conditions: { access_confirmed: "ok" }, clientRequestId: RID }, "setWorkSiteReadiness", 200],
  ["workSiteReadinessOverride", SITE_ID, { reason: "سبب", clientRequestId: RID }, "setWorkSiteReadinessOverride", 200],
  ["workProjectSettingsUpdate", PROJECT, { expectedVersion: 1, readinessMandatory: ["access_confirmed"], clientRequestId: RID }, "updateWorkProjectSettings", 200],
  ["workTeamsList", PROJECT, null, "readWorkTeams", 200],
  ["workTeamCandidates", PROJECT, null, "readWorkTeamCandidates", 200],
  ["workTeamAdd", PROJECT, { managerTechnicianId: 5, clientRequestId: RID }, "addWorkTeam", 201],
  ["workTeamUpdate", TEAM, { expectedVersion: 1, capacities: { split: 4 }, clientRequestId: RID }, "updateWorkTeam", 200],
  ["workTeamActive", TEAM, { expectedVersion: 1, active: false, reason: "سبب", clientRequestId: RID }, "setWorkTeamActive", 200],
  ["workDeliveriesList", PROJECT, null, "readWorkDeliveries", 200],
  ["workDeliveryAdd", SITE_ID, DELIVERY_ADD, "addWorkDelivery", 201],
  ["workDeliveryUpdate", DELIVERY, { expectedVersion: 1, changes: { status: "in_transit" }, clientRequestId: RID }, "updateWorkDelivery", 200],
  ["workPlanRead", PROJECT, null, "readWorkPlan", 200],
  ["workPlanItemCreate", PROJECT, PLAN_ITEM, "createWorkPlanItem", 201],
  ["workPlanItemUpdate", ITEM, { expectedVersion: 1, changes: { qty: "٣" }, clientRequestId: RID }, "updateWorkPlanItem", 200],
  ["workPlanItemMove", ITEM, { expectedVersion: 2, changes: { workDate: "2027-01-05" }, reason: "سبب", clientRequestId: RID }, "moveWorkPlanItem", 200],
  ["workPlanItemWithdraw", ITEM, { expectedVersion: 2, clientRequestId: RID }, "withdrawWorkPlanItem", 200],
  ["workPlanSuggest", PROJECT, { fromDate: "2027-01-04", clientRequestId: RID }, "createWorkPlanDrafts", 200],
  ["workPlanApprove", PROJECT, { itemIds: [15], clientRequestId: RID }, "approveWorkPlan", 200],
];
const run = (service, [name, params, body], env = ENABLED) =>
  service[name](body ? send(body) : get(), params, env);
const byName = (name) => CALLS.find((call) => call[0] === name);

describe("work projects routes", () => {
  it("work projects paths match their route ids", () => {
    const routes = [
      ["GET", "/api/work-projects/status", "workProjectsStatus"],
      ["GET", "/api/work-projects", "workProjectsList"],
      ["POST", "/api/work-projects", "workProjectCreate"],
      ["GET", "/api/work-projects/7", "workProjectRead", { projectId: "7" }],
      ["POST", "/api/work-projects/7/cancel", "workProjectCancel", { projectId: "7" }],
      ["POST", "/api/work-projects/7/complete", "workProjectComplete", { projectId: "7" }],
      ["POST", "/api/work-projects/7/areas", "workProjectAreasAdd", { projectId: "7" }],
      ["GET", "/api/work-projects/7/sites", "workSitesList", { projectId: "7" }],
      ["POST", "/api/work-projects/7/sites", "workSitesAdd", { projectId: "7" }],
      ["GET", "/api/work-sites/9", "workSiteRead", { siteId: "9" }],
      ["PATCH", "/api/work-sites/9", "workSiteUpdate", { siteId: "9" }],
      ["POST", "/api/work-sites/9/lines", "workSiteLineSet", { siteId: "9" }],
      ["POST", "/api/work-sites/9/cancel", "workSiteCancel", { siteId: "9" }],
      ["POST", "/api/work-sites/9/restore", "workSiteRestore", { siteId: "9" }],
      ["POST", "/api/work-projects/7/readiness", "workSitesReadinessSet", { projectId: "7" }],
      ["POST", "/api/work-sites/9/readiness-override", "workSiteReadinessOverride", { siteId: "9" }],
      ["PATCH", "/api/work-projects/7/settings", "workProjectSettingsUpdate", { projectId: "7" }],
      ["GET", "/api/work-projects/7/teams", "workTeamsList", { projectId: "7" }],
      ["GET", "/api/work-projects/7/team-candidates", "workTeamCandidates", { projectId: "7" }],
      ["POST", "/api/work-projects/7/teams", "workTeamAdd", { projectId: "7" }],
      ["PATCH", "/api/work-teams/11", "workTeamUpdate", { teamId: "11" }],
      ["POST", "/api/work-teams/11/active", "workTeamActive", { teamId: "11" }],
      ["GET", "/api/work-projects/7/deliveries", "workDeliveriesList", { projectId: "7" }],
      ["POST", "/api/work-sites/9/deliveries", "workDeliveryAdd", { siteId: "9" }],
      ["PATCH", "/api/work-deliveries/13", "workDeliveryUpdate", { deliveryId: "13" }],
      ["GET", "/api/work-projects/7/plan", "workPlanRead", { projectId: "7" }],
      ["POST", "/api/work-projects/7/plan/items", "workPlanItemCreate", { projectId: "7" }],
      ["PATCH", "/api/work-plan-items/15", "workPlanItemUpdate", { itemId: "15" }],
      ["POST", "/api/work-plan-items/15/move", "workPlanItemMove", { itemId: "15" }],
      ["POST", "/api/work-plan-items/15/withdraw", "workPlanItemWithdraw", { itemId: "15" }],
      ["POST", "/api/work-projects/7/plan/suggest", "workPlanSuggest", { projectId: "7" }],
      ["POST", "/api/work-projects/7/plan/approve", "workPlanApprove", { projectId: "7" }],
    ];
    for (const [method, path, id, params = {}] of routes) {
      assert.deepEqual(matchRoute(path, method), { id, params }, `${method} ${path}`);
    }
    assert.equal(matchRoute("/api/work-projects/0", "GET").id, "notFound");
    assert.equal(matchRoute("/api/work-sites/01", "GET").id, "notFound");
    assert.equal(matchRoute(`/api/work-projects/1${"0".repeat(18)}`, "GET").id, "notFound");
    assert.equal(matchRoute("/api/work-sites/9", "DELETE").id, "notFound");
    assert.equal(matchRoute("/api/work-plan-items/0/move", "POST").id, "notFound");
    assert.equal(matchRoute(`/api/work-plan-items/1${"0".repeat(18)}`, "PATCH").id, "notFound");
  });
});

describe("work projects service", () => {
  it("work projects handlers call their store method with the success status", async () => {
    for (const call of CALLS) {
      const [name, , , method, status] = call;
      const { service, calls } = harness();
      const response = await run(service, call);
      assert.equal(response.status, status, `${name}: ${JSON.stringify(response.body)}`);
      assert.equal(calls.at(-1)[0], method, name);
      assert.equal(calls.at(-1)[1].actorUserId, 41, name);
    }
  });

  it("work projects are off until the flag is set, and the status route says so", async () => {
    const { service, calls } = harness();
    for (const call of CALLS) {
      const response = await run(service, call, {});
      assert.equal(response.status, 503, call[0]);
      assert.equal(response.body.code, "WORK_DISABLED");
    }
    assert.deepEqual(await service.workProjectsStatus(get(), {}, {}), { body: { enabled: false }, status: 200 });
    assert.deepEqual(await service.workProjectsStatus(get(), {}, ENABLED), { body: { enabled: true }, status: 200 });
    assert.equal(calls.length, 0);
  });

  it("work projects refuse technicians on every route but readiness, and actors without a numeric id", async () => {
    for (const options of [{ role: "technician" }, { sub: "abc" }]) {
      const { service, calls } = harness(options);
      const refused = [...CALLS, ["workProjectsStatus", {}, null]]
        .filter(([name]) => options.role !== "technician" || name !== "workSitesReadinessSet");
      for (const call of refused) {
        const response = await run(service, call);
        assert.equal(response.status, 403, call[0]);
        assert.equal(response.body.code, "WORK_ACTOR_INVALID");
      }
      assert.equal(calls.length, 0);
    }
    assert.equal((await run(harness({ role: "admin" }).service, byName("workProjectsList"))).status, 200);
  });

  it("work projects technicians reach the readiness store call with their own id", async () => {
    const { service, calls } = harness({ role: "technician" });
    const response = await run(service, byName("workSitesReadinessSet"));
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [["setWorkSiteReadiness", {
      actorUserId: 41, projectId: 7, siteIds: [9], conditions: { access_confirmed: "ok" }, note: null, requestId: RID,
    }]]);
  });

  it("work projects new writes pass normalized input to the store", async () => {
    const expected = {
      workSiteReadinessOverride: { siteId: 9, reason: "سبب" },
      workProjectSettingsUpdate: { projectId: 7, expectedVersion: 1, readinessMandatory: ["access_confirmed"], capacities: null },
      workTeamAdd: { projectId: 7, managerTechnicianId: 5, capacities: null },
      workTeamUpdate: { teamId: 11, expectedVersion: 1, capacities: { split: 4 } },
      workTeamActive: { teamId: 11, expectedVersion: 1, active: false, reason: "سبب" },
      workDeliveryAdd: { siteId: 9, delivery: { equipmentTypeCode: "split", qty: 12 } },
      workDeliveryUpdate: { deliveryId: 13, expectedVersion: 1, changes: { status: "in_transit" } },
    };
    for (const [name, input] of Object.entries(expected)) {
      const { service, calls } = harness();
      await run(service, byName(name));
      assert.deepEqual(calls.map(([, sent]) => sent), [{ actorUserId: 41, ...input, requestId: RID }], name);
    }
  });

  it("work projects new bodies are refused before the store", async () => {
    const { service, calls } = harness();
    const bad = [
      ["workSitesReadinessSet", PROJECT, { siteIds: [9], conditions: { ac_delivered: "ok" }, clientRequestId: RID }],
      ["workSitesReadinessSet", PROJECT, { siteIds: Array.from({ length: 501 }, (_, i) => i + 1), conditions: { access_confirmed: "ok" }, clientRequestId: RID }],
      ["workProjectSettingsUpdate", PROJECT, { readinessMandatory: [], clientRequestId: RID }],
      ["workTeamAdd", PROJECT, { managerTechnicianId: 5, capacities: { split: 101 }, clientRequestId: RID }],
      ["workDeliveryAdd", SITE_ID, { ...DELIVERY_ADD, qty: 0 }],
      ["workDeliveryAdd", SITE_ID, { ...DELIVERY_ADD, status: "cancelled" }],
      ["workDeliveryAdd", SITE_ID, { ...DELIVERY_ADD, status: "delivered", receivedQty: 12, deliveredAt: "2027-01-01T10:00:00" }],
      ["workDeliveryUpdate", DELIVERY, { expectedVersion: 1, changes: {}, clientRequestId: RID }],
    ];
    for (const call of bad) {
      const response = await run(service, call);
      assert.equal(response.status, 400, `${call[0]} ${JSON.stringify(call[2]).slice(0, 120)}`);
      assert.equal(response.body.code, "WORK_INPUT_INVALID");
    }
    assert.equal(calls.length, 0);
  });

  it("work projects deliveries list filters by a known status only", async () => {
    const { service, calls } = harness();
    const list = (query) => service.workDeliveriesList(new Request(`https://api.test/x${query}`), PROJECT, ENABLED);
    assert.equal((await list("")).status, 200);
    assert.equal((await list("?status=problem")).status, 200);
    assert.deepEqual(calls.map(([, input]) => input.status), [null, "problem"]);
    for (const query of ["?status=lost", "?status="]) {
      const response = await list(query);
      assert.equal(response.status, 400, query);
      assert.equal(response.body.code, "WORK_INPUT_INVALID");
    }
    assert.equal(calls.length, 2);
  });

  it("work projects writes need JSON, a bounded body and a request id", async () => {
    const { service, calls } = harness();
    const plain = new Request("https://api.test/x", { method: "POST", body: "{}" });
    const noType = await service.workProjectCreate(plain, {}, ENABLED);
    assert.equal(noType.status, 415);
    assert.equal(noType.body.code, "WORK_CONTENT_TYPE_REQUIRED");
    const large = await service.workProjectCreate(send(`{"name":"${"a".repeat(1_048_576)}"}`), {}, ENABLED);
    assert.equal(large.status, 413);
    assert.equal(large.body.code, "WORK_PAYLOAD_TOO_LARGE");
    for (const body of ["{", "[]", "null", { name: "x", areas: ["a"] }]) {
      const response = await service.workProjectCreate(send(body), {}, ENABLED);
      assert.equal(response.status, 400, String(body));
      assert.equal(response.body.code, "WORK_INPUT_INVALID");
    }
    assert.equal(calls.length, 0);
  });

  it("work projects area and complete bodies refuse unknown keys", async () => {
    const { service, calls } = harness();
    const areas = await service.workProjectAreasAdd(send({ names: ["a"], extra: 1, clientRequestId: RID }), PROJECT, ENABLED);
    assert.equal(areas.status, 400);
    const complete = await service.workProjectComplete(send({ reason: "x", clientRequestId: RID }), PROJECT, ENABLED);
    assert.equal(complete.status, 400);
    assert.equal(calls.length, 0);
  });

  it("work projects ids that are not safe integers are not found", async () => {
    const { service, calls } = harness();
    for (const projectId of ["0", "abc", "999999999999999999"]) {
      const response = await service.workProjectRead(get(), { projectId }, ENABLED);
      assert.equal(response.status, 404, projectId);
      assert.equal(response.body.code, "WORK_NOT_FOUND");
    }
    assert.equal(calls.length, 0);
  });

  it("work projects add sites reads the equipment codes and passes clientRequestId as requestId", async () => {
    const { service, calls } = harness();
    await run(service, byName("workSitesAdd"));
    assert.deepEqual(calls.map(([name]) => name), ["readWorkProject", "addWorkSites"]);
    const input = calls[1][1];
    assert.equal(input.projectId, 7);
    assert.equal(input.requestId, RID);
    assert.equal(input.source, "manual");
    assert.deepEqual(input.sites[0].lines, [{ equipmentTypeCode: "split", plannedQty: 4 }]);
  });

  it("work projects site update sends the expected version and changes", async () => {
    const { service, calls } = harness();
    await service.workSiteUpdate(send(byName("workSiteUpdate")[2], { method: "PATCH" }), SITE_ID, ENABLED);
    assert.deepEqual(calls[0][1], { actorUserId: 41, siteId: 9, expectedVersion: 2, changes: { name: "اسم" }, requestId: RID });
  });

  it("work projects quantity change sends the expected version", async () => {
    const { service, calls } = harness();
    await run(service, byName("workSiteLineSet"));
    assert.deepEqual(calls[0][1], {
      actorUserId: 41, siteId: 9, expectedVersion: 4, equipmentTypeCode: "split", plannedQty: 3, reason: "سبب", requestId: RID,
    });
  });

  it("work projects create answers 201 again when the store replays a result", async () => {
    const { service } = harness({ store: { createWorkProject: () => ({ project: { id: 5 } }) } });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.deepEqual(await run(service, byName("workProjectCreate")), { body: { project: { id: 5 } }, status: 201 });
    }
  });

  it("work projects database codes map to HTTP statuses", async () => {
    const codes = {
      WORK_ACTOR_INVALID: 403, WORK_NOT_FOUND: 404, WORK_INPUT_INVALID: 400, WORK_SITE_CODE_TAKEN: 409,
      WORK_QTY_BELOW_INSTALLED: 409, WORK_SITE_NOT_OPEN: 409, WORK_PROJECT_NOT_ACTIVE: 409, WORK_REQUEST_CONFLICT: 409,
      WORK_TEAM_EXISTS: 409, WORK_DELIVERY_STATUS_INVALID: 409, WORK_PLAN_QTY_EXCEEDED: 409,
      WORK_PLAN_STATUS_INVALID: 409, WORK_TEAM_HAS_PLAN: 409,
    };
    for (const [code, status] of Object.entries(codes)) {
      const { service } = harness({ store: { setWorkSiteLine: () => {
        throw new Error(`Supabase rpc/set_work_site_line read failed: ${code}`);
      } } });
      const response = await run(service, byName("workSiteLineSet"));
      assert.deepEqual(response, { body: { code, message: code }, status }, code);
    }
  });

  it("work projects pass the database detail on and hide unknown errors", async (t) => {
    const detailed = harness({ store: { completeWorkProject: () => {
      throw Object.assign(new Error("WORK_PROJECT_NOT_ACTIVE"), { details: "مواقع غير مكتملة: 2" });
    } } });
    assert.equal((await run(detailed.service, byName("workProjectComplete"))).body.message, "مواقع غير مكتملة: 2");

    const log = t.mock.method(console, "error", () => {});
    const broken = harness({ store: { readWorkProjects: () => { throw new Error(`boom ${"x".repeat(500)}`); } } });
    const response = await broken.service.workProjectsList(
      new Request("https://api.test/x", { headers: { "x-request-id": "req-9" } }), {}, ENABLED);
    assert.deepEqual(response, { body: { code: "WORK_UNAVAILABLE", message: "WORK_UNAVAILABLE" }, status: 503 });
    assert.equal(log.mock.calls[0].arguments[1].requestId, "req-9");
    assert.equal(log.mock.calls[0].arguments[1].error.length, 300);
  });
});

describe("work plan service", () => {
  const read = (service, query) => service.workPlanRead(new Request(`https://api.test/x${query}`), PROJECT, ENABLED);

  it("work plan read defaults from to null (the project today) and days to 7", async () => {
    const { service, calls } = harness();
    assert.equal((await read(service, "")).status, 200);
    assert.equal((await read(service, `?from=2027-01-04&days=${encodeURIComponent("١٤")}`)).status, 200);
    assert.deepEqual(calls.map(([, input]) => input), [
      { actorUserId: 41, projectId: 7, from: null, days: 7 },
      { actorUserId: 41, projectId: 7, from: "2027-01-04", days: 14 },
    ]);
  });

  it("work plan read refuses a bad query", async () => {
    const { service, calls } = harness();
    for (const query of ["?days=15", "?days=0", "?days=", "?from=2027-02-30", "?from="]) {
      const response = await read(service, query);
      assert.equal(response.status, 400, query);
      assert.equal(response.body.code, "WORK_INPUT_INVALID");
    }
    assert.equal(calls.length, 0);
  });

  it("work plan writes pass normalized input to the store", async () => {
    const expected = {
      workPlanItemCreate: { projectId: 7, item: { siteId: 9, teamId: 11, equipmentTypeCode: "split", workDate: "2027-01-04", qty: 4 } },
      workPlanItemUpdate: { itemId: 15, expectedVersion: 1, changes: { qty: 3 } },
      workPlanItemMove: { itemId: 15, expectedVersion: 2, changes: { workDate: "2027-01-05" }, reason: "سبب" },
      workPlanItemWithdraw: { itemId: 15, expectedVersion: 2, reason: null },
      workPlanApprove: { projectId: 7, itemIds: [15], from: null, to: null },
    };
    for (const [name, input] of Object.entries(expected)) {
      const { service, calls } = harness();
      await run(service, byName(name));
      assert.deepEqual(calls.map(([, sent]) => sent), [{ actorUserId: 41, ...input, requestId: RID }], name);
    }
  });

  it("work plan bodies are refused before the store", async () => {
    const { service, calls } = harness();
    const write = { expectedVersion: 1, clientRequestId: RID };
    const ids = (count) => Array.from({ length: count }, (_, i) => i + 1);
    const bad = [
      ["workPlanItemCreate", PROJECT, { ...PLAN_ITEM, qty: 0 }],
      ["workPlanItemCreate", PROJECT, { ...PLAN_ITEM, status: "approved" }],
      ["workPlanItemCreate", PROJECT, { ...PLAN_ITEM, workDate: "2027-02-30" }],
      ["workPlanItemUpdate", ITEM, { ...write, changes: {} }],
      ["workPlanItemUpdate", ITEM, { ...write, changes: { status: "approved" } }],
      ["workPlanItemUpdate", ITEM, { ...write, changes: { qty: 1 }, reason: "سبب" }],
      ["workPlanItemMove", ITEM, { ...write, changes: { qty: 1 } }],
      ["workPlanItemWithdraw", ITEM, { clientRequestId: RID }],
      ["workPlanSuggest", PROJECT, { clientRequestId: RID }],
      ["workPlanSuggest", PROJECT, { fromDate: "2027-01-04", days: 15, clientRequestId: RID }],
      ["workPlanSuggest", PROJECT, { fromDate: "2027-01-04", includeFriday: "yes", clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { itemIds: [1], from: "2027-01-04", to: "2027-01-05", clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { itemIds: [], clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { itemIds: ids(501), clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { itemIds: [1, 1], clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { from: "2027-01-04", clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { from: "2027-01-05", to: "2027-01-04", clientRequestId: RID }],
      ["workPlanApprove", PROJECT, { from: "2027-01-01", to: "2027-02-01", clientRequestId: RID }],
    ];
    for (const call of bad) {
      const response = await run(service, call);
      assert.equal(response.status, 400, `${call[0]} ${JSON.stringify(call[2]).slice(0, 120)}`);
      assert.equal(response.body.code, "WORK_INPUT_INVALID");
    }
    assert.equal(calls.length, 0);
    for (const body of [{ itemIds: ids(500) }, { from: "2027-01-01", to: "2027-01-31" }]) {
      const response = await run(service, ["workPlanApprove", PROJECT, { ...body, clientRequestId: RID }]);
      assert.equal(response.status, 200, JSON.stringify(response.body));
    }
  });

  const INPUTS = {
    today: "2027-01-02",
    targetDate: null,
    sites: [{ id: 9, areaId: 3, latitude: null, longitude: null, workWindow: null, ready: true, blocked: false,
      lines: [{ code: "split", unplanned: 6 }] }],
    teams: [{ id: 11, managerTechnicianId: 5, capacities: { split: 4 }, load: {} }],
  };

  it("work plan suggest reads the inputs, drafts the module's items and returns the forecast", async () => {
    const drafts = { items: [{ id: 1 }], withdrawnCount: 2 };
    const { service, calls } = harness({ store: { readWorkPlanInputs: () => INPUTS, createWorkPlanDrafts: () => drafts } });
    // 2027-01-08 is a Friday: skipped by the suggestion, still the end of the range.
    const response = await run(service, ["workPlanSuggest", PROJECT, { fromDate: "2027-01-07", days: "٢", clientRequestId: RID }]);
    const suggestion = suggestWorkPlan(INPUTS, { fromDate: "2027-01-07", days: 2, includeFriday: false });
    assert.deepEqual(calls, [
      ["readWorkPlanDraftsReceipt", { actorUserId: 41, projectId: 7, from: "2027-01-07", to: "2027-01-08",
        includeFriday: false, requestId: RID }],
      ["readWorkPlanInputs", { actorUserId: 41, projectId: 7, from: "2027-01-07", days: 2 }],
      ["createWorkPlanDrafts", { actorUserId: 41, projectId: 7, from: "2027-01-07", to: "2027-01-08",
        includeFriday: false, items: suggestion.items, requestId: RID }],
    ]);
    assert.equal(suggestion.items.length, 1);
    assert.deepEqual(response, { status: 200, body: {
      ...drafts, unplacedSiteIds: [9], forecast: { remainingTeamDays: 0.5, workDaysToTarget: null, onTrack: null },
    } });
  });

  it("work plan suggest defaults to 7 days and honors includeFriday", async () => {
    const { service, calls } = harness({ store: { readWorkPlanInputs: () => INPUTS } });
    await run(service, byName("workPlanSuggest"));
    assert.equal(calls[1][1].days, 7);
    assert.equal(calls[2][1].to, "2027-01-10");
    await run(service, ["workPlanSuggest", PROJECT, { fromDate: "2027-01-08", days: 1, includeFriday: true, clientRequestId: RID }]);
    assert.deepEqual(calls.at(-1)[1].items.map((item) => item.workDate), ["2027-01-08"]);
    assert.equal(calls.at(-1)[1].includeFriday, true);
  });

  it("work plan suggest returns a stored receipt without reading the inputs or suggesting", async () => {
    const stored = { items: [{ id: 1 }], withdrawnCount: 2 };
    // The module would crash on null inputs, so a 200 also shows it did not run.
    const { service, calls } = harness({ store: { readWorkPlanDraftsReceipt: () => stored, readWorkPlanInputs: () => null } });
    const response = await run(service, byName("workPlanSuggest"));
    assert.deepEqual(response, { status: 200, body: stored });
    assert.deepEqual(calls.map(([name]) => name), ["readWorkPlanDraftsReceipt"]);
  });
});

describe("work projects adapter", () => {
  it("work projects store calls each RPC with its parameter names", async (t) => {
    const sent = [];
    let failure = null;
    t.mock.method(globalThis, "fetch", async (url, init) => {
      sent.push([String(url).split("/rest/v1/")[1], JSON.parse(init.body)]);
      return failure ? Response.json(failure, { status: 400 }) : Response.json({ ok: true });
    });
    const store = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://db.test", SUPABASE_SECRET_KEY: "test-key" }).workProjects;
    const actor = { actorUserId: 41 };
    const write = { ...actor, requestId: RID };
    const cases = [
      ["createWorkProject", { ...write, name: "n", customerAccountId: null, startDate: null, targetDate: null, areas: ["a"] },
        "create_work_project", ["p_actor_user_id", "p_name", "p_customer_account_id", "p_start_date", "p_target_date", "p_areas", "p_request_id"]],
      ["addWorkAreas", { ...write, projectId: 7, names: ["a"] }, "add_work_areas", ["p_actor_user_id", "p_project_id", "p_names", "p_request_id"]],
      ["addWorkSites", { ...write, projectId: 7, sites: [], source: "manual" }, "add_work_sites",
        ["p_actor_user_id", "p_project_id", "p_sites", "p_source", "p_request_id"]],
      ["updateWorkSite", { ...write, siteId: 9, expectedVersion: 1, changes: {} }, "update_work_site",
        ["p_actor_user_id", "p_site_id", "p_expected_version", "p_changes", "p_request_id"]],
      ["setWorkSiteLine", { ...write, siteId: 9, expectedVersion: 2, equipmentTypeCode: "split", plannedQty: 1, reason: "r" }, "set_work_site_line",
        ["p_actor_user_id", "p_site_id", "p_expected_version", "p_equipment_type_code", "p_planned_qty", "p_reason", "p_request_id"]],
      ["cancelWorkSite", { ...write, siteId: 9, reason: "r" }, "cancel_work_site", ["p_actor_user_id", "p_site_id", "p_reason", "p_request_id"]],
      ["restoreWorkSite", { ...write, siteId: 9, reason: "r" }, "restore_work_site", ["p_actor_user_id", "p_site_id", "p_reason", "p_request_id"]],
      ["cancelWorkProject", { ...write, projectId: 7, reason: "r" }, "cancel_work_project", ["p_actor_user_id", "p_project_id", "p_reason", "p_request_id"]],
      ["completeWorkProject", { ...write, projectId: 7 }, "complete_work_project", ["p_actor_user_id", "p_project_id", "p_request_id"]],
      ["readWorkProjects", actor, "read_work_projects", ["p_actor_user_id"]],
      ["readWorkProject", { ...actor, projectId: 7 }, "read_work_project", ["p_actor_user_id", "p_project_id"]],
      ["readWorkSites", { ...actor, projectId: 7 }, "read_work_sites", ["p_actor_user_id", "p_project_id"]],
      ["readWorkSite", { ...actor, siteId: 9 }, "read_work_site", ["p_actor_user_id", "p_site_id"]],
      ["setWorkSiteReadiness", { ...write, projectId: 7, siteIds: [9], conditions: {}, note: null }, "set_work_site_readiness",
        ["p_actor_user_id", "p_project_id", "p_site_ids", "p_conditions", "p_note", "p_request_id"]],
      ["setWorkSiteReadinessOverride", { ...write, siteId: 9, reason: null }, "set_work_site_readiness_override",
        ["p_actor_user_id", "p_site_id", "p_reason", "p_request_id"]],
      ["updateWorkProjectSettings", { ...write, projectId: 7, expectedVersion: 1, readinessMandatory: null, capacities: null },
        "update_work_project_settings", ["p_actor_user_id", "p_project_id", "p_expected_version", "p_mandatory", "p_capacities", "p_request_id"]],
      ["readWorkTeams", { ...actor, projectId: 7 }, "read_work_teams", ["p_actor_user_id", "p_project_id"]],
      ["readWorkTeamCandidates", { ...actor, projectId: 7 }, "read_work_team_candidates", ["p_actor_user_id", "p_project_id"]],
      ["addWorkTeam", { ...write, projectId: 7, managerTechnicianId: 5, capacities: null }, "add_work_team",
        ["p_actor_user_id", "p_project_id", "p_manager_technician_id", "p_capacities", "p_request_id"]],
      ["updateWorkTeam", { ...write, teamId: 11, expectedVersion: 1, capacities: {} }, "update_work_team",
        ["p_actor_user_id", "p_team_id", "p_expected_version", "p_capacities", "p_request_id"]],
      ["setWorkTeamActive", { ...write, teamId: 11, expectedVersion: 1, active: true, reason: null }, "set_work_team_active",
        ["p_actor_user_id", "p_team_id", "p_expected_version", "p_active", "p_reason", "p_request_id"]],
      ["readWorkDeliveries", { ...actor, projectId: 7, status: null }, "read_work_deliveries", ["p_actor_user_id", "p_project_id", "p_status"]],
      ["addWorkDelivery", { ...write, siteId: 9, delivery: {} }, "add_work_delivery",
        ["p_actor_user_id", "p_site_id", "p_delivery", "p_request_id"]],
      ["updateWorkDelivery", { ...write, deliveryId: 13, expectedVersion: 1, changes: {} }, "update_work_delivery",
        ["p_actor_user_id", "p_delivery_id", "p_expected_version", "p_changes", "p_request_id"]],
      ["readWorkPlan", { ...actor, projectId: 7, from: null, days: 7 }, "read_work_plan",
        ["p_actor_user_id", "p_project_id", "p_from", "p_days"]],
      ["readWorkPlanInputs", { ...actor, projectId: 7, from: "2027-01-04", days: 7 }, "read_work_plan_inputs",
        ["p_actor_user_id", "p_project_id", "p_from", "p_days"]],
      ["createWorkPlanItem", { ...write, projectId: 7, item: {} }, "create_work_plan_item",
        ["p_actor_user_id", "p_project_id", "p_item", "p_request_id"]],
      ["readWorkPlanDraftsReceipt", { ...write, projectId: 7, from: "2027-01-04", to: "2027-01-10", includeFriday: false },
        "read_work_plan_drafts_receipt", ["p_actor_user_id", "p_project_id", "p_from", "p_to", "p_include_friday", "p_request_id"]],
      ["createWorkPlanDrafts", { ...write, projectId: 7, from: "2027-01-04", to: "2027-01-10", items: [], includeFriday: false },
        "create_work_plan_drafts",
        ["p_actor_user_id", "p_project_id", "p_from", "p_to", "p_items", "p_include_friday", "p_request_id"]],
      ["updateWorkPlanItem", { ...write, itemId: 15, expectedVersion: 1, changes: {} }, "update_work_plan_item",
        ["p_actor_user_id", "p_item_id", "p_expected_version", "p_changes", "p_request_id"]],
      ["approveWorkPlan", { ...write, projectId: 7, itemIds: [15], from: null, to: null }, "approve_work_plan",
        ["p_actor_user_id", "p_project_id", "p_item_ids", "p_from", "p_to", "p_request_id"]],
      ["moveWorkPlanItem", { ...write, itemId: 15, expectedVersion: 1, changes: {}, reason: "r" }, "move_work_plan_item",
        ["p_actor_user_id", "p_item_id", "p_expected_version", "p_changes", "p_reason", "p_request_id"]],
      ["withdrawWorkPlanItem", { ...write, itemId: 15, expectedVersion: 1, reason: null }, "withdraw_work_plan_item",
        ["p_actor_user_id", "p_item_id", "p_expected_version", "p_reason", "p_request_id"]],
    ];
    for (const [method, input, rpc, keys] of cases) {
      assert.deepEqual(await store[method](input), { ok: true }, method);
      const [path, body] = sent.at(-1);
      assert.equal(path, `rpc/${rpc}`);
      assert.deepEqual(Object.keys(body), keys, method);
      assert.ok(Object.values(body).every((value) => value !== undefined), method);
    }
    failure = { code: "P0001", message: "WORK_PROJECT_NOT_ACTIVE", details: "مواقع غير مكتملة: 1" };
    await assert.rejects(store.completeWorkProject({ ...write, projectId: 7 }),
      (error) => /WORK_PROJECT_NOT_ACTIVE/.test(error.message) && error.details === "مواقع غير مكتملة: 1");
  });
});
