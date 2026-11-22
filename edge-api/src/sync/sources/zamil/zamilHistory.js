const text=(value,max=200)=>typeof value==='string'||typeof value==='number' ? String(value).trim().slice(0,max) : '';
const date=value=>{const n=Date.parse(value || '');return Number.isFinite(n)?new Date(n).toISOString():'';};
function actor(value) {
 if(typeof value==='string') return {id:'',name:text(value)};
 return {id:text(value?.id,120),name:text(value?.name || [value?.firstName,value?.lastName].filter(Boolean).join(' '))};
}
function attachments(values) {
 return (Array.isArray(values)?values:[]).slice(0,3).flatMap(value=>{
  try {const url=new URL(typeof value==='string'?value:value?.url || value?.fileUrl || value?.path);
   if(url.protocol!=='https:'||url.username||url.password)return [];
   return [{url:url.href.slice(0,2000),name:text(value?.name || value?.fileName || 'Attachment')}];
  }catch{return [];}
 });
}
function unique(items,limit) {
 const byKey=new Map();
 for(const item of items) {
  const key=item.id || JSON.stringify([item.status,item.message,item.createdAt,item.actor]);
  byKey.set(key,item);
 }
 return [...byKey.values()].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).slice(-limit);
}
export function mapZamilHistory(record={},syncedAt=new Date().toISOString()) {
 const statuses=(Array.isArray(record.statuses)?record.statuses:[]).map(item=>({id:text(item?.id,120),status:text(item?.status || item?.statusText,120),createdAt:date(item?.createdAt),actor:actor(item?.createdBy)})).filter(item=>item.status);
 const messages=(Array.isArray(record.chatMessages)?record.chatMessages:[]).map(item=>({id:text(item?.id,120),message:text(item?.message,2000),createdAt:date(item?.createdAt),actor:actor(item?.createdBy),attachments:attachments(item?.attachments)})).filter(item=>item.message||item.attachments.length);
 return {version:1,workOrderId:text(record.id,120),syncedAt:date(syncedAt),statuses:unique(statuses,100),messages:unique(messages,50),
  statusesIncluded:Array.isArray(record.statuses),messagesIncluded:Array.isArray(record.chatMessages),truncated:statuses.length>100||messages.length>50};
}
export function mergeZamilHistory(existing={},incoming={},options={}) {
 if(!incoming||incoming.version!==1)return existing;
 if(existing?.workOrderId && incoming.workOrderId && existing.workOrderId!==incoming.workOrderId)throw new Error('ZAMIL_HISTORY_WORK_ORDER_MISMATCH');
 if(!options.ordered && existing?.syncedAt && incoming.syncedAt && existing.syncedAt>incoming.syncedAt)return existing;
 const statuses=[...(existing?.statuses||[]),...(incoming.statuses||[])];
 const messages=[...(existing?.messages||[]),...(incoming.messages||[])];
 return {...incoming,...(existing?.review&&!incoming.review?{review:existing.review}:{}),statuses:unique(statuses,100),messages:unique(messages,50),
  statusesIncluded:Boolean(existing?.statusesIncluded||incoming.statusesIncluded),messagesIncluded:Boolean(existing?.messagesIncluded||incoming.messagesIncluded),
  truncated:Boolean(existing?.truncated||incoming.truncated||unique(statuses,101).length>100||unique(messages,51).length>50)};
}

export function readZamilHistory(value) {
 try {const history=typeof value==='string'?JSON.parse(value):value;return history?.version===1 ? history : {};}
 catch{return {};}
}
