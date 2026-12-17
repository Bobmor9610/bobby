import React, { useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { awV2Message } from '../../utils/awV2';
import { MAX_STATEMENT_BYTES, money, num, useSectionCtx } from './shared';

const ERROR_WORDS = {
  FILE_EMPTY: ['الملف فارغ', 'The file is empty'], FILE_TOO_LARGE: ['الملف كبير جدًا', 'The file is too large'], HEADER_NOT_FOUND: ['لم يُعثر على صف العناوين', 'No header row found'],
  AMOUNT_INVALID: ['مبلغ غير صالح', 'Invalid amount'], AMOUNT_BOTH_SIDES: ['مدين ودائن معًا', 'Debit and credit together'], BALANCE_INVALID: ['رصيد غير صالح', 'Invalid balance'],
  DATE_INVALID: ['تاريخ غير صالح', 'Invalid date'], TOO_MANY_LINES: ['عدد الأسطر كبير جدًا', 'Too many lines'], NO_TRANSACTIONS: ['لا توجد حركات', 'No transactions'],
};
const WARNING_WORDS = { BALANCE_CHAIN_BROKEN: ['سلسلة الأرصدة غير متصلة؛ تحقق من ترتيب الأسطر', 'The balance chain is broken; check the line order'] };

// Choose a profile (Al Rajhi by default) and a CSV file, preview it (writes nothing), and import it only after an error-free preview of that same file and profile.
export default function BankImportForm({ lang = 'ar', lookups, onImported }) {
  const ar = lang === 'ar';
  const [profileId, setProfileId] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null); // { file, profileId, data } | { failed: true }
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState('');
  const { ctx, message } = useSectionCtx(lang, () => {});
  const importCmd = useFinanceCommand(ctx, 'bank-import', { onApplied: (r) => { setResult(r); setPreview(null); onImported?.(); } });
  const idArg = profileId ? Number(profileId) : undefined;
  const clean = preview?.data?.ok && !(preview.data.errors || []).length && preview.file === file && preview.profileId === profileId;
  const reset = () => { importCmd.touch(); setPreview(null); setResult(null); };
  const runPreview = async () => {
    setBusy(true); setResult(null);
    try { setPreview({ file, profileId, data: await repository.bankImportPreview(file, { profileId: idArg }) }); } catch { setPreview({ failed: true }); } finally { setBusy(false); }
  };
  const p = preview?.data?.preview;
  const errorText = (e) => `${e.row ? (ar ? `سطر ${num(e.row, lang)}` : `Row ${e.row}`) : (ar ? 'الملف' : 'File')}: ${ERROR_WORDS[e.code] ? ERROR_WORDS[e.code][ar ? 0 : 1] : e.code}`;
  return (
    <section className="panel" data-testid="bank-import">
      <h3>{ar ? 'استيراد كشف الحساب' : 'Import bank statement'}</h3>
      <label className="aw2-field"><span>{ar ? 'الملف الشخصي للبنك' : 'Bank profile'}</span>
        <select name="profileId" value={profileId} onChange={(e) => { setProfileId(e.target.value); reset(); }}>
          <option value="">{ar ? 'الراجحي (الافتراضي)' : 'Al Rajhi (default)'}</option>
          {(lookups.bankProfiles || []).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}</select></label>
      <label className="aw2-field"><span>{ar ? 'الملف (CSV)' : 'File (CSV)'}</span>
        <input name="statementFile" type="file" accept=".csv,text/csv" onChange={(e) => {
          const chosen = e.target.files?.[0] || null;
          setFile(chosen); reset();
          setFileError(chosen && chosen.size > MAX_STATEMENT_BYTES ? awV2Message({ response: { status: 413, data: { code: 'INST_STATEMENT_TOO_LARGE' } } }, lang) : '');
        }} /></label>
      <button type="button" disabled={!file || busy || Boolean(fileError)} onClick={runPreview}>{ar ? 'معاينة' : 'Preview'}</button>
      <button type="button" disabled={!clean || importCmd.busy}
        onClick={() => importCmd.run(() => ({ file, profileId: idArg }), (body, key) => repository.bankImport(body.file, { profileId: body.profileId }, key))}>{ar ? 'استيراد' : 'Import'}</button>
      {fileError ? <p role="alert" className="aw2-error">{fileError}</p> : null}
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {preview?.failed ? <p role="alert" className="aw2-error">{ar ? 'تعذّرت المعاينة.' : 'The preview failed.'}</p> : null}
      {p ? (
        <div data-testid="import-preview">
          <p>{ar ? 'عدد الأسطر' : 'Lines'}: {num(p.lineCount, lang)} · {ar ? 'إجمالي الداخل' : 'Total in'}: {money(p.totalIn, lang)} · {ar ? 'إجمالي الخارج' : 'Total out'}: {money(p.totalOut, lang)}</p>
          <p>{ar ? 'الرصيد الافتتاحي' : 'Opening'}: {money(p.openingBalance, lang)} · {ar ? 'الرصيد الختامي' : 'Closing'}: {money(p.closingBalance, lang)}</p>
          {p.skipped > 0 ? <p>{ar ? `أسطر متجاهَلة (ملخصات أو بلا مبلغ): ${num(p.skipped, lang)}` : `Skipped lines (summaries or no amount): ${p.skipped}`}</p> : null}
          {(preview.data.warnings || []).length ? <ul>{preview.data.warnings.map((w, i) => <li key={i} data-testid="import-warning" role="status">{WARNING_WORDS[w.code] ? WARNING_WORDS[w.code][ar ? 0 : 1] : w.code}</li>)}</ul> : null}
          {(preview.data.errors || []).length ? <ul>{preview.data.errors.map((e, i) => <li key={i} data-testid="import-error" role="alert">{errorText(e)}</li>)}</ul> : null}
        </div>) : null}
      {result ? (
        <p data-testid="import-result" role="status">
          {ar ? `جديد ${num(result.newCount, lang)} · موجود مسبقًا ${num(result.existingCount, lang)}` : `New ${result.newCount} · already present ${result.existingCount}`}
          {result.alreadyImported ? (ar ? ' · الملف مستورد من قبل' : ' · file was already imported') : ''}</p>) : null}
    </section>
  );
}
