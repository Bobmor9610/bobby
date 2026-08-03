import assert from "node:assert/strict";
import test from "node:test";

import { translateSql } from "../src/db/supabaseAdapter.js";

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
