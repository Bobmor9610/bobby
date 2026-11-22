import assert from "node:assert/strict";
import { it } from "node:test";
import { enforceSecurityRateLimit } from "../src/modules/securityGateway.js";
import { createOperationsReadService } from "../src/services/operationsReadService.js";

function boundedLimiter(limit) {
  const counts = new Map();
  return { counts, async limit({ key }) {
    const next = (counts.get(key) || 0) + 1;
    counts.set(key, next);
    return { success: next <= limit };
  } };
}

it("rotating unverified credentials cannot rotate the shared IP admission budget", async () => {
  const ip = boundedLimiter(2);
  const actor = boundedLimiter(100);
  const env = { SECURITY_IP_RATE_LIMITER: ip, TECHNICIAN_RATE_LIMITER: actor };
  for (let i = 0; i < 3; i++) {
    const request = new Request("https://api.example.test/api/technician/orders", {
      headers: { "CF-Connecting-IP": "203.0.113.9", Authorization: `Bearer invented-${i}` },
    });
    const result = await enforceSecurityRateLimit(request, env);
    assert.equal(result.allowed, i < 2);
  }
  assert.equal(ip.counts.size, 1);
  assert.equal(actor.counts.size, 2, "blocked traffic must stop before credential work");
});

it("switching API families or forging forwarded headers does not reset IP admission", async () => {
  const ip = boundedLimiter(2);
  const env = { SECURITY_IP_RATE_LIMITER: ip };
  for (const [i, path] of ["/api/orders", "/api/projects", "/api/technician/orders"].entries()) {
    const result = await enforceSecurityRateLimit(new Request(`https://api.example.test${path}`, {
      headers: { "CF-Connecting-IP": "203.0.113.9", "X-Forwarded-For": `198.51.100.${i}`, "X-Technician-App-Key": `fake-${i}` },
    }), env);
    assert.equal(result.allowed, i < 2);
  }
  assert.equal(ip.counts.size, 1);
});

it("separate source IPs retain separate admission budgets", async () => {
  const limiter = boundedLimiter(1);
  for (const ip of ["203.0.113.8", "203.0.113.9"]) {
    assert.equal((await enforceSecurityRateLimit(new Request("https://api.example.test/api/orders", {
      headers: { "CF-Connecting-IP": ip },
    }), { SECURITY_IP_RATE_LIMITER: limiter })).allowed, true);
  }
  assert.equal(limiter.counts.size, 2);
});

it("KV admission fallback also ignores rotating tokens", async () => {
  const data = new Map();
  const kv = { get: async key => data.get(key), put: async (key, value) => data.set(key, value) };
  const env = { LICENSE_KV: kv, RATE_LIMIT_IP: "2" };
  for (let i = 0; i < 3; i++) {
    const result = await enforceSecurityRateLimit(new Request("https://api.example.test/api/orders", {
      headers: { "CF-Connecting-IP": "203.0.113.9", Authorization: `Bearer fake-${i}` },
    }), env);
    assert.equal(result.allowed, i < 2);
  }
});

for (const role of [null, "technician", "customer", "excel_uploader", "customer_service", "accountant"]) {
  it(`operations summary rejects ${role || "anonymous"} before reading business data`, async () => {
    let reads = 0;
    const service = createOperationsReadService({
      json: (body, status) => ({ body, status }),
      requireRoles: async (_req, _env, roles) => role && roles.includes(role) ? { role } : null,
      readActiveUser: async () => role ? { role } : null,
      getDatabase: () => { reads++; throw new Error("must not access data"); },
    });
    const response = await service.getOperationsSummary(new Request("https://api.example.test/api/operations/summary"), {});
    assert.equal(response.status, role ? 403 : 401);
    assert.equal("summary" in response.body, false);
    assert.equal(reads, 0);
  });
}

for (const role of ["admin", "operations_manager"]) {
  it(`operations summary preserves authorized ${role} response`, async () => {
    const service = createOperationsReadService({
      json: (body, status) => ({ body, status }),
      requireRoles: async (_req, _env, roles) => roles.includes(role) ? { role } : null,
      getDatabase: () => ({ operations: { getOperationsSummaryRow: async () => ({ total_orders: 12, total_devices: 20 }) } }),
    });
    const result = await service.getOperationsSummary(new Request("https://api.example.test/api/operations/summary"), {});
    assert.equal(result.status, 200);
    assert.equal(result.body.summary.totalOrders, 12);
    assert.equal(result.body.summary.totalDevices, 20);
  });
}
