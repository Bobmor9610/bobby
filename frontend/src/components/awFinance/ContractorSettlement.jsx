import React, { useCallback, useRef, useState } from 'react';
import useAwStatus from '../../hooks/useAwStatus';
import { useContractors } from './BankPickers';
import SettlementReady from './SettlementReady';
import SettlementBatches from './SettlementBatches';
import SettlementReceivables from './SettlementReceivables';
import SettlementRefunds from './SettlementRefunds';

const TABS = [['ready', 'جاهز للصرف', 'Ready'], ['batches', 'دفعات الصرف', 'Batches'], ['receivables', 'الذمم', 'Receivables'], ['refunds', 'الردود', 'Refunds']];
const PANELS = { ready: SettlementReady, batches: SettlementBatches, receivables: SettlementReceivables, refunds: SettlementRefunds };

// Contractor settlement: payables, payout batches, receivables and offsets, refund execution.
// Every write is its own useAwCommand with a lock owner. A retry-kind failure keeps that command's frozen {key, body} and holds its lock;
// while any lock is held the tabs, filters, pickers and every other write are disabled, and all four panels stay mounted (hidden),
// so nothing can unmount the frozen command or send another write before it is retried or edited.
// readOnly (admin) hides writes; an admin who is the system owner still sees the payout confirm (Worker adminMustBeOwner).
export default function ContractorSettlement({ lang, readOnly, isSystemOwner, basePath }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const { financeWrites } = useAwStatus();
  const writesOn = financeWrites === true;
  const canWrite = !readOnly && writesOn;
  const canConfirm = !readOnly || isSystemOwner === true;
  const [tab, setTab] = useState('ready');
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [tick, setTick] = useState(0);
  const [locks, setLocks] = useState(() => new Set());
  const retryPending = locks.size > 0;
  const setLock = useCallback((owner, on) => setLocks((old) => {
    if (old.has(owner) === on) return old;
    const next = new Set(old);
    if (on) next.add(owner); else next.delete(owner);
    return next;
  }), []);
  const bump = useCallback(() => setTick((n) => n + 1), []);
  const guard = useRef(false);
  const tabs = useRef({});
  const contractors = useContractors(lang);

  const choose = (key) => { if (retryPending || key === tab) return; setMessage(''); setNotice(''); setTab(key); };
  const onKeyDown = (event, index) => {
    if (retryPending) return;
    const step = { ArrowRight: ar ? -1 : 1, ArrowLeft: ar ? 1 : -1 }[event.key];
    let target = index;
    if (step) target = (index + step + TABS.length) % TABS.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = TABS.length - 1;
    else return;
    event.preventDefault();
    choose(TABS[target][0]);
    tabs.current[TABS[target][0]]?.focus();
  };

  const ctx = { lang, readOnly, canWrite, canConfirm, writesOn, guard, setMessage, setNotice, setLock, locks, retryPending, tick, bump, contractors, basePath };
  return <article className="panel" data-component="contractor-settlement" dir={ar ? 'rtl' : 'ltr'}>
    <div className="finance-tabs" role="tablist" aria-label={t('تسويات المقاولين', 'Contractor settlement')}>
      {TABS.map(([key, a, e], index) => <button key={key} type="button" role="tab" id={`settle-tab-${key}`} data-tab={key} className="btn-light"
        ref={(el) => { tabs.current[key] = el; }} aria-selected={tab === key} aria-controls={`settle-panel-${key}`} tabIndex={tab === key ? 0 : -1}
        disabled={retryPending && tab !== key} onClick={() => choose(key)} onKeyDown={(ev) => onKeyDown(ev, index)}>{ar ? a : e}</button>)}
    </div>
    {retryPending ? <p className="aw2-hint" role="status" data-hint="retry">{t('تعذّر إكمال العملية. أعد المحاولة بالبيانات نفسها، أو عدّل الحقل لبدء عملية جديدة. لا يمكن الانتقال قبل ذلك.',
      'The action did not complete. Retry with the same data, or edit the field to start over. Navigation is locked until then.')}</p> : null}
    {message ? <p role="alert" className="form-error">{message}</p> : null}
    {notice ? <p role="status" className="aw2-hint">{notice}</p> : null}
    {TABS.map(([key]) => {
      const Panel = PANELS[key];
      return <div key={key} role="tabpanel" id={`settle-panel-${key}`} aria-labelledby={`settle-tab-${key}`} hidden={tab !== key}><Panel ctx={ctx} /></div>;
    })}
  </article>;
}
