import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260818151000_project_school_import_rpcs.sql",
);
const sql = fs.existsSync(migrationPath)
  ? fs.readFileSync(migrationPath, "utf8")
  : "";

describe("project school import RPC migration", () => {
  it("stores previews and commits schools transactionally", () => {
    assert.match(
      sql,
      /create or replace function public\.create_project_site_import_preview/i,
    );
    assert.match(
      sql,
      /create or replace function public\.commit_project_site_import/i,
    );
    assert.match(sql, /insert into public\.project_sites/i);
    assert.match(
      sql,
      /on conflict \(project_id, lower\(btrim\(site_code\)\)\)/i,
    );
    assert.match(sql, /source_presence_status = 'missing_from_latest'/i);
    assert.match(sql, /insert into public\.audit_logs/i);
    assert.doesNotMatch(sql, /exception[\s\S]*when[\s\S]*then/i);
  });

  it("exposes both functions only to service_role", () => {
    assert.match(sql, /security invoker/gi);
    assert.match(sql, /set search_path = ''/gi);
    assert.match(
      sql,
      /revoke all on function[\s\S]*from anon, authenticated/gi,
    );
    assert.match(
      sql,
      /grant execute on function[\s\S]*to service_role/gi,
    );
  });

  it("keeps persisted preview rows and issues append-only", () => {
    assert.match(
      sql,
      /select \* into v_import[\s\S]*from public\.project_site_imports[\s\S]*for update;/i,
    );
    assert.match(
      sql,
      /revoke update on table public\.project_site_import_rows\s+from service_role/i,
    );
    assert.match(
      sql,
      /revoke update on table public\.project_site_import_issues\s+from service_role/i,
    );
    assert.doesNotMatch(
      sql,
      /grant[^;]*update[^;]*on table public\.project_site_import_(?:rows|issues)[^;]*to service_role/i,
    );
  });

  it("uses actual normalized rows for the ceiling despite spoofed metadata", () => {
    const actualRowLimitGuard = sql.match(
      /if jsonb_array_length\(p_rows\) > 5000 then[\s\S]*?end if;/i,
    )?.[0];

    assert.ok(actualRowLimitGuard, "missing actual normalized-row limit guard");
    assert.match(actualRowLimitGuard, /IMPORT_ROW_LIMIT_EXCEEDED/);
    assert.doesNotMatch(actualRowLimitGuard, /p_metadata|rowCount/i);
  });

  it("ignores caller expiry metadata and fixes preview lifetime at 24 hours", () => {
    assert.doesNotMatch(sql, /p_metadata->>'expiresAt'/i);
    assert.match(sql, /now\(\) \+ interval '24 hours'/i);
  });
});
