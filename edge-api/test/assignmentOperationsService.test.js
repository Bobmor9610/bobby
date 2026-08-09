import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signJwt } from "../src/services/authService.js";
import { createAuthRequestHelpers } from "../src/middleware/authRequest.js";
import {
  ASSIGNMENT_OPERATION_ROLES,
  buildAssignmentPageRetryContract,
  buildAssignmentReviewFingerprint,
  getAssignmentOperationRoles,
  parseAssignmentPageRequest,
  readAutoAssignmentCandidatePage,
} from "../src/services/assignmentOperationsService.js";

describe("assignment operations service", () => {
  it("accepts only absent or non-negative safe integer assignment cursors", () => {
    assert.deepEqual(parseAssignmentPageRequest({}), { afterOrderId: 0 });
    assert.deepEqual(parseAssignmentPageRequest({ afterOrderId: 0 }), { afterOrderId: 0 });
    assert.deepEqual(parseAssignmentPageRequest({ afterOrderId: 9182 }), { afterOrderId: 9182 });

    for (const afterOrderId of [-1, 1.5, "12", "bad", Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(
        () => parseAssignmentPageRequest({ afterOrderId }),
        (error) => error?.status === 400 && error?.code === "INVALID_ASSIGNMENT_CURSOR"
      );
    }
  });

  it("builds a deterministic semantic review fingerprint", () => {
    const semantic = {
      source: "auto_assignment_review_uncertain_coverage",
      reviewReason: "uncertain_coverage",
      matchType: "district_cluster",
      excelTechnicianCode: "T-42",
      requestId: "request-a",
      createdAt: "2026-08-09T01:00:00.000Z",
    };
    const expected = JSON.stringify({
      version: 1,
      source: "auto_assignment_review_uncertain_coverage",
      reviewReason: "uncertain_coverage",
      matchType: "district_cluster",
      excelTechnicianCode: "T-42",
    });

    assert.equal(buildAssignmentReviewFingerprint(semantic), expected);
    assert.equal(buildAssignmentReviewFingerprint({ ...semantic, requestId: "request-b", createdAt: "later" }), expected);
    for (const [field, value] of [
      ["source", "different"],
      ["reviewReason", "different"],
      ["matchType", "different"],
      ["excelTechnicianCode", "different"],
    ]) {
      assert.notEqual(buildAssignmentReviewFingerprint({ ...semantic, [field]: value }), expected);
    }
  });

  it("keeps the named assignment role matrix bound to signed sessions", async () => {
    const helpers = createAuthRequestHelpers();
    const operations = ["autoAssign", "autoUnassign", "rematchExcel"];
    const expected = {
      admin: [true, true, true],
      operations_manager: [true, true, true],
      excel_uploader: [false, false, true],
      technician: [false, false, false],
    };

    assert.deepEqual(ASSIGNMENT_OPERATION_ROLES, {
      autoAssign: ["admin", "operations_manager"],
      autoUnassign: ["admin", "operations_manager"],
      rematchExcel: ["admin", "operations_manager", "excel_uploader"],
    });
    for (const [role, decisions] of Object.entries(expected)) {
      const token = await signJwt({ sub: 7, email: `${role}@example.test`, role }, "test-secret");
      const request = new Request("https://api.example.test/api/operations/orders/auto-assign", {
        headers: { Authorization: `Bearer ${token}` },
      });
      for (let index = 0; index < operations.length; index += 1) {
        const actor = await helpers.requireRoles(request, { JWT_SECRET: "test-secret" }, getAssignmentOperationRoles(operations[index]));
        assert.equal(Boolean(actor), decisions[index], `${role}:${operations[index]}`);
      }
    }
  });

  it("queries 501 ordered rows and exposes one bounded page per call", async () => {
    const queries = [];
    const db = {
      prepare(sql) {
        queries.push(sql);
        return {
          bind(...bindings) {
            return {
              async all() {
                const afterOrderId = bindings[2];
                const start = afterOrderId === 500 ? 501 : 1;
                const end = afterOrderId === 500 ? 501 : 501;
                return { results: Array.from({ length: end - start + 1 }, (_, i) => ({ id: start + i })) };
              },
            };
          },
        };
      },
    };

    const first = await readAutoAssignmentCandidatePage(db, {
      taskDateSql: "COALESCE(scheduled_date, preferred_date, DATE(created_at))",
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      afterOrderId: 0,
    });
    const second = await readAutoAssignmentCandidatePage(db, {
      taskDateSql: "COALESCE(scheduled_date, preferred_date, DATE(created_at))",
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      afterOrderId: first.nextAfterOrderId,
    });

    assert.match(queries[0], /AND id > \?/);
    assert.match(queries[0], /ORDER BY id ASC/);
    assert.match(queries[0], /LIMIT 501/);
    assert.deepEqual(first.items.map(({ id }) => id), Array.from({ length: 500 }, (_, i) => i + 1));
    assert.deepEqual(first, {
      items: first.items,
      completionStatus: "partial",
      hasMoreCandidates: true,
      pageLimit: 500,
      afterOrderId: 0,
      nextAfterOrderId: 500,
      scannedCount: 500,
    });
    assert.deepEqual(second.items.map(({ id }) => id), [501]);
    assert.equal(second.completionStatus, "complete");
    assert.equal(second.nextAfterOrderId, null);
  });

  it("keeps the exact failed HTTP page in the retry contract", () => {
    assert.deepEqual(buildAssignmentPageRetryContract({
      completionStatus: "partial",
      hasMoreCandidates: true,
      pageLimit: 500,
      afterOrderId: 500,
      nextAfterOrderId: 1000,
      scannedCount: 500,
    }, {
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "coverage_only",
    }), {
      completionStatus: "partial",
      hasMoreCandidates: true,
      pageLimit: 500,
      afterOrderId: 500,
      nextAfterOrderId: 1000,
      scannedCount: 500,
      dateFrom: "2026-08-09",
      dateTo: "2026-08-10",
      mode: "coverage_only",
    });
  });
});
