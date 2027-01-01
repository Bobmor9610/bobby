import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  amount,
  createAdditionalWorksService,
  listFilters,
  normalizeCatalogBody,
  normalizeDecisionBody,
  normalizeLines,
  submitFingerprint,
  toPublicRequestDetail,
} from "../src/services/additionalWorksService.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";

const ENABLED = { ADDITIONAL_WORKS_HTTP_ENABLED: "true", ADDITIONAL_WORKS_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const ACTORS = {
  technician: { sub: "11", role: "technician" },
  accountant: { sub: "22", role: "accountant" },
  admin: { sub: "33", role: "admin" },
  operations_manager: { sub: "44", role: "operations_manager" },
  customer: { sub: "55", role: "customer" },
  customer_service: { sub: "66", role: "customer_service" },
};

// Mirrors middleware/authRequest.js: admin may enter admin/operations_manager routes.
function fakeRequireRoles(actor) {
  return async (_request, _env, roles) => {
    if (!actor) return null;
    if (roles.includes(actor.role)) return actor;
    if (actor.role === "admin" && roles.some((role) => ["admin", "operations_manager"].includes(role))) return actor;
    return null;
  };
}

function setup({ actor = ACTORS.technician, store = {}, storage = {} } = {}) {
  const calls = [];
  const fullStore = {
    readCatalog: async (args) => (calls.push(["readCatalog", args]), { catalogVersion: 1, items: [] }),
    saveCatalog: async (args) => (calls.push(["saveCatalog", args]), { catalogVersion: 2 }),
    list: async (args) => (calls.push(["list", args]), { items: [], nextCursor: null }),
    get: async (args) => (calls.push(["get", args]), {
      id: args.requestId, status: "submitted", version: 1,
      files: [{ id: 7, objectKey: "additional-works/1/secret.png", contentType: "image/png", fileName: "a.png" }],
    }),
    submit: async (args) => (calls.push(["submit", args]), { id: 1, replayed: false }),
    resubmit: async (args) => (calls.push(["resubmit", args]), { id: args.requestId }),
    decide: async (args) => (calls.push(["decide", args]), { id: args.requestId, status: "approved" }),
    void: async (args) => (calls.push(["void", args]), { id: args.requestId, status: "voided" }),
    attachFile: async (args) => (calls.push(["attachFile", args]), { id: 9, replayed: false }),
    ...store,
  };
  const objects = new Map();
  const fullStorage = {
    fileExists: async (key) => objects.has(key),
    uploadFile: async (bytes, key) => (calls.push(["upload", key]), objects.set(key, bytes)),
    deleteFile: async (key) => (calls.push(["delete", key]), objects.delete(key)),
    getFileResponse: async (key) => new Response(objects.get(key) || new Uint8Array([1]), { status: 200 }),
    ...storage,
  };
  const service = createAdditionalWorksService({
    getDatabase: () => ({ additionalWorks: fullStore }),
    requireRoles: fakeRequireRoles(actor),
    json: (body, status) => ({ body, status }),
    createStorage: () => fullStorage,
  });
  return { service, calls, objects };
}

const jsonRequest = (path, body, { method = "POST", key = KEY, headers = {} } = {}) => new Request(`https://api.test${path}`, {
  method,
  headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}), "x-request-id": "rid-1", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const SUBMIT_BODY = {
  lines: [
    { catalogItemId: 3, quantity: 2.5 },
    { catalogItemId: 4, quantity: 2, proposedUnitPrice: 50, overrideReason: " اتفاق " },
    { labelAr: "ستارة", unitAr: "مرة", quantity: 1, proposedUnitPrice: 20 },
  ],
  collectedAmount: 224.25,
  technicianNote: "  note  ",
};

function uploadRequest({ bytes = PNG, type = "image/png", kind = "after", key = KEY } = {}) {
  const form = new FormData();
  form.append("photo", new File([bytes], "a.png", { type }));
  form.append("kind", kind);
  return new Request("https://api.test/api/technician/additional-works/5/files", {
    method: "POST", body: form, headers: key ? { "idempotency-key": key } : {},
  });
}

describe("additional works contract", () => {
  it("accepts amounts with at most two decimals only", () => {
    for (const value of [0, 1, 2.5, 224.25, 1000000]) assert.equal(amount(value), value);
    for (const value of [1.005, -1, Number.NaN, Infinity, "2", null, 1e21]) assert.throws(() => amount(value));
  });

  it("normalizes lines with a fixed key order and rejects unknown or mixed fields", () => {
    assert.deepEqual(normalizeLines(SUBMIT_BODY.lines), [
      { catalogItemId: 3, quantity: 2.5 },
      { catalogItemId: 4, quantity: 2, proposedUnitPrice: 50, overrideReason: "اتفاق" },
      { labelAr: "ستارة", unitAr: "مرة", labelEn: "", unitEn: "", quantity: 1, proposedUnitPrice: 20 },
    ]);
    assert.throws(() => normalizeLines([]), /LINES_INVALID/);
    assert.throws(() => normalizeLines(Array.from({ length: 21 }, () => ({ catalogItemId: 1, quantity: 1 }))), /LINES_INVALID/);
    assert.throws(() => normalizeLines([{ catalogItemId: 1, quantity: 1, price: 2 }]), /LINE_INVALID/);
    assert.throws(() => normalizeLines([{ catalogItemId: 1, quantity: 1, labelAr: "x" }]), /LINE_INVALID/);
    assert.throws(() => normalizeLines([{ catalogItemId: 1, quantity: 0 }]), /QUANTITY_INVALID/);
    assert.throws(() => normalizeLines([{ labelAr: "x", unitAr: "y", quantity: 1 }]), /PRICE_INVALID/);
  });

  it("fingerprints equal commands identically and different commands differently", async () => {
    const first = await submitFingerprint(9, { lines: normalizeLines(SUBMIT_BODY.lines), collectedAmount: 1, technicianNote: "" });
    const same = await submitFingerprint(9, { lines: normalizeLines(SUBMIT_BODY.lines), collectedAmount: 1, technicianNote: "" });
    const other = await submitFingerprint(10, { lines: normalizeLines(SUBMIT_BODY.lines), collectedAmount: 1, technicianNote: "" });
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.equal(first, same);
    assert.notEqual(first, other);
  });

  it("requires a reason to reject or return and forbids line prices outside approval", () => {
    assert.throws(() => normalizeDecisionBody({ expectedVersion: 1, action: "return", note: " " }), /REASON_REQUIRED/);
    assert.throws(() => normalizeDecisionBody({ expectedVersion: 1, action: "reject", note: "x", linePrices: [] }), /LINE_PRICES_NOT_ALLOWED/);
    assert.throws(() => normalizeDecisionBody({ expectedVersion: 1, action: "approve", linePrices: [{ lineId: 1, approvedUnitPrice: 1 }, { lineId: 1, approvedUnitPrice: 2 }] }), /LINE_INVALID/);
    assert.throws(() => normalizeDecisionBody({ expectedVersion: 0, action: "approve" }));
    assert.deepEqual(normalizeDecisionBody({ expectedVersion: 3, action: "approve", linePrices: [{ lineId: 8, approvedUnitPrice: 15, reason: " r " }] }), {
      expectedVersion: 3, action: "approve", note: "", linePrices: [{ lineId: 8, approvedUnitPrice: 15, reason: "r" }],
    });
  });

  it("validates list filters strictly", () => {
    assert.deepEqual(listFilters(new URL("https://x/a?status=submitted&limit=20&from=2026-11-01&to=2026-11-11")), {
      status: "submitted", technicianId: null, city: null, from: "2026-11-01", to: "2026-11-11", cursorSubmittedAt: null, cursorId: null, limit: 20,
    });
    for (const query of ["status=draft", "limit=101", "limit=0", "from=2026-02-30", "cursorId=4", "foo=1", "technicianId=-1"]) {
      assert.throws(() => listFilters(new URL(`https://x/a?${query}`)), /QUERY_INVALID/, query);
    }
  });

  it("never exposes private object keys", () => {
    const detail = toPublicRequestDetail({ id: 1, files: [{ id: 2, objectKey: "secret", fileName: "a" }] });
    assert.deepEqual(detail.files, [{ id: 2, fileName: "a" }]);
  });
});

describe("additional works service", () => {
  it("is closed while the feature flags are off", async () => {
    const { service, calls } = setup();
    const read = await service.listTechnician(new Request("https://api.test/api/technician/additional-works"), {}, {});
    assert.deepEqual([read.status, read.body.code], [503, "ADDITIONAL_WORKS_DISABLED"]);
    const write = await service.submit(jsonRequest("/api/technician/orders/9/additional-works", SUBMIT_BODY), { orderId: "9" }, { ADDITIONAL_WORKS_HTTP_ENABLED: "true" });
    assert.deepEqual([write.status, write.body.code], [503, "ADDITIONAL_WORKS_WRITES_DISABLED"]);
    assert.equal(calls.length, 0);
  });

  it("enforces exact roles per action", async () => {
    const cases = [
      ["accountant", "submit", [jsonRequest("/api/technician/orders/9/additional-works", SUBMIT_BODY), { orderId: "9" }]],
      ["admin", "submit", [jsonRequest("/api/technician/orders/9/additional-works", SUBMIT_BODY), { orderId: "9" }]],
      ["technician", "decide", [jsonRequest("/api/accounting/additional-works/1/decision", { expectedVersion: 1, action: "approve" }), { id: "1" }]],
      ["operations_manager", "decide", [jsonRequest("/api/accounting/additional-works/1/decision", { expectedVersion: 1, action: "approve" }), { id: "1" }]],
      ["accountant", "void", [jsonRequest("/api/accounting/additional-works/1/void", { expectedVersion: 1, reason: "x" }), { id: "1" }]],
      ["technician", "saveCatalog", [jsonRequest("/api/accounting/additional-works/catalog", {}, { method: "PUT" }), {}]],
      ["technician", "listAccounting", [new Request("https://api.test/api/accounting/additional-works"), {}]],
      ["customer", "readCatalog", [new Request("https://api.test/api/additional-works/catalog"), {}]],
    ];
    for (const [role, action, [request, params]] of cases) {
      const { service, calls } = setup({ actor: ACTORS[role] });
      const response = await service[action](request, params, ENABLED);
      assert.deepEqual([response.status, response.body.code], [403, "ADDITIONAL_WORK_ACTOR_INVALID"], `${role} ${action}`);
      assert.equal(calls.length, 0, `${role} ${action} reached the database`);
    }
  });

  it("submits a normalized command with a fingerprint and the idempotency key", async () => {
    const { service, calls } = setup();
    const response = await service.submit(
      jsonRequest("/api/technician/orders/9/additional-works", SUBMIT_BODY, { key: KEY.toUpperCase() }), { orderId: "9" }, ENABLED,
    );
    assert.equal(response.status, 201);
    const [, args] = calls.find(([name]) => name === "submit");
    assert.equal(args.serviceOrderId, 9);
    assert.equal(args.idempotencyKey, KEY);
    assert.equal(args.actorUserId, 11);
    assert.equal(args.technicianNote, "note");
    assert.equal(args.collectedAmount, 224.25);
    assert.equal(args.workerRequestId, "rid-1");
    assert.equal(args.fingerprint, await submitFingerprint(9, {
      lines: normalizeLines(SUBMIT_BODY.lines), collectedAmount: 224.25, technicianNote: "note",
    }));
  });

  it("answers an exact replay with 200", async () => {
    const { service } = setup({ store: { submit: async () => ({ id: 1, replayed: true }) } });
    const response = await service.submit(jsonRequest("/api/technician/orders/9/additional-works", SUBMIT_BODY), { orderId: "9" }, ENABLED);
    assert.equal(response.status, 200);
  });

  it("rejects bad envelopes before the database", async () => {
    const cases = [
      [jsonRequest("/x", SUBMIT_BODY, { key: "" }), 400, "ADDITIONAL_WORK_IDEMPOTENCY_INVALID"],
      [jsonRequest("/x", SUBMIT_BODY, { key: "not-a-uuid" }), 400, "ADDITIONAL_WORK_IDEMPOTENCY_INVALID"],
      [jsonRequest("/x", SUBMIT_BODY, { headers: { "content-type": "text/plain" } }), 415, "ADDITIONAL_WORK_CONTENT_TYPE_REQUIRED"],
      [jsonRequest("/x", "{bad json"), 400, "ADDITIONAL_WORK_PAYLOAD_INVALID"],
      [jsonRequest("/x", { ...SUBMIT_BODY, extra: 1 }), 400, "ADDITIONAL_WORK_PAYLOAD_INVALID"],
      [jsonRequest("/x", { ...SUBMIT_BODY, collectedAmount: 1.005 }), 400, "ADDITIONAL_WORK_AMOUNT_INVALID"],
      [jsonRequest("/x", { ...SUBMIT_BODY, technicianNote: "n".repeat(1001) }), 400, "ADDITIONAL_WORK_PAYLOAD_INVALID"],
      [jsonRequest("/x", { ...SUBMIT_BODY, technicianNote: "x".repeat(70 * 1024) }), 413, "ADDITIONAL_WORK_PAYLOAD_TOO_LARGE"],
    ];
    for (const [request, status, code] of cases) {
      const { service, calls } = setup();
      const response = await service.submit(request, { orderId: "9" }, ENABLED);
      assert.deepEqual([response.status, response.body.code], [status, code]);
      assert.equal(calls.length, 0);
    }
  });

  it("maps database codes to stable statuses and unknown failures to 503", async () => {
    const cases = [
      ["ADDITIONAL_WORK_VERSION_CONFLICT", 409],
      ["ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN", 403],
      ["ADDITIONAL_WORK_REQUEST_NOT_FOUND", 404],
      ["ADDITIONAL_WORK_PHOTO_REQUIRED", 422],
      ["ADDITIONAL_WORK_ADJUSTMENT_REASON_REQUIRED", 400],
    ];
    for (const [code, status] of cases) {
      const { service } = setup({
        actor: ACTORS.accountant,
        store: { decide: async () => { throw new Error(`Supabase rpc/decide_additional_work_request read failed: ${code}`); } },
      });
      const response = await service.decide(jsonRequest("/x", { expectedVersion: 1, action: "approve" }), { id: "1" }, ENABLED);
      assert.deepEqual([response.status, response.body.code], [status, code]);
    }
    const { service } = setup({ actor: ACTORS.accountant, store: { decide: async () => { throw new Error("fetch failed"); } } });
    const originalError = console.error;
    console.error = () => {};
    try {
      const response = await service.decide(jsonRequest("/x", { expectedVersion: 1, action: "approve" }), { id: "1" }, ENABLED);
      assert.deepEqual([response.status, response.body.code], [503, "ADDITIONAL_WORKS_UNAVAILABLE"]);
    } finally {
      console.error = originalError;
    }
  });

  it("passes the active role to decisions and strips object keys from details", async () => {
    const { service, calls } = setup({ actor: ACTORS.admin });
    const decision = await service.decide(jsonRequest("/x", { expectedVersion: 2, action: "reject", note: "سبب" }), { id: "4" }, ENABLED);
    assert.equal(decision.status, 200);
    assert.deepEqual(calls.at(-1), ["decide", {
      requestId: 4, expectedVersion: 2, action: "reject", note: "سبب", linePrices: null,
      actorUserId: 33, actorRole: "admin", workerRequestId: "rid-1",
    }]);
    const detail = await service.getAccounting(new Request("https://api.test/api/accounting/additional-works/4"), { id: "4" }, ENABLED);
    assert.equal(detail.body.files[0].objectKey, undefined);
  });

  it("offers inactive catalog items to catalog writers only", async () => {
    for (const [role, expected] of [["technician", false], ["accountant", true]]) {
      const { service, calls } = setup({ actor: ACTORS[role] });
      await service.readCatalog(new Request("https://api.test/api/additional-works/catalog?includeInactive=1"), {}, ENABLED);
      assert.deepEqual(calls[0], ["readCatalog", { includeInactive: expected }], role);
    }
  });

  // Customer service prices paid installation orders from the list; it only reads it.
  it("lets customer service read the active catalog and nothing else", async () => {
    const { service, calls } = setup({ actor: ACTORS.customer_service });
    const response = await service.readCatalog(new Request("https://api.test/api/additional-works/catalog?includeInactive=1"), {}, ENABLED);
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [["readCatalog", { includeInactive: false }]]);
    const save = await service.saveCatalog(jsonRequest("/api/accounting/additional-works/catalog", {}, { method: "PUT" }), {}, ENABLED);
    assert.deepEqual([save.status, save.body.code], [403, "ADDITIONAL_WORK_ACTOR_INVALID"]);
    const list = await service.listAccounting(new Request("https://api.test/api/accounting/additional-works"), {}, ENABLED);
    assert.equal(list.status, 403);
    assert.equal(calls.length, 1);
  });

  it("uploads a verified photo once and attaches it", async () => {
    const { service, calls, objects } = setup();
    const response = await service.uploadFile(uploadRequest(), { id: "5" }, ENABLED);
    assert.equal(response.status, 201);
    const [, attach] = calls.find(([name]) => name === "attachFile");
    assert.match(attach.objectKey, new RegExp(`^additional-works/5/11/${KEY}/[0-9a-f]{64}\\.png$`));
    assert.equal(attach.sizeBytes, PNG.byteLength);
    assert.equal(attach.kind, "after");
    assert.ok(objects.has(attach.objectKey));
  });

  it("rejects uploads that are not verified images or target a closed request", async () => {
    const bad = [
      [uploadRequest({ bytes: new Uint8Array([1, 2, 3]) }), 400, "ADDITIONAL_WORK_FILE_INVALID"],
      [uploadRequest({ type: "image/gif" }), 400, "ADDITIONAL_WORK_FILE_INVALID"],
      [uploadRequest({ kind: "selfie" }), 400, "ADDITIONAL_WORK_FILE_INVALID"],
      [uploadRequest({ key: "" }), 400, "ADDITIONAL_WORK_IDEMPOTENCY_INVALID"],
    ];
    for (const [request, status, code] of bad) {
      const { service, calls } = setup();
      const response = await service.uploadFile(request, { id: "5" }, ENABLED);
      assert.deepEqual([response.status, response.body.code], [status, code]);
      assert.equal(calls.some(([name]) => name === "upload"), false);
    }
    const { service, calls } = setup({ store: { get: async () => ({ id: 5, status: "approved", files: [] }) } });
    const response = await service.uploadFile(uploadRequest(), { id: "5" }, ENABLED);
    assert.deepEqual([response.status, response.body.code], [409, "ADDITIONAL_WORK_INVALID_STATE"]);
    assert.equal(calls.some(([name]) => name === "upload"), false);
  });

  it("preserves deterministic objects after refusal because concurrent retries can share them", async () => {
    const refused = setup({ store: { attachFile: async () => { throw new Error("rpc failed: ADDITIONAL_WORK_FILE_LIMIT"); } } });
    const refusedResponse = await refused.service.uploadFile(uploadRequest(), { id: "5" }, ENABLED);
    assert.equal(refusedResponse.status, 409);
    assert.equal(refused.calls.filter(([name]) => name === "delete").length, 0);
    assert.equal(refused.objects.size, 1);

    const uncertain = setup({ store: { attachFile: async () => { throw new Error("network timeout"); } } });
    const originalError = console.error;
    console.error = () => {};
    try {
      const uncertainResponse = await uncertain.service.uploadFile(uploadRequest(), { id: "5" }, ENABLED);
      assert.equal(uncertainResponse.status, 503);
    } finally {
      console.error = originalError;
    }
    assert.equal(uncertain.calls.some(([name]) => name === "delete"), false);
    assert.equal(uncertain.objects.size, 1);
  });

  it("replays an attached image after approval without uploading or mutating it", async () => {
    let current = { id: 5, status: "submitted", version: 1, files: [] };
    const setupResult = setup({ store: { get: async () => current } });
    const first = await setupResult.service.uploadFile(uploadRequest(), { id: "5" }, ENABLED);
    assert.equal(first.status, 201);
    const attachment = setupResult.calls.find(([name]) => name === "attachFile")[1];
    current = { id: 5, status: "approved", version: 3, files: [{ ...attachment, id: 9 }] };
    const replay = await setupResult.service.uploadFile(uploadRequest(), { id: "5" }, ENABLED);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, { id: 9, requestId: 5, version: 3, replayed: true });
    assert.equal(setupResult.calls.filter(([name]) => name === "attachFile").length, 1);
    assert.equal(setupResult.calls.filter(([name]) => name === "upload").length, 1);
  });

  it("streams only files that belong to a request the actor can read", async () => {
    const { service, objects } = setup({ actor: ACTORS.accountant });
    objects.set("additional-works/1/secret.png", PNG);
    const response = await service.viewFile(new Request("https://api.test/x"), { id: "1", fileId: "7" }, ENABLED);
    assert.ok(response instanceof Response);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const missing = await service.viewFile(new Request("https://api.test/x"), { id: "1", fileId: "8" }, ENABLED);
    assert.deepEqual([missing.status, missing.body.code], [404, "ADDITIONAL_WORK_REQUEST_NOT_FOUND"]);
  });
});

