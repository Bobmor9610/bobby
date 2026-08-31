import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../..");
const authorityColumns = [
  "id",
  "user_id",
  "authority",
  "granted_at",
  "granted_by_user_id",
  "grant_reason",
  "revoked_at",
  "revoked_by_user_id",
  "revocation_reason",
];

test("fresh D1 schema creates the system owner authority structure before its Postgres-only tail", async () => {
  const schema = await readFile(path.join(root, "edge-api/migrations/schema.sql"), "utf8");
  const sqlite = new DatabaseSync(":memory:");

  assert.throws(() => sqlite.exec(schema), /near "alter"|no such table: public\.users/i);

  const columns = sqlite.prepare("pragma table_info(system_authority_grants)").all()
    .map((column) => column.name);
  assert.deepEqual(columns, authorityColumns);

  const indexes = sqlite.prepare(
    "select name from sqlite_master where type = 'index' and tbl_name = 'system_authority_grants' order by name",
  ).all().map((index) => index.name);
  assert.deepEqual(indexes, [
    "system_authority_one_active_owner_idx",
    "system_authority_user_history_idx",
  ]);
});
