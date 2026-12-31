import assert from "node:assert/strict";
import { describe, it } from "node:test";
import writeXlsxFile from "write-excel-file/node";

import { matchRoute } from "../src/routeMatcher.js";
import { resolveRequestBodyLimit } from "../src/modules/requestBodyLimit.js";
import { MAX_PROJECT_SITE_WORKBOOK_BYTES, readSingleSheetRows } from "../src/services/projectSiteImportParser.js";
import { normalizeSiteInput } from "../src/services/workProjectsInput.js";
import { createWorkProjectsService } from "../src/services/workProjectsService.js";
import { previewWorkSiteImport, workNormalizeName } from "../src/services/workSiteImport.js";

const LOCAL = ["school_code", "school_name", "area_name", "window_units", "split_units", "address", "latitude",
  "longitude", "contact_name", "contact_phone", "notes"];
const areas = [{ id: 1, name: "القطيف " }, { id: 2, name: "الدمام" }];
const equipmentCodes = ["split", "window"];
const local = (values = {}) => LOCAL.map((key) => ({
  school_code: "S1", school_name: "مدرسة النور", area_name: "القطيف", split_units: 1, ...values,
}[key] ?? null));
const preview = (rows, { headers = LOCAL, existingSites = [], ...rest } = {}) =>
  previewWorkSiteImport({ headers, rows, areas, equipmentCodes, existingSites, ...rest });
const site = (overrides) => ({
  id: 50, siteCode: "OLD", normalizedName: "x", areaId: 1, lifecycle: "open", latitude: null, longitude: null, ...overrides,
});
// 100 m north of (26.5, 50): one degree of latitude is about 111.2 km.
const NEAR = 26.5 + 100 / 111_195;

