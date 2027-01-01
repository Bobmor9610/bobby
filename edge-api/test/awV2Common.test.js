// edge-api/test/awV2Common.test.js
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { AwV2Error, STATUS_BY_CODE, canonicalJson, commandFingerprint, createAwRuntime, databaseErrorCode, moneyText, quantityText, statusForCode } from "../src/services/awV2Common.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const requireRolesFor = (actor) => async (_r, _e, roles) => (roles.includes(actor.role)
  || (actor.role === "admin" && roles.some((r) => ["admin", "operations_manager"].includes(r))) ? actor : null);
const runtime = (actor, stores = {}) => createAwRuntime({
  getDatabase: () => ({ awV2: stores.awV2 || {}, finance: stores.finance || {} }), requireRoles: requireRolesFor(actor), json,
  systemAuthority: { isSystemOwner: async (_env, id) => String(id) === "99" },
});
const post = (body, headers = {}) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab", ...headers } });

test("money must be a two-decimal string; JSON numbers are refused", () => {
  assert.equal(moneyText("115.00"), "115.00");
  for (const bad of [115, "115", "115.0", "-1.00"]) assert.throws(() => moneyText(bad), (e) => e.code === "AW_MONEY_FORMAT_INVALID" && e.status === 400);
  assert.equal(quantityText("7"), "7");
  assert.throws(() => quantityText(7), (e) => e.code === "AW_QUANTITY_INVALID");
});

test("flags gate every area and writes", async () => {
  const rt = runtime({ sub: "22", role: "accountant" });
  const handler = rt.read({ area: "finance", roles: ["accountant"], call: async () => ({ ok: true }) });
  assert.equal((await handler(new Request("https://api.test/x"), {}, {})).status, 503);
  const body = await (await handler(new Request("https://api.test/x"), {}, {})).json();
  assert.equal(body.code, "FINANCE_DISABLED");
  const write = rt.command({ area: "aw", roles: ["accountant"], store: "awV2", method: "x", command: "aw_x", normalize: () => ({}) });
  const res = await write(post({}), {}, { ...ON, AW_V2_WRITES_ENABLED: "false" });
  assert.equal((await res.json()).code, "AW_V2_WRITES_DISABLED");
});

test("admin is refused on accountant-only commands even though requireRoles lets admin through operations routes", async () => {
  const rt = runtime({ sub: "33", role: "admin" });
  const write = rt.command({ area: "aw", roles: ["accountant"], store: "awV2", method: "x", command: "aw_x", normalize: () => ({}) });
  assert.equal((await write(post({}), {}, ON)).status, 403);
});

test("commands send idempotency key, fingerprint and actor; replays return 200 and creates return 201", async () => {
  const calls = [];
  const rt = runtime({ sub: "11", role: "technician" }, { awV2: { submit: async (args) => (calls.push(args), { id: 1, replayed: false }) } });
  const handler = rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_submit_request",
    creates: true, normalize: (body) => ({ buyerKind: body.buyerKind }) });
  const res = await handler(post({ buyerKind: "individual" }), {}, ON);
  assert.equal(res.status, 201);
  assert.equal(calls[0].idempotencyKey, "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab");
  assert.match(calls[0].fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(calls[0].fingerprint, await commandFingerprint("aw_submit_request", { buyerKind: "individual" }));
  assert.equal(calls[0].actorUserId, 11);
  const missingKey = await handler(new Request("https://api.test/x", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), {}, ON);
  assert.equal((await missingKey.json()).code, "AW_IDEMPOTENCY_INVALID");
});

test("bodies over 16 KiB are refused with 413", async () => {
  const rt = runtime({ sub: "11", role: "technician" });
  const handler = rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_submit_request", normalize: (b) => b });
  const res = await handler(post({ pad: "x".repeat(17 * 1024) }), {}, ON);
  assert.equal(res.status, 413);
});

