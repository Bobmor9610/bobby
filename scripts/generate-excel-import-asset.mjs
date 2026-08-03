import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseExcelOrdersFromArrayBuffer, parseInstallationWorkOrderReportFromArrayBuffer } from '../edge-api/src/services/importService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const targetDir = path.join(repoRoot, 'frontend/public/excel-import');
const targetFile = path.join(targetDir, 'orders.json');
const sourceFile = path.join(repoRoot, 'data', 'data.xlsx');
const PUBLIC_PLACEHOLDER_GENERATED_AT = '1970-01-01T00:00:00.000Z';

const sourceBuffer = await fs.readFile(sourceFile);
const sourceArrayBuffer = sourceBuffer.buffer.slice(
  sourceBuffer.byteOffset,
  sourceBuffer.byteOffset + sourceBuffer.byteLength
);
const preview = await parseExcelOrdersFromArrayBuffer(sourceArrayBuffer, sourceFile);
const installationReport = await parseInstallationWorkOrderReportFromArrayBuffer(sourceArrayBuffer);
const safeSummary = {
  sheetCount: 0,
  totalRows: 0,
  validOrders: 0,
  completedOrders: 0,
  invalidRows: 0,
  duplicateRows: 0,
  deduplicatedRows: 0,
  readyForPickupOrders: 0,
  remainingToday: 0,
  overdueOrders: 0,
  totalDevices: 0,
  bundledDevices: 0,
  statusCounts: [],
};

await fs.mkdir(targetDir, { recursive: true });
await fs.writeFile(
  targetFile,
  JSON.stringify(
    {
      generatedAt: PUBLIC_PLACEHOLDER_GENERATED_AT,
      fileName: path.basename(preview.filePath || 'data.xlsx'),
      summary: safeSummary,
      sheets: [],
      orders: [],
      invalidRows: [],
      installationSummary: {
        totalRows: 0,
        actionableOrders: 0,
        completedOrders: 0,
        canceledOrders: 0,
        returnOrders: 0,
      },
      analytics: null,
      publicAsset: true,
      note: 'Public placeholder only. Upload Excel files through the authenticated backend before importing.',
    },
    null,
    2
  ),
  'utf8'
);

console.log(`Excel import asset generated at ${targetFile}`);
