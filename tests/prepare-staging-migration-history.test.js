import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareStagingMigrationHistory, STAGING_ONLY_MIGRATIONS, STAGING_REF } from "../scripts/prepare-staging-migration-history.mjs";

function fixture() {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rentit-staging-history-"));
  fs.mkdirSync(path.join(repoRoot, "supabase", "migrations"), { recursive: true });
  return repoRoot;
}

test("creates temporary compatibility markers only for the exact Staging ref", () => {
  const repoRoot = fixture();
  const result = prepareStagingMigrationHistory({ repoRoot, stagingRef: STAGING_REF, linkedRef: STAGING_REF });
  assert.deepEqual(result.created, STAGING_ONLY_MIGRATIONS);
  for (const fileName of STAGING_ONLY_MIGRATIONS) {
    assert.equal(fs.existsSync(path.join(repoRoot, "supabase", "migrations", fileName)), true);
  }
});

test("keeps a real migration with the same version and does not overwrite it", () => {
  const repoRoot = fixture();
  const realName = "20260829090512_real_system_owner.sql";
  fs.writeFileSync(path.join(repoRoot, "supabase", "migrations", realName), "select 1;\n");
  const result = prepareStagingMigrationHistory({ repoRoot, stagingRef: STAGING_REF, linkedRef: STAGING_REF });
  assert.deepEqual(result.present, [realName]);
  assert.equal(fs.readFileSync(path.join(repoRoot, "supabase", "migrations", realName), "utf8"), "select 1;\n");
});

test("refuses Production and mismatched linked projects", () => {
  const repoRoot = fixture();
  assert.throws(() => prepareStagingMigrationHistory({ repoRoot, stagingRef: "ebpdlfweiojtqwrragzc", linkedRef: "ebpdlfweiojtqwrragzc" }), /Refusing/);
  assert.throws(() => prepareStagingMigrationHistory({ repoRoot, stagingRef: STAGING_REF, linkedRef: "ebpdlfweiojtqwrragzc" }), /Refusing/);
});
