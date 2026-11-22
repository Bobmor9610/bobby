import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readExcelFile from "read-excel-file/node";
import writeExcelFile from "write-excel-file/node";

const text = (value) => String(value ?? "").trim();
const normalizedHeader = (value) => text(value).replace(/\s+/g, " ");
const normalizedCode = (value) => text(value).replace(/\.0$/, "");
const positiveInteger = (value) => Number.isInteger(Number(value)) && Number(value) > 0;

const EXPECTED_HEADERS = Object.freeze([
  "الرقم الوزاري",
  "اسم المدرسة",
  "المكتب الإداري",
  "المشرف الميداني",
  "خطوط الطول",
  "خطوط العرض",
  "مكيف شباك",
]);

const CITY_BY_OFFICE = Object.freeze({
  "القطيف": "qatif",
  "الخبر": "khobar",
});

const PROVISIONAL_MINISTRY_CODES = Object.freeze({
  "الابتدائية الأولى لتحفيظ القران الكريم بالثقبة": "520110",
  "الثانوية الأولى بالثقبة": "0123044",
});

const OUTPUT_HEADERS = Object.freeze([
  "school_code",
  "school_name",
  "area_name",
  "city_code",
  "education_office",
  "window_units",
  "split_units",
  "latitude",
  "longitude",
  "supervisor_name",
  "notes",
]);

function issue(sourceFile, rowNumber, code, message, severity = "error") {
  return { sourceFile, rowNumber, code, message, severity };
}

export function normalizeWindowWorkbookRows({ sourceFile, rows }) {
  if (!Array.isArray(rows) || !Array.isArray(rows[0])) {
    throw new Error(`${sourceFile}: workbook has no tabular rows`);
  }
  const headers = rows[0].map(normalizedHeader);
  if (EXPECTED_HEADERS.some((header, index) => headers[index] !== header)) {
    throw new Error(`${sourceFile}: workbook headers do not match the Eastern window source contract`);
  }

  const records = [];
  const issues = [];
  for (const [index, row] of rows.slice(1).entries()) {
    const rowNumber = index + 2;
    const schoolName = text(row[1]);
    if (!schoolName) continue; // Blank rows and source total rows are not schools.

    const provisionalCode = PROVISIONAL_MINISTRY_CODES[schoolName] || "";
    const schoolCode = provisionalCode || normalizedCode(row[0]);
    const office = text(row[2]);
    const cityCode = CITY_BY_OFFICE[office];
    const quantity = Number(row[6]);
    const longitude = row[4] == null || text(row[4]) === "" ? null : Number(row[4]);
    const latitude = row[5] == null || text(row[5]) === "" ? null : Number(row[5]);

    if (!schoolCode) issues.push(issue(sourceFile, rowNumber, "missing_school_code", `${schoolName}: الرقم الوزاري مفقود`));
    if (provisionalCode) issues.push(issue(sourceFile, rowNumber, "provisional_ministry_code", `${schoolName}: الرقم ${provisionalCode} تشغيلي مؤقت ومثبت بين التطبيق والموقع`, "warning"));
    if (!cityCode) issues.push(issue(sourceFile, rowNumber, "unknown_city", `${schoolName}: المكتب الإداري غير معروف (${office || "فارغ"})`));
    if (!positiveInteger(quantity)) issues.push(issue(sourceFile, rowNumber, "invalid_window_quantity", `${schoolName}: كمية الشباك يجب أن تكون عددًا صحيحًا موجبًا`));
    if (latitude == null || longitude == null) {
      issues.push(issue(sourceFile, rowNumber, "missing_coordinates", `${schoolName}: الإحداثيات غير مكتملة`, "warning"));
    } else if (latitude < 24 || latitude > 28 || longitude < 48 || longitude > 52) {
      issues.push(issue(sourceFile, rowNumber, "suspicious_coordinates", `${schoolName}: الإحداثيات خارج النطاق المتوقع للمنطقة الشرقية`, "warning"));
    }

    records.push({
      sourceFile,
      sourceRow: rowNumber,
      schoolCode,
      schoolName,
      areaName: "المنطقة الشرقية",
      cityCode: cityCode || "",
      educationOffice: office,
      windowUnits: positiveInteger(quantity) ? quantity : null,
      splitUnits: 0,
      latitude,
      longitude,
      supervisorName: text(row[3]),
      provisionalCode: Boolean(provisionalCode),
    });
  }
  return { records, issues };
}

