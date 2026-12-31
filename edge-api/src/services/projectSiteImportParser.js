import convertValuesFromUint8ArraysToStrings from "../../node_modules/read-excel-file/modules/export/convertValuesFromUint8ArraysToStrings.js";
import filterZipArchiveEntry from "../../node_modules/read-excel-file/modules/export/filterZipArchiveEntry.js";
import parseSpreadsheetContents from "../../node_modules/read-excel-file/modules/xlsx/parseSpreadsheetContents.js";
import xml from "../../node_modules/read-excel-file/modules/xml/xml.js";
import unzipFromArrayBufferSync from "../../node_modules/read-excel-file/modules/zip/unzipFromArrayBufferSync.js";
import { Unzip, UnzipInflate, unzipSync } from "fflate";

export const PROJECT_SITE_HEADER_ALIASES = Object.freeze({
  schoolCode: ["school_code", "كود المدرسة"],
  schoolName: ["school_name", "اسم المدرسة"],
  areaCode: ["area_code", "كود المنطقة"],
  areaName: ["area_name", "المنطقة", "اسم المنطقة"],
  cityCode: ["city_code", "كود المدينة"],
  cityName: ["city_name", "اسم المدينة", "المدينة"],
  educationOffice: ["education_office", "مكتب التعليم", "الادارة التعليمية", "الإدارة التعليمية"],
  windowUnits: ["window_units", "مكيفات شباك", "عدد مكيفات شباك"],
  splitUnits: ["split_units", "مكيفات سبلت", "عدد مكيفات سبلت"],
  address: ["address", "العنوان"],
  latitude: ["latitude", "خط العرض"],
  longitude: ["longitude", "خط الطول"],
  contactName: ["contact_name", "اسم جهة الاتصال"],
  contactPhone: ["contact_phone", "هاتف جهة الاتصال"],
  engineerName: ["engineer_name", "المهندس"],
  engineerPhone: ["engineer_phone", "رقم المهندس"],
  supervisorName: ["supervisor_name", "المشرف"],
  supervisorPhone: ["supervisor_phone", "رقم المشرف"],
  guardName: ["guard_name", "الحارس"],
  guardPhone: ["guard_phone", "رقم التواصل ( الحارس)", "رقم التواصل (الحارس)"],
  notes: ["notes", "ملاحظات"],
});
export const MAX_PROJECT_SITE_WORKBOOK_BYTES = 5 * 1024 * 1024;
export const MAX_PROJECT_SITE_ARCHIVE_ENTRIES = 256;
export const MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES = 16 * 1024 * 1024;
export const MAX_PROJECT_SITE_ARCHIVE_TOTAL_BYTES = 32 * 1024 * 1024;
const PROJECT_SITE_ARCHIVE_INPUT_CHUNK_BYTES = 1024;
const POSTGRES_INTEGER_MAX = 2147483647;

const normalizeText = (value) => String(value ?? "").trim();
const normalizeLookup = (value) => normalizeText(value).toLowerCase();
const hasValues = (row) =>
  Array.isArray(row)
    ? row.some((value) => normalizeText(value) !== "")
    : Object.values(row || {}).some((value) => normalizeText(value) !== "");

const assertProjectSiteArchiveLimits = (arrayBuffer) => {
  let entryCount = 0;
  let totalOriginalSize = 0;
  const declaredEntries = [];
  unzipSync(new Uint8Array(arrayBuffer), {
    filter: ({ name, originalSize }) => {
      entryCount += 1;
      if (entryCount > MAX_PROJECT_SITE_ARCHIVE_ENTRIES) {
        throw codedError("archive_entry_limit_exceeded", 413);
      }
      if (!Number.isSafeInteger(originalSize) || originalSize < 0) {
        throw codedError("invalid_workbook", 400);
      }
      if (originalSize > MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES) {
        throw codedError("archive_size_exceeded", 413);
      }
      totalOriginalSize += originalSize;
      if (totalOriginalSize > MAX_PROJECT_SITE_ARCHIVE_TOTAL_BYTES) {
        throw codedError("archive_size_exceeded", 413);
      }
      declaredEntries.push({ name, originalSize });
      return false;
    },
  });
  return declaredEntries;
};

