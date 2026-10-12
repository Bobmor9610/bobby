import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SCHOOL_COMMAND_BYTES,
  ProjectSchoolContractError,
  mapCommandResult,
  mapFormOptions,
  mapSchoolDetail,
  parseCreateSchool,
  parseDeactivateSchool,
  parseReactivateSchool,
  parseSetQuantities,
  parseSiteId,
  parseUpdateSchool,
  readIdempotencyKey,
  readSchoolCommandBody,
  schoolErrorResponse,
} from "../src/services/projectSchoolContract.js";

const json = (data, status) => ({ data, status });
const reason = "إضافة مدرسة معتمدة من العميل";
const expectCode = (fn, code) => assert.throws(fn, (error) => error instanceof ProjectSchoolContractError && error.code === code);

describe("project school contract", () => {
  it("parses a create command with trimmed details and optional code", () => {
    const parsed = parseCreateSchool({
      name: "  ابتدائية النور ", siteCode: "", projectAreaId: 16, projectAreaCityId: 3,
      contactPhone: "0550000000", latitude: 26.5, longitude: 50.0,
      quantities: [{ equipmentTypeId: 14, units: 6 }], reason,
    });
    assert.equal(parsed.expectedVersion, null);
    assert.equal(parsed.command.type, "create");
    assert.equal(parsed.command.name, "ابتدائية النور");
    assert.equal(parsed.command.siteCode, "");
    assert.equal(parsed.command.projectAreaId, 16);
    assert.deepEqual(parsed.command.quantities, [{ equipmentTypeId: 14, units: 6 }]);
    assert.equal(parsed.command.address, "");
  });

  it("rejects unknown fields, missing name, bad area, half coordinates and bad phones", () => {
    const base = { name: "مدرسة", projectAreaId: 1, quantities: [{ equipmentTypeId: 1, units: 1 }], reason };
    expectCode(() => parseCreateSchool({ ...base, extra: 1 }), "PROJECT_SCHOOL_FIELD_NOT_ALLOWED");
    expectCode(() => parseCreateSchool({ ...base, name: "  " }), "PROJECT_SCHOOL_NAME_REQUIRED");
    expectCode(() => parseCreateSchool({ ...base, projectAreaId: "1" }), "PROJECT_SCHOOL_AREA_INVALID");
    expectCode(() => parseCreateSchool({ ...base, latitude: 26 }), "PROJECT_SCHOOL_LOCATION_INVALID");
    expectCode(() => parseCreateSchool({ ...base, contactPhone: "abc" }), "PROJECT_SCHOOL_PHONE_INVALID");
  });

  it("requires a 10-1000 character reason for structural commands", () => {
    expectCode(() => parseCreateSchool({ name: "م", projectAreaId: 1, quantities: [{ equipmentTypeId: 1, units: 1 }], reason: "قصير" }), "PROJECT_SCHOOL_REASON_REQUIRED");
    expectCode(() => parseDeactivateSchool({ expectedVersion: 2, reason: "x".repeat(1001) }), "PROJECT_SCHOOL_REASON_REQUIRED");
  });

  it("validates quantities as unique non-negative integers", () => {
    const body = { expectedVersion: 3, reason };
    expectCode(() => parseSetQuantities({ ...body, quantities: [] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    expectCode(() => parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 1, units: -1 }] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    expectCode(() => parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 1, units: 1.5 }] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    expectCode(() => parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 1, units: 1 }, { equipmentTypeId: 1, units: 2 }] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    const parsed = parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 14, units: 13 }] });
    assert.deepEqual(parsed, { expectedVersion: 3, command: { type: "set_quantities", quantities: [{ equipmentTypeId: 14, units: 13 }], reason } });
  });

  it("parses update, deactivate and reactivate with an expected version", () => {
    const update = parseUpdateSchool({ expectedVersion: 4, name: "مدرسة", siteCode: "55167" });
    assert.equal(update.expectedVersion, 4);
    assert.equal(update.command.type, "update_details");
    assert.equal("projectAreaId" in update.command, false);
    expectCode(() => parseUpdateSchool({ expectedVersion: 4, name: "مدرسة", projectAreaId: 2 }), "PROJECT_SCHOOL_FIELD_NOT_ALLOWED");
    expectCode(() => parseUpdateSchool({ name: "مدرسة" }), "PROJECT_SCHOOL_VERSION_REQUIRED");
    assert.deepEqual(parseDeactivateSchool({ expectedVersion: 1, reason }), { expectedVersion: 1, command: { type: "deactivate", reason } });
    assert.equal(parseReactivateSchool({ expectedVersion: 5, reason, quantities: [{ equipmentTypeId: 14, units: 2 }] }).command.type, "reactivate");
  });

  it("parses numeric site ids only", () => {
    assert.equal(parseSiteId("902"), 902);
    expectCode(() => parseSiteId("form-options"), "PROJECT_SCHOOL_ID_INVALID");
  });

  it("reads a strict idempotency key", () => {
    assert.equal(readIdempotencyKey(new Headers({ "idempotency-key": "3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d" })), "3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d");
    assert.equal(readIdempotencyKey(new Headers({ "idempotency-key": "project-1790000000000-abc123" })), "project-1790000000000-abc123");
    expectCode(() => readIdempotencyKey(new Headers()), "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
  });

  it("enforces json content type and the 32 KB limit", async () => {
    const ok = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: "{\"a\":1}" });
    assert.deepEqual(await readSchoolCommandBody(ok), { a: 1 });
    const text = new Request("https://x.test", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    await assert.rejects(readSchoolCommandBody(text), (error) => error.code === "PROJECT_SCHOOL_CONTENT_TYPE_REQUIRED" && error.status === 415);
    const big = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notes: "x".repeat(MAX_SCHOOL_COMMAND_BYTES) }) });
    await assert.rejects(readSchoolCommandBody(big), (error) => error.code === "PROJECT_SCHOOL_PAYLOAD_TOO_LARGE" && error.status === 413);
    const broken = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    await assert.rejects(readSchoolCommandBody(broken), (error) => error.code === "PROJECT_SCHOOL_PAYLOAD_INVALID");
  });

  it("maps a school row with executed minimums and execution state", () => {
    const dto = mapSchoolDetail({
      id: 902, project_id: 10, project_area_id: 16, project_area_city_id: null, site_code: "90001",
      site_code_provisional: true, version: 3, name: "مدرسة", status: "active",
      project_site_equipment_targets: [{ equipment_type_id: 14, baseline_unit_count: 13 }, { equipment_type_id: 13, baseline_unit_count: 0 }],
      project_site_equipment_executions: [{ equipment_type_id: 14, delivered_unit_count: 8, installed_unit_count: 8, accepted_unit_count: 0 }],
      project_site_executions: [{ stage: "assigned" }],
    });
    assert.equal(dto.siteCodeProvisional, true);
    assert.equal(dto.version, 3);
    assert.deepEqual(dto.quantities, [
      { equipmentTypeId: 13, units: 0, executedMinimum: 0 },
      { equipmentTypeId: 14, units: 13, executedMinimum: 8 },
    ]);
    assert.equal(dto.stage, "assigned");
    assert.equal(dto.hasExecution, true);
  });

  it("maps form options with active cities only", () => {
    const options = mapFormOptions({
      equipmentTypes: [{ id: 14, code: "split", name_ar: "سبلت", name_en: "Split", unit_name: "unit" }],
      areas: [{ id: 16, code: "QTF", name: "القطيف", project_area_cities: [
        { id: 3, city_code: "qatif", status: "active", operational_cities: { name_ar: "القطيف", name_en: "Qatif" } },
        { id: 4, city_code: "old", status: "inactive", operational_cities: { name_ar: "قديم", name_en: "Old" } },
      ] }],
    });
    assert.deepEqual(options.equipmentTypes, [{ id: 14, code: "split", nameAr: "سبلت", nameEn: "Split", unitName: "unit" }]);
    assert.deepEqual(options.areas[0].cities, [{ id: 3, cityCode: "qatif", nameAr: "القطيف", nameEn: "Qatif" }]);
  });

  it("maps command results", () => {
    assert.deepEqual(mapCommandResult({ siteId: 5, siteCode: "90001", siteCodeProvisional: true, status: "active", version: 1, configurationVersionId: 12, changeRequestId: null }),
      { siteId: 5, siteCode: "90001", siteCodeProvisional: true, status: "active", version: 1, configurationVersionId: 12, changeRequestId: null });
  });

  it("maps database errors to HTTP statuses", () => {
    const cases = [
      [{ code: "42501", message: "PROJECT_SCHOOL_ACCESS_DENIED" }, 403],
      [{ code: "P0002", message: "PROJECT_SCHOOL_NOT_FOUND" }, 404],
      [{ code: "40001", message: "PROJECT_SCHOOL_VERSION_CONFLICT" }, 409],
      [{ code: "23505", message: "PROJECT_SCHOOL_CODE_DUPLICATE" }, 409],
      [{ code: "23514", message: "PROJECT_SCHOOL_HAS_EXECUTION" }, 409],
      [{ code: "23514", message: "PROJECT_SCHOOL_CONFIGURATION_DRIFT" }, 409],
      [{ code: "P0001", message: "PROJECT_IDEMPOTENCY_KEY_REUSED" }, 409],
      [{ code: "22023", message: "PROJECT_SCHOOL_QUANTITIES_INVALID" }, 400],
      [{ code: "22P02", message: "invalid input syntax for type bigint" }, 400],
    ];
    for (const [error, status] of cases) {
      const response = schoolErrorResponse(Object.assign(new Error(error.message), { code: error.code }), null, {}, json);
      assert.equal(response.status, status, error.message);
    }
    assert.equal(schoolErrorResponse(new ProjectSchoolContractError("PROJECT_SCHOOL_NAME_REQUIRED"), null, {}, json).status, 400);
    assert.throws(() => schoolErrorResponse(new Error("socket hang up"), null, {}, json), /socket hang up/);
  });
});
