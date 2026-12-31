// Called by supabase/tests/check_customer_order_links_local.sh --browser.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createCustomerOrderAccess, createCustomerLinkManagement } from '../edge-api/src/services/customerOrderAccess.js';
import { matchRoute } from '../edge-api/src/routeMatcher.js';
import frontendGateway from '../frontend/cloudflare/worker.js';

const restOrigin = process.argv[2];
assert.match(restOrigin, /^http:\/\/127\.0\.0\.1:\d+$/);
const build = fileURLToPath(new URL('../frontend/build/', import.meta.url));
const origin = 'http://127.0.0.1:8787';
const env = {
  CUSTOMER_ORDER_ACCESS_ENABLED: 'true', CUSTOMER_ORDER_ACCESS_SECRET: 'fixture'.repeat(6),
  CORS_ALLOWED_ORIGINS: origin, WHATSAPP_ACCESS_TOKEN: 'fixture', WHATSAPP_PHONE_NUMBER_ID: 'fixture',
  WHATSAPP_ACCESS_CODE_TEMPLATE_NAME: 'fixture', SUPABASE_URL: origin, SUPABASE_API_MODE: 'local',
  SUPABASE_SECRET_KEY: 'fixture',
};
const phone = '+966500000000';
let deliveredCode;
const guest = createCustomerOrderAccess({ send: async (_, recipient, code) => {
  assert.equal(recipient, phone);
  deliveredCode = code;
} });
function fixtureStaff(request) {
  return request.headers.get('cookie')?.split(';').some(value => value.trim() === 'staff=fixture');
}
const staff = createCustomerLinkManagement({
  requireRoles: async request => fixtureStaff(request) ? { sub: 1, role: 'customer_service' } : null,
});
const staffActions = { staffCustomerLinkRead: 'read', staffCustomerLinkIssue: 'issue', staffCustomerLinkRevoke: 'revoke' };
const guestActions = { customerAccessStart: 'start', customerAccessVerify: 'verify', customerAccessSession: 'session' };

async function api(request) {
  const path = new URL(request.url).pathname;
  const route = matchRoute(path, request.method);
  if (staffActions[route.id]) return staff(staffActions[route.id], request, route.params, env);
  if (guestActions[route.id]) return guest(guestActions[route.id], request, env);
  if (path === '/api/auth/session') return fixtureStaff(request)
    ? Response.json({ user: { id: 1, role: 'customer_service', name: 'Fixture' } }) : Response.json({}, { status: 401 });
  if (path === '/api/customer-service/customer-file' && fixtureStaff(request)) return Response.json({
    phone, profile: { customerName: 'Fixture' }, orders: [{ id: 1, requestNumber: 'FIXTURE', phone, customerName: 'Fixture' }],
  });
  return Response.json({ items: [], notifications: [] });
}

const server = http.createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, origin);
    const path = url.pathname;
    if (path.startsWith('/rest/v1/rpc/') || path.startsWith('/api/')) {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const init = { method: incoming.method, headers: incoming.headers, body: chunks.length ? Buffer.concat(chunks) : undefined };
      const response = path.startsWith('/rest/v1/rpc/')
        ? await fetch(restOrigin + path.slice('/rest/v1'.length), init)
        : await frontendGateway.fetch(new Request(url, init), { EDGE_API: { fetch: api } });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const file = resolve(build, '.' + (extname(path) ? path : '/index.html'));
    assert.ok(file.startsWith(build));
    const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
    outgoing.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream');
    outgoing.end(await readFile(file));
  } catch {
    outgoing.writeHead(404).end();
  }
});

await new Promise((done, fail) => server.once('error', fail).listen(8787, '127.0.0.1', done));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  async function localContext() {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    return ctx;
  }
  const employee = await localContext();
  await employee.addCookies([{ name: 'staff', value: 'fixture', url: origin }]);
  const desk = await employee.newPage();
  await desk.goto(origin + '/customer-service/customer-file/0500000000');
  await desk.getByRole('button', { name: 'إدارة رابط العميل' }).first().click();
  await desk.getByRole('combobox').selectOption(phone);
  const issue = desk.getByRole('button', { name: 'إصدار رابط العميل' });
  assert.equal(await issue.isEnabled(), false);
  await desk.getByRole('checkbox').check();
  await issue.click();
  const field = desk.getByLabel('انسخ الرابط لتسليمه للمستفيد المتحقق منه');
  const guestUrl = await field.inputValue();
  const client = await localContext();
  const page = await client.newPage();
  await page.goto(guestUrl);
  await page.getByRole('button', { name: 'أرسل رمز التحقق' }).click();
  const input = page.getByRole('textbox');
  await input.waitFor();
  await input.fill(deliveredCode);
  await page.getByRole('button', { name: 'تحقق وافتح الطلب' }).click();
  await page.getByText('FIXTURE', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await desk.getByRole('button', { name: 'إبطال الرابط والجلسة' }).click();
  await desk.getByRole('button', { name: 'تأكيد الإبطال' }).click();
  await desk.getByText('تم إبطال الرابط والجلسة المرتبطة به.').waitFor();
  assert.equal((await client.request.get(origin + '/api/customer/access/session')).status(), 401);
  console.log('Local Chromium, frontend gateway, API services, Supabase adapter and PostgREST flow passed.');
} finally {
  await browser?.close();
  server.close();
}
