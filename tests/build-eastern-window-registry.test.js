import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeWindowWorkbookRows, reconcileWindowSources } from "../scripts/build-eastern-window-registry.mjs";

const headers = ["الرقم الوزاري", "اسم المدرسة", "المكتب الإداري", "المشرف الميداني", "خطوط الطول", "خطوط العرض", "مكيف شباك "];

describe("Eastern window registry builder", () => {
  it("maps source columns and ignores blank and total rows", () => {
    const result = normalizeWindowWorkbookRows({
      sourceFile: "القطيف.xlsx",
      rows: [headers, [53304, "ابتدائية العقيق", "القطيف", "باسم", 50.08, 26.48, 3], [null, null, null, null, null, null, 3], []],
    });
    assert.deepEqual(result.records, [{
      sourceFile: "القطيف.xlsx", sourceRow: 2, schoolCode: "53304", schoolName: "ابتدائية العقيق",
      areaName: "المنطقة الشرقية", cityCode: "qatif", educationOffice: "القطيف", windowUnits: 3,
      splitUnits: 0, latitude: 26.48, longitude: 50.08, supervisorName: "باسم", provisionalCode: false,
    }]);
    assert.equal(result.issues.length, 0);
  });

  it("keeps unknown missing ministry numbers blocking instead of inventing identifiers", () => {
    const result = reconcileWindowSources([{ sourceFile: "الخبر.xlsx", rows: [headers,
      [null, "مدرسة بلا رقم", "الخبر", "م.نجوى العتيبي", null, null, 10],
    ] }]);
    assert.equal(result.records[0].schoolCode, "");
    assert.equal(result.summary.schoolCount, 1);
    assert.equal(result.summary.windowUnitCount, 10);
    assert.equal(result.summary.blockingIssueCount, 1);
    assert.deepEqual(result.issues.map((entry) => entry.code), ["missing_school_code", "missing_coordinates"]);
  });

  it("uses the same approved provisional identifiers as the desktop application", () => {
    const result = reconcileWindowSources([{ sourceFile: "الخبر.xlsx", rows: [headers,
      [null, "الابتدائية الأولى لتحفيظ القران الكريم بالثقبة", "الخبر", "م.نجوى العتيبي", null, null, 10],
      [null, "الثانوية الأولى بالثقبة", "الخبر", "م.نجوى العتيبي", null, null, 10],
    ] }]);
    assert.deepEqual(result.records.map((row) => row.schoolCode), ["520110", "0123044"]);
    assert.equal(result.summary.blockingIssueCount, 0);
    assert.equal(result.issues.filter((entry) => entry.code === "provisional_ministry_code").length, 2);
  });

  it("reports duplicate ministry numbers across files", () => {
    const result = reconcileWindowSources([
      { sourceFile: "القطيف.xlsx", rows: [headers, [1, "مدرسة أ", "القطيف", "أ", 50, 26, 3]] },
      { sourceFile: "الخبر.xlsx", rows: [headers, [1, "مدرسة ب", "الخبر", "ب", 50, 26, 4]] },
    ]);
    assert.equal(result.summary.blockingIssueCount, 1);
    assert.equal(result.issues.at(-1).code, "duplicate_school_code");
  });
});
