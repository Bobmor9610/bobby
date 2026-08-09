import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { translateSql } from "../src/db/supabaseAdapter.js";

const analyticsMigration = readFileSync(
  new URL("../../supabase/migrations/20260809040920_operations_dashboard_analytics.sql", import.meta.url),
  "utf8"
);

test("operations analytics migration keeps the aggregate RPC bounded and least-privileged", () => {
  assert.match(analyticsMigration, /security\s+invoker/i);
  assert.doesNotMatch(analyticsMigration, /security\s+definer/i);
  assert.match(analyticsMigration, /limit\s+20/gi);
  assert.equal((analyticsMigration.match(/limit\s+20/gi) || []).length >= 2, true);
  assert.match(analyticsMigration, /revoke\s+all\s+on\s+function[\s\S]+from\s+public/i);
  assert.match(analyticsMigration, /revoke\s+all\s+on\s+function[\s\S]+from\s+anon/i);
  assert.match(analyticsMigration, /revoke\s+all\s+on\s+function[\s\S]+from\s+authenticated/i);
  assert.match(analyticsMigration, /grant\s+execute\s+on\s+function[\s\S]+to\s+service_role/i);
  assert.match(analyticsMigration, /'byStatus'/);
  assert.match(analyticsMigration, /'byDate'/);
  assert.match(analyticsMigration, /'byTechnician'/);
  assert.match(analyticsMigration, /'byArea'/);
});

test("operations analytics RPC raises before aggregation for every invalid range", () => {
  assert.match(analyticsMigration, /language\s+plpgsql/i);
  assert.match(
    analyticsMigration,
    /if\s+p_date_from\s+is\s+null\s+or\s+p_date_to\s+is\s+null\s+then[\s\S]*?raise\s+exception[\s\S]*?errcode\s*=\s*'22023'[\s\S]*?end\s+if/i
  );
  assert.match(
    analyticsMigration,
    /if\s+p_date_to\s*<\s*p_date_from\s+then[\s\S]*?raise\s+exception[\s\S]*?errcode\s*=\s*'22023'[\s\S]*?end\s+if/i
  );
  assert.match(
    analyticsMigration,
    /if\s+p_date_to\s*-\s*p_date_from\s*>\s*30\s+then[\s\S]*?raise\s+exception[\s\S]*?errcode\s*=\s*'22023'[\s\S]*?end\s+if/i
  );
  assert.doesNotMatch(analyticsMigration, /p_date_to\s*-\s*p_date_from\s*>=\s*30/i);

  const lastGuard = analyticsMigration.toLowerCase().lastIndexOf("end if;");
  const aggregation = analyticsMigration.toLowerCase().indexOf("with bounded as materialized");
  assert.ok(lastGuard > 0, "the executable range guards must be present");
  assert.ok(aggregation > lastGuard, "all range guards must run before aggregation begins");
});

test("translateSql converts SQLite datetime helpers to Postgres expressions", () => {
  assert.equal(
    translateSql("SELECT datetime('now') AS now_value"),
    "SELECT current_timestamp AS now_value"
  );
  assert.equal(
    translateSql("SELECT datetime('now', '-15 minutes') AS cutoff"),
    "SELECT (current_timestamp - interval '15 minutes') AS cutoff"
  );
  assert.equal(
    translateSql("SELECT DATE(datetime(created_at, '+3 hours')) AS day_value FROM audit_logs"),
    "SELECT DATE(((created_at)::timestamptz + interval '3 hours')) AS day_value FROM audit_logs"
  );
  assert.equal(
    translateSql("SELECT * FROM service_orders WHERE datetime(updated_at) >= datetime('now', '-1 day')"),
    "SELECT * FROM service_orders WHERE ((updated_at)::timestamptz) >= (current_timestamp - interval '1 day')"
  );
});
