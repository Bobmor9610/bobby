import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AW_V2_STAGING_FLAGS, awStatusFailure, awStatusOffReason, awV2Gate, centsText, finishPlan, leftoverAction, riyadhDatePlusDays, riyadhToday, shareText, stagingFlagsFromToml, toCents } from './aw-v2-e2e-logic.js';

const toml = (values) => [
  '[vars]',
  ...AW_V2_STAGING_FLAGS.map((name) => `${name} = "false"`),
  '',
  '[env.staging.vars]',
  ...AW_V2_STAGING_FLAGS.filter((name) => values[name] !== undefined).map((name) => `${name} = "${values[name]}"`),
  '',
  '[env.staging.triggers]',
  'crons = ["2-59/10 * * * *"]',
].join('\n');
const allOn = Object.fromEntries(AW_V2_STAGING_FLAGS.map((name) => [name, 'true']));

test('shareText mirrors aw_share with BigInt half-up rounding', () => {
  assert.equal(shareText('1035.00', 3, 10), '310.50');
  assert.equal(shareText('1150.00', 3, 10), '345.00');
  assert.equal(shareText('115.00', 1, 1), '115.00');
  assert.equal(shareText('0.05', 1, 2), '0.03'); // 2.5 cents rounds up
  assert.equal(shareText('0.01', 1, 3), '0.00');
  assert.equal(shareText('100.00', 0, 7), '0.00');
  assert.equal(shareText('99999999.99', 1, 3), '33333333.33');
  assert.equal(shareText('10.00', 2, 3), '6.67');
  assert.throws(() => shareText('10.0', 1, 2), /invalid input/);
  assert.throws(() => shareText('10.00', 1, 0), /invalid input/);
});

