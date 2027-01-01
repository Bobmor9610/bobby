// Shared helpers for the AW v2 / finance Staging specs (tests/staging-aw-v2-*.spec.js).
// Credentials come from the seed's own derivation (R2), the run decision from the committed Staging flags plus the
// open-window env (R3), and every family clears its own [E2E] leftovers before it starts (R4): pre-execution ones are
// canceled, execution_approved ones are finished and closed (R12).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from './staging-test.js';
import { STAGING_AW_ORDER_PHONES, stagingAccountCredentials } from '../scripts/seed-staging-e2e.mjs';
import { awStatusFailure, awStatusOffReason, awV2Gate, leftoverAction, riyadhToday } from './aw-v2-e2e-logic.js';

export { riyadhDatePlusDays, riyadhToday, shareText } from './aw-v2-e2e-logic.js';

const wranglerToml = readFileSync(new URL('../edge-api/wrangler.toml', import.meta.url), 'utf8');
export const AW_V2_GATE = awV2Gate(process.env, wranglerToml);
export const AW_V2_ON = AW_V2_GATE.run;

// Spec role -> seed account key and landing path. `technician` is the [E2E] technician manager: it owns the four
// AW fixture orders and is also their contractor.
const ROLES = Object.freeze({
  technician: { key: 'technicianManager', home: '/technician' },
  accountant: { key: 'accountant', home: '/accountant' },
  accountant2: { key: 'accountant2', home: '/accountant' },
  admin: { key: 'admin', home: '/admin' },
  // Used by tests/staging-work-projects.spec.js and tests/staging-customer-paid-orders.spec.js; not AW v2 families.
  operationsManager: { key: 'operationsManager', home: '/operations-manager' },
  customerService: { key: 'customerService', home: '/customer-service' },
});

function credentialsFor(role) {
  const entry = ROLES[role];
  if (!entry) throw new Error(`Unknown AW v2 spec role: ${role}`);
  return { ...stagingAccountCredentials(entry.key, process.env), home: entry.home };
}

export function hasCredentials(...roles) {
  try {
    return roles.every((role) => { const c = credentialsFor(role); return Boolean(c.email && c.password); });
  } catch {
    return false; // buildSeedAccounts throws when the shared E2E password is absent or too short.
  }
}

// One skip reason for a describe block: static gate first (no network), then credentials.
export function awSkipReason(...roles) {
  if (!AW_V2_GATE.run) return AW_V2_GATE.reason;
  if (!hasCredentials(...roles)) return `Staging E2E credentials are missing for: ${roles.join(', ')}.`;
  return '';
}

const langPages = new WeakSet();

