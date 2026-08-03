import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getDefaultAssignmentSettings,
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
      "selected_city",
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
    assert.ok(defaults.priorityOrder.includes("selected_city"));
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
});
