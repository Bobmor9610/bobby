import assert from 'node:assert/strict';
import {it} from 'node:test';
import {mapZamilHistory,mergeZamilHistory} from '../src/sync/sources/zamil/zamilHistory.js';
it('keeps external events and chat identity, bounded actor names and safe attachments',()=>{
 const h=mapZamilHistory({id:12,statuses:[{id:1,status:'new',createdAt:'2026-11-07T01:00:00Z',createdBy:{id:8,name:'Operator',email:'private'}}],chatMessages:[{id:9,message:'Message',createdBy:{id:8,name:'Operator'},attachments:[{url:'javascript:alert(1)'},{url:'https://api.zamilac.com/file',name:'Photo'}]}]},'2026-11-07T02:00:00Z');
 assert.equal(h.statuses[0].actor.name,'Operator');assert.equal(h.statuses[0].actor.email,undefined);
 assert.equal(h.messages[0].id,'9');assert.equal(h.messages[0].attachments.length,1);
 assert.equal(mergeZamilHistory(h,h).messages.length,1);
 const partial=mapZamilHistory({id:12},'2026-11-07T03:00:00Z');
 assert.equal(mergeZamilHistory(h,partial).messages.length,1);
 assert.deepEqual(mergeZamilHistory(h,{...h,syncedAt:'2026-11-06T01:00:00Z',messages:[]}),h);
 assert.throws(()=>mergeZamilHistory(h,{...h,workOrderId:'99'}),/WORK_ORDER_MISMATCH/);
});