test('riyadhToday is a YYYY-MM-DD date in Asia/Riyadh (UTC+3)', () => {
  assert.match(riyadhToday(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(riyadhToday(new Date('2026-12-10T20:59:59Z')), '2026-12-10');
  assert.equal(riyadhToday(new Date('2026-12-10T21:00:00Z')), '2026-12-11');
  assert.equal(riyadhDatePlusDays(30, new Date('2026-12-10T21:00:00Z')), '2027-01-10');
});

test('stagingFlagsFromToml reads only [env.staging.vars] and reports missing flags as null', () => {
  assert.deepEqual(stagingFlagsFromToml(toml(allOn)), Object.fromEntries(AW_V2_STAGING_FLAGS.map((n) => [n, true])));
  const partial = stagingFlagsFromToml(toml({ AW_V2_HTTP_ENABLED: 'true', AW_V2_WRITES_ENABLED: 'false' }));
  assert.equal(partial.AW_V2_HTTP_ENABLED, true);
  assert.equal(partial.AW_V2_WRITES_ENABLED, false);
  assert.equal(partial.FINANCE_HTTP_ENABLED, null);
  assert.deepEqual(Object.values(stagingFlagsFromToml('')), [null, null, null, null]);
});

test('awV2Gate runs only with an open window and all four Staging flags on', () => {
  assert.deepEqual(awV2Gate({ E2E_APP_ENABLED: 'true' }, toml(allOn)), { run: true, reason: '' });
  const locked = awV2Gate({}, toml(allOn));
  assert.equal(locked.run, false);
  assert.match(locked.reason, /E2E_APP_ENABLED/);
  assert.equal(awV2Gate({ E2E_APP_ENABLED: 'false' }, toml(allOn)).run, false);
  const off = awV2Gate({ E2E_APP_ENABLED: 'true' }, toml({ ...allOn, FINANCE_WRITES_ENABLED: 'false' }));
  assert.equal(off.run, false);
  assert.match(off.reason, /FINANCE_WRITES_ENABLED=false/);
  assert.match(awV2Gate({ E2E_APP_ENABLED: 'true' }, toml({ AW_V2_HTTP_ENABLED: 'true' })).reason, /FINANCE_HTTP_ENABLED=missing/);
  const forced = awV2Gate({ E2E_APP_ENABLED: 'true', E2E_AW_V2_ENABLED: 'false' }, toml(allOn));
  assert.equal(forced.run, false);
  assert.match(forced.reason, /force-skipped/);
  // E2E_AW_V2_ENABLED=true is not a way around the committed flags.
  assert.equal(awV2Gate({ E2E_APP_ENABLED: 'true', E2E_AW_V2_ENABLED: 'true' }, toml({ ...allOn, AW_V2_HTTP_ENABLED: 'false' })).run, false);
});

test('awV2Gate on the committed wrangler.toml matches its Staging flags', () => {
  const committed = readFileSync(new URL('../edge-api/wrangler.toml', import.meta.url), 'utf8');
  const flags = stagingFlagsFromToml(committed);
  for (const name of AW_V2_STAGING_FLAGS) assert.notEqual(flags[name], null, `${name} must be declared in [env.staging.vars]`);
  const allTrue = Object.values(flags).every(Boolean);
  assert.equal(awV2Gate({ E2E_APP_ENABLED: 'true' }, committed).run, allTrue);
  assert.equal(awV2Gate({}, committed).run, false);
});

test('awStatusOffReason requires HTTP and writes on for both areas', () => {
  const on = { awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, isSystemOwner: false };
  assert.equal(awStatusOffReason(200, on), '');
  assert.match(awStatusOffReason(200, { ...on, awWrites: false }), /awWrites/);
  assert.match(awStatusOffReason(200, { ...on, financeHttp: false, financeWrites: false }), /financeHttp, financeWrites/);
  assert.match(awStatusOffReason(503, on), /returned 503/);
  assert.match(awStatusOffReason(200, {}), /awHttp/);
});

// A refused status route must fail the spec: a skip would report it green without running it.
test('awStatusFailure treats every 4xx of the status route as a failure, not a reason to skip', () => {
  for (const status of [400, 401, 403, 404, 429]) assert.match(awStatusFailure(status, { code: 'AW_ACTOR_INVALID' }), new RegExp(`returned ${status}.*AW_ACTOR_INVALID`));
  for (const status of [200, 500, 503]) assert.equal(awStatusFailure(status, {}), '');
});

test('leftoverAction picks the next cleanup step for an open [E2E] request', () => {
  for (const status of ['closed', 'canceled_before_payment', 'canceled_refunded']) assert.equal(leftoverAction({ status }).action, 'done');
  for (const status of ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'ready_to_execute']) {
    assert.equal(leftoverAction({ status }).action, 'cancel');
  }
  assert.equal(leftoverAction({ status: 'ready_to_execute', payable: { status: 'in_batch' }, receipt: { status: 'verified' } }).action, 'cancel_batch');
  assert.equal(leftoverAction({ status: 'ready_to_execute', receipt: { status: 'recorded' }, custodyBalance: '115.00' }).action, 'remit');
  assert.equal(leftoverAction({ status: 'ready_to_execute', receipt: { status: 'recorded' }, custodyBalance: '0.00' }).action, 'cancel');
  assert.equal(leftoverAction({ status: 'ready_to_execute', receipt: { status: 'verified' }, payable: { status: 'paid' } }).action, 'cancel');
  assert.equal(leftoverAction({ status: 'execution_reported' }).action, 'return_execution');
  // execution_approved goes to finishPlan (R12); a bare file lacks what finishing needs, so it fails loudly.
  const approved = leftoverAction({ status: 'execution_approved' });
  assert.equal(approved.action, 'fail');
  assert.match(approved.reason, /\[E2E\] fixture/);
  const refunds = [{ id: 1, payer: 'company', status: 'approved', amount: '115.00' }, { id: 2, payer: 'company', status: 'executed' }];
  assert.deepEqual(leftoverAction({ status: 'cancellation_pending_refund', refunds }), { action: 'execute_refunds', refunds: [refunds[0]] });
  const contractor = leftoverAction({ status: 'cancellation_pending_refund', refunds: [{ id: 3, payer: 'contractor', status: 'approved' }] });
  assert.equal(contractor.action, 'fail');
  assert.match(contractor.reason, /refund 3 is contractor\/approved/);
  assert.equal(leftoverAction({ status: 'unknown_state' }).action, 'fail');
});

// Request-file shapes at execution_approved (accountant view of aw_read_request), one per family history.
const site = (family) => ({ customerName: `[E2E] AW v2 ${family}` });
const companyFile = (over = {}) => ({ id: 2, status: 'execution_approved', version: 9, buyerKind: 'company', executionSite: site('company'),
  finalGrossTotal: '805.00', customerAccount: { id: 7, legalName: '[E2E] co' }, customerAccountId: 7, receipt: null, refunds: [],
  externalInvoices: [], corrections: [], custodyBalance: '0.00', ...over });
const individualFile = (over = {}) => ({ id: 1, status: 'execution_approved', version: 6, buyerKind: 'individual', executionSite: site('individual'),
  finalGrossTotal: '115.00', contractorTechnicianId: 44, receipt: { id: 3, method: 'contractor_collected', amount: '115.00', status: 'verified' },
  refunds: [], externalInvoices: [], corrections: [], custodyBalance: '0.00', ...over });
const discountRefund = { id: 11, scope: 'partial', payer: 'company', status: 'approved', amount: '310.50', version: 1 };
const discountFile = (over = {}) => individualFile({ id: 5, executionSite: site('discount'), finalGrossTotal: '724.50',
  receipt: { id: 4, method: 'contractor_collected', amount: '1035.00', status: 'verified' }, refunds: [discountRefund], ...over });
const kinds = (plan) => plan.steps.map((s) => s.kind);

test('toCents/centsText round-trip money text without floats', () => {
  assert.equal(toCents('805.00'), 80500);
  assert.equal(toCents('0.05'), 5);
  assert.equal(toCents('1.5'), null);
  assert.equal(toCents(undefined), null);
  assert.equal(centsText(72450), '724.50');
  assert.equal(centsText(5), '0.05');
});

test('finishPlan company: invoice if missing, settle the open due with a receipt + allocation, close', () => {
  // The broken run: invoice not yet recorded.
  const fresh = finishPlan(companyFile());
  assert.equal(fresh.action, 'finish');
  assert.deepEqual(kinds(fresh), ['record_invoice', 'settle_invoice', 'close']);
  assert.equal(fresh.steps[0].grossAmount, '805.00');
  assert.deepEqual({ ...fresh.steps[1], note: undefined }, { kind: 'settle_invoice', amount: '805.00', customerAccountId: 7, invoiceId: null, note: undefined });
  // AWR-2026-000002: invoice recorded, allocation failed -> due is the whole gross.
  const invoiced = finishPlan(companyFile({ externalInvoices: [{ id: 31, kind: 'invoice', grossAmount: '805.00', due: '805.00' }] }));
  assert.deepEqual(kinds(invoiced), ['settle_invoice', 'close']);
  assert.equal(invoiced.steps[0].invoiceId, 31);
  assert.equal(invoiced.steps[0].amount, '805.00');
  // Partly allocated: settle exactly the remaining due from the file.
  const partly = finishPlan(companyFile({ externalInvoices: [{ id: 31, kind: 'invoice', grossAmount: '805.00', due: '105.00' }] }));
  assert.equal(partly.steps[0].amount, '105.00');
  // Paid: close only.
  assert.deepEqual(kinds(finishPlan(companyFile({ externalInvoices: [{ id: 31, kind: 'invoice', grossAmount: '805.00', due: '0.00' }] }))), ['close']);
  // Account id from the snapshot field when customerAccount is absent.
  assert.equal(finishPlan(companyFile({ customerAccount: null })).steps[1].customerAccountId, 7);
});

test('finishPlan company fails loudly when the file lacks what finishing needs', () => {
  assert.match(finishPlan(companyFile({ customerAccount: null, customerAccountId: null })).reason, /customerAccount\.id is missing/);
  assert.match(finishPlan(companyFile({ externalInvoices: [{ id: 31, kind: 'invoice', grossAmount: '805.00' }] })).reason, /invoice 31 has no due amount/);
  assert.match(finishPlan(companyFile({ externalInvoices: undefined })).reason, /externalInvoices is missing/);
  assert.match(finishPlan(companyFile({ finalGrossTotal: null })).reason, /finalGrossTotal is missing/);
  assert.match(finishPlan(companyFile({ finalGrossTotal: '0.00' })).reason, /zero supply/);
  assert.match(finishPlan(companyFile({ corrections: [{ id: 1 }] })).reason, /quantity corrections/);
  assert.match(finishPlan(companyFile({ refunds: [discountRefund] })).reason, /company request has 1 refund/);
  // An invoice for a different amount would never close: refuse before any write.
  assert.match(finishPlan(companyFile({ externalInvoices: [{ id: 31, kind: 'invoice', grossAmount: '1150.00', due: '1150.00' }] })).reason,
    /net to 1150\.00 but finalGrossTotal is 805\.00/);
});

test('finishPlan individual: remit if still in custody, invoice from the receipt, close', () => {
  // Remittance already matched (receipt verified), no invoice yet.
  const matched = finishPlan(individualFile());
  assert.deepEqual(kinds(matched), ['record_invoice', 'close']);
  assert.equal(matched.steps[0].grossAmount, '115.00');
  // Prepaid by direct transfer (verified receipt) with the invoice already recorded.
  const prepaid = individualFile({ receipt: { id: 3, method: 'direct_transfer', amount: '115.00', status: 'verified' },
    externalInvoices: [{ id: 40, kind: 'invoice', grossAmount: '115.00', due: '0.00' }] });
  assert.deepEqual(kinds(finishPlan(prepaid)), ['close']);
  // Remittance not matched yet: remit the custody balance from the file first.
  const unremitted = finishPlan(individualFile({ receipt: { id: 3, method: 'contractor_collected', amount: '115.00', status: 'recorded' }, custodyBalance: '115.00' }));
  assert.deepEqual(kinds(unremitted), ['remit', 'record_invoice', 'close']);
  assert.deepEqual({ ...unremitted.steps[0], note: undefined }, { kind: 'remit', amount: '115.00', contractorTechnicianId: 44, note: undefined });
});

test('finishPlan discount: credit note and refund only while still pending', () => {
  const none = finishPlan(discountFile());
  assert.deepEqual(kinds(none), ['record_invoice', 'credit_note', 'execute_refund', 'close']);
  assert.equal(none.steps[0].grossAmount, '1035.00');
  assert.deepEqual({ ...none.steps[1], note: undefined }, { kind: 'credit_note', refundId: 11, grossAmount: '310.50', originalInvoiceId: null, note: undefined });
  assert.equal(none.steps[2].refund, discountRefund);
  const invoice = { id: 50, kind: 'invoice', grossAmount: '1035.00', due: '0.00' };
  const invoiced = finishPlan(discountFile({ externalInvoices: [invoice] }));
  assert.deepEqual(kinds(invoiced), ['credit_note', 'execute_refund', 'close']);
  assert.equal(invoiced.steps[0].originalInvoiceId, 50);
  const noted = [invoice, { id: 51, kind: 'credit_note', grossAmount: '310.50', refundId: 11, originalInvoiceId: 50 }];
  assert.deepEqual(kinds(finishPlan(discountFile({ externalInvoices: noted }))), ['execute_refund', 'close']);
  const refunded = discountFile({ externalInvoices: noted, refunds: [{ ...discountRefund, status: 'executed' }] });
  assert.deepEqual(kinds(finishPlan(refunded)), ['close']);
  // Refund executed but its credit note missing: record the credit note only.
  assert.deepEqual(kinds(finishPlan(discountFile({ externalInvoices: [invoice], refunds: [{ ...discountRefund, status: 'executed' }] }))), ['credit_note', 'close']);
});

test('finishPlan individual fails loudly when the file lacks what finishing needs', () => {
  assert.match(finishPlan(individualFile({ receipt: null })).reason, /receipt is missing/);
  assert.match(finishPlan(individualFile({ receipt: { id: 3, method: 'contractor_collected', amount: '115.00', status: 'recorded' }, custodyBalance: '0.00' })).reason,
    /receipt 3 is recorded .* nothing to remit/);
  assert.match(finishPlan(individualFile({ receipt: { id: 3, method: 'contractor_collected', status: 'verified' } })).reason, /receipt 3 has no amount/);
  assert.match(finishPlan(discountFile({ refunds: [{ ...discountRefund, payer: 'contractor' }] })).reason, /refund 11 is contractor\/approved/);
  assert.match(finishPlan(discountFile({ refunds: [{ ...discountRefund, scope: 'credit_balance' }] })).reason, /scope credit_balance/);
  assert.match(finishPlan(discountFile({ refunds: [{ ...discountRefund, amount: undefined }] })).reason, /refund 11 has no amount/);
  assert.match(finishPlan(discountFile({ refunds: undefined })).reason, /refunds is missing/);
  // Collected 1035.00 with no refund recorded: the references can never net to 724.50.
  assert.match(finishPlan(discountFile({ refunds: [] })).reason, /net to 1035\.00 but finalGrossTotal is 724\.50/);
});

test('finishPlan touches only [E2E] requests at execution_approved', () => {
  assert.match(finishPlan(individualFile({ executionSite: { customerName: 'Real customer' } })).reason, /not an \[E2E\] fixture/);
  assert.match(finishPlan(individualFile({ executionSite: null })).reason, /not an \[E2E\] fixture/);
  assert.match(finishPlan(individualFile({ status: 'closed' })).reason, /expects execution_approved/);
  assert.match(finishPlan(individualFile({ buyerKind: 'government' })).reason, /buyerKind government/);
  assert.deepEqual(leftoverAction(companyFile()), finishPlan(companyFile()));
});
