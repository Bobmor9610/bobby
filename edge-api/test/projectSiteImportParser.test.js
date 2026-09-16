import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import writeXlsxFile from "write-excel-file/node";

import {
  MAX_PROJECT_SITE_ARCHIVE_ENTRIES,
  MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES,
  MAX_PROJECT_SITE_ARCHIVE_TOTAL_BYTES,
  MAX_PROJECT_SITE_WORKBOOK_BYTES,
  assertProjectSiteWorkbookSize,
  normalizeProjectSiteRows,
  parseProjectSiteWorkbook,
  projectSiteImportParserInternals,
} from "../src/services/projectSiteImportParser.js";

const areas = [
  { id: 11, code: "JED", name: "جدة" },
  { id: 12, code: "RIY", name: "الرياض" },
];

const easternAreas = [{ id: 21, code: "EST", name: "المنطقة الشرقية" }];
const easternProjectCities = [
  { id: 101, projectAreaId: 21, cityCode: "dammam", cityName: "الدمام", status: "active" },
  { id: 102, projectAreaId: 21, cityCode: "ahsa", cityName: "الأحساء", status: "active" },
];

const spoofZipOriginalSizes = (archive, declaredOriginalSize) => {
  const spoofed = archive.slice();
  const view = new DataView(spoofed.buffer, spoofed.byteOffset, spoofed.byteLength);
  let localHeaders = 0;
  let centralHeaders = 0;
  for (let offset = 0; offset <= spoofed.byteLength - 4; offset += 1) {
    const signature = view.getUint32(offset, true);
    if (signature === 0x04034b50) {
      view.setUint32(offset + 22, declaredOriginalSize, true);
      localHeaders += 1;
    } else if (signature === 0x02014b50) {
      view.setUint32(offset + 24, declaredOriginalSize, true);
      centralHeaders += 1;
    }
  }
  assert.equal(localHeaders, 1);
  assert.equal(centralHeaders, 1);
  return spoofed;
};

