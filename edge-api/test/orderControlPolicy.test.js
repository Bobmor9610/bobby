import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ORDER_CONTROL_ACTIONS,
  classifyOrderControlDomain,
  findZamilOrderDateChange,
  getOrderControlCapabilities,
  isDedicatedSchedulingUpdate,
  validateOrderControlCommand,
  validateLegacyOrderUpdateKeys,
} from "../src/services/orderControlPolicy.js";

describe("system-owner order control policy", () => {
  it("publishes the approved capability names without inventing delete authority", () => {
    assert.deepEqual(ORDER_CONTROL_ACTIONS, [
      "order.edit_core",
      "order.assign",
      "order.change_status",
      "order.cancel",
      "order.restore",
      "order.archive",
      "order.approve_proof",
      "order.override_closure",
      "order.correct_references",
    ]);
    assert.equal(ORDER_CONTROL_ACTIONS.includes("order.delete"), false);
  });

  it("classifies provider, manual, and project workflows from server-owned fields", () => {
    assert.equal(classifyOrderControlDomain({ closure_policy: "provider_otp" }), "zamil");
    assert.equal(classifyOrderControlDomain({ import_method_code: "manual" }), "manual");
    assert.equal(classifyOrderControlDomain({ project_id: 7 }), "project");
    assert.equal(classifyOrderControlDomain({ order_source_code: "school_project" }), "project");
  });

  it("returns no privileged controls to an ordinary admin", () => {
    assert.deepEqual(getOrderControlCapabilities({
      isSystemOwner: false,
      order: { closure_policy: "provider_otp", status: "scheduled" },
    }), []);
  });

  it("keeps project execution outside the general service-order control center", () => {
    assert.deepEqual(getOrderControlCapabilities({
      isSystemOwner: true,
      order: { project_id: 7, status: "assigned" },
    }), []);
  });

  it("applies distinct active and archived capabilities", () => {
    const active = getOrderControlCapabilities({
      isSystemOwner: true,
      order: { closure_policy: "provider_otp", status: "scheduled", proof_status: "pending_review", photos: [{ id: 1 }] },
    });
    assert.equal(active.includes("order.restore"), false);
    assert.equal(active.includes("order.archive"), false);
    assert.equal(active.includes("order.override_closure"), true);
    assert.equal(active.includes("order.approve_proof"), true);

    assert.deepEqual(getOrderControlCapabilities({
      isSystemOwner: true,
      archived: true,
      order: { closure_policy: "internal_direct", status: "canceled" },
    }), []);
  });

  it("does not advertise commands that the current lifecycle cannot execute", () => {
    const noProof = getOrderControlCapabilities({
      isSystemOwner: true,
      order: { closurePolicy: "provider_otp", status: "scheduled", proofStatus: "pending_review", photos: [] },
    });
    assert.equal(noProof.includes("order.approve_proof"), false);
    assert.equal(noProof.includes("order.override_closure"), true);

    const terminal = getOrderControlCapabilities({
      isSystemOwner: true,
      order: { closurePolicy: "provider_otp", status: "completed", proofStatus: "approved", photos: [{ id: 1 }] },
    });
    assert.equal(terminal.includes("order.assign"), false);
    assert.equal(terminal.includes("order.change_status"), false);
    assert.equal(terminal.includes("order.cancel"), false);
    assert.equal(terminal.includes("order.approve_proof"), false);
    assert.equal(terminal.includes("order.override_closure"), false);
    assert.deepEqual(terminal, ["order.edit_core", "order.archive", "order.correct_references"]);
  });

  it("requires a meaningful reason, exact reference confirmation, and a version", () => {
    const base = {
      action: "order.cancel",
      order: { request_number: "SO-991", closure_policy: "provider_otp", status: "scheduled" },
      capabilities: ["order.cancel"],
    };

    assert.equal(validateOrderControlCommand({ ...base, reason: "short", confirmationReference: "SO-991", expectedVersion: 2 }).code, "ORDER_CONTROL_REASON_REQUIRED");
    assert.equal(validateOrderControlCommand({ ...base, reason: "سبب تشغيلي موثق", confirmationReference: "wrong", expectedVersion: 2 }).code, "ORDER_CONTROL_CONFIRMATION_MISMATCH");
    assert.equal(validateOrderControlCommand({ ...base, reason: "سبب تشغيلي موثق", confirmationReference: "SO-991" }).code, "ORDER_CONTROL_VERSION_REQUIRED");
    assert.equal(validateOrderControlCommand({ ...base, reason: "سبب تشغيلي موثق", confirmationReference: "SO-991", expectedVersion: 2 }), null);
  });

  it("rejects a command outside the current source and lifecycle capabilities", () => {
    const error = validateOrderControlCommand({
      action: "order.override_closure",
      order: { request_number: "CS-12", closure_policy: "internal_direct", status: "scheduled" },
      capabilities: ["order.edit_core"],
      reason: "تصحيح تشغيلي موثق",
      confirmationReference: "CS-12",
      expectedVersion: 1,
    });
    assert.equal(error.code, "ORDER_CONTROL_ACTION_FORBIDDEN");
  });
});

