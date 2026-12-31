import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerLinkManagement } from "../src/services/customerOrderAccess.js";
import { matchRoute } from "../src/routeMatcher.js";

const origin = "https://portal.example";
const env = { CUSTOMER_ORDER_ACCESS_ENABLED: "true", CORS_ALLOWED_ORIGINS: origin };
const body = { customerName: "Fixture", recipient: "+966501234567", confirmed: true, revision: "2bb08608-3f66-4b4a-8113-a51c98095305" };
const request = (payload, from = origin) => new Request(origin, { method: "POST",
  headers: { Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
const manager = (role, requestRpc) => createCustomerLinkManagement({
  requireRoles: async () => ({ sub: 5, role }), database: () => ({ requestRpc }),
});

test("issuer attests the beneficiary; only the digest goes to the RPC", async () => {
  let args;
  const handle = manager("customer_service", async (_, params) => { args = params; return { body: { revision: "1" } }; });
  const path = "/api/customer-service/orders/7/access-link";
  assert.equal(matchRoute(path, "POST").id, "staffCustomerLinkIssue");
  const response = await handle("issue", request(body), { id: "7" }, env);
  assert.equal(response.status, 201);
  const token = (await response.json()).path.split("#")[1];
  assert.match(token, /^[0-9a-f]{64}$/);
  const expected = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  assert.equal(args.p_digest, Buffer.from(expected).toString("hex"));
  assert.equal(args.p_actor, 5); assert.equal(args.p_order, 7);
});
test("unauthorized workspaces, cross-origin writes and absent attestation do not reach storage", async () => {
  const unavailable = () => assert.fail("unexpected RPC");
  for (const role of ["technician","operations_manager","customer","accountant"]) {
    assert.equal((await manager(role, unavailable)("read", new Request(origin), {id: "7"}, env)).status, 403);
  }
  const handle = manager("admin", unavailable);
  assert.equal((await handle("issue", request({...body, confirmed:false}), {id:"7"}, env)).status, 400);
  assert.equal((await handle("issue", request(body,"https://other.example"), {id:"7"}, env)).status, 403);
  assert.equal((await handle("issue", request(body), {id:"7"}, {})).status, 404);
});
