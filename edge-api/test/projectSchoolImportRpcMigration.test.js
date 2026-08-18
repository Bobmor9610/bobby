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
});
