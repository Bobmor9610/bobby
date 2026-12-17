import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import BankImportForm from './BankImportForm';
import ReceiptsPanel from './ReceiptsPanel';
import { money, num } from './shared';

const CHECK_WORDS = { ok: ['مطابق', 'OK'], mismatch: ['غير مطابق', 'Mismatch'], unavailable: ['غير متاح', 'Unavailable'] };

// Bank imports (with their balance check), the import form, and the open receipts.
export default function CollectionsSection({ lang = 'ar', readOnly = false, lookups }) {
  const ar = lang === 'ar';
  const [state, setState] = useState({ loading: true, error: false, items: [] });
  const load = useCallback(() => repository.bankImports({ limit: 50 }).then(
    (r) => setState({ loading: false, error: false, items: r || [] }), () => setState((s) => ({ ...s, loading: false, error: true }))), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div data-testid="section-collections">
      {!readOnly ? <BankImportForm lang={lang} lookups={lookups} onImported={load} /> : null}
      <section>
        <h3>{ar ? 'الكشوف المستوردة' : 'Imported statements'}</h3>
        {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل الكشوف.' : 'The imports could not be loaded.'}</p> : (
          <table>
            <thead><tr>{(ar ? ['الملف', 'من', 'إلى', 'الأسطر', 'جديد', 'موجود', 'مطابقة الرصيد', 'الفرق'] : ['File', 'From', 'To', 'Lines', 'New', 'Existing', 'Balance check', 'Difference']).map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{state.items.map((i) => {
              const bad = i.balanceCheck === 'mismatch';
              return (
                <tr key={i.importId} data-testid={`import-row-${i.importId}`} data-mismatch={String(bad)} className={bad ? 'aw2-state-bad' : undefined}>
                  <td>{i.fileName}</td><td>{i.periodFrom}</td><td>{i.periodTo}</td><td>{num(i.lineCount, lang)}</td><td>{num(i.newCount, lang)}</td><td>{num(i.existingCount, lang)}</td>
                  <td>{CHECK_WORDS[i.balanceCheck]?.[ar ? 0 : 1] || i.balanceCheck}</td><td>{i.balanceDifference ? money(i.balanceDifference, lang) : '—'}</td>
                </tr>);
            })}</tbody>
          </table>)}
      </section>
      <ReceiptsPanel lang={lang} readOnly={readOnly} lookups={lookups} />
    </div>
  );
}
