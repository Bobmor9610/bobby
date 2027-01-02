import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  DELIVERY_STATUS_LABELS, newRequestId, PLAN_STATUS_LABELS, READINESS_LABELS, READINESS_STATE_LABELS, SITE_STATUS_LABELS,
  workProjectsApi, workProjectsErrorMessage,
} from '../../services/workProjectsApi';
import { PRECISION_LABELS, riyadhTime, SITE_STATUS_TONES, SITE_TYPE_LABELS } from './labels';
import ReasonDialog from './ReasonDialog';
import WorkDeliveries from './WorkDeliveries';
import WorkSiteForm from './WorkSiteForm';
import WorkSiteReadiness from './WorkSiteReadiness';
import './workProjects.css';

// Mockup screen 3. Inspected (Plan 6) shows «—».

// work_site_events.action values written by 20261231121000_work_projects_site_commands.sql.
const ACTION_LABELS = Object.freeze({
  site_added: 'إضافة الموقع',
  site_edited: 'تعديل البيانات',
  qty_changed: 'تغيير الكمية',
  site_cancelled: 'إلغاء الموقع',
  site_closed: 'إغلاق الموقع',
  site_restored: 'استرجاع الموقع',
  readiness_set: 'تحديث الجاهزية',
  readiness_override_set: 'تجاوز الجاهزية',
  readiness_override_cleared: 'إلغاء تجاوز الجاهزية',
  delivery_added: 'إضافة توريد',
  delivery_updated: 'تعديل توريد',
  plan_approved: 'اعتماد الخطة',
  plan_moved: 'تعديل مهمة',
  plan_withdrawn: 'سحب مهمة',
});
const FIELD_LABELS = Object.freeze({
  areaId: 'المنطقة',
  siteType: 'نوع الموقع',
  siteCode: 'رمز الموقع',
  name: 'الاسم',
  address: 'العنوان',
  latitude: 'الإحداثيات',
  longitude: 'الإحداثيات',
  locationPrecision: 'دقة الموقع',
  workWindow: 'وقت العمل',
  notes: 'الملاحظات',
  contacts: 'جهات الاتصال',
});
// The keys update_work_delivery records, other than status.
const DELIVERY_FIELD_LABELS = Object.freeze({
  qty: 'الكمية',
  receivedQty: 'الكمية المستلمة',
  plannedDate: 'التاريخ المخطط',
  deliveredAt: 'وقت الاستلام',
  vehicle: 'المركبة',
  driver: 'السائق',
  referenceNumber: 'المرجع',
  receivingPerson: 'الشخص المستلم',
  note: 'ملاحظة',
  statusReason: 'سبب الحالة',
});

const hasValue = (value) => value !== null && value !== undefined && value !== '';