test("database codes map to HTTP; unknown failures are 503 for a safe retry", async () => {
  assert.equal(databaseErrorCode(new Error('{"message":"AW_AMOUNT_MISMATCH"}')), "AW_AMOUNT_MISMATCH");
  assert.equal(STATUS_BY_CODE.AW_AMOUNT_MISMATCH, 422);
  assert.equal(STATUS_BY_CODE.AW_COLLECTION_BLOCKED_PENDING_DECISION, 409);
  assert.equal(STATUS_BY_CODE.AW_QUANTITY_ALREADY_CORRECTED, 409);
  const rt = runtime({ sub: "11", role: "technician" }, { awV2: { submit: async () => { throw new Error("socket hang up"); } } });
  const handler = rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_submit_request", normalize: () => ({}) });
  const res = await handler(post({}), {}, ON);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "AW_V2_UNAVAILABLE");
  assert.ok(new AwV2Error("X", 400) instanceof Error);
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
});

const dbError = (message, code) => Object.assign(new Error(message), code ? { code } : {});
const failing = (error) => {
  const rt = runtime({ sub: "11", role: "technician" }, { awV2: { submit: async () => { throw error; }, list: async () => { throw error; } } });
  return {
    command: rt.command({ area: "aw", roles: ["technician"], store: "awV2", method: "submit", command: "aw_x", normalize: () => ({}) }),
    read: rt.read({ area: "aw", roles: ["technician"], call: (a) => a.awV2.list() }),
  };
};
const run = async (error) => {
  const { command, read } = failing(error);
  const quiet = console.error; console.error = () => {};
  try {
    const c = await command(post({}), {}, ON); const r = await read(new Request("https://api.test/x"), {}, ON);
    return [[c.status, (await c.json()).code], [r.status, (await r.json()).code]];
  } finally { console.error = quiet; }
};

test("failure(): lock timeout, deadlock and serialization failure are 409 AW_REQUEST_BUSY on commands and reads", async () => {
  for (const sqlstate of ["55P03", "40P01", "40001"]) {
    for (const outcome of await run(dbError("Supabase rpc failed: canceling statement", sqlstate))) assert.deepEqual(outcome, [409, "AW_REQUEST_BUSY"], sqlstate);
  }
});

test("failure(): AW_/FIN_ code wins over SQLSTATE; unmapped PT409 code is 409, unmapped P0001 code is 400", async () => {
  for (const outcome of await run(dbError("rpc failed: AW_FUTURE_STATE_CODE", "PT409"))) assert.deepEqual(outcome, [409, "AW_FUTURE_STATE_CODE"]);
  for (const outcome of await run(dbError("rpc failed: AW_FUTURE_VALIDATION", "P0001"))) assert.deepEqual(outcome, [400, "AW_FUTURE_VALIDATION"]);
  for (const outcome of await run(dbError("rpc failed: AW_AMOUNT_MISMATCH", "P0001"))) assert.deepEqual(outcome, [422, "AW_AMOUNT_MISMATCH"]);
  assert.equal(statusForCode("AW_FUTURE_STATE_CODE", "PT409"), 409);
  assert.equal(statusForCode("AW_FUTURE_VALIDATION", "P0001"), 400);
});

test("failure(): PT409 without a code and unique/foreign-key violations are 409 AW_CONFLICT", async () => {
  for (const sqlstate of ["PT409", "23505", "23503"]) {
    for (const outcome of await run(dbError("duplicate key value violates something", sqlstate))) assert.deepEqual(outcome, [409, "AW_CONFLICT"], sqlstate);
  }
});

test("failure(): anything else is 503 AW_V2_UNAVAILABLE and leaks no internals", async () => {
  const { command } = failing(dbError("connect ECONNRESET db.internal:5432 password=hunter2", "08006"));
  const quiet = console.error; console.error = () => {};
  const res = await command(post({}), {}, ON); console.error = quiet;
  assert.equal(res.status, 503);
  const text = JSON.stringify(await res.json());
  assert.match(text, /AW_V2_UNAVAILABLE/);
  assert.doesNotMatch(text, /hunter2|ECONNRESET|5432/);
});

