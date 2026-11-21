import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createFieldGuideService,
  FieldGuideError,
  normalizePublishBody,
  normalizeSections,
} from "../src/services/fieldGuideService.js";
import { matchRoute } from "../src/routeMatcher.js";

const ENABLED = { FIELD_GUIDE_HTTP_ENABLED: "true" };
const SECTION = { id: "deductions", category: "deductions", title: { ar: "الخصومات" }, body: { ar: "التأخير بدون سبب" } };

function harness({ role = "technician", store = {} } = {}) {
  const calls = { acknowledge: [], publish: [], readAcknowledgements: [] };
  const service = createFieldGuideService({
    json: (body, status) => ({ body, status }),
    requireRoles: async (_request, _env, roles) => (roles.includes(role) || role === "admin" ? { sub: "41", role } : null),
    getDatabase: () => ({
      fieldGuide: {
        readCurrent: async () => store.readCurrent?.() ?? { guide: { version: 3, title: "دليل" }, acknowledgedAt: null },
        acknowledge: async (input) => { calls.acknowledge.push(input); return store.acknowledge?.(input) ?? { version: input.version, acknowledgedAt: "2026-11-13T08:00:00Z", created: true }; },
        readAdmin: async () => ({ current: null, versions: [] }),
        publish: async (input) => { calls.publish.push(input); return store.publish?.(input) ?? { version: input.expectedVersion + 1 }; },
        readAcknowledgements: async (input) => { calls.readAcknowledgements.push(input); return { version: input.version, technicians: [] }; },
      },
    }),
  });
  return { service, calls };
}

