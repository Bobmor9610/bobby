import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { createD1DatabaseAdapter } from "../src/services/d1.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("system authority database adapters", () => {
  it("reads one active system-owner grant through the bounded Supabase table query", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      requests.push(new URL(String(input)));
      return Response.json([{ id: 7, user_id: 52, authority: "system_owner", granted_at: "2026-08-29T00:00:00Z" }]);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const grant = await adapter.systemAuthority.getActiveGrantForUser(52, "system_owner");

    assert.deepEqual(grant, { id: 7, user_id: 52, authority: "system_owner", granted_at: "2026-08-29T00:00:00Z" });
    assert.equal(requests.length, 1);
    assert.equal(
      `${requests[0].pathname}?${requests[0].searchParams.toString()}`,
      "/rest/v1/system_authority_grants?select=id%2Cuser_id%2Cauthority%2Cgranted_at&user_id=eq.52&authority=eq.system_owner&revoked_at=is.null&limit=1"
    );
  });

  it("reads one active system-owner grant through a parameterized D1 query", async () => {
    const statements = [];
    const db = {
      prepare(sql) {
        const statement = {
          sql,
          bindings: [],
          bind(...bindings) {
            statement.bindings = bindings;
            return statement;
          },
          async first() {
            statements.push({ sql: statement.sql, bindings: statement.bindings });
            return { id: 7, user_id: 52, authority: "system_owner", granted_at: "2026-08-29T00:00:00Z" };
          },
        };
        return statement;
      },
    };
    const adapter = createD1DatabaseAdapter({ DB: db });

    const grant = await adapter.systemAuthority.getActiveGrantForUser(52, "system_owner");

    assert.equal(grant.id, 7);
    assert.equal(statements.length, 1);
    assert.match(statements[0].sql, /FROM system_authority_grants/);
    assert.match(statements[0].sql, /user_id = \?/);
    assert.match(statements[0].sql, /authority = \?/);
    assert.match(statements[0].sql, /revoked_at IS NULL/);
    assert.deepEqual(statements[0].bindings, [52, "system_owner"]);
  });
});
