// edge-api/test/daftraClients.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { DaftraError, daftraConfig, fetchClientsPage, getClient, isRetryableDaftraError, normalizeDaftraClient, putClient } from "../src/services/daftraClients.js";

const ENV = { DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("daftraConfig needs a safe subdomain and a key", () => {
  assert.deepEqual(daftraConfig(ENV), { subdomain: "trkeebpro", apiKey: "test-key-not-real" });
  assert.equal(daftraConfig({ DAFTRA_SUBDOMAIN: "trkeebpro" }), null);
  assert.equal(daftraConfig({ DAFTRA_API_KEY: "k" }), null);
  assert.equal(daftraConfig({ DAFTRA_SUBDOMAIN: "evil.com/x", DAFTRA_API_KEY: "k" }), null);
  assert.equal(daftraConfig({ DAFTRA_SUBDOMAIN: "a.b", DAFTRA_API_KEY: "k" }), null);
  assert.equal(daftraConfig(undefined), null);
});

test("normalizeDaftraClient keeps identity fields only and validates VAT and CR", () => {
  const row = normalizeDaftraClient({ Client: {
    id: "42", client_number: "000042", type: "3", business_name: "  شركة   الزامل ", first_name: "", last_name: "",
    bn1: "٣٠٠٤٦٥٧٨٤٦١٠٠٠٣", bn2: "1010-123456", address1: "طريق الملك فهد", city: "الرياض", country_code: "sa",
    email: "x@example.test", phone1: "0500000000", notes: "secret", modified: "2026-12-17 09:30:00",
  } });
  assert.deepEqual(row, {
    id: 42, clientNumber: "000042", type: 3, businessName: "شركة الزامل", personName: "",
    vatNumber: "300465784610003", crNumber: "1010123456",
    address: { line1: "طريق الملك فهد", city: "الرياض", country: "SA" }, modifiedAt: "2026-12-17T06:30:00.000Z",
  });
  assert.equal(JSON.stringify(row).includes("0500000000"), false);
  assert.equal(JSON.stringify(row).includes("secret"), false);
});

test("normalizeDaftraClient drops invalid numbers and unknown types, and refuses a missing id", () => {
  const row = normalizeDaftraClient({ id: 7, type: 9, first_name: "Ali", last_name: "Saleh", bn1: "123", bn2: "12345", modified: "bad" });
  assert.equal(row.type, 0);
  assert.equal(row.personName, "Ali Saleh");
  assert.equal(row.vatNumber, null);
  assert.equal(row.crNumber, null);
  assert.equal(row.modifiedAt, null);
  assert.deepEqual(row.address, {});
  assert.equal(normalizeDaftraClient({ Client: { id: "x" } }), null);
  assert.equal(normalizeDaftraClient({ Client: { id: -1 } }), null);
  assert.equal(normalizeDaftraClient(null), null);
  assert.equal(normalizeDaftraClient({ id: 1, type: 2 }).type, 2);
});

test("fetchClientsPage sends one GET with the apikey header and reads pagination", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, key: init.headers.apikey, body: init.body });
    return json({ data: [{ Client: { id: 1, type: 3 } }, { Client: { id: "bad" } }], pagination: { page: 2, page_count: 2 } });
  };
  const result = await fetchClientsPage({ env: ENV, page: 2, limit: 100, fetchImpl });
  assert.deepEqual(seen, [{ url: "https://trkeebpro.daftra.com/api2/clients.json?page=2&limit=100", method: "GET", key: "test-key-not-real", body: undefined }]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.received, 2);
  assert.equal(result.last, true);
  const more = await fetchClientsPage({ env: ENV, page: 1, limit: 100, fetchImpl: async () => json({ data: [], pagination: { page_count: 3 } }) });
  assert.equal(more.last, false);
  const noPagination = await fetchClientsPage({ env: ENV, page: 1, limit: 2, fetchImpl: async () => json({ data: [{ id: 1 }] }) });
  assert.equal(noPagination.last, true);
});

test("fetchClientsPage maps every failure to a DaftraError code and never echoes the key", async () => {
  const codeOf = async (fetchImpl, env = ENV) => {
    try { await fetchClientsPage({ env, page: 1, fetchImpl }); } catch (error) {
      assert.ok(error instanceof DaftraError);
      assert.equal(String(error.message).includes("test-key-not-real"), false);
      return error.code;
    }
    return "none";
  };
  assert.equal(await codeOf(async () => json({}), {}), "DAFTRA_NOT_CONFIGURED");
  assert.equal(await codeOf(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }), "DAFTRA_TIMEOUT");
  assert.equal(await codeOf(async () => { throw new TypeError("fetch failed"); }), "DAFTRA_NETWORK");
  assert.equal(await codeOf(async () => json({ message: "no" }, 401)), "DAFTRA_HTTP_401");
  assert.equal(await codeOf(async () => new Response("<html>", { status: 200 })), "DAFTRA_RESPONSE_INVALID");
  assert.equal(await codeOf(async () => json({ data: "x" })), "DAFTRA_RESPONSE_INVALID");
});

test("getClient reads one client with GET and maps 404 to DAFTRA_CLIENT_GONE", async () => {
  const seen = [];
  const raw = await getClient({ env: ENV, id: 5, fetchImpl: async (url, init) => { seen.push([url, init.method, init.headers.apikey]);
    return json({ data: { Client: { id: 5, business_name: "A" } } }); } });
  assert.deepEqual(seen, [["https://trkeebpro.daftra.com/api2/clients/5.json", "GET", "test-key-not-real"]]);
  assert.equal(raw.business_name, "A");
  await assert.rejects(getClient({ env: ENV, id: 5, fetchImpl: async () => json({}, 404) }), { code: "DAFTRA_CLIENT_GONE" });
  await assert.rejects(getClient({ env: ENV, id: 0, fetchImpl: async () => json({}) }), { code: "DAFTRA_CLIENT_ID_INVALID" });
});

test("putClient sends one PUT with the JSON body; 4xx keeps a short detail without the key", async () => {
  let sent;
  await putClient({ env: ENV, id: 5, body: { Client: { business_name: "B" } }, fetchImpl: async (url, init) => { sent = [url, init.method, init.body]; return json({ result: "successful" }); } });
  assert.deepEqual(sent, ["https://trkeebpro.daftra.com/api2/clients/5.json", "PUT", JSON.stringify({ Client: { business_name: "B" } })]);
  const error = await putClient({ env: ENV, id: 5, body: {}, fetchImpl: async () => json({ message: "bn1 is invalid test-key-not-real" }, 422) }).catch((e) => e);
  assert.equal(error.code, "DAFTRA_HTTP_422");
  assert.ok(error.detail.includes("bn1 is invalid"));
  assert.ok(!error.detail.includes("test-key-not-real"));
  assert.equal(isRetryableDaftraError(error), false);
  for (const code of ["DAFTRA_TIMEOUT", "DAFTRA_NETWORK", "DAFTRA_HTTP_429", "DAFTRA_HTTP_503", "DAFTRA_RESPONSE_INVALID"]) {
    assert.equal(isRetryableDaftraError({ code }), true, code);
  }
});