const post = (url, body, headers = {}) => new Request(url, {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const get = (url) => new Request(url);

describe("field guide routes", () => {
  it("match technician and management paths only", () => {
    assert.equal(matchRoute("/api/technician/field-guide", "GET").id, "technicianFieldGuideRead");
    assert.equal(matchRoute("/api/technician/field-guide/acknowledgements", "POST").id, "technicianFieldGuideAcknowledge");
    assert.equal(matchRoute("/api/operations/field-guide", "GET").id, "fieldGuideAdminRead");
    assert.equal(matchRoute("/api/operations/field-guide/versions", "POST").id, "fieldGuidePublish");
    assert.deepEqual(matchRoute("/api/operations/field-guide/versions/4/acknowledgements", "GET"),
      { id: "fieldGuideAcknowledgementsRead", params: { version: "4" } });
    assert.equal(matchRoute("/api/operations/field-guide/versions/0/acknowledgements", "GET").id, "notFound");
    assert.equal(matchRoute("/api/technician/field-guide", "POST").id, "notFound");
  });
});

describe("field guide service", () => {
  it("is off until the flag is set", async () => {
    const { service } = harness();
    const response = await service.readCurrent(get("https://api.test/api/technician/field-guide"), {}, {});
    assert.equal(response.status, 503);
    assert.equal(response.body.code, "FIELD_GUIDE_DISABLED");
  });

  it("returns the current guide and acknowledgement state to a technician", async () => {
    const { service } = harness();
    const response = await service.readCurrent(get("https://api.test/api/technician/field-guide"), {}, ENABLED);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { guide: { version: 3, title: "دليل" }, acknowledgedAt: null });
  });

  it("returns a null guide when nothing is published", async () => {
    const { service } = harness({ store: { readCurrent: () => ({ guide: null, acknowledgedAt: null }) } });
    const response = await service.readCurrent(get("https://api.test/api/technician/field-guide"), {}, ENABLED);
    assert.deepEqual(response.body, { guide: null, acknowledgedAt: null });
  });

  it("keeps role lists exact: an admin is not a technician", async () => {
    const { service } = harness({ role: "admin" });
    const response = await service.readCurrent(get("https://api.test/api/technician/field-guide"), {}, ENABLED);
    assert.equal(response.status, 403);
  });

  it("acknowledges with 201 the first time and 200 on a repeat", async () => {
    const first = harness();
    const created = await first.service.acknowledge(post("https://api.test/x", { version: 3 }, { "x-request-id": "req-1" }), {}, ENABLED);
    assert.equal(created.status, 201);
    assert.deepEqual(first.calls.acknowledge[0], { actorUserId: 41, version: 3, workerRequestId: "req-1" });
    const repeat = harness({ store: { acknowledge: (input) => ({ version: input.version, acknowledgedAt: "2026-11-13T08:00:00Z", created: false }) } });
    assert.equal((await repeat.service.acknowledge(post("https://api.test/x", { version: 3 }), {}, ENABLED)).status, 200);
  });

  it("maps database codes to HTTP statuses", async () => {
    const stale = harness({ store: { acknowledge: () => { throw new Error("FIELD_GUIDE_VERSION_STALE"); } } });
    const response = await stale.service.acknowledge(post("https://api.test/x", { version: 2 }), {}, ENABLED);
    assert.equal(response.status, 409);
    assert.equal(response.body.code, "FIELD_GUIDE_VERSION_STALE");
    const broken = harness({ store: { acknowledge: () => { throw new Error("connection reset"); } } });
    const unknown = await broken.service.acknowledge(post("https://api.test/x", { version: 2 }), {}, ENABLED);
    assert.equal(unknown.status, 503);
    assert.equal(unknown.body.code, "FIELD_GUIDE_UNAVAILABLE");
  });

  it("rejects bad acknowledgement bodies before the database", async () => {
    const { service, calls } = harness();
    assert.equal((await service.acknowledge(post("https://api.test/x", { version: "3" }), {}, ENABLED)).status, 404);
    assert.equal((await service.acknowledge(post("https://api.test/x", { version: 3, extra: 1 }), {}, ENABLED)).status, 400);
    assert.equal((await service.acknowledge(post("https://api.test/x", "{", {}), {}, ENABLED)).status, 400);
    const plain = new Request("https://api.test/x", { method: "POST", body: "{}" });
    assert.equal((await service.acknowledge(plain, {}, ENABLED)).status, 415);
    assert.equal(calls.acknowledge.length, 0);
  });

  it("lets only admin and operations managers publish", async () => {
    const body = { expectedVersion: 0, title: " دليل الفني ", sections: [SECTION] };
    const technician = harness({ role: "technician" });
    assert.equal((await technician.service.publish(post("https://api.test/x", body), {}, ENABLED)).status, 403);
    const manager = harness({ role: "operations_manager" });
    const response = await manager.service.publish(post("https://api.test/x", body), {}, ENABLED);
    assert.equal(response.status, 201);
    assert.equal(manager.calls.publish[0].title, "دليل الفني");
    assert.equal(manager.calls.publish[0].actorRole, "operations_manager");
    assert.equal(manager.calls.publish[0].requiresAcknowledgement, true);
  });

  it("explains invalid content to the editor", async () => {
    const { service, calls } = harness({ role: "admin" });
    const response = await service.publish(post("https://api.test/x", {
      expectedVersion: 0, title: "دليل", sections: [{ ...SECTION, title: { en: "No Arabic" } }],
    }), {}, ENABLED);
    assert.equal(response.status, 400);
    assert.equal(response.body.code, "FIELD_GUIDE_CONTENT_INVALID");
    assert.match(response.body.message, /title\.ar is required/);
    assert.equal(calls.publish.length, 0);
  });

  it("reads the acknowledgement report for a version", async () => {
    const { service, calls } = harness({ role: "admin" });
    const response = await service.readAcknowledgements(get("https://api.test/x"), { version: "4" }, ENABLED);
    assert.equal(response.status, 200);
    assert.equal(calls.readAcknowledgements[0].version, 4);
    assert.equal((await service.readAcknowledgements(get("https://api.test/x"), { version: "x" }, ENABLED)).status, 404);
  });
});

describe("field guide content normalization", () => {
  it("keeps line breaks, drops control characters and empty translations", () => {
    const [section] = normalizeSections([{ ...SECTION, body: { ar: " سطر1\r\nسطر2\u0007 ", en: "  ", ur: "اردو" } }]);
    assert.deepEqual(section.body, { ar: "سطر1\nسطر2", ur: "اردو" });
  });

  it("refuses repeated ids, unknown categories and empty lists", () => {
    const fails = (sections, pattern) => assert.throws(() => normalizeSections(sections),
      (error) => error instanceof FieldGuideError && pattern.test(error.detail));
    fails([], /1 to 40/);
    fails([SECTION, SECTION], /repeated/);
    fails([{ ...SECTION, category: "salary" }], /category/);
    fails([{ ...SECTION, id: "Bad Id" }], /id must be/);
    fails([{ ...SECTION, extra: true }], /unknown fields/);
  });

  it("requires the edited version and a title", () => {
    assert.throws(() => normalizePublishBody({ title: "x", sections: [SECTION] }), /FIELD_GUIDE_CONTENT_INVALID/);
    assert.throws(() => normalizePublishBody({ expectedVersion: 0, title: " ", sections: [SECTION] }), /FIELD_GUIDE_CONTENT_INVALID/);
    assert.equal(normalizePublishBody({ expectedVersion: 2, title: "x", sections: [SECTION], requiresAcknowledgement: false }).requiresAcknowledgement, false);
  });
});
