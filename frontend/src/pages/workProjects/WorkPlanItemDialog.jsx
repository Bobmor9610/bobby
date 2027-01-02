import React, { useState } from 'react';
import { workProjectsApi } from '../../services/workProjectsApi';
import { asciiDigits, planDayLabel } from './labels';
import ReasonDialog, { closeOnEscape } from './ReasonDialog';

const QTY_PROBLEM = 'الكمية رقم صحيح من 1 إلى 10000.';
const REASON_MAX = 500;

// The quantity as typed (Arabic digits too); 0 for an empty field, null for anything else.
const qtyOf = (text) => {
  const digits = asciiDigits(text).trim();
  if (!digits) return 0;
  const value = /^\d+$/.test(digits) ? Number(digits) : NaN;
  return value <= 10000 ? value : null;
};

// What still fits in the team's day: min(unplanned, floor(capacity x (1 - load))). The server rounds
// the load to 2 decimals, so half of that step is given back before flooring.
const proposedQty = (team, date, line) => {
  const capacity = team?.capacities.find((entry) => entry.code === line.code)?.dailyCapacity || 0;
  const load = team?.days[date]?.load || 0;
  return Math.max(0, Math.min(line.unplanned, Math.floor(capacity * (1 - load) + capacity * 0.005)));
};