describe("work site import preview", () => {
  it("work site import reads a local export row with Arabic-Indic digits", () => {
    const result = preview([local({ school_code: 1234, split_units: "٤", window_units: "۰", contact_name: "أحمد", contact_phone: "٠٥٠١٢٣٤٥٦٧" })]);
    assert.equal(result.format, "local_export");
    const [row] = result.rows;
    assert.deepEqual(row.errors, []);
    assert.equal(row.site.siteCode, "1234");
    assert.equal(row.site.siteType, "school");
    assert.equal(row.site.areaId, 1);
    assert.deepEqual(row.site.lines, [{ equipmentTypeCode: "split", plannedQty: 4 }]);
    assert.equal(row.site.contacts[0].phoneE164, "+966501234567");
    // What the preview returns is accepted again by workSitesAdd.
    assert.deepEqual(normalizeSiteInput(row.site, { equipmentCodes }), row.site);
  });

  it("work site import skips blank rows and keeps sheet row numbers", () => {
    const result = preview([local(), LOCAL.map(() => null), [], local({ school_code: "S2", school_name: "ب" })]);
    assert.deepEqual(result.rows.map((row) => row.rowNumber), [2, 5]);
    assert.equal(result.totals.rows, 2);
  });

  it("work site import marks a repeated code and a repeated name inside the file", () => {
    const result = preview([local({ school_code: "١٠" }), local({ school_code: "10", school_name: "أخرى" }), local({ school_code: "11" })]);
    assert.deepEqual(result.rows[1].duplicateOf, { kind: "in_file", siteId: null, rowNumber: 2 });
    assert.equal(result.rows[1].site, null);
    assert.equal(result.rows[1].errors.length, 1);
    assert.deepEqual(result.rows[2].duplicateOf, { kind: "in_file", siteId: null, rowNumber: 2 });
    assert.deepEqual(result.rows[2].errors, []);
    assert.equal(result.rows[2].warnings.length, 1);
  });

  it("work site import refuses a code in use and warns on a name in the same area", () => {
    const existingSites = [site({ siteCode: "S1", lifecycle: "cancelled" }), site({ id: 51, normalizedName: workNormalizeName("مدرسة النور") })];
    const [taken, named] = preview([local(), local({ school_code: "S9" })], { existingSites }).rows;
    assert.deepEqual(taken.duplicateOf, { kind: "code", siteId: 50, rowNumber: null });
    assert.equal(taken.site, null);
    assert.deepEqual(named.duplicateOf, { kind: "name_area", siteId: 51, rowNumber: null });
    assert.deepEqual(named.errors, []);
  });

  it("work site import warns about an open site within 150 m only", () => {
    const rows = [local({ latitude: NEAR, longitude: "٥٠" })];
    const open = preview(rows, { existingSites: [site({ latitude: 26.5, longitude: 50 })] }).rows[0];
    assert.deepEqual(open.duplicateOf, { kind: "distance", siteId: 50, rowNumber: null });
    assert.deepEqual(open.errors, []);
    assert.equal(open.warnings.length, 1);
    for (const other of [site({ latitude: 26.5, longitude: 50, lifecycle: "closed" }), site({ latitude: 26.503, longitude: 50 })]) {
      assert.equal(preview(rows, { existingSites: [other] }).rows[0].duplicateOf, null);
    }
  });

  it("work site import warns outside Saudi bounds, errors on an unknown area, and totals add up", () => {
    const result = preview([
      local({ latitude: 45, longitude: 50, window_units: 2 }),
      local({ school_code: "S2", school_name: "ب", area_name: "جدة" }),
      local({ school_code: "S3", school_name: "ج", split_units: null }),
      local({ school_code: "S4", school_name: "د", contact_phone: "12" }),
    ]);
    const [outside, unknown, empty, phone] = result.rows;
    assert.deepEqual(outside.errors, []);
    assert.equal(outside.warnings.length, 1);
    assert.equal(outside.site.latitude, 45);
    assert.deepEqual(unknown.errors, ["المنطقة غير موجودة في المشروع"]);
    assert.equal(empty.errors.length, 1);
    // A bad number does not cost the row: the contact is kept without it.
    assert.deepEqual(phone.errors, []);
    assert.deepEqual(phone.warnings, ["الرقم غير صالح ولم يُحفظ"]);
    assert.deepEqual(phone.site.contacts, [{ roleLabel: "جهة الاتصال", name: null, phoneE164: null, phoneDisplay: null }]);
    assert.deepEqual(result.totals, { rows: 4, valid: 2, withErrors: 2, duplicates: 0, units: { split: 2, window: 2 } });
  });

  it("work site import keeps the name of a contact whose number is not valid", () => {
    const [row] = preview([local({ contact_name: "أحمد", contact_phone: "+0123456789" })]).rows;
    assert.deepEqual(row.errors, []);
    assert.deepEqual(row.warnings, ["الرقم غير صالح ولم يُحفظ"]);
    assert.deepEqual(row.site.contacts, [{ roleLabel: "جهة الاتصال", name: "أحمد", phoneE164: null, phoneDisplay: null }]);
  });

  it("work site import reads a landline that Excel stored without its 0", () => {
    const [row] = preview([local({ contact_phone: 138490836 })]).rows;
    assert.deepEqual(row.warnings, []);
    assert.equal(row.site.contacts[0].phoneE164, "+966138490836");
  });

  it("work site import matches header spellings the way names are matched", () => {
    const headers = [" إسم المدرسه ", "اسم   المنطقة", "عدد مكيفات سبليت", "مكيفات الشباك", "رقم التواصل ( الحارس )"];
    const [row] = preview([["مدرسة النور", "القطيف", "٣", 2, "0501234567"]], { headers }).rows;
    assert.deepEqual(row.errors, []);
    assert.equal(row.site.name, "مدرسة النور");
    assert.deepEqual(row.site.lines, [{ equipmentTypeCode: "split", plannedQty: 3 }, { equipmentTypeCode: "window", plannedQty: 2 }]);
    assert.equal(row.site.contacts[0].phoneE164, "+966501234567");
    for (const name of ["مكيفات سبليت", "عدد مكيفات الشباك", "مكيفات سبلت"]) {
      assert.equal(preview([["م", "القطيف", 1]], { headers: ["اسم المدرسة", "المنطقة", name] }).rows[0].site.lines[0].plannedQty, 1, name);
    }
    // The local export keeps its format when a header differs only in case or spacing.
    const local = LOCAL.map((header, index) => (index === 0 ? " School_Code " : header));
    assert.equal(preview([], { headers: local }).format, "local_export");
  });

  it("work site import lists the columns it reads and the ones it ignores", () => {
    const headers = ["اسم المدرسة", "", "المنطقة", "كود المدينة", "عدد مكيفات سبلت", "عمود آخر", null];
    const result = preview([["م", "", "القطيف", "C1", 1, "x"]], { headers });
    assert.deepEqual(result.columns, { used: ["اسم المدرسة", "المنطقة", "عدد مكيفات سبلت"], ignored: ["كود المدينة", "عمود آخر"] });
    assert.deepEqual(preview([local()]).columns, { used: LOCAL, ignored: [] });
  });

  it("work site import reads Arabic headers, site types and role contacts", () => {
    const headers = ["كود المدرسة", "اسم المدرسة", "اسم المنطقة", "عدد مكيفات سبلت", "نوع الموقع", "المشرف", "رقم المشرف", "رقم التواصل (الحارس)"];
    const result = preview([["", "مبنى", "الدمام", "٢", "مبنى", "سعد", "0112345678", 501234567]], { headers });
    assert.equal(result.format, "excel");
    const [row] = result.rows;
    assert.deepEqual(row.errors, []);
    assert.equal(row.site.siteType, "building");
    assert.equal(row.site.siteCode, null);
    assert.deepEqual(row.site.contacts.map((c) => [c.roleLabel, c.phoneE164]), [["المشرف", "+966112345678"], ["الحارس", "+966501234567"]]);
  });

  // Expected values are the output of public.work_normalize_name's expression on the local database.
  it("work site import normalizes names like public.work_normalize_name", () => {
    const cases = [
      ["  مَدْرَسَةُ  النُّـور (بنين) ", "مدرسه النور بنين"],
      ["أإآٱةىؤئ", "ااااهيوي"],
      ["٠١٢٣٤٥٦٧٨٩ ۱۲", "0123456789 ۱۲"],
      ["Al-Noor_School / No.1 & 2 'A' \"B\"", "al noor school no 1 2 a b"],
      ["a\tb\nc\u00a0d\u2003e\u2007f\u202fg\u3000h\u0085i\u180ej", "a b c d e f g h i\u180ej"],
      ["ابتدائية؛ الأولى: (أ)+ب، ج\\د", "ابتداييه الاولي ا ب ج د"],
      ["\u00a0x\u00a0", "x"],
      ["a\ufeffb", "a\ufeffb"],
      ["ء ٔ ـــ x?!#", "ء ٔ x?!#"],
    ];
    for (const [input, expected] of cases) assert.equal(workNormalizeName(input), expected, JSON.stringify(input));
  });
});

