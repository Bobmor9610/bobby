import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260818150000_project_school_registry.sql", import.meta.url),
  "utf8"
);

describe("project school registry migration", () => {
  it("creates normalized imports and one equipment target per school and type", () => {
    for (const table of [
      "project_site_imports",
      "project_site_import_rows",
      "project_site_import_issues",
      "project_site_equipment_targets",
    ]) assert.match(sql, new RegExp(`create table public\\.${table}`));
    assert.match(sql, /unique \(project_site_id, equipment_type_code\)/i);
    assert.match(sql, /source_presence_status[\s\S]*missing_from_latest/i);
    assert.match(sql, /source_fingerprint text not null default ''/i);
    assert.match(sql, /row_fingerprint text not null check \(row_fingerprint ~ '\^\[0-9a-f\]\{64\}\$'\)/i);
    assert.doesNotMatch(sql, /alter table\s+public\.service_orders/i);
  });

  it("allows expired preview replacement while keeping live and committed hashes unique", () => {
    assert.doesNotMatch(sql, /unique \(project_id, content_sha256, status\)/i);
    assert.match(
      sql,
      /create unique index idx_project_site_imports_live_hash[\s\S]*\(project_id, content_sha256\)[\s\S]*where status in \('preview', 'committed'\)/i,
    );
  });

  it("keeps browser roles deny-by-default", () => {
    assert.match(sql, /enable row level security/gi);
    assert.match(sql, /revoke all[\s\S]*from anon, authenticated/i);
    assert.doesNotMatch(sql, /create policy/i);
  });
});