// Kill-switch tolerant sign-in (same loop as tests/staging-auth.spec.js signIn): 3 attempts, 4 s wait, reload.
export async function signInAs(page, role) {
  const { email, password, home } = credentialsFor(role);
  await page.request.post('/api/auth/logout').catch(() => {});
  await page.context().clearCookies();
  if (!langPages.has(page)) {
    langPages.add(page);
    await page.addInitScript(() => window.localStorage.setItem('lang', 'ar'));
  }
  await page.goto('/signin');
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await Promise.race([
      page.waitForURL((url) => !/\/(?:login|signin)(?:[/?#]|$)/.test(url.pathname), { timeout: 7_000 }),
      page.getByText('Service disabled by kill switch', { exact: true }).waitFor({ state: 'visible', timeout: 7_000 }),
    ]).catch(() => {});
    if (!/\/(?:login|signin)(?:[/?#]|$)/.test(new URL(page.url()).pathname)) break;
    const propagationDelay = await page.getByText('Service disabled by kill switch', { exact: true }).isVisible().catch(() => false);
    if (!propagationDelay || attempt === 3) break;
    await page.waitForTimeout(4_000);
    await page.reload();
  }
  await expect(page).not.toHaveURL(/\/(?:login|signin)(?:[/?#]|$)/, { timeout: 20_000 });
  expect(new URL(page.url()).pathname.startsWith(home), `${role} should land under ${home}, got ${page.url()}`).toBe(true);
}

// JSON API through the signed-in page's cookies. Writes carry a fresh Idempotency-Key unless one is given (replay checks).
export async function api(page, method, path, body, key = randomUUID()) {
  const options = method === 'GET' ? {} : { data: body ?? {}, headers: { 'Idempotency-Key': key } };
  const response = await page.request[method.toLowerCase()](`/api${path}`, options);
  return { status: response.status(), body: await response.json().catch(() => ({})), key };
}

const show = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 400)}`;

export async function expectOk(res, status = 200) {
  expect(res.status, show(res)).toBe(status);
  return res.body;
}

// R3 runtime half: the deployed Worker must serve AW v2 with writes on. Skips the current test otherwise, and fails
// on a 4xx. Call it signed in as technician, accountant, admin or operationsManager (the route refuses other roles).
export async function requireDeployedAw(page) {
  const res = await api(page, 'GET', '/aw/status');
  expect(awStatusFailure(res.status, res.body), 'status route refused').toBe('');
  const reason = awStatusOffReason(res.status, res.body);
  test.skip(Boolean(reason), reason);
}

// Same search the existing Staging spec uses (tests/staging-auth.spec.js, STAGING_OPERATIONS_ORDER_PHONE).
export async function findE2EOrder(page, family) {
  const phone = STAGING_AW_ORDER_PHONES[family];
  const res = await api(page, 'GET', `/technician/orders?page=1&pageSize=50&search=${encodeURIComponent(phone)}`);
  expect(res.status, show(res)).toBe(200);
  const order = (res.body.orders || []).find((o) => String(o.phone || '') === phone);
  expect(order, `[E2E] AW v2 ${family} order must be seeded by scripts/seed-staging-e2e.mjs`).toBeTruthy();
  return String(order.numericId || order.id).replace(/^ORD-/i, '');
}

// Bank line with a unique reference (the SQL duplicate check is direction + date + amount + normalized reference).
export async function bankLine(page, body) {
  const res = await api(page, 'POST', '/accounting/bank-transactions', { valueDate: riyadhToday(), counterparty: '[E2E]', ...body,
    bankReference: `${body.bankReference}-${randomUUID().slice(0, 8)}` });
  expect(res.status, show(res)).toBe(201);
  return res.body.id;
}

async function cancelDraftBatchFor(page, requestId) {
  for (let cursor = null, pages = 0; pages < 20; pages += 1) {
    const list = await api(page, 'GET', `/accounting/payout-batches?status=draft&limit=100${cursor ? `&cursor=${cursor}` : ''}`);
    await expectOk(list);
    const batch = (list.body.items || []).find((b) => (b.items || []).some((i) => i.active && String(i.requestId) === String(requestId)));
    if (batch) {
      await expectOk(await api(page, 'POST', `/accounting/payout-batches/${batch.id}/cancel`, { expectedVersion: batch.version, reason: '[E2E] تنظيف دفعة تشغيل سابق' }));
      return;
    }
    if (!list.body.nextCursor) break;
    cursor = list.body.nextCursor;
  }
  throw new Error(`[E2E] AW request ${requestId}: payable is in a draft payout batch that could not be found; cancel it on /accountant/contractors.`);
}

// Accountant session required. Brings an open [E2E] leftover to a terminal state with API commands only (never deletes),
// one step per read (decision: leftoverAction in aw-v2-e2e-logic.js): cancel its draft payout batch, match a pending
// contractor remittance so the refund is company-paid, return an execution_reported request to ready_to_execute,
// full-cancel, then execute every approved company refund with a unique outgoing bank line.
// execution_approved is finished and closed (R12, finishPlan); a contractor-paid refund or a shape the file cannot
// finish safely fails with a message naming the missing piece. With `orderId`, the request must belong to that order.
export async function clearOpenRequest(page, requestId, { orderId = null } = {}) {
  for (let step = 0; step < 12; step += 1) {
    const file = await expectOk(await api(page, 'GET', `/accounting/aw-requests/${requestId}`));
    const where = `[E2E] AW request ${file.requestNumber || requestId} (${file.status})`;
    if (orderId !== null && String(file.serviceOrderId) !== String(orderId)) {
      throw new Error(`${where}: belongs to order ${file.serviceOrderId}, not the family's [E2E] order ${orderId}; not touched.`);
    }
    const next = leftoverAction(file);
    if (next.action === 'done') return file;
    if (next.action === 'fail') throw new Error(`${where}: ${next.reason}`);
    if (next.action === 'finish') await finishStep(page, file, next.steps[0], where);
    else if (next.action === 'cancel_batch') await cancelDraftBatchFor(page, requestId);
    else if (next.action === 'remit') {
      const remit = await bankLine(page, { direction: 'in', amount: file.custodyBalance, bankReference: `E2E-CLR-RMT-${requestId}`,
        purpose: 'contractor_remittance', contractorTechnicianId: file.contractorTechnicianId });
      await expectOk(await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: remit, requestId: Number(requestId) }));
    } else if (next.action === 'return_execution') {
      const returned = await api(page, 'POST', `/accounting/aw-requests/${requestId}/execution-review`, { expectedVersion: file.version, action: 'return', note: '[E2E] تنظيف' });
      expect(returned.status, `${where}: execution return failed: ${show(returned)}`).toBe(200);
    } else if (next.action === 'cancel') {
      const canceled = await api(page, 'POST', `/accounting/aw-requests/${requestId}/cancel`, { expectedVersion: file.version, reason: '[E2E] تنظيف تشغيل سابق' });
      expect(canceled.status, `${where}: full cancel failed: ${show(canceled)}`).toBe(200);
    } else if (next.action === 'execute_refunds') {
      for (const refund of next.refunds) {
        const out = await bankLine(page, { direction: 'out', amount: refund.amount, bankReference: `E2E-CLR-RF-${requestId}`, purpose: 'customer_refund' });
        await expectOk(await api(page, 'POST', `/accounting/aw-refunds/${refund.id}/execute`, { expectedVersion: refund.version, bankTransactionId: out }));
      }
    }
  }
  throw new Error(`[E2E] AW request ${requestId} did not reach a terminal state after cleanup.`);
}

// One step of finishPlan (aw-v2-e2e-logic.js), with the API calls of the family's final test. The caller re-reads the
// file after every step, so ids created by a previous step come from the fresh file, never from a stale plan.
async function finishStep(page, file, step, where) {
  const requestId = file.id;
  const invoiceId = (id) => {
    if (id === null || id === undefined) throw new Error(`${where}: finish step ${step.kind} has no invoice id; re-read expected.`);
    return id;
  };
  if (step.kind === 'remit') {
    const remit = await bankLine(page, { direction: 'in', amount: step.amount, bankReference: `E2E-FIN-RMT-${requestId}`,
      purpose: 'contractor_remittance', contractorTechnicianId: step.contractorTechnicianId });
    await expectOk(await api(page, 'POST', '/accounting/contractor-remittances', { bankTransactionId: remit, requestId: Number(requestId) }));
  } else if (step.kind === 'record_invoice') {
    await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'invoice', number: `E2E-INV-${requestId}`,
      issueDate: riyadhToday(), grossAmount: step.grossAmount }));
  } else if (step.kind === 'settle_invoice') {
    const bankId = await bankLine(page, { direction: 'in', amount: step.amount, bankReference: `E2E-FIN-CO-${requestId}`, purpose: 'customer_receipt',
      customerAccountId: step.customerAccountId });
    await expectOk(await api(page, 'POST', '/accounting/allocations', { sources: [{ kind: 'bank_transaction', id: bankId, amount: step.amount }],
      invoices: [{ externalInvoiceId: invoiceId(step.invoiceId), amount: step.amount }] }));
  } else if (step.kind === 'credit_note') {
    await expectOk(await api(page, 'POST', `/accounting/aw-requests/${requestId}/external-invoices`, { kind: 'credit_note', number: `E2E-CN-${requestId}-${step.refundId}`,
      issueDate: riyadhToday(), grossAmount: step.grossAmount, originalInvoiceId: invoiceId(step.originalInvoiceId), refundId: step.refundId }));
  } else if (step.kind === 'execute_refund') {
    const out = await bankLine(page, { direction: 'out', amount: step.refund.amount, bankReference: `E2E-FIN-RF-${requestId}`, purpose: 'customer_refund' });
    await expectOk(await api(page, 'POST', `/accounting/aw-refunds/${step.refund.id}/execute`, { expectedVersion: step.refund.version, bankTransactionId: out }));
  } else if (step.kind === 'close') {
    const closed = await api(page, 'POST', `/accounting/aw-requests/${requestId}/close`, { expectedVersion: file.version });
    expect(closed.status, `${where}: close failed: ${show(closed)}`).toBe(200);
  } else {
    throw new Error(`${where}: unknown finish step ${step.kind}.`);
  }
  test.info().annotations.push({ type: 'leftover-finished', description: `${where}: ${step.note}` });
}

