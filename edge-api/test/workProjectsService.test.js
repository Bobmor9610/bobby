import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createWorkProjectsService } from "../src/services/workProjectsService.js";

const ENABLED = { WORK_PROJECTS_HTTP_ENABLED: "true" };
const RID = "client-req-0001";
const SITE = { areaId: 3, siteType: "school", name: "مدرسة النور", lines: [{ equipmentTypeCode: "split", plannedQty: "٤" }] };

function harness({ role = "operations_manager", sub = "41", store = {} } = {}) {
  const calls = [];
  const names = ["createWorkProject", "addWorkAreas", "addWorkSites", "updateWorkSite", "setWorkSiteLine",
    "cancelWorkSite", "restoreWorkSite", "cancelWorkProject", "completeWorkProject", "readWorkProjects",
    "readWorkProject", "readWorkSites", "readWorkSite"];
  const workProjects = Object.fromEntries(names.map((name) => [name, async (input) => {
    calls.push([name, input]);
    if (store[name]) return store[name](input);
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
    ];
    for (const [method, path, id, params = {}] of routes) {
      assert.deepEqual(matchRoute(path, method), { id, params }, `${method} ${path}`);
    }
    assert.equal(matchRoute("/api/work-projects/0", "GET").id, "notFound");
    assert.equal(matchRoute("/api/work-sites/01", "GET").id, "notFound");
    assert.equal(matchRoute(`/api/work-projects/1${"0".repeat(18)}`, "GET").id, "notFound");
    assert.equal(matchRoute("/api/work-sites/9", "DELETE").id, "notFound");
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

  it("work projects refuse technicians on every route and actors without a numeric id", async () => {
    for (const options of [{ role: "technician" }, { sub: "abc" }]) {
      const { service, calls } = harness(options);
      for (const call of [...CALLS, ["workProjectsStatus", {}, null]]) {
        const response = await run(service, call);
        assert.equal(response.status, 403, call[0]);
        assert.equal(response.body.code, "WORK_ACTOR_INVALID");
      }
      assert.equal(calls.length, 0);
    }
    assert.equal((await run(harness({ role: "admin" }).service, byName("workProjectsList"))).status, 200);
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
