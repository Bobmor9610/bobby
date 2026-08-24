import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sql = await readFile(
  new URL(
    "../../supabase/migrations/20260825100000_project_configuration_domain.sql",
    import.meta.url,
  ),
  "utf8",
);

const tables = [
  "project_equipment_types",
  "project_configuration_versions",
  "project_configuration_areas",
  "project_configuration_targets",
  "project_configuration_site_targets",
  "project_change_requests",
  "project_uploader_access",
  "project_command_receipts",
];

test("configuration domain is immutable, private, and migrates fixed equipment codes", () => {
  for (const table of tables) {
    assert.match(
      sql,
      new RegExp(`alter table public\\.${table} enable row level security`, "i"),
    );
    assert.match(
      sql,
      new RegExp(
        `revoke all on table public\\.${table} from public, anon, authenticated`,
        "i",
      ),
    );
  }

  assert.match(
    sql,
    /create unique index idx_project_equipment_types_project_code\s+on public\.project_equipment_types \(project_id, lower\(btrim\(code\)\)\)/i,
  );
  assert.match(
    sql,
    /create unique index idx_project_configuration_one_published[\s\S]*where status = 'published'/i,
  );
  assert.match(sql, /equipment_type_code\s*=\s*'window'/i);
  assert.match(sql, /equipment_type_code\s*=\s*'split'/i);
  assert.match(sql, /equipment_type_id is not null/i);
  assert.match(sql, /on delete restrict/i);

  assert.match(
    sql,
    /unique \(configuration_version_id, project_area_id, equipment_type_id\)/i,
  );
  assert.match(
    sql,
    /unique \(configuration_version_id, project_site_id, equipment_type_id\)/i,
  );
  assert.match(
    sql,
    /foreign key \(project_id, source_import_id\)[\s\S]*references public\.project_site_imports\(project_id, id\) on delete restrict/i,
  );
  assert.match(sql, /PROJECT_CONFIGURATION_PUBLISHED_IMMUTABLE/);
  assert.match(sql, /PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE/);
  assert.match(sql, /project_change_requests_status_coherent/i);
});

test("site target migration snapshots every legacy row before relaxing fixed-code constraints", () => {
  assert.match(
    sql,
    /insert into public\.project_configuration_site_targets[\s\S]*from public\.project_site_equipment_targets/i,
  );
  assert.match(sql, /PROJECT_SITE_TARGET_SNAPSHOT_ROW_PARITY_FAILED/);
  assert.match(sql, /PROJECT_SITE_TARGET_SNAPSHOT_COUNT_PARITY_FAILED/);

  const parityGuard = sql.indexOf("PROJECT_SITE_TARGET_SNAPSHOT_ROW_PARITY_FAILED");
  const fixedConstraintRemoval = sql.indexOf(
    "drop constraint project_site_equipment_targets_equipment_type_code_check",
  );
  assert.ok(parityGuard >= 0 && parityGuard < fixedConstraintRemoval);

  assert.match(
    sql,
    /alter column equipment_type_code drop not null[\s\S]*add constraint project_site_equipment_targets_site_equipment_unique\s+unique \(project_site_id, equipment_type_id\)/i,
  );
  assert.doesNotMatch(sql, /set equipment_type_code\s*=\s*null/i);
});

test("uploader access mutation is versioned, audited, and backend-only", () => {
  assert.match(
    sql,
    /unique \(project_id, user_id\)/i,
  );
  assert.match(sql, /'excel_uploader'/i);
  assert.match(sql, /status = 'active'/i);
  assert.match(
    sql,
    /create or replace function public\.set_project_uploader_access\([\s\S]*security definer/i,
  );
  assert.match(sql, /PROJECT_UPLOADER_ACCESS_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_UPLOADER_ACCESS_DENIED/);
  assert.match(
    sql,
    /perform 1[\s\S]*from public\.projects[\s\S]*where id = p_project_id[\s\S]*for update/i,
  );
  assert.match(
    sql,
    /insert into public\.audit_logs[\s\S]*project_uploader_access_changed/i,
  );
  assert.match(
    sql,
    /revoke all on function public\.set_project_uploader_access[\s\S]*from public, anon, authenticated/i,
  );
  assert.match(
    sql,
    /grant execute on function public\.set_project_uploader_access[\s\S]*to service_role/i,
  );
  assert.match(
    sql,
    /grant select on table public\.project_uploader_access to service_role/i,
  );
});
