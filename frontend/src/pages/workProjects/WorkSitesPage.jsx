import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SITE_STATUS_LABELS, workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import { asciiDigits, SITE_TYPE_LABELS } from './labels';
import WorkSiteForm from './WorkSiteForm';
import WorkSiteImport from './WorkSiteImport';
import './workProjects.css';

const STATUS_TONES = Object.freeze({ new: 'is-info', in_progress: 'is-warn', installed: 'is-ok', cancelled: 'is-bad', closed: 'is-muted' });

const searchKey = (value) => asciiDigits(value).toLowerCase();

// installed / planned, where planned leaves out cancelled units.
function lineCell(site, code) {
  const line = (site.lines || []).find((item) => item.code === code);
  return line ? `${line.installedQty} / ${line.plannedQty - line.cancelledQty}` : '—';
}

export default function WorkSitesPage({ project, areas, equipmentTypes }) {
  const [sites, setSites] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ filterArea: '', filterType: '', filterStatus: '', filterText: '' });
  // null, { kind: 'add' }, { kind: 'import' } or { kind: 'edit', detail }.
  const [panel, setPanel] = useState(null);
  const active = project.status === 'active';

  const load = useCallback(() => workProjectsApi.listSites(project.id)
    .then((data) => { setSites(data.sites || []); setError(''); })
    .catch((failure) => setError(workProjectsErrorMessage(failure))), [project.id]);

  useEffect(() => { load(); }, [load]);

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

        {error ? <p className="work-error" role="alert">{error}</p> : null}
        {!sites && !error ? <p className="work-muted" role="status">جارٍ التحميل...</p> : null}
        {sites ? (
          <div className="work-table">
            <table>
              <thead>
                <tr>
                  <th>الرمز</th>
                  <th>الاسم</th>
                  <th>النوع</th>
                  <th>المنطقة</th>
                  {equipmentTypes.map((type) => <th key={type.code}>{type.labelAr}</th>)}
                  <th>الحالة</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((site) => (
                  <tr key={site.id}>
                    <td>{site.siteCode}</td>
                    <td><Link to={String(site.id)}>{site.name}</Link></td>
                    <td>{SITE_TYPE_LABELS[site.siteType] || site.siteType}</td>
                    <td>{areaName(site.areaId)}</td>
                    {equipmentTypes.map((type) => <td key={type.code}>{lineCell(site, type.code)}</td>)}
                    <td><span className={`work-pill ${STATUS_TONES[site.status] || ''}`}>{SITE_STATUS_LABELS[site.status] || site.status}</span></td>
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
