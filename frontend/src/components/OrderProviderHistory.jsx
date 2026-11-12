import React from 'react';

const statusNames={new:'جديد',assigned:'مسند',pickuprequested:'طلب استلام',scheduled:'مجدول',delivered:'تم التسليم',completed:'مكتمل',cancelled:'ملغي',canceled:'ملغي'};
const timestamp=(value,lang)=>{const date=new Date(value);return Number.isNaN(date.getTime())?'—':date.toLocaleString(lang==='ar'?'ar-SA':'en-GB',{timeZone:'Asia/Riyadh'});};
const safeLink=value=>{try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';}catch{return '';}};
// Owner decision 2026-11-12: Zamil's own appointment is authoritative. Explain what the sync
// did with a differing date, outside the collapsed history so operations see it.
export function zamilScheduleNotice(review,status,lang='ar') {
 const ar=lang==='ar';const proposed=String(review?.proposedDate||'');const local=String(review?.localDate||'');
 if(review?.code==='SOURCE_SCHEDULE_CHANGED'){
  const base=ar?`غيّر الزامل موعد الطلب إلى ${proposed} (كان محليًا ${local})؛ موعد الزامل هو المعتمد.`:`Zamil moved the appointment to ${proposed} (locally ${local}); Zamil's date is authoritative.`;
  return review.assignmentReview?`${base} ${ar?'راجِع الإسناد والسعة لهذا التاريخ.':'Review the assignment and capacity for this date.'}`:base;
 }
 if(review?.code==='SOURCE_SCHEDULE_DIFFERS'){
  if(!proposed) return ar?`لم يرسل الزامل موعدًا صالحًا؛ بقي الموعد المحلي ${local}.`:`Zamil sent no usable date; the local date ${local} was kept.`;
  if(['completed','canceled'].includes(String(status||'').trim())) return ar?`الطلب مغلق ولم يُغيَّر موعده؛ موعد الزامل الحالي ${proposed}.`:`The order is closed and was not re-dated; Zamil currently shows ${proposed}.`;
  return ar?`موعد الزامل ${proposed} يختلف عن الموعد المحلي ${local}.`:`Zamil's date ${proposed} differs from the local date ${local}.`;
 }
 return '';
}
export default function OrderProviderHistory({order,lang='ar'}) {
 const h=order?.zamilHistory;
 if(!h || h.version!==1)return null;
 const statuses=Array.isArray(h.statuses)?h.statuses:[];
 const messages=Array.isArray(h.messages)?h.messages:[];
 const notice=zamilScheduleNotice(h.review,order?.status,lang);
 return <>
  {notice?<p className="order-provider-schedule-notice" role="status" data-zamil-schedule-review={h.review.code}>{notice}</p>:null}
  <details className="task-mini-panel order-provider-history">
  <summary>{lang==='ar'?'سجل الزامل ومحادثته':'Zamil history and conversation'} ({statuses.length} / {messages.length})</summary>
  <p>{lang==='ar'?'آخر جلب من الزامل: ':'Last fetched from Zamil: '}{timestamp(h.syncedAt,lang)}</p>
  {(!h.statusesIncluded||!h.messagesIncluded||h.truncated)?<p role="status">{lang==='ar'?'المعروض هو السجل المتاح؛ بعض التفاصيل غير مجلوبة أو تجاوزت حد العرض.':'Showing available history; some details are missing or exceed the display limit.'}</p>:null}
  <h5>{lang==='ar'?'حالات الزامل':'Zamil statuses'}</h5>
  {statuses.length?<ol>{statuses.map((item,index)=><li key={item.id||`${item.status}-${item.createdAt}-${index}`}>
   <strong>{lang==='ar'?(statusNames[String(item.status).toLowerCase()]||String(item.status)):String(item.status)}</strong>{' · '}{timestamp(item.createdAt,lang)}{item.actor?.name?` · ${item.actor.name}`:''}
  </li>)}</ol>:<p>{lang==='ar'?'لا يوجد سجل حالات متاح.':'No status history available.'}</p>}
  <h5>{lang==='ar'?'محادثة الزامل':'Zamil conversation'}</h5>
  {messages.length?messages.map((item,index)=><article key={item.id||`${item.createdAt}-${index}`}>
   <small>{String(item.actor?.name||'—')} · {timestamp(item.createdAt,lang)}</small>
   <p style={{whiteSpace:'pre-wrap'}}>{String(item.message||'')}</p>
   {(Array.isArray(item.attachments)?item.attachments:[]).map((file,i)=>safeLink(file.url)?<a key={i} href={safeLink(file.url)} target="_blank" rel="noreferrer">{String(file.name||'Attachment')}</a>:null)}
  </article>):<p>{lang==='ar'?'لا توجد رسائل متاحة من الزامل.':'No Zamil messages available.'}</p>}
  </details>
 </>;
}
