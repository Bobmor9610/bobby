// edge-api/test/dailyOrderFacts.test.js
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyOrderFacts } from "../src/services/dailyOrderFacts.js";

const DATE = "2026-11-29";
const base = { id: "1", technicianId: "7", scheduledDate: DATE, status: "scheduled", createdAt: "2026-11-28T09:00:00+03:00" };

describe("classifyOrderFacts", () => {
  it("marks a same-day emergency completed today as handled", () => {
    const facts = classifyOrderFacts({ ...base, priority: "urgent", createdAt: `${DATE}T08:00:00+03:00`, status: "completed", completedOnDate: true }, DATE);
    assert.equal(facts.cohort, "same_day_emergency");
    assert.equal(facts.outcome.completed, true);
    assert.equal(facts.emergencyHandledSameDay, true);
  });
  it("does not count an emergency completed the next day as handled", () => {
    const facts = classifyOrderFacts({ ...base, priority: "طارئ", createdAt: `${DATE}T22:00:00+03:00`, status: "completed", completedOnDate: false }, DATE);
    assert.equal(facts.cohort, "same_day_emergency");
    assert.equal(facts.emergencyHandledSameDay, false);
  });
  it("reports an open order without any recorded reason as awaiting_reason", () => {
    const facts = classifyOrderFacts(base, DATE);
    assert.equal(facts.outcome.key, "awaiting_reason");
    assert.equal(facts.outcome.reasonCategory, "awaiting_reason");
    assert.equal(facts.risks.awaiting_reason, true);
  });
  it("keeps an open order with a recorded reason open with its category", () => {
    const facts = classifyOrderFacts({ ...base, suspensionReason: "Customer not home" }, DATE);
    assert.equal(facts.outcome.key, "open");
    assert.equal(facts.outcome.reasonCategory, "operational_reason");
    assert.equal(facts.risks.awaiting_reason, false);
  });
  it("classifies a canceled order by its reason", () => {
    const facts = classifyOrderFacts({ ...base, status: "canceled", cancellationReason: "العميل ألغى" }, DATE);
    assert.equal(facts.outcome.key, "canceled");
    assert.equal(facts.outcome.reasonCategory, "customer_canceled");
  });
  it("puts a canceled order without a reason under awaiting_reason", () => {
    const facts = classifyOrderFacts({ ...base, status: "canceled" }, DATE);
    assert.equal(facts.outcome.key, "canceled");
    assert.equal(facts.outcome.reasonCategory, "awaiting_reason");
  });
  it("classifies prior backlog and unclassified orders", () => {
    assert.equal(classifyOrderFacts({ ...base, scheduledDate: "2026-11-27" }, DATE).cohort, "prior_backlog");
    assert.equal(classifyOrderFacts({ ...base, scheduledDate: "", taskDate: "", preferredDate: "" }, DATE).cohort, "unclassified");
  });
  it("uses the Riyadh calendar date of the creation instant for emergencies", () => {
    // 21:30 UTC on the 28th is 00:30 on the 29th in Riyadh.
    const facts = classifyOrderFacts({ ...base, priority: "emergency", createdAt: "2026-11-28T21:30:00Z" }, DATE);
    assert.equal(facts.cohort, "same_day_emergency");
  });
  it("does not require a reason for a returned order", () => {
    const facts = classifyOrderFacts({ ...base, status: "returned" }, DATE);
    assert.equal(facts.outcome.key, "returned");
    assert.equal(facts.outcome.reasonCategory, "");
    assert.equal(facts.risks.awaiting_reason, false);
  });
  it("treats a completed order that was not completed on the date as other_terminal without a reason", () => {
    const facts = classifyOrderFacts({ ...base, status: "completed", completedOnDate: false }, DATE);
    assert.equal(facts.outcome.key, "other_terminal");
    assert.equal(facts.outcome.reasonCategory, "");
    assert.equal(facts.risks.awaiting_reason, false);
  });
  it("keeps awaiting_reason for a canceled order without a reason", () => {
    const facts = classifyOrderFacts({ ...base, status: "canceled" }, DATE);
    assert.equal(facts.outcome.reasonCategory, "awaiting_reason");
    assert.equal(facts.risks.awaiting_reason, true);
  });
  it("falls back to the Riyadh date of completedAt when completedOnDate is absent", () => {
    const facts = classifyOrderFacts({ ...base, status: "completed", completedAt: "2026-11-28T21:30:00Z" }, DATE);
    assert.equal(facts.outcome.key, "completed");
  });
  describe("Riyadh midnight boundary for completedAt", () => {
    const completed = (completedAt) => classifyOrderFacts({ ...base, status: "completed", completedAt }, DATE);
    it("counts 23:59 Riyadh (20:59 UTC) as completed on the date", () => {
      const facts = completed("2026-11-29T20:59:00Z");
      assert.equal(facts.outcome.key, "completed");
      assert.equal(facts.outcome.completed, true);
    });
    it("does not count 00:01 Riyadh the next day (21:01 UTC) as completed on the date", () => {
      const facts = completed("2026-11-29T21:01:00Z");
      assert.equal(facts.outcome.completed, false);
      // Policy v3: still open at the end of D, so it is carried forward (as status_at_end says).
      assert.ok(["open", "awaiting_reason"].includes(facts.outcome.key), facts.outcome.key);
      assert.equal(facts.risks.late_closure, false);
    });
    it("counts 00:01 Riyadh on the date (21:01 UTC the day before) as completed on the date", () => {
      assert.equal(completed("2026-11-28T21:01:00Z").outcome.completed, true);
      assert.equal(completed("2026-11-28T20:59:00Z").outcome.completed, false);
    });
    it("handles an emergency completed at 23:59 Riyadh as same-day and one at 00:01 as not", () => {
      const emergency = { ...base, priority: "urgent", createdAt: `${DATE}T10:00:00+03:00`, status: "completed" };
      assert.equal(classifyOrderFacts({ ...emergency, completedAt: "2026-11-29T20:59:00Z" }, DATE).emergencyHandledSameDay, true);
      assert.equal(classifyOrderFacts({ ...emergency, completedAt: "2026-11-29T21:01:00Z" }, DATE).emergencyHandledSameDay, false);
    });
  });

  describe("deferred, returned and refunded outcomes", () => {
    it("classifies a reschedule request as deferred by the customer", () => {
      const facts = classifyOrderFacts({ ...base, customerAction: "reschedule_requested", rescheduleReason: "Customer travelling" }, DATE);
      assert.equal(facts.outcome.key, "deferred");
      assert.equal(facts.outcome.completed, false);
      assert.equal(facts.outcome.reasonCategory, "customer_deferred");
      assert.equal(facts.risks.awaiting_reason, false);
    });
    it("classifies a defer request as deferred", () => {
      assert.equal(classifyOrderFacts({ ...base, customer_action: "defer_requested" }, DATE).outcome.key, "deferred");
    });
    it("classifies returned and refunded orders as their own outcomes without a reason", () => {
      for (const status of ["returned", "refunded"]) {
        const facts = classifyOrderFacts({ ...base, status }, DATE);
        assert.equal(facts.outcome.key, status);
        assert.equal(facts.outcome.completed, false);
        assert.equal(facts.outcome.reasonCategory, "");
        assert.equal(facts.risks.awaiting_reason, false);
      }
    });
    it("keeps a recorded reason on a refunded order", () => {
      const facts = classifyOrderFacts({ ...base, status: "refunded", delayReason: "Unit out of stock" }, DATE);
      assert.equal(facts.outcome.key, "refunded");
      assert.equal(facts.outcome.reasonCategory, "operational_reason");
    });
  });
});

