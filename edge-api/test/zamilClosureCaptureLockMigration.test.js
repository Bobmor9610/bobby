import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const migrations = join(process.cwd(), "..", "supabase", "migrations");

test("closure reads lock only their order while source inserts retain the table collision lock", () => {
  const name = readdirSync(migrations).find((file) => file.endsWith("_narrow_zamil_closure_capture_lock.sql"));
  assert.ok(name, "the ordered lock-narrowing migration must exist");

  const sql = readFileSync(join(migrations, name), "utf8");
  const rowBranch = sql.match(/if order_id is not null then([\s\S]*?)else([\s\S]*?)end if;/i);
  assert.ok(rowBranch, "the migration must preserve explicit existing-order and insert paths");
  assert.doesNotMatch(rowBranch[1], /lock table public\.service_orders/i);
  assert.match(rowBranch[1], /where id\s*=\s*order_id for update/i);
  assert.match(rowBranch[2], /lock table public\.service_orders in share row exclusive mode/i);
  // A read that really writes takes the bounded table lock right before its UPDATE, so the
  // statement-level assignment guard (NOWAIT) reuses it instead of failing immediately.
  assert.match(sql, /lock table public\.service_orders in share row exclusive mode;\s*select string_agg\(format\('%I=v\.%I'/i);
});
