import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

test("system owner order date health is aggregate, read-only, and backend-only", () => {
  const migration = fs.readFileSync(
    path.resolve("../supabase/migrations/20260830090000_system_owner_order_date_health.sql"),
    "utf8"
  );
  assert.match(migration, /create or replace function public\.get_system_owner_order_date_health\(\)/i);
  assert.match(migration, /count\(\*\) filter/i);
  assert.match(migration, /coalesce\(scheduled_date, preferred_date, created_at::date\) < current_date/i);
  assert.match(migration, /revoke all[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute[\s\S]*to service_role/i);
  assert.doesNotMatch(migration, /insert\s+into|update\s+service_orders|delete\s+from/i);
});

test("system monitoring permits operations managers without opening system-owner commands", () => {
  const service = fs.readFileSync(
    path.resolve("../edge-api/src/services/applicationService.js"),
    "utf8"
  );
  const handler = service.match(/async function getAdminSystemControlOverview[\s\S]*?\n}\n\nasync function readSystemOwnerOrderDateHealth/)?.[0] || "";

  assert.match(handler, /requireRoles\(request, env, \["admin", "operations_manager"\]\)/);
  assert.match(handler, /actor\.role === "operations_manager"/);
  assert.match(handler, /systemAuthority\.requireSystemOwner\(env, actor\)/);
  assert.doesNotMatch(handler, /readJson\(|\bupdate\b|\binsert\b|\bdelete\b/i);
});
