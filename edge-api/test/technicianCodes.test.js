import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseTechnicianAssignment } from "../src/services/importService.js";
import {
  buildTechnicianExcelCodeLookup,
  normalizeExcelTechnicianCodeSingle,
  resolveTechnicianByExcelCode,
} from "../src/services/techniciansService.js";

describe("technician Excel code parsing", () => {
  it("keeps multi-letter technician codes such as MUB intact", () => {
    assert.equal(normalizeExcelTechnicianCodeSingle("MUB"), "MUB");
    assert.equal(normalizeExcelTechnicianCodeSingle("MED-MUB"), "MED-MUB");

    const assignment = parseTechnicianAssignment("* MED-MUB - by: trkeebpro comp.");
    assert.equal(assignment.techId, "MED-MUB");
    assert.equal(assignment.areaCode, "MED");
    assert.equal(assignment.techCode, "MUB");
    assert.equal(assignment.areaName, "Madinah");
    assert.equal(assignment.techShortName, "Mubsher");
  });

  it("matches imported MUB requests to a technician registered with MUB", () => {
    const lookup = buildTechnicianExcelCodeLookup([
      { id: 7, user_id: 77, name: "MUB Technician", excel_technician_code: "MUB" },
      { id: 8, user_id: 88, name: "Mohsin", excel_technician_code: "M" },
    ]);

    assert.equal(resolveTechnicianByExcelCode(lookup, "MUB")?.id, 7);
    assert.equal(resolveTechnicianByExcelCode(lookup, "M")?.id, 8);
  });

  it("matches the current team multi-code Excel assignments", () => {
    const lookup = buildTechnicianExcelCodeLookup([
      { id: 1, user_id: 11, name: "Ali", excel_technician_code: "R-A,BUR-A,QAS-A,D-A,KH-A,Q-A,DH-A" },
      { id: 2, user_id: 22, name: "Ghulam", excel_technician_code: "D-GL,KH-GL,Q-GL" },
      { id: 3, user_id: 33, name: "Shazbad", excel_technician_code: "D-SH,KH-SH,Q-SH" },
    ]);

    assert.equal(resolveTechnicianByExcelCode(lookup, "BUR-A")?.id, 1);
    assert.equal(resolveTechnicianByExcelCode(lookup, "QAS-A")?.id, 1);
    assert.equal(resolveTechnicianByExcelCode(lookup, "D-GL")?.id, 2);
    assert.equal(resolveTechnicianByExcelCode(lookup, "KH-SH")?.id, 3);
  });
});
