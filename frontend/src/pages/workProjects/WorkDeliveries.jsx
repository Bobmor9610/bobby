import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { DELIVERY_STATUS_LABELS, workProjectsApi } from '../../services/workProjectsApi';
import { asciiDigits, riyadhTime } from './labels';
import ReasonDialog, { closeOnEscape } from './ReasonDialog';
import useWorkCommand from './useWorkCommand';
import './workProjects.css';

const STATUS_TONES = Object.freeze({
  scheduled: 'is-info', in_transit: 'is-warn', delivered: 'is-ok', partial: 'is-warn', problem: 'is-bad', cancelled: 'is-muted',
});
const QTY_MAX = 10000;
const TEXT_FIELDS = [
  ['vehicle', 'المركبة', 60],
  ['driver', 'السائق', 120],
  ['referenceNumber', 'المرجع', 60],
  ['receivingPerson', 'الشخص المستلم', 120],
  ['note', 'ملاحظة', 1000],
];
const EMPTY = Object.freeze({
  equipmentTypeCode: '', qty: '', plannedDate: '', vehicle: '', driver: '', referenceNumber: '', receivingPerson: '', note: '',
});

const whole = (text) => {
  const plain = asciiDigits(text).trim();
  return /^\d+$/.test(plain) ? Number(plain) : NaN;
};

// The moves update_work_delivery allows; the server checks them again.
const nextStatuses = ({ status, qty }) => {
  if (status === 'cancelled') return [];
  if (status === 'delivered' || status === 'partial') return ['cancelled'];
  return Object.keys(DELIVERY_STATUS_LABELS).filter((next) => next !== status && (next !== 'partial' || qty > 1));
};

function PartialDialog({ delivery, busy, error, onConfirm, onClose }) {
  const [received, setReceived] = useState('');
  const [problem, setProblem] = useState('');
  const title = `${DELIVERY_STATUS_LABELS.partial}: ${delivery.labelAr} ${delivery.qty}`;
  const confirm = () => {
    const number = whole(received);
    if (!(number >= 1 && number < delivery.qty)) { setProblem(`الكمية المستلمة من 1 إلى ${delivery.qty - 1}.`); return; }
    setProblem('');
    onConfirm(number);
  };
  return (
    <div aria-label={title} className="panel work-dialog" onKeyDown={closeOnEscape(onClose, busy)} role="dialog">
      <h3>{title}</h3>
      <label className="work-file">
        الكمية المستلمة
        <input autoFocus inputMode="numeric" name="receivedQty" onChange={(event) => setReceived(event.target.value)} value={received} />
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

function AddForm({ equipmentTypes, busy, onSave, onClose }) {
  const [form, setForm] = useState(() => ({ ...EMPTY, equipmentTypeCode: equipmentTypes[0]?.code || '' }));
  const [problem, setProblem] = useState('');
  const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const submit = (event) => {
    event.preventDefault();
    const qty = whole(form.qty);
    if (!(qty >= 1 && qty <= QTY_MAX)) { setProblem(`الكمية رقم صحيح من 1 إلى ${QTY_MAX}.`); return; }
    setProblem('');
    // Blank optional fields are left out.
    onSave(Object.fromEntries(Object.entries({ ...form, qty })
      .map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])
      .filter(([, value]) => value !== '')));
  };
  return (
    <form className="work-form" onSubmit={submit}>
      <div className="work-form-row">
        <label>
          النوع
          <select name="equipmentTypeCode" onChange={change} value={form.equipmentTypeCode}>
            {equipmentTypes.map(({ code, labelAr }) => <option key={code} value={code}>{labelAr}</option>)}
          </select>
        </label>
        <label>
          الكمية
          <input inputMode="numeric" name="qty" onChange={change} value={form.qty} />
        </label>
        <label>
          التاريخ المخطط
          <input name="plannedDate" onChange={change} type="date" value={form.plannedDate} />
        </label>
        {TEXT_FIELDS.map(([name, label, max]) => (
          <label key={name}>
            {label}
            <input maxLength={max} name={name} onChange={change} value={form[name]} />
          </label>
        ))}
      </div>
      {problem ? <p className="work-error">{problem}</p> : null}
      <div className="work-actions">
        <button className="btn-primary" disabled={busy} type="submit">حفظ</button>
        <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
      </div>
    </form>
  );
}