const assertProjectSiteArchiveActualSizes = (arrayBuffer, declaredEntries) => {
  const declaredEntriesByName = new Map();
  for (const entry of declaredEntries) {
    const sizes = declaredEntriesByName.get(entry.name) || [];
    sizes.push(entry.originalSize);
    declaredEntriesByName.set(entry.name, sizes);
  }
  let streamedEntryCount = 0;
  let observedTotalBytes = 0;
  const unzipper = new Unzip((file) => {
    streamedEntryCount += 1;
    const declaredSizes = declaredEntriesByName.get(file.name);
    const declaredOriginalSize = declaredSizes?.shift();
    if (
      !Number.isSafeInteger(declaredOriginalSize)
      || (file.originalSize !== undefined && (
        !Number.isSafeInteger(file.originalSize)
        || file.originalSize !== declaredOriginalSize
      ))
    ) {
      file.terminate();
      throw codedError("archive_size_mismatch", 413);
    }

    let observedEntryBytes = 0;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      const emittedBytes = Number(chunk?.byteLength || 0);
      observedEntryBytes += emittedBytes;
      observedTotalBytes += emittedBytes;
      if (
        observedEntryBytes > MAX_PROJECT_SITE_ARCHIVE_ENTRY_BYTES
        || observedTotalBytes > MAX_PROJECT_SITE_ARCHIVE_TOTAL_BYTES
      ) {
        file.terminate();
        throw codedError("archive_size_exceeded", 413, {
          observedEntryBytes,
          observedTotalBytes,
        });
      }
      if (final && observedEntryBytes !== declaredOriginalSize) {
        file.terminate();
        throw codedError("archive_size_mismatch", 413, {
          observedEntryBytes,
          observedTotalBytes,
        });
      }
    };
    file.start();
  });
  unzipper.register(UnzipInflate);

  const archiveBytes = new Uint8Array(arrayBuffer);
  for (let offset = 0; offset < archiveBytes.byteLength; offset += PROJECT_SITE_ARCHIVE_INPUT_CHUNK_BYTES) {
    const end = Math.min(offset + PROJECT_SITE_ARCHIVE_INPUT_CHUNK_BYTES, archiveBytes.byteLength);
    unzipper.push(archiveBytes.subarray(offset, end), end === archiveBytes.byteLength);
  }
  if (
    streamedEntryCount !== declaredEntries.length
    || [...declaredEntriesByName.values()].some((sizes) => sizes.length > 0)
  ) {
    throw codedError("archive_size_mismatch", 413);
  }
};

const readXlsxFileWithoutWorker = (arrayBuffer, options) => {
  const declaredEntries = assertProjectSiteArchiveLimits(arrayBuffer);
  assertProjectSiteArchiveActualSizes(arrayBuffer, declaredEntries);
  const contents = convertValuesFromUint8ArraysToStrings(
    unzipFromArrayBufferSync(arrayBuffer, { filter: filterZipArchiveEntry }),
  );
  return parseSpreadsheetContents(contents, xml, options);
};

const codedError = (code, status, details = {}) => Object.assign(new Error(code), { code, status, ...details });