describe("project school workbook parser", () => {
  it("resolves East and West Dammam to one project city while preserving office labels", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        { school_code: "DAM-E", school_name: "East", area_code: "EST", city_name: "الدمام", education_office: "شرق الدمام", window_units: 1, split_units: 0 },
        { school_code: "DAM-W", school_name: "West", area_code: "EST", city_code: "dammam", education_office: "غرب الدمام", window_units: 1, split_units: 0 },
      ],
      areas: easternAreas,
      projectCities: easternProjectCities,
      existingSites: [],
    });

    assert.deepEqual(result.issues, []);
    assert.equal(result.rows[0].projectAreaCityId, 101);
    assert.equal(result.rows[0].cityCode, "dammam");
    assert.equal(result.rows[0].educationOffice, "شرق الدمام");
    assert.equal(result.rows[1].projectAreaCityId, 101);
    assert.equal(result.rows[1].cityCode, "dammam");
    assert.equal(result.rows[1].educationOffice, "غرب الدمام");
    assert.notEqual(result.rows[0].rowFingerprint, result.rows[1].rowFingerprint);
  });

  it("resolves the composite Ahsa office label to ahsa", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [{ school_code: "AHSA-1", school_name: "Ahsa", area_code: "EST", city_name: "الشرقية والاحساء / الاحساء", education_office: "الأحساء", window_units: 0, split_units: 2 }],
      areas: easternAreas,
      projectCities: easternProjectCities,
      existingSites: [],
    });

    assert.deepEqual(result.issues, []);
    assert.equal(result.rows[0].projectAreaCityId, 102);
    assert.equal(result.rows[0].cityCode, "ahsa");
    assert.equal(result.rows[0].educationOffice, "الأحساء");
  });

  it("blocks Jazan as outside the Eastern project and Al Adid as unknown", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        { school_code: "JAZAN", school_name: "Jazan", area_code: "EST", education_office: "الجنوبية / جازان", window_units: 0, split_units: 1 },
        { school_code: "ADID", school_name: "Al Adid", area_code: "EST", education_office: "العديد", window_units: 0, split_units: 1 },
      ],
      areas: easternAreas,
      projectCities: easternProjectCities,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["city_outside_project_scope", "unknown_city"]);
  });

  it("requires an explicit city when an area owns multiple active cities, but supports one-city legacy rows", async () => {
    const ambiguous = await normalizeProjectSiteRows({
      rows: [{ school_code: "AMB", school_name: "Ambiguous", area_code: "EST", window_units: 1, split_units: 0 }],
      areas: easternAreas,
      projectCities: easternProjectCities,
      existingSites: [],
    });
    assert.equal(ambiguous.rows.length, 0);
    assert.equal(ambiguous.issues[0].code, "city_required");

    const legacy = await normalizeProjectSiteRows({
      rows: [{ school_code: "LEG", school_name: "Legacy", area_code: "EST", window_units: 1, split_units: 0 }],
      areas: easternAreas,
      projectCities: [easternProjectCities[0]],
      existingSites: [],
    });
    assert.deepEqual(legacy.issues, []);
    assert.equal(legacy.rows[0].projectAreaCityId, 101);
    assert.equal(legacy.rows[0].cityCode, "dammam");
  });

  it("does not infer a legacy city from an education-office alias when multiple cities are active", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [{
        school_code: "OFFICE-AMB",
        school_name: "Office-labelled legacy row",
        area_code: "EST",
        education_office: "شرق الدمام",
        window_units: 1,
        split_units: 0,
      }],
      areas: easternAreas,
      projectCities: easternProjectCities,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["city_required"]);
  });

  it("blocks conflicting explicit city code and city name deterministically", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [{
        school_code: "CITY-CONFLICT",
        school_name: "Conflicting city",
        area_code: "EST",
        city_code: "dammam",
        city_name: "الأحساء",
        window_units: 1,
        split_units: 0,
      }],
      areas: easternAreas,
      projectCities: easternProjectCities,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["city_conflict"]);
    assert.equal(result.issues[0].fieldName, "cityCode");
    assert.equal(result.issues[0].safeValue, "dammam / الأحساء");
    for (const testCase of [
      { schoolCode: "CITY-BOGUS-CODE", cityCode: "bogus", cityName: "الدمام", issueCode: "unknown_city", fieldName: "cityCode" },
      { schoolCode: "CITY-BOGUS-NAME", cityCode: "dammam", cityName: "bogus", issueCode: "unknown_city", fieldName: "cityName" },
      { schoolCode: "CITY-OUTSIDE-NAME", cityCode: "dammam", cityName: "جازان", issueCode: "city_outside_project_scope", fieldName: "cityName" },
    ]) {
      const invalid = await normalizeProjectSiteRows({
        rows: [{ school_code: testCase.schoolCode, school_name: testCase.schoolCode, area_code: "EST", city_code: testCase.cityCode, city_name: testCase.cityName, window_units: 1, split_units: 0 }],
        areas: easternAreas,
        projectCities: easternProjectCities,
        existingSites: [],
      });
      assert.equal(invalid.rows.length, 0);
      assert.deepEqual(invalid.issues.map((issue) => ({ code: issue.code, fieldName: issue.fieldName })), [
        { code: testCase.issueCode, fieldName: testCase.fieldName },
      ]);
    }
  });

  it("normalizes one Arabic school row with both equipment quantities", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          "كود المدرسة": " SCH-001 ",
          "اسم المدرسة": "مدرسة النور",
          المنطقة: "جدة",
          "مكيفات شباك": 8,
          "مكيفات سبلت": 5,
        },
      ],
      areas: [areas[0]],
      existingSites: [],
    });

    assert.deepEqual(result.rows[0], {
      rowNumber: 2,
      schoolCode: "SCH-001",
      schoolName: "مدرسة النور",
      projectAreaId: 11,
      projectAreaCityId: null,
      areaCode: "JED",
      cityCode: "",
      educationOffice: "",
      windowUnits: 8,
      splitUnits: 5,
      address: "",
      latitude: null,
      longitude: null,
      contactName: "",
      contactPhone: "",
      engineerName: "",
      engineerPhone: "",
      supervisorName: "",
      supervisorPhone: "",
      guardName: "",
      guardPhone: "",
      notes: "",
      rowFingerprint: result.rows[0].rowFingerprint,
    });
    assert.match(result.rows[0].rowFingerprint, /^[a-f0-9]{64}$/);
    assert.equal(result.issues.length, 0);
  });

  it("accepts English aliases, coordinates, and one zero equipment quantity", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "sch-002",
          school_name: "Al Noor",
          area_code: " riy ",
          area_name: "الرياض",
          window_units: 0,
          split_units: "4",
          address: " Riyadh ",
          latitude: "24.7136",
          longitude: "46.6753",
          contact_name: "Principal",
          contact_phone: "0500000000",
          notes: " Morning access ",
        },
      ],
      areas,
      existingSites: [],
    });

    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.areaReconciliation, [
      { projectAreaId: 12, areaCode: "RIY", areaName: "الرياض", windowUnitCount: 0, splitUnitCount: 4 },
    ]);
    assert.deepEqual(result.rows[0], {
      rowNumber: 2,
      schoolCode: "sch-002",
      schoolName: "Al Noor",
      projectAreaId: 12,
      projectAreaCityId: null,
      areaCode: "RIY",
      cityCode: "",
      educationOffice: "",
      windowUnits: 0,
      splitUnits: 4,
      address: "Riyadh",
      latitude: 24.7136,
      longitude: 46.6753,
      contactName: "Principal",
      contactPhone: "0500000000",
      engineerName: "",
      engineerPhone: "",
      supervisorName: "",
      supervisorPhone: "",
      guardName: "",
      guardPhone: "",
      notes: "Morning access",
      rowFingerprint: result.rows[0].rowFingerprint,
    });
  });

  it("blocks rows with no positive equipment quantity", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "SCH-ZERO",
          school_name: "Zero equipment",
          area_code: "JED",
          window_units: 0,
          split_units: 0,
        },
      ],
      areas,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["at_least_one_positive_unit_required"]);
  });

  it("blocks conflicting project area code and name", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "SCH-AREA",
          school_name: "Conflicting area",
          area_code: "JED",
          area_name: "الرياض",
          window_units: 1,
          split_units: 0,
        },
      ],
      areas,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["area_conflict"]);
  });

  it("allows exactly 5 MiB before workbook unzip", () => {
    assert.doesNotThrow(() => assertProjectSiteWorkbookSize({ byteLength: MAX_PROJECT_SITE_WORKBOOK_BYTES }));
  });

  it("rejects a workbook larger than 5 MiB before workbook unzip", () => {
    assert.throws(
      () => assertProjectSiteWorkbookSize({ byteLength: MAX_PROJECT_SITE_WORKBOOK_BYTES + 1 }),
      (error) => error.code === "file_size_exceeded" && error.status === 413,
    );
  });

  it("rejects a compressed-small workbook whose entry expands beyond the per-entry ceiling", async () => {
    const archive = zipSync({
      "xl/worksheets/sheet1.xml": new Uint8Array(MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES + 1),
    }, { level: 9 });
    assert.ok(archive.byteLength < MAX_PROJECT_SITE_WORKBOOK_BYTES);

    await assert.rejects(
      parseProjectSiteWorkbook({ arrayBuffer: archive.buffer, areas, existingSites: [] }),
      (error) => error.code === "archive_size_exceeded" && error.status === 413,
    );
  });

  it("bounds actual streamed output when local and central original sizes are spoofed small", async () => {
    const expandedBytes = 40 * 1024 * 1024;
    const archive = zipSync({
      "xl/worksheets/sheet1.xml": new Uint8Array(expandedBytes),
    }, { level: 9 });
    const spoofedArchive = spoofZipOriginalSizes(archive, 1024);
    assert.ok(spoofedArchive.byteLength < MAX_PROJECT_SITE_WORKBOOK_BYTES);

    let rejection;
    try {
      await parseProjectSiteWorkbook({ arrayBuffer: spoofedArchive.buffer, areas, existingSites: [] });
    } catch (error) {
      rejection = error;
    }

    assert.equal(rejection?.code, "archive_size_exceeded");
    assert.equal(rejection?.status, 413);
    assert.ok(rejection?.observedEntryBytes > MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES);
    assert.ok(
      rejection?.observedEntryBytes <= MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES + (2 * 1024 * 1024),
      `streaming rejection observed ${rejection?.observedEntryBytes} bytes before abort`,
    );
  });

  it("rejects a declared and actual entry-size mismatch below the archive ceilings", async () => {
    const archive = zipSync({
      "xl/worksheets/sheet1.xml": new Uint8Array(4096),
    }, { level: 9 });
    const spoofedArchive = spoofZipOriginalSizes(archive, 1024);

    await assert.rejects(
      parseProjectSiteWorkbook({ arrayBuffer: spoofedArchive.buffer, areas, existingSites: [] }),
      (error) => error.code === "archive_size_mismatch" && error.status === 413,
    );
  });

  it("continues parsing a valid XLSX after bounded streaming validation", async () => {
    const workbook = await writeXlsxFile([
      ["school_code", "school_name", "area_code", "window_units", "split_units"],
      ["SCH-VALID", "Valid school", "JED", 2, 1],
    ]).toBuffer();
    const arrayBuffer = workbook.buffer.slice(
      workbook.byteOffset,
      workbook.byteOffset + workbook.byteLength,
    );

    const result = await parseProjectSiteWorkbook({ arrayBuffer, areas, existingSites: [] });

    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].schoolCode, "SCH-VALID");
    assert.equal(result.rows[0].windowUnits, 2);
    assert.equal(result.rows[0].splitUnits, 1);
  });

  it("rejects a compressed-small workbook whose entries exceed the total expanded ceiling", async () => {
    const entryBytes = Math.floor(MAX_PROJECT_SITE_ARCHIVE_TOTAL_BYTES / 3) + 1;
    const archive = zipSync({
      "xl/worksheets/sheet1.xml": new Uint8Array(entryBytes),
      "xl/worksheets/sheet2.xml": new Uint8Array(entryBytes),
      "xl/worksheets/sheet3.xml": new Uint8Array(entryBytes),
    }, { level: 9 });
    assert.ok(entryBytes < MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES);
    assert.ok(archive.byteLength < MAX_PROJECT_SITE_WORKBOOK_BYTES);

    await assert.rejects(
      parseProjectSiteWorkbook({ arrayBuffer: archive.buffer, areas, existingSites: [] }),
      (error) => error.code === "archive_size_exceeded" && error.status === 413,
    );
  });

  it("rejects a workbook ZIP with too many entries before extracting them", async () => {
    const entries = Object.fromEntries(
      Array.from(
        { length: MAX_PROJECT_SITE_ARCHIVE_ENTRIES + 1 },
        (_unused, index) => [`xl/worksheets/entry-${index}.xml`, new Uint8Array([index % 255])],
      ),
    );
    const archive = zipSync(entries);

    await assert.rejects(
      parseProjectSiteWorkbook({ arrayBuffer: archive.buffer, areas, existingSites: [] }),
      (error) => error.code === "archive_entry_limit_exceeded" && error.status === 413,
    );
  });

  it("maps malformed workbook containers to a stable 400 error", async () => {
    await assert.rejects(
      parseProjectSiteWorkbook({
        arrayBuffer: new Uint8Array([1, 2, 3]).buffer,
        areas,
        existingSites: [],
      }),
      (error) => error.code === "invalid_workbook" && error.status === 400,
    );
  });

  it("does not classify unexpected implementation failures as workbook format errors", () => {
    assert.equal(
      projectSiteImportParserInternals.isExpectedWorkbookFormatError(
        new Error("unexpected implementation failure"),
      ),
      false,
    );
  });

  it("classifies expected XML parser failures as workbook format errors", () => {
    const parseError = new Error("Opening and ending tag mismatch");
    parseError.name = "ParseError";

    assert.equal(
      projectSiteImportParserInternals.isExpectedWorkbookFormatError(parseError),
      true,
    );
  });

  it("classifies the read-excel-file unsupported cell type diagnostic", () => {
    assert.equal(
      projectSiteImportParserInternals.isExpectedWorkbookFormatError(
        new TypeError("Cell type not supported: mystery"),
      ),
      true,
    );
  });

  it("classifies the read-excel-file missing cell style diagnostic", () => {
    assert.equal(
      projectSiteImportParserInternals.isExpectedWorkbookFormatError(
        new Error("Cell style not found: 41"),
      ),
      true,
    );
  });

  it("classifies inconsistent and missing sheet relationship diagnostics", () => {
    for (const message of [
      "Sheet ID not found: rId9",
      '"xl/worksheets/sheet9.xml" file not found inside the *.xlsx file zip archive',
    ]) {
      assert.equal(
        projectSiteImportParserInternals.isExpectedWorkbookFormatError(new Error(message)),
        true,
        message,
      );
    }
  });

  it("blocks duplicate codes and unknown areas without exposing contact values", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "SCH-003",
          school_name: "First",
          area_code: "JED",
          window_units: 1,
          split_units: 2,
        },
        {
          school_code: " sch-003 ",
          school_name: "Duplicate",
          area_code: "JED",
          window_units: 1,
          split_units: 2,
        },
        {
          school_code: "SCH-004",
          school_name: "Unknown",
          area_name: "Outside",
          window_units: 1,
          split_units: 2,
          contact_phone: "0501234567",
        },
      ],
      areas,
      existingSites: [],
    });

    assert.deepEqual(
      result.issues.map((issue) => issue.code),
      ["duplicate_school_code", "unknown_area"],
    );
    assert.ok(result.issues.every((issue) => issue.severity === "error"));
    assert.ok(result.issues.every((issue) => !issue.safeValue.includes("0501234567")));
    assert.deepEqual(result.rows.map((row) => row.schoolCode), ["SCH-003"]);
  });

  it("rejects required values, non-integer quantities, and invalid coordinates", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "",
          school_name: "",
          area_code: "",
          window_units: -1,
          split_units: 1.5,
          latitude: 91,
          longitude: -181,
        },
      ],
      areas,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(
      result.issues.map((issue) => issue.code),
      [
        "required_field",
        "required_field",
        "required_field",
        "invalid_quantity",
        "invalid_quantity",
        "invalid_coordinate",
        "invalid_coordinate",
      ],
    );
  });

  it("blocks quantities outside the PostgreSQL integer range", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [{
        school_code: "SCH-INT",
        school_name: "Integer overflow",
        area_code: "JED",
        window_units: 2147483648,
        split_units: 1,
      }],
      areas,
      existingSites: [],
    });

    assert.equal(result.rows.length, 0);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["invalid_quantity"]);
  });

  it("blocks a row that would overflow an aggregate PostgreSQL integer total", async () => {
    const result = await normalizeProjectSiteRows({
      rows: [
        { school_code: "SCH-A", school_name: "A", area_code: "JED", window_units: 2147483647, split_units: 1 },
        { school_code: "SCH-B", school_name: "B", area_code: "JED", window_units: 1, split_units: 1 },
      ],
      areas,
      existingSites: [],
    });

    assert.deepEqual(result.rows.map((row) => row.schoolCode), ["SCH-A"]);
    assert.deepEqual(result.issues.map((issue) => issue.code), ["quantity_total_exceeded"]);
    assert.equal(result.summary.windowUnitCount, 2147483647);
  });

  it("classifies add, update, and unchanged rows and computes exact area totals", async () => {
    const unchanged = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "SCH-005",
          school_name: "Existing",
          area_code: "JED",
          window_units: 3,
          split_units: 4,
        },
      ],
      areas,
      existingSites: [],
    });
    const result = await normalizeProjectSiteRows({
      rows: [
        {
          school_code: "SCH-005",
          school_name: "Existing",
          area_code: "JED",
          window_units: 3,
          split_units: 4,
        },
        {
          school_code: "SCH-006",
          school_name: "Changed",
          area_code: "JED",
          window_units: 1,
          split_units: 2,
        },
        {
          school_code: "SCH-007",
          school_name: "New",
          area_code: "RIY",
          window_units: 6,
          split_units: 7,
        },
      ],
      areas,
      existingSites: [
        { siteCode: " sch-005 ", fingerprint: unchanged.rows[0].rowFingerprint },
        { siteCode: "SCH-006", fingerprint: "different" },
      ],
    });

    assert.deepEqual(result.summary, {
      rowCount: 3,
      validRowCount: 3,
      errorCount: 0,
      warningCount: 0,
      uniqueSchoolCount: 3,
      windowUnitCount: 10,
      splitUnitCount: 13,
      addedCount: 1,
      updatedCount: 1,
      unchangedCount: 1,
    });
    assert.deepEqual(result.areaReconciliation, [
      { projectAreaId: 11, areaCode: "JED", areaName: "جدة", windowUnitCount: 4, splitUnitCount: 6 },
      { projectAreaId: 12, areaCode: "RIY", areaName: "الرياض", windowUnitCount: 6, splitUnitCount: 7 },
    ]);
  });
});