// AC deliveries (design §8), of one site (with siteId, which also offers «إضافة توريد») or of a
// project, where each row names its site and links to it.
export default function WorkDeliveries({
  deliveries, equipmentTypes, siteId, readOnly = false, emptyText = 'لا يوجد توريد بعد.', onChanged,
}) {
  // null, { kind: 'add' } or { kind: a status that asks a question, delivery }.
  const [panel, setPanel] = useState(null);
  const [notice, setNotice] = useState('');
  const { busy, error, run, clearError } = useWorkCommand(onChanged);

  const open = (next) => { setNotice(''); clearError(); setPanel(next); };

  const send = async (command) => {
    setNotice('');
    const done = await run(command);
    if (!done) return;
    setPanel(null);
    if (done.result?.warnings?.includes('over_need')) setNotice('الكمية أكبر من المتبقي للتوريد');
  };

  // `changes` is built when the command is first sent, so the delivery time is that of the click.
  const move = (delivery, status, extra, changes) => send({
    key: `delivery-${delivery.id}`,
    intent: [delivery.version, status, extra],
    body: () => ({ expectedVersion: delivery.version, changes: { status, ...changes() } }),
    call: (body, options) => workProjectsApi.updateDelivery(delivery.id, body, options),
  });
  const arrived = (receivedQty) => () => ({ receivedQty, deliveredAt: new Date().toISOString() });

  const choose = (delivery, status) => {
    if (['partial', 'problem', 'cancelled'].includes(status)) { open({ kind: status, delivery }); return; }
    open(null);
    if (status === 'delivered') move(delivery, status, delivery.qty, arrived(delivery.qty));
    else move(delivery, status, null, () => ({}));
  };

  const add = (values) => send({
    key: 'add',
    intent: [siteId, values],
    body: () => values,
    call: (body, options) => workProjectsApi.addDelivery(siteId, body, options),
  });

  const dialog = panel?.delivery ? panel : null;

  return (
    <section className="panel work-deliveries">
      {siteId ? (
        <div className="work-title-row">
          <h3>التوريد</h3>
          {!readOnly && panel?.kind !== 'add'
            ? <button className="btn-light" onClick={() => open({ kind: 'add' })} type="button">إضافة توريد</button> : null}
        </div>
      ) : null}
      {notice ? <p className="work-notice" role="status">{notice}</p> : null}
      {error && !dialog ? <p className="work-error" role="alert">{error}</p> : null}
      {panel?.kind === 'add' ? <AddForm busy={busy} equipmentTypes={equipmentTypes} onClose={() => open(null)} onSave={add} /> : null}
      {dialog?.kind === 'partial' ? (
        <PartialDialog
          busy={busy}
          delivery={dialog.delivery}
          error={error}
          key={dialog.delivery.id}
          onClose={() => open(null)}
          onConfirm={(received) => move(dialog.delivery, 'partial', received, arrived(received))}
        />
      ) : null}
      {dialog && dialog.kind !== 'partial' ? (
        <ReasonDialog
          busy={busy}
          error={error}
          key={`${dialog.kind}-${dialog.delivery.id}`}
          onClose={() => open(null)}
          onConfirm={(reason) => move(dialog.delivery, dialog.kind, reason, () => ({ reason }))}
          title={`${DELIVERY_STATUS_LABELS[dialog.kind]}: ${dialog.delivery.labelAr} ${dialog.delivery.qty}`}
        />
      ) : null}
      {deliveries.length ? (
        <div className="work-table">
          <table>
            <thead>
              <tr>
                {siteId ? null : <th>الموقع</th>}
                <th>النوع</th><th>الكمية</th><th>المستلم</th><th>التاريخ المخطط</th><th>الحالة</th><th>المركبة/السائق</th><th>المرجع</th>
                {readOnly ? null : <th aria-label="الإجراءات" />}
              </tr>
            </thead>
            <tbody>
              {deliveries.map((delivery) => {
                const moves = nextStatuses(delivery);
                // Tells the row actions of one delivery from another's for a screen reader.
                const name = [`${delivery.labelAr} ${delivery.qty}`, delivery.plannedDate, !siteId && delivery.siteCode]
                  .filter(Boolean).join('، ');
                return (
                  <tr key={delivery.id}>
                    {siteId ? null : (
                      <td>
                        <Link relative="route" to={`../sites/${delivery.siteId}`}>{delivery.siteName || delivery.siteCode}</Link>
                        {delivery.siteCode ? <small>{delivery.siteCode}</small> : null}
                      </td>
                    )}
                    <td>{delivery.labelAr}</td>
                    <td>{delivery.qty}</td>
                    <td>
                      {delivery.receivedQty ?? '—'}
                      {delivery.receivingPerson ? <small>{delivery.receivingPerson}</small> : null}
                    </td>
                    <td dir="ltr">{delivery.plannedDate || '—'}</td>
                    <td>
                      <span className={`work-pill ${STATUS_TONES[delivery.status] || ''}`}>
                        {DELIVERY_STATUS_LABELS[delivery.status] || delivery.status}
                      </span>
                      {delivery.deliveredAt ? <small dir="ltr">{riyadhTime(delivery.deliveredAt)}</small> : null}
                      {delivery.statusReason ? <small>{delivery.statusReason}</small> : null}
                      {delivery.status === 'partial' ? <small>لإكمال الكمية أضف توريداً جديداً</small> : null}
                    </td>
                    <td>{[delivery.vehicle, delivery.driver].filter(Boolean).join(' · ') || '—'}</td>
                    <td>
                      {delivery.referenceNumber || '—'}
                      {delivery.note ? <small>{delivery.note}</small> : null}
                    </td>
                    {readOnly ? null : (
                      <td>
                        {moves.length ? (
                          <details className="work-row-menu">
                            <summary aria-label={`تغيير الحالة: ${name}`}>تغيير الحالة</summary>
                            <div className="work-actions">
                              {moves.map((status) => (
                                <button
                                  aria-label={`${DELIVERY_STATUS_LABELS[status]}: ${name}`}
                                  className="btn-light"
                                  disabled={busy}
                                  key={status}
                                  onClick={(event) => { event.currentTarget.closest('details').open = false; choose(delivery, status); }}
                                  type="button"
                                >
                                  {DELIVERY_STATUS_LABELS[status]}
                                </button>
                              ))}
                            </div>
                          </details>
                        ) : null}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="work-muted">{emptyText}</p>}
    </section>
  );
}
