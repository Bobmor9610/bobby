import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createD1DatabaseAdapter } from "../src/services/d1.js";

const legacyColumns = [
  "customer_name", "request_number", "phone", "secondary_phone", "whatsapp_phone", "district", "city", "address",
  "address_text", "landmark", "map_link", "ac_type", "service_category", "standard_duration_minutes", "work_started_at",
  "completion_note", "delay_reason", "delay_note", "work_type", "ac_count", "status", "priority", "delivery_type",
  "preferred_date", "preferred_time", "scheduled_date", "scheduled_time", "coordination_note", "source", "notes",
  "customer_action", "reschedule_reason", "cancellation_reason", "canceled_at", "completed_at", "approval_status",
  "proof_status", "approved_at", "approved_by", "client_signature", "zamil_closure_status", "zamil_close_requested_at",
  "zamil_otp_code", "zamil_otp_submitted_at", "zamil_closed_at", "suspension_reason", "suspension_note", "suspended_at",
  "exception_status", "audit_log_json", "technician_id", "copper_meters", "base_included", "extras_total",
  "service_items_json", "created_by_user_id",
];
const providerColumns = ["provider_id", "import_source", "external_order_id", "external_work_order_id", "zamil_status", "return_phase", "return_started_at", "return_deadline", "return_source"];

function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  const wrap = (sql, bindings = []) => ({
    sql,
    bind: (...nextBindings) => wrap(sql, nextBindings),
    first: async () => sqlite.prepare(sql).get(...bindings) || null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bindings) }),
    run: async () => {
      const result = sqlite.prepare(sql).run(...bindings);
      return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
    },
  });
  return {
    sqlite,
    prepare: (sql) => wrap(sql),
    batch: async (statements) => {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

test("D1 restores every archived order field with its original id in one transaction", async () => {
  const db = createSqliteD1();
  const serviceColumns = [...legacyColumns, ...providerColumns, "created_at", "updated_at"];
  const archiveColumns = ["original_order_id", ...legacyColumns, ...providerColumns, "original_created_at", "original_updated_at", "archived_at", "archive_reason"];
  db.sqlite.exec(`CREATE TABLE service_orders (id INTEGER PRIMARY KEY, ${serviceColumns.map((name) => `${name} TEXT`).join(", ")})`);
  db.sqlite.exec(`CREATE TABLE service_order_archives (id INTEGER PRIMARY KEY, ${archiveColumns.map((name) => `${name} TEXT`).join(", ")})`);
  const fixture = Object.fromEntries(archiveColumns.map((name) => [name, `${name}-value`]));
  Object.assign(fixture, { original_order_id: 47, customer_name: "Archive Customer", phone: "0500000047", status: "completed", canceled_at: "2026-08-01T10:00:00Z", completed_at: "2026-08-02T10:00:00Z", audit_log_json: '[{"type":"completed"}]', service_items_json: '[{"type":"split","quantity":2}]', provider_id: "zamil", external_work_order_id: "WO-47", original_created_at: "2026-07-01T08:00:00Z" });
  db.sqlite.prepare(`INSERT INTO service_order_archives (id, ${archiveColumns.join(", ")}) VALUES (?, ${archiveColumns.map(() => "?").join(", ")})`).run(9, ...archiveColumns.map((name) => fixture[name]));
  const result = await createD1DatabaseAdapter({ DB: db }).orderArchives.restoreById(9);
  const restored = db.sqlite.prepare("SELECT * FROM service_orders WHERE id = 47").get();
  assert.deepEqual(result, { outcome: "restored", order_id: 47 });
  assert.equal(restored.customer_name, "Archive Customer");
  assert.equal(restored.phone, "0500000047");
  assert.equal(restored.audit_log_json, '[{"type":"completed"}]');
  assert.equal(restored.service_items_json, '[{"type":"split","quantity":2}]');
  assert.equal(restored.provider_id, "zamil");
  assert.equal(restored.external_work_order_id, "WO-47");
  assert.equal(restored.created_at, "2026-07-01T08:00:00Z");
  assert.equal(restored.status, "pending");
  assert.equal(restored.canceled_at, null);
  assert.equal(restored.completed_at, null);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM service_order_archives").get().count, 0);
});
