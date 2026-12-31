import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import finance from '../../repositories/financeRepository';
import daftra from '../../repositories/daftraClientsRepository';
import awV2 from '../../repositories/awV2Repository';
import installation from '../../repositories/installationAccountingRepository';
import useAwStatus from '../../hooks/useAwStatus';
import { installationEnabled, money } from '../installationAccounting/shared';
import '../awV2/AwV2.css';
import '../installationAccounting/InstallationAccounting.css';
import './AccountantDashboard.css';

// The accountant's home page: one tile per area, each read from an endpoint an existing screen already uses, each linking to
// the screen where the work is done. It only reads. Each tile loads on its own: a failed read shows "state unknown" for that
// tile only, and an area whose switch is off is not read at all.

const pick = (pair, ar) => (pair ? pair[ar ? 0 : 1] : '');
const RECEIPT_PAGE = 100;
// The lists of the daily reconciliation report (FinanceReports SECTIONS): each is { count, total?, items }.
const RECON_KEYS = ['unverifiedReceipts', 'lateRecordings', 'pendingRemittances', 'unallocatedBankIn', 'approvedRefundsNotExecuted',
  'awaitingExternalInvoice', 'readyToClose', 'payablesReady', 'openReceivables'];

// Two-decimal money strings, summed in whole halalas so no float rounding enters a total.
export const toCents = (text) => {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!m) return 0;
  const value = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
  return m[1] ? -value : value;
};
export const fromCents = (c) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
const sumMoney = (rows, get) => fromCents(rows.reduce((s, r) => s + toCents(get(r)), 0));
const sumCount = (rows, get) => rows.reduce((s, r) => s + Number(get(r) || 0), 0);

function useRead(load, enabled) {
  const [state, setState] = useState({ loading: enabled, error: false, data: null });
  const run = useCallback(() => {
    if (!enabled) { setState({ loading: false, error: false, data: null }); return undefined; }
    let active = true;
    setState((s) => ({ ...s, loading: true, error: false }));
    load().then((data) => { if (active) setState({ loading: false, error: false, data }); },
      () => { if (active) setState({ loading: false, error: true, data: null }); });
    return () => { active = false; };
  }, [enabled, load]);
  useEffect(() => run(), [run]);
  return [state, run];
}

const loaders = {
  awCounts: () => awV2.counts(),
  reconciliation: () => finance.report('reconciliation'),
  invariants: () => finance.report('invariants'),
  customers: () => finance.customers('', null),
  daftra: () => daftra.status(),
  groups: () => installation.exceptionGroups(),
  summary: () => installation.summary(),
  claims: () => installation.claims(),
  receipts: () => installation.bankReceipts({ limit: RECEIPT_PAGE }),
  settlements: () => installation.settlements(),
};

// tone: 'ok' nothing waits, 'warn' work waits, 'bad' a defect, 'info' figures only, 'unknown' | 'off' | 'loading'.
const TONE_WORDS = {
  ok: ['لا شيء بانتظارك', 'Nothing waiting'], warn: ['بانتظار عملك', 'Waiting for you'], bad: ['يوجد خلل', 'A defect was found'],
  info: ['للاطلاع', 'For information'], unknown: ['تعذّرت القراءة', 'Could not be read'], off: ['غير مفعّل بعد', 'Not enabled yet'],
  loading: ['جارٍ القراءة...', 'Reading...'],
};
const TONE_CLASS = { ok: 'aw2-state-ok', warn: 'aw2-state-warn', bad: 'aw2-state-bad', info: 'aw2-state-info', unknown: 'aw2-state-warn', off: '', loading: '' };

function Tile({ id, title, tone, ar, to, toLabel, children }) {
  const live = tone !== 'off' && tone !== 'loading' && tone !== 'unknown';
  return (
    <article className="panel dash-tile" data-tile={id} data-tone={tone}>
      <header className="dash-tile-head">
        <h2>{title}</h2>
        <span className={`aw2-badge ${TONE_CLASS[tone]}`}>{pick(TONE_WORDS[tone], ar)}</span>
      </header>
      {live ? children : null}
      {to && tone !== 'off' ? <p className="dash-tile-link"><Link className="btn-light" to={to}>{toLabel}</Link></p> : null}
    </article>
  );
}

