// @ts-check
import { randomUUID } from 'node:crypto';
// Trial-account write check for the billing identity (plan docs/superpowers/plans/2026-12-19-billing-identity-staging-check.md,
// section 5). Opt-in: runs only when the GitHub `staging` variable STAGING_DAFTRA_WRITE_CHECK is "true". Staging's Daftra secrets
// point at the TRIAL account, which holds synthetic clients only. As the E2E accountant this spec:
//   1. prints the latest outbox row of the account linked to trial client «[CHECK] شركة اختبار الهوية» (the result of the
//      previous cycle, read by the operator after the cron ran with DAFTRA_WRITES_ENABLED on Staging);
//   2. links the trial client to a RentIT account if needed («إنشاء حساب»), previews the Daftra changes and approves a new
//      identity version for that client, which queues one outbox row.
// The Worker sends the row to Daftra only on the alert cron and only while DAFTRA_WRITES_ENABLED="true" and
// DAFTRA_WRITE_ACCOUNT_IDS names this account (Staging secrets the operator sets for the check and removes afterwards). This spec never calls Daftra itself and never touches other clients.
import { expect, test } from './staging-test.js';
import { api, awSkipReason, expectOk, requireDeployedAw, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', retries: 0 });

const enabled = process.env.STAGING_DAFTRA_WRITE_CHECK === 'true';
const skipReason = enabled ? awSkipReason('accountant') : 'STAGING_DAFTRA_WRITE_CHECK is not "true"; the trial-account write check is opt-in.';
const TRIAL_VAT = '399990000000993'; // trial client «[CHECK] شركة اختبار الهوية» (synthetic)
const TRIAL_CR = '7010000099';
const BASE_NAME = '[CHECK] شركة اختبار الهوية المعتمدة';

const identityFor = (legalName) => ({
  legalName, vatNumber: TRIAL_VAT, crNumber: TRIAL_CR,
  nationalAddress: { buildingNumber: '1234', street: 'شارع الاعتماد', district: 'حي الاختبار', city: 'الدمام', postalCode: '32234',
    additionalNumber: '5678', shortAddress: 'ABCD1234' },
});

const PDF = (label) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n`
  + `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n% synthetic identity evidence ${label}\ntrailer<</Root 1 0 R>>\n%%EOF\n`);

async function uploadEvidence(page, name) {
  const res = await page.request.post('/api/accounting/finance-files?purpose=identity_evidence', {
    headers: { 'Idempotency-Key': randomUUID() }, multipart: { file: { name, mimeType: 'application/pdf', buffer: PDF(name) } } });
  const body = await res.json().catch(() => ({}));
  expect(res.status(), JSON.stringify(body).slice(0, 300)).toBe(201);
  return body.id;
}

const LISTS = ['linked', 'suggested', 'needs_review', 'conflict', 'unmatched'];
async function findTrialClient(page) {
  for (const list of LISTS) {
    const items = (await expectOk(await api(page, 'GET', `/accounting/daftra/matches?list=${list}&limit=100`))).items || [];
    const hit = items.find((item) => (item.client || item)?.vatNumber === TRIAL_VAT);
    if (hit) return { list, item: hit, client: hit.client || hit };
  }
  return null;
}

const outboxSummary = (row) => (row ? `#${row.id} status=${row.status} lastError=${row.lastError || '-'} identityVersionId=${row.identityVersionId}` : 'none');

test.describe('Billing identity: Daftra trial-account write check (opt-in)', () => {
  test.skip(Boolean(skipReason), skipReason);

  test('accountant approves an identity for the trial client; one outbox row is queued for the cron', async ({ page }) => {
    test.setTimeout(180_000);
    await signInAs(page, 'accountant');
    await requireDeployedAw(page);

    const status = await api(page, 'GET', '/accounting/daftra/status');
    test.skip(status.status === 503, `Daftra is off on Staging (${status.body?.code}).`);
    expect(status.body.configured, 'Staging must point at the trial Daftra account').toBe(true);

    let found = await findTrialClient(page);
    test.skip(!found, 'The trial client is not in the Staging Daftra mirror.');
    if (found.list === 'unmatched') {
      const created = await api(page, 'POST', `/accounting/daftra/clients/${found.client.daftraClientId}/account`, { payload: {
        kind: 'company', legalName: found.client.businessName, vatStatus: 'registered', vatNumber: TRIAL_VAT, crNumber: TRIAL_CR,
        address: { city: 'الدمام', line: 'عنوان اختبار E2E' }, invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: 30, status: 'active' } });
      expect([200, 201], JSON.stringify(created.body)).toContain(created.status);
      found = await findTrialClient(page);
    }
    expect(found?.list, 'the trial client must be linked to one RentIT account').toBe('linked');
    const daftraClientId = Number(found.client.daftraClientId);
    const accountId = Number(found.item.account?.id || found.item.accountId);
    expect(accountId).toBeGreaterThan(0);

    const before = await expectOk(await api(page, 'GET', `/accounting/customer-accounts/${accountId}/identity`));
    expect(before.daftraConfigured).toBe(true);
    // Result of the previous cycle, for the operator's record (read after the cron with writes on).
    console.log(`[daftra-write-check] account=${accountId} client=${daftraClientId} previous outbox: ${outboxSummary((before.outbox || [])[0])}`);

    // Alternate the legal name so every run changes Daftra by exactly one known field set.
    const currentName = before.current?.legalName || '';
    const legalName = currentName === BASE_NAME ? `${BASE_NAME} 2` : BASE_NAME;
    const identity = identityFor(legalName);
    const selection = { daftraClientId, duplicateDaftraClientIds: [], sourceKeys: [] };

    const preview = await expectOk(await api(page, 'POST', `/accounting/customer-accounts/${accountId}/identity/preview`, { identity, ...selection }));
    expect(preview.fieldErrors, JSON.stringify(preview.fieldErrors)).toEqual({});
    expect(preview.daftra?.clientId).toBe(daftraClientId);
    expect(preview.daftra.changes.length, 'the approval must change the Daftra record').toBeGreaterThan(0);
    console.log(`[daftra-write-check] Daftra fields to change: ${preview.daftra.changes.map((c) => c.field || c.key).join(', ')}`);

    const approved = await expectOk(await api(page, 'POST', `/accounting/customer-accounts/${accountId}/identity/approve`, {
      identity, ...selection, previewToken: preview.daftra.previewToken, expectedVersion: before.account.version,
      evidenceFileId: await uploadEvidence(page, `trial-write-${Date.now()}.pdf`), reason: '[CHECK] trial-account write check' }));
    const row = (approved.outbox || [])[0];
    expect(row, 'approving with a Daftra client queues one outbox row').toBeTruthy();
    expect(row.identityVersionId).toBe(approved.current.id);
    expect(['queued', 'done']).toContain(row.status);
    console.log(`[daftra-write-check] approved version=${approved.current.id} legalName=${legalName}; new outbox: ${outboxSummary(row)}`);
  });
});
