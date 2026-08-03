import test from "node:test";
import assert from "node:assert/strict";
import {
  assertExcelFileSize,
  assertExcelImportRowLimit,
  DEFAULT_IMPORT_CHUNK_SIZE,
  MAX_EXCEL_FILE_BYTES,
  normalizeImportChunkSize,
} from "../src/services/importPolicy.js";

test("accepts exactly 10,000 rows and rejects the next row", () => {
  assert.equal(assertExcelImportRowLimit(10_000), 10_000);
  assert.throws(() => assertExcelImportRowLimit(10_001), { code: "EXCEL_ROW_LIMIT_EXCEEDED" });
});

test("bounds import chunks to safe batch sizes", () => {
  assert.equal(normalizeImportChunkSize(undefined), DEFAULT_IMPORT_CHUNK_SIZE);
  assert.equal(normalizeImportChunkSize(1), 25);
  assert.equal(normalizeImportChunkSize(100), 100);
  assert.equal(normalizeImportChunkSize(500), 250);
});

test("rejects files larger than 25 MB", () => {
  assert.equal(assertExcelFileSize(MAX_EXCEL_FILE_BYTES), MAX_EXCEL_FILE_BYTES);
  assert.throws(() => assertExcelFileSize(MAX_EXCEL_FILE_BYTES + 1), { code: "EXCEL_FILE_TOO_LARGE" });
});
