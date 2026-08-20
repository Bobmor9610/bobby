import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canManageOrderArchive } from "../src/services/archiveAccessPolicy.js";

describe("order archive access policy", () => {
  it("rejects both regional managers and ordinary technicians", () => {
    assert.equal(canManageOrderArchive({ role: "technician", teamRole: "manager" }), false);
    assert.equal(canManageOrderArchive({ role: "technician", teamRole: "member" }), false);
  });

  it("allows only the existing internal import roles", () => {
    for (const role of ["admin", "operations_manager", "customer_service", "excel_uploader"]) {
      assert.equal(canManageOrderArchive({ role }), true, role);
    }
    assert.equal(canManageOrderArchive({ role: "customer" }), false);
  });
});
