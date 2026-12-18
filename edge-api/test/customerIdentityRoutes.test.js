// edge-api/test/customerIdentityRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true", DAFTRA_SYNC_ENABLED: "true",
  DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RAW = { id: 5, business_name: "Old", bn1: "399990000000113", bn2: "", address1: "", address2: "", city: "", postal_code: "", country_code: "" };
const IDENTITY = { legalName: "شركة [CHECK]", vatNumber: "399990000000113", crNumber: "7010000011",
  nationalAddress: { buildingNumber: "4416", street: "شارع 11", district: "الصناعية", city: "الدمام", postalCode: "32234", additionalNumber: "7590" } };
const READ = { account: { id: 3, kind: "company", version: 4, legalName: "Old", vatNumber: "399990000000113" }, state: "incomplete",
  sources: [{ linkId: 1, linkStatus: "linked", role: "primary", client: { daftraClientId: 5 } }], outbox: [] };

const setup = (role, { reply = () => READ, fetchImpl = async () => json({ data: { Client: RAW } }) } = {}) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => { calls.push([method, args]); return reply(method, args); } });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store, installation: store, daftra: store }), json, fetchImpl,
    systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null) });
  return { routes: service.identity, calls };
};
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": KEY } });
const get = () => new Request("https://api.test/x");
const body = async (res) => res.json();

test("identity routes resolve and are wired", () => {
  const base = "/api/accounting/customer-accounts/3/identity";
  assert.deepEqual(matchRoute(base, "GET"), { id: "financeCustomerIdentity", params: { id: "3" } });
  assert.deepEqual(matchRoute(`${base}/preview`, "POST"), { id: "financeCustomerIdentityPreview", params: { id: "3" } });
  assert.deepEqual(matchRoute(`${base}/approve`, "POST"), { id: "financeCustomerIdentityApprove", params: { id: "3" } });
  assert.deepEqual(matchRoute(`${base}/outbox/9/retry`, "POST"), { id: "financeCustomerIdentityRetry", params: { id: "3", outboxId: "9" } });
  assert.equal(matchRoute("/api/accounting/customer-accounts/0/identity", "GET").id, "notFound");
  const handlers = createRouteHandlers({ awV2: { identity: {} } });
  for (const name of ["financeCustomerIdentity", "financeCustomerIdentityPreview", "financeCustomerIdentityApprove", "financeCustomerIdentityRetry"]) {
    assert.equal(typeof handlers[name], "function", name);
  }
});

test("read: accountant and admin; technician 403 with no database call", async () => {
  for (const role of ["accountant", "admin"]) {
    const { routes } = setup(role);
    const res = await routes.read(get(), { id: "3" }, ON);
    assert.equal(res.status, 200);
    assert.equal((await body(res)).daftraConfigured, true);
  }
  const { routes, calls } = setup("technician");
  assert.equal((await routes.read(get(), { id: "3" }, ON)).status, 403);
  assert.deepEqual(calls, []);
});

test("preview returns field errors without calling Daftra", async () => {
  let fetched = 0;
  const { routes } = setup("accountant", { fetchImpl: async () => { fetched += 1; return json({}); } });
  const res = await routes.preview(post({ identity: { ...IDENTITY, crNumber: "12" }, daftraClientId: 5 }), { id: "3" }, ON);
  assert.equal(res.status, 200);
  assert.equal((await body(res)).fieldErrors.crNumber, "invalid");
  assert.equal(fetched, 0);
});

test("preview reads the live Daftra record and returns the diff and a token", async () => {
  const { routes } = setup("accountant");
  const out = await body(await routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON));
  assert.deepEqual(out.fieldErrors, {});
  assert.equal(out.daftra.before.business_name, "Old");
  assert.equal(out.daftra.after.business_name, "شركة [CHECK]");
  assert.ok(out.daftra.changes.some((c) => c.field === "bn2"));
  assert.match(out.daftra.previewToken, /^[0-9a-f]{64}$/);
  assert.ok(out.rentit.changes.some((c) => c.field === "legalName"));
});

test("preview refuses a Daftra record that is not this account's linked primary", async () => {
  const { routes } = setup("accountant");
  const res = await routes.preview(post({ identity: IDENTITY, daftraClientId: 99 }), { id: "3" }, ON);
  assert.equal(res.status, 409);
  assert.equal((await body(res)).code, "DAFTRA_NOT_LINKED");
});

test("approve re-reads Daftra and refuses when it changed since the preview", async () => {
  const preview = await body(await setup("accountant").routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON));
  const { routes, calls } = setup("accountant", { fetchImpl: async () => json({ data: { Client: { ...RAW, business_name: "Edited" } } }) });
  const res = await routes.approve(post({ identity: IDENTITY, daftraClientId: 5, duplicateDaftraClientIds: [], sourceKeys: ["zamil"],
    evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: preview.daftra.previewToken }), { id: "3" }, ON);
  assert.equal(res.status, 409);
  assert.equal((await body(res)).code, "DAFTRA_CHANGED_SINCE_PREVIEW");
  assert.ok(!calls.some(([m]) => m === "approveIdentity"));
});

