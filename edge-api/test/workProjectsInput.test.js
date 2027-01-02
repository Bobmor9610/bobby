import test from "node:test";
import assert from "node:assert/strict";

import {
  DELIVERY_STATUSES,
  MANUAL_READINESS_KEYS,
  PLAN_STATUSES,
  PLAN_WARNINGS,
  READINESS_KEYS,
  READINESS_STATES,
  WORK_LIMITS,
  WorkProjectsError,
  normalizeAddSitesBody,
  normalizeAreaNames,
  normalizeCreateProject,
  normalizeDeliveryInput,
  normalizeOverrideBody,
  normalizeReadinessBody,
  normalizeSettingsBody,
  normalizeTeamActiveBody,
  normalizeTeamBody,
  normalizeLineBody,
  normalizePhone,
  normalizePlanApproveBody,
  normalizePlanChanges,
  normalizePlanItemBody,
  normalizePlanQuery,
  normalizePlanSuggestBody,
  normalizeReasonBody,
  normalizeSiteChanges,
  normalizeSiteInput,
  requestIdFrom,
} from "../src/services/workProjectsInput.js";

const DB_PHONE = /^\+966(5\d{8}|1\d{8})$|^\+(?!966)[1-9]\d{7,14}$/;
const codes = { equipmentCodes: ["split", "window"] };
const site = (extra = {}) => ({
  areaId: 3,
  siteType: "school",
  name: "مدرسة الأولى",
  lines: [{ equipmentTypeCode: "split", plannedQty: 2 }],
  ...extra,
});
const invalid = (fn, detail) => assert.throws(fn, (error) => {
  assert.ok(error instanceof WorkProjectsError);
  assert.equal(error.code, "WORK_INPUT_INVALID");
  assert.equal(error.status, 400);
  if (detail) assert.match(error.detail, detail);
  return true;
});

test("work projects input: phones normalize to the database format", () => {
  assert.deepEqual(normalizePhone("٠٥٠١٢٣٤٥٦٧"), { e164: "+966501234567", display: "٠٥٠١٢٣٤٥٦٧" });
  const cases = {
    "0501234567": "+966501234567",
    "501234567": "+966501234567",
    "966501234567": "+966501234567",
    "+966501234567": "+966501234567",
    "00966501234567": "+966501234567",
    "۰۵۰-۱۲۳ ۴۵۶۷": "+966501234567",
    "013 849 0836": "+966138490836",
    // Excel drops the leading 0 of a landline stored as a number.
    "138490836": "+966138490836",
    "١٣٨٤٩٠٨٣٦": "+966138490836",
    "+966 13 849 0836": "+966138490836",
    "\u200F050 123 4567\u200E": "+966501234567",
    "+20 100 123 4567": "+201001234567",
  };
  for (const [input, expected] of Object.entries(cases)) {
    const { e164 } = normalizePhone(input);
    assert.equal(e164, expected, input);
    assert.match(e164, DB_PHONE);
  }
  for (const empty of [undefined, null, "", "   "]) assert.equal(normalizePhone(empty), null);
  for (const bad of ["abc", "123", "0401234567", "05012345678", "+96640123456", "050123456a", "20100123456", "+0123456789", "00012345678", 501234567]) {
    invalid(() => normalizePhone(bad));
  }
});

test("work projects input: a site is returned in the RPC shape", () => {
  const result = normalizeSiteInput(site({
    siteCode: "  ",
    name: "  مدرسة\u0000 \nالأولى  ",
    latitude: "٢٦٫٤٢",
    longitude: 50.1,
    contacts: [{ roleLabel: " المدير ", name: "", phoneDisplay: "013 849 0836", phoneE164: "+966501234567" }],
    lines: [{ equipmentTypeCode: "split", plannedQty: "١٢" }, { equipmentTypeCode: "window", plannedQty: 0 }],
  }), codes);
  assert.deepEqual(result, {
    areaId: 3,
    siteType: "school",
    siteCode: null,
    name: "مدرسة  الأولى",
    address: null,
    latitude: 26.42,
    longitude: 50.1,
    locationPrecision: "unknown",
    workWindow: null,
    notes: null,
    contacts: [{ roleLabel: "المدير", name: null, phoneE164: "+966138490836", phoneDisplay: "013 849 0836" }],
    lines: [{ equipmentTypeCode: "split", plannedQty: 12 }, { equipmentTypeCode: "window", plannedQty: 0 }],
  });
  assert.equal(normalizeSiteInput(site({ siteCode: " ۹۰۰۱ " }), codes).siteCode, "9001");
  assert.equal(normalizeSiteInput(site({ notes: "a\r\nb" }), codes).notes, "a\nb");
  const bare = normalizeSiteInput(site({ contacts: [{ roleLabel: "حارس", phoneE164: "+966501234567" }] }), codes);
  assert.equal(bare.contacts[0].phoneE164, "+966501234567");
});

