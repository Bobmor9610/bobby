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

// A 4xx from the status route is a broken spec (a role that may not read it) or a broken deployment, never a
// reason to skip: a skipped spec shows green in the gate without having run.
export function awStatusFailure(status, body) {
  return status >= 400 && status < 500 ? `GET /api/aw/status returned ${status} ${body?.code || ''}`.trim() : '';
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
//   done | cancel_batch | remit | cancel | return_execution | execute_refunds | finish (steps, see finishPlan) | fail (with reason)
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
  if (status === 'execution_approved') return finishPlan(file);
  return { action: 'fail', reason: `status ${status || '(missing)'} is not cleared automatically. Finish it on /accountant/requests before the next run.` };
}

// Money text "123.45" -> integer halalas; null when absent or malformed (never guessed).
export function toCents(text) {
  const match = /^(\d+)\.(\d{2})$/.exec(String(text ?? ''));
  return match ? Number(match[1]) * 100 + Number(match[2]) : null;
}

export function centsText(cents) {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

// Ruling R12: an [E2E] leftover at execution_approved is finished, not failed, through the same API calls each family's
// final test uses. Pure: returns every remaining step in order, computed only from the accountant view of
// GET /api/accounting/aw-requests/:id (aw_read_request). The executor performs steps[0] and re-reads, so a step that
// needs an id created by an earlier step (invoiceId/originalInvoiceId null) is never executed from a stale plan.
//   company:    [record_invoice finalGross] -> [settle_invoice: customer_receipt bank line + allocation of the open due] -> close
//   individual: [remit custodyBalance] -> [record_invoice receipt.amount] -> [credit_note per refund] -> [execute_refund] -> close
// Any shape whose finish would need an amount or party the file does not carry fails with a reason naming it.
export function finishPlan(file) {
  const fail = (reason) => ({ action: 'fail', reason });
  if (String(file?.status || '') !== 'execution_approved') return fail(`finishPlan expects execution_approved, got ${file?.status || '(missing)'}.`);
  if (!String(file.executionSite?.customerName || '').startsWith('[E2E]')) {
    return fail('executionSite.customerName is not an [E2E] fixture; only [E2E] requests are finished automatically.');
  }
  const finalGross = toCents(file.finalGrossTotal);
  if (finalGross === null) return fail('finalGrossTotal is missing from the request file; the invoice amount cannot be derived.');
  if (finalGross === 0) return fail('finalGrossTotal is 0.00 (zero supply), which no AW v2 spec produces; finish it on /accountant/requests.');
  if (!Array.isArray(file.externalInvoices)) return fail('externalInvoices is missing from the request file; recorded invoices cannot be checked.');
  if (!Array.isArray(file.refunds)) return fail('refunds is missing from the request file; pending refunds cannot be checked.');
  const invoice = file.externalInvoices.find((i) => i.kind === 'invoice') || null;
  const creditNotes = file.externalInvoices.filter((i) => i.kind === 'credit_note');
  let invoiceGross;
  if (invoice) {
    invoiceGross = toCents(invoice.grossAmount);
    if (invoiceGross === null) return fail(`external invoice ${invoice.id} has no grossAmount in the request file.`);
  }
  const steps = [];
  const newCreditNotes = [];

  if (file.buyerKind === 'company') {
    if (file.refunds.length) return fail(`company request has ${file.refunds.length} refund(s), which no AW v2 company spec produces; finish it on /accountant/requests.`);
    if ((file.corrections || []).length) return fail('company request has quantity corrections, which no AW v2 company spec produces; finish it on /accountant/requests.');
    const customerAccountId = file.customerAccount?.id ?? file.customerAccountId ?? null;
    if (customerAccountId === null) return fail('customerAccount.id is missing from the request file; the customer_receipt bank line has no account.');
    let due;
    if (!invoice) {
      invoiceGross = finalGross;
      due = finalGross; // a just-recorded invoice has no allocations yet
      steps.push({ kind: 'record_invoice', grossAmount: centsText(finalGross), note: `record external invoice ${centsText(finalGross)}` });
    } else {
      due = toCents(invoice.due);
      if (due === null) return fail(`external invoice ${invoice.id} has no due amount in the request file; the open due cannot be settled.`);
    }
    if (due > 0) {
      steps.push({ kind: 'settle_invoice', amount: centsText(due), customerAccountId, invoiceId: invoice ? invoice.id : null,
        note: `customer_receipt bank line ${centsText(due)} allocated to the invoice` });
    }
  } else if (file.buyerKind === 'individual') {
    const receipt = file.receipt;
    if (!receipt) return fail('receipt is missing from the request file; an individual request cannot be invoiced without a recorded receipt.');
    const pending = file.refunds.filter((f) => f.status !== 'executed');
    const blocked = pending.find((f) => f.payer !== 'company' || f.status !== 'approved');
    if (blocked) return fail(`refund ${blocked.id} is ${blocked.payer}/${blocked.status}; clear it manually on /accountant/requests.`);
    const noScope = file.refunds.find((f) => f.scope !== 'full' && f.scope !== 'partial');
    if (noScope) return fail(`refund ${noScope.id} has scope ${noScope.scope || '(missing)'}, which takes no credit note; finish it on /accountant/requests.`);
    if (receipt.status === 'recorded') {
      const custody = toCents(file.custodyBalance);
      if (receipt.method !== 'contractor_collected' || custody === null || custody <= 0) {
        return fail(`receipt ${receipt.id} is recorded (${receipt.method || 'method missing'}) with custodyBalance ${file.custodyBalance ?? '(missing)'}; nothing to remit to verify it.`);
      }
      steps.push({ kind: 'remit', amount: centsText(custody), contractorTechnicianId: file.contractorTechnicianId,
        note: `contractor remittance ${centsText(custody)} matched` });
    } else if (receipt.status !== 'verified') {
      return fail(`receipt ${receipt.id} has status ${receipt.status || '(missing)'}; expected recorded or verified.`);
    }
    if (!invoice) {
      invoiceGross = toCents(receipt.amount);
      if (invoiceGross === null) return fail(`receipt ${receipt.id} has no amount in the request file; the invoice amount cannot be derived.`);
      steps.push({ kind: 'record_invoice', grossAmount: centsText(invoiceGross), note: `record external invoice ${centsText(invoiceGross)}` });
    }
    for (const refund of file.refunds) {
      if (creditNotes.some((n) => String(n.refundId) === String(refund.id))) continue;
      const amount = toCents(refund.amount);
      if (amount === null) return fail(`refund ${refund.id} has no amount in the request file; its credit note cannot be recorded.`);
      newCreditNotes.push(amount);
      steps.push({ kind: 'credit_note', refundId: refund.id, grossAmount: centsText(amount), originalInvoiceId: invoice ? invoice.id : null,
        note: `credit note ${centsText(amount)} for refund ${refund.id}` });
    }
    for (const refund of pending) {
      if (toCents(refund.amount) === null) return fail(`refund ${refund.id} has no amount in the request file.`);
      steps.push({ kind: 'execute_refund', refund, note: `execute company refund ${refund.id} ${refund.amount}` });
    }
  } else {
    return fail(`buyerKind ${file.buyerKind || '(missing)'} is not finished automatically.`);
  }

  // aw_close_request: invoice minus credit notes must equal the final gross. Checked before any write.
  let credited = newCreditNotes.reduce((a, b) => a + b, 0);
  for (const note of creditNotes) {
    const amount = toCents(note.grossAmount);
    if (amount === null) return fail(`credit note ${note.id} has no grossAmount in the request file.`);
    credited += amount;
  }
  if (invoiceGross - credited !== finalGross) {
    return fail(`external references would net to ${centsText(invoiceGross - credited)} but finalGrossTotal is ${centsText(finalGross)}; finish it on /accountant/requests.`);
  }
  steps.push({ kind: 'close', note: 'close' });
  return { action: 'finish', steps };
}
