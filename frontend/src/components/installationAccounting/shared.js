import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';

export const SECTIONS = ['exceptions', 'rules', 'claims', 'collections', 'settlements'];
// The accountant page's entry gate: the accounting switches (as the sidebar and the finance screens, AW writes included) plus
// INSTALLATION_HTTP_ENABLED.
export const installationEnabled = (status) => Boolean(status?.awHttp && status?.awWrites && status?.financeHttp && status?.installationHttp);
// Exactly the Worker's copper area read flags (AREAS.copper.http in edge-api awV2Common.js, ruling C23): no awWrites. Copper writes
// follow financeWrites (AREAS.copper.writes) alone.
export const copperEnabled = (status) => Boolean(status?.awHttp && status?.financeHttp && status?.installationHttp && status?.installationCopper);
// «النحاس» (copper B) is listed only while installationCopper is on; otherwise a copper URL falls back to exceptions.
export const sectionsFor = (status) => (status?.installationCopper ? [...SECTIONS, 'copper'] : SECTIONS);
export const SECTION_TITLES = {
  exceptions: ['الاستثناءات', 'Exceptions'],
  rules: ['قواعد الأسعار', 'Price rules'],
  claims: ['مطالبات العملاء', 'Customer claims'],
  collections: ['التحصيلات', 'Collections'],
  settlements: ['تسويات المقاولين', 'Contractor settlements'],
  copper: ['النحاس', 'Copper'],
};

// Formats a money string such as "-1234.5" or "1234.50" with two decimals and thousands grouping, by string work only
// (never Number arithmetic, so no rounding). Latin digits in both languages, as the finance screens (formatSar) show amounts.
// Non-money input shows '—'. lang is kept for callers; it does not change the digits.
export function money(text, lang = 'ar') { // eslint-disable-line no-unused-vars
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!match) return '—';
  const [, sign, whole, frac = ''] = match;
  const grouped = whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const out = `${grouped}.${frac.padEnd(2, '0')}`;
  return sign && /[1-9]/.test(out) ? `-${out}` : out;
}

// Numbers (counts, days), Latin digits in both languages.
export const num = (value, lang = 'ar') => (value === null || value === undefined ? '—' : String(value)); // eslint-disable-line no-unused-vars

// One lookups() call per mount: names by id for accounts and contractors, and the saved bank profiles.
export function useLookups() {
  const [state, setState] = useState({ loading: true, error: null, accounts: [], contractors: [], bankProfiles: [] });
  useEffect(() => {
    let active = true;
    repository.lookups().then(
      (r) => { if (active) setState({ loading: false, error: null, accounts: r?.accounts || [], contractors: r?.contractors || [], bankProfiles: r?.bankProfiles || [] }); },
      (error) => { if (active) setState((s) => ({ ...s, loading: false, error })); },
    );
    return () => { active = false; };
  }, []);
  return useMemo(() => {
    const names = (list) => new Map(list.map((x) => [String(x.id), x.name]));
    const a = names(state.accounts); const c = names(state.contractors);
    return { ...state, accountName: (id) => a.get(String(id)) || `#${id}`, contractorName: (id) => c.get(String(id)) || `#${id}` };
  }, [state]);
}

// Words for the values the installation reads return, Arabic first.
export const SIDE_WORDS = { claim: ['مطالبة العميل', 'Customer claim'], pay: ['دفع المقاول', 'Contractor pay'] };
export const WORK_WORDS = { Installation: ['تركيب', 'Installation'], Delivery: ['توصيل', 'Delivery'] };
export const BASIS_WORDS = { per_unit: ['لكل وحدة', 'Per unit'], per_order: ['لكل طلب', 'Per order'] };
export const REASON_WORDS = {
  ENTITY_UNMAPPED: ['جهة غير مربوطة', 'Unmapped entity'], CONTRACTOR_UNKNOWN: ['مقاول غير معروف', 'Unknown contractor'],
  QUANTITY_INVALID: ['كمية غير صالحة', 'Invalid quantity'], PRICE_MISSING: ['لا يوجد سعر', 'No price'], PRICE_CONFLICT: ['تعارض أسعار', 'Price conflict'],
  AWAITING_EXECUTION_REVIEW: ['بانتظار مراجعة التنفيذ', 'Awaiting execution review'],
};
export const word = (map, key, lang = 'ar') => (map[key] ? map[key][lang === 'ar' ? 0 : 1] : key ?? '—');

// The context useFinanceCommand expects (guard, message, locks), local to one section. reload runs after a 409 or other reload-kind failure.
export function useSectionCtx(lang, reload) {
  const guard = useRef(false);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const [message, setMessage] = useState('');
  const [locks, setLocks] = useState(() => new Set());
  const setLock = useCallback((owner, on) => setLocks((old) => {
    if (old.has(owner) === on) return old;
    const next = new Set(old);
    if (on) next.add(owner); else next.delete(owner);
    return next;
  }), []);
  const reloadDetail = useCallback(() => reloadRef.current?.(), []);
  const ctx = useMemo(() => ({ lang, guard, setMessage, setLock, locks, reloadDetail }), [lang, setLock, locks, reloadDetail]);
  return { ctx, message, setMessage };
}

// Money text <-> integer halalas, by digit work on the string (no float arithmetic, so nothing is rounded). "12.30" -> 1230. Not money -> NaN.
export function toHalalas(text) {
  const match = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!match) return NaN;
  const value = Number(match[2]) * 100 + Number(`${match[3] || ''}`.padEnd(2, '0'));
  return match[1] ? -value : value;
}
export function fromHalalas(halalas) {
  const abs = Math.abs(halalas);
  return `${halalas < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
// What a saved price rule says about when the open accruals are repriced (shared by the rules screen and the accrual list).
export const REPRICE_WORDS = { now: ['يجري التسعير الآن', 'Pricing is running now'], next_sweep: ['تُطبّق في الدورة القادمة', 'Applied in the next sweep'] };
export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024; // edge-api bankStatementCsv.js
export const CYCLE_WORDS = { weekly: ['أسبوعي', 'Weekly'], semimonthly: ['نصف شهري', 'Twice a month'], monthly: ['شهري', 'Monthly'] };