test("approve sends the payload, the Daftra before and the idempotency key to one RPC", async () => {
  const preview = await body(await setup("accountant").routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON));
  const { routes, calls } = setup("accountant", { reply: (m) => (m === "approveIdentity" ? { ...READ, replayed: false } : READ) });
  const res = await routes.approve(post({ identity: IDENTITY, daftraClientId: 5, duplicateDaftraClientIds: [76], sourceKeys: ["zamil"],
    evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: preview.daftra.previewToken }), { id: "3" }, ON);
  assert.equal(res.status, 200);
  const [, args] = calls.find(([m]) => m === "approveIdentity");
  assert.equal(args.accountId, 3);
  assert.equal(args.expectedVersion, 4);
  assert.equal(args.idempotencyKey, KEY);
  assert.equal(args.actorUserId, 22);
  assert.equal(args.daftraBefore.business_name, "Old");
  assert.equal(args.payload.daftraPayload.bn2, "7010000011");
  assert.deepEqual(args.payload.duplicateDaftraClientIds, [76]);
  assert.match(args.fingerprint, /^[0-9a-f]{64}$/);
});

test("approve refuses invalid fields, a short reason and missing evidence before any call", async () => {
  for (const [patch, code] of [[{ identity: { ...IDENTITY, vatNumber: "1" } }, "FIN_IDENTITY_INVALID"], [{ reason: "x" }, "AW_REASON_REQUIRED"],
    [{ evidenceFileId: null }, "FIN_EVIDENCE_INVALID"]]) {
    const { routes, calls } = setup("accountant");
    const res = await routes.approve(post({ identity: IDENTITY, daftraClientId: null, sourceKeys: [], duplicateDaftraClientIds: [],
      evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: null, ...patch }), { id: "3" }, ON);
    assert.equal((await body(res)).code, code);
    assert.ok(!calls.some(([m]) => m === "approveIdentity"));
  }
});

test("writes are closed when FINANCE_WRITES_ENABLED is off; admin cannot approve", async () => {
  const { routes, calls } = setup("accountant");
  const res = await routes.approve(post({}), { id: "3" }, { ...ON, FINANCE_WRITES_ENABLED: "false" });
  assert.equal((await body(res)).code, "FINANCE_WRITES_DISABLED");
  assert.deepEqual(calls, []);
  assert.equal((await setup("admin").routes.approve(post({}), { id: "3" }, ON)).status, 403);
});

test("retry with acceptCurrentDaftra reads Daftra and passes the record as the new before", async () => {
  const { routes, calls } = setup("accountant", { reply: (m) => (m === "readIdentity"
    ? { ...READ, outbox: [{ id: 9, daftraClientId: 5, status: "needs_attention", version: 2 }] } : { id: 9, status: "queued" }) });
  const res = await routes.retry(post({ expectedVersion: 2, acceptCurrentDaftra: true }), { id: "3", outboxId: "9" }, ON);
  assert.equal(res.status, 200);
  const [, args] = calls.find(([m]) => m === "retryIdentityWrite");
  assert.equal(args.outboxId, 9);
  assert.equal(args.newBefore.business_name, "Old");
});

test("with DAFTRA_SYNC_ENABLED off, Daftra steps are refused without any Daftra or approve call; RentIT-only preview works", async () => {
  for (const sync of [undefined, "false"]) {
    const env = { ...ON, DAFTRA_SYNC_ENABLED: sync };
    let fetched = 0;
    const { routes, calls } = setup("accountant", { fetchImpl: async () => { fetched += 1; return json({ data: { Client: RAW } }); } });
    const pv = await routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, env);
    assert.equal(pv.status, 503);
    assert.equal((await body(pv)).code, "DAFTRA_DISABLED");
    const ap = await routes.approve(post({ identity: IDENTITY, daftraClientId: 5, duplicateDaftraClientIds: [], sourceKeys: [],
      evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: "x" }), { id: "3" }, env);
    assert.equal((await body(ap)).code, "DAFTRA_DISABLED");
    assert.equal(fetched, 0);
    assert.ok(!calls.some(([m]) => m === "approveIdentity"));
    assert.equal((await body(await routes.read(get(), { id: "3" }, env))).daftraConfigured, false);
    const local = await routes.preview(post({ identity: IDENTITY }), { id: "3" }, env);
    assert.equal(local.status, 200);
    assert.equal((await body(local)).daftra, null);
  }
});

test("a failing Daftra fetch is DAFTRA_UNREACHABLE 503 and a 404 is DAFTRA_CLIENT_GONE 409", async () => {
  const down = setup("accountant", { fetchImpl: async () => { throw new Error("network"); } });
  const r1 = await down.routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON);
  assert.equal(r1.status, 503);
  assert.equal((await body(r1)).code, "DAFTRA_UNREACHABLE");
  const gone = setup("accountant", { fetchImpl: async () => json({}, 404) });
  const r2 = await gone.routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON);
  assert.equal(r2.status, 409);
  assert.equal((await body(r2)).code, "DAFTRA_CLIENT_GONE");
});
