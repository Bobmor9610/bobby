import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const workflow = fs.readFileSync(
  new URL("../.github/workflows/staging-backup-restore.yml", import.meta.url),
  "utf8",
);

test("resolves both database endpoints before the restore command and advises the restored target afterwards", () => {
  const sourceResolution = workflow.indexOf("--github-env-name RESTORE_REHEARSAL_SOURCE_HOST");
  const targetResolution = workflow.indexOf("--github-env-name RESTORE_REHEARSAL_TARGET_HOST");
  const restore = workflow.indexOf("npm run --silent ops:backup-restore:staging");
  const targetAdvisors = workflow.indexOf("name: Run restore lab advisors");

  assert.ok(sourceResolution > 0 && sourceResolution < restore);
  assert.ok(targetResolution > 0 && targetResolution < restore);
  assert.ok(targetAdvisors > restore);
});
