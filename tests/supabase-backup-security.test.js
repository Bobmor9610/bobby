import assert from "node:assert/strict";
import { test } from "node:test";

import { securePgConnection } from "../scripts/supabase-backup-connection.mjs";

test("backup keeps the database password out of pg_dump arguments", () => {
  const secured = securePgConnection(
    "postgresql://postgres.project:encoded%21password@pooler.example.com:5432/postgres?sslmode=require",
  );

  assert.equal(secured.password, "encoded!password");
  assert.equal(
    secured.connectionString,
    "postgresql://postgres.project@pooler.example.com:5432/postgres?sslmode=require",
  );
  assert.doesNotMatch(secured.connectionString, /encoded|password/i);
});

test("backup supports passwordless connection strings without inventing credentials", () => {
  const secured = securePgConnection(
    "postgresql://postgres.project@pooler.example.com:5432/postgres",
  );

  assert.equal(secured.password, "");
  assert.equal(
    secured.connectionString,
    "postgresql://postgres.project@pooler.example.com:5432/postgres",
  );
});
