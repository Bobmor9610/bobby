// Pure helpers for the AW v2 Staging specs: no Playwright import, no network, so node --test can cover them
// (tests/aw-v2-e2e-helpers.test.js). The Playwright side lives in tests/aw-v2-e2e-helpers.js.

export const AW_V2_STAGING_FLAGS = Object.freeze(['AW_V2_HTTP_ENABLED', 'AW_V2_WRITES_ENABLED', 'FINANCE_HTTP_ENABLED', 'FINANCE_WRITES_ENABLED']);

// Request statuses that have not reached execution: an [E2E] leftover in one of them is cleared by a full cancel.
export const AW_PRE_EXECUTION_STATUSES = Object.freeze(['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment',
  'awaiting_company_approval', 'ready_to_execute']);
export const AW_TERMINAL_STATUSES = Object.freeze(['closed', 'canceled_before_payment', 'canceled_refunded']);

// Same parsing as stagingWranglerFlags (tests/staging-auth.spec.js), but a missing flag is reported instead of thrown,
// so a spec file never fails to load.
export function stagingFlagsFromToml(tomlText, names = AW_V2_STAGING_FLAGS) {
  const section = String(tomlText || '').split(/^\[env\.staging\.vars\]\s*$/m)[1]?.split(/^\[/m)[0] || '';
  return Object.fromEntries(names.map((name) => {
    const match = section.match(new RegExp(`^${name}\\s*=\\s*"(true|false)"\\s*$`, 'm'));
    return [name, match ? match[1] === 'true' : null];
  }));
}

// Static gate (R3): no network. The AW specs run only while the Staging window is open (E2E_APP_ENABLED=true) and the
// committed [env.staging.vars] flags are all "true", i.e. the gate deployed the Worker with AW v2 on.
// E2E_AW_V2_ENABLED=false force-skips. The deployed state is then confirmed at runtime with GET /api/aw/status.
export function awV2Gate(env, tomlText) {
  if (String(env?.E2E_AW_V2_ENABLED || '') === 'false') return { run: false, reason: 'AW v2 specs force-skipped by E2E_AW_V2_ENABLED=false.' };
  if (env?.E2E_APP_ENABLED !== 'true') return { run: false, reason: 'Staging is locked (E2E_APP_ENABLED is not "true"); AW v2 specs run only in an open gate window.' };
  const flags = stagingFlagsFromToml(tomlText);
  const off = Object.entries(flags).filter(([, on]) => on !== true).map(([name, on]) => `${name}=${on === null ? 'missing' : 'false'}`);
  if (off.length) return { run: false, reason: `AW v2 is off in edge-api/wrangler.toml [env.staging.vars]: ${off.join(', ')}.` };
  return { run: true, reason: '' };
}

// Runtime confirmation: GET /api/aw/status must report HTTP and writes on for both areas.
export function awStatusOffReason(status, body) {
  if (status !== 200) return `GET /api/aw/status returned ${status}; the deployed Staging Worker does not serve AW v2.`;
  const off = ['awHttp', 'awWrites', 'financeHttp', 'financeWrites'].filter((key) => body?.[key] !== true);
  return off.length ? `Deployed Staging Worker reports AW v2 off: ${off.join(', ')}.` : '';
}

export function riyadhToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(now);
}

export function riyadhDatePlusDays(days, now = new Date()) {
  return riyadhToday(new Date(now.getTime() + days * 86_400_000));
}

// BigInt mirror of aw_share: round(total * part / whole, 2), half away from zero, for non-negative money text "123.45".
export function shareText(totalText, part, whole) {
  const match = /^(\d+)\.(\d{2})$/.exec(String(totalText));
  if (!match || !Number.isSafeInteger(part) || !Number.isSafeInteger(whole) || part < 0 || whole <= 0) {
    throw new Error(`shareText: invalid input ${totalText} ${part}/${whole}`);
  }
  const total = BigInt(match[1]) * 100n + BigInt(match[2]);
  const n = total * BigInt(part); const d = BigInt(whole);
  const q = (2n * n + d) / (2n * d);
  return `${q / 100n}.${String(q % 100n).padStart(2, '0')}`;
}

// Next cleanup step for an open [E2E] leftover (accountant view of GET /api/accounting/aw-requests/:id). Pure, so the
// decision is unit-tested; tests/aw-v2-e2e-helpers.js clearOpenRequest performs it and re-reads until 'done'.
//   done | cancel_batch | remit | cancel | return_execution | execute_refunds | fail (with reason)
export function leftoverAction(file) {
  const status = String(file?.status || '');
  if (AW_TERMINAL_STATUSES.includes(status)) return { action: 'done' };
  if (AW_PRE_EXECUTION_STATUSES.includes(status)) {
    if (file.payable?.status === 'in_batch') return { action: 'cancel_batch' };
    if (file.receipt?.status === 'recorded' && Number(file.custodyBalance) > 0) return { action: 'remit' };
    return { action: 'cancel' };
  }
  // aw_review_execution 'return' moves execution_reported back to ready_to_execute, then the cancel path applies.
  if (status === 'execution_reported') return { action: 'return_execution' };
  if (status === 'cancellation_pending_refund') {
    const pending = (file.refunds || []).filter((f) => f.status !== 'executed');
    const blocked = pending.find((f) => f.payer !== 'company' || f.status !== 'approved');
    if (blocked) return { action: 'fail', reason: `refund ${blocked.id} is ${blocked.payer}/${blocked.status}; clear it manually on /accountant/requests.` };
    return { action: 'execute_refunds', refunds: pending };
  }
  return { action: 'fail', reason: 'it reached an approved execution and is not cleared automatically. Finish it on /accountant/requests before the next run.' };
}
