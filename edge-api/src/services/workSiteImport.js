// Work projects: workbook rows -> candidate sites with per-row issues and duplicate marks.
//
// Pure, nothing is saved. A row without errors carries `site`, which workSitesAdd accepts as is.

import { PROJECT_SITE_HEADER_ALIASES } from "./projectSiteImportParser.js";
import { normalizePhone, normalizeSiteInput, WorkProjectsError } from "./workProjectsInput.js";

const DUPLICATE_METERS = 150;
const SAUDI = Object.freeze({ latitude: [16, 33], longitude: [34, 56] });
const LOCAL_EXPORT_HEADERS = Object.freeze(["school_code", "school_name", "area_name", "window_units", "split_units",
  "address", "latitude", "longitude", "contact_name", "contact_phone", "notes"]);
const SITE_TYPE_HEADERS = Object.freeze(["site_type", "نوع الموقع"]);
const SITE_TYPE_VALUES = Object.freeze({
  school: "school", مدرسه: "school", building: "building", مبني: "building", other: "other", اخري: "other",
});
const CONTACT_COLUMNS = Object.freeze([
  ["جهة الاتصال", "contactName", "contactPhone"],
  ["المهندس", "engineerName", "engineerPhone"],
  ["المشرف", "supervisorName", "supervisorPhone"],
  ["الحارس", "guardName", "guardPhone"],
]);
const UNKNOWN_AREA = "المنطقة غير موجودة في المشروع";
const BAD_PHONE = "الرقم غير صالح ولم يُحفظ";
// Keyed by the first word of the WORK_INPUT_INVALID detail; phone refusals start with "phone".
const FIELD_ERRORS = Object.freeze({
  name: "اسم الموقع مطلوب ولا يزيد على 200 حرف",
  siteCode: "رمز الموقع لا يزيد على 40 حرفاً",
  siteType: "نوع الموقع غير معروف (مدرسة، مبنى، أخرى)",
  address: "العنوان لا يزيد على 500 حرف",
  notes: "الملاحظات لا تزيد على 2000 حرف",
  latitude: "الإحداثيات غير صالحة",
  longitude: "الإحداثيات غير صالحة",
  lines: "الكميات أعداد صحيحة من 0 إلى 999999، وإحداها على الأقل أكبر من صفر",
  contacts: "اسم جهة الاتصال لا يزيد على 120 حرفاً",
  phone: "رقم الهاتف غير صالح",
});

// The JS copy of public.work_normalize_name (20261231121000_work_projects_site_commands.sql):
// lower, translate, collapse separator runs to one space, trim spaces. Keep the two in step.
const FROM = [..."أإآٱةىؤئ٠١٢٣٤٥٦٧٨٩\u0640\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652\u0670"];
const TO = [..."ااااهيوي0123456789"];
// Characters past the end of TO (tatweel, diacritics) are deleted.
const TRANSLATE = new Map(FROM.map((character, index) => [character, TO[index] ?? ""]));
// The database's \s: unlike JavaScript's it includes U+001C-001F and U+0085, and not U+FEFF.
// eslint-disable-next-line no-control-regex
const SEPARATORS = /[\t-\r\u001C-\u001F \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000.,\-_()/\\&'"،؛:+]+/g;

export function workNormalizeName(name) {
  return [...String(name ?? "").toLowerCase()]
    .map((character) => TRANSLATE.get(character) ?? character)
    .join("")
    .replace(SEPARATORS, " ")
    .replace(/^ +| +$/g, "");
}

const cellText = (value) => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  return String(value ?? "").trim();
};
// Headers match the way names do, so «إسم المدرسه», «اسم  المدرسة» and «School_Code» are found.
const headerKey = (value) => workNormalizeName(cellText(value));

// The headers each field is read from: the older project import's aliases plus other spellings.
const ALIASES = Object.freeze({
  ...PROJECT_SITE_HEADER_ALIASES,
  splitUnits: [...PROJECT_SITE_HEADER_ALIASES.splitUnits, "مكيفات سبليت", "عدد مكيفات سبليت", "مكيفات السبليت",
    "عدد مكيفات السبليت"],
  windowUnits: [...PROJECT_SITE_HEADER_ALIASES.windowUnits, "مكيفات الشباك", "عدد مكيفات الشباك"],
  siteType: SITE_TYPE_HEADERS,
});
const READ_FIELDS = Object.freeze(["schoolCode", "schoolName", "areaName", "siteType", "address", "latitude", "longitude",
  "notes", "splitUnits", "windowUnits", ...CONTACT_COLUMNS.flatMap(([, name, phone]) => [name, phone])]);
