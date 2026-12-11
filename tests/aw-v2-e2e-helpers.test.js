import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AW_V2_STAGING_FLAGS, awStatusOffReason, awV2Gate, leftoverAction, riyadhDatePlusDays, riyadhToday, shareText, stagingFlagsFromToml } from './aw-v2-e2e-logic.js';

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
  const approved = leftoverAction({ status: 'execution_approved' });
  assert.equal(approved.action, 'fail');
  assert.match(approved.reason, /approved execution/);
  const refunds = [{ id: 1, payer: 'company', status: 'approved', amount: '115.00' }, { id: 2, payer: 'company', status: 'executed' }];
  assert.deepEqual(leftoverAction({ status: 'cancellation_pending_refund', refunds }), { action: 'execute_refunds', refunds: [refunds[0]] });
  const contractor = leftoverAction({ status: 'cancellation_pending_refund', refunds: [{ id: 3, payer: 'contractor', status: 'approved' }] });
  assert.equal(contractor.action, 'fail');
  assert.match(contractor.reason, /refund 3 is contractor\/approved/);
  assert.equal(leftoverAction({ status: 'unknown_state' }).action, 'fail');
});
