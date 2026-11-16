import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  reconcileZamilOperationalFields,
  resolveZamilSourceTaskDate,
  resolveZamilSyncMode,
  sourceOrderChanged,
} from "../scripts/zamil-sync-policy.mjs";

describe("Zamil sync policy", () => {
  it("uses smart mode for an ordinary manual refresh", () => {
    assert.equal(resolveZamilSyncMode({ trigger: "manual" }), "smart");
  });

  it("uses full mode only when explicitly requested or the automatic audit is due", () => {
    assert.equal(
      resolveZamilSyncMode({ trigger: "manual", requestedMode: "full" }),
      "full",
    );
    const automatic = (latestFullStartedAt, now) => resolveZamilSyncMode({
      trigger: "automatic",
      latestFullStartedAt,
      nowMs: Date.parse(now),
      fullSyncIntervalHours: 24,
    });
    // Daytime (15:00 Riyadh): no full audit even after 36 hours; it waits for the quiet window.
    assert.equal(automatic("2026-08-30T00:00:00.000Z", "2026-08-30T12:00:00.000Z"), "smart");
    assert.equal(automatic("2026-08-29T00:00:00.000Z", "2026-08-30T12:00:00.000Z"), "smart");
    // Quiet window (02:00 Riyadh) once at least 12 hours have passed.
    assert.equal(automatic("2026-08-30T12:00:00.000Z", "2026-08-30T23:00:00.000Z"), "smart");
    assert.equal(automatic("2026-08-30T00:00:00.000Z", "2026-08-30T23:00:00.000Z"), "full");
    // Catch-up at any hour after two missed intervals.
    assert.equal(automatic("2026-08-28T11:00:00.000Z", "2026-08-30T12:00:00.000Z"), "full");
    // The first audit is never deferred.
    assert.equal(automatic("", "2026-08-30T12:00:00.000Z"), "full");
  });

  it("does not classify an identical provider payload as an update", () => {
    const existing = {
      customer_name: "Customer",
      phone: "0500000000",
      secondary_phone: "",
      whatsapp_phone: "0500000000",
      district: "District",
      city: "Riyadh",
      address: "Address",
      address_text: "Address",
      landmark: "",
      map_link: "",
      ac_type: "split",
      work_type: "Installation",
      ac_count: 1,
      status: "scheduled",
      priority: "normal",
      delivery_type: "none",
      preferred_date: "2026-08-30",
      preferred_time: "09:00",
      scheduled_date: "2026-08-30",
      scheduled_time: "09:00",
      source: "zamil",
      notes: "Notes",
      service_items_json: [{ name: "Split", quantity: 1, type: "split" }],
      provider_id: "zamil",
      import_source: "zamil",
      external_order_id: "SO1",
      external_work_order_id: "WO1",
      zamil_status: "Scheduled",
      return_phase: "none",
      return_started_at: null,
      return_deadline: null,
      return_source: "",
    };
    const incoming = {
      customerName: "Customer",
      phone: "0500000000",
      secondaryPhone: "",
      whatsappPhone: "0500000000",
      district: "District",
      city: "Riyadh",
      address: "Address",
      addressText: "Address",
      landmark: "",
      mapLink: "",
      acType: "split",
      workType: "Installation",
      acCount: 1,
      status: "scheduled",
      priority: "normal",
      deliveryType: "none",
      preferredDate: "2026-08-30",
      preferredTime: "09:00",
      scheduledDate: "2026-08-30",
      scheduledTime: "09:00",
      source: "zamil",
      notes: "Notes",
      serviceItems: [{ type: "split", quantity: 1, name: "Split" }],
      providerId: "zamil",
      importSource: "zamil",
      externalOrderId: "SO1",
      externalWorkOrderId: "WO1",
      zamilStatus: "Scheduled",
    };

    assert.equal(sourceOrderChanged(existing, incoming), false);
    assert.equal(
      sourceOrderChanged(existing, { ...incoming, zamilStatus: "Completed", status: "completed" }),
      true,
    );
  });
});


it("does not turn a missing or created-only source date into an appointment", () => {
  assert.equal(resolveZamilSourceTaskDate({}), "");
  assert.equal(resolveZamilSourceTaskDate({orderDate:"2026-11-13"}), "");
  assert.equal(resolveZamilSourceTaskDate({preferredDate:"2026-11-13",importMeta:{taskDateBasis:"created"}}), "");
  assert.equal(resolveZamilSourceTaskDate({taskDate:"2026-11-13",importMeta:{taskDateBasis:"fallback"}}), "");
  assert.equal(resolveZamilSourceTaskDate({installationDate:"2026-02-30"}), "");
});
it("retains a real source appointment and delivery/pickup dates", () => {
  assert.equal(resolveZamilSourceTaskDate({preferredDate:"2026-11-20",importMeta:{taskDateBasis:"installation"}}), "2026-11-20");
  assert.equal(resolveZamilSourceTaskDate({pickupDate:"2026-11-21"}), "2026-11-21");
});

it("retains a known source appointment if a later unassigned snapshot omits it", () => {
  const next = reconcileZamilOperationalFields({status:"scheduled",scheduled_date:"2026-11-20",preferred_date:"2026-11-20"},{status:"scheduled",scheduledDate:"",preferredDate:""});
  assert.equal(next.scheduledDate,"2026-11-20");
  assert.equal(next.sourceReview.code,"SOURCE_SCHEDULE_DIFFERS");
});
