import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationPath = path.join(
  repoRoot,
  "supabase/migrations/20260829183233_prevent_inline_service_order_photos.sql",
);

describe("service-order photo storage constraint", () => {
  it("blocks new data URLs without invalidating recoverable legacy rows", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");

    assert.match(sql, /service_order_photos_storage_reference_check/);
    assert.match(sql, /image_url\s*!~\*\s*'\^\[\[:space:\]\]\*data:'/i);
    assert.match(sql, /not valid/i);
    assert.doesNotMatch(sql, /validate constraint/i);
  });
});
