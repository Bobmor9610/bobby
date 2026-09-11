import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260909153000_project_site_city_import.sql",
);
const concurrencyMigrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260909160000_project_site_city_import_concurrency.sql",
);
const privilegeMigrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260910190000_project_site_import_commit_privilege.sql",
);
const baselineMigrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260910200000_project_site_import_commit_baseline.sql",
);
const internalPrivilegeMigrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260910201000_project_site_import_commit_internal_privileges.sql",
);
const committedBaselineBackfillMigrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260910202000_project_site_import_committed_baseline_backfill.sql",
);
const registryMigrationPath = path.resolve(
  testDirectory,
  "../../supabase/migrations/20260818150000_project_school_registry.sql",
);
const legacyPath = path.resolve(testDirectory, "../../supabase/migrations/20260818151000_project_school_import_rpcs.sql");
const sql = [legacyPath, migrationPath]
  .filter((file) => fs.existsSync(file))
  .map((file) => fs.readFileSync(file, "utf8"))
  .join("\n");
const concurrencySql = fs.readFileSync(concurrencyMigrationPath, "utf8");
const privilegeSql = fs.readFileSync(privilegeMigrationPath, "utf8");
const baselineSql = fs.readFileSync(baselineMigrationPath, "utf8");
const internalPrivilegeSql = fs.readFileSync(internalPrivilegeMigrationPath, "utf8");
const committedBaselineBackfillSql = fs.readFileSync(committedBaselineBackfillMigrationPath, "utf8");
const registrySql = fs.readFileSync(registryMigrationPath, "utf8");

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
    assert.doesNotMatch(sql, /\n\s*exception\s+when\b/i);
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

  it("classifies the complete registry from persisted source fingerprints", () => {
    assert.match(
      sql,
      /select source_revision into v_source_revision[\s\S]*from public\.projects[\s\S]*for share;/i,
    );
    assert.match(sql, /site\.source_fingerprint is distinct from row_data\.row_fingerprint/i);
    assert.match(sql, /site\.source_presence_status is distinct from 'present'/i);
    assert.match(
      sql,
      /select count\(\*\)::integer into v_missing_count[\s\S]*from public\.project_sites site[\s\S]*not exists/i,
    );
    assert.match(
      sql,
      /update public\.project_site_imports[\s\S]*added_count = v_added_count[\s\S]*missing_count = v_missing_count/i,
    );
    assert.match(sql, /source_fingerprint[\s\S]*r\.row_fingerprint/i);
    assert.doesNotMatch(
      sql,
      /coalesce\(nullif\(p_metadata->>'(?:addedCount|updatedCount|unchangedCount|missingCount)'/i,
    );
  });

  it("returns exact imported and planned totals for every relevant area", () => {
    assert.match(sql, /full join planned_area_totals planned/i);
    for (const key of [
      "areaReconciliation",
      "requiresVarianceReason",
      "importedWindowUnitCount",
      "importedSplitUnitCount",
      "plannedWindowUnitCount",
      "plannedSplitUnitCount",
      "windowUnitDelta",
      "splitUnitDelta",
      "status",
    ]) {
      assert.match(sql, new RegExp(`'${key}'`));
    }
    assert.match(sql, /case when[\s\S]*then 'mismatch'[\s\S]*else 'match'/i);
  });

  it("expires stale previews atomically and rejects live or committed duplicate hashes", () => {
    const expiration = sql.indexOf("update public.project_site_imports");
    const previewInsert = sql.indexOf("insert into public.project_site_imports");
    assert.ok(expiration >= 0 && expiration < previewInsert);
    assert.match(
      sql,
      /status = 'expired'[\s\S]*status = 'preview'[\s\S]*expires_at <= now\(\)/i,
    );
    assert.match(sql, /PROJECT_SITE_IMPORT_PREVIEW_ALREADY_ACTIVE/);
    assert.match(sql, /PROJECT_SITE_IMPORT_HASH_ALREADY_COMMITTED/);
  });

  it("adds stable city ownership fields and revalidates area-city ownership in both RPC wrappers", () => {
    assert.match(sql, /add column project_area_city_id bigint/i);
    assert.match(sql, /add column city_code text/i);
    assert.match(sql, /add column education_office text not null default ''/i);
    assert.match(sql, /PROJECT_AREA_CITY_OWNERSHIP_MISMATCH/gi);
    assert.match(sql, /project_city\.project_id = v_project_id/i);
    assert.match(sql, /project_city\.project_area_id = row_data\.project_area_id/i);
    assert.match(sql, /for update/i);
    assert.match(sql, /update public\.project_site_import_rows persisted/i);
    assert.match(sql, /project_area_city_id = row_data\."projectAreaCityId"/i);
    assert.match(sql, /set project_area_city_id = row_data\.project_area_city_id/i);
  });

  it("serializes commits with geography saves before validating active city ownership", () => {
    assert.match(concurrencySql, /alter function public\.commit_project_site_import\([\s\S]+rename to commit_project_site_import_city_validated/i);
    assert.match(concurrencySql, /from public\.projects[\s\S]+where id = p_project_id[\s\S]+for update/i);
    assert.match(concurrencySql, /join public\.project_area_cities project_city[\s\S]+order by project_city\.id[\s\S]+for update/i);
    assert.match(concurrencySql, /project_city\.status = 'active'/i);
    assert.match(concurrencySql, /public\.commit_project_site_import_city_validated\(/i);
    assert.match(concurrencySql, /save_project_geography takes this lock/i);
  });

  it("locks only mutable city rows while preserving the append-only row boundary", () => {
    assert.match(privilegeSql, /create or replace function public\.commit_project_site_import/i);
    assert.match(privilegeSql, /for update of project_city/i);
    assert.match(privilegeSql, /from public\.project_site_import_rows row_data[\s\S]+join public\.project_area_cities project_city/i);
    assert.doesNotMatch(privilegeSql, /from public\.project_site_import_rows row_data[\s\S]+order by project_city\.id\s*for update\s*;/i);
    assert.match(privilegeSql, /revoke all on function public\.commit_project_site_import\([\s\S]+from public, anon, authenticated/i);
    assert.match(privilegeSql, /grant execute on function public\.commit_project_site_import\([\s\S]+to service_role/i);
  });

  it("stamps future committed source targets without mutating published configuration snapshots", () => {
    assert.match(
      baselineSql,
      /alter function public\.commit_project_site_import\([\s\S]+rename to commit_project_site_import_city_locked/i,
    );
    assert.match(
      baselineSql,
      /create or replace function public\.commit_project_site_import\([\s\S]+security definer[\s\S]+set search_path = ''/i,
    );
    assert.match(baselineSql, /baseline_unit_count = target\.planned_unit_count/i);
    assert.match(baselineSql, /source_import_id = p_import_id/i);
    assert.match(baselineSql, /source_presence_status = site\.source_presence_status/i);
    assert.match(baselineSql, /PROJECT_SITE_IMPORT_BASELINE_PERSISTENCE_FAILED/);
    assert.doesNotMatch(baselineSql, /update public\.project_configuration_versions/i);
    assert.doesNotMatch(baselineSql, /update public\.project_configuration_site_targets/i);
    assert.match(
      baselineSql,
      /revoke all on function public\.commit_project_site_import_city_locked\([\s\S]+from public, anon, authenticated, service_role/i,
    );
    assert.match(
      baselineSql,
      /grant execute on function public\.commit_project_site_import\([\s\S]+to service_role/i,
    );
  });

  it("keeps every renamed commit implementation private behind the final RPC", () => {
    for (const functionName of [
      "commit_project_site_import_legacy",
      "commit_project_site_import_city_validated",
      "commit_project_site_import_city_locked",
    ]) {
      assert.match(
        internalPrivilegeSql,
        new RegExp(`revoke all on function public\\.${functionName}\\([\\s\\S]+from public, anon, authenticated, service_role`, "i"),
      );
    }
    assert.match(
      internalPrivilegeSql,
      /revoke all on function public\.commit_project_site_import\([\s\S]+from public, anon, authenticated, service_role/i,
    );
    assert.match(
      internalPrivilegeSql,
      /grant execute on function public\.commit_project_site_import\([\s\S]+to service_role/i,
    );
  });

  it("backfills only null baselines tied to a committed import in the same project", () => {
    assert.match(
      committedBaselineBackfillSql,
      /update public\.project_site_equipment_targets target[\s\S]+set baseline_unit_count = target\.planned_unit_count/i,
    );
    assert.match(committedBaselineBackfillSql, /target\.baseline_unit_count is null/i);
    assert.match(committedBaselineBackfillSql, /source_import\.id = target\.source_import_id/i);
    assert.match(committedBaselineBackfillSql, /source_import\.project_id = target\.project_id/i);
    assert.match(committedBaselineBackfillSql, /source_import\.status = 'committed'/i);
    assert.doesNotMatch(committedBaselineBackfillSql, /configuration_version_id|project_configuration_|source_presence_status|source_import_id\s*=/i);
    assert.match(registrySql, /planned_unit_count integer not null check \(planned_unit_count >= 0\)/i);
    assert.match(registrySql, /source_import_id uuid not null references public\.project_site_imports/i);
  });
});