const ALIAS_KEYS = Object.freeze(Object.fromEntries(READ_FIELDS.map((field) => [field, new Set(ALIASES[field].map(headerKey))])));
const READ_KEYS = new Set(READ_FIELDS.flatMap((field) => [...ALIAS_KEYS[field]]));
const LOCAL_EXPORT_KEYS = Object.freeze(LOCAL_EXPORT_HEADERS.map(headerKey));

function detectFormat(headers) {
  const present = headers.map(headerKey).filter(Boolean);
  return present.length === LOCAL_EXPORT_KEYS.length && LOCAL_EXPORT_KEYS.every((header) => present.includes(header))
    ? "local_export" : "excel";
}

// The headers as written in the sheet: the ones the import reads, and the ones whose data it drops.
function columnsOf(headers) {
  const columns = { used: [], ignored: [] };
  for (const header of headers) {
    const text = cellText(header);
    if (text) columns[READ_KEYS.has(headerKey(header)) ? "used" : "ignored"].push(text);
  }
  return columns;
}

// The first filled cell among the columns that carry one of the field's aliases.
function cellReader(headers) {
  const keys = headers.map(headerKey);
  return (row, field) => {
    const wanted = ALIAS_KEYS[field];
    const index = keys.findIndex((key, i) => wanted.has(key) && cellText(row[i]) !== "");
    return index < 0 ? "" : cellText(row[index]);
  };
}

const validPhone = (text) => {
  try {
    normalizePhone(text);
    return true;
  } catch (error) {
    if (error instanceof WorkProjectsError) return false;
    throw error;
  }
};

function areaFinder(areas) {
  return (text) => {
    const exact = areas.find((area) => String(area.name).trim() === text);
    if (exact) return { area: exact };
    const key = workNormalizeName(text);
    const matches = key ? areas.filter((area) => workNormalizeName(area.name) === key) : [];
    if (matches.length === 1) return { area: matches[0] };
    return { error: matches.length ? "اسم المنطقة يطابق أكثر من منطقة في المشروع" : UNKNOWN_AREA };
  };
}

// A number that is not valid costs the row only a warning: the contact is kept without it.
function rawSite(row, read, areaId, warnings) {
  const get = (field) => read(row, field);
  const type = get("siteType");
  const contacts = CONTACT_COLUMNS
    .map(([roleLabel, name, phone]) => ({ roleLabel, name: get(name), phoneDisplay: get(phone) }))
    .filter((contact) => contact.name || contact.phoneDisplay)
    .map((contact) => {
      if (!contact.phoneDisplay || validPhone(contact.phoneDisplay)) return contact;
      if (!warnings.includes(BAD_PHONE)) warnings.push(BAD_PHONE);
      return { ...contact, phoneDisplay: "" };
    });
  const lines = [["split", get("splitUnits")], ["window", get("windowUnits")]]
    // An empty or zero cell means no line, so a type the project lacks is refused only with a quantity.
    .filter(([, qty]) => qty !== "" && !/^[0٠۰]+$/.test(qty))
    .map(([equipmentTypeCode, plannedQty]) => ({ equipmentTypeCode, plannedQty }));
  return {
    areaId,
    siteType: type ? SITE_TYPE_VALUES[workNormalizeName(type)] ?? type : "school",
    siteCode: get("schoolCode"),
    name: get("schoolName"),
    address: get("address"),
    latitude: get("latitude"),
    longitude: get("longitude"),
    // The sheet does not say how precise its point is.
    locationPrecision: "unknown",
    notes: get("notes"),
    contacts,
    lines,
  };
}

function metersBetween(a, b) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const h = Math.sin(radians(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude))
    * Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function nearestOpenSite(point, sites) {
  let nearest = null;
  for (const site of sites) {
    // 0.01 degrees of latitude is over 1 km, so farther rows need no trigonometry.
    if (Math.abs(site.latitude - point.latitude) > 0.01) continue;
    const meters = metersBetween(point, site);
    if (meters < DUPLICATE_METERS && (!nearest || meters < nearest.meters)) nearest = { site, meters };
  }
  return nearest;
}