describe("additional works routes", () => {
  it("matches every additional-works route with typed params", () => {
    const cases = [
      ["GET", "/api/additional-works/catalog", "additionalWorksCatalog", {}],
      ["GET", "/api/additional-works/12/files/34", "additionalWorksFileView", { id: "12", fileId: "34" }],
      ["GET", "/api/technician/additional-works", "technicianAdditionalWorksList", {}],
      ["GET", "/api/technician/additional-works/12", "technicianAdditionalWorkGet", { id: "12" }],
      ["POST", "/api/technician/orders/99/additional-works", "technicianAdditionalWorkSubmit", { orderId: "99" }],
      ["POST", "/api/technician/additional-works/12/resubmit", "technicianAdditionalWorkResubmit", { id: "12" }],
      ["POST", "/api/technician/additional-works/12/files", "technicianAdditionalWorkFileUpload", { id: "12" }],
      ["GET", "/api/accounting/additional-works", "accountingAdditionalWorksList", {}],
      ["PUT", "/api/accounting/additional-works/catalog", "accountingAdditionalWorksCatalogSave", {}],
      ["GET", "/api/accounting/additional-works/12", "accountingAdditionalWorkGet", { id: "12" }],
      ["POST", "/api/accounting/additional-works/12/decision", "accountingAdditionalWorkDecision", { id: "12" }],
      ["POST", "/api/accounting/additional-works/12/void", "accountingAdditionalWorkVoid", { id: "12" }],
    ];
    for (const [method, path, id, params] of cases) {
      assert.deepEqual(matchRoute(path, method), { id, params }, `${method} ${path}`);
    }
    // Ids must be positive integers without leading zeros.
    assert.notEqual(matchRoute("/api/accounting/additional-works/0", "GET").id, "accountingAdditionalWorkGet");
    assert.notEqual(matchRoute("/api/accounting/additional-works/abc", "GET").id, "accountingAdditionalWorkGet");
    assert.notEqual(matchRoute("/api/technician/orders/01/additional-works", "POST").id, "technicianAdditionalWorkSubmit");
    assert.notEqual(matchRoute("/api/additional-works/1/files/0", "GET").id, "additionalWorksFileView");
  });

  it("forwards request, params, and env to the service", async () => {
    const calls = [];
    const additionalWorks = new Proxy({}, { get: (_target, name) => async (...args) => (calls.push([name, ...args]), name) });
    const handlers = createRouteHandlers({ additionalWorks });
    const request = new Request("https://api.test/x");
    const env = { name: "env" };
    assert.equal(await handlers.accountingAdditionalWorkDecision({ request, params: { id: "3" }, env }), "decide");
    assert.equal(await handlers.additionalWorksFileView({ request, params: { id: "3", fileId: "4" }, env }), "viewFile");
    assert.deepEqual(calls, [["decide", request, { id: "3" }, env], ["viewFile", request, { id: "3", fileId: "4" }, env]]);
  });
});

