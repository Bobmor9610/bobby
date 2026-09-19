import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseProjectExecutionAction,
  toDatabaseQuantities,
} from "../src/services/projectExecutionContract.js";

function actionForm(overrides = {}) {
  const form = new FormData();
  const fields = {
    siteId: "41",
    expectedVersion: "7",
    action: "record_installation",
    quantities: JSON.stringify([
      { equipmentTypeId: 3, deliveredUnits: 2, installedUnits: 2 },
    ]),
    reason: "Installed and photographed",
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== null) form.set(key, String(value));
  }
  return form;
}

const headers = new Headers({
  "idempotency-key": "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084",
});

describe("project execution action contract", () => {
  it("parses the stable action fields without accepting a client-selected stage", () => {
    const parsed = parseProjectExecutionAction(actionForm(), headers);

    assert.deepEqual(parsed, {
      siteId: 41,
      expectedVersion: 7,
      action: "record_installation",
      quantities: [{ equipmentTypeId: 3, deliveredUnits: 2, installedUnits: 2 }],
      publicNote: "",
      internalNote: "",
      reason: "Installed and photographed",
      evidenceKind: "installation_photo",
      evidenceCategory: null,
      visibility: "internal",
      idempotencyKey: "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084",
      files: [],
    });
    assert.equal("nextStage" in parsed, false);
  });

  it("maps public quantity names to the database action contract", () => {
    assert.deepEqual(toDatabaseQuantities([
      { equipmentTypeId: 3, deliveredUnits: 2, installedUnits: 1, acceptedUnits: 1 },
    ]), [{
      equipmentTypeId: 3,
      deliveredUnitCount: 2,
      installedUnitCount: 1,
      acceptedUnitCount: 1,
    }]);
  });

  it("leaves action-specific evidence prerequisites to the role-bound service", () => {
    assert.equal(parseProjectExecutionAction(actionForm(), headers).files.length, 0);
    const delivery = parseProjectExecutionAction(actionForm({
      action: "confirm_delivery",
      reason: "",
    }), headers);
    assert.equal(delivery.files.length, 0);
  });

  it("rejects oversized and unsupported evidence before storage", () => {
    const tooLarge = actionForm();
    tooLarge.append("evidence", new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.jpg", { type: "image/jpeg" }));
    assert.throws(
      () => parseProjectExecutionAction(tooLarge, headers),
      (error) => error.status === 413 && error.code === "PROJECT_EXECUTION_EVIDENCE_TOO_LARGE",
    );

    const unsupported = actionForm();
    unsupported.append("evidence", new File([new Uint8Array([1])], "script.svg", { type: "image/svg+xml" }));
    assert.throws(
      () => parseProjectExecutionAction(unsupported, headers),
      (error) => error.status === 415 && error.code === "PROJECT_EXECUTION_EVIDENCE_TYPE_UNSUPPORTED",
    );
  });

  it("requires a valid evidence category only when files are attached", () => {
    const noFiles = parseProjectExecutionAction(actionForm(), headers);
    assert.equal(noFiles.evidenceCategory, null);

    const withFiles = actionForm();
    withFiles.append("evidence", new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" }));
    withFiles.set("evidenceCategory", "old_unit");
    assert.equal(parseProjectExecutionAction(withFiles, headers).evidenceCategory, "old_unit");

    const issuesAndExtraWork = actionForm();
    issuesAndExtraWork.append("evidence", new File([new Uint8Array([1])], "issue.jpg", { type: "image/jpeg" }));
    issuesAndExtraWork.set("evidenceCategory", "issues_extra_work");
    assert.equal(parseProjectExecutionAction(issuesAndExtraWork, headers).evidenceCategory, "issues_extra_work");

    const missingCategory = actionForm();
    missingCategory.append("evidence", new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" }));
    assert.throws(
      () => parseProjectExecutionAction(missingCategory, headers),
      (error) => error.status === 422 && error.code === "PROJECT_EXECUTION_EVIDENCE_CATEGORY_INVALID",
    );
  });

  it("requires a bounded idempotency key and validates the exceptional override", () => {
    assert.throws(
      () => parseProjectExecutionAction(actionForm(), new Headers()),
      (error) => error.status === 422 && error.code === "PROJECT_IDEMPOTENCY_KEY_REQUIRED",
    );
    assert.throws(
      () => parseProjectExecutionAction(actionForm({
        action: "admin_override",
        quantities: "[]",
        targetStage: "closed",
        reason: "short",
      }), headers),
      (error) => error.status === 422 && error.code === "PROJECT_OVERRIDE_REASON_REQUIRED",
    );

    const override = parseProjectExecutionAction(actionForm({
      action: "admin_override",
      quantities: "[]",
      targetStage: "closed",
      allowIncompleteClosure: "true",
      reason: "Exceptional closure approved by system owner",
    }), headers);
    assert.equal(override.targetStage, "closed");
    assert.equal(override.allowIncompleteClosure, true);
  });
});