export default function WorkSitePage({ project, areas, equipmentTypes }) {
  const { siteId } = useParams();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // null, 'edit', 'cancel' or 'restore'.
  const [panel, setPanel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  // One id per command body: a retry of the same body repeats it, a changed body gets a new one.
  const sent = useRef(new Map());
  const requestId = (key, body) => {
    const serialized = JSON.stringify(body);
    const last = sent.current.get(key);
    if (last?.serialized === serialized) return last.id;
    const id = newRequestId();
    sent.current.set(key, { serialized, id });
    return id;
  };

  const load = useCallback(() => workProjectsApi.readSite(siteId)
    .then((data) => { setDetail(data); setError(''); return data; })
    .catch((failure) => { setError(workProjectsErrorMessage(failure)); return null; }), [siteId]);

  useEffect(() => { load(); }, [load]);

  const typeLabel = (code) => equipmentTypes.find((type) => type.code === code)?.labelAr || code;

  const closedMessage = (fresh) => {
    const installed = (fresh?.lines || []).filter((line) => line.installedQty > 0)
      .map((line) => `${typeLabel(line.code)} ${line.installedQty}`);
    return `أُغلق الموقع على الكمية المركبة: ${installed.join('، ')}. أُلغيت الكمية المتبقية.`;
  };

  const command = async (kind, reason) => {
    const id = detail.site.id;
    const clientRequestId = requestId(kind, { siteId: id, reason });
    setBusy(true);
    setDialogError('');
    try {
      const call = kind === 'cancel' ? workProjectsApi.cancelSite : workProjectsApi.restoreSite;
      const result = await call(id, reason, { clientRequestId });
      sent.current.delete(kind);
      setPanel(null);
      const fresh = await load();
      if (kind === 'restore') setNotice('استُرجع الموقع.');
      else setNotice(result?.outcome === 'closed' ? closedMessage(fresh) : 'أُلغي الموقع.');
    } catch (failure) {
      setDialogError(workProjectsErrorMessage(failure));
    }
    setBusy(false);
  };

  const openPanel = (next) => { setNotice(''); setDialogError(''); setPanel(next); };

  if (error && !detail) return <p className="panel work-error" role="alert">{error}</p>;
  if (!detail) return <p className="panel work-muted" role="status">جارٍ التحميل...</p>;

  const { site, contacts = [], lines = [], events = [], readiness, deliveries = [], planItems = [] } = detail;
  const active = project.status === 'active';
  const writable = active && site.lifecycle === 'open';
  const areaName = areas.find((area) => area.id === site.areaId)?.name || '—';
  const hasMap = hasValue(site.latitude) && hasValue(site.longitude);
  const installedLines = lines.filter((line) => line.installedQty > 0);
  // The server sends the newest first; the section reads as a schedule.
  const schedule = [...planItems]
    .sort((a, b) => a.workDate.localeCompare(b.workDate) || a.teamId - b.teamId || a.id - b.id);

  const eventDetail = (event) => {
    if (event.action === 'qty_changed' && event.after) {
      return `${typeLabel(event.after.equipmentTypeCode)}: ${event.before?.plannedQty ?? 0} ← ${event.after.plannedQty}`;
    }
    if (event.action === 'site_edited' && event.after) {
      return [...new Set(Object.keys(event.after).map((key) => FIELD_LABELS[key] || key))].join('، ');
    }
    // before/after hold only the changed keys.
    if (event.action === 'readiness_set' && event.after) {
      const state = (value) => READINESS_STATE_LABELS[value] || value;
      return Object.entries(event.after)
        .map(([key, value]) => `${READINESS_LABELS[key] || key}: ${state(event.before?.[key])} ← ${state(value)}`).join('، ');
    }
    if (event.action === 'delivery_updated' && event.after) {
      const status = (value) => DELIVERY_STATUS_LABELS[value] || value;
      return Object.keys(event.after).sort((a, b) => (b === 'status') - (a === 'status')).map((key) => (key === 'status'
        ? `الحالة: ${status(event.before?.status)} ← ${status(event.after.status)}`
        : DELIVERY_FIELD_LABELS[key] || key)).join('، ');
    }
    return '';
  };

  return (
    <div className="work-sites work-site-page">
      <header className="panel work-site-head">
        <p><Link relative="path" to="..">المواقع</Link></p>
        <h2>
          {site.name}
          {' '}
          <span className={`work-pill ${SITE_STATUS_TONES[site.status] || ''}`}>{SITE_STATUS_LABELS[site.status] || site.status}</span>
        </h2>
        <p className="work-muted">
          {[SITE_TYPE_LABELS[site.siteType] || site.siteType, `${site.siteType === 'school' ? 'الرقم الوزاري' : 'رمز الموقع'} ${site.siteCode}`, areaName].join(' · ')}
        </p>
        {active ? (
          <div className="work-actions">
            {site.lifecycle === 'open' ? (
              <>
                <button className="btn-light" onClick={() => openPanel('edit')} type="button">تعديل</button>
                <button className="btn-light" onClick={() => openPanel('cancel')} type="button">إلغاء الموقع</button>
              </>
            ) : null}
            {site.lifecycle === 'cancelled'
              ? <button className="btn-light" onClick={() => openPanel('restore')} type="button">استرجاع</button> : null}
          </div>
        ) : null}
      </header>

      {notice ? <p className="work-notice" role="status">{notice}</p> : null}
      {error ? <p className="work-error" role="alert">{error}</p> : null}

      {panel === 'edit' ? (
        <WorkSiteForm
          areas={areas}
          detail={detail}
          equipmentTypes={equipmentTypes}
          key={site.version}
          onCancel={() => setPanel(null)}
          onSaved={() => { setPanel(null); load(); }}
          projectId={project.id}
        />
      ) : null}
      {panel === 'cancel' ? (
        <ReasonDialog
          busy={busy}
          error={dialogError}
          intro={(
            <>
              <p>إن لم يُركّب شيء يُلغى الموقع ويمكن استرجاعه لاحقاً.</p>
              <p>إن وُجد تركيب يُغلق الموقع على الكمية المركبة، وتُلغى الكمية المتبقية، ولا يمكن استرجاعه.</p>
              {installedLines.length ? (
                <p className="work-muted">
                  المركب الآن: {installedLines.map((line) => `${typeLabel(line.code)} ${line.installedQty}`).join('، ')}
                </p>
              ) : null}
            </>
          )}
          onClose={() => setPanel(null)}
          onConfirm={(reason) => command('cancel', reason)}
          title="إلغاء الموقع"
        />
      ) : null}
      {panel === 'restore' ? (
        <ReasonDialog
          busy={busy}
          error={dialogError}
          intro={<p>يعود الموقع مفتوحاً بكمياته السابقة.</p>}
          onClose={() => setPanel(null)}
          onConfirm={(reason) => command('restore', reason)}
          title="استرجاع الموقع"
        />
      ) : null}

      <div className="work-site-grid">
        <section className="panel work-table work-site-lines">
          <table>
            <thead>
              <tr><th>المعدات</th><th>المخطط</th><th>المورَّد</th><th>المركب</th><th>المفحوص</th></tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.code}>
                  <td>{typeLabel(line.code)}</td>
                  <td>{line.plannedQty - line.cancelledQty}</td>
                  <td>{line.deliveredQty ?? 0}</td>
                  <td>{line.installedQty}</td>
                  <td>—</td>
                </tr>
              ))}
            </tbody>
          </table>
          {lines.some((line) => line.cancelledQty > 0) ? (
            <p className="work-muted">
              الملغى: {lines.filter((line) => line.cancelledQty > 0).map((line) => `${typeLabel(line.code)} ${line.cancelledQty}`).join('، ')}
            </p>
          ) : null}
        </section>

        <div className="work-site-side">
          <section className="panel work-contacts">
            <h3>التواصل</h3>
            {contacts.length ? contacts.map((contact, index) => (
              <div className="work-contact" key={`${index}-${contact.roleLabel}`}>
                <span>{contact.name ? `${contact.roleLabel} — ${contact.name}` : contact.roleLabel}</span>
                {contact.phoneE164
                  ? <a dir="ltr" href={`tel:${contact.phoneE164}`}>📞 {contact.phoneDisplay || contact.phoneE164}</a>
                  : <span className="work-muted">لا يوجد رقم</span>}
              </div>
            )) : <p className="work-muted">لا توجد جهات اتصال.</p>}
          </section>

          <section className="panel work-site-map">
            <h3>الموقع</h3>
            {site.address ? <p>{site.address}</p> : null}
            {hasMap ? (
              <a href={`https://www.google.com/maps?q=${site.latitude},${site.longitude}`} rel="noopener noreferrer" target="_blank">
                📍 فتح في خرائط Google
              </a>
            ) : <p className="work-muted">لا توجد إحداثيات</p>}
            <p className="work-muted">الإحداثيات: {PRECISION_LABELS[site.locationPrecision] || site.locationPrecision}</p>
            {site.workWindow ? <p>وقت العمل: {site.workWindow}</p> : null}
            {site.notes ? <p>{site.notes}</p> : null}
          </section>
        </div>
      </div>

      {readiness ? (
        // Only admins and operations managers reach this page in Plan 2, and both may override.
        <WorkSiteReadiness
          canOverride
          onChanged={load}
          projectId={project.id}
          readiness={readiness}
          readOnly={!writable}
          site={site}
        />
      ) : null}
      <WorkDeliveries
        deliveries={deliveries}
        equipmentTypes={equipmentTypes}
        onChanged={load}
        readOnly={!writable}
        siteId={site.id}
      />

      <section className="panel work-table work-site-plan">
        <h3>الخطة</h3>
        {schedule.length ? (
          <table>
            <thead>
              <tr><th>التاريخ</th><th>الفريق</th><th>الكمية</th><th>النوع</th><th>الحالة</th><th>الجزء</th></tr>
            </thead>
            <tbody>
              {schedule.map((item) => (
                <tr key={item.id}>
                  <td><span dir="ltr">{item.workDate}</span></td>
                  <td>{item.managerName}</td>
                  <td>{item.qty}</td>
                  <td>{item.labelAr}</td>
                  <td>{PLAN_STATUS_LABELS[item.status] || item.status}</td>
                  <td>{item.part ? <span dir="ltr">({item.part.no}/{item.part.count})</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="work-muted">لا توجد مهام مخططة.</p>}
      </section>

      <section className="panel">
        <h3>السجل</h3>
        {events.length ? (
          <ol className="work-history">
            {events.map((event) => {
              const extra = eventDetail(event);
              return (
                <li key={event.id}>
                  <b>{ACTION_LABELS[event.action] || event.action}</b>
                  {extra ? <span> · {extra}</span> : null}
                  {event.reason ? <span> · السبب: {event.reason}</span> : null}
                  <small className="work-muted"> · {event.actorName} · <span dir="ltr">{riyadhTime(event.createdAt)}</span></small>
                </li>
              );
            })}
          </ol>
        ) : <p className="work-muted">لا يوجد سجل بعد.</p>}
      </section>
    </div>
  );
}
