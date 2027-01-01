import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  READINESS_LABELS, READINESS_STATE_LABELS, SITE_STATUS_LABELS, workProjectsApi, workProjectsErrorMessage,
} from '../../services/workProjectsApi';
import { asciiDigits, SITE_TYPE_LABELS, SITE_STATUS_TONES } from './labels';
import { closeOnEscape } from './ReasonDialog';
import useWorkCommand from './useWorkCommand';
import WorkSiteForm from './WorkSiteForm';
import WorkSiteImport from './WorkSiteImport';
import './workProjects.css';

// set_work_site_readiness takes at most this many sites, and only these six conditions.
const BULK_MAX = 500;
const NOTE_MAX = 500;
const MANUAL_KEYS = Object.keys(READINESS_LABELS).filter((key) => !['ac_delivered', 'no_blocking_issue'].includes(key));
const SET_STATES = ['ok', 'missing', 'n_a'];

const searchKey = (value) => asciiDigits(value).toLowerCase();

// installed / planned, where planned leaves out cancelled units.
function lineCell(site, code) {
  const line = (site.lines || []).find((item) => item.code === code);
  return line ? `${line.installedQty} / ${line.plannedQty - line.cancelledQty}` : '—';
}

function ReadinessCell({ site }) {
  const { readiness } = site;
  if (!readiness || site.lifecycle !== 'open') return '—';
  const { ready, missing = [], override } = readiness;
  let pill = ['is-muted', 'لم يُفحص'];
  if (override) pill = ['is-info', 'تجاوز', `تجاوز: ${override}`];
  else if (ready) pill = ['is-ok', 'جاهز'];
  else if (missing.length) pill = ['is-warn', `ينقصه ${missing.length}`, missing.map((key) => READINESS_LABELS[key] || key).join('، ')];
  const [tone, label, title] = pill;
  return (
    <span aria-label={override ? title : undefined} className={`work-pill work-readiness-cell ${tone}`} title={title}>{label}</span>
  );
}

// Only the conditions that were changed from «بدون تغيير» are sent.
function BulkDialog({ count, hiddenHint, busy, error, onConfirm, onClose }) {
  const [conditions, setConditions] = useState({});
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const title = `تحديد الشروط لـ ${count} موقع`;
  const change = (event) => {
    const { name, value } = event.target;
    setConditions(({ [name]: previous, ...rest }) => (value ? { ...rest, [name]: value } : rest));
  };
  const confirm = () => {
    if (!Object.keys(conditions).length) { setProblem('اختر شرطاً واحداً على الأقل.'); return; }
    setProblem('');
    onConfirm(conditions, note.trim());
  };
  return (
    <div aria-label={title} className="panel work-dialog" onKeyDown={closeOnEscape(onClose, busy)} role="dialog">
      <h3>{title}</h3>
      {hiddenHint ? <p className="work-muted">{hiddenHint}</p> : null}
      <div className="work-form-row">
        {MANUAL_KEYS.map((key, index) => (
          <label className="work-file" key={key}>
            {READINESS_LABELS[key]}
            <select autoFocus={index === 0} name={key} onChange={change} value={conditions[key] || ''}>
              <option value="">بدون تغيير</option>
              {SET_STATES.map((state) => <option key={state} value={state}>{READINESS_STATE_LABELS[state]}</option>)}
            </select>
          </label>
        ))}
      </div>
      <label className="work-file">
        ملاحظة
        <textarea maxLength={NOTE_MAX} name="note" onChange={(event) => setNote(event.target.value)} rows={2} value={note} />
      </label>
      {problem ? <p className="work-error" role="alert">{problem}</p> : null}
      {error ? <p className="work-error" role="alert">{error}</p> : null}
      <div className="work-actions">
        <button className="btn-primary" disabled={busy} onClick={confirm} type="button">تأكيد</button>
        <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
      </div>
    </div>
  );
}