export function reconcileWindowSources(sources) {
  const records = [];
  const issues = [];
  for (const source of sources) {
    const normalized = normalizeWindowWorkbookRows(source);
    records.push(...normalized.records);
    issues.push(...normalized.issues);
  }

  const seenCodes = new Map();
  for (const record of records) {
    if (!record.schoolCode) continue;
    const key = record.schoolCode.toLocaleLowerCase("en-US");
    const previous = seenCodes.get(key);
    if (previous) {
      issues.push(issue(record.sourceFile, record.sourceRow, "duplicate_school_code", `${record.schoolCode}: الرقم الوزاري مكرر مع ${previous.sourceFile} صف ${previous.sourceRow}`));
    } else {
      seenCodes.set(key, record);
    }
  }

  const blockingIssues = issues.filter((entry) => entry.severity === "error");
  return {
    records,
    issues,
    summary: {
      schoolCount: records.length,
      windowUnitCount: records.reduce((sum, row) => sum + Number(row.windowUnits || 0), 0),
      cityBreakdown: Object.fromEntries([...new Set(records.map((row) => row.cityCode).filter(Boolean))]
        .sort()
        .map((cityCode) => [cityCode, {
          schools: records.filter((row) => row.cityCode === cityCode).length,
          windowUnits: records.filter((row) => row.cityCode === cityCode).reduce((sum, row) => sum + Number(row.windowUnits || 0), 0),
        }])),
      blockingIssueCount: blockingIssues.length,
      warningCount: issues.length - blockingIssues.length,
    },
  };
}

export async function writeWindowRegistryWorkbook(targetPath, reconciliation) {
  const rows = reconciliation.records.map((school) => [
    school.schoolCode,
    school.schoolName,
    school.areaName,
    school.cityCode,
    school.educationOffice,
    school.windowUnits ?? "",
    school.splitUnits,
    school.latitude ?? "",
    school.longitude ?? "",
    school.supervisorName,
    `المصدر: ${school.sourceFile}، الصف: ${school.sourceRow}${school.provisionalCode ? "، الرقم الوزاري تشغيلي مؤقت" : ""}`,
  ]);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await writeExcelFile([{
    sheet: "مدارس الشباك",
    data: [OUTPUT_HEADERS, ...rows].map((row) => row.map((value) => ({ value }))),
  }]).toFile(targetPath);
}

async function readSource(sourcePath) {
  const workbook = await readExcelFile(sourcePath);
  if (!Array.isArray(workbook) || workbook.length !== 1) {
    throw new Error(`${sourcePath}: exactly one worksheet is required`);
  }
  return { sourceFile: path.basename(sourcePath), rows: workbook[0].data };
}

async function run() {
  const sourcePaths = process.argv.slice(2, 4).map((value) => path.resolve(value));
  if (sourcePaths.length !== 2) {
    throw new Error("Usage: node scripts/build-eastern-window-registry.mjs <qatif.xlsx> <khobar.xlsx> [output.xlsx]");
  }
  const targetPath = path.resolve(process.argv[4] || "/home/bob/rentit-output/eastern-window-school-registry-draft.xlsx");
  const reconciliation = reconcileWindowSources(await Promise.all(sourcePaths.map(readSource)));
  await writeWindowRegistryWorkbook(targetPath, reconciliation);
  process.stdout.write(`${JSON.stringify({ targetPath, ...reconciliation.summary, issues: reconciliation.issues }, null, 2)}\n`);
  if (reconciliation.summary.blockingIssueCount) process.exitCode = 2;
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  await run();
}
