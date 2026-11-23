import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

// Live Excel imports store provider_otp for every row without an explicit policy,
// including customer-service/other-company/project sources. The capture guard must
// not classify those explicit non-Zamil sources as Zamil (B6, verified against a real
// PostgreSQL in the phase-b6 evidence); this pins the shipped definition.
const dir = new URL("../../supabase/migrations/", import.meta.url);

async function latestDefinition(name) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  let found = null;
  for (const file of files) {
    const sql = await readFile(new URL(file, dir), "utf8");
    if (new RegExp(`function public\\.${name}\\(`, "i").test(sql)) found = { file, sql };
  }
  return found;
}

test("the active capture guard classifies writers through the explicit-source helper", async () => {
  const { file, sql } = await latestDefinition("guard_zamil_capture_write");
  assert.equal(file, "20261114102526_zamil_guard_explicit_non_zamil_sources.sql");
  assert.match(sql, /is_zamil:=public\.zamil_capture_guard_applies\(new\.provider_id,new\.source,new\.import_source,to_jsonb\(new\)->>'closure_policy'\)/);
  assert.match(sql, /old_zamil:=public\.zamil_capture_guard_applies\(old\.provider_id,old\.source,old\.import_source,to_jsonb\(old\)->>'closure_policy'\)/);
  assert.doesNotMatch(sql.slice(sql.indexOf("guard_zamil_capture_write")), /or btrim\(coalesce\(to_jsonb\(new\)->>'closure_policy',''\)\)='provider_otp'/);
});

test("provider_otp stays guarded unless an explicit non-Zamil catalog source is present", async () => {
  const { sql } = await latestDefinition("zamil_capture_guard_applies");
  assert.match(sql, /select exists\(select 1 from v where x='zamil'\)/);
  assert.match(sql, /btrim\(coalesce\(p_policy,''\)\)='provider_otp' and not exists\(/);
  assert.match(sql, /public\.order_sources s where s\.code<>'zamil'/);
  assert.match(sql, /other\\_company:%/);
  assert.match(sql, /security invoker set search_path=''/i);
  assert.match(sql, /revoke all on function public\.zamil_capture_guard_applies\(text,text,text,text\) from public,anon,authenticated/);
});

test("non-Zamil sources get the internal closure path on insert and open rows are corrected once", async () => {
  const { file, sql } = await latestDefinition("restore_service_order_closure_policy");
  assert.equal(file, "20261114104019_non_zamil_internal_direct_closure.sql");
  assert.match(sql, /if new\.closure_policy = 'provider_otp'\s+and not public\.zamil_capture_guard_applies\(new\.provider_id, new\.source, new\.import_source, 'provider_otp'\) then\s+new\.closure_policy := 'internal_direct';/);
  const update = sql.slice(sql.indexOf("update public.service_orders"));
  assert.match(update, /not in \('completed', 'canceled', 'cancelled'\)/);
  assert.match(update, /'idle'\) = 'idle'/);
  assert.match(update, /'type', 'closure_policy_corrected'/);
});

test("captured HTTP writers wait briefly for the order table lock instead of failing immediately", async () => {
  for (const name of ["apply_zamil_captured_write", "restore_zamil_captured_archive", "apply_zamil_reference_correction"]) {
    const { file, sql } = await latestDefinition(name);
    assert.equal(
      file,
      name === "apply_zamil_captured_write"
        ? "20261123100812_narrow_zamil_closure_capture_lock.sql"
        : "20261114105713_zamil_captured_write_bounded_lock.sql",
      name,
    );
    const body = sql.slice(sql.indexOf(`function public.${name}(`));
    const fnText = body.slice(0, body.indexOf("$$;", body.indexOf("$$") + 2));
    assert.match(fnText, /set lock_timeout='3s'/, name);
    assert.doesNotMatch(fnText, /share row exclusive mode nowait/, name);
  }
});
