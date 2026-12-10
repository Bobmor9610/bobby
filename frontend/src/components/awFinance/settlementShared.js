/* global BigInt */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isMoneyText, normalizeMoneyInput, toHalalas } from '../../utils/awMoneyText';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { MAX_PROOF_BYTES, PROOF_TYPES } from './bankLineRules';

// Arabic-first words for the values the settlement reads return (SQL enums), with the English fallback.
export const PAYABLE_STATUS = { awaiting_funds: ['بانتظار التوريد', 'Awaiting funds'], ready: ['جاهز للصرف', 'Ready'], in_batch: ['في دفعة صرف', 'In a batch'],
  paid: ['مصروف', 'Paid'], canceled: ['ملغى', 'Canceled'] };
export const BATCH_STATUS = { draft: ['مسودة بانتظار التحويل', 'Draft'], transferred: ['محوّلة', 'Transferred'], canceled: ['ملغاة', 'Canceled'] };
export const REFUND_STATUS = { approved: ['معتمد بانتظار التنفيذ', 'Approved'], executed_pending_verification: ['نُفّذ وبانتظار التحقق', 'Executed, awaiting verification'],
  executed: ['منفّذ', 'Executed'] };
export const RECEIVABLE_STATUS = { open: ['مفتوحة', 'Open'], partially_offset: ['مخصومة جزئيًا', 'Partly offset'], settled: ['مسددة', 'Settled'] };
export const REASON_KIND = { line_cancel: ['إلغاء بند', 'Line canceled'], full_cancel: ['إلغاء كامل', 'Full cancellation'], quantity_correction: ['تصحيح كمية', 'Quantity correction'] };
export const PAYER = { company: ['الشركة', 'Company'], contractor: ['المقاول', 'Contractor'] };
export const SCOPE = { full: ['رد كامل', 'Full refund'], partial: ['رد جزئي', 'Partial refund'], credit_balance: ['رد رصيد دائن', 'Credit balance refund'] };
export const RULES = { net_of_vat_v1: ['المحصّل من العميل بعد استبعاد الضريبة', 'Collected amount net of VAT'] };
export const word = (map, key, ar) => (map[key] ? map[key][ar ? 0 : 1] : key || '—');

const TONES = { ready: 'aw2-state-ok', paid: 'aw2-state-ok', transferred: 'aw2-state-ok', executed: 'aw2-state-ok', settled: 'aw2-state-ok',
  draft: 'aw2-state-warn', approved: 'aw2-state-warn', executed_pending_verification: 'aw2-state-warn', in_batch: 'aw2-state-info',
  awaiting_funds: 'aw2-state-info', open: 'aw2-state-warn', partially_offset: 'aw2-state-info', canceled: 'aw2-state-bad' };
export const tone = (status) => TONES[status] || 'aw2-state-info';

export const OFF_TEXT = ['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.'];
// Mirrors the Worker caps (financeRoutes.js batchCreate) and the SQL reason/reference lengths.
export const MAX_BATCH_PAYABLES = 100;
export const MAX_BATCH_OFFSETS = 20;

// Same text on both sides (server strings are already two-decimal), compared in halalas so "0100.00" style drift can never pass.
export const sameMoney = (a, b) => isMoneyText(a) && isMoneyText(b) && toHalalas(a) === toHalalas(b);
export const riyadhDate = (instant) => {
  const at = new Date(instant);
  return Number.isFinite(at.getTime()) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(at) : '';
};

// A typed amount: more than two decimals, symbols or an empty value are refused with a field message (never rounded).
// Returns { value, error }: value is the normalized two-decimal text sent on the wire.
export function moneyField(text, { ar, max, maxLabel = ['المتبقي', 'the remaining balance'] }) {
  const value = normalizeMoneyInput(text);
  const msg = (a, e) => (ar ? a : e);
  if (!isMoneyText(value)) return { value, error: msg('اكتب المبلغ بأرقام بمنزلتين عشريتين على الأكثر، مثل 100.00.', 'Enter the amount with at most two decimals, for example 100.00.') };
  if (toHalalas(value) <= BigInt(0)) return { value, error: msg('المبلغ يجب أن يكون أكبر من صفر.', 'The amount must be greater than zero.') };
  if (max && isMoneyText(max) && toHalalas(value) > toHalalas(max)) {
    return { value, error: msg(`المبلغ أكبر من ${maxLabel[0]} (${max} ر.س).`, `The amount is above ${maxLabel[1]} (${max} SAR).`) };
  }
  return { value, error: '' };
}