const workbook = async (rows) => {
  const buffer = await (await writeXlsxFile(rows.map((row) => row.map((value) => (
    value === null ? null : { value, type: typeof value === "number" ? Number : String }
  ))))).toBuffer();
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
};

function harness({ role = "operations_manager" } = {}) {
  const calls = [];
  const service = createWorkProjectsService({
    json: (body, status) => ({ body, status }),
    requireRoles: async () => ({ sub: "41", role }),
    getDatabase: () => ({
      workProjects: {
        readWorkProject: async (input) => { calls.push(["readWorkProject", input]); return { areas, equipmentTypes: equipmentCodes.map((code) => ({ code })) }; },
        readWorkSites: async (input) => {
          calls.push(["readWorkSites", input]);
          return { sites: [{ id: 9, siteCode: "OLD", name: "مدرسه النور", areaId: 1, lifecycle: "open", latitude: null, longitude: null }] };
        },
      },
    }),
  });
  return { service, calls };
}

const upload = (parts) => {
  const form = new FormData();
  for (const [name, bytes] of parts) form.append(name, new File([bytes], "sites.xlsx"));
  return new Request("https://api.test/x", { method: "POST", body: form });
};
const ENABLED = { WORK_PROJECTS_HTTP_ENABLED: "true" };
const post = (service, request, env = ENABLED) => service.workSiteImportPreview(request, { projectId: "7" }, env);

describe("work site import route", () => {
  it("work site import route matches and allows a 5 MiB workbook", () => {
    assert.deepEqual(matchRoute("/api/work-projects/7/site-imports/preview", "POST"),
      { id: "workSiteImportPreview", params: { projectId: "7" } });
    assert.equal(matchRoute("/api/work-projects/0/site-imports/preview", "POST").id, "notFound");
    assert.ok(resolveRequestBodyLimit("workSiteImportPreview") > MAX_PROJECT_SITE_WORKBOOK_BYTES);
  });

  it("work site import route previews a real workbook and saves nothing", async () => {
    const { service, calls } = harness();
    const bytes = await workbook([LOCAL, local(), LOCAL.map(() => null), local({ school_code: "S2", split_units: "٤" })]);
    const response = await post(service, upload([["file", bytes]]));
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.rows.map((row) => row.rowNumber), [2, 4]);
    assert.deepEqual(response.body.rows[0].duplicateOf, { kind: "name_area", siteId: 9, rowNumber: null });
    assert.deepEqual(calls.map(([name]) => name), ["readWorkProject", "readWorkSites"]);
  });

  it("work site import route refuses bad uploads, other roles and a disabled flag", async () => {
    const { service, calls } = harness();
    const bytes = await workbook([LOCAL, local()]);
    const expect = async (request, status, code) => {
      const response = await post(service, request);
      assert.equal(response.status, status, JSON.stringify(response.body));
      assert.equal(response.body.code, code);
    };
    await expect(new Request("https://api.test/x", { method: "POST", body: "{}" }), 415, "WORK_CONTENT_TYPE_REQUIRED");
    await expect(upload([]), 400, "WORK_INPUT_INVALID");
    await expect(upload([["other", bytes]]), 400, "WORK_INPUT_INVALID");
    await expect(upload([["file", bytes], ["file", bytes]]), 400, "WORK_INPUT_INVALID");
    await expect(upload([["file", new TextEncoder().encode("not a zip")]]), 400, "WORK_INPUT_INVALID");
    await expect(upload([["file", new Uint8Array(MAX_PROJECT_SITE_WORKBOOK_BYTES + 1)]]), 413, "WORK_PAYLOAD_TOO_LARGE");
    assert.equal(calls.length, 0);
    assert.equal((await post(service, upload([["file", bytes]]), {})).status, 503);
    assert.equal((await post(harness({ role: "technician" }).service, upload([["file", bytes]]))).status, 403);
  });

  it("work site import reads one sheet with its header row", async () => {
    const { headers, rows } = readSingleSheetRows(await workbook([["a", "b"], ["1", null]]));
    assert.deepEqual(headers, ["a", "b"]);
    assert.deepEqual(rows, [["1", null]]);
  });
});
