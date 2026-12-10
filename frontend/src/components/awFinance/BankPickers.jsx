import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { awV2Message } from '../../utils/awV2';

// Contractors are the people who have payables (a custody always creates one), read once with paging. Used for the picker
// and to print a name instead of an id in the bank table. A failed read leaves the list empty; the picker says so.
export function useContractors(lang) {
  const [list, setList] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const fetchPage = useCallback((next) => {
    seq.current += 1;
    const n = seq.current;
    return Promise.resolve().then(() => finance.payables(next ? { cursor: next } : {})).then((d) => {
      if (n !== seq.current) return;
      setList((old) => {
        const known = new Set(old.map((c) => c.id));
        const add = [];
        (d?.items || []).forEach((p) => {
          if (p.contractorTechnicianId && !known.has(p.contractorTechnicianId)) { known.add(p.contractorTechnicianId); add.push({ id: p.contractorTechnicianId, name: p.contractorName || '' }); }
        });
        return [...old, ...add];
      });
      setCursor(d?.nextCursor || null); setError('');
    }).catch((e) => { if (n === seq.current) setError(awV2Message(e, lang)); });
  }, [lang]);
  useEffect(() => { fetchPage(null); return () => { seq.current += 1; }; }, [fetchPage]);
  return { list, cursor, error, loadMore: () => fetchPage(cursor) };
}

export const contractorName = (contractors, id, ar) => {
  const found = contractors.find((c) => c.id === id);
  return found?.name || `${ar ? 'مقاول' : 'Contractor'} #${id}`;
};

export function ContractorPicker({ lang, contractors, value, onChange, disabled, invalid, describedBy }) {
  const ar = lang === 'ar';
  const { list, cursor, error, loadMore } = contractors;
  return <div>
    <label>{ar ? 'المقاول' : 'Contractor'}
      <select name="contractor" value={value ? String(value.id) : ''} disabled={disabled} aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onChange={(e) => onChange(list.find((c) => String(c.id) === e.target.value) || null)}>
        <option value="">{ar ? 'اختر المقاول' : 'Choose the contractor'}</option>
        {list.map((c) => <option key={c.id} value={c.id}>{c.name || `#${c.id}`}</option>)}
      </select></label>
    {cursor ? <button type="button" className="btn-light" data-action="more-contractors" disabled={disabled} onClick={loadMore}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    {error ? <span className="form-error" role="alert">{error}</span> : null}
    {!error && list.length === 0 ? <span className="aw2-hint">{ar ? 'لا يوجد مقاولون لديهم مستحقات بعد.' : 'No contractor has payables yet.'}</span> : null}
  </div>;
}

// Customer account picker: search by name, VAT number or CR, choose from the page, load more. Never a typed id.
export function CustomerPicker({ lang, value, onChange, disabled }) {
  const ar = lang === 'ar';
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const term = useRef('');
  const fetchPage = useCallback((text, next) => {
    seq.current += 1;
    const n = seq.current;
    return Promise.resolve().then(() => finance.customers(text, next)).then((d) => {
      if (n !== seq.current) return;
      setItems((old) => (next ? [...old, ...(d?.items || [])] : (d?.items || []))); setCursor(d?.nextCursor || null); setError('');
    }).catch((e) => { if (n === seq.current) setError(awV2Message(e, lang)); });
  }, [lang]);
  useEffect(() => { fetchPage('', null); return () => { seq.current += 1; }; }, [fetchPage]);
  const search = () => { term.current = q; fetchPage(q, null); };
  const options = value && !items.some((a) => a.id === value.id) ? [value, ...items] : items;
  return <div>
    <label>{ar ? 'بحث عن حساب عميل' : 'Search customer accounts'}
      <input name="customerSearch" value={q} disabled={disabled} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} /></label>
    <button type="button" className="btn-light" data-action="customer-search" disabled={disabled} onClick={search}>{ar ? 'بحث' : 'Search'}</button>
    <label>{ar ? 'حساب العميل' : 'Customer account'}
      <select name="customerAccount" value={value ? String(value.id) : ''} disabled={disabled}
        onChange={(e) => onChange(options.find((a) => String(a.id) === e.target.value) || null)}>
        <option value="">{ar ? 'بدون حساب' : 'No account'}</option>
        {options.map((a) => <option key={a.id} value={a.id}>{a.legalName}</option>)}
      </select></label>
    {cursor ? <button type="button" className="btn-light" data-action="more-customers" disabled={disabled} onClick={() => fetchPage(term.current, cursor)}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    {error ? <span className="form-error" role="alert">{error}</span> : null}
  </div>;
}