export function proofError(file, ar) {
  if (!file) return '';
  if (!PROOF_TYPES.includes(file.type)) return ar ? 'المرفق صورة (JPG أو PNG أو WebP) أو PDF.' : 'The proof must be an image (JPG, PNG, WebP) or a PDF.';
  if (!file.size || file.size > MAX_PROOF_BYTES) return ar ? 'المرفق فارغ أو أكبر من 10 ميغابايت.' : 'The proof is empty or larger than 10 MB.';
  return '';
}

// One list read with paging. The newest request wins: a page that answers after a newer read (filter change, reload, unmount) is dropped.
// A change of fetchPage (a new filter) clears the list at once; a reload (tick) keeps the rows on screen until the fresh page arrives.
// While a page-1 read is in flight, «تحميل المزيد» is ignored (and `loading` lets the button show it), so a later page is never
// appended to rows that are about to be replaced.
export function usePagedList(fetchPage, lang, tick) {
  const [state, setState] = useState({ items: [], cursor: null, error: '', loaded: false, loading: false });
  const seq = useRef(0);
  const last = useRef(null);
  const reloading = useRef(false);
  // strict: the returned promise rejects when this read fails or is superseded, so a caller can gate on a confirmed fresh read.
  const load = useCallback((cursor, strict = false) => {
    seq.current += 1;
    const n = seq.current;
    if (!cursor) reloading.current = Boolean(fetchPage);
    if (!fetchPage) { setState({ items: [], cursor: null, error: '', loaded: false, loading: false }); return Promise.resolve(); }
    if (!cursor) setState((old) => ({ ...old, loading: true }));
    const done = () => { if (!cursor) reloading.current = false; };
    return Promise.resolve().then(() => fetchPage(cursor)).then((d) => {
      if (n !== seq.current) { if (strict) throw new Error('AW_READ_SUPERSEDED'); return; }
      done();
      setState((old) => ({ items: cursor ? [...old.items, ...(d?.items || [])] : (d?.items || []), cursor: d?.nextCursor || null, error: '', loaded: true, loading: false }));
    }, (e) => {
      if (n === seq.current) { done(); setState((old) => ({ ...old, error: awV2Message(e, lang), loaded: true, loading: false })); }
      if (strict) throw e;
    });
  }, [fetchPage, lang]);
  useEffect(() => {
    if (last.current !== fetchPage) { last.current = fetchPage; setState({ items: [], cursor: null, error: '', loaded: false, loading: false }); }
    load(null);
    return () => { seq.current += 1; };
  }, [load, fetchPage, tick]);
  const more = () => { if (!reloading.current && state.cursor) load(state.cursor); };
  return { ...state, more, reload: () => load(null, true) };
}

// One command per user intent, with its own lock owner. A retry-kind failure keeps the frozen {key, body} and holds the lock, so the
// screen keeps this command's panel and tab in place; only this command's own input change (touch) or its success releases it.
// A 409 or other reload-kind failure drops the key (useAwCommand) and calls onConflict to rebuild from fresh data.
export function useSettlementCommand(ctx, owner, { onApplied, onConflict, onUncertainEdit }) {
  const { lang, guard, setMessage, setLock, locks } = ctx;
  const cmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: onConflict, onCurrent: onConflict,
    onApplied: (result) => { setLock(owner, false); onApplied?.(result); } });
  // An edit after an uncertain failure starts a new key, so the caller re-reads the record first (onUncertainEdit).
  const touch = () => { const wasLocked = locks.has(owner); cmd.touch(); setLock(owner, false); if (wasLocked) onUncertainEdit?.(); };
  const run = (build, send) => cmd.run(build, async (body, key) => {
    try { return await send(body, key); } catch (e) { setLock(owner, awV2ErrorKind(e) === 'retry'); throw e; }
  });
  return { busy: cmd.busy, touch, run, locked: locks.has(owner), blocked: locks.size > 0 && !locks.has(owner) };
}
