import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PLAN_WARNING_LABELS, workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import { addDays, planDayLabel } from './labels';
import { closeOnEscape } from './ReasonDialog';
import useWorkCommand from './useWorkCommand';
import WorkPlanItemDialog from './WorkPlanItemDialog';
import './workProjects.css';

// Mockup screen 2.

const PLAN_DAYS = 7;
const DRAG_TYPE = 'text/plain';
// The most item ids one approve request takes.
const APPROVE_MAX = 500;
const any409 = (failure) => failure?.response?.status === 409;

const readinessPill = ({ override, blocked, ready }) => {
  if (override) return ['is-ok', 'تجاوز'];
  if (blocked) return ['is-bad', 'فيه عائق'];
  return ready ? ['is-ok', 'جاهز'] : ['is-warn', 'ينقصه شرط'];
};

const itemTone = ({ warnings, part }) => {
  if (warnings.includes('blocked')) return 'is-bad';
  if (warnings.includes('not_ready')) return 'is-warn';
  return part ? 'is-split' : '';
};

const readDrag = (event) => {
  try { return JSON.parse(event.dataTransfer.getData(DRAG_TYPE)); } catch { return null; }
};

const dragProps = (kind, id, enabled) => ({
  draggable: enabled,
  onDragStart: (event) => event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind, id })),
});

const warningText = (warnings) => warnings.map((code) => PLAN_WARNING_LABELS[code] || code).join('، ');

function ApproveDialog({ drafts, left, busy, onConfirm, onClose }) {
  const warned = drafts.filter((item) => item.warnings.length);
  return (
    <div aria-label="اعتماد الخطة" className="panel work-dialog" onKeyDown={closeOnEscape(onClose, busy)} role="dialog">
      <h3>اعتماد الخطة</h3>
      <p>اعتماد {drafts.length} مهمة وإشعار مدراء الفنيين؟</p>
      {left ? <p>الحد {APPROVE_MAX} مهمة في المرة: تبقى {left} مسودة لاعتماد لاحق.</p> : null}
      {warned.length ? (
        <ul>
          {warned.map((item) => (
            <li key={item.id}>{`${item.siteName} · ${item.workDate} · ${item.managerName}: ${warningText(item.warnings)}`}</li>
          ))}
        </ul>
      ) : null}
      <div className="work-actions">
        <button autoFocus className="btn-primary" disabled={busy} onClick={onConfirm} type="button">تأكيد</button>
        <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
      </div>
    </div>
  );
}

