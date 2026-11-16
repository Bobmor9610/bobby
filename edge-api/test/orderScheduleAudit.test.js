import assert from "node:assert/strict";
import { it } from "node:test";
import { buildOrderScheduleAudit } from "../src/services/orderControlPolicy.js";

it("retains old and new appointment and the operator's reason without losing the old note", () => {
  const existing = { scheduled_date: "2026-11-13", scheduled_time: "08:00", coordination_note: "Original arrangement" };
  const audit = buildOrderScheduleAudit(existing, { scheduledDate: "2026-11-14", scheduledTime: "10:00", coordinationNote: "Customer requested afternoon" });
  assert.deepEqual(audit, {
    before: { scheduledDate: "2026-11-13", scheduledTime: "08:00", coordinationNote: "Original arrangement" },
    after: { scheduledDate: "2026-11-14", scheduledTime: "10:00", coordinationNote: "Customer requested afternoon" },
    reason: "Customer requested afternoon",
  });
  assert.equal(existing.coordination_note, "Original arrangement");
});

it("keeps a missing reason empty instead of inventing an explanation", () => {
  const audit = buildOrderScheduleAudit({ scheduled_date: "2026-11-13" }, { scheduledDate: "2026-11-14", scheduledTime: "", coordinationNote: "" });
  assert.equal(audit.reason, "");
  assert.equal(audit.before.coordinationNote, "");
  assert.equal(audit.after.scheduledTime, "");
});