const READ_EXCEL_FILE_FORMAT_DIAGNOSTICS = Object.freeze([
  /^Unsupported "inline string" cell value structure: [\s\S]+$/,
  /^Unsupported "(?:boolean|date)" cell value: [^\r\n]*$/,
  /^Invalid "shared" string index: [^\r\n]+$/,
  /^An out-of-bounds "shared" string index: [^\r\n]+$/,
  /^Invalid "numeric" cell value: [^\r\n]+$/,
  /^Cell type not supported: [^\r\n]+$/,
  /^Cell style not found: [^\r\n]+$/,
  /^"[^"\r\n]+" file not found inside the \*\.xlsx file zip archive$/,
  /^Sheet "[^"\r\n]+" not found\. Available sheets: [^\r\n]*$/,
  /^Sheet number out of bounds: [^\r\n]+\. Available sheets count: \d+$/,
  /^Sheet ID not found: [^\r\n]+$/,
]);

const isExpectedWorkbookFormatError = (error) => {
  const numericCode = Number(error?.code);
  if (Number.isInteger(numericCode) && numericCode >= 0 && numericCode <= 14) return true;
  if (String(error?.name || "") === "ParseError") return true;
  const message = String(error?.message || "");
  return READ_EXCEL_FILE_FORMAT_DIAGNOSTICS.some((pattern) => pattern.test(message));
};

export const assertProjectSiteWorkbookSize = (arrayBuffer) => {
  if (Number(arrayBuffer?.byteLength) > MAX_PROJECT_SITE_WORKBOOK_BYTES) {
    throw codedError("file_size_exceeded", 413);
  }
};

const normalizeRow = (row, headers) => {
  if (!Array.isArray(row)) return row && typeof row === "object" ? row : {};

  return headers.reduce((result, header, index) => {
    const normalizedHeader = normalizeText(header);
    if (normalizedHeader) result[normalizedHeader] = row[index] ?? "";
    return result;
  }, {});
};

const getCell = (row, aliases) => {
  const aliasesByLookup = new Set(aliases.map(normalizeLookup));
  for (const [header, value] of Object.entries(row)) {
    if (aliasesByLookup.has(normalizeLookup(header)) && normalizeText(value) !== "") {
      return value;
    }
  }
  return "";
};

const makeIssue = ({ rowNumber, code, fieldName, message, safeValue = "" }) => ({
  rowNumber,
  severity: "error",
  code,
  fieldName,
  message,
  safeValue: normalizeText(safeValue),
});

const parseRequiredText = ({ value, rowNumber, fieldName, issues }) => {
  const normalized = normalizeText(value);
  if (normalized) return normalized;
  issues.push(
    makeIssue({
      rowNumber,
      code: "required_field",
      fieldName,
      message: `${fieldName} is required`,
    }),
  );
  return null;
};

const parseQuantity = ({ value, rowNumber, fieldName, issues }) => {
  const normalized = normalizeText(value);
  if (!normalized) {
    issues.push(
      makeIssue({
        rowNumber,
        code: "required_field",
        fieldName,
        message: `${fieldName} is required`,
      }),
    );
    return null;
  }

  const numeric = Number(normalized);
  if (!Number.isInteger(numeric) || numeric < 0 || numeric > POSTGRES_INTEGER_MAX) {
    issues.push(
      makeIssue({
        rowNumber,
        code: "invalid_quantity",
        fieldName,
        message: `${fieldName} must be a non-negative PostgreSQL integer`,
        safeValue: normalized,
      }),
    );
    return null;
  }
  return numeric;
};

const parseCoordinate = ({ value, rowNumber, fieldName, min, max, issues }) => {
  const normalized = normalizeText(value);
  if (!normalized) return null;

  const numeric = Number(normalized);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) {
    issues.push(
      makeIssue({
        rowNumber,
        code: "invalid_coordinate",
        fieldName,
        message: `${fieldName} must be between ${min} and ${max}`,
        safeValue: normalized,
      }),
    );
    return null;
  }
  return numeric;
};

const findAreaByCode = (areaCode, areas) =>
  areas.find((area) => normalizeLookup(area.code) === normalizeLookup(areaCode)) || null;
const findAreaByName = (areaName, areas) =>
  areas.find((area) => normalizeLookup(area.name) === normalizeLookup(areaName)) || null;

