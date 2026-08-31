import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sql = fs.readFileSync(
  path.join(root, "supabase/migrations/20260831193000_project_default_equipment_catalog.sql"),
  "utf8",
);

test("new projects receive the registry-compatible equipment catalog", () => {
  assert.match(sql, /after insert on public\.projects/i);
  assert.match(sql, /ensure_project_default_equipment_catalog/i);
  assert.match(sql, /'window'[\s\S]*'split'/i);
  assert.match(sql, /insert into public\.project_equipment_types/i);
});

test("the repair is idempotent, backfills existing projects, and stays backend-only", () => {
  assert.match(sql, /from public\.projects project[\s\S]*where not exists/i);
  assert.match(sql, /on conflict do nothing/i);
  assert.match(sql, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function[\s\S]*to service_role/i);
});