export default function WorkPlanBoard({ project }) {
  const [plan, setPlan] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState([]);
  // null, { type: 'approve' } or { type: 'item', key, ...props of WorkPlanItemDialog }.
  const [dialog, setDialog] = useState(null);
  // The first day asked for; null is the project's today.
  const from = useRef(null);
  const latest = useRef(0);
  const opened = useRef(0);
  const readOnly = project.status !== 'active';

  const load = useCallback(async () => {
    latest.current += 1;
    const ticket = latest.current;
    try {
      const result = await workProjectsApi.readPlan(project.id, from.current, PLAN_DAYS);
      if (ticket !== latest.current) return;
      setPlan(result);
      setLoadError('');
    } catch (failure) {
      if (ticket === latest.current) setLoadError(workProjectsErrorMessage(failure));
    }
  }, [project.id]);

  useEffect(() => { load(); }, [load]);

  const command = useWorkCommand(load, { isStale: any409 });
  const { busy, error, run, clearError } = command;
  const begin = () => { setNotice([]); clearError(); };
  const close = () => { clearError(); setDialog(null); };
  const page = (first) => { begin(); setDialog(null); from.current = first; load(); };

  if (!plan) {
    return loadError
      ? <p className="panel work-error" role="alert">{loadError}</p>
      : <p className="panel work-muted" role="status">جارٍ التحميل...</p>;
  }

  const { today, days, unplanned } = plan;
  const cellsOf = (team) => days.flatMap((date) => team.days[date]?.items || []);
  // An inactive team stays on the board only while it still has items there.
  const teams = plan.teams.filter((team) => team.active || cellsOf(team).length);
  const items = plan.teams.flatMap(cellsOf);
  const drafts = items.filter((item) => item.status === 'draft' && item.workDate >= today)
    .sort((a, b) => a.workDate.localeCompare(b.workDate) || a.id - b.id);
  const ahead = days.filter((date) => date >= today);
  // Only the drafts the confirm lists are approved, never ones created since the board was loaded.
  const batch = drafts.slice(0, APPROVE_MAX);
  // A past approved item stays for history.
  const movable = (item) => !readOnly && (item.status === 'draft' || item.workDate >= today);
  // A past draft cannot be saved on its own day: it is changed in its dialog, not dragged.
  const draggable = (item) => movable(item) && item.workDate >= today;

  const openItem = (props) => {
    begin();
    opened.current += 1;
    setDialog({ type: 'item', key: opened.current, ...props });
  };
  const planSite = (site, teamId, workDate) => openItem({ mode: 'create', site, teamId, workDate });
  const editItem = (item, teamId, workDate) => openItem({
    mode: item.status === 'approved' ? 'move' : 'edit', item, teamId, workDate,
  });

  const moveDraft = async (item, teamId, workDate) => {
    const changes = {};
    if (teamId !== item.teamId) changes.teamId = teamId;
    if (workDate !== item.workDate) changes.workDate = workDate;
    if (!Object.keys(changes).length || busy) return;
    begin();
    setDialog(null);
    await run({
      key: `item:${item.id}`,
      intent: [item.version, changes],
      body: () => ({ expectedVersion: item.version, changes }),
      call: (body, options) => workProjectsApi.updatePlanItem(item.id, body, options),
    });
  };

  const drop = (event, team, date) => {
    event.preventDefault();
    const dragged = readDrag(event);
    if (dragged?.kind === 'site') {
      const site = unplanned.find((entry) => entry.siteId === dragged.id);
      if (site) planSite(site, team.id, date);
    } else if (dragged?.kind === 'item') {
      const item = items.find((entry) => entry.id === dragged.id);
      if (!item || !draggable(item)) return;
      if (item.status === 'draft') moveDraft(item, team.id, date);
      else if (team.id !== item.teamId || date !== item.workDate) editItem(item, team.id, date);
    }
  };

  const suggest = async () => {
    begin();
    setDialog(null);
    const body = { fromDate: ahead[0], days: ahead.length };
    const done = await run({
      key: 'suggest', intent: body, body: () => body,
      call: (sent, options) => workProjectsApi.suggestPlan(project.id, sent, options),
    });
    if (!done?.result) return;
    // A replayed request returns no forecast, and one without a target date has no verdict.
    const { items: added = [], unplacedSiteIds = [], forecast } = done.result;
    setNotice([`أضيفت ${added.length} مسودة`,
      ...(unplacedSiteIds.length ? [`لم يتسع الاقتراح لـ ${unplacedSiteIds.length} موقع — خطّطها يدويًا`] : []),
      ...(forecast?.onTrack === false ? [`الخطة الحالية لا تكفي لإنهاء المشروع قبل ${project.targetDate}`] : [])]);
  };

  const approve = async () => {
    const body = { itemIds: batch.map((item) => item.id) };
    const done = await run({
      key: 'approve',
      intent: [body, batch.map((item) => item.version)],
      body: () => body,
      call: (sent, options) => workProjectsApi.approvePlan(project.id, sent, options),
    });
    setDialog(null);
    if (done?.result) {
      setNotice([`اعتُمدت ${done.result.items?.length ?? 0} مهمة، وأُشعر ${done.result.notified ?? 0} مدير`]);
    }
  };

  const card = (item) => (
    <div
      className={`work-plan-item work-plan-item--${item.status} ${itemTone(item)}`}
      key={item.id}
      {...dragProps('item', item.id, draggable(item))}
    >
      <b>{item.siteName}{item.part ? ` (${item.part.no}/${item.part.count})` : ''}</b>
      <span>{item.qty} {item.labelAr}</span>
      {item.warnings.map((code) => <span className="work-pill" key={code}>{PLAN_WARNING_LABELS[code] || code}</span>)}
      {movable(item) ? (
        <button aria-label={`تعديل… ${item.siteName}`} className="btn-light" onClick={() => editItem(item)} type="button">تعديل…</button>
      ) : null}
    </div>
  );

  const canPlan = !readOnly && ahead.length > 0 && plan.teams.some((team) => team.active);

  return (
    <div className="work-sites work-plan">
      <header className="panel">
        <h2>لوحة التخطيط</h2>
        <p className="work-muted">اسحب الموقع إلى فريق ويوم. الأخضر جاهز، الأصفر ينقصه شرط، الأحمر فيه عائق، الأزرق موقع مقسوم على أكثر من فريق.</p>
        <div className="work-actions">
          {readOnly ? null : (
            <>
              <button className="btn-primary" disabled={busy || !ahead.length} onClick={suggest} type="button">اقترح خطة الأيام القادمة</button>
              <button
                className="btn-light"
                disabled={busy || !drafts.length}
                onClick={() => { begin(); setDialog({ type: 'approve' }); }}
                type="button"
              >
                اعتماد الخطة ({drafts.length} مسودة)
              </button>
              <span className="work-muted">لا يغيّر النظام خطة معتمدة دون موافقتك</span>
            </>
          )}
        </div>
        <div className="work-actions">
          <button className="btn-light" disabled={busy} onClick={() => page(addDays(days[0], -PLAN_DAYS))} type="button">الأيام السابقة</button>
          <button className="btn-light" disabled={busy} onClick={() => page(null)} type="button">اليوم</button>
          <button className="btn-light" disabled={busy} onClick={() => page(addDays(days[0], PLAN_DAYS))} type="button">الأيام التالية</button>
        </div>
      </header>

      {notice.length ? <div className="work-notice" role="status">{notice.map((line) => <div key={line}>{line}</div>)}</div> : null}
      {loadError ? <p className="work-error" role="alert">{loadError}</p> : null}
      {error && dialog?.type !== 'item' ? <p className="work-error" role="alert">{error}</p> : null}

      {dialog?.type === 'approve' ? <ApproveDialog busy={busy} drafts={batch} left={drafts.length - batch.length} onClose={close} onConfirm={approve} /> : null}
      {dialog?.type === 'item' ? (
        <WorkPlanItemDialog
          command={command}
          item={dialog.item}
          key={dialog.key}
          mode={dialog.mode}
          onClose={close}
          onStale={() => setDialog(null)}
          plan={plan}
          projectId={project.id}
          site={dialog.site}
          teamId={dialog.teamId}
          workDate={dialog.workDate}
        />
      ) : null}

      <section className="panel">
        <h3>مواقع لم تُخطط بعد ({unplanned.length})</h3>
        <div className="work-plan-sites">
          {unplanned.map((site) => {
            const [tone, label] = readinessPill(site.readiness);
            return (
              <div className="work-plan-site" key={site.siteId} {...dragProps('site', site.siteId, canPlan)}>
                <b>{site.siteName}</b>
                <span>{site.lines.map((line) => `${line.unplanned} ${line.labelAr}`).join(' · ')}</span>
                <span className={`work-pill ${tone}`}>{label}</span>
                {canPlan ? (
                  <button aria-label={`تخطيط… ${site.siteName}`} className="btn-light" onClick={() => planSite(site)} type="button">تخطيط…</button>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel work-table work-plan-grid">
        {teams.length ? (
          <table>
            <thead>
              <tr><th>الفريق</th>{days.map((date) => <th key={date}>{planDayLabel(date)}</th>)}</tr>
            </thead>
            <tbody>
              {teams.map((team) => (
                <tr key={team.id}>
                  <th scope="row">
                    {team.managerName}
                    <small>{team.capacities.map((entry) => `${entry.labelAr} ${entry.dailyCapacity}/يوم`).join(' · ')}</small>
                    {team.active ? null : <small>غير نشط</small>}
                  </th>
                  {days.map((date) => {
                    const { load: teamLoad = 0, items: cellItems = [] } = team.days[date] || {};
                    const target = !readOnly && team.active && date >= today;
                    return (
                      <td
                        data-date={date}
                        data-team={team.id}
                        key={date}
                        onDragOver={target ? (event) => event.preventDefault() : undefined}
                        onDrop={target ? (event) => drop(event, team, date) : undefined}
                      >
                        {teamLoad > 0
                          ? <span className={`work-plan-load${teamLoad > 1 ? ' is-over' : ''}`}>{Math.round(teamLoad * 100)}%</span>
                          : null}
                        {cellItems.map(card)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="work-muted">لا توجد فرق بعد.</p>}
      </section>
    </div>
  );
}