export default function WorkSitesPage({ project, areas, equipmentTypes }) {
  const [sites, setSites] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ filterArea: '', filterType: '', filterStatus: '', filterText: '' });
  // null, { kind: 'add' }, { kind: 'import' } or { kind: 'edit', detail }.
  const [panel, setPanel] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState(false);
  const active = project.status === 'active';

  const load = useCallback(() => workProjectsApi.listSites(project.id)
    .then((data) => { setSites(data.sites || []); setError(''); })
    .catch((failure) => setError(workProjectsErrorMessage(failure))), [project.id]);

  useEffect(() => { load(); }, [load]);
  const command = useWorkCommand(load);

  const change = (event) => {
    const { name, value } = event.target;
    setFilters((current) => ({ ...current, [name]: value }));
  };

  const edit = async (siteId) => {
    setError('');
    try {
      setPanel({ kind: 'edit', detail: await workProjectsApi.readSite(siteId) });
    } catch (failure) {
      setError(workProjectsErrorMessage(failure));
    }
  };

  const done = () => { setPanel(null); load(); };
  const areaName = (id) => areas.find((area) => area.id === id)?.name || '—';

  const text = searchKey(filters.filterText.trim());
  const shown = (sites || []).filter((site) => (!filters.filterArea || String(site.areaId) === filters.filterArea)
    && (!filters.filterType || site.siteType === filters.filterType)
    && (!filters.filterStatus || site.status === filters.filterStatus)
    && (!text || searchKey(site.name).includes(text) || searchKey(site.siteCode).includes(text)));

  // A site that was cancelled or closed since it was ticked drops out.
  const chosen = active
    ? (sites || []).filter((site) => site.lifecycle === 'open' && selected.has(site.id)).map((site) => site.id) : [];
  const tooMany = chosen.length > BULK_MAX;
  // A filter keeps the selection, so say how much of it is out of sight.
  const visible = new Set(shown.map((site) => site.id));
  const hidden = chosen.filter((siteId) => !visible.has(siteId)).length;
  const hiddenHint = hidden ? `منها ${hidden} غير ظاهرة بالتصفية` : '';
  const toggle = (siteId) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(siteId)) next.add(siteId);
    return next;
  });
  // The header checkbox: the open sites the filters show. Past the limit, the bulk button disables itself.
  const shownOpen = shown.filter((site) => site.lifecycle === 'open').map((site) => site.id);
  const allShown = shownOpen.length > 0 && shownOpen.every((siteId) => selected.has(siteId));
  const toggleShown = () => setSelected((current) => {
    const next = new Set(current);
    shownOpen.forEach((siteId) => (allShown ? next.delete(siteId) : next.add(siteId)));
    return next;
  });
  const openBulk = (open) => { command.clearError(); setBulk(open); };
  const clearSelection = () => { openBulk(false); setSelected(new Set()); };
  const setReadiness = async (conditions, note) => {
    const done = await command.run({
      key: 'bulk',
      intent: [chosen, conditions, note],
      body: () => ({ siteIds: chosen, conditions, note }),
      call: (body, options) => workProjectsApi.setReadiness(project.id, body.siteIds, body.conditions, body.note, options),
    });
    if (!done?.result) return;
    setBulk(false);
    setSelected(new Set());
  };

  const forms = { areas, equipmentTypes, projectId: project.id, onCancel: () => setPanel(null) };

  return (
    <div className="work-sites">
      <header className="panel work-title-row">
        <h2>المواقع</h2>
        {active ? (
          <div className="work-actions">
            <button className="btn-primary" onClick={() => setPanel({ kind: 'add' })} type="button">إضافة موقع</button>
            <button className="btn-light" onClick={() => setPanel({ kind: 'import' })} type="button">رفع ملف</button>
          </div>
        ) : null}
      </header>

      {panel?.kind === 'add' ? <WorkSiteForm {...forms} onSaved={done} /> : null}
      {panel?.kind === 'edit' ? <WorkSiteForm {...forms} detail={panel.detail} key={panel.detail.site.id} onSaved={done} /> : null}
      {panel?.kind === 'import' ? <WorkSiteImport {...forms} onDone={done} /> : null}

      <section className="panel">
        <div className="work-filters">
          <label>
            المنطقة
            <select name="filterArea" onChange={change} value={filters.filterArea}>
              <option value="">الكل</option>
              {areas.map((area) => <option key={area.id} value={String(area.id)}>{area.name}</option>)}
            </select>
          </label>
          <label>
            النوع
            <select name="filterType" onChange={change} value={filters.filterType}>
              <option value="">الكل</option>
              {Object.entries(SITE_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            الحالة
            <select name="filterStatus" onChange={change} value={filters.filterStatus}>
              <option value="">الكل</option>
              {Object.entries(SITE_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            بحث
            <input name="filterText" onChange={change} placeholder="الاسم أو الرمز" type="search" value={filters.filterText} />
          </label>
        </div>

        {active && sites ? (
          <div className="work-actions work-bulk">
            <button className="btn-light" disabled={!chosen.length || tooMany || command.busy} onClick={() => openBulk(true)} type="button">
              {`تحديد الشروط للمحدد (${chosen.length})`}
            </button>
            {chosen.length ? (
              <button className="btn-light" disabled={command.busy} onClick={clearSelection} type="button">إلغاء التحديد</button>
            ) : null}
            {hiddenHint ? <span className="work-muted">{hiddenHint}</span> : null}
            {tooMany ? <span className="work-muted">{`الحد ${BULK_MAX} موقع في المرة`}</span> : null}
          </div>
        ) : null}
        {bulk && chosen.length ? (
          <BulkDialog busy={command.busy} count={chosen.length} error={command.error} hiddenHint={hiddenHint} onClose={() => openBulk(false)} onConfirm={setReadiness} />
        ) : null}

        {error ? <p className="work-error" role="alert">{error}</p> : null}
        {!sites && !error ? <p className="work-muted" role="status">جارٍ التحميل...</p> : null}
        {sites ? (
          <div className="work-table">
            <table>
              <thead>
                <tr>
                  {active ? (
                    <th className="work-select">
                      <input aria-label="تحديد كل المواقع الظاهرة" checked={allShown} disabled={!shownOpen.length} onChange={toggleShown} type="checkbox" />
                    </th>
                  ) : null}
                  <th>الرمز</th>
                  <th>الاسم</th>
                  <th>النوع</th>
                  <th>المنطقة</th>
                  {equipmentTypes.map((type) => <th key={type.code}>{type.labelAr}</th>)}
                  <th>الحالة</th>
                  <th>الجاهزية</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((site) => (
                  <tr key={site.id}>
                    {active ? (
                      <td className="work-select">
                        {site.lifecycle === 'open' ? (
                          <input aria-label={`تحديد ${site.name}`} checked={selected.has(site.id)} onChange={() => toggle(site.id)} type="checkbox" />
                        ) : null}
                      </td>
                    ) : null}
                    <td>{site.siteCode}</td>
                    <td><Link to={String(site.id)}>{site.name}</Link></td>
                    <td>{SITE_TYPE_LABELS[site.siteType] || site.siteType}</td>
                    <td>{areaName(site.areaId)}</td>
                    {equipmentTypes.map((type) => <td key={type.code}>{lineCell(site, type.code)}</td>)}
                    <td><span className={`work-pill ${SITE_STATUS_TONES[site.status] || ''}`}>{SITE_STATUS_LABELS[site.status] || site.status}</span></td>
                    <td><ReadinessCell site={site} /></td>
                    <td>
                      {active && site.lifecycle === 'open'
                        ? <button className="btn-light" onClick={() => edit(site.id)} type="button">تعديل</button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length ? <p className="work-muted">{sites.length ? 'لا توجد مواقع مطابقة.' : 'لا توجد مواقع بعد.'}</p> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
