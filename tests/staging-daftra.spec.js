// @ts-check
// Daftra client matching (D1) on Staging. Runs in an open gate window as the E2E accountant, against the
// trial Daftra account wired to Staging (DAFTRA_SUBDOMAIN, DAFTRA_API_KEY, DAFTRA_SYNC_ENABLED are Staging
// Worker secrets, never in wrangler.toml). The trial holds synthetic clients only, all named «اختبار ...»:
//   VAT 399999999900003 + CR 1010000001   -> no account: "create account" links it (rule created)
//   VAT 399999999900013, no CR            -> a RentIT account with that VAT and a CR links it by M2 (cr_missing)
//   VAT 399999999900023 twice (Riyadh, Jeddah) -> after Riyadh gets an account, Jeddah goes to needs_review (M3)
// Skips, without failing the gate, when Daftra is not switched on or not configured on Staging, or when the
// trial clients are absent (for example after the trial ended). Nothing here writes to Daftra.
import { expect, test } from './staging-test.js';
import { api, awSkipReason, expectOk, requireDeployedAw, signInAs } from './aw-v2-e2e-helpers.js';

test.use({ trace: 'off', video: 'off' });

const skipReason = awSkipReason('accountant');
const VAT_CREATE = '399999999900003';
const VAT_NO_CR = '399999999900013';
const VAT_GROUP = '399999999900023';
const LISTS = ['suggested', 'needs_review', 'conflict', 'unmatched', 'linked', 'missing'];

async function allLists(page) {
  const out = {};
  for (const list of LISTS) out[list] = (await expectOk(await api(page, 'GET', `/accounting/daftra/matches?list=${list}&limit=100`))).items || [];
  return out;
}
const clientOf = (item) => item.client || item;
const withVat = (items, vat) => items.filter((item) => clientOf(item)?.vatNumber === vat);

async function waitForRun(page, minRunId) {
  for (let i = 0; i < 30; i += 1) {
    const status = await expectOk(await api(page, 'GET', '/accounting/daftra/status'));
    const run = status.lastRun;
    if (run && run.id >= minRunId && run.status !== 'running') return status;
    await page.waitForTimeout(3000);
  }
  throw new Error('The Daftra pull did not finish within 90 seconds.');
}

async function pullNow(page) {
  const before = await expectOk(await api(page, 'GET', '/accounting/daftra/status'));
  const res = await api(page, 'POST', '/accounting/daftra/pull', {});
  // Too soon or already running: another run is recent enough; wait for whatever run is last.
  if (res.status === 409) return waitForRun(page, before.lastRun?.id || 0);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return waitForRun(page, Number(res.body.runId));
}

const companyPayload = (legalName, vatNumber, crNumber, city) => ({
  kind: 'company', legalName, vatStatus: 'registered', vatNumber, ...(crNumber ? { crNumber } : {}),
  address: { city, line: 'عنوان اختبار E2E' }, invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: 30, status: 'active',
});

test.describe('Daftra client matching on Staging', () => {
  test.describe.configure({ retries: 0 });
  test.skip(Boolean(skipReason), skipReason);

  test('accountant pulls the trial Daftra clients, creates and links accounts, and sees the VAT group for review', async ({ page }) => {
    test.setTimeout(240_000);
    await signInAs(page, 'accountant');
    await requireDeployedAw(page);

    const status = await api(page, 'GET', '/accounting/daftra/status');
    test.skip(status.status === 503, `Daftra is off on Staging (${status.body?.code}).`);
    expect(status.status, JSON.stringify(status.body)).toBe(200);
    test.skip(status.body.configured !== true, 'The Daftra connection is not configured on Staging.');

    // The mirror comes from the scheduled 6-hourly pull; one manual pull below then re-runs the matching
    // (a second manual pull within 5 minutes is refused by design, DAFTRA_PULL_TOO_SOON).
    test.skip(!status.body.lastCompleteAt, 'No complete Daftra pull on Staging yet.');
    let lists = await allLists(page);
    const known = (vat) => LISTS.some((list) => withVat(lists[list], vat).length > 0);
    test.skip(![VAT_CREATE, VAT_NO_CR, VAT_GROUP].every(known), 'The synthetic trial clients are not in the Daftra mirror.');

    // 1. «إنشاء حساب» for the companies that have no account yet. Already linked on a later run: nothing to do.
    for (const [vat, cr, city] of [[VAT_CREATE, '1010000001', 'الرياض'], [VAT_GROUP, '1010000003', 'الرياض']]) {
      const candidates = withVat(lists.unmatched, vat).filter((c) => vat !== VAT_GROUP || c.crNumber === cr);
      for (const client of candidates) {
        const created = await api(page, 'POST', `/accounting/daftra/clients/${client.daftraClientId}/account`,
          { payload: companyPayload(client.businessName, vat, cr, city) });
        expect([200, 201], JSON.stringify(created.body)).toContain(created.status);
      }
    }

    // 2. A RentIT account with the same VAT and a CR for the Daftra company that has none: M2 links it.
    const existing = await expectOk(await api(page, 'GET', `/accounting/customer-accounts?q=${VAT_NO_CR}`));
    if (!(existing.items || []).some((a) => a.vatNumber === VAT_NO_CR)) {
      await expectOk(await api(page, 'POST', '/accounting/customer-accounts', { payload: companyPayload('اختبار مؤسسة النخبة E2E', VAT_NO_CR, '1010000002', 'الدمام') }), 201);
    }

    // 3. One manual pull: the mirror is refreshed and the matching runs.
    const pulled = await pullNow(page);
    expect(pulled.lastRun.status, JSON.stringify(pulled.lastRun)).toBe('complete');
    lists = await allLists(page);

    const createdLinks = withVat(lists.linked, VAT_CREATE);
    expect(createdLinks.length, JSON.stringify(lists.linked.map((l) => l.matchRule))).toBe(1);
    expect(createdLinks[0].account?.vatNumber).toBe(VAT_CREATE);

    const m2 = withVat(lists.linked, VAT_NO_CR);
    expect(m2.length, 'the VAT-only Daftra company links to the account with the same VAT').toBe(1);
    expect(['M2', 'created']).toContain(m2[0].matchRule);
    if (m2[0].matchRule === 'M2') expect(m2[0].crMissing).toBe(true);

    // The Riyadh client is linked; its Jeddah twin shares the VAT and must wait for the accountant.
    expect(withVat(lists.linked, VAT_GROUP).some((l) => clientOf(l).crNumber === '1010000003')).toBe(true);
    const jeddah = [...lists.needs_review, ...lists.linked, ...lists.suggested].filter((l) => clientOf(l)?.vatNumber === VAT_GROUP && clientOf(l).crNumber === '1010000004');
    expect(jeddah.length, JSON.stringify(lists.needs_review.map((l) => clientOf(l)?.vatNumber))).toBeGreaterThan(0);
    expect(jeddah.some((l) => l.status === 'needs_review' && l.matchRule === 'M3')).toBe(true);

    // Individuals never appear as unmatched companies.
    expect(lists.unmatched.every((c) => Number(c.type) === 3)).toBe(true);

    // 4. The screen renders the lists for the accountant.
    await page.goto('/accountant/daftra-clients');
    await expect(page.locator('[data-screen="daftra-clients"]')).toBeVisible();
    await expect(page.getByRole('tablist', { name: 'قوائم المطابقة' })).toBeVisible();
    await page.locator('[data-tab="needs_review"]').click();
    await expect(page.locator('[data-item^="l-"]').first()).toBeVisible();
  });
});