test("work projects input: a bad site is refused", () => {
  const bad = [
    site({ extra: 1 }),
    site({ areaId: "3" }),
    site({ areaId: undefined }),
    site({ siteType: "villa" }),
    site({ name: "   " }),
    site({ name: "x".repeat(201) }),
    site({ name: 5 }),
    site({ siteCode: "x".repeat(41) }),
    site({ workWindow: "x".repeat(121) }),
    site({ notes: "x".repeat(2001) }),
    site({ locationPrecision: "near" }),
    site({ latitude: 26 }),
    site({ longitude: 50 }),
    site({ latitude: "26x", longitude: 50 }),
    site({ latitude: 91, longitude: 50 }),
    site({ latitude: 26, longitude: 181 }),
    site({ lines: [] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: 0 }] }),
    site({ lines: [{ equipmentTypeCode: "central", plannedQty: 1 }] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: 1.5 }] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: -1 }] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: 1000000 }] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: true }] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: 1, other: 1 }] }),
    site({ lines: [{ equipmentTypeCode: "split", plannedQty: 1 }, { equipmentTypeCode: "split", plannedQty: 2 }] }),
    site({ contacts: {} }),
    site({ contacts: [{ name: "x" }] }),
    site({ contacts: [{ roleLabel: "x".repeat(61) }] }),
    site({ contacts: [{ roleLabel: "x", name: "y".repeat(121) }] }),
    site({ contacts: [{ roleLabel: "x", phoneDisplay: "abc" }] }),
    site({ contacts: [{ roleLabel: "x", phone: "0501234567" }] }),
    null,
    [],
  ];
  for (const value of bad) invalid(() => normalizeSiteInput(value, codes));
});

test("work projects input: a list of sites is bounded and names the bad site", () => {
  const body = (count) => ({ source: "excel", clientRequestId: "request-1234", sites: Array.from({ length: count }, () => site()) });
  assert.equal(WORK_LIMITS.sitesPerCall, 500);
  const result = normalizeAddSitesBody(body(500), codes);
  assert.equal(result.sites.length, 500);
  assert.equal(result.source, "excel");
  invalid(() => normalizeAddSitesBody(body(501), codes));
  invalid(() => normalizeAddSitesBody(body(0), codes));
  invalid(() => normalizeAddSitesBody({ ...body(1), source: "other" }, codes));
  invalid(() => normalizeAddSitesBody({ ...body(1), other: 1 }, codes));
  invalid(() => normalizeAddSitesBody({ source: "manual", sites: [site(), site({ name: "" })] }, codes), /^sites\[1\]/);
});

test("work projects input: create project", () => {
  assert.deepEqual(
    normalizeCreateProject({ name: " مشروع ", areas: [" الدمام ", "الخبر"], clientRequestId: "request-1234" }),
    { name: "مشروع", customerAccountId: null, startDate: null, targetDate: null, areas: ["الدمام", "الخبر"] },
  );
  const full = { name: "p", customerAccountId: 7, startDate: "2027-01-01", targetDate: "2027-01-01", areas: ["a"] };
  assert.deepEqual(normalizeCreateProject(full), full);
  for (const patch of [
    { name: "" }, { customerAccountId: "7" }, { customerAccountId: 0 }, { startDate: "2027-02-30" },
    { startDate: "01/01/2027" }, { targetDate: "2026-12-31" }, { areas: [] }, { areas: "a" },
    { areas: ["a", " a "] }, { areas: [""] }, { areas: ["x".repeat(121)] }, { other: 1 },
  ]) {
    invalid(() => normalizeCreateProject({ ...full, ...patch }));
  }
  assert.deepEqual(normalizeAreaNames(["b "]), ["b"]);
});

