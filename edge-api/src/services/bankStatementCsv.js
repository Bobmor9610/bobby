// Installation accounting phase 4: reads a bank statement CSV into the line payload of inst_import_bank_statement.
// Pure (no I/O). The column layout comes from a profile of header aliases (English and Arabic), so a bank's export is
// configured once. Nothing is imported here: the caller shows the preview and sends the lines only when errors is empty.
//
// Accepted input: UTF-8 (with or without BOM), UTF-16LE with BOM (Excel "Unicode text"), or Windows-1256 (older Arabic
// exports). Delimiter: comma, semicolon or tab, detected from the header row. Amounts: one signed amount column, or
// separate credit and debit columns; Arabic-Indic digits, thousands separators and (parentheses) negatives are read.
// Dates: day-month-year by default (profile.dateOrder "DMY" | "YMD" | "MDY"); Hijri years are refused, not guessed.

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;
export const MAX_STATEMENT_LINES = 5000;

// Provisional until a header row from the company's Al Rajhi export is confirmed; aliases are matched after
// normalisation (case, spaces, punctuation, Arabic letter forms).
export const ALRAJHI_DEFAULT_PROFILE = Object.freeze({
  bank: "alrajhi",
  dateOrder: "DMY",
  columns: Object.freeze({
    date: ["Date", "Transaction Date", "Value Date", "Posting Date", "التاريخ", "تاريخ العملية", "تاريخ الحركة", "تاريخ القيد"],
    credit: ["Credit", "Credit Amount", "Deposit", "Deposits", "دائن", "إيداع", "ايداع", "المبلغ الدائن"],
    debit: ["Debit", "Debit Amount", "Withdrawal", "Withdrawals", "مدين", "سحب", "المبلغ المدين"],
    amount: ["Amount", "Transaction Amount", "المبلغ"],
    balance: ["Balance", "Running Balance", "Available Balance", "الرصيد", "الرصيد المتاح"],
    reference: ["Reference", "Reference No", "Reference Number", "Ref", "Ref No", "Transaction Reference", "رقم المرجع", "المرجع", "الرقم المرجعي"],
    description: ["Description", "Details", "Narrative", "Transaction Details", "Remarks", "الوصف", "التفاصيل", "البيان", "تفاصيل العملية"],
    counterparty: ["Beneficiary", "Remitter", "Counterparty", "Sender", "المستفيد", "المحول", "اسم المحول", "الطرف الآخر"],
  }),
});

const CP1256_HIGH = [
  0x20ac, 0x067e, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0679, 0x2039, 0x0152, 0x0686, 0x0698, 0x0688,
  0x06af, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x06a9, 0x2122, 0x0691, 0x203a, 0x0153, 0x200c, 0x200d, 0x06ba,
  0x00a0, 0x060c, 0x00a2, 0x00a3, 0x00a4, 0x00a5, 0x00a6, 0x00a7, 0x00a8, 0x00a9, 0x06be, 0x00ab, 0x00ac, 0x00ad, 0x00ae, 0x00af,
  0x00b0, 0x00b1, 0x00b2, 0x00b3, 0x00b4, 0x00b5, 0x00b6, 0x00b7, 0x00b8, 0x00b9, 0x061b, 0x00bb, 0x00bc, 0x00bd, 0x00be, 0x061f,
  0x06c1, 0x0621, 0x0622, 0x0623, 0x0624, 0x0625, 0x0626, 0x0627, 0x0628, 0x0629, 0x062a, 0x062b, 0x062c, 0x062d, 0x062e, 0x062f,
  0x0630, 0x0631, 0x0632, 0x0633, 0x0634, 0x0635, 0x0636, 0x00d7, 0x0637, 0x0638, 0x0639, 0x063a, 0x0640, 0x0641, 0x0642, 0x0643,
  0x00e0, 0x0644, 0x00e2, 0x0645, 0x0646, 0x0647, 0x0648, 0x00e7, 0x00e8, 0x00e9, 0x00ea, 0x00eb, 0x0649, 0x064a, 0x00ee, 0x00ef,
  0x064b, 0x064c, 0x064d, 0x064e, 0x00f4, 0x064f, 0x0650, 0x00f7, 0x0651, 0x00f9, 0x0652, 0x00fb, 0x00fc, 0x200e, 0x200f, 0x06d2,
];

function decode(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    let out = "";
    for (const b of bytes) out += String.fromCharCode(b < 0x80 ? b : CP1256_HIGH[b - 0x80]);
    return out;
  }
}

