import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withCloudflareSupabase } from "../src/middleware/supabaseRequest.js";

const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  SUPABASE_SECRET_KEY: "sb_secret_test",
  SUPABASE_JWKS_URL: "https://example.supabase.co/auth/v1/.well-known/jwks.json",
};

describe("Cloudflare Supabase request handler", () => {
  it("provides scoped and admin clients alongside Worker bindings", async () => {
    const executionContext = { waitUntil() {} };
    const handler = withCloudflareSupabase(
      { auth: "none", cors: false },
      async (_request, ctx) => {
        assert.equal(typeof ctx.supabase.from, "function");
        assert.equal(typeof ctx.supabaseAdmin.from, "function");
        assert.equal(ctx.authMode, "none");
        assert.equal(ctx.env, env);
        assert.equal(ctx.executionContext, executionContext);
        return Response.json({ ok: true });
      }
    );

    const response = await handler(new Request("https://api.example.test/health"), env, executionContext);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  });

  it("returns a configuration error when SUPABASE_URL is missing", async () => {
    const handler = withCloudflareSupabase(
      { auth: "none", cors: false },
      async () => Response.json({ unreachable: true })
    );

    const response = await handler(new Request("https://api.example.test/health"), {
      SUPABASE_SECRET_KEY: "sb_secret_test",
    });

    assert.equal(response.status, 500);
    assert.equal((await response.json()).code, "MISSING_SUPABASE_URL");
  });
});