test("work projects input: site changes keep only the keys sent", () => {
  assert.deepEqual(
    normalizeSiteChanges({ expectedVersion: 2, changes: { siteCode: " ٧ ", notes: " ", latitude: null, longitude: "" }, clientRequestId: "request-1234" }),
    { expectedVersion: 2, changes: { siteCode: "7", notes: null, latitude: null, longitude: null } },
  );
  assert.deepEqual(normalizeSiteChanges({ expectedVersion: 1, changes: { contacts: [] } }).changes, { contacts: [] });
  for (const changes of [
    {}, { lines: [] }, { siteCode: "" }, { name: " " }, { areaId: null }, { siteType: "villa" },
    { latitude: 26 }, { latitude: 26, longitude: null }, { locationPrecision: null }, { contacts: null },
  ]) {
    invalid(() => normalizeSiteChanges({ expectedVersion: 1, changes }));
  }
  for (const expectedVersion of [undefined, 0, "1", 1.5, 2147483648]) {
    invalid(() => normalizeSiteChanges({ expectedVersion, changes: { name: "x" } }));
  }
  assert.equal(normalizeSiteChanges({ expectedVersion: 2147483647, changes: { name: "x" } }).expectedVersion, 2147483647);
  invalid(() => normalizeSiteChanges({ expectedVersion: 1, changes: { name: "x" }, other: 1 }));
});

test("work projects input: reason, line and request id", () => {
  assert.deepEqual(normalizeReasonBody({ reason: " سبب ", clientRequestId: "request-1234" }), { reason: "سبب" });
  for (const body of [{ reason: "  " }, {}, { reason: 1 }, { reason: "x".repeat(501) }, { reason: "x", other: 1 }, null]) {
    invalid(() => normalizeReasonBody(body));
  }
  assert.deepEqual(
    normalizeLineBody({ expectedVersion: 3, equipmentTypeCode: "split", plannedQty: "٠", reason: "تعديل", clientRequestId: "request-1234" }),
    { expectedVersion: 3, equipmentTypeCode: "split", plannedQty: 0, reason: "تعديل" },
  );
  invalid(() => normalizeLineBody({ expectedVersion: 1, equipmentTypeCode: "Split", plannedQty: 1, reason: "r" }));
  invalid(() => normalizeLineBody({ expectedVersion: 1, equipmentTypeCode: "split", plannedQty: "", reason: "r" }));
  invalid(() => normalizeLineBody({ expectedVersion: 1, equipmentTypeCode: "split", plannedQty: 1, reason: "" }));
  // The version the client saw is required, so a quantity cannot overwrite an unseen change.
  for (const expectedVersion of [undefined, null, 0, -1, "2", 1.5, 2147483648]) {
    invalid(() => normalizeLineBody({ expectedVersion, equipmentTypeCode: "split", plannedQty: 1, reason: "r" }), /expectedVersion/);
  }
  assert.equal(normalizeLineBody({ expectedVersion: 2147483647, equipmentTypeCode: "split", plannedQty: 1, reason: "r" }).expectedVersion, 2147483647);

  const request = new Request("https://example.test/");
  assert.equal(requestIdFrom(request, { clientRequestId: "abc_DEF-1" }), "abc_DEF-1");
  for (const body of [{}, null, { clientRequestId: "short" }, { clientRequestId: "x".repeat(101) }, { clientRequestId: "has space 1" }, { clientRequestId: 12345678 }]) {
    invalid(() => requestIdFrom(request, body));
  }
});

const RID = "client-req-0001";

test("work projects input: readiness constants follow the plan order", () => {
  assert.deepEqual(READINESS_KEYS, ["access_confirmed", "install_date_agreed", "ac_delivered", "qty_available",
    "location_understood", "removal_permitted", "materials_available", "no_blocking_issue"]);
  assert.deepEqual(MANUAL_READINESS_KEYS, READINESS_KEYS.filter((key) => !["ac_delivered", "no_blocking_issue"].includes(key)));
  assert.deepEqual(READINESS_STATES, ["not_checked", "ok", "missing", "n_a"]);
  assert.deepEqual(DELIVERY_STATUSES, ["scheduled", "in_transit", "delivered", "partial", "problem", "cancelled"]);
});

