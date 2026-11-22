import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

for (const workbookPresent of [false, true]) {
  test(`public placeholder builds independently of backend and private workbook (present=${workbookPresent})`, async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'excel-placeholder-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, 'scripts'));
    await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
    await copyFile(new URL('../scripts/generate-excel-import-asset.mjs', import.meta.url), path.join(root, 'scripts/generate-excel-import-asset.mjs'));
    if (workbookPresent) {
      await mkdir(path.join(root, 'data'));
      await writeFile(path.join(root, 'data/data.xlsx'), 'PRIVATE_CUSTOMER_SENTINEL: not a valid workbook');
    }
    execFileSync(process.execPath, ['scripts/generate-excel-import-asset.mjs'], { cwd: root, stdio: 'pipe' });
    const raw = await readFile(path.join(root, 'frontend/public/excel-import/orders.json'), 'utf8');
    const asset = JSON.parse(raw);
    assert.equal(asset.publicAsset, true);
    assert.equal(asset.generatedAt, '1970-01-01T00:00:00.000Z');
    assert.equal(asset.fileName, 'data.xlsx');
    assert.deepEqual(asset.orders, []);
    assert.deepEqual(asset.sheets, []);
    assert.deepEqual(asset.invalidRows, []);
    assert.equal(asset.summary.totalRows, 0);
    assert.equal(asset.summary.validOrders, 0);
    assert.equal(asset.analytics, null);
    assert(!raw.includes('PRIVATE_CUSTOMER_SENTINEL'));
  });
}
