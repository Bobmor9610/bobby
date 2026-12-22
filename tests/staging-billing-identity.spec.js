// @ts-check
import { randomUUID } from 'node:crypto';
// Billing identity of a company account (PR #190 SQL + Worker, PR #191 screens) on Staging: plan
// docs/superpowers/plans/2026-12-19-billing-identity-staging-check.md, sections 2-4. Runs in an open gate window as the
// E2E accountant with DAFTRA_WRITES_ENABLED absent. It never selects a Daftra client («RentIT فقط»), so it queues no outbox row
// and writes nothing to Daftra. Data is synthetic: one «[CHECK] شركة تجريبية» account found by its VAT on every run, one new
// approved version per run (assertions are relative). Skips, without failing the gate, when the accountant credentials or
// finance writes are absent, or when the identity routes are not deployed (404/503).
import { expect, test } from './staging-test.js';
import { api, awSkipReason, expectOk, requireDeployedAw, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const skipReason = awSkipReason('accountant');
const NAME = '[CHECK] شركة تجريبية';
const VAT = '300000000701003'; // ^3[0-9]{13}3$, fake
const CR = '7010000001';
const IDENTITY = Object.freeze({
  legalName: NAME, vatNumber: VAT, crNumber: CR,
  'nationalAddress.buildingNumber': '1234', 'nationalAddress.street': 'شارع الاختبار', 'nationalAddress.district': 'حي الاختبار',
  'nationalAddress.city': 'الرياض', 'nationalAddress.postalCode': '12345', 'nationalAddress.additionalNumber': '5678',
});
const API_IDENTITY = Object.freeze({
  legalName: NAME, vatNumber: VAT, crNumber: CR,
  nationalAddress: { buildingNumber: '1234', street: 'شارع الاختبار', district: 'حي الاختبار', city: 'الرياض', postalCode: '12345', additionalNumber: '5678' },
});
const CONFLICT_TEXT = 'تغيّر الطلب. أُعيد تحميله؛ راجع ثم أعد المحاولة.'; // frontend/src/utils/awV2.js AW_VERSION_CONFLICT

const PDF = (label) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n`
  + `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n% synthetic identity evidence ${label}\ntrailer<</Root 1 0 R>>\n%%EOF\n`);

let accountId = null;
const read = async (page) => expectOk(await api(page, 'GET', `/accounting/customer-accounts/${accountId}/identity`));

async function uploadEvidence(page, name) {
  const res = await page.request.post('/api/accounting/finance-files?purpose=identity_evidence', {
    headers: { 'Idempotency-Key': randomUUID() }, multipart: { file: { name, mimeType: 'application/pdf', buffer: PDF(name) } } });
  const body = await res.json().catch(() => ({}));
  expect(res.status(), JSON.stringify(body).slice(0, 300)).toBe(201);
  return body.id;
}

// Finds the synthetic account by its VAT (idempotent across gate runs) or creates it, then proves the identity routes answer.
async function ensureAccount(page) {
  await signInAs(page, 'accountant');
  await requireDeployedAw(page);
  const found = await api(page, 'GET', `/accounting/customer-accounts?q=${VAT}`);
  test.skip([404, 503].includes(found.status), `Customer accounts are not available on Staging (${found.status}).`);
  let account = ((await expectOk(found)).items || []).find((a) => a.vatNumber === VAT);
  if (!account) {
    const created = await api(page, 'POST', '/accounting/customer-accounts', { payload: { kind: 'company', legalName: NAME, vatStatus: 'registered', vatNumber: VAT,
      crNumber: CR, address: { city: 'الرياض', line: 'عنوان اختبار E2E' }, invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: 30, status: 'active' } });
    test.skip([404, 503].includes(created.status), `Finance writes are off on Staging (${created.status} ${created.body?.code || ''}).`);
    account = await expectOk(created, 201);
  }
  accountId = account.id;
  const identity = await api(page, 'GET', `/accounting/customer-accounts/${accountId}/identity`);
  test.skip([404, 503].includes(identity.status), `The billing identity routes are not deployed on Staging (${identity.status} ${identity.body?.code || ''}).`);
  await expectOk(identity);
}

async function openCard(page) {
  await page.goto('/accountant/customers');
  await page.locator('input[name="search"]').fill(VAT);
  await page.locator('[data-action="search"]').click();
  await page.locator(`[data-account="${accountId}"]`).click();
  const card = page.locator('[data-identity-card]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-identity-row="vatNumber"]')).toBeVisible();
  return card;
}

async function fillIdentity(card, overrides = {}) {
  for (const [key, value] of Object.entries({ ...IDENTITY, ...overrides })) await card.locator(`[data-identity-row="${key}"] [data-manual]`).fill(value);
  // RentIT only: never pick a Daftra record, so no outbox row is queued.
  const none = card.locator('[data-daftra-none]');
  if (await none.count()) await none.click();
}

test.describe('Billing identity on Staging (writes off)', () => {
  test.skip(Boolean(skipReason), skipReason);

  test('accountant approves the identity of a synthetic company in the UI; no Daftra write is queued', async ({ page }) => {
    test.setTimeout(180_000);
    await ensureAccount(page);
    const before = await read(page);
    const prevVersions = (before.history || []).map((h) => h.versionNo);
    const prevOutbox = (before.outbox || []).length;
    const fileName = `check-identity-${Date.now()}.pdf`;

    const card = await openCard(page);
    await fillIdentity(card);
    await expect(card.locator('[data-action="identity-preview"]')).toBeEnabled();
    await card.locator('[data-action="identity-preview"]').click();
    await expect(card.locator('[data-identity-preview]')).toBeVisible();
    await expect(card.locator('[data-daftra-preview]')).toHaveCount(0);
    await card.locator('[data-evidence]').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: PDF(fileName) });
    await card.locator('[data-reason]').fill('[CHECK] اعتماد هوية تجريبية');
    await expect(card.locator('[data-action="identity-approve"]')).toBeEnabled();
    await card.locator('[data-action="identity-approve"]').click();

    await expect(page.locator(`[data-account="${accountId}"] [data-identity-badge="approved"]`)).toBeVisible({ timeout: 30_000 });
    await expect(card.locator('[data-identity-history] li').first()).toContainText(fileName, { timeout: 30_000 });

    const after = await read(page);
    expect(after.state).toBe('approved');
    expect(after.history[0].evidenceFileName).toBe(fileName);
    expect(after.history[0].versionNo, 'a new version, numbers only grow').toBeGreaterThan(Math.max(0, ...prevVersions));
    expect(after.history[0].daftraClientId ?? null, 'RentIT only').toBeNull();
    expect(after.current.id).toBe(after.history[0].id);
    expect(after.account.identityVersionId).toBe(after.current.id);
    expect((after.outbox || []).length, 'no Daftra outbox row without a selected Daftra client').toBe(prevOutbox);
    // Earlier versions are immutable: each is still there, unchanged.
    for (const old of before.history || []) expect(after.history.find((h) => h.id === old.id)).toEqual(old);
  });

  test('refusals: invalid VAT disables Preview; a 2-character reason disables Approve', async ({ page }) => {
    test.setTimeout(120_000);
    test.skip(!accountId, 'No synthetic account from the previous test.');
    await signInAs(page, 'accountant');
    const card = await openCard(page);
    await fillIdentity(card);
    const vatRow = card.locator('[data-identity-row="vatNumber"]');
    await vatRow.locator('[data-manual]').fill('12345');
    await expect(vatRow).toHaveAttribute('data-state', 'invalid');
    await expect(card.locator('[data-action="identity-preview"]')).toBeDisabled();
    await vatRow.locator('[data-manual]').fill(VAT);
    await expect(vatRow).not.toHaveAttribute('data-state', 'invalid');
    await expect(card.locator('[data-action="identity-preview"]')).toBeEnabled();

    await card.locator('[data-action="identity-preview"]').click();
    await expect(card.locator('[data-identity-preview]')).toBeVisible();
    await card.locator('[data-evidence]').setInputFiles({ name: 'check-refusal.pdf', mimeType: 'application/pdf', buffer: PDF('refusal') });
    await card.locator('[data-reason]').fill('ab');
    await expect(card.locator('[data-action="identity-approve"]')).toBeDisabled();
    await card.locator('[data-reason]').fill('abc');
    await expect(card.locator('[data-action="identity-approve"]')).toBeEnabled(); // not clicked: no write
  });

  test('a stale expectedVersion is refused with AW_VERSION_CONFLICT, by the API and in the UI', async ({ page }) => {
    test.setTimeout(180_000);
    test.skip(!accountId, 'No synthetic account from the previous tests.');
    await signInAs(page, 'accountant');
    const current = await read(page);
    const approveBody = async (expectedVersion, tag) => ({ identity: API_IDENTITY, daftraClientId: null, duplicateDaftraClientIds: [], sourceKeys: [],
      evidenceFileId: await uploadEvidence(page, `check-${tag}-${Date.now()}.pdf`), reason: `[CHECK] ${tag}`, expectedVersion });

    const stale = await api(page, 'POST', `/accounting/customer-accounts/${accountId}/identity/approve`, await approveBody(current.account.version + 1, 'stale'));
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(stale.body.code).toBe('AW_VERSION_CONFLICT');
    expect((await read(page)).history.length, 'the refused approval wrote nothing').toBe(current.history.length);

    // A second session approves while this card still holds the old version.
    const card = await openCard(page);
    await fillIdentity(card);
    await card.locator('[data-action="identity-preview"]').click();
    await expect(card.locator('[data-identity-preview]')).toBeVisible();
    await card.locator('[data-evidence]').setInputFiles({ name: 'check-conflict.pdf', mimeType: 'application/pdf', buffer: PDF('conflict') });
    await card.locator('[data-reason]').fill('[CHECK] تعارض');
    const other = await api(page, 'POST', `/accounting/customer-accounts/${accountId}/identity/approve`, await approveBody((await read(page)).account.version, 'other-session'));
    await expectOk(other);
    await card.locator('[data-action="identity-approve"]').click();
    await expect(card.locator('[role="alert"]')).toContainText(CONFLICT_TEXT, { timeout: 20_000 });
  });

  // Section 4 needs an issued installation claim statement for the synthetic account. That requires a completed installation
  // order, a claim and an entity source owned by this account, and the seed has none; building them would add installation
  // fixtures (and risk touching real claim data). What is asserted above instead: the account points at the approved version
  // (identityVersionId), and earlier versions stay immutable after a newer one is approved. The statement snapshot itself
  // (cust_statement_buyer) is covered by the SQL migration tests and the ClaimStatement component tests.
  test.skip('claim statement keeps the buyer of the version it was issued with', () => {});
});
