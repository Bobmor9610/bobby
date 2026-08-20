import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const applicationUrl = new URL("../src/services/applicationService.js", import.meta.url);
const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

function functionSource(source, name, nextName) {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(nextName, start + 1);
  assert.notEqual(start, -1, `${name} must exist`);
  assert.notEqual(end, -1, `${nextName} must follow ${name}`);
  return source.slice(start, end);
}

describe("order archive lifecycle persistence", () => {
  it("keeps all archive and replacement persistence behind named adapters", async () => {
    const source = await readFile(applicationUrl, "utf8");
    const slices = [
      functionSource(source, "readArchivedServiceOrderRowById", "async function restoreArchivedServiceOrder("),
      functionSource(source, "restoreArchivedServiceOrder", "function getRiyadhTodayString("),
      functionSource(source, "syncArchivedServiceOrderFromIncomingData", "async function createTechnician("),
      functionSource(source, "readServiceOrderReferenceRegistry", "function registerOrderReferenceIds("),
      functionSource(source, "replaceServiceOrdersForDate", "async function autoAssignServiceOrders("),
    ];
    for (const slice of slices) {
      assert.doesNotMatch(slice, /env\.DB\.(?:prepare|batch|exec)/);
      assert.doesNotMatch(slice, /supabaseRest(?:Rows|Request)\(env,/);
      assert.doesNotMatch(slice, /execute_compat/i);
    }
    assert.match(slices[0], /orderArchives\.getById/);
    assert.match(slices[1], /orderArchives\.restoreById/);
    assert.match(slices[2], /serviceOrders\.updateById/);
    assert.match(slices[3], /serviceOrders\.listReferenceRows/);
    assert.match(slices[3], /orderArchives\.listReferenceRows/);
    assert.match(slices[4], /operations\.replaceOrdersForDate/);
  });

  it("defines atomic service-role-only archive restore and date replacement RPCs", async () => {
    const files = await readdir(migrationsUrl);
    const migrationName = files.find((name) => name.endsWith("_atomic_order_archive_restore.sql"));
    assert.ok(migrationName, "atomic archive restore migration must exist");
    const sql = await readFile(new URL(migrationName, migrationsUrl), "utf8");
    assert.match(sql, /create or replace function public\.restore_archived_service_order/i);
    assert.match(sql, /for update/i);
    assert.match(sql, /insert into public\.service_orders\s*\(\s*id,/i);
    assert.match(sql, /delete from public\.service_order_archives/i);
    assert.match(sql, /security invoker/i);
    assert.match(sql, /revoke all on function public\.restore_archived_service_order[\s\S]*from public, anon, authenticated/i);
    assert.match(sql, /grant execute on function public\.restore_archived_service_order[\s\S]*to service_role/i);
    assert.match(sql, /create or replace function public\.replace_service_orders_for_date/i);
    assert.match(sql, /grant execute on function public\.replace_service_orders_for_date[\s\S]*to service_role/i);
  });
});
