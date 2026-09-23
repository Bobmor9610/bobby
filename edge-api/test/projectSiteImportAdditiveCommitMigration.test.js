import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const migrationUrl = new URL("../../supabase/migrations/20260923213606_project_site_import_additive_commit.sql", import.meta.url);
const previousUrl = new URL("../../supabase/migrations/20260916160000_project_site_contacts.sql", import.meta.url);

describe("additive project site import commit migration", () => {
  it("redefines the legacy commit worker with the same signature", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    assert.match(sql, /create or replace function public\.commit_project_site_import_legacy\(p_project_id bigint, p_import_id uuid, p_committed_by_user_id bigint, p_variance_reason text, p_expected_source_revision integer, p_actor jsonb\)/);
  });

  it("never marks existing schools missing_from_latest", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    assert.doesNotMatch(sql, /set source_presence_status = 'missing_from_latest'/);
    assert.match(sql, /update public\.project_sites\s+set source_revision = v_current_revision \+ 1\s+where project_id = p_project_id;/);
  });

  it("keeps the upsert that marks workbook rows present", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    assert.match(sql, /source_presence_status = 'present'/);
    assert.match(sql, /'project_school_import_committed'/);
  });

  it("differs from the previous definition only in the presence update", async () => {
    const previous = await readFile(previousUrl, "utf8");
    const start = previous.indexOf("create or replace function public.commit_project_site_import_legacy(");
    const end = previous.indexOf("$$;", start) + 3;
    const expected = previous.slice(start, end).replace(
      "  update public.project_sites\n  set source_presence_status = 'missing_from_latest',\n      source_revision = v_current_revision + 1\n  where project_id = p_project_id;",
      "  update public.project_sites\n  set source_revision = v_current_revision + 1\n  where project_id = p_project_id;",
    );
    const current = await readFile(migrationUrl, "utf8");
    assert.ok(current.includes(expected), "function body must equal the previous one except for the presence update");
  });
});
