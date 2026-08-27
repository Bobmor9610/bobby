import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("technician manager team summary migration", () => {
  it("is CLI-named, invoker-only, service-role-only, and aggregates the direct team", async () => {
    const names = (await readdir(path.join(root, "supabase/migrations")))
      .filter((name) => /^\d+_technician_manager_team_summary\.sql$/.test(name));
    assert.equal(names.length, 1);
    const sql = (await readFile(path.join(root, "supabase/migrations", names[0]), "utf8")).toLowerCase();
    for (const cte of ["manager_row", "team_rows", "order_counts", "project_counts"]) {
      assert.match(sql, new RegExp(`\\b${cte}\\b`));
    }
    assert.match(sql, /security\s+invoker/);
    assert.match(sql, /set\s+search_path\s*=\s*''/);
    assert.doesNotMatch(sql, /security\s+definer/);
    assert.match(sql, /team_role\s*=\s*'manager'/);
    assert.match(sql, /manager_technician_id\s+is\s+null/);
    assert.match(sql, /coverage_json::jsonb/);
    assert.match(sql, /project_site_executions/);
    assert.match(sql, /assigned_user_id/);
    assert.match(sql, /return_phase\s*=\s*'open'/);
    assert.match(sql, /zamil_closure_status\s+in\s*\(\s*'requested'\s*,\s*'otp_submitted'\s*\)/);
    assert.match(sql, /exception_status\s+not\s+in\s*\(\s*''\s*,\s*'none'\s*,\s*'closed'\s*,\s*'resolved'\s*\)/);
    assert.match(sql, /revoke\s+all\s+on\s+function\s+public\.get_technician_manager_team_summary\(bigint\)\s+from\s+public\s*,\s*anon\s*,\s*authenticated/);
    assert.match(sql, /grant\s+execute\s+on\s+function\s+public\.get_technician_manager_team_summary\(bigint\)\s+to\s+service_role/);
  });
});
