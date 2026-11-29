import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync(new URL("../../supabase/migrations/20261012091000_versioned_end_of_day_performance_snapshots.sql", import.meta.url), "utf8");

describe("versioned end-of-day performance snapshot migration", () => {
  it("adds immutable report identity and frozen performance payload fields", () => {
    for (const field of ["report_version", "report_fingerprint", "idempotency_key", "performance_json", "management_actions_json", "policy_json", "request_id"]) {
      assert.match(sql, new RegExp(`add column if not exists ${field}`));
    }
    assert.match(sql, /unique index[\s\S]+idempotency_key/i);
  });

  it("provides an atomic idempotent RPC and rejects changed replay", () => {
    assert.match(sql, /create or replace function public\.create_end_of_day_performance_snapshot/i);
    assert.match(sql, /for update/i);
    assert.match(sql, /return existing_snapshot/i);
    assert.match(sql, /idempotency key reused with changed report/i);
    assert.match(sql, /when unique_violation/i);
  });

  it("keeps browser roles outside the snapshot write boundary", () => {
    assert.match(sql, /security definer/i);
    assert.match(sql, /revoke all on function[\s\S]+from public, anon, authenticated/i);
    assert.match(sql, /grant execute on function[\s\S]+to service_role/i);
  });
});

describe("end-of-day snapshot list privilege", () => {
  it("grants the service role SELECT only, leaving writes to the definer function", async () => {
    const { readFile } = await import("node:fs/promises");
    const sql = await readFile(new URL("../../supabase/migrations/20261129200000_operations_day_snapshots_service_role_select.sql", import.meta.url), "utf8");
    const statements = sql.split("\n").filter((line) => line.trim() && !line.trim().startsWith("--"));
    assert.deepEqual(statements, ["grant select on table public.operations_day_snapshots to service_role;"]);
  });
});