test("failure(): a code echoed by a non-raise SQLSTATE cannot choose the response", async () => {
  for (const outcome of await run(dbError('invalid input syntax for type bigint: "AW_REQUEST_BUSY"', "22P02"))) assert.deepEqual(outcome, [400, "AW_PAYLOAD_INVALID"]);
  for (const outcome of await run(dbError('duplicate key "AW_REQUEST_BUSY"', "23505"))) assert.deepEqual(outcome, [409, "AW_CONFLICT"]);
});

test("failure(): FIN_SETTINGS_MISSING is a logged 503", async () => {
  for (const outcome of await run(dbError("rpc failed: FIN_SETTINGS_MISSING", "P0001"))) assert.deepEqual(outcome, [503, "FIN_SETTINGS_MISSING"]);
});

test("failure(): guard-trigger messages without a code stay 503", async () => {
  for (const outcome of await run(dbError("aw_requests version must advance by exactly one", "P0001"))) assert.deepEqual(outcome, [503, "AW_V2_UNAVAILABLE"]);
});

// Static drift guard: every code the PR 2 SQL raises must map to a sensible status.
const migrationsDir = new URL("../../supabase/migrations/", import.meta.url);
const sqlCodes = { PT409: new Set(), P0001: new Set() };
for (const file of (await readdir(migrationsDir)).filter((name) => /^20261209.*\.sql$/.test(name))) {
  const sql = await readFile(new URL(file, migrationsDir), "utf8");
  for (const m of sql.matchAll(/raise exception '((?:AW|FIN)_[A-Z0-9_]+)'\s+using errcode = '(PT409|P0001)'/g)) sqlCodes[m[2]].add(m[1]);
}
// P0001 codes that are deliberately 409 (server state, retry cannot help). Keep this list explicit.
const P0001_ALLOWED_409 = new Set([]);
// P0001 codes that are operator misconfiguration: a logged 503, not a client error.
const P0001_ALLOWED_503 = new Set(["FIN_SETTINGS_MISSING"]);

test("static: the SQL migrations raise codes (guards the parser itself)", () => {
  assert.ok(sqlCodes.PT409.size >= 50, `PT409 codes found: ${sqlCodes.PT409.size}`);
  assert.ok(sqlCodes.P0001.size >= 45, `P0001 codes found: ${sqlCodes.P0001.size}`);
});

test("static: every PT409 code in 20261209*.sql maps to 409 explicitly", () => {
  for (const code of sqlCodes.PT409) assert.equal(STATUS_BY_CODE[code], 409, code);
});

test("static: every P0001 code maps to a 4xx other than 409 (or is on the explicit allow-list)", () => {
  for (const code of sqlCodes.P0001) {
    const status = statusForCode(code, "P0001");
    if (P0001_ALLOWED_503.has(code)) { assert.equal(status, 503, code); continue; }
    assert.ok(status >= 400 && status < 500, `${code} -> ${status}`);
    if (!P0001_ALLOWED_409.has(code)) assert.notEqual(status, 409, code);
  }
  for (const code of [...P0001_ALLOWED_409, ...P0001_ALLOWED_503]) assert.ok(sqlCodes.P0001.has(code), `${code} is no longer raised; drop it from the allow-list`);
});

test("static: renamed and Worker-only codes", () => {
  assert.equal(STATUS_BY_CODE.FIN_CUSTOMER_ACCOUNT_EXISTS, 409);
  assert.equal(STATUS_BY_CODE.FIN_ACCOUNT_DUPLICATE, undefined);
  assert.equal(STATUS_BY_CODE.AW_EXPORT_LIMIT, 413);
  assert.equal(STATUS_BY_CODE.FIN_SUPPLIER_PROFILE_REQUIRED, 409);
  assert.equal(STATUS_BY_CODE.FIN_SETTINGS_MISSING, 503);
});

