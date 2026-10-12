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