describe("legacy order update boundary", () => {
  it("recognizes only the narrow atomic scheduling payload", () => {
    assert.equal(isDedicatedSchedulingUpdate({
      scheduledDate: "2026-09-03",
      scheduledTime: "09:00",
      coordinationNote: "Confirmed",
      status: "scheduled",
      customerAction: "none",
    }), true);
    assert.equal(isDedicatedSchedulingUpdate({ status: "scheduled" }), false);
    assert.equal(isDedicatedSchedulingUpdate({ scheduledDate: "2026-09-03", status: "completed" }), false);
    assert.equal(isDedicatedSchedulingUpdate({ scheduledDate: "2026-09-03", status: "scheduled", proofStatus: "approved" }), false);
  });

  it("rejects workflow, proof, provider-closure, reference, source, and audit fields", () => {
    const result = validateLegacyOrderUpdateKeys([
      "customerName",
      "status",
      "proofStatus",
      "zamilOtpCode",
      "auditLog",
      "soId",
      "source",
    ]);

    assert.deepEqual(result.rejectedKeys, [
      "status",
      "proofStatus",
      "zamilOtpCode",
      "auditLog",
      "soId",
      "source",
    ]);
  });

  it("allows only non-workflow core fields through the legacy editor", () => {
    assert.deepEqual(validateLegacyOrderUpdateKeys([
      "customerName",
      "phone",
      "scheduledDate",
      "mapLink",
      "acDetails",
      "clientSignature",
      "contactCustomerNote",
    ]).rejectedKeys, []);
  });
});

describe("findZamilOrderDateChange (owner decision 2026-11-12)", () => {
  const zamil = { closure_policy: "provider_otp", scheduled_date: "2026-11-12T00:00:00.000Z", preferred_date: "2026-11-12" };
  it("names the first field that would change a Zamil date", () => {
    assert.equal(findZamilOrderDateChange(zamil, { scheduledDate: "2026-11-13" }), "scheduledDate");
    assert.equal(findZamilOrderDateChange(zamil, { preferredDate: "2026-11-01" }), "preferredDate");
    assert.equal(findZamilOrderDateChange(zamil, { scheduled_date: "2026-11-13" }), "scheduledDate");
    assert.equal(findZamilOrderDateChange(zamil, { scheduledDate: "" }), "scheduledDate");
  });
  it("allows unchanged dates, time and note edits, and non-Zamil orders", () => {
    assert.equal(findZamilOrderDateChange(zamil, { scheduledDate: "2026-11-12", scheduledTime: "10:00", coordinationNote: "x" }), "");
    assert.equal(findZamilOrderDateChange(zamil, { scheduledTime: "10:00" }), "");
    assert.equal(findZamilOrderDateChange({ closure_policy: "manual", scheduled_date: "2026-11-12" }, { scheduledDate: "2026-11-20" }), "");
    assert.equal(findZamilOrderDateChange({ project_id: 5, closure_policy: "provider_otp" }, { scheduledDate: "2026-11-20" }), "");
  });
});
