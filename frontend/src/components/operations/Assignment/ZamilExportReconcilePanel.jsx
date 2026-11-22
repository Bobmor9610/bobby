import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import coreRepository from '../../../repositories/coreRepository';
import { readZamilExportRows } from '../../../utils/zamilExportCsv';

const COPY = {
  ar: {
    title: 'مطابقة ملف الزامل',
    hint: 'ارفع ملف CSV المصدّر من الزامل لمعرفة الطلبات الناقصة واختلاف الحالات. لا يغيّر هذا أي طلب، ولا تغادر بيانات العملاء جهازك: يُرسل رقم أمر العمل وحالته فقط.',
    choose: 'اختر ملف CSV',
    working: 'جارٍ المطابقة…',
    summary: (r) => `في الملف ${r.uniqueWorkOrders} أمر عمل. وُجد ${r.matched}، ونقص ${r.missingCount}، واختلفت حالة ${r.statusDifferenceCount}.`,
    stale: 'الملف لقطة بتاريخ تنزيله، فقد تعود بعض الفروق إلى تحديثات أحدث منه. نزّل ملفًا جديدًا قبل اتخاذ قرار.',
    missing: 'أوامر عمل غير موجودة لدينا',
    differs: 'حالات مختلفة',
    file: 'في الملف',
    stored: 'لدينا',
    limited: 'تعرض أول 200 فقط.',
    errors: {
      ZAMIL_EXPORT_COLUMNS_MISSING: 'هذا ليس ملف تصدير الزامل: لم أجد عمودي WO ID وStatus.',
      ZAMIL_EXPORT_EMPTY: 'الملف فارغ.',
      ZAMIL_EXPORT_UNREADABLE: 'تعذرت قراءة الملف، وقد يكون ناقصًا.',
      default: 'تعذرت المطابقة. لم يتغير أي طلب.',
    },
  },
  en: {
    title: 'Zamil file reconciliation',
    hint: 'Upload the CSV exported from Zamil to find missing orders and status differences. Nothing changes, and customer data stays on your device: only the work order number and status are sent.',
    choose: 'Choose CSV file',
    working: 'Comparing…',
    summary: (r) => `${r.uniqueWorkOrders} work orders in the file: ${r.matched} found, ${r.missingCount} missing, ${r.statusDifferenceCount} with a different status.`,
    stale: 'The file is a snapshot from when it was downloaded, so newer updates can explain differences. Download a fresh file before acting.',
    missing: 'Work orders we do not have',
    differs: 'Status differences',
    file: 'File',
    stored: 'Ours',
    limited: 'Showing the first 200 only.',
    errors: {
      ZAMIL_EXPORT_COLUMNS_MISSING: 'This is not a Zamil export: WO ID and Status columns are missing.',
      ZAMIL_EXPORT_EMPTY: 'The file is empty.',
      ZAMIL_EXPORT_UNREADABLE: 'The file could not be read and may be incomplete.',
      default: 'Comparison failed. No order changed.',
    },
  },
};

export default function ZamilExportReconcilePanel({ lang = 'ar', ordersPath = '' }) {
  const copy = COPY[lang] || COPY.ar;
  const [state, setState] = useState({ status: 'idle' });

  const onFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setState({ status: 'working' });
    try {
      const rows = readZamilExportRows(await file.text());
      const result = await coreRepository.operations.reconcileZamilExport(rows);
      setState({ status: 'done', result });
    } catch (error) {
      setState({ status: 'failed', message: copy.errors[error?.message] || copy.errors.default });
    }
  };

  const result = state.result;
  return (
    <section aria-label={copy.title} className="panel ops-section-panel">
      <div className="panel-header">
        <div>
          <h3>{copy.title}</h3>
          <p>{copy.hint}</p>
        </div>
        <label className="btn-light">
          {copy.choose}
          <input accept=".csv,text/csv" className="sr-only" disabled={state.status === 'working'} onChange={onFile} type="file" />
        </label>
      </div>
      {state.status === 'working' ? <p role="status">{copy.working}</p> : null}
      {state.status === 'failed' ? <p role="alert">{state.message}</p> : null}
      {result ? (
        <div>
          <p role="status">{copy.summary(result)}</p>
          <p><small>{copy.stale}</small></p>
          {result.missing?.length ? (
            <details>
              <summary>{copy.missing} ({result.missingCount})</summary>
              <p>{result.missing.join('، ')}</p>
              {result.missingCount > result.missing.length ? <small>{copy.limited}</small> : null}
            </details>
          ) : null}
          {result.statusDifferences?.length ? (
            <details>
              <summary>{copy.differs} ({result.statusDifferenceCount})</summary>
              <ul className="list-none space-y-1 p-0">
                {result.statusDifferences.map((row) => (
                  <li key={row.wo}>
                    <Link to={`${ordersPath}/${row.orderId}`}>{row.wo}</Link>
                    {` · ${copy.file}: ${row.fileStatus} · ${copy.stored}: ${row.zamilStatus || '—'}`}
                  </li>
                ))}
              </ul>
              {result.statusDifferenceCount > result.statusDifferences.length ? <small>{copy.limited}</small> : null}
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
