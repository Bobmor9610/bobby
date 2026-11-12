import assert from 'node:assert/strict';import {it} from 'node:test';
import {reconcileZamilOperationalFields} from '../scripts/zamil-sync-policy.mjs';
it('preserves manual assignment planning and terminal local evidence while recording provider proposals',()=>{
 const current={technician_id:10,scheduled_date:'2026-11-08',preferred_date:'2026-11-08',status:'completed',completed_at:'2026-11-07',coordination_note:'Approved locally'};
 const raw={scheduledDate:'2026-10-09',preferredDate:'2026-10-09',status:'scheduled',zamilStatus:'Scheduled'};
 const next=reconcileZamilOperationalFields(current,raw);
 assert.equal(next.scheduledDate,'2026-11-08');assert.equal(next.status,'completed');assert.equal(next.zamilStatus,'Scheduled');
 assert.equal(next.sourceReview.code,'SOURCE_SCHEDULE_DIFFERS');assert.equal(next.sourceReview.proposedDate,'2026-10-09');
 assert.equal(reconcileZamilOperationalFields({status:'pending'},raw).scheduledDate,'2026-10-09');
});