const normalizeCityLookup = (value) => normalizeText(value).replace(/[ـ\s]+/g, " ").trim().toLowerCase();
const APPROVED_CITY_ALIASES = new Map([
  ["شرق الدمام", "dammam"], ["غرب الدمام", "dammam"],
  ["الشرقية والاحساء / الاحساء", "ahsa"], ["الأحساء", "ahsa"], ["الاحساء", "ahsa"],
  ["القطيف", "qatif"], ["الخبر", "khobar"], ["بقيق", "abqaiq"],
  ["الخفجي", "khafji"], ["الجبيل", "jubail"], ["راس تنورة", "ras_tanura"], ["رأس تنورة", "ras_tanura"],
  ["الجنوبية / جازان", "jazan"], ["جازان", "jazan"], ["jazan", "jazan"],
]);
const UNRESOLVED_CITY_LABELS = new Set(["العديد"]);
const projectCityAreaId = (city) => Number(city?.projectAreaId ?? city?.project_area_id ?? 0);
const projectCityCode = (city) => normalizeLookup(city?.cityCode ?? city?.city_code ?? city?.code);
const projectCityName = (city) => normalizeCityLookup(
  city?.cityName ?? city?.city_name ?? city?.nameAr ?? city?.name_ar
    ?? city?.operational_cities?.name_ar ?? city?.operationalCities?.nameAr ?? "",
);
const projectCityStatus = (city) => normalizeLookup(city?.status || "active");

const resolveProjectCity = ({ cityCode, cityName, educationOffice, area, projectCities, rowNumber, issues }) => {
  if (!Array.isArray(projectCities)) return { projectAreaCityId: null, cityCode: "" };
  const activeCities = projectCities.filter((city) => (
    projectCityAreaId(city) === Number(area.id) && projectCityStatus(city) === "active"
  ));
  const suppliedCode = normalizeLookup(cityCode);
  const suppliedName = normalizeCityLookup(cityName);
  const officeLookup = normalizeCityLookup(educationOffice);
  const aliasCode = APPROVED_CITY_ALIASES.get(suppliedCode)
    || APPROVED_CITY_ALIASES.get(suppliedName)
    || APPROVED_CITY_ALIASES.get(officeLookup)
    || "";

  if (!suppliedCode && !suppliedName) {
    if (UNRESOLVED_CITY_LABELS.has(officeLookup)) {
      issues.push(makeIssue({ rowNumber, code: "unknown_city", fieldName: "educationOffice", message: "city must be confirmed before import", safeValue: educationOffice }));
      return { projectAreaCityId: null, cityCode: "" };
    }
    if (aliasCode === "jazan") {
      issues.push(makeIssue({ rowNumber, code: "city_outside_project_scope", fieldName: "educationOffice", message: "city is outside the project scope", safeValue: educationOffice }));
      return { projectAreaCityId: null, cityCode: "" };
    }
    if (activeCities.length === 1) {
      const only = activeCities[0];
      return { projectAreaCityId: only.id, cityCode: projectCityCode(only) };
    }
    if (activeCities.length !== 1) {
      issues.push(makeIssue({ rowNumber, code: "city_required", fieldName: "cityCode", message: "cityCode is required unless the area has exactly one active project city" }));
    }
    return { projectAreaCityId: null, cityCode: "" };
  }

  const resolveExplicitIdentity = (value, kind) => {
    const lookup = kind === "code" ? normalizeLookup(value) : normalizeCityLookup(value);
    const alias = APPROVED_CITY_ALIASES.get(lookup) || "";
    const match = activeCities.find((city) => kind === "code"
      ? projectCityCode(city) === lookup || (alias && projectCityCode(city) === alias)
      : projectCityName(city) === lookup || (alias && projectCityCode(city) === alias));
    return {
      match,
      outside: alias === "jazan" || lookup === "jazan",
    };
  };
  const issueForIdentity = (identity, fieldName, value) => {
    const code = identity.outside ? "city_outside_project_scope" : "unknown_city";
    issues.push(makeIssue({
      rowNumber,
      code,
      fieldName,
      message: code === "unknown_city" ? "city must match an active project city" : "city is outside the project scope",
      safeValue: normalizeText(value),
    }));
  };
  const codeIdentity = suppliedCode ? resolveExplicitIdentity(cityCode, "code") : null;
  const nameIdentity = suppliedName ? resolveExplicitIdentity(cityName, "name") : null;

  if (codeIdentity && !codeIdentity.match) {
    issueForIdentity(codeIdentity, "cityCode", cityCode);
    return { projectAreaCityId: null, cityCode: "" };
  }
  if (nameIdentity && !nameIdentity.match) {
    issueForIdentity(nameIdentity, "cityName", cityName);
    return { projectAreaCityId: null, cityCode: "" };
  }
  if (codeIdentity && nameIdentity && codeIdentity.match.id !== nameIdentity.match.id) {
    issues.push(makeIssue({
      rowNumber,
      code: "city_conflict",
      fieldName: "cityCode",
      message: "cityCode and cityName must identify the same project city",
      safeValue: `${normalizeText(cityCode)} / ${normalizeText(cityName)}`,
    }));
    return { projectAreaCityId: null, cityCode: "" };
  }

  const resolved = codeIdentity?.match || nameIdentity?.match;
  if (resolved) return { projectAreaCityId: resolved.id, cityCode: projectCityCode(resolved) };
  return { projectAreaCityId: null, cityCode: "" };
};

