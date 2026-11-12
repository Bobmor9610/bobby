import React from 'react';

const statusNames={new:'جديد',assigned:'مسند',pickuprequested:'طلب استلام',scheduled:'مجدول',delivered:'تم التسليم',completed:'مكتمل',cancelled:'ملغي',canceled:'ملغي'};
const timestamp=(value,lang)=>{const date=new Date(value);return Number.isNaN(date.getTime())?'—':date.toLocaleString(lang==='ar'?'ar-SA':'en-GB',{timeZone:'Asia/Riyadh'});};
const safeLink=value=>{try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';}catch{return '';}};
export default function OrderProviderHistory({order,lang='ar'}) {
 const h=order?.zamilHistory;
 if(!h || h.version!==1)return null;
 const statuses=Array.isArray(h.statuses)?h.statuses:[];
 const messages=Array.isArray(h.messages)?h.messages:[];
 return <details className="task-mini-panel order-provider-history">
  <summary>{lang==='ar'?'سجل الزامل ومحادثته':'Zamil history and conversation'} ({statuses.length} / {messages.length})</summary>
  <p>{lang==='ar'?'آخر جلب من الزامل: ':'Last fetched from Zamil: '}{timestamp(h.syncedAt,lang)}</p>
  {(!h.statusesIncluded||!h.messagesIncluded||h.truncated)?<p role="status">{lang==='ar'?'المعروض هو السجل المتاح؛ بعض التفاصيل غير مجلوبة أو تجاوزت حد العرض.':'Showing available history; some details are missing or exceed the display limit.'}</p>:null}
  {h.review?.code==='SOURCE_SCHEDULE_DIFFERS'?<p role="status">{lang==='ar'?'تاريخ الزامل يختلف عن التخطيط المحلي؛ احتفظ النظام بالتخطيط للمراجعة.':'Zamil proposes a different date; local planning was retained for review.'} {String(h.review.proposedDate || '')}</p>:null}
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
 </details>;
}
