import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migration = fs.readFileSync(
  path.join(root, "supabase/migrations/20260831194500_project_site_direct_ownership.sql"),
  "utf8",
);
const adapter = fs.readFileSync(path.join(root, "edge-api/src/db/supabaseAdapter.js"), "utf8");

test("project sites expose validated direct project ownership to PostgREST", () => {
  assert.match(migration, /constraint project_sites_project_fkey/i);
  assert.match(migration, /foreign key \(project_id\)[\s\S]*references public\.projects\(id\)/i);
  assert.match(migration, /not valid[\s\S]*validate constraint project_sites_project_fkey/i);
  assert.match(migration, /notify pgrst, 'reload schema'/i);
  assert.match(adapter, /projects!project_sites_project_fkey!inner\(/i);
});