// Creates the drafts of one site (mode create), edits a draft (edit), moves an approved item (move)
// or withdraws either (withdraw, also reached from edit and move). `command` is a useWorkCommand of
// the board; `site` and `item` are the board's rows as they were when the dialog opened. `onClose` is
// the user leaving; `onStale` closes after a conflict and leaves the command's message on the board.
export default function WorkPlanItemDialog({ mode: opened, plan, projectId, site, item, teamId, workDate, command, onClose, onStale }) {
  const [mode, setMode] = useState(opened);
  const [team, setTeam] = useState(String(teamId ?? item?.teamId ?? plan.teams.find((entry) => entry.active)?.id ?? ''));
  const [date, setDate] = useState(workDate ?? item?.workDate ?? plan.days.find((day) => day >= plan.today) ?? '');
  // Create mode keeps only what was typed; the rest follows the chosen team and date.
  const [typed, setTyped] = useState({});
  const [qty, setQty] = useState(String(item?.qty ?? ''));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const { busy, error, run, clearError } = command;

  const teams = plan.teams.filter((entry) => entry.active || entry.id === item?.teamId);
  const chosen = plan.teams.find((entry) => String(entry.id) === team);
  const dates = plan.days.filter((day) => day >= plan.today);
  // A past draft can only be withdrawn or moved to today or later, even from a page of past days.
  const pastDraft = item?.status === 'draft' && item.workDate < plan.today;
  if (pastDraft && !dates.includes(plan.today)) dates.unshift(plan.today);
  // A past draft keeps its date in the list until another is chosen.
  if (date && !dates.includes(date)) dates.unshift(date);

  const changes = {};
  if (item) {
    if (chosen && chosen.id !== item.teamId) changes.teamId = chosen.id;
    if (date !== item.workDate) changes.workDate = date;
    const value = qtyOf(qty);
    if (value !== item.qty) changes.qty = value;
  }
  const changed = Object.keys(changes).length > 0;

  // A stale screen closes the dialog; a quantity the server refused can be corrected in it.
  const finish = (done) => {
    if (done?.result) onClose();
    else if (done?.conflict && done.code !== 'WORK_PLAN_QTY_EXCEEDED') onStale();
  };
  const send = (intent, body, call) => run({ key: `item:${item.id}`, intent: [item.version, ...intent], body: () => body, call });

  const create = async () => {
    const values = site.lines.map((line) => [line, qtyOf(typed[line.code] ?? String(proposedQty(chosen, date, line) || ''))]);
    if (values.some(([, value]) => value === null)) { setProblem(QTY_PROBLEM); return; }
    const wanted = values.filter(([, value]) => value > 0);
    if (!wanted.length) { setProblem('أدخل كمية لنوع واحد على الأقل.'); return; }
    setProblem('');
    // The load changes with each created item, so the other fields keep what they show now.
    setTyped(Object.fromEntries(values.map(([line, value]) => [line.code, String(value || '')])));
    for (const [line, value] of wanted) {
      const body = { siteId: site.siteId, teamId: chosen.id, equipmentTypeCode: line.code, workDate: date, qty: value };
      // One at a time: a refused type leaves the ones before it created.
      // eslint-disable-next-line no-await-in-loop
      const done = await run({
        key: `create:${site.siteId}:${line.code}`, intent: body, body: () => body,
        call: (sent, options) => workProjectsApi.createPlanItem(projectId, sent, options),
      });
      if (!done?.result) { finish(done); return; }
      setTyped((previous) => ({ ...previous, [line.code]: '' }));
    }
    onClose();
  };

  const change = async () => {
    if (!qtyOf(qty)) { setProblem(QTY_PROBLEM); return; }
    const moving = mode === 'move';
    const why = reason.trim();
    if (moving && !why) { setProblem('السبب مطلوب.'); return; }
    if (moving && [...why].length > REASON_MAX) { setProblem(`السبب: الحد الأقصى ${REASON_MAX} حرف.`); return; }
    if (!changed) { setProblem('لم يتغير شيء.'); return; }
    setProblem('');
    const body = { expectedVersion: item.version, changes, ...(moving ? { reason: why } : {}) };
    finish(await send([mode, changes, why], body, (sent, options) => (moving
      ? workProjectsApi.movePlanItem(item.id, sent, options)
      : workProjectsApi.updatePlanItem(item.id, sent, options))));
  };

  const withdraw = async (why) => {
    const body = { expectedVersion: item.version, ...(why ? { reason: why } : {}) };
    finish(await send(['withdraw', why || ''], body,
      (sent, options) => workProjectsApi.withdrawPlanItem(item.id, sent, options)));
  };
  const back = () => { clearError(); setProblem(''); if (opened === 'withdraw') onClose(); else setMode(opened); };

  if (mode === 'withdraw') {
    if (item.status === 'approved') {
      return (
        <ReasonDialog
          busy={busy}
          error={error}
          intro={<p>يُشعَر مدير الفنيين بسحب المهمة.</p>}
          onClose={back}
          onConfirm={withdraw}
          title={`سحب مهمة: ${item.siteName}`}
        />
      );
    }
    return (
      <div aria-label="حذف المسودة" className="panel work-dialog" onKeyDown={closeOnEscape(back, busy)} role="dialog">
        <h3>حذف المسودة؟</h3>
        <p>{item.siteName} · {item.qty} {item.labelAr} · {planDayLabel(item.workDate)}</p>
        {error ? <p className="work-error" role="alert">{error}</p> : null}
        <div className="work-actions">
          <button autoFocus className="btn-primary" disabled={busy} onClick={() => withdraw()} type="button">تأكيد</button>
          <button className="btn-light" disabled={busy} onClick={back} type="button">رجوع</button>
        </div>
      </div>
    );
  }

  const titles = { create: 'تخطيط', edit: 'تعديل مسودة', move: 'نقل مهمة' };
  const title = `${titles[mode]}: ${site?.siteName ?? item.siteName}`;
  const submit = (event) => { event.preventDefault(); if (mode === 'create') create(); else change(); };
  return (
    <div aria-label={title} className="panel work-dialog" onKeyDown={closeOnEscape(onClose, busy)} role="dialog">
      <h3>{title}</h3>
      <form className="work-capacity-form" noValidate onSubmit={submit}>
        <div className="work-form-row">
          <label className="work-file">
            الفريق
            <select autoFocus name="teamId" onChange={(event) => setTeam(event.target.value)} value={team}>
              {teams.map((entry) => <option key={entry.id} value={entry.id}>{entry.managerName}</option>)}
            </select>
          </label>
          <label className="work-file">
            اليوم
            <select name="workDate" onChange={(event) => setDate(event.target.value)} value={date}>
              {dates.map((day) => <option key={day} value={day}>{planDayLabel(day)}</option>)}
            </select>
          </label>
          {mode === 'create' ? site.lines.map((line) => (
            <label className="work-file" key={line.code}>
              {line.labelAr} (غير مخطط {line.unplanned})
              <input
                inputMode="numeric"
                name={`qty-${line.code}`}
                onChange={(event) => setTyped({ ...typed, [line.code]: event.target.value })}
                value={typed[line.code] ?? String(proposedQty(chosen, date, line) || '')}
              />
            </label>
          )) : (
            <label className="work-file">
              الكمية ({item.labelAr})
              <input inputMode="numeric" name="qty" onChange={(event) => setQty(event.target.value)} value={qty} />
            </label>
          )}
        </div>
        {pastDraft ? <p className="work-muted">مضى يوم هذه المسودة: اختر اليوم أو يومًا لاحقًا، أو احذفها.</p> : null}
        {mode === 'move' ? (
          <label className="work-file">
            السبب
            <textarea name="reason" onChange={(event) => setReason(event.target.value)} rows={3} value={reason} />
          </label>
        ) : null}
        {problem ? <p className="work-error" role="alert">{problem}</p> : null}
        {error ? <p className="work-error" role="alert">{error}</p> : null}
        <div className="work-actions">
          <button className="btn-primary" disabled={busy || !chosen || !date || (mode === 'edit' && (!changed || date < plan.today))} type="submit">حفظ</button>
          {mode === 'create' ? null : (
            <button className="btn-light" disabled={busy} onClick={() => { clearError(); setProblem(''); setMode('withdraw'); }} type="button">
              {mode === 'edit' ? 'حذف المسودة' : 'سحب المهمة'}
            </button>
          )}
          <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
        </div>
      </form>
    </div>
  );
}
