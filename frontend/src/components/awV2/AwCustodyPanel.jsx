import React, { useEffect, useState } from 'react';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import './AwV2.css';

// Shown only to a top-level team manager (the contractor); members get AW_REQUEST_NOT_FOUND and the panel stays hidden.
// Money stays two-decimal strings end to end.
export default function AwCustodyPanel({ lang }) {
  const ar = lang === 'ar'; const [data, setData] = useState(null);
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => repository.custody()).then((d) => { if (active) setData(d); }, () => { if (active) setData(null); });
    return () => { active = false; };
  }, []);
  if (!data) return null;
  return <article className="panel aw2-card"><h2>{ar ? 'العهدة لدى المقاول' : 'Contractor custody'}</h2>
    <p>{ar ? 'المبالغ المستلمة من العملاء ولم تُورَّد بعد' : 'Customer money not yet remitted'}: <span className="aw2-amount">{formatSar(data.custodyTotal, lang)}</span></p>
    <p className="muted">{ar ? 'ورّد مبلغ كل طلب بتحويل مستقل.' : 'Remit each request in a separate transfer.'}</p>
    <table className="aw2-table"><thead><tr><th scope="col">{ar ? 'رقم الطلب' : 'Request'}</th><th scope="col">{ar ? 'الرصيد' : 'Balance'}</th></tr></thead><tbody>{(data.custody || []).map((row) => <tr key={row.requestId}><td>{row.requestNumber}</td><td>{formatSar(row.balance, lang)}</td></tr>)}</tbody></table>
  </article>;
}
