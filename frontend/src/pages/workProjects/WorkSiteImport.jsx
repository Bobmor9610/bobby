import React, { useState } from 'react';
import { newRequestId, workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import './workProjects.css';

// The most sites one add call takes (WORK_LIMITS.sitesPerCall in edge-api/src/services/workProjectsInput.js).
const CHUNK = 500;

const DUPLICATE_NOTES = Object.freeze({
  code: () => 'مكرر: رمز موقع قائم',
  in_file: (duplicate) => `مكرر داخل الملف مع الصف ${duplicate.rowNumber}`,
  name_area: () => 'مكرر: الاسم نفسه في المنطقة نفسها',
  distance: () => 'قريب من موقع قائم',
});

const importable = (row) => Boolean(row.site) && !row.errors.length;

// Rows that bring their own code go first: a system code (from 90001) given to an earlier chunk
// could otherwise take a code that a row of a later chunk brings.
const codesFirst = (rows) => [...rows.filter((row) => row.site.siteCode), ...rows.filter((row) => !row.site.siteCode)];

// Each chunk keeps its id, so sending it again after a failure cannot add its sites twice.
const planChunks = (rows) => {
  const chunks = [];
  for (let start = 0; start < rows.length; start += CHUNK) {
    chunks.push({ rows: rows.slice(start, start + CHUNK), clientRequestId: newRequestId(), state: 'pending', count: 0, error: '' });
  }
  return chunks;
};

function chunkLine(chunk, index) {
  const head = `الدفعة ${index + 1} (${chunk.rows.length} صف): `;
  if (chunk.state === 'done') return `${head}أضيف ${chunk.count}`;
  if (chunk.state === 'failed') return `${head}تعذر الإرسال: ${chunk.error}`;
  return `${head}لم تُرسل`;
}

export default function WorkSiteImport({ projectId, areas, equipmentTypes, onDone, onCancel }) {
  const [preview, setPreview] = useState(null);
  const [ticked, setTicked] = useState(() => new Set());
  const [chunks, setChunks] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const areaName = (id) => areas.find((area) => area.id === id)?.name || '—';

  const choose = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    setPreview(null);
    setChunks(null);
    try {
      const result = await workProjectsApi.previewImport(projectId, file);
      setPreview(result);
      // A possible duplicate waits for the user's decision.
      setTicked(new Set(result.rows.filter((row) => importable(row) && !row.duplicateOf).map((row) => row.rowNumber)));
    } catch (failure) {
      setError(workProjectsErrorMessage(failure));
    }
    setBusy(false);
  };

  const locked = Boolean(chunks) || busy;
  const toggle = (rowNumber) => setTicked((current) => {
    const next = new Set(current);
    if (next.has(rowNumber)) next.delete(rowNumber); else next.add(rowNumber);
    return next;
  });
  const candidates = preview ? preview.rows.filter(importable) : [];
  const allTicked = candidates.length > 0 && candidates.every((row) => ticked.has(row.rowNumber));
  const toggleAll = () => setTicked(allTicked ? new Set() : new Set(candidates.map((row) => row.rowNumber)));

  // Chunks are sent one after another; the first failure stops the rest until the user retries.
  const send = async (plan) => {
    setBusy(true);
    const next = [...plan];
    for (let index = 0; index < next.length; index += 1) {
      if (next[index].state === 'done') continue;
      const chunk = next[index];
      try {
        const result = await workProjectsApi.addSites(projectId, chunk.rows.map((row) => row.site), preview.format,
          { clientRequestId: chunk.clientRequestId });
        next[index] = { ...chunk, state: 'done', count: result?.count ?? chunk.rows.length, error: '' };
      } catch (failure) {
        next[index] = { ...chunk, state: 'failed', error: workProjectsErrorMessage(failure) };
        break;
      }
    }
    setChunks(next);
    setBusy(false);
  };

  const commit = () => send(planChunks(codesFirst(preview.rows.filter((row) => importable(row) && ticked.has(row.rowNumber)))));
  const ignored = preview?.columns?.ignored || [];

  const added = chunks ? chunks.reduce((sum, chunk) => sum + (chunk.state === 'done' ? chunk.count : 0), 0) : 0;
  const finished = chunks?.every((chunk) => chunk.state === 'done');
  const quantityOf = (row, code) => row.site?.lines.find((line) => line.equipmentTypeCode === code)?.plannedQty ?? '—';

  return (
    <section className="panel work-import">
      <h2>رفع ملف المواقع</h2>
      <p className="work-muted">ملف Excel بورقة واحدة، أو ملف التصدير من التطبيق المحلي. لا يُحفظ شيء قبل الإضافة.</p>
      <label className="work-file">
        اختر الملف
        <input accept=".xlsx" disabled={locked} onChange={choose} type="file" />
      </label>
      {busy && !preview ? <p className="work-muted" role="status">جارٍ قراءة الملف...</p> : null}
      {error ? <p className="work-error" role="alert">{error}</p> : null}

      {preview ? (
        <>
          <p className="work-muted">
            {`الصفوف ${preview.totals.rows} · الصالحة ${preview.totals.valid} · فيها أخطاء ${preview.totals.withErrors} · مكررة محتملة ${preview.totals.duplicates}`}
          </p>
          {ignored.length ? (
            <p className="work-import-ignored work-issue-warning">{`أعمدة لم تُقرأ ولن تُحفظ بياناتها: ${ignored.join('، ')}`}</p>
          ) : null}
          <div className="work-table">
            <table>
              <thead>
                <tr>
                  <th><input aria-label="تحديد كل الصفوف الصالحة" checked={allTicked} disabled={locked || !candidates.length} onChange={toggleAll} type="checkbox" /></th>
                  <th>الصف</th>
                  <th>الاسم</th>
                  <th>المنطقة</th>
                  {equipmentTypes.map((type) => <th key={type.code}>{type.labelAr}</th>)}
                  <th>الملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr className={row.errors.length ? 'work-row-error' : ''} data-row={row.rowNumber} key={row.rowNumber}>
                    <td>
                      <input
                        aria-label={`الصف ${row.rowNumber}`}
                        checked={importable(row) && ticked.has(row.rowNumber)}
                        data-row={row.rowNumber}
                        disabled={locked || !importable(row)}
                        onChange={() => toggle(row.rowNumber)}
                        type="checkbox"
                      />
                    </td>
                    <td>{row.rowNumber}</td>
                    <td>{row.site?.name || '—'}</td>
                    <td>{row.site ? areaName(row.site.areaId) : '—'}</td>
                    {equipmentTypes.map((type) => <td key={type.code}>{quantityOf(row, type.code)}</td>)}
                    <td>
                      {row.errors.map((message, index) => <div className="work-issue-error" key={`e${index}`}>{message}</div>)}
                      {row.warnings.map((message, index) => <div className="work-issue-warning" key={`w${index}`}>{message}</div>)}
                      {row.duplicateOf ? <div className="work-issue-duplicate">{(DUPLICATE_NOTES[row.duplicateOf.kind] || (() => 'مكرر محتمل'))(row.duplicateOf)}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {chunks ? (
        <div className="work-import-summary" role="status">
          <p><b>{`أضيف ${added} موقعاً`}</b></p>
          <ul>{chunks.map((chunk, index) => <li key={chunk.clientRequestId}>{chunkLine(chunk, index)}</li>)}</ul>
        </div>
      ) : null}

      <div className="work-actions">
        {preview && !chunks ? (
          <button className="btn-primary" disabled={busy || !ticked.size} onClick={commit} type="button">{`إضافة المواقع المحددة (${ticked.size})`}</button>
        ) : null}
        {chunks && !finished ? (
          <button className="btn-primary" disabled={busy} onClick={() => send(chunks)} type="button">إعادة إرسال الدفعات المتبقية</button>
        ) : null}
        {finished ? <button className="btn-primary" onClick={onDone} type="button">تم</button> : null}
        {!finished ? <button className="btn-light" disabled={busy} onClick={chunks ? onDone : onCancel} type="button">إلغاء</button> : null}
      </div>
    </section>
  );
}
