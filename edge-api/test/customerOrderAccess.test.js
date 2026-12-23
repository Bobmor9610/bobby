import { test } from "node:test";
import assert from "node:assert/strict";
import { createCustomerOrderAccess } from "../src/services/customerOrderAccess.js";
import { matchRoute } from "../src/routeMatcher.js";

const origin = "https://portal.example";
const env = {
  CUSTOMER_ORDER_ACCESS_ENABLED: "true", CUSTOMER_ORDER_ACCESS_SECRET: "a".repeat(32),
  CORS_ALLOWED_ORIGINS: origin, WHATSAPP_ACCESS_TOKEN: "fixture",
  WHATSAPP_PHONE_NUMBER_ID: "fixture", WHATSAPP_ACCESS_CODE_TEMPLATE_NAME: "fixture",
};
const post = (body, from = origin) => new Request(origin, { method: "POST",
  headers: { Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("order access challenge, proof and scoped cookie use backend-selected destination and opaque digests", async () => {
  const calls = [];
  let delivered;
  const handler = createCustomerOrderAccess({
    database: () => ({ requestRpc: async (name, params) => {
      calls.push({ name, params });
      if (name === "start_customer_order_challenge") return { body: "+966500000000" };
      if (name === "verify_customer_order_challenge") return { body: params.p_digest === calls[0].params.p_digest };
      return { body: "SO-TEST" };
    } }),
    send: async (_settings, recipient, code) => { delivered = { recipient, code }; },
  });
  const link = "b".repeat(64);
  const start = await handler("start", post({ link, recipient: "+10000000001" }), env);
  assert.equal(start.status, 202);
  const { challengeId } = await start.json();
  assert.equal(challengeId, calls[0].params.p_id);
  assert.equal(delivered.recipient, "+966500000000");
  assert.notEqual(calls[0].params.p_link, link);
  assert.match(calls[0].params.p_digest, /^[0-9a-f]{64}$/);
  const verify = await handler("verify", post({ challengeId, code: delivered.code }), env);
  assert.equal(verify.status, 200);
  const cookie = verify.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
  const request = new Request(origin, { headers: { cookie: cookie.split(";")[0] } });
  assert.deepEqual(await (await handler("session", request, env)).json(), { reference: "SO-TEST" });
  assert.equal(calls[1].params.p_session, calls[2].params.p_session);
  assert.ok(!cookie.includes(calls[1].params.p_session));
});

test("disabled, untrusted origin, oversized body and absent session fail before database access", async () => {
  const handler = createCustomerOrderAccess({ database: () => assert.fail("unexpected database access") });
  assert.equal((await handler("start", post({}), {})).status, 404);
  assert.equal((await handler("start", post({}, "https://other.example"), env)).status, 403);
  assert.equal((await handler("start", post({ padding: "x".repeat(2048) }), env)).status, 400);
  assert.equal((await handler("session", new Request(origin), env)).status, 401);
});

test("an unknown link returns the generic challenge response without contacting the provider", async () => {
  const handler = createCustomerOrderAccess({ database: () => ({ requestRpc: async () => ({ body: null }) }),
    send: () => assert.fail("unexpected delivery") });
  const result = await handler("start", post({ link: "b".repeat(64) }), env);
  assert.equal(result.status, 202);
  assert.deepEqual(Object.keys(await result.json()), ["challengeId"]);
  assert.ok(matchRoute("/api/customer/access/challenges", "POST"));
});
