import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reconcileEasternSchoolRows, easternCityForOffice } from "../scripts/build-eastern-school-registry.mjs";

describe("eastern school registry reconciliation", () => {
  it("maps approved offices to canonical cities and leaves unresolved offices blank", () => {
    assert.deepEqual(easternCityForOffice("شرق الدمام"), { cityCode: "dammam", cityName: "الدمام" });
    assert.deepEqual(easternCityForOffice("غرب الدمام"), { cityCode: "dammam", cityName: "الدمام" });
    assert.deepEqual(easternCityForOffice("الشرقية والاحساء / الاحساء"), { cityCode: "ahsa", cityName: "الأحساء" });
    assert.deepEqual(easternCityForOffice("العديد"), { cityCode: "", cityName: "" });
    assert.deepEqual(easternCityForOffice("الجنوبية / جازان"), { cityCode: "", cityName: "" });
  });

  it("reports unresolved rows separately from accepted equipment totals", () => {
    const result = reconcileEasternSchoolRows([
      { source: "east", schoolCode: "A", schoolName: "Accepted", office: "شرق الدمام", windowUnits: 4, splitUnits: 5 },
      { source: "unknown", schoolCode: "B", schoolName: "Review", office: "العديد", windowUnits: 1, splitUnits: 2 },
      { source: "outside", schoolCode: "C", schoolName: "Outside", office: "الجنوبية / جازان", windowUnits: 0, splitUnits: 3 },
    ]);
    assert.equal(result.summary.importableSchoolCount, 1);
    assert.equal(result.summary.blockingRecordCount, 2);
    assert.equal(result.summary.acceptedWindowUnits, 4);
    assert.equal(result.summary.acceptedSplitUnits, 5);
    assert.deepEqual(result.summary.blockingRecords.map((row) => row.code), ["unknown_city", "city_outside_project_scope"]);
  });
  it("merges confirmed duplicate schools additively and preserves non-imported equipment", () => {
    const result = reconcileEasternSchoolRows([
      { source: "base", schoolCode: "S-55127", schoolName: "الابتدائية السادسة عشر بالقطيف", office: "القطيف", splitUnits: 4 },
      { source: "zamil", schoolCode: "55127", schoolName: "الابتدائية السادسة عشر بالقطيف", office: "القطيف", splitUnits: 9, packageUnits: 2 },
      { source: "ahsa", schoolCode: "100", schoolName: "مدرسة أخرى", office: "الأحساء", splitUnits: 3 },
    ]);

    assert.equal(result.summary.sourceRowCount, 3);
    assert.equal(result.summary.schoolCount, 2);
    assert.equal(result.summary.duplicateCount, 1);
    assert.equal(result.summary.splitUnits, 16);
    assert.equal(result.summary.packageUnits, 2);
    assert.partialDeepStrictEqual(result.rows.find((row) => row.schoolCode === "55127"), {
      windowUnits: 0,
      splitUnits: 13,
      packageUnits: 2,
      sources: ["base", "zamil"],
    });
  });

  it("creates the same stable code for repeated blank ministry codes", () => {
    const first = reconcileEasternSchoolRows([
      { source: "base", schoolName: "الابتدائية الأولى بالدمام", office: "شرق الدمام", splitUnits: 120 },
    ]).rows[0].schoolCode;
    const second = reconcileEasternSchoolRows([
      { source: "base", schoolName: "الابتدائية الأولى بالدمام", office: "شرق الدمام", splitUnits: 120 },
    ]).rows[0].schoolCode;

    assert.match(first, /^EST-GEN-[A-F0-9]{12}$/);
    assert.equal(first, second);
  });
});
