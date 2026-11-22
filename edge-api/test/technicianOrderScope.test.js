import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterTechnicianOrderRows,
  paginateTechnicianOrderRows,
} from "../src/services/ordersService.js";

describe("technician order server-side scopes", () => {
  const rows = [
    { id: 8, status: "scheduled", scheduled_date: "2026-08-08" },
    { id: 7, status: "completed", scheduled_date: "2026-08-04" },
    { id: 6, status: "completed", scheduled_date: "2026-08-03" },
    { id: 5, status: "scheduled", scheduled_date: "2026-08-03" },
    { id: 4, status: "scheduled", scheduled_date: "2026-08-08", return_phase: "open" },
    { id: 3, status: "scheduled", scheduled_date: "2026-08-08", zamil_closure_status: "requested" },
    { id: 2, status: "return", scheduled_date: "2026-08-08" },
  ];

  it("applies completion dates to imported exception rows before merging", () => {
    assert.deepEqual(
      filterTechnicianOrderRows(rows, {
        status: "completed",
        dateFrom: "2026-08-04",
        dateTo: "2026-08-04",
      }).map((row) => row.id),
      [7],
    );
  });

  it("keeps today's open orders and every pending OTP in the closure queue", () => {
    const closureRows = [
      ...rows,
      { id: 9, status: "completed", scheduled_date: "2026-08-01", zamil_closure_status: "requested" },
      { id: 10, status: "suspended", scheduled_date: "2026-08-08", zamil_closure_status: "requested" },
    ];
    assert.deepEqual(
      filterTechnicianOrderRows(closureRows, { operationalDate: "2026-08-08", workQueue: "closure" }).map((row) => row.id),
      [8, 3, 9],
    );
  });

  it("applies follow-up and return queues before pagination", () => {
    assert.deepEqual(
      filterTechnicianOrderRows(rows, {
        status: "scheduled,return",
        operationalDate: "2026-08-04",
        workQueue: "follow-up",
      }).map((row) => row.id),
      [5, 4, 3, 2],
    );
    assert.deepEqual(
      filterTechnicianOrderRows(rows, {
        status: "scheduled,return",
        workQueue: "returns",
      }).map((row) => row.id),
      [4, 2],
    );
  });

  it("paginates only after assigned and exception rows have been merged", () => {
    const page = paginateTechnicianOrderRows(
      [{ id: 9 }, { id: 7 }, { id: 5 }],
      [{ id: 10 }, { id: 8 }, { id: 7 }],
      { offset: 2, pageSize: 3 },
    );
    assert.deepEqual(page.results.map((row) => row.id), [8, 7, 5]);
    assert.equal(page.hasMore, false);
  });
});
