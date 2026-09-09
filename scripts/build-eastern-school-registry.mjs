import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readExcelFile from "../edge-api/node_modules/read-excel-file/node/index.js";
import writeExcelFile from "../edge-api/node_modules/write-excel-file/node/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const text = (value) => String(value ?? "").trim();
const count = (value) => {
  const parsed = Number(value || 0);
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`Invalid equipment quantity: ${text(value)}`);
  return parsed;
};
const normalizedCode = (value) => text(value).replace(/^S-/i, "").replace(/\.0$/, "");
const normalizedName = (value) => text(value)
  .replace(/[أإآ]/g, "ا")
  .replace(/ة/g, "ه")
  .replace(/ى/g, "ي")
  .replace(/[\sـ\-–—]+/g, " ")
  .replace(/[^\p{L}\p{N} ]/gu, "")
  .trim();
const isTotal = (value) => ["المجموع", "total"].includes(normalizedName(value));

const EASTERN_CITY_BY_OFFICE = Object.freeze({
  "شرق الدمام": { cityCode: "dammam", cityName: "الدمام" },
  "غرب الدمام": { cityCode: "dammam", cityName: "الدمام" },
  "الشرقية والاحساء / الاحساء": { cityCode: "ahsa", cityName: "الأحساء" },
  "القطيف": { cityCode: "qatif", cityName: "القطيف" },
  "الخبر": { cityCode: "khobar", cityName: "الخبر" },
  "بقيق": { cityCode: "abqaiq", cityName: "بقيق" },
  "الخفجي": { cityCode: "khafji", cityName: "الخفجي" },
  "الجبيل": { cityCode: "jubail", cityName: "الجبيل" },
  "راس تنورة": { cityCode: "ras_tanura", cityName: "رأس تنورة" },
});

export const easternCityForOffice = (office) => EASTERN_CITY_BY_OFFICE[text(office)] || { cityCode: "", cityName: "" };

const stableGeneratedCode = (name, office) => {
  const fingerprint = crypto.createHash("sha256").update(`${normalizedName(name)}|${normalizedName(office)}`).digest("hex");
  return `EST-GEN-${fingerprint.slice(0, 12).toUpperCase()}`;
};

const sourceKey = (record) => record.schoolCode
  ? `code:${normalizedCode(record.schoolCode).toLowerCase()}`
  : `name:${normalizedName(record.schoolName)}|${normalizedName(record.office)}`;

export function reconcileEasternSchoolRows(sourceRecords) {
  const schools = new Map();
  for (const source of sourceRecords) {
    if (!text(source.schoolName)) throw new Error("Every source row must have a school name");
    const key = sourceKey(source);
    const current = schools.get(key) || {
      schoolCode: normalizedCode(source.schoolCode) || stableGeneratedCode(source.schoolName, source.office),
      schoolName: text(source.schoolName),
      office: text(source.office),
      windowUnits: 0,
      splitUnits: 0,
      cabinetUnits: 0,
      concealedUnits: 0,
      cassetteUnits: 0,
      packageUnits: 0,
      longitude: null,
      latitude: null,
      contactName: "",
      contactPhone: "",
      sources: new Set(),
    };
    current.windowUnits += count(source.windowUnits);
    current.splitUnits += count(source.splitUnits);
    current.cabinetUnits += count(source.cabinetUnits);
    current.concealedUnits += count(source.concealedUnits);
    current.cassetteUnits += count(source.cassetteUnits);
    current.packageUnits += count(source.packageUnits);
    current.longitude ??= source.longitude === "" || source.longitude == null ? null : Number(source.longitude);
    current.latitude ??= source.latitude === "" || source.latitude == null ? null : Number(source.latitude);
    current.contactName ||= text(source.contactName);
    current.contactPhone ||= text(source.contactPhone);
    current.sources.add(text(source.source));
    schools.set(key, current);
  }

  const rows = [...schools.values()]
    .map((school) => ({ ...school, sources: [...school.sources].filter(Boolean).sort() }))
    .sort((left, right) => left.schoolCode.localeCompare(right.schoolCode, "en", { numeric: true }));
  const duplicateCount = sourceRecords.length - rows.length;
  const totals = rows.reduce((summary, row) => {
    summary.windowUnits += row.windowUnits;
    summary.splitUnits += row.splitUnits;
    summary.cabinetUnits += row.cabinetUnits;
    summary.concealedUnits += row.concealedUnits;
    summary.cassetteUnits += row.cassetteUnits;
    summary.packageUnits += row.packageUnits;
    return summary;
  }, { windowUnits: 0, splitUnits: 0, cabinetUnits: 0, concealedUnits: 0, cassetteUnits: 0, packageUnits: 0 });

  const blockingRecords = rows
    .filter((row) => !easternCityForOffice(row.office).cityCode)
    .map((row) => ({
      schoolCode: row.schoolCode,
      schoolName: row.schoolName,
      educationOffice: row.office,
      code: text(row.office).includes("جازان") ? "city_outside_project_scope" : "unknown_city",
    }));
  const acceptedRows = rows.filter((row) => easternCityForOffice(row.office).cityCode);
  const acceptedTotals = acceptedRows.reduce((summary, row) => {
    summary.windowUnits += row.windowUnits;
    summary.splitUnits += row.splitUnits;
    summary.cabinetUnits += row.cabinetUnits;
    summary.concealedUnits += row.concealedUnits;
    summary.cassetteUnits += row.cassetteUnits;
    summary.packageUnits += row.packageUnits;
    return summary;
  }, { windowUnits: 0, splitUnits: 0, cabinetUnits: 0, concealedUnits: 0, cassetteUnits: 0, packageUnits: 0 });

  return {
    rows,
    summary: {
      sourceRowCount: sourceRecords.length,
      schoolCount: rows.length,
      duplicateCount,
      importableSchoolCount: acceptedRows.length,
      blockingRecordCount: blockingRecords.length,
      blockingRecords,
      ...totals,
      acceptedWindowUnits: acceptedTotals.windowUnits,
      acceptedSplitUnits: acceptedTotals.splitUnits,
      acceptedCabinetUnits: acceptedTotals.cabinetUnits,
      acceptedConcealedUnits: acceptedTotals.concealedUnits,
      acceptedCassetteUnits: acceptedTotals.cassetteUnits,
      acceptedPackageUnits: acceptedTotals.packageUnits,
    },
  };
}

