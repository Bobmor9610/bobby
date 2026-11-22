import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const targetDir = path.join(repoRoot, 'frontend/public/excel-import');
const targetFile = path.join(targetDir, 'orders.json');
const PUBLIC_PLACEHOLDER_GENERATED_AT = '1970-01-01T00:00:00.000Z';

// Public build output is static. Real workbooks belong to authenticated intake,
// and must neither be required nor inspected when preparing frontend assets.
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
      fileName: 'data.xlsx',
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