test("work projects input: readiness body", () => {
  const body = (extra) => ({ siteIds: [1, 2], conditions: { access_confirmed: "ok" }, clientRequestId: RID, ...extra });
  assert.deepEqual(normalizeReadinessBody(body({ note: " ملاحظة " })),
    { siteIds: [1, 2], conditions: { access_confirmed: "ok" }, note: "ملاحظة" });
  assert.equal(normalizeReadinessBody(body({ siteIds: Array.from({ length: 500 }, (_, i) => i + 1) })).siteIds.length, 500);
  for (const extra of [
    { siteIds: [] }, { siteIds: Array.from({ length: 501 }, (_, i) => i + 1) }, { siteIds: [1, 1] }, { siteIds: ["1"] },
    { siteIds: 1 }, { conditions: {} }, { conditions: null }, { conditions: { ac_delivered: "ok" } },
    { conditions: { no_blocking_issue: "ok" } }, { conditions: { access_confirmed: "yes" } },
    { note: "x".repeat(501) }, { extra: 1 },
  ]) invalid(() => normalizeReadinessBody(body(extra)));
});

test("work projects input: override sets with a reason and clears with null", () => {
  assert.deepEqual(normalizeOverrideBody({ reason: " سبب ", clientRequestId: RID }), { reason: "سبب" });
  assert.deepEqual(normalizeOverrideBody({ reason: null, clientRequestId: RID }), { reason: null });
  for (const bad of [{}, { reason: "  " }, { reason: 1 }, { reason: "x".repeat(501) }, { reason: null, x: 1 }]) {
    invalid(() => normalizeOverrideBody(bad));
  }
});

test("work projects input: settings body", () => {
  assert.deepEqual(normalizeSettingsBody({ expectedVersion: 2, capacities: { split: "٥" }, clientRequestId: RID }),
    { expectedVersion: 2, readinessMandatory: null, capacities: { split: 5 } });
  assert.deepEqual(normalizeSettingsBody({ expectedVersion: 2, readinessMandatory: ["ac_delivered"] }),
    { expectedVersion: 2, readinessMandatory: ["ac_delivered"], capacities: null });
  for (const bad of [
    { readinessMandatory: [] }, { expectedVersion: 1 }, { expectedVersion: 1, capacities: {} },
    { expectedVersion: 1, capacities: { split: 0 } }, { expectedVersion: 1, capacities: { split: 101 } },
    { expectedVersion: 1, capacities: { split: null } }, { expectedVersion: 1, capacities: { "Bad Code": 1 } },
    { expectedVersion: 1, readinessMandatory: ["other"] },
    { expectedVersion: 1, readinessMandatory: ["ac_delivered", "ac_delivered"] },
  ]) invalid(() => normalizeSettingsBody(bad));
});

test("work projects input: team bodies", () => {
  assert.deepEqual(normalizeTeamBody({ managerTechnicianId: 5, clientRequestId: RID }),
    { managerTechnicianId: 5, capacities: null });
  assert.deepEqual(normalizeTeamBody({ expectedVersion: 1, capacities: { split: "۷", window: null } }, { update: true }),
    { expectedVersion: 1, capacities: { split: 7, window: null } });
  invalid(() => normalizeTeamBody({}));
  invalid(() => normalizeTeamBody({ managerTechnicianId: 5, expectedVersion: 1 }));
  invalid(() => normalizeTeamBody({ expectedVersion: 1 }, { update: true }));
  invalid(() => normalizeTeamBody({ expectedVersion: 1, capacities: {} }, { update: true }));
  invalid(() => normalizeTeamBody({ capacities: { split: 1 } }, { update: true }));
  assert.deepEqual(normalizeTeamActiveBody({ expectedVersion: 2, active: true }),
    { expectedVersion: 2, active: true, reason: null });
  assert.deepEqual(normalizeTeamActiveBody({ expectedVersion: 2, active: false, reason: "سبب" }),
    { expectedVersion: 2, active: false, reason: "سبب" });
  for (const bad of [{ active: true }, { expectedVersion: 1 }, { expectedVersion: 1, active: "no" },
    { expectedVersion: 1, active: false }, { expectedVersion: 1, active: false, reason: " " }]) {
    invalid(() => normalizeTeamActiveBody(bad));
  }
});

