import { useEffect, useMemo, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';

export const SECTIONS = ['exceptions', 'rules', 'claims', 'collections', 'settlements'];
export const SECTION_TITLES = {
  exceptions: ['الاستثناءات', 'Exceptions'],
  rules: ['قواعد الأسعار', 'Price rules'],
  claims: ['مطالبات العملاء', 'Customer claims'],
  collections: ['التحصيلات', 'Collections'],
  settlements: ['تسويات المقاولين', 'Contractor settlements'],
};

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toArabic = (s) => s.replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);

// Formats a money string such as "-1234.5" or "1234.50" with two decimals and thousands grouping, by string work only
// (never Number arithmetic, so no rounding). Arabic digits and separators when lang is 'ar'. Non-money input shows '—'.
export function money(text, lang = 'ar') {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!match) return '—';
  const [, sign, whole, frac = ''] = match;
  const grouped = whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const out = `${grouped}.${frac.padEnd(2, '0')}`;
  const signed = sign && /[1-9]/.test(out) ? `-${out}` : out;
  return lang === 'ar' ? toArabic(signed).replace(/,/g, '٬').replace(/\./g, '٫') : signed;
}

// Numbers (counts, days) in the page language.
export const num = (value, lang = 'ar') => (value === null || value === undefined ? '—' : lang === 'ar' ? toArabic(String(value)) : String(value));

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
