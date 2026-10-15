import assert from 'node:assert/strict';
import writeExcelFile from 'write-excel-file/node';
import { buildStagingAuthPassword } from './seed-staging-e2e.mjs';
import { parseExcelOrdersFromArrayBuffer } from '../edge-api/src/services/importService.js';

const origin = 'https://staging.trkeebpro.app';
const fileName = `e2e-domain-gateway-${Date.now()}.xlsx`;
const buffer = await writeExcelFile([
  ['SO ID', 'WO ID', 'Customer', 'Phone', 'Shipping City', 'Shipping Address', 'Installation date', 'Devices', 'Status'],
  ['E2E-DOMAIN-PREVIEW', 'E2E-DOMAIN-WO', '[E2E] Domain preview only', '0500000000', 'Riyadh', 'Staging fixture', '15-10-2026', 'Split AC', 'Scheduled'],
]).toBuffer();
const parsed = await parseExcelOrdersFromArrayBuffer(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), fileName);
assert.equal(parsed.summary.validOrders, 1, 'Fixture must exercise a valid order, not only an empty workbook');
assert.equal(parsed.summary.invalidRows, 0);
if (process.argv.includes('--fixture-check')) {
  console.log(JSON.stringify({ ok: true, mode: 'local-fixture', validOrders: 1 }));
} else {
  assert.equal(process.env.E2E_APP_ENABLED, 'true', 'Run only inside the guarded enabled Staging release window');
  assert.equal(process.env.E2E_BASE_URL, origin, 'Refuse any non-Staging target');
  const email = process.env.E2E_ADMIN_EMAIL || process.env.E2E_STAGING_EMAIL;
  const rawPassword = process.env.E2E_ADMIN_PASSWORD || process.env.E2E_STAGING_PASSWORD;
  assert.ok(email && rawPassword, 'Staging admin credentials required');
  let cookie = '';
  const checks = [];
  const request = (pathname, options = {}) => fetch(new URL(pathname, origin), {
    ...options, redirect: 'manual', signal: AbortSignal.timeout(45000),
    headers: { Origin: origin, Cookie: cookie, 'X-Workspace-Role': 'admin', ...options.headers },
  });
  try {
    const login = await request('/api/auth/browser/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: buildStagingAuthPassword(rawPassword) }),
    });
    assert.equal(login.status, 200, 'Staging admin login');
    cookie = login.headers.getSetCookie().filter(value => /^tarkeeb_(session|refresh)=/.test(value))
      .map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie.includes('tarkeeb_session='), 'Login must issue the protected browser session');
    for (const pathname of ['/api/auth/session', '/api/projects', '/api/operations/orders?pageSize=1',
      '/api/customer-service/complaints?pageSize=1', '/api/notifications', '/api/admin/order-sources', '/api/whatsapp/status']) {
      const response = await request(pathname);
      await response.arrayBuffer();
      checks.push({ path: pathname, status: response.status });
      assert.equal(response.status, 200, `Authenticated gateway ${pathname}`);
    }
    for (const pathname of ['/api/operations/excel-import/preview-upload', '/api/operations/excel-import/upload']) {
      const body = new FormData();
      body.set('file', new File([buffer], fileName, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const response = await request(pathname, { method: 'POST', body });
      assert.equal(response.status, 200, `Multipart upload gateway ${pathname}`);
      const payload = await response.json();
      assert.equal(payload.preview?.summary?.validOrders, 1);
      assert.ok(payload.preview?.previewToken, 'Server-owned persisted preview must be created');
      assert.deepEqual(payload.preview.orders, [], 'Parsed order data must stay server-owned');
      checks.push({ path: pathname, status: response.status, validOrders: 1, persistedPreview: true });
    }
    console.log(JSON.stringify({ ok: true, target: origin, checks,
      scope: 'Authenticated API reads and both multipart preview aliases; no service-order commit or external provider send.',
      artifacts: 'Two Staging preview records and their configured storage copies, named e2e-domain-gateway-*.xlsx.' }, null, 2));
  } finally {
    if (cookie) {
      const logout = await request('/api/auth/logout', { method: 'POST' });
      await logout.arrayBuffer();
      assert.ok(logout.ok, 'Staging test session logout');
    }
  }
}
