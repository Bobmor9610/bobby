export const MAX_EXCEL_IMPORT_ROWS = 10_000;
export const MAX_EXCEL_FILE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_IMPORT_CHUNK_SIZE = 100;
export const MIN_IMPORT_CHUNK_SIZE = 25;
export const MAX_IMPORT_CHUNK_SIZE = 250;
export const MAX_IMPORT_CHUNK_ATTEMPTS = 3;
export const IMPORT_CHUNK_CLAIM_TTL_MS = 10 * 60 * 1000;

export function normalizeImportChunkSize(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_IMPORT_CHUNK_SIZE;
  return Math.max(MIN_IMPORT_CHUNK_SIZE, Math.min(MAX_IMPORT_CHUNK_SIZE, Math.floor(parsed)));
}

export function assertExcelImportRowLimit(rowCount) {
  const count = Math.max(0, Number(rowCount) || 0);
  if (count > MAX_EXCEL_IMPORT_ROWS) {
    const error = new Error(`Excel import supports up to ${MAX_EXCEL_IMPORT_ROWS} rows per file.`);
    error.code = "EXCEL_ROW_LIMIT_EXCEEDED";
    error.statusCode = 413;
    throw error;
  }
  return count;
}

export function assertExcelFileSize(fileSize) {
  const bytes = Math.max(0, Number(fileSize) || 0);
  if (bytes > MAX_EXCEL_FILE_BYTES) {
    const error = new Error("Excel file exceeds the 25 MB upload limit.");
    error.code = "EXCEL_FILE_TOO_LARGE";
    error.statusCode = 413;
    throw error;
  }
  return bytes;
}