const Stats = ({ rows }) => (
  <dl className="aw2-stats">{rows.map(([label, value, key]) => (
    <div className="aw2-stat" key={key}><dt>{label}</dt><dd data-stat={key}>{value}</dd></div>))}</dl>
);

// The tone of a tile that reads one endpoint: off and loading and failed first, then the tile's own rule.
const toneOf = (on, statusLoading, read, rule) => {
  if (statusLoading) return 'loading';
  if (!on) return 'off';
  if (read.loading) return 'loading';
  if (read.error || read.data === null || read.data === undefined) return 'unknown';
  return rule(read.data);
};

export default function AccountantDashboard({ lang = 'ar', basePath = '/accountant' }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const status = useAwStatus();
  const ready = !status.loading;
  // The same gates as the screens the tiles link to (FinanceWorkspace, the Daftra view, the installation page).
  const financeOn = ready && Boolean(status.awHttp && status.awWrites && status.financeHttp);
  const daftraOn = financeOn && Boolean(status.daftraSync);
  const instOn = ready && installationEnabled(status);

  const [awCounts, r1] = useRead(loaders.awCounts, financeOn);
  const [recon, r2] = useRead(loaders.reconciliation, financeOn);
  const [inv, r3] = useRead(loaders.invariants, financeOn);
  const [customers, r4] = useRead(loaders.customers, financeOn);
  const [daftraStatus, r5] = useRead(loaders.daftra, daftraOn);
  const [groups, r6] = useRead(loaders.groups, instOn);
  const [summary, r7] = useRead(loaders.summary, instOn);
  const [claims, r8] = useRead(loaders.claims, instOn);
  const [receipts, r9] = useRead(loaders.receipts, instOn);
  const [settlements, r10] = useRead(loaders.settlements, instOn);
  const refresh = () => [r1, r2, r3, r4, r5, r6, r7, r8, r9, r10].forEach((reload) => reload());

  // Additional works (AW v2) queues.
  const c = awCounts.data || {};
  const awWaiting = ['pricing', 'buyer', 'company_approval', 'execution_review', 'cancellations', 'refunds']
    .reduce((s, k) => s + Number(c[k] || 0), 0);
  const awTone = toneOf(financeOn, status.loading, awCounts, () => (awWaiting > 0 ? 'warn' : 'ok'));

  // Installation accruals blocked from pricing or billing, by reason.
  const groupRows = Array.isArray(groups.data) ? groups.data : [];
  const blockedBy = (reason) => sumCount(groupRows.filter((g) => g.reason === reason), (g) => g.count);
  const blockedAll = sumCount(groupRows, (g) => g.count);
  const blockedTone = toneOf(instOn, status.loading, groups, () => (blockedAll > 0 ? 'warn' : 'ok'));

  // Claims: drafts to issue, accruals not billed yet, corrections waiting.
  const claimRows = Array.isArray(claims.data) ? claims.data : [];
  const drafts = claimRows.filter((r) => r.openDraft).length;
  const unbilledCount = sumCount(claimRows, (r) => r.unbilled?.count);
  const unbilledTotal = sumMoney(claimRows, (r) => r.unbilled?.netTotal);
  const corrections = sumCount(claimRows, (r) => (r.corrections || []).length);
  const claimsTone = toneOf(instOn, status.loading, claims, () => (drafts + unbilledCount + corrections > 0 ? 'warn' : 'ok'));

  // Bank receipts not fully allocated (one page; "100+" when the page is full).
  const receiptRows = Array.isArray(receipts.data) ? receipts.data : [];
  const receiptCount = receiptRows.length >= RECEIPT_PAGE ? `${RECEIPT_PAGE}+` : String(receiptRows.length);
  const receiptTotal = sumMoney(receiptRows, (r) => r.available);
  const receiptsTone = toneOf(instOn, status.loading, receipts, () => (receiptRows.length > 0 ? 'warn' : 'ok'));

  // Contractor settlements.
  const s = settlements.data || {};
  const contractors = Array.isArray(s.contractors) ? s.contractors : [];
  const openFiles = Array.isArray(s.settlements) ? s.settlements : [];
  const readyCount = sumCount(contractors, (x) => x.readyCount);
  const awaitingCount = sumCount(contractors, (x) => x.awaitingCount);
  const settleTone = toneOf(instOn, status.loading, settlements, () => (readyCount + openFiles.length + Number(s.suggestedDeductions || 0) > 0 ? 'warn' : 'ok'));

  // Period summary (the last seven Riyadh days, the summary's own default).
  const sum = summary.data || {};
  const bank = sum.bank || {};
  const gaps = Array.isArray(bank.gaps) ? bank.gaps.length : 0;
  const mismatches = Array.isArray(bank.mismatches) ? bank.mismatches.length : 0;
  const summaryTone = toneOf(instOn, status.loading, summary, () => (mismatches > 0 ? 'bad' : gaps > 0 ? 'warn' : 'info'));

  // Daftra matching.
  const dc = daftraStatus.data?.counts || {};
  const daftraTodo = Number(dc.needsReview || 0) + Number(dc.suggested || 0) + Number(dc.conflict || 0);
  const daftraTone = toneOf(daftraOn, status.loading, daftraStatus, (d) => (d.configured === false ? 'bad' : Number(dc.conflict || 0) > 0 ? 'bad' : daftraTodo > 0 ? 'warn' : 'ok'));
  const lastPull = daftraStatus.data?.lastCompleteAt
    ? new Date(daftraStatus.data.lastCompleteAt).toLocaleString(ar ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' })
    : '—';

  // Integrity: the invariant checks (any failing list is a defect) and the reconciliation lists (items that wait).
  const invData = inv.data || {};
  const failingChecks = Object.entries(invData).filter(([k, v]) => k !== 'ok' && Array.isArray(v) && v.length).length;
  const invHealthy = invData.ok === true && failingChecks === 0;
  const reconData = recon.data || {};
  const reconWaiting = RECON_KEYS.reduce((n, k) => n + (Number.isSafeInteger(reconData[k]?.count) ? reconData[k].count : 0), 0);
  const integrityTone = (() => {
    const a = toneOf(financeOn, status.loading, inv, () => (invHealthy ? 'ok' : 'bad'));
    if (a === 'bad' || a === 'off' || a === 'loading' || a === 'unknown') return a;
    return toneOf(financeOn, status.loading, recon, () => (reconWaiting > 0 ? 'warn' : 'ok'));
  })();

  // Setup progress: the three steps of the setup guide that have a live state (Daftra matches, identities, prices).
  const companies = (customers.data?.items || []).filter((a) => a.kind === 'company');
  const pendingIdentity = companies.filter((a) => a.identityState && a.identityState !== 'approved').length;
  const steps = [
    daftraOn && !daftraStatus.loading && !daftraStatus.error ? daftraTodo === 0 : null,
    financeOn && !customers.loading && !customers.error ? pendingIdentity === 0 : null,
    instOn && !groups.loading && !groups.error ? blockedBy('PRICE_MISSING') === 0 : null,
  ];
  const known = steps.filter((x) => x !== null);
  const doneSteps = known.filter(Boolean).length;
  const setupTone = status.loading ? 'loading' : !financeOn ? 'off' : (customers.loading || groups.loading || daftraStatus.loading) ? 'loading'
    : known.length === 0 ? 'unknown' : doneSteps === known.length ? 'ok' : 'warn';

  const inst = (section) => `${basePath}/installations/${section}`;

  return (
    <div className="accountant-dashboard" dir={ar ? 'rtl' : 'ltr'} data-screen="accountant-dashboard">
      <article className="panel dash-intro">
        <p>{t('حالة المحاسبة الآن. كل بطاقة تُقرأ مباشرة من النظام وتفتح الشاشة التي فيها العمل. هذه الصفحة لا تغيّر شيئًا.',
          'The state of accounting now. Each tile is read live from the system and opens the screen where the work is. This page changes nothing.')}</p>
        <button type="button" className="btn-light" data-action="refresh" onClick={refresh}>{t('تحديث', 'Refresh')}</button>
      </article>

      <div className="dash-grid">
        <Tile id="setup" ar={ar} tone={setupTone} title={t('إكمال الإعداد', 'Finish setting up')}
          to={`${basePath}/setup`} toLabel={t('فتح «خطوات إكمال النظام»', 'Open «Finish setting up»')}>
          <Stats rows={[
            [t('خطوات مكتملة', 'Steps done'), `${doneSteps} / ${known.length}`, 'setup-done'],
            [t('شركات هويتها غير معتمدة', 'Companies without an approved identity'), String(pendingIdentity), 'setup-identity'],
          ]} />
        </Tile>

        <Tile id="aw" ar={ar} tone={awTone} title={t('طلبات الأعمال الإضافية', 'Additional works requests')}
          to={`${basePath}/requests`} toLabel={t('فتح الطلبات', 'Open requests')}>
          <Stats rows={[
            [t('قرارات التسعير', 'Pricing decisions'), String(c.pricing ?? 0), 'aw-pricing'],
            [t('مراجعة التنفيذ', 'Execution review'), String(c.execution_review ?? 0), 'aw-execution'],
            [t('بانتظار فاتورة خارجية', 'Awaiting external invoice'), String(c.awaiting_external_invoice ?? 0), 'aw-invoice'],
            [t('جاهز للإغلاق', 'Ready to close'), String(c.ready_to_close ?? 0), 'aw-close'],
          ]} />
        </Tile>

        <Tile id="blocked" ar={ar} tone={blockedTone} title={t('مستحقات التركيب الموقوفة', 'Blocked installation accruals')}
          to={inst('exceptions')} toLabel={t('فتح «الاستثناءات»', 'Open «Exceptions»')}>
          <Stats rows={[
            [t('الإجمالي', 'Total'), String(blockedAll), 'blocked-all'],
            [t('جهة غير مربوطة', 'Unmapped entity'), String(blockedBy('ENTITY_UNMAPPED')), 'blocked-unmapped'],
            [t('بلا سعر', 'No price'), String(blockedBy('PRICE_MISSING')), 'blocked-price'],
            [t('أسباب أخرى', 'Other reasons'), String(blockedAll - blockedBy('ENTITY_UNMAPPED') - blockedBy('PRICE_MISSING')), 'blocked-other'],
          ]} />
        </Tile>

        <Tile id="claims" ar={ar} tone={claimsTone} title={t('مطالبات العملاء', 'Customer claims')}
          to={inst('claims')} toLabel={t('فتح «المطالبات»', 'Open «Claims»')}>
          <Stats rows={[
            [t('مسودات مفتوحة', 'Open drafts'), String(drafts), 'claims-drafts'],
            [t('مستحقات غير مفوترة', 'Unbilled accruals'), String(unbilledCount), 'claims-unbilled'],
            [t('قيمتها قبل الضريبة', 'Their net value'), money(unbilledTotal, lang), 'claims-unbilled-total'],
            [t('تصحيحات معلّقة', 'Pending corrections'), String(corrections), 'claims-corrections'],
          ]} />
        </Tile>

        <Tile id="receipts" ar={ar} tone={receiptsTone} title={t('مقبوضات بنكية غير موزّعة', 'Bank receipts not allocated')}
          to={inst('collections')} toLabel={t('فتح «التحصيلات»', 'Open «Collections»')}>
          <Stats rows={[
            [t('العدد', 'Count'), receiptCount, 'receipts-count'],
            [t('المتاح للتوزيع', 'Available to allocate'), money(receiptTotal, lang), 'receipts-total'],
          ]} />
        </Tile>

        <Tile id="settlements" ar={ar} tone={settleTone} title={t('تسويات المقاولين', 'Contractor settlements')}
          to={inst('settlements')} toLabel={t('فتح «التسويات»', 'Open «Settlements»')}>
          <Stats rows={[
            [t('مستحقات جاهزة للتسوية', 'Pay ready to settle'), String(readyCount), 'settle-ready'],
            [t('بانتظار التحصيل', 'Awaiting collection'), String(awaitingCount), 'settle-awaiting'],
            [t('ملفات مفتوحة', 'Open files'), String(openFiles.length), 'settle-files'],
            [t('خصومات مقترحة', 'Suggested deductions'), String(s.suggestedDeductions ?? 0), 'settle-deductions'],
          ]} />
        </Tile>

        <Tile id="period" ar={ar} tone={summaryTone} title={t('آخر سبعة أيام', 'Last seven days')}
          to={inst('collections')} toLabel={t('فتح «التحصيلات»', 'Open «Collections»')}>
          <p className="aw2-hint" data-stat="period-range">{sum.from && sum.to ? `${sum.from} — ${sum.to}` : ''}</p>
          <Stats rows={[
            [t('المطالَب به', 'Claimed'), money(sum.claimed, lang), 'period-claimed'],
            [t('المحصّل', 'Collected'), money(sum.collected, lang), 'period-collected'],
            [t('المدفوع للمقاولين', 'Paid to contractors'), money(sum.paid, lang), 'period-paid'],
            [t('فجوات كشف البنك', 'Bank statement gaps'), String(gaps), 'period-gaps'],
            [t('اختلاف أرصدة الكشف', 'Statement balance mismatches'), String(mismatches), 'period-mismatches'],
            [t('أقدم استثناء (أيام)', 'Oldest exception (days)'), sum.oldestExceptionAgeDays ?? '—', 'period-oldest'],
          ]} />
        </Tile>

        <Tile id="daftra" ar={ar} tone={daftraTone} title={t('دفترة', 'Daftra')}
          to={`${basePath}/daftra-clients`} toLabel={t('فتح «عملاء دفترة»', 'Open «Daftra clients»')}>
          {daftraStatus.data?.configured === false ? <p className="aw2-hint" role="status">{t('اتصال دفترة غير مضبوط.', 'The Daftra connection is not set up.')}</p> : null}
          <Stats rows={[
            [t('تحتاج مراجعة', 'Needs review'), String(dc.needsReview ?? 0), 'daftra-review'],
            [t('مقترحة', 'Suggested'), String(dc.suggested ?? 0), 'daftra-suggested'],
            [t('تعارض', 'Conflict'), String(dc.conflict ?? 0), 'daftra-conflict'],
            [t('آخر جلب مكتمل', 'Last complete pull'), lastPull, 'daftra-last'],
          ]} />
        </Tile>

        <Tile id="integrity" ar={ar} tone={integrityTone} title={t('سلامة الحسابات', 'Ledger integrity')}
          to={`${basePath}/reports`} toLabel={t('فتح «التقارير المالية»', 'Open «Finance reports»')}>
          <Stats rows={[
            [t('فحوص السلامة', 'Integrity checks'), invHealthy ? t('سليم', 'Healthy') : t(`${failingChecks} فحص فيه خلل`, `${failingChecks} failing`), 'integrity-checks'],
            [t('بنود المطابقة اليومية', 'Daily reconciliation items'), String(reconWaiting), 'integrity-recon'],
          ]} />
        </Tile>

        <Tile id="legacy-aw" ar={ar} tone="info" title={t('الأعمال الإضافية (الطابور السابق)', 'Additional works (earlier queue)')}
          to={`${basePath}/additional-works`} toLabel={t('فتح طابور الأعمال الإضافية', 'Open additional works queue')}>
          <p>{t('راجع البنود والأسعار والصور ثم اعتمد الطلب أو أعده للتصحيح. لا يمكنك اعتماد عمل اقترحته بنفسك.',
            'Review items, prices and photos before approval or returning for correction. You cannot approve a proposal you authored.')}</p>
        </Tile>
      </div>
    </div>
  );
}
