import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeAreaText,
  normalizeInternalAreaClusters,
  normalizeServiceTimeStandards,
  readInternalAreaClusters,
  readOperationsSummary,
  readServiceTimeStandards,
} from "../src/services/dashboardService.js";

function mockDatabase(operations = {}) {
  return { operations };
}

describe("operations reads", () => {
  it("maps summary row counts to numeric dashboard fields", async () => {
    const summary = await readOperationsSummary(
      {},
      mockDatabase({
        getOperationsSummaryRow: async () => ({
          total_orders: "12",
          pending_orders: "3",
          active_orders: 4,
          completed_orders: "5",
          in_transit_orders: null,
          canceled_orders: "1",
          return_request_orders: "2",
          return_overdue_orders: undefined,
          total_devices: "17",
        }),
      })
    );

    assert.deepEqual(summary, {
      totalOrders: 12,
      pendingOrders: 3,
      activeOrders: 4,
      completedOrders: 5,
      inTransitOrders: 0,
      canceledOrders: 1,
      returnRequestOrders: 2,
      returnOverdueOrders: 0,
      totalDevices: 17,
    });
  });

  it("normalizes and sorts service time standards", async () => {
    const standards = await readServiceTimeStandards(
      {},
      mockDatabase({
        listServiceTimeStandardRows: async () => ({
          results: [
            { standard_key: "return", label: "Return", ar_label: "استرجاع", duration_minutes: "45", sort_order: 2 },
            { standard_key: "", label: "Broken", ar_label: "مكسور", duration_minutes: 10, sort_order: 1 },
            { standard_key: "install", label: "Install", ar_label: "تركيب", duration_minutes: "90", sort_order: 1 },
          ],
        }),
      })
    );

    assert.deepEqual(standards, [
      { standardKey: "install", label: "Install", arLabel: "تركيب", durationMinutes: 90, sortOrder: 1 },
      { standardKey: "return", label: "Return", arLabel: "استرجاع", durationMinutes: 45, sortOrder: 2 },
    ]);
  });

  it("normalizes and deduplicates internal area clusters", async () => {
    const clusters = await readInternalAreaClusters(
      {},
      mockDatabase({
        listInternalAreaClusterRows: async () => ({
          results: [
            { city: "Riyadh", district: "North", area_key: "riyadh-north", label: "Riyadh North", ar_label: "شمال الرياض", sort_order: 2 },
            { city: " riyadh ", district: " NORTH ", area_key: "duplicate", label: "Duplicate", ar_label: "مكرر", sort_order: 1 },
            { city: "Dammam", district: "West", area_key: "", label: "Dammam West", ar_label: "", sort_order: 1 },
            { city: "", district: "Missing", area_key: "bad", label: "Bad", ar_label: "سيء", sort_order: 3 },
          ],
        }),
      })
    );

    assert.deepEqual(clusters, [
      { city: "Dammam", district: "West", areaKey: "Dammam West", label: "Dammam West", arLabel: "Dammam West", sortOrder: 1 },
      { city: "Riyadh", district: "North", areaKey: "riyadh-north", label: "Riyadh North", arLabel: "شمال الرياض", sortOrder: 2 },
    ]);
  });

  it("normalizes standalone service standards and area text", () => {
    assert.deepEqual(normalizeServiceTimeStandards(null), []);
    assert.equal(normalizeAreaText("  North Riyadh  "), "north riyadh");
  });

  it("normalizes standalone internal area cluster input", () => {
    assert.deepEqual(normalizeInternalAreaClusters([{ city: "Jeddah", district: "Central" }]), [
      {
        city: "Jeddah",
        district: "Central",
        areaKey: "jeddah::central",
        label: "jeddah::central",
        arLabel: "jeddah::central",
        sortOrder: 1,
      },
    ]);
  });
});
