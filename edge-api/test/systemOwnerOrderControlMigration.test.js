import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260901232112_system_owner_order_control_foundation.sql", import.meta.url),
  "utf8"
);

describe("system-owner order-control database foundation", () => {
  it("adds a server-owned optimistic version that advances on every update", () => {
    assert.match(sql, /service_orders[\s\S]*add column if not exists control_version bigint not null default 0/i);
    assert.match(sql, /new\.control_version\s*:=\s*old\.control_version\s*\+\s*1/i);
    assert.match(sql, /before update on public\.service_orders/i);
  });

  it("creates an append-only, backend-only before-and-after audit stream", () => {
    assert.match(sql, /create table public\.service_order_control_events/i);
    assert.match(sql, /before_json jsonb not null/i);
    assert.match(sql, /after_json jsonb not null/i);
    assert.match(sql, /alter table public\.service_order_control_events enable row level security/i);
    assert.match(sql, /revoke all on table public\.service_order_control_events from public, anon, authenticated/i);
    assert.match(sql, /grant select, insert on table public\.service_order_control_events to service_role/i);
    assert.doesNotMatch(sql, /grant[^;]*(?:update|delete)[^;]*service_order_control_events/i);
  });

  it("allows only the approved actions and requires a meaningful reason", () => {
    for (const action of [
      "order.edit_core", "order.assign", "order.change_status", "order.cancel", "order.restore",
      "order.archive", "order.approve_proof", "order.override_closure", "order.correct_references",
    ]) {
      assert.match(sql, new RegExp(`'${action.replace(".", "\\.")}'`));
    }
    assert.match(sql, /char_length\(btrim\(reason\)\) between 10 and 1000/i);
  });
});