describe("cut-over to v2", () => {
  const CATALOG_ITEM = { code: "extra_point", labelAr: "نقطة", labelEn: "Point", unitAr: "نقطة", unitEn: "point", referenceUnitPrice: 10, maxQuantity: 5,
    requiresPhoto: false, sortOrder: 1, quantityKind: "integer", status: "active", reason: "" };
  const catalogRequest = () => jsonRequest("/api/accounting/additional-works/catalog", { expectedCatalogVersion: 1, items: [CATALOG_ITEM] }, { method: "PUT", key: null });
  // [role, handler, store method it must reach while the switch is off, request factory, params]
  const WRITES = [
    ["technician", "submit", "submit", () => jsonRequest("/api/technician/orders/41/additional-works", SUBMIT_BODY), { orderId: "41" }],
    ["technician", "resubmit", "resubmit", () => jsonRequest("/api/technician/additional-works/3/resubmit", { expectedVersion: 1, ...SUBMIT_BODY }), { id: "3" }],
    ["accountant", "decide", "decide", () => jsonRequest("/api/accounting/additional-works/3/decision", { expectedVersion: 1, action: "approve" }), { id: "3" }],
    ["admin", "void", "void", () => jsonRequest("/api/admin/additional-works/3/void", { expectedVersion: 1, reason: "x" }), { id: "3" }],
    ["technician", "uploadFile", "attachFile", () => uploadRequest(), { id: "5" }],
  ];

  it("refuses November writes once AW_V2_WRITES_ENABLED is on, but keeps catalog saves", async () => {
    const env = { ...ENABLED, AW_V2_WRITES_ENABLED: "true" };
    for (const [role, handler, , request, params] of WRITES) {
      const t = setup({ actor: ACTORS[role] });
      const res = await t.service[handler](request(), params, env);
      assert.deepEqual([res.status, res.body.code], [409, "ADDITIONAL_WORKS_LEGACY_READ_ONLY"], handler);
      assert.equal(t.calls.length, 0, `${handler} reached the store`);
    }
    const acc = setup({ actor: ACTORS.accountant });
    const saved = await acc.service.saveCatalog(catalogRequest(), {},
      { ADDITIONAL_WORKS_HTTP_ENABLED: "true", ADDITIONAL_WORKS_WRITES_ENABLED: "false", AW_V2_WRITES_ENABLED: "true" });
    assert.equal(saved.status, 200);
    assert.equal(acc.calls.filter(([name]) => name === "saveCatalog").length, 1);
    // Catalog save still needs one of the two switches.
    const closed = await setup({ actor: ACTORS.accountant }).service.saveCatalog(catalogRequest(), {},
      { ADDITIONAL_WORKS_HTTP_ENABLED: "true", ADDITIONAL_WORKS_WRITES_ENABLED: "false", AW_V2_WRITES_ENABLED: "false" });
    assert.deepEqual([closed.status, closed.body.code], [503, "ADDITIONAL_WORKS_WRITES_DISABLED"]);
    // Reads are never affected.
    const reader = setup({ actor: ACTORS.accountant });
    assert.equal((await reader.service.listAccounting(new Request("https://api.test/api/accounting/additional-works"), {}, env)).status, 200);
  });

  it("switch OFF (absent, false, or any non-'true' text): every legacy write behaves exactly as before", async () => {
    for (const off of [{}, { AW_V2_WRITES_ENABLED: "false" }, { AW_V2_WRITES_ENABLED: "" }, { AW_V2_WRITES_ENABLED: "TRUE" }, { AW_V2_WRITES_ENABLED: "1" }]) {
      for (const [role, handler, storeMethod, request, params] of [...WRITES, ["accountant", "saveCatalog", "saveCatalog", catalogRequest, {}]]) {
        const t = setup({ actor: ACTORS[role] });
        const res = await t.service[handler](request(), params, { ...ENABLED, ...off });
        assert.ok(res.status < 300, `${handler} ${JSON.stringify(off)} -> ${res.status} ${res.body?.code}`);
        assert.notEqual(res.body?.code, "ADDITIONAL_WORKS_LEGACY_READ_ONLY");
        assert.equal(t.calls.filter(([name]) => name === storeMethod).length, 1, `${handler} must reach the store`);
        // The pre-existing write gate is untouched.
        const gated = await setup({ actor: ACTORS[role] }).service[handler](request(), params, { ADDITIONAL_WORKS_HTTP_ENABLED: "true", ADDITIONAL_WORKS_WRITES_ENABLED: "false", ...off });
        assert.deepEqual([gated.status, gated.body.code], [503, "ADDITIONAL_WORKS_WRITES_DISABLED"], handler);
      }
    }
  });
});

