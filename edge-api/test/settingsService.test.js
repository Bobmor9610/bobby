import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildVpsAutomaticAssignmentPageRequest,
  buildVpsAutomaticAssignmentRunSummary,
  getDefaultAssignmentSettings,
  getVpsAutomaticAssignmentRunOutcome,
  getVpsAutomaticAssignmentDueState,
  normalizeAssignmentSettings,
  writeAssignmentSettings,
} from "../src/services/settingsService.js";

describe("assignment settings", () => {
  it("falls back to safe defaults for invalid values", () => {
    const normalized = normalizeAssignmentSettings({
      enabled: "yes",
      mode: "unknown",
      dateRange: "forever",
      smartCoverageEnabled: false,
      respectAreaAvailability: false,
      strictness: "unsafe",
      priorityOrder: ["selected_city", "invalid", "lowest_load"],
    });

    assert.equal(normalized.enabled, true);
    assert.equal(normalized.mode, "excel_code");
    assert.equal(normalized.dateRange, "today_tomorrow");
    assert.equal(normalized.smartCoverageEnabled, false);
    assert.equal(normalized.respectAreaAvailability, false);
    assert.equal(normalized.respectDailyCapacity, true);
    assert.equal(normalized.strictness, "balanced");
    assert.deepEqual(normalized.priorityOrder, [
      "lowest_load",
      "area_availability",
      "smart_coverage",
      "remaining_capacity",
      "technician_availability",
    ]);
  });

  it("keeps the default assignment settings contract stable", () => {
    const defaults = getDefaultAssignmentSettings();

    assert.equal(defaults.enabled, false);
    assert.equal(defaults.executionMode, "manual");
    assert.equal(defaults.automationIntervalMinutes, 15);
    assert.equal(defaults.runOnNewOrders, true);
    assert.equal(defaults.mode, "excel_code");
    assert.equal(defaults.dateRange, "today_tomorrow");
    assert.equal(defaults.smartCoverageEnabled, true);
    assert.equal(defaults.respectAreaAvailability, true);
    assert.equal(defaults.respectTeamAvailability, true);
    assert.equal(defaults.respectDailyCapacity, true);
    assert.equal(defaults.allowOverCapacityFallback, false);
    assert.equal(defaults.reviewUncertainMatches, true);
    assert.equal(defaults.strictness, "balanced");
    assert.ok(defaults.priorityOrder.includes("smart_coverage"));
    assert.ok(defaults.priorityOrder.includes("remaining_capacity"));
    assert.ok(!defaults.priorityOrder.includes("selected_city"));
  });

  it("normalizes VPS automation fields and interval boundaries", () => {
    const normalized = normalizeAssignmentSettings({
      enabled: true,
      executionMode: "vps_automatic",
      automationIntervalMinutes: 2,
      runOnNewOrders: false,
      lastAutomaticRunStatus: "partial",
    });

    assert.equal(normalized.executionMode, "vps_automatic");
    assert.equal(normalized.automationIntervalMinutes, 5);
    assert.equal(normalized.runOnNewOrders, false);
    assert.equal(normalized.lastAutomaticRunStatus, "partial");
  });

  it("preserves the exact bounded VPS continuation contract", () => {
    const normalized = normalizeAssignmentSettings({
      lastAutomaticRunSummary: {
        scannedCount: 500,
        assignedCount: 470,
        reviewCount: 20,
        unassignedCount: 10,
        failedCount: 0,
        dateFrom: "2026-08-09-extra",
        dateTo: "2026-08-10-extra",
        mode: "coverage_only",
        afterOrderId: 0,
        nextAfterOrderId: 9182,
        hasMoreCandidates: true,
      },
    });

    assert.deepEqual(normalized.lastAutomaticRunSummary, {
      scannedCount: 500,
      assignedCount: 470,
      reviewCount: 20,
      unassignedCount: 10,
      failedCount: 0,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "coverage_only",
      afterOrderId: 0,
      nextAfterOrderId: 9182,
      hasMoreCandidates: true,
      retryPending: false,
    });
  });

  it("advances exactly one saved VPS page with the original range and mode", () => {
    assert.deepEqual(buildVpsAutomaticAssignmentPageRequest({
      lastAutomaticRunStatus: "partial",
      lastAutomaticRunSummary: {
        hasMoreCandidates: true,
        nextAfterOrderId: 9182,
        dateFrom: "2026-08-09",
        dateTo: "2026-08-10",
        mode: "coverage_only",
      },
    }), {
      afterOrderId: 9182,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "coverage_only",
    });
    assert.deepEqual(buildVpsAutomaticAssignmentPageRequest({
      lastAutomaticRunStatus: "success",
      lastAutomaticRunSummary: { hasMoreCandidates: false, nextAfterOrderId: null },
    }), {});
    assert.deepEqual(buildVpsAutomaticAssignmentPageRequest({
      lastAutomaticRunStatus: "partial",
      lastAutomaticRunSummary: {
        failedCount: 1,
        hasMoreCandidates: false,
        afterOrderId: 500,
        nextAfterOrderId: null,
        dateFrom: "2026-08-09",
        dateTo: "2026-08-10",
        mode: "excel_then_coverage",
      },
    }), {
      afterOrderId: 500,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "excel_then_coverage",
    });
  });

  it("reports a VPS page as partial when continuation or failures remain", () => {
    assert.deepEqual(getVpsAutomaticAssignmentRunOutcome(true, {
      hasMoreCandidates: true,
      failedCount: 0,
      errors: [],
    }), { status: "partial", error: "More assignment candidates remain" });
    assert.deepEqual(getVpsAutomaticAssignmentRunOutcome(true, {
      hasMoreCandidates: false,
      failedCount: 1,
      errors: [{ message: "one row failed" }],
    }), { status: "partial", error: "one row failed" });
    assert.deepEqual(getVpsAutomaticAssignmentRunOutcome(true, {
      hasMoreCandidates: false,
      failedCount: 0,
    }), { status: "success", error: "" });
  });

  it("retries the exact same page after an HTTP 503 assignment failure", () => {
    const failedResponse = {
      message: "Required assignment transaction RPC is unavailable",
      code: "ASSIGNMENT_TRANSACTION_RPC_REQUIRED",
      afterOrderId: 500,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "coverage_only",
      hasMoreCandidates: true,
      nextAfterOrderId: 1000,
      scannedCount: 500,
    };
    const savedSummary = buildVpsAutomaticAssignmentRunSummary(false, failedResponse, null);
    const nextRequest = buildVpsAutomaticAssignmentPageRequest({
      lastAutomaticRunStatus: "failed",
      lastAutomaticRunSummary: savedSummary,
    });

    assert.equal(savedSummary.retryPending, true);
    assert.deepEqual(nextRequest, {
      afterOrderId: 500,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "coverage_only",
    });
  });

  it("runs VPS automation after the interval and blocks concurrent runs", () => {
    const now = new Date("2026-07-17T20:30:00.000Z");
    const due = getVpsAutomaticAssignmentDueState({
      enabled: true,
      executionMode: "vps_automatic",
      automationIntervalMinutes: 15,
      lastAutomaticRunAt: "2026-07-17T20:00:00.000Z",
      lastAutomaticRunStatus: "success",
    }, now);
    const running = getVpsAutomaticAssignmentDueState({
      enabled: true,
      executionMode: "vps_automatic",
      lastAutomaticRunAt: "2026-07-17T20:25:00.000Z",
      lastAutomaticRunStatus: "running",
    }, now);

    assert.equal(due.due, true);
    assert.equal(running.due, false);
    assert.equal(running.reason, "run_in_progress");
  });

  it("writes assignment settings through the database adapter", async () => {
    let storedJson = "";
    const database = {
      settings: {
        upsertAssignmentSettingsRow: async ({ settingsJson }) => {
          storedJson = settingsJson;
        },
        getAssignmentSettingsRow: async () => ({
          settings_json: storedJson,
          updated_at: "2026-07-17T20:30:00.000Z",
        }),
      },
    };

    const result = await writeAssignmentSettings({}, {
      enabled: true,
      executionMode: "vps_automatic",
    }, database);

    assert.equal(result.enabled, true);
    assert.equal(result.executionMode, "vps_automatic");
    assert.equal(JSON.parse(storedJson).enabled, true);
  });

  it("writes conditionally when the editor supplies the loaded updatedAt and reports a stale row", async () => {
    let storedJson = JSON.stringify({ enabled: true });
    let storedAt = "2026-11-16T09:20:40.024397+00:00";
    const calls = [];
    const database = {
      settings: {
        upsertAssignmentSettingsRow: async () => { throw new Error("unconditional upsert must not run"); },
        updateAssignmentSettingsRowIfCurrent: async ({ settingsJson, expectedUpdatedAt }) => {
          calls.push(expectedUpdatedAt);
          if (expectedUpdatedAt !== storedAt) return null;
          storedJson = settingsJson;
          storedAt = "2026-11-16T09:21:00.000Z";
          return { id: 1 };
        },
        getAssignmentSettingsRow: async () => ({ settings_json: storedJson, updated_at: storedAt }),
      },
    };

    const stale = await writeAssignmentSettings({}, { enabled: false }, database, { expectedUpdatedAt: "2026-11-16T09:00:00.000Z" });
    assert.equal(stale, null);
    assert.equal(JSON.parse(storedJson).enabled, true);

    const saved = await writeAssignmentSettings({}, { enabled: false }, database, { expectedUpdatedAt: "2026-11-16T09:20:40.024397+00:00" });
    assert.equal(saved.enabled, false);
    assert.equal(saved.updatedAt, "2026-11-16T09:21:00.000Z");
    assert.deepEqual(calls, ["2026-11-16T09:00:00.000Z", "2026-11-16T09:20:40.024397+00:00"]);
  });
});