const dataRows = (sheet) => sheet.data.filter((row) => Array.isArray(row));

export async function readEasternSourceRecords({ ahsaPath, easternPath }) {
  const ahsaWorkbook = await readExcelFile(ahsaPath);
  const easternWorkbook = await readExcelFile(easternPath);
  const baseSheet = easternWorkbook.find((item) => item.sheet === "الاساسية");
  const zamilSheet = easternWorkbook.find((item) => item.sheet === "الزامل");
  if (ahsaWorkbook.length !== 1 || !baseSheet || !zamilSheet) {
    throw new Error("Eastern source workbook structure is not recognized");
  }

  const ahsa = dataRows(ahsaWorkbook[0]).slice(2)
    .filter((row) => !isTotal(row[0]) && text(row[3]))
    .map((row) => ({
      source: "الاحساء سبليت 2026.xlsx",
      schoolCode: row[2], schoolName: row[3], office: row[5], splitUnits: row[4], windowUnits: 0,
    }));
  const base = dataRows(baseSheet).slice(1)
    .filter((row) => !isTotal(row[0]) && text(row[1]))
    .map((row) => ({
      source: "الشرقية.xlsx/الاساسية",
      schoolCode: row[0], schoolName: row[1], office: row[2], contactName: row[3],
      longitude: row[4], latitude: row[5], splitUnits: row[6], windowUnits: 0,
    }));
  const zamil = dataRows(zamilSheet).slice(1)
    .filter((row) => !isTotal(row[0]) && text(row[1]))
    .map((row) => ({
      source: "الشرقية.xlsx/الزامل",
      schoolCode: row[0], schoolName: row[1], office: row[2], contactName: row[3],
      longitude: row[4], latitude: row[5], windowUnits: row[6],
      splitUnits: count(row[7]) + count(row[8]), cabinetUnits: row[9], concealedUnits: row[10],
      cassetteUnits: row[11], packageUnits: row[12], contactPhone: row[14],
    }));
  return [...ahsa, ...base, ...zamil];
}

const workbookHeaders = [
  "school_code", "school_name", "area_code", "area_name", "city_code", "city_name", "education_office", "window_units", "split_units",
  "address", "latitude", "longitude", "contact_name", "contact_phone", "notes",
  "cabinet_units", "concealed_units", "cassette_units", "package_units", "source_files",
];

export async function writeEasternRegistryWorkbook(targetPath, reconciliation) {
  const rows = reconciliation.rows.map((school) => [
    school.schoolCode, school.schoolName, "EST", "المنطقة الشرقية",
    easternCityForOffice(school.office).cityCode, easternCityForOffice(school.office).cityName, school.office,
    school.windowUnits, school.splitUnits,
    "", school.latitude ?? "", school.longitude ?? "", school.contactName, school.contactPhone,
    school.cabinetUnits || school.concealedUnits || school.cassetteUnits || school.packageUnits
      ? "الكميات الإضافية محفوظة في الأعمدة المخصصة ولا تدخل بعد في خط أساس مستورد الشباك والسبليت."
      : "",
    school.cabinetUnits, school.concealedUnits, school.cassetteUnits, school.packageUnits, school.sources.join(" | "),
  ]);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await writeExcelFile([{ sheet: "المنطقة الشرقية", data: [workbookHeaders, ...rows].map((row) => row.map((value) => ({ value }))) }]).toFile(targetPath);
}

async function run() {
  const ahsaPath = path.resolve(process.argv[2] || path.join(repoRoot, "الاحساء سبليت 2026.xlsx"));
  const easternPath = path.resolve(process.argv[3] || path.join(repoRoot, "الشرقية.xlsx"));
  const targetPath = path.resolve(process.argv[4] || "/home/bob/rentit-output/eastern-school-registry-2026.xlsx");
  const records = await readEasternSourceRecords({ ahsaPath, easternPath });
  const reconciliation = reconcileEasternSchoolRows(records);
  await writeEasternRegistryWorkbook(targetPath, reconciliation);
  process.stdout.write(`${JSON.stringify({ targetPath, ...reconciliation.summary })}\n`);
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  await run();
}
