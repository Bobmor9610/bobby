import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readTechnicianOrdersQuery } from "../src/services/technicianOrdersQuery.js";

const managerContext = {
  managerTechnicianId: 10,
  scopedTechnicianIds: [10, 11, 12],
  isRegionalLead: true,
};

describe("technician orders query contract", () => {
  it("accepts the canonical returns work queue", () => {
    const query = readTechnicianOrdersQuery(new URL("https://example.test/api/technician/orders?workQueue=returns"), {
      isRegionalLead: false, managerTechnicianId: 12, scopedTechnicianIds: [12],
    });
    assert.equal(query.filters.workQueue, "returns");
    assert.equal(query.filters.status, "");
  });
  it("defaults to a bounded first page and preserves legacy controls", () => {
    const query = readTechnicianOrdersQuery(new URL(
      "https://example.test/api/technician/orders?includeCompleted=true&completedLimit=500&limit=500&q=0500&from=2026-08-01&to=2026-08-20"
    ), { managerTechnicianId: 7, scopedTechnicianIds: [7], isRegionalLead: false });

    assert.deepEqual(query.pagination, { page: 1, pageSize: 100, offset: 0 });
    assert.equal(query.includeCompleted, true);
    assert.equal(query.completedPagination.pageSize, 100);
    assert.deepEqual(query.technicianIds, [7]);
    assert.equal(query.filters.search, "0500");
    assert.equal(query.filters.dateFrom, "2026-08-01");
    assert.equal(query.filters.dateTo, "2026-08-20");
  });

  it("lets a manager narrow only to self or a direct linked member", () => {
    const scoped = readTechnicianOrdersQuery(new URL(
      "https://example.test/api/technician/orders?technicianId=11&pageSize=500&unknown=client-metadata"
    ), managerContext);
    assert.deepEqual(scoped.technicianIds, [11]);
    assert.equal(scoped.pagination.pageSize, 100);

    assert.throws(
      () => readTechnicianOrdersQuery(
        new URL("https://example.test/api/technician/orders?technicianId=99"),
        managerContext
      ),
      (error) => error.status === 403
    );
  });

  it("keeps ordinary technicians self-scoped and rejects manager-only distribution", () => {
    const ordinary = { managerTechnicianId: 12, scopedTechnicianIds: [12], isRegionalLead: false };
    assert.deepEqual(
      readTechnicianOrdersQuery(new URL("https://example.test/api/technician/orders"), ordinary).technicianIds,
      [12]
    );
    assert.throws(
      () => readTechnicianOrdersQuery(new URL("https://example.test/api/technician/orders?technicianId=10"), ordinary),
      (error) => error.status === 403
    );
    assert.throws(
      () => readTechnicianOrdersQuery(new URL("https://example.test/api/technician/orders?assignmentState=pending_distribution"), ordinary),
      (error) => error.status === 403
    );
  });

  it("maps pending distribution to the manager and validates submitted filters", () => {
    const query = readTechnicianOrdersQuery(new URL(
      "https://example.test/api/technician/orders?assignmentState=pending_distribution&district=Al%20Olaya&search=05&source=zamil&status=return_request&city=Riyadh&dateFrom=2026-08-01&dateTo=2026-08-20&workQueue=follow-up&operationalDate=2026-08-20&slaRisk=true"
    ), managerContext);
    assert.deepEqual(query.technicianIds, [10]);
    assert.deepEqual(query.filters, {
      search: "05", source: "zamil", status: "return_request", city: "Riyadh", cityValues: [], district: "Al Olaya",
      acTypes: [], warehouseReceipt: "",
      dateFrom: "2026-08-01", dateTo: "2026-08-20", workQueue: "follow-up",
      operationalDate: "2026-08-20", slaRisk: true,
    });
  });

  it("accepts authorized multi-select filters and warehouse receipt state", () => {
    const query = readTechnicianOrdersQuery(new URL(
      "https://example.test/api/technician/orders?technicianIds=10,12&cities=Riyadh,Jeddah&status=pending,scheduled&acTypes=split,window&warehouseReceipt=received"
    ), managerContext);
    assert.deepEqual(query.technicianIds, [10, 12]);
    assert.equal(query.filters.status, "pending,scheduled");
    assert.deepEqual(query.filters.cityValues, ["Riyadh", "Jeddah"]);
    assert.deepEqual(query.filters.acTypes, ["split", "window"]);
    assert.equal(query.filters.warehouseReceipt, "received");
  });

  it("rejects malformed recognized values", () => {
    const invalidQueries = [
      "page=0", "page=x", "pageSize=0", "limit=no", "completedLimit=0",
      "includeCompleted=yes", "search=x", "search=ab%25", "status=unknown",
      "assignmentState=outside", "dateFrom=2026-02-30", "dateFrom=2026-08-21&dateTo=2026-08-20",
      "workQueue=everything", "operationalDate=bad", "slaRisk=1",
    ];
    for (const query of invalidQueries) {
      assert.throws(
        () => readTechnicianOrdersQuery(new URL(`https://example.test/api/technician/orders?${query}`), managerContext),
        (error) => error.status === 400,
        query
      );
    }
  });
});