const ARABIC_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;
const toLatinDigits = (text) => text.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10));

export function normalizeHeader(text) {
  return toLatinDigits(String(text || ""))
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "") // diacritics, tatweel
    .replace(/[آأإ]/g, "ا") // alef forms
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function splitRows(text, delimiter) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((f) => f.trim()));
}

function detectDelimiter(text) {
  const head = text.split(/\r?\n/).slice(0, 40).join("\n");
  let best = ",";
  let bestCount = -1;
  for (const d of [",", ";", "\t"]) {
    const count = head.split(d).length - 1;
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best;
}

function columnIndexes(headerRow, columns) {
  const normalized = headerRow.map(normalizeHeader);
  const found = {};
  for (const [key, aliases] of Object.entries(columns || {})) {
    const wanted = new Set((aliases || []).map(normalizeHeader).filter(Boolean));
    const index = normalized.findIndex((h) => wanted.has(h));
    if (index >= 0) found[key] = index;
  }
  return found;
}

// "1,234.50" "١٬٢٣٤٫٥٠" "(50.00)" "50.00-" "50.00 CR" -> integer halalas (signed), or null when empty, NaN when invalid.
export function parseMoney(raw) {
  let text = toLatinDigits(String(raw || "")).replace(/\u066b/g, ".").replace(/[\u066c,\s\u00a0]/g, "").replace(/SAR|\u0631\.?\u0633\.?/gi, "");
  if (text === "" || text === "-") return null;
  let sign = 1;
  if (/^\(.*\)$/.test(text)) { sign = -1; text = text.slice(1, -1); }
  if (/(CR)$/i.test(text)) text = text.slice(0, -2);
  else if (/(DR)$/i.test(text)) { sign = -sign; text = text.slice(0, -2); }
  if (text.endsWith("-")) { sign = -sign; text = text.slice(0, -1); }
  if (text.startsWith("-")) { sign = -sign; text = text.slice(1); } else if (text.startsWith("+")) text = text.slice(1);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return Number.NaN;
  const [whole, frac = ""] = text.split(".");
  return sign * (Number(whole) * 100 + Number(frac.padEnd(2, "0")));
}

const formatHalalas = (h) => `${Math.floor(Math.abs(h) / 100)}.${String(Math.abs(h) % 100).padStart(2, "0")}`;
const signedText = (h) => (h < 0 ? "-" : "") + formatHalalas(h);

export function parseDate(raw, order = "DMY") {
  const text = toLatinDigits(String(raw || "")).trim().split(/[\sT]/)[0];
  let y; let m; let d;
  let parts = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (parts) [, y, m, d] = parts;
  else {
    parts = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (!parts) return { error: "DATE_INVALID" };
    [, d, m, y] = order === "MDY" ? [parts[0], parts[2], parts[1], parts[3]] : parts;
  }
  const year = Number(y); const month = Number(m); const day = Number(d);
  if (year < 1900) return { error: "DATE_HIJRI_UNSUPPORTED" };
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year > 2100 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return { error: "DATE_INVALID" };
  return { value: `${y.padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
}

// Returns { lines, openingBalance, closingBalance, balanceOrder, skipped, errors, warnings }.
export function parseBankStatementCsv(bytes, profile = ALRAJHI_DEFAULT_PROFILE) {
  const errors = [];
  const warnings = [];
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return { lines: [], skipped: 0, errors: [{ row: 0, code: "FILE_EMPTY" }], warnings };
  if (bytes.length > MAX_STATEMENT_BYTES) return { lines: [], skipped: 0, errors: [{ row: 0, code: "FILE_TOO_LARGE" }], warnings };
  const text = decode(bytes);
  const rows = splitRows(text, detectDelimiter(text));
  const columns = profile?.columns || {};
  let headerAt = -1;
  let cols = {};
  for (let i = 0; i < Math.min(rows.length, 40); i += 1) {
    const found = columnIndexes(rows[i], columns);
    if (found.date !== undefined && (found.amount !== undefined || (found.credit !== undefined && found.debit !== undefined))) {
      headerAt = i; cols = found; break;
    }
  }
  if (headerAt < 0) return { lines: [], skipped: 0, errors: [{ row: 0, code: "HEADER_NOT_FOUND" }], warnings };
  const lines = [];
  let skipped = 0;
  const cell = (row, key) => (cols[key] === undefined ? "" : row[cols[key]] ?? "");
  for (let i = headerAt + 1; i < rows.length; i += 1) {
    const row = rows[i];
    const rowNo = i + 1;
    if (row.every((f) => f === "")) continue;
    let halalas;
    if (cols.credit !== undefined && cols.debit !== undefined) {
      const credit = parseMoney(cell(row, "credit"));
      const debit = parseMoney(cell(row, "debit"));
      if (Number.isNaN(credit) || Number.isNaN(debit)) { errors.push({ row: rowNo, code: "AMOUNT_INVALID" }); continue; }
      if (credit && debit) { errors.push({ row: rowNo, code: "AMOUNT_BOTH_SIDES" }); continue; }
      halalas = credit ? Math.abs(credit) : debit ? -Math.abs(debit) : null;
    } else {
      halalas = parseMoney(cell(row, "amount"));
      if (Number.isNaN(halalas)) { errors.push({ row: rowNo, code: "AMOUNT_INVALID" }); continue; }
    }
    if (!halalas) { skipped += 1; continue; } // opening/closing summary rows, blank amounts
    const date = parseDate(cell(row, "date"), profile?.dateOrder || "DMY");
    if (date.error) { errors.push({ row: rowNo, code: date.error }); continue; }
    let balance = null;
    if (cols.balance !== undefined) {
      const b = parseMoney(cell(row, "balance"));
      if (Number.isNaN(b)) { errors.push({ row: rowNo, code: "BALANCE_INVALID" }); continue; }
      balance = b;
    }
    lines.push({ lineNo: rowNo, direction: halalas > 0 ? "in" : "out", valueDate: date.value, amount: formatHalalas(halalas),
      reference: cell(row, "reference").slice(0, 120), counterparty: cell(row, "counterparty").slice(0, 300),
      description: cell(row, "description").slice(0, 500), balance: balance === null ? null : signedText(balance), _h: halalas, _b: balance });
  }
  if (lines.length > MAX_STATEMENT_LINES) errors.push({ row: 0, code: "TOO_MANY_LINES" });
  if (lines.length === 0 && errors.length === 0) errors.push({ row: 0, code: "NO_TRANSACTIONS" });

  // Opening and closing balances from the running balance, in whichever order (file order or reversed) the chain holds.
  let openingBalance = null;
  let closingBalance = null;
  let balanceOrder = "unavailable";
  if (lines.length && lines.every((l) => l._b !== null)) {
    const chainHolds = (list) => list.every((l, k) => k === 0 || list[k - 1]._b + l._h === l._b);
    const forward = lines;
    const backward = [...lines].reverse();
    const ordered = chainHolds(forward) ? forward : chainHolds(backward) ? backward : null;
    if (ordered) {
      openingBalance = signedText(ordered[0]._b - ordered[0]._h);
      closingBalance = signedText(ordered[ordered.length - 1]._b);
      balanceOrder = ordered === forward ? "file" : "reversed";
    } else warnings.push({ row: 0, code: "BALANCE_CHAIN_BROKEN" });
  }
  return { lines: lines.map(({ _h, _b, ...l }) => l), openingBalance, closingBalance, balanceOrder, skipped, errors, warnings };
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The RPC payload for inst_import_bank_statement plus the preview, or the errors that block the import.
export async function prepareBankStatementImport({ bytes, fileName, profile = ALRAJHI_DEFAULT_PROFILE, profileId = null }) {
  const parsed = parseBankStatementCsv(bytes, profile);
  const fileSha256 = parsed.errors.length && parsed.errors[0].row === 0 && !parsed.lines.length ? null : await sha256Hex(bytes);
  const totals = parsed.lines.reduce((t, l) => {
    const [w, f] = l.amount.split(".");
    t[l.direction] += Number(w) * 100 + Number(f);
    return t;
  }, { in: 0, out: 0 });
  return {
    ok: parsed.errors.length === 0,
    errors: parsed.errors,
    warnings: parsed.warnings,
    preview: { lineCount: parsed.lines.length, skipped: parsed.skipped, totalIn: formatHalalas(totals.in), totalOut: formatHalalas(totals.out),
      openingBalance: parsed.openingBalance, closingBalance: parsed.closingBalance, balanceOrder: parsed.balanceOrder },
    payload: parsed.errors.length ? null : { fileSha256, fileName: String(fileName || "statement.csv").slice(0, 200), profileId,
      openingBalance: parsed.openingBalance, closingBalance: parsed.closingBalance, lines: parsed.lines },
  };
}
