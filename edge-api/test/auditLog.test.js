import test from "node:test";
import assert from "node:assert/strict";
import {
  AUDIT_ACTIONS,
  mapAuditLog,
  normalizeAuditAction,
  parseAuditJson,
} from "../src/services/auditService.js";

test("normalizeAuditAction maps legacy English labels to stable keys", () => {
  assert.equal(normalizeAuditAction("Login"), AUDIT_ACTIONS.LOGIN);
  assert.equal(normalizeAuditAction("Assigned Technician"), AUDIT_ACTIONS.ASSIGNED_TECHNICIAN);
  assert.equal(normalizeAuditAction(AUDIT_ACTIONS.CHANGED_STATUS), AUDIT_ACTIONS.CHANGED_STATUS);
});

test("mapAuditLog parses stored JSON fields", () => {
  const mapped = mapAuditLog({
    id: 1,
    event_type: "order_status_change",
    actor_user_id: 3,
    actor_name: "Admin",
    actor_email: "admin@example.com",
    actor_role: "admin",
    target_type: "service_order",
    target_id: "12",
    target_label: "SO-12",
    action: "Changed Status",
    before_json: JSON.stringify({ status: "pending" }),
    after_json: JSON.stringify({ status: "completed" }),
    metadata_json: JSON.stringify({ source: "order_update" }),
    ip_address: "127.0.0.1",
    user_agent: "test",
    created_at: "2026-06-12 12:00:00",
  });

  assert.equal(mapped.action, AUDIT_ACTIONS.CHANGED_STATUS);
  assert.equal(mapped.before.status, "pending");
  assert.equal(mapped.after.status, "completed");
  assert.equal(mapped.metadata.source, "order_update");
});

test("parseAuditJson returns empty object for invalid JSON", () => {
  assert.deepEqual(parseAuditJson(""), {});
  assert.deepEqual(parseAuditJson("{bad"), {});
  assert.deepEqual(parseAuditJson({ source: "postgrest" }), { source: "postgrest" });
});
