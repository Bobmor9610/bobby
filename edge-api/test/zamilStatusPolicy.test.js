import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeZamilOperationalStatus } from "../src/sync/sources/zamil/zamilStatusPolicy.js";

describe("Zamil operational status", () => {
  it("never reads an uncompleted provider status as completion", () => {
    // unCompletedDeliveryOnly is one of the runner's active (non-final) statuses.
    for (const status of ["unCompletedDeliveryOnly", "Uncompleted Delivery Only", "Not Completed", "Incomplete", "غير مكتمل"]) {
      assert.equal(normalizeZamilOperationalStatus(status), "pending", status);
    }
  });

  it("keeps the existing mapping of the other provider statuses", () => {
    for (const [status, expected] of [
      ["completed", "completed"], ["Closed", "completed"], ["مكتمل", "completed"],
      ["partiallyCompleted", "pending"], ["installed", "in_transit"], ["cancelled", "canceled"],
      ["returnRequest", "return_request"], ["scheduleConfirmed", "scheduled"], ["rescheduled", "scheduled"],
    ]) {
      assert.equal(normalizeZamilOperationalStatus(status), expected, status);
    }
  });
});