const sha256 = async (value) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const createFingerprint = (row) =>
  sha256(
    JSON.stringify([
      row.schoolCode,
      row.schoolName,
      row.areaCode,
      row.windowUnits,
      row.splitUnits,
      row.address,
      row.latitude,
      row.longitude,
      row.contactName,
      row.contactPhone,
      row.engineerName,
      row.engineerPhone,
      row.supervisorName,
      row.supervisorPhone,
      row.guardName,
      row.guardPhone,
      row.notes,
      row.projectAreaCityId,
      row.cityCode,
      row.educationOffice,
    ]),
  );

const summarizeRows = ({ rows, issues, existingSites, areas, sourceRowCount }) => {
  const existingByCode = new Map(
    existingSites.map((site) => [
      normalizeLookup(site.siteCode ?? site.site_code),
      normalizeText(site.fingerprint ?? site.source_fingerprint),
    ]),
  );
  const importedAreaIds = new Set();
  const areaTotals = new Map(
    areas.map((area) => [
      String(area.id),
      {
        projectAreaId: area.id,
        areaCode: normalizeText(area.code),
        areaName: normalizeText(area.name),
        windowUnitCount: 0,
        splitUnitCount: 0,
      },
    ]),
  );
  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;

  for (const row of rows) {
    const existingFingerprint = existingByCode.get(normalizeLookup(row.schoolCode));
    if (existingFingerprint === undefined) addedCount += 1;
    else if (existingFingerprint === row.rowFingerprint) unchangedCount += 1;
    else updatedCount += 1;

    const areaTotal = areaTotals.get(String(row.projectAreaId));
    if (areaTotal) {
      importedAreaIds.add(String(row.projectAreaId));
      areaTotal.windowUnitCount += row.windowUnits;
      areaTotal.splitUnitCount += row.splitUnits;
    }
  }

  return {
    summary: {
      rowCount: sourceRowCount,
      validRowCount: rows.length,
      errorCount: issues.filter((issue) => issue.severity === "error").length,
      warningCount: issues.filter((issue) => issue.severity === "warning").length,
      uniqueSchoolCount: rows.length,
      windowUnitCount: rows.reduce((total, row) => total + row.windowUnits, 0),
      splitUnitCount: rows.reduce((total, row) => total + row.splitUnits, 0),
      addedCount,
      updatedCount,
      unchangedCount,
    },
    areaReconciliation: [...areaTotals.values()].filter((area) => importedAreaIds.has(String(area.projectAreaId))),
  };
};