describe("recorded reasons from the report's add-reason action", () => {
  const open = { ...base, status: "scheduled" };
  const cases = [
    ["unreachable customer (reserved delayReason token)", { delayReason: "[unreachable]" }, "customer_unreachable"],
    ["customer asked to defer (customerAction)", { customerAction: "defer_requested" }, "customer_deferred"],
    ["operational reason (delayReason text)", { delayReason: "Parts not delivered" }, "operational_reason"],
  ];
  for (const [label, patch, category] of cases) {
    it(`${label} is not awaiting a reason`, () => {
      const facts = classifyOrderFacts({ ...open, ...patch }, DATE);
      assert.equal(facts.outcome.reasonCategory, category);
      assert.notEqual(facts.outcome.key, "awaiting_reason");
      assert.equal(facts.risks.awaiting_reason, false);
    });
  }
  it("accepts the snake_case delay_reason of a raw row", () => {
    assert.equal(classifyOrderFacts({ ...open, delay_reason: "Waiting for access" }, DATE).outcome.reasonCategory, "operational_reason");
  });
  it("typed text that merely starts with the token is an operational reason", () => {
    assert.equal(classifyOrderFacts({ ...open, delayReason: "[unreachable] but parts late" }, DATE).outcome.reasonCategory, "operational_reason");
    assert.equal(classifyOrderFacts({ ...open, delayReason: "[unreachable]", delayNote: "called twice" }, DATE).outcome.reasonCategory, "customer_unreachable");
  });
  it("a delay note alone does not count as a reason", () => {
    assert.equal(classifyOrderFacts({ ...open, delayNote: "call back" }, DATE).outcome.key, "awaiting_reason");
  });
});
