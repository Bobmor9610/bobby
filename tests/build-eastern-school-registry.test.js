import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reconcileEasternSchoolRows } from "../scripts/build-eastern-school-registry.mjs";

describe("eastern school registry reconciliation", () => {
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
