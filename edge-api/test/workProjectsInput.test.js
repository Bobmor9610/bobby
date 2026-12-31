import test from "node:test";
import assert from "node:assert/strict";

import {
  WORK_LIMITS,
  WorkProjectsError,
  normalizeAddSitesBody,
  normalizeAreaNames,
  normalizeCreateProject,
  normalizeLineBody,
  normalizePhone,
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
