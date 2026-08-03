import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";
import { json, readJson } from "../src/modules/responseHelpers.js";

function createProviderSyncOrders() {
  return createServiceOrdersService({
    json,
    readJson,
  }).providerSyncOrders;
}

function createOrders(count) {
  return Array.from({ length: count }, (_, index) => ({
    externalOrderId: `SO-${index + 1}`,
    externalWorkOrderId: `WO-${index + 1}`,
    customerName: "Test Customer",
    city: "Dammam",
    status: "scheduled",
  }));
}

describe("provider sync orders", () => {
  it("rejects large actual upsert batches before database work", async () => {
    const providerSyncOrders = createProviderSyncOrders();
    const request = new Request("https://api.example.test/api/provider-sync/orders", {
      method: "POST",
      headers: {
        Authorization: "Bearer sync-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        providerId: "zamil",
        source: "desktop-sync",
        dryRun: false,
        mode: "upsert",
        orders: createOrders(26),
      }),
    });

    const response = await providerSyncOrders(request, { SYNC_TOKEN: "sync-secret" });
    const body = await response.json();

    assert.equal(response.status, 413);
    assert.equal(body.maxOrders, 25);
    assert.equal(body.received, 26);
    assert.equal(body.dryRun, false);
    assert.equal(body.mode, "upsert");
  });

  it("matches legacy orders by request_number when external ids are missing", async () => {
    const providerSyncOrders = createProviderSyncOrders();
    const request = new Request("https://api.example.test/api/provider-sync/orders", {
      method: "POST",
      headers: {
        Authorization: "Bearer sync-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        providerId: "zamil",
        source: "desktop-sync",
        dryRun: true,
        mode: "upsert",
        orders: createOrders(1),
      }),
    });
    const env = {
      SYNC_TOKEN: "sync-secret",
      DB: {
        prepare(sql) {
          return {
            bind() {
              return {
                async all() {
                  if (sql.includes("request_number IN")) {
                    return {
                      results: [
                        {
                          id: 77,
                          request_number: "SO-1",
                          external_order_id: "",
                          external_work_order_id: "",
                          status: "scheduled",
                        },
                      ],
                    };
                  }
                  return { results: [] };
                },
              };
            },
          };
        },
      },
    };

    const response = await providerSyncOrders(request, env);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.summary.updated, 1);
    assert.equal(body.summary.inserted, 0);
    assert.equal(body.items[0].action, "would_update");
  });
});
