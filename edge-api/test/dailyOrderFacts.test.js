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
});
