import { parseTechnicianAssignment } from "./importService.js";

export function splitExcelTechnicianCodes(value = "") {
  return String(value || "")
    .split(/[,;|]/)
    .map((entry) => normalizeExcelTechnicianCodeSingle(entry))
    .filter(Boolean);
}

export function normalizeExcelTechnicianCodeSingle(value = "") {
  const rawValue = String(value || "").trim().toUpperCase();
  if (!rawValue) {
    return "";
  }

  const parsedAssignment = parseTechnicianAssignment(`* ${rawValue} - by:`);
  if (parsedAssignment.techId) {
    return String(parsedAssignment.techId).trim().toUpperCase();
  }

  if (/^[A-Z]{1,4}-[A-Z]$/.test(rawValue)) {
    return rawValue;
  }

  return "";
}

export function normalizeExcelTechnicianCodeField(value = "") {
  const codes = splitExcelTechnicianCodes(value);
  return codes.join(",");
}

export function buildTechnicianExcelCodeLookup(rows = []) {
  const codeEntries = new Map();
  const ambiguousCodes = new Set();

  for (const row of rows || []) {
    const technician = {
      id: Number(row.id),
      userId: Number(row.user_id),
      name: String(row.name || "").trim(),
      excelTechnicianCode: normalizeExcelTechnicianCodeField(row.excel_technician_code),
      managerTechnicianId: Number(row.manager_technician_id || 0) || null,
      teamRole: String(row.team_role || "manager"),
    };
    const codes = splitExcelTechnicianCodes(row.excel_technician_code);
    if (!codes.length) {
      continue;
    }

    for (const code of codes) {
      if (!code || ambiguousCodes.has(code)) {
        continue;
      }
      if (codeEntries.has(code) && Number(codeEntries.get(code)?.id || 0) !== technician.id) {
        codeEntries.delete(code);
        ambiguousCodes.add(code);
        continue;
      }
      codeEntries.set(code, technician);
    }
  }

  return codeEntries;
}

export function resolveTechnicianByExcelCode(lookup = new Map(), rawCode = "") {
  const normalizedCode = normalizeExcelTechnicianCodeSingle(rawCode);
  if (!normalizedCode) {
    return null;
  }
  return lookup.get(normalizedCode) || null;
}

export async function findConflictingTechnicianExcelCode(env, rawCodes = "", excludeTechnicianId = 0) {
  const requestedCodes = splitExcelTechnicianCodes(rawCodes);
  if (!requestedCodes.length) {
    return null;
  }

  const { results } = await env.DB.prepare("SELECT id, excel_technician_code FROM technicians").all();
  const requestedSet = new Set(requestedCodes);

  for (const row of results || []) {
    if (Number(row.id) === Number(excludeTechnicianId)) {
      continue;
    }
    const existingCodes = splitExcelTechnicianCodes(row.excel_technician_code);
    const conflict = existingCodes.find((code) => requestedSet.has(code));
    if (conflict) {
      return { technicianId: Number(row.id), code: conflict };
    }
  }

  return null;
}
