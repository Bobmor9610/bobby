#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseExcelOrdersFromArrayBuffer } from '../../edge-api/src/excelImport.js';

const env = process.env;
const rawApiBaseUrl = String(env.EXCEL_IMPORT_API_BASE_URL || env.API_BASE_URL || '').replace(/\/+$/, '');
const apiBaseUrl = rawApiBaseUrl && !/\/api$/i.test(rawApiBaseUrl) ? `${rawApiBaseUrl}/api` : rawApiBaseUrl;
const authToken = String(env.AUTH_TOKEN || env.EXCEL_IMPORT_AUTH_TOKEN || '').trim();
const workspaceRole = String(env.WORKSPACE_ROLE || 'excel_uploader').trim();
const excelFile = String(env.EXCEL_FILE || process.argv[2] || '').trim();

const usage = `Usage:
  API_BASE_URL=https://kumeelalnahab.com/api \\
  AUTH_TOKEN=<bearer-token> \\
  WORKSPACE_ROLE=excel_uploader \\
  EXCEL_FILE=/path/to/file.xlsx \\
  node scripts/dry-run/verify-excel-import-to-orders.mjs

This dry-run uploads the Excel file, creates/processes an import job, then checks
that one parsed SO ID can be read back from /operations/orders.`;

if (!apiBaseUrl || !authToken || !excelFile) {
  console.error(usage);
  process.exit(1);
}

const apiUrl = (pathname) => {
  const cleanPath = String(pathname || '').replace(/^\/+/, '');
  return `${apiBaseUrl}/${cleanPath}`;
};

const headers = {
  Authorization: `Bearer ${authToken}`,
  'X-Workspace-Role': workspaceRole,
};

const requestJson = async (pathname, options = {}) => {
  const response = await fetch(apiUrl(pathname), {
    ...options,
    headers: {
      ...headers,
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(`${options.method || 'GET'} ${pathname} failed (${response.status}): ${data?.message || text}`);
  }
  return data;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const buffer = await readFile(excelFile);
const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
const localPreview = await parseExcelOrdersFromArrayBuffer(arrayBuffer, path.basename(excelFile));
const firstReference =
  localPreview.orders.find((order) => String(order?.soId || '').trim())?.soId ||
  localPreview.orders.find((order) => String(order?.requestNumber || '').trim())?.requestNumber ||
  '';

if (!firstReference) {
  throw new Error('The local parser did not find a usable SO ID/request number in the Excel file.');
}

const formData = new FormData();
formData.append('file', new Blob([buffer]), path.basename(excelFile));

const uploadResponse = await fetch(apiUrl('operations/excel-import/preview-upload'), {
  method: 'POST',
  headers,
  body: formData,
});
const uploadData = await uploadResponse.json();
if (!uploadResponse.ok) {
  throw new Error(`Preview upload failed (${uploadResponse.status}): ${uploadData?.message || ''}`);
}

const previewToken = String(uploadData?.preview?.previewToken || '').trim();
if (!previewToken) {
  throw new Error('Preview upload did not return a previewToken.');
}

const createJob = await requestJson('operations/orders/import-jobs', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    fileName: uploadData?.fileName || path.basename(excelFile),
    previewToken,
    chunkSize: 5,
    processMode: 'manual',
  }),
});

let job = createJob.job;
for (let attempt = 0; attempt < 240 && job && !['completed', 'failed'].includes(String(job.status)); attempt += 1) {
  const processed = await requestJson(`operations/orders/import-jobs/${job.id}/process`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  job = processed.job;
  if (String(job?.status || '') !== 'completed') {
    await wait(250);
  }
}

if (!job || job.status !== 'completed') {
  throw new Error(`Import job did not complete. Last status: ${job?.status || 'unknown'}`);
}

const ordersData = await requestJson(
  `operations/orders?page=1&pageSize=20&includeTotal=true&search=${encodeURIComponent(firstReference)}`
);
const matchedOrders = ordersData.orders || ordersData.items || [];
const matched = matchedOrders.find((order) => {
  const soId = String(order?.soId || '').trim();
  const requestNumber = String(order?.requestNumber || '').trim();
  return soId === String(firstReference).trim() || requestNumber === String(firstReference).trim();
});

const result = {
  fileName: path.basename(excelFile),
  parsedRows: Number(localPreview?.summary?.totalRows || 0),
  validOrders: Number(localPreview?.summary?.validOrders || 0),
  previewTokenReceived: Boolean(previewToken),
  job: {
    id: job.id,
    status: job.status,
    importedCount: Number(job.importedCount || 0),
    createdCount: Number(job.createdCount || 0),
    updatedCount: Number(job.updatedCount || 0),
    skippedCount: Number(job.skippedCount || 0),
  },
  referenceChecked: firstReference,
  ordersEndpointTotal: Number(ordersData.total || matchedOrders.length || 0),
  matchedInOrdersEndpoint: Boolean(matched),
};

console.log(JSON.stringify(result, null, 2));

if (!matched) {
  process.exitCode = 2;
}