// Start of every family (R4): technician reads the quote context of the family's [E2E] order; an open root request
// left by an earlier run is cleared by the accountant, then the technician session is restored. Never skips silently.
export async function prepareFamily(page, family) {
  await signInAs(page, 'technician');
  await requireDeployedAw(page);
  const orderId = await findE2EOrder(page, family);
  let context = await expectOk(await api(page, 'GET', `/technician/orders/${orderId}/aw-quote-context`));
  if (context.openRootRequestId) {
    const leftover = context.openRootRequestId;
    test.info().annotations.push({ type: 'cleanup', description: `Cleared leftover [E2E] AW request ${leftover} on the ${family} order.` });
    await signInAs(page, 'accountant');
    // serviceOrderId from the quote context is the canonical service_orders id the request file carries.
    await clearOpenRequest(page, leftover, { orderId: context.serviceOrderId });
    await signInAs(page, 'technician');
    context = await expectOk(await api(page, 'GET', `/technician/orders/${orderId}/aw-quote-context`));
    expect(context.openRootRequestId, `[E2E] ${family} order still has an open AW request after cleanup.`).toBeFalsy();
  }
  const item = (context.items || []).find((i) => String(i.labelAr || '').startsWith('[E2E]'));
  expect(item, 'The [E2E] catalog item (e2e_aw_item) must be active; run scripts/seed-staging-e2e.mjs.').toBeTruthy();
  // Every amount in these specs is derived from the seeded price 100.00 at VAT 15%.
  expect(item.unitPrice, 'Seeded [E2E] item price').toBe('100.00');
  expect(Number(context.vatRate), 'Staging VAT rate (numeric(5,4) text, e.g. "0.1500")').toBe(0.15);
  return { orderId, context, item };
}

// Pages through the open receivables of one contractor (keyset cursor) until `predicate` matches.
export async function findReceivable(page, contractorId, predicate, limit = 100) {
  let cursor = null; let pages = 0;
  for (; pages < 50; pages += 1) {
    const res = await expectOk(await api(page, 'GET', `/accounting/contractor-receivables?contractorId=${contractorId}&open=1&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`));
    const hit = (res.items || []).find(predicate);
    if (hit) return { hit, pages: pages + 1 };
    if (!res.nextCursor) break;
    expect(Number(res.nextCursor), 'receivables cursor must move backwards').toBeLessThan(cursor ? Number(cursor) : Number.MAX_SAFE_INTEGER);
    cursor = res.nextCursor;
  }
  return { hit: null, pages: pages + 1 };
}

