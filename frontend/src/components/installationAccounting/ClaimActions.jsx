import React, { useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { money, num } from './shared';

const CHANNELS = { email: ['بريد إلكتروني', 'Email'], whatsapp: ['واتساب', 'WhatsApp'], portal: ['البوابة', 'Portal'], other: ['أخرى', 'Other'] };
const OUTCOMES = { sent: ['أُرسل', 'Sent'], failed: ['فشل', 'Failed'] };
export const CHANNEL_WORDS = CHANNELS;
export const OUTCOME_WORDS = OUTCOMES;

// The accountant's actions on an issued regular statement: invoice number, delivery record, and the correction for reversed lines.
export default function ClaimActions({ lang, ctx, stmt, onDone }) {
  const ar = lang === 'ar';
  const [invoice, setInvoice] = useState('');
  const [delivery, setDelivery] = useState({ channel: 'email', recipient: '', outcome: 'sent', note: '' });
  const invoiceCmd = useFinanceCommand(ctx, 'claim-invoice', { onApplied: () => { setInvoice(''); onDone(); } });
  const deliveryCmd = useFinanceCommand(ctx, 'claim-delivery', { onApplied: () => { setDelivery((d) => ({ ...d, recipient: '', note: '' })); onDone(); } });
  const correctionCmd = useFinanceCommand(ctx, 'claim-correction', { onApplied: onDone });
  const pending = stmt.pendingCorrection;
  const editDelivery = (name) => (e) => { deliveryCmd.touch(); setDelivery((d) => ({ ...d, [name]: e.target.value })); };
  const select = (name, map) => (
    <select name={name} value={delivery[name]} onChange={editDelivery(name)}>{Object.keys(map).map((k) => <option key={k} value={k}>{map[k][ar ? 0 : 1]}</option>)}</select>);
  return (
    <div data-testid="claim-actions">
      <form className="panel" onSubmit={(e) => e.preventDefault()}>
        <h3>{ar ? 'رقم الفاتورة' : 'Invoice number'}</h3>
        <input name="invoiceNumber" maxLength={60} value={invoice} onChange={(e) => { invoiceCmd.touch(); setInvoice(e.target.value); }} />
        <button type="button" data-action="invoice-submit" disabled={!invoice.trim() || invoiceCmd.busy}
          onClick={() => invoiceCmd.run(() => ({ expectedVersion: stmt.version, invoiceNumber: invoice.trim() }), (body, key) => repository.claimInvoice(stmt.statementId, body, key))}>
          {ar ? 'تسجيل رقم الفاتورة' : 'Record invoice number'}</button>
      </form>
      <form className="panel" onSubmit={(e) => e.preventDefault()}>
        <h3>{ar ? 'تسجيل الإرسال' : 'Record delivery'}</h3>
        <label className="aw2-field"><span>{ar ? 'القناة' : 'Channel'}</span>{select('channel', CHANNELS)}</label>
        <label className="aw2-field"><span>{ar ? 'المستلم' : 'Recipient'}</span><input name="recipient" maxLength={300} value={delivery.recipient} onChange={editDelivery('recipient')} /></label>
        <label className="aw2-field"><span>{ar ? 'النتيجة' : 'Outcome'}</span>{select('outcome', OUTCOMES)}</label>
        <label className="aw2-field"><span>{ar ? 'ملاحظة' : 'Note'}</span><input name="note" maxLength={500} value={delivery.note} onChange={editDelivery('note')} /></label>
        <button type="button" data-action="delivery-submit" disabled={!delivery.recipient.trim() || deliveryCmd.busy}
          onClick={() => deliveryCmd.run(() => ({ channel: delivery.channel, recipient: delivery.recipient.trim(), outcome: delivery.outcome, note: delivery.note.trim() }),
            (body, key) => repository.claimDelivery(stmt.statementId, body, key))}>{ar ? 'تسجيل الإرسال' : 'Record delivery'}</button>
      </form>
      {pending && pending.lineCount > 0 ? (
        <div className="panel">
          <h3>{ar ? 'تصحيح معلّق' : 'Pending correction'}</h3>
          <p>{`${num(pending.lineCount, lang)} · ${money(pending.grossTotal, lang)}`}</p>
          <button type="button" data-action="correction-submit" disabled={correctionCmd.busy}
            onClick={() => correctionCmd.run(() => ({ expectedLineCount: pending.lineCount, expectedGross: pending.grossTotal }), (body, key) => repository.claimCorrection(stmt.statementId, body, key))}>
            {ar ? 'إصدار التصحيح' : 'Issue correction'}</button>
        </div>) : null}
    </div>
  );
}
