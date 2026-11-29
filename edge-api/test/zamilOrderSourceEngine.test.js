import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createZamilOrderSourceEngine,
  formatZamilSourceDate,
  mapRecordToImportOrder,
  resolveZamilCreatedDate,
  resolveZamilTaskDate,
  resolveZamilTaskDateInfo,
} from "../src/sync/sources/zamil/zamilOrderSourceEngine.js";

describe("zamil order source engine", () => {
  for (const [name, records, paginationInfo, options, env, error, expectedCalls] of [
    ["repeated page", [{ id: 42 }], {}, { maxRows: 10 }, {}, /repeated page/, 2],
    ["reported row limit", [{ id: 42 }], { totalRecords: 11 }, { maxRows: 10 }, {}, /row limit/, 1],
    ["actual row limit", [{ id: 42 }, { id: 43 }], {}, { maxRows: 1 }, {}, /row limit/, 1],
    ["page limit", [{ id: 42 }], {}, { maxRows: 10 }, { ZAMIL_SOURCE_SYNC_MAX_PAGES: 1 }, /page limit/, 1],
  ]) {
    it(`rejects a bounded export with a ${name}`, async () => {
      let calls = 0;
      const engine = createZamilOrderSourceEngine({
        requestZamil: async () => {
          calls += 1;
          return { body: { records, paginationInfo } };
        },
      });
      await assert.rejects(engine.fetchPreview(env, options), error);
      assert.equal(calls, expectedCalls);
    });
  }

  it("fetches and maps one work order for bounded reconciliation", async () => {
    const paths = [];
    const engine = createZamilOrderSourceEngine({
      requestZamil: async (_env, path) => {
        paths.push(path);
        return {
          body: {
            workOrder: {
              id: "52216241355",
              salesOrder: { id: "12345" },
              selectedInstallationDate: "2026-08-30",
              createdAt: { format: "29-08-2026 09:00" },
              statusText: "Completed",
              customer: { name: "Customer", phoneNumber: "0500000000" },
              shippingAddress: {
                phoneNumber: "0500000000",
                city: { name: "Riyadh" },
                address: "District, Riyadh",
              },
              items: [{ quantity: 1, product: { name: "Split AC", category: { name: "split" } } }],
            },
          },
        };
      },
    });

    const order = await engine.fetchOrderById({}, "52216241355", {
      scope: "task_reconciliation",
    });

    assert.deepEqual(paths, ["installation-teams/work-orders/52216241355"]);
    assert.equal(order.woId, "52216241355");
    assert.equal(order.externalStatus, "Completed");
    assert.equal(order.importMeta.syncScope, "task_reconciliation");
  });

  it("normalizes day-first, year-first, and object date values", () => {
    assert.equal(formatZamilSourceDate("15-07-2026 09:00"), "2026-07-15");
    assert.equal(formatZamilSourceDate("2026-07-15T08:00:00Z"), "2026-07-15");
    assert.equal(formatZamilSourceDate({ format: "16-07-2026" }), "2026-07-16");
  });

  it("uses installation dates before delivery dates for task date", () => {
    assert.equal(
      resolveZamilTaskDate({
        selectedInstallationDate: "2026-07-15",
        selectedDeliveryDate: "2026-07-16",
      }),
      "2026-07-15"
    );
    assert.deepEqual(
      resolveZamilTaskDateInfo({
        selectedDeliveryDate: "2026-07-16",
        createdAt: { format: "15-07-2026 09:00" },
      }),
      { date: "2026-07-16", basis: "delivery" }
    );
    assert.equal(resolveZamilCreatedDate({ createdAt: { format: "15-07-2026 09:00" } }), "2026-07-15");
  });

  it("maps Zamil API records with explicit taskDate metadata", async () => {
    const engine = createZamilOrderSourceEngine({
      requestZamil: async (_env, path) => {
        assert.match(path, /from=2026-07-16/);
        assert.match(path, /to=2026-07-17/);
        return {
        body: {
          records: [
            {
              id: "52216241355",
              salesOrder: { id: "12345" },
              selectedInstallationDate: "2026-07-15",
              createdAt: { format: "17-07-2026 02:11:50 am" },
              statusText: "Scheduled",
              customer: { name: "Customer", phoneNumber: "0500000000" },
              shippingAddress: {
                phoneNumber: "0500000000",
                city: { name: "Dammam" },
                address: "District, Dammam",
              },
              items: [{ quantity: 2, product: { name: "Split AC", category: { name: "split" } } }],
            },
          ],
          paginationInfo: { totalRecords: 1, numberOfPages: 1 },
        },
      };
      },
    });

    const preview = await engine.fetchPreview({}, { scope: "created_recent", queryParams: { from: "2026-07-16", to: "2026-07-17" } });

    assert.equal(preview.summary.validOrders, 1);
    assert.equal(preview.orders[0].taskDate, "2026-07-15");
    assert.equal(preview.orders[0].preferredDate, "2026-07-15");
    assert.equal(preview.orders[0].importMeta.taskDate, "2026-07-15");
    assert.equal(preview.orders[0].importMeta.taskDateBasis, "installation");
    assert.equal(preview.orders[0].importMeta.sourceCreatedDate, "2026-07-17");
    assert.equal(preview.orders[0].importMeta.syncScope, "created_recent");
    assert.equal(preview.orders[0].woId, "52216241355");
  });

  it("maps delivery-only Zamil records as delivery work", () => {
    const order = mapRecordToImportOrder(
      {
        id: "56412931891",
        salesOrder: { id: "56412903829" },
        selectedDeliveryDate: "2026-07-23",
        statusText: "Rescheduled",
        hasInstallation: false,
        deliveredBy: "installationTeamDelivery",
        statuses: [{ status: "pickUpRequested", statusText: "Pick Up Requested" }],
        customer: { name: "Mohammed", phoneNumber: "0533388335" },
        shippingAddress: {
          phoneNumber: "0533388335",
          city: { name: "Al-hassa" },
          address: "حي الإسكان الأول, Al-hassa",
        },
        items: [{
          quantity: 1,
          hasInstallation: false,
          installationFees: 0,
          salesOrderItem: { hasInstallationFees: false, installationFees: 0 },
          product: { name: "Zamil Oasis - Split AC", category: { name: "split" } },
        }],
      },
      { rowNumber: 1 }
    );

    assert.equal(order.importMeta.taskDateBasis, "delivery");
    assert.equal(order.workType, "Delivery");
    assert.equal(order.deliveryType, "standard");
    assert.match(order.notes, /Task date basis: delivery/);
  });

  it("keeps Zamil records with an installation task date as installation work", () => {
    const order = mapRecordToImportOrder(
      {
        id: "57633946982",
        salesOrder: { id: "57633877898" },
        selectedInstallationDate: "2026-07-25",
        selectedDeliveryDate: "2026-07-24",
        statusText: "Scheduled",
        hasInstallation: false,
        deliveredBy: "installationTeamDelivery",
        customer: { name: "Customer", phoneNumber: "0500000000" },
        shippingAddress: {
          phoneNumber: "0500000000",
          city: { name: "Dammam" },
          address: "District, Dammam",
        },
        items: [{
          quantity: 1,
          hasInstallation: false,
          installationFees: 0,
          salesOrderItem: { hasInstallationFees: false, installationFees: 0 },
          product: { name: "Zamil Oasis - Split AC", category: { name: "split" } },
        }],
      },
      { rowNumber: 1 }
    );

    assert.equal(order.importMeta.taskDateBasis, "installation");
    assert.equal(order.workType, "Installation");
    assert.equal(order.deliveryType, "none");
  });
});