test("work projects input: a new delivery", () => {
  const add = (extra) => normalizeDeliveryInput({ equipmentTypeCode: "split", qty: 2, ...extra }, { ...codes, partial: false });
  assert.deepEqual(add({}), { equipmentTypeCode: "split", qty: 2 });
  // The database decides whether a delivered line needs a received quantity.
  assert.deepEqual(add({ status: "delivered" }), { equipmentTypeCode: "split", qty: 2, status: "delivered" });
  assert.deepEqual(add({ qty: "١٠٠٠٠", receivedQty: "۳", plannedDate: "2027-02-28", deliveredAt: "2027-02-28T09:30:00+03:00",
    vehicle: " شاحنة ", driver: "", note: "سطر\nثان" }),
  { equipmentTypeCode: "split", qty: 10000, receivedQty: 3, plannedDate: "2027-02-28",
    deliveredAt: "2027-02-28T09:30:00+03:00", vehicle: "شاحنة", driver: null, note: "سطر\nثان" });
  for (const deliveredAt of ["2027-02-28T09:30Z", "2027-02-28T09:30:15.123Z", "2027-02-28T23:59:59-05:30"]) {
    assert.equal(add({ deliveredAt }).deliveredAt, deliveredAt);
  }
  for (const deliveredAt of ["2027-02-28", "2027-02-28T09:30:00", "2027-02-30T09:30:00Z", "2027-02-28 09:30:00Z",
    "2027-02-28T24:00:00Z", "2027-02-28T09:60:00Z", "2027-02-28T09:30:00+25:00", 5]) {
    invalid(() => add({ deliveredAt }), /deliveredAt/);
  }
  for (const extra of [
    { qty: 0 }, { qty: 10001 }, { qty: 1.5 }, { qty: null }, { receivedQty: 0 }, { status: "cancelled" },
    { status: "lost" }, { status: null }, { plannedDate: "2027-02-30" }, { equipmentTypeCode: "central" },
    { vehicle: "x".repeat(61) }, { driver: "x".repeat(121) }, { referenceNumber: "x".repeat(61) },
    { receivingPerson: "x".repeat(121) }, { note: "x".repeat(1001) }, { reason: "x".repeat(501) }, { statusReason: "x" },
  ]) invalid(() => add(extra));
  invalid(() => normalizeDeliveryInput({ qty: 1 }, { partial: false }));
  invalid(() => normalizeDeliveryInput({ equipmentTypeCode: "split" }, { partial: false }));
});

test("work projects input: delivery changes keep only the keys sent", () => {
  const change = (raw) => normalizeDeliveryInput(raw, { partial: true });
  assert.deepEqual(change({ status: "cancelled", reason: "سبب" }), { status: "cancelled", reason: "سبب" });
  assert.deepEqual(change({ plannedDate: null, deliveredAt: null, receivedQty: null, note: "" }),
    { plannedDate: null, deliveredAt: null, receivedQty: null, note: null });
  for (const bad of [{}, null, { equipmentTypeCode: "split" }, { qty: null }, { x: 1 }]) invalid(() => change(bad));
});

test("work plan input: statuses and warnings are the database's codes", () => {
  assert.deepEqual(PLAN_STATUSES, ["draft", "approved", "withdrawn"]);
  assert.deepEqual(PLAN_WARNINGS, ["over_capacity", "not_ready", "blocked", "over_remaining"]);
});

test("work plan input: Arabic-Indic digits in numbers", () => {
  const item = normalizePlanItemBody({ siteId: 9, teamId: 11, equipmentTypeCode: "split", workDate: "2027-01-04", qty: "٤" });
  assert.equal(item.item.qty, 4);
  assert.deepEqual(normalizePlanChanges({ expectedVersion: 1, changes: { teamId: 2, qty: "۱۲" } }),
    { expectedVersion: 1, changes: { teamId: 2, qty: 12 } });
  assert.deepEqual(normalizePlanSuggestBody({ fromDate: "2027-01-04", days: "٣" }),
    { fromDate: "2027-01-04", days: 3, includeFriday: false });
  assert.deepEqual(normalizePlanQuery(new URLSearchParams({ days: "٥" })), { from: null, days: 5 });
});

test("work plan input: changes and approve targets", () => {
  invalid(() => normalizePlanChanges({ expectedVersion: 1, changes: {} }), /empty/);
  invalid(() => normalizePlanChanges({ expectedVersion: 1, changes: { status: "draft" } }), /unknown/);
  invalid(() => normalizePlanChanges({ expectedVersion: 1, changes: { workDate: null } }));
  invalid(() => normalizePlanChanges({ expectedVersion: 1, changes: { qty: 1 } }, { move: true }), /reason/);
  assert.deepEqual(normalizePlanApproveBody({ from: "2027-01-04", to: "2027-01-04" }),
    { itemIds: null, from: "2027-01-04", to: "2027-01-04" });
  invalid(() => normalizePlanApproveBody({ itemIds: [1], to: "2027-01-04" }));
});
