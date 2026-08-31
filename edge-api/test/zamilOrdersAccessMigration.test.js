import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20260830122046_harden_zamil_orders_data_api_access.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("Zamil orders Data API hardening migration", () => {
  it("removes anonymous policies and revokes browser table access", () => {
    for (const policy of [
      "Allow anon read zamil orders",
      "Allow anon insert zamil orders",
      "Allow anon update zamil orders",
    ]) {
      assert.match(
        migration,
        new RegExp(`drop policy if exists "${policy}" on public\\.zamil_orders`, "i"),
      );
    }

    assert.match(
      migration,
      /revoke all on table public\.zamil_orders from public, anon, authenticated/i,
    );
    assert.doesNotMatch(migration, /create\s+policy/i);
    assert.doesNotMatch(
      migration,
      /grant[\s\S]*?on(?:\s+table)?\s+public\.zamil_orders[\s\S]*?to\s+(?:public|anon|authenticated)\b/i,
    );
  });

  it("retains only the backend privileges needed for legacy compatibility", () => {
    assert.match(
      migration,
      /revoke all on table public\.zamil_orders from service_role/i,
    );
    assert.match(
      migration,
      /grant select, insert, update on table public\.zamil_orders to service_role/i,
    );
    assert.doesNotMatch(
      migration,
      /grant[^;]*(?:delete|truncate|references|trigger)[^;]*zamil_orders/i,
    );
  });
});
