import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL("../../supabase/migrations/20260909151000_national_project_creation_idempotency.sql", import.meta.url),
  "utf8",
);

describe("project workspace creation idempotency migration", () => {
  it("uses an additive receipt-backed replacement RPC with exact replay and conflict checks", () => {
    assert.match(migration, /create table[\s\S]*project_workspace_creation_receipts/i);
    assert.match(migration, /create or replace function public\.create_project_workspace/);
    assert.match(migration, /pg_advisory_xact_lock/);
    assert.match(migration, /command_fingerprint/);
    assert.match(migration, /PROJECT_IDEMPOTENCY_KEY_REUSED/);
    assert.match(migration, /for update/);
  });

  it("audits successful creation and keeps the receipt table backend-only", () => {
    assert.match(migration, /insert into public\.audit_logs/);
    assert.match(migration, /project_workspace_created/);
    assert.match(migration, /before_json/);
    assert.match(migration, /after_json/);
    assert.match(migration, /enable row level security/);
    assert.match(migration, /revoke all on table public\.project_workspace_creation_receipts/);
    assert.match(migration, /grant execute on function[\s\S]*to service_role/);
  });
});
