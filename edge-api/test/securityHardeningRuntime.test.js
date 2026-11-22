import assert from "node:assert/strict";
import { it } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (!process.env.RENTIT_SECURITY_RUNTIME_CHILD) {
  it("security boundaries through the actual Worker entry", () => {
    const loader = `export async function resolve(s,c,n){if(s==="cloudflare:email"||s==="cloudflare:workers")return{shortCircuit:true,url:"data:text/javascript,export class EmailMessage{};export class DurableObject{}"};return n(s,c)}`;
    const env = { ...process.env, RENTIT_SECURITY_RUNTIME_CHILD: "1" };
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, ["--experimental-loader", `data:text/javascript,${encodeURIComponent(loader)}`, "--test", fileURLToPath(import.meta.url)], {
      env, encoding: "utf8", timeout: 30000,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stdout + child.stderr);
    assert.match(child.stdout, /tests 3/);
  });
} else {
  const { default: worker } = await import("../src/index.js");
  const env = {
    SUPABASE_API_MODE: "production", DB_PROVIDER: "supabase", APP_ENABLED: "true",
    INTERNAL_PROXY_SECRET: "synthetic-proxy", JWT_SECRET: "synthetic-jwt",
    SUPABASE_URL: "https://synthetic.supabase.test", SUPABASE_SECRET_KEY: "sb_secret_synthetic",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic",
  };
  it("trusted frontend gateway alone cannot read the operations summary", async () => {
    const original = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = async () => { fetches++; throw Error("No backend access is allowed"); };
    try {
      const response = await worker.fetch(new Request("https://api.example.test/api/operations/summary", {
        headers: { "x-tarkeeb-pro-proxy-secret": "synthetic-proxy" },
      }), env, { waitUntil() {} });
      assert.equal(response.status, 401);
      assert.equal("summary" in await response.json(), false);
      assert.equal(fetches, 0);
    } finally { globalThis.fetch = original; }
  });
  it("rotating technician bearer requests are blocked before backend authentication", async () => {
    const original = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = async () => { fetches++; throw Error("Must not reach Supabase"); };
    try {
      for (const token of ["random-one", "random-two"]) {
        const response = await worker.fetch(new Request("https://api.example.test/api/technician/orders", {
          headers: { Authorization: `Bearer ${token}`, "CF-Connecting-IP": "203.0.113.8" },
        }), { ...env, SECURITY_IP_RATE_LIMITER: { limit: async () => ({ success: false }) } }, { waitUntil() {} });
        assert.equal(response.status, 429);
        assert.equal(response.headers.get("retry-after"), "60");
      }
      assert.equal(fetches, 0);
    } finally { globalThis.fetch = original; }
  });
  it("public desktop app status is throttled before creating device KV entries", async () => {
    const writes = [];
    const response = await worker.fetch(new Request("https://api.example.test/app-status?app=test&device_id=synthetic"), {
      ...env,
      SECURITY_IP_RATE_LIMITER: { limit: async () => ({ success: false }) },
      LICENSE_KV: { get: async () => null, put: async key => { writes.push(key); } },
    }, { waitUntil() {} });
    assert.equal(response.status, 429);
    // Recording the rejection itself is allowed; creating a device is not.
    assert.equal(writes.some(key => /synthetic|device/i.test(key)), false);
  });
}