describe("catalog installation items", () => {
  const base = { code: "install_split", labelAr: "تركيب سبليت", labelEn: "Split installation", unitAr: "وحدة", unitEn: "unit",
    referenceUnitPrice: 150, maxQuantity: 20, requiresPhoto: false, sortOrder: 1, quantityKind: "integer", status: "active", reason: "" };
  const normalize = (item) => normalizeCatalogBody({ expectedCatalogVersion: 1, items: [item] }).items[0];

  it("passes kind and acType of an installation item to the save RPC", async () => {
    const t = setup({ actor: ACTORS.accountant });
    const res = await t.service.saveCatalog(jsonRequest("/api/accounting/additional-works/catalog",
      { expectedCatalogVersion: 1, items: [{ ...base, kind: "installation", acType: " split " }] }, { method: "PUT", key: null }), {}, ENABLED);
    assert.equal(res.status, 200);
    const [, args] = t.calls.find(([name]) => name === "saveCatalog");
    assert.equal(args.items[0].kind, "installation");
    assert.equal(args.items[0].acType, "split");
  });

  it("defaults a new item to extra and leaves the stored kind of an update without kind to the database", () => {
    assert.equal(normalize(base).kind, "extra");
    assert.equal("acType" in normalize(base), false);
    const update = normalize({ ...base, id: 5 });
    assert.equal("kind" in update, false);
    assert.equal("acType" in update, false);
    assert.equal(normalize({ ...base, id: 5, kind: "extra", acType: null }).kind, "extra");
  });

  it("refuses an unknown kind, an installation item without an AC type, and an AC type on an extra", () => {
    for (const bad of [
      { kind: "repair" }, { kind: null }, { kind: "installation" }, { kind: "installation", acType: "  " },
      { kind: "installation", acType: "x".repeat(61) }, { kind: "installation", acType: 3 },
      { kind: "extra", acType: "split" }, { acType: "split" },
    ]) {
      assert.throws(() => normalize({ ...base, ...bad }), /CATALOG_ITEM_INVALID/, JSON.stringify(bad));
    }
  });

  it("returns kind and acType from the read", async () => {
    const items = [{ id: 1, kind: "installation", acType: "split" }];
    const t = setup({ actor: ACTORS.accountant, store: { readCatalog: async () => ({ catalogVersion: 2, items }) } });
    const res = await t.service.readCatalog(new Request("https://api.test/api/additional-works/catalog"), {}, ENABLED);
    assert.deepEqual(res.body.items, items);
  });
});
