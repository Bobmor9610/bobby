import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  executeAutoUnassignmentPage,
  readLatestAssignmentEntry,
} from "../src/services/autoUnassignmentService.js";

function automaticEntry(id, overrides = {}) {
  return {
    id: `assignment-${id}`,
    type: "assignment",
    actor: "system",
    source: "excel_code",
    autoAssigned: true,
    technicianId: id + 1000,
    technicianName: `Technician ${id}`,
    message: `Automatic assignment ${id}`,
    createdAt: "2026-08-09T01:00:00.000Z",
    nestedEvidence: { match: "exact", sequence: id },
    ...overrides,
  };
}

function createRows(count, start = 1) {
  return Array.from({ length: count }, (_, offset) => {
    const id = start + offset;
    return {
      id,
      request_number: `SO-${id}`,
      technician_id: id + 1000,
      audit_log_json: JSON.stringify([
        automaticEntry(id),
        { id: `note-${id}`, type: "note", message: "A later note must not hide the assignment" },
      ]),
    };
  });
}

function createDb(rows, observed) {
  return {
    prepare(sql) {
      observed.queries.push(sql);
      return {
        bind(...bindings) {
          observed.bindings.push(bindings);
          return { async all() { return { results: rows }; } };
        },
      };
    },
  };
}

describe("automatic unassignment page", () => {
  it("finds the complete latest assignment entry rather than the final audit event", () => {
    const expected = automaticEntry(7, { customField: { keep: true } });
    assert.deepEqual(readLatestAssignmentEntry([
      automaticEntry(2),
      expected,
      { type: "status", message: "scheduled" },
    ]), expected);
  });

  it("turns 501 selected rows into one ordered 500-item conditional RPC payload", async () => {
    const observed = { queries: [], bindings: [], calls: [], workerWrites: 0 };
    const rows = createRows(501);
    const database = {
      operations: {
        async applyAutoUnassignmentBatch(payload) {
          observed.calls.push(payload);
          return {
            unassignments: payload.unassignments.map(({ orderId, expectedTechnicianId }) => ({
              orderId,
              previousTechnicianId: expectedTechnicianId,
            })),
            skipped: [],
          };
        },
      },
    };
    const actor = { id: 44, role: "operations_manager", name: "Ops" };
    const result = await executeAutoUnassignmentPage({
      db: createDb(rows, observed),
      database,
      actor,
      requestContext: { requestId: "request-5" },
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      afterOrderId: 0,
      taskDateSql: "COALESCE(scheduled_date, preferred_date, DATE(created_at))",
      now: () => "2026-08-09T10:00:00.000Z",
    });

    assert.equal(observed.calls.length, 1);
    assert.equal(observed.calls[0].unassignments.length, 500);
    assert.deepEqual(observed.calls[0].unassignments.map(({ orderId }) => orderId), Array.from({ length: 500 }, (_, i) => i + 1));
    assert.deepEqual(observed.calls[0].unassignments[0], {
      orderId: 1,
      requestNumber: "SO-1",
      expectedTechnicianId: 1001,
      expectedLatestAssignmentEntry: automaticEntry(1),
      eventType: "technician_assignment",
      action: "auto_unassigned_technician",
      auditEntry: {
        type: "assignment",
        actor: "operations_manager",
        source: "manual",
        autoAssigned: false,
        technicianId: null,
        technicianName: "",
        message: "تم إلغاء الإسناد التلقائي يدويًا من مدير العمليات.",
        createdAt: "2026-08-09T10:00:00.000Z",
      },
      metadata: { source: "auto_unassign", dateFrom: "2026-08-09", dateTo: "2026-08-10" },
    });
    assert.deepEqual(observed.calls[0].actor, actor);
    assert.deepEqual(observed.calls[0].requestContext, { requestId: "request-5" });
    assert.match(observed.queries[0], /technician_id IS NOT NULL/i);
    assert.match(observed.queries[0], /status NOT IN \('completed', 'canceled'\)/i);
    assert.match(observed.queries[0], /id > \?/i);
    assert.match(observed.queries[0], /ORDER BY id ASC/i);
    assert.match(observed.queries[0], /LIMIT 501/i);
    assert.deepEqual(observed.bindings[0], ["2026-08-09", "2026-08-10", 0]);
    assert.deepEqual(result, {
      removedCount: 500,
      skippedCount: 0,
      skippedOrders: [],
      completionStatus: "partial",
      hasMoreCandidates: true,
      pageLimit: 500,
      afterOrderId: 0,
      nextAfterOrderId: 500,
      scannedCount: 500,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
    });
  });

  it("reports a concurrent manual reassignment as skipped without Worker writes", async () => {
    const observed = { queries: [], bindings: [], calls: [], writes: 0 };
    const rows = createRows(3);
    const database = {
      operations: {
        async applyAutoUnassignmentBatch(payload) {
          observed.calls.push(payload);
          return {
            unassignments: [
              { orderId: 1, previousTechnicianId: 1001 },
              { orderId: 3, previousTechnicianId: 1003 },
            ],
            skipped: [{ orderId: 2, operation: "unassignment", reason: "state_changed_or_not_automatic" }],
          };
        },
      },
    };

    const result = await executeAutoUnassignmentPage({
      db: createDb(rows, observed),
      database,
      actor: { role: "admin" },
      requestContext: {},
      dateFrom: "2026-08-09",
      dateTo: "2026-08-09",
      taskDateSql: "DATE(created_at)",
      now: () => "2026-08-09T10:00:00.000Z",
    });

    assert.equal(observed.calls.length, 1);
    assert.equal(result.removedCount, 2);
    assert.equal(result.skippedCount, 1);
    assert.deepEqual(result.skippedOrders, [
      { orderId: 2, operation: "unassignment", reason: "state_changed_or_not_automatic" },
    ]);
    assert.equal(observed.writes, 0);
  });

  it("keeps exact skip totals while bounding details to 25", async () => {
    const observed = { queries: [], bindings: [], calls: [] };
    const rows = createRows(40, 1).map((row) => ({
      ...row,
      audit_log_json: JSON.stringify([{ type: "assignment", source: "manual", message: "manual" }]),
    }));
    const database = { operations: { async applyAutoUnassignmentBatch() { throw new Error("must not call empty RPC"); } } };

    const result = await executeAutoUnassignmentPage({
      db: createDb(rows, observed), database, actor: { role: "admin" },
      dateFrom: "2026-08-09", dateTo: "2026-08-09", taskDateSql: "DATE(created_at)",
    });

    assert.equal(result.removedCount, 0);
    assert.equal(result.skippedCount, 40);
    assert.equal(result.skippedOrders.length, 25);
    assert.equal(observed.calls.length, 0);
  });

  it("fails closed when the conditional RPC is absent", async () => {
    const observed = { queries: [], bindings: [] };
    await assert.rejects(
      executeAutoUnassignmentPage({
        db: createDb(createRows(1), observed),
        database: { operations: {} },
        actor: { role: "admin" },
        dateFrom: "2026-08-09",
        dateTo: "2026-08-09",
        taskDateSql: "DATE(created_at)",
      }),
      (error) => error?.status === 503 && error?.code === "ASSIGNMENT_TRANSACTION_RPC_REQUIRED"
    );
  });
});
