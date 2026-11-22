import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createZamilExportReconcileService, readExportRows } from '../src/services/zamilExportReconcile.js';

const service = ({ actor = { id: 1 }, result = { fileRows: 1 } } = {}) => {
  const calls = [];
  const reconcile = createZamilExportReconcileService({
    getDatabase: () => ({ operations: { reconcileZamilExport: async (rows) => { calls.push(rows); return result; } } }),
    json: (body, status) => ({ body, status }),
    readJson: async (request) => request.body,
    requireRoles: async (_r, _e, roles) => { calls.push(roles); return actor; },
  });
  return { calls, reconcile };
};

it('keeps only the work order and status, trimmed and bounded', () => {
  const rows = readExportRows([{ wo: ' 81527833238 ', status: ' Completed ', customer: 'Must not pass', phone: '0500000000' }]);
  assert.deepEqual(rows, [{ wo: '81527833238', status: 'Completed' }]);
});

it('rejects malformed input instead of reporting a false comparison', () => {
  assert.equal(readExportRows(null), null);
  assert.equal(readExportRows([]), null);
  assert.equal(readExportRows([{ wo: '', status: 'Completed' }]), null);
  assert.equal(readExportRows([{ wo: 'x'.repeat(200), status: 'Completed' }]), null);
  assert.equal(readExportRows(Array.from({ length: 30001 }, () => ({ wo: '1', status: 'a' }))), null);
});

it('is limited to operations roles', async () => {
  const { reconcile, calls } = service({ actor: null });
  assert.equal((await reconcile({ body: { rows: [{ wo: '1', status: 'a' }] } }, {})).status, 403);
  assert.deepEqual(calls[0], ['admin', 'operations_manager']);
});

it('returns 400 for a bad file and the comparison for a good one', async () => {
  assert.equal((await service().reconcile({ body: { rows: [] } }, {})).status, 400);
  const { reconcile, calls } = service();
  const response = await reconcile({ body: { rows: [{ wo: '1', status: 'Completed' }] } }, {});
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { fileRows: 1 });
  assert.deepEqual(calls[1], [{ wo: '1', status: 'Completed' }]);
});