export async function normalizeProjectSiteRows({ headers = [], rows = [], areas = [], projectCities, existingSites = [] }) {
  const normalizedAreas = Array.isArray(areas) ? areas : [];
  const normalizedRows = [];
  const issues = [];
  const seenSchoolCodes = new Set();
  let windowUnitTotal = 0;
  let splitUnitTotal = 0;
  const sourceRows = (Array.isArray(rows) ? rows : []).filter(hasValues);

  for (const [index, sourceRow] of (Array.isArray(rows) ? rows : []).entries()) {
    if (!hasValues(sourceRow)) continue;
    const rowNumber = index + 2;
    const row = normalizeRow(sourceRow, headers);
    const schoolCode = parseRequiredText({
      value: getCell(row, PROJECT_SITE_HEADER_ALIASES.schoolCode),
      rowNumber,
      fieldName: "schoolCode",
      issues,
    });
    const schoolName = parseRequiredText({
      value: getCell(row, PROJECT_SITE_HEADER_ALIASES.schoolName),
      rowNumber,
      fieldName: "schoolName",
      issues,
    });
    const areaCode = normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.areaCode));
    const areaName = normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.areaName));
    const cityCode = normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.cityCode));
    const cityName = normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.cityName));
    const educationOffice = normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.educationOffice));
    const hasArea = areaCode || areaName;
    if (!hasArea) {
      issues.push(
        makeIssue({
          rowNumber,
          code: "required_field",
          fieldName: "areaCode",
          message: "areaCode is required",
        }),
      );
    }
    const schoolCodeLookup = normalizeLookup(schoolCode);
    if (schoolCodeLookup && seenSchoolCodes.has(schoolCodeLookup)) {
      issues.push(
        makeIssue({
          rowNumber,
          code: "duplicate_school_code",
          fieldName: "schoolCode",
          message: "schoolCode must be unique in the workbook",
          safeValue: schoolCode,
        }),
      );
    }
    if (schoolCodeLookup) seenSchoolCodes.add(schoolCodeLookup);

    const areaByCode = areaCode ? findAreaByCode(areaCode, normalizedAreas) : null;
    const areaByName = areaName ? findAreaByName(areaName, normalizedAreas) : null;
    const area = areaByCode || areaByName;
    if (areaCode && areaName && (!areaByCode || !areaByName || areaByCode.id !== areaByName.id)) {
      issues.push(
        makeIssue({
          rowNumber,
          code: "area_conflict",
          fieldName: "areaCode",
          message: "areaCode and areaName must identify the same project area",
          safeValue: `${areaCode} / ${areaName}`,
        }),
      );
    } else if (hasArea && !area) {
      issues.push(
        makeIssue({
          rowNumber,
          code: "unknown_area",
          fieldName: areaCode ? "areaCode" : "areaName",
          message: "area must match a project area",
          safeValue: areaCode || areaName,
        }),
      );
    }
    const projectCity = area
      ? resolveProjectCity({ cityCode, cityName, educationOffice, area, projectCities, rowNumber, issues })
      : { projectAreaCityId: null, cityCode: "" };
    const windowUnits = parseQuantity({
      value: getCell(row, PROJECT_SITE_HEADER_ALIASES.windowUnits),
      rowNumber,
      fieldName: "windowUnits",
      issues,
    });
    const splitUnits = parseQuantity({
      value: getCell(row, PROJECT_SITE_HEADER_ALIASES.splitUnits),
      rowNumber,
      fieldName: "splitUnits",
      issues,
    });
    if (windowUnits === 0 && splitUnits === 0) {
      issues.push(
        makeIssue({
          rowNumber,
          code: "at_least_one_positive_unit_required",
          fieldName: "windowUnits",
          message: "at least one equipment quantity must be positive",
        }),
      );
    }
    const latitude = parseCoordinate({
      value: getCell(row, PROJECT_SITE_HEADER_ALIASES.latitude),
      rowNumber,
      fieldName: "latitude",
      min: -90,
      max: 90,
      issues,
    });
    const longitude = parseCoordinate({
      value: getCell(row, PROJECT_SITE_HEADER_ALIASES.longitude),
      rowNumber,
      fieldName: "longitude",
      min: -180,
      max: 180,
      issues,
    });
    const hasRowError = issues.some(
      (issue) => issue.rowNumber === rowNumber && issue.severity === "error",
    );
    if (hasRowError || !schoolCode || !schoolName || !area || windowUnits === null || splitUnits === null) {
      continue;
    }

    const aggregateOverflows = [
      ["windowUnits", windowUnitTotal, windowUnits],
      ["splitUnits", splitUnitTotal, splitUnits],
    ].filter(([, total, quantity]) => total + quantity > POSTGRES_INTEGER_MAX);
    if (aggregateOverflows.length) {
      for (const [fieldName] of aggregateOverflows) {
        issues.push(
          makeIssue({
            rowNumber,
            code: "quantity_total_exceeded",
            fieldName,
            message: `${fieldName} total exceeds the PostgreSQL integer range`,
          }),
        );
      }
      continue;
    }

    const normalized = {
      rowNumber,
      schoolCode,
      schoolName,
      projectAreaId: area.id,
      projectAreaCityId: projectCity.projectAreaCityId,
      areaCode: normalizeText(area.code),
      cityCode: projectCity.cityCode,
      educationOffice,
      windowUnits,
      splitUnits,
      address: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.address)),
      latitude,
      longitude,
      contactName: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.contactName)),
      contactPhone: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.contactPhone)),
      engineerName: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.engineerName)),
      engineerPhone: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.engineerPhone)),
      supervisorName: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.supervisorName)),
      supervisorPhone: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.supervisorPhone)),
      guardName: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.guardName)),
      guardPhone: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.guardPhone)),
      notes: normalizeText(getCell(row, PROJECT_SITE_HEADER_ALIASES.notes)),
    };
    normalized.rowFingerprint = await createFingerprint(normalized);
    normalizedRows.push(normalized);
    windowUnitTotal += windowUnits;
    splitUnitTotal += splitUnits;
  }

  return {
    rows: normalizedRows,
    issues,
    ...summarizeRows({
      rows: normalizedRows,
      issues,
      existingSites: Array.isArray(existingSites) ? existingSites : [],
      areas: normalizedAreas,
      sourceRowCount: sourceRows.length,
    }),
  };
}

// The header row and data rows of a workbook within the size, single-sheet and row limits.
export function readSingleSheetRows(arrayBuffer) {
  assertProjectSiteWorkbookSize(arrayBuffer);
  let sheets;
  try {
    sheets = readXlsxFileWithoutWorker(arrayBuffer);
  } catch (error) {
    if (isExpectedWorkbookFormatError(error)) throw codedError("invalid_workbook", 400);
    throw error;
  }
  if (sheets.length !== 1) throw codedError("single_sheet_required", 400);
  const headers = sheets[0].data[0] || [];
  const rows = sheets[0].data.slice(1);
  if (rows.filter(hasValues).length > 5000) throw codedError("row_limit_exceeded", 413);
  return { headers, rows };
}

export async function parseProjectSiteWorkbook({ arrayBuffer, areas, projectCities, existingSites }) {
  const { headers, rows } = readSingleSheetRows(arrayBuffer);
  return normalizeProjectSiteRows({ headers, rows, areas, projectCities, existingSites });
}

export const projectSiteImportParserInternals = {
  isExpectedWorkbookFormatError,
};