test("failure(): data exceptions (class 22) and check violations are 400 AW_PAYLOAD_INVALID, never a retryable 503, and never trust message text", async () => {
  for (const sqlstate of ["22007", "22008", "22P02", "22003", "23514"]) {
    for (const outcome of await run(dbError('date/time field value out of range: "2026-02-31" AW_REQUEST_BUSY FIN_OWNER_REQUIRED', sqlstate))) assert.deepEqual(outcome, [400, "AW_PAYLOAD_INVALID"], sqlstate);
  }
  // P0001 still decides by the code it raised.
  for (const outcome of await run(dbError("rpc failed: AW_AMOUNT_MISMATCH", "P0001"))) assert.deepEqual(outcome, [422, "AW_AMOUNT_MISMATCH"]);
});

test("isoDate accepts real calendar dates only", async () => {
  const { isoDate } = await import("../src/services/awV2Common.js");
  for (const ok of ["2026-02-28", "2028-02-29", "2026-12-31"]) assert.equal(isoDate(ok), ok);
  for (const bad of ["2026-02-31", "2026-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026-1-01", 20261209, null]) assert.throws(() => isoDate(bad), (e) => e.status === 400, String(bad));
  assert.equal(isoDate(undefined, { required: false }), null);
});

test("installation area needs the AW, finance and installation switches; writes need finance writes", async () => {
  const actor = { sub: "5", role: "accountant" };
  const rt = createAwRuntime({ getDatabase: () => ({ awV2: {}, finance: {}, installation: { marker: 1 } }), requireRoles: requireRolesFor(actor), json });
  const base = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", INSTALLATION_HTTP_ENABLED: "true" };
  for (const off of Object.keys(base)) {
    await assert.rejects(rt.access(new Request("https://t/x"), { ...base, [off]: "false" }, { area: "installation", roles: ["accountant"] }),
      (e) => e.code === "INSTALLATION_DISABLED" && e.status === 503, off);
  }
  const a = await rt.access(new Request("https://t/x"), base, { area: "installation", roles: ["accountant"] });
  assert.equal(a.installation.marker, 1);
  await assert.rejects(rt.access(new Request("https://t/x"), base, { area: "installation", roles: ["accountant"], write: true }),
    (e) => e.code === "FINANCE_WRITES_DISABLED" && e.status === 503);
  await assert.rejects(createAwRuntime({ getDatabase: () => ({ awV2: {}, finance: {} }), requireRoles: requireRolesFor(actor), json })
    .access(new Request("https://t/x"), base, { area: "installation", roles: ["accountant"] }), (e) => e.code === "AW_V2_UNAVAILABLE");
});

test("INST_ codes from SQL pass through with their status", async () => {
  const rt = runtime({ sub: "5", role: "accountant" });
  const send = async (error) => { const res = rt.failure(error, new Request("https://t/x"), {}); return [res.status, (await res.json()).code]; };
  assert.deepEqual(await send({ code: "PT409", message: "INST_VERSION_CONFLICT" }), [409, "INST_VERSION_CONFLICT"]);
  assert.deepEqual(await send({ code: "P0001", message: "INST_PAYLOAD_INVALID" }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send({ code: "P0001", message: "INST_STATEMENT_NOT_FOUND" }), [404, "INST_STATEMENT_NOT_FOUND"]);
  assert.equal(databaseErrorCode({ message: "INST_RULE_DUPLICATE" }), "INST_RULE_DUPLICATE");
  assert.equal(statusForCode("INSTALLATION_DISABLED"), 503);
  assert.equal(statusForCode("INST_STATEMENT_TOO_LARGE"), 413);
});

test("AW_ITEM_NOT_ALLOWED (an installation item as an extra) is a 422", async () => {
  assert.equal(STATUS_BY_CODE.AW_ITEM_NOT_ALLOWED, 422);
  for (const outcome of await run(dbError("Supabase rpc failed: AW_ITEM_NOT_ALLOWED", "P0001"))) assert.deepEqual(outcome, [422, "AW_ITEM_NOT_ALLOWED"]);
});