export function previewWorkSiteImport({ headers = [], rows = [], areas = [], equipmentCodes = [], existingSites = [] }) {
  const read = cellReader(headers);
  const findArea = areaFinder(areas);
  const nameKey = (normalizedName, areaId) => `${areaId}|${normalizedName}`;
  const byCode = new Map(existingSites.map((site) => [String(site.siteCode), site]));
  const byName = new Map(existingSites.map((site) => [nameKey(site.normalizedName, site.areaId), site]));
  const openPoints = existingSites
    .filter((site) => (site.lifecycle ?? "open") === "open" && site.latitude !== null && site.longitude !== null)
    .map((site) => ({ ...site, latitude: Number(site.latitude), longitude: Number(site.longitude) }));
  // Only rows that can be imported claim a code or a name.
  const fileCodes = new Map();
  const fileNames = new Map();
  const result = [];
  const units = { split: 0, window: 0 };

  rows.forEach((row, index) => {
    if (!Array.isArray(row) || row.every((value) => cellText(value) === "")) return;
    const rowNumber = index + 2; // the header is row 1
    const errors = [];
    const warnings = [];
    let duplicateOf = null;
    // The first mark wins: an existing code, then the file, then an existing name, then distance.
    const mark = (kind, siteId, otherRow = null) => { duplicateOf ??= { kind, siteId, rowNumber: otherRow }; };

    const { area, error: areaError } = findArea(read(row, "areaName"));
    if (areaError) errors.push(areaError);
    let site = null;
    try {
      // A stand-in area id lets the other fields of the row be checked too.
      site = normalizeSiteInput(rawSite(row, read, area?.id ?? 1, warnings), { equipmentCodes });
    } catch (error) {
      if (!(error instanceof WorkProjectsError)) throw error;
      errors.push(FIELD_ERRORS[error.detail.match(/^[A-Za-z]+/)?.[0]] ?? "بيانات الصف غير صالحة");
    }

    if (site) {
      const taken = site.siteCode && byCode.get(site.siteCode);
      const codeRow = site.siteCode && fileCodes.get(site.siteCode);
      if (taken) {
        errors.push("رمز الموقع مستخدم في المشروع");
        mark("code", taken.id);
      } else if (codeRow) {
        errors.push(`رمز الموقع مكرر مع الصف ${codeRow}`);
        mark("in_file", null, codeRow);
      }

      if (area) {
        const key = nameKey(workNormalizeName(site.name), area.id);
        const nameRow = fileNames.get(key);
        const named = byName.get(key);
        if (nameRow) {
          warnings.push(`الاسم نفسه في المنطقة نفسها مكرر مع الصف ${nameRow}`);
          mark("in_file", null, nameRow);
        }
        if (named) {
          warnings.push(`يوجد موقع بالاسم نفسه في المنطقة (رمز ${named.siteCode ?? named.id})`);
          mark("name_area", named.id);
        }
      }

      if (site.latitude !== null) {
        const outside = Object.entries(SAUDI).some(([field, [min, max]]) => site[field] < min || site[field] > max);
        if (outside) warnings.push("الإحداثيات خارج حدود المملكة");
        const near = nearestOpenSite(site, openPoints);
        if (near) {
          warnings.push(`يبعد ${Math.round(near.meters)} متراً عن موقع قائم (رمز ${near.site.siteCode ?? near.site.id})`);
          mark("distance", near.site.id);
        }
      }
    }

    if (errors.length) site = null;
    if (site) {
      if (site.siteCode) fileCodes.set(site.siteCode, rowNumber);
      fileNames.set(nameKey(workNormalizeName(site.name), area.id), rowNumber);
      for (const line of site.lines) units[line.equipmentTypeCode] += line.plannedQty;
    }
    result.push({ rowNumber, site, errors, warnings, duplicateOf });
  });

  const withErrors = result.filter((row) => row.errors.length).length;
  return {
    rows: result,
    totals: {
      rows: result.length,
      valid: result.length - withErrors,
      withErrors,
      duplicates: result.filter((row) => row.duplicateOf).length,
      units,
    },
    format: detectFormat(headers),
    columns: columnsOf(headers),
  };
}
