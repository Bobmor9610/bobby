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

// Owner decision 2026-11-12: Zamil's own appointment is authoritative for open orders.
it('applies a new Zamil date to an assigned open order and records it for assignment review',()=>{
 const current={technician_id:10,status:'scheduled',scheduled_date:'2026-11-08',preferred_date:'2026-11-08',scheduled_time:'10:00',coordination_note:'Called customer'};
 const next=reconcileZamilOperationalFields(current,{scheduledDate:'2026-11-12',preferredDate:'2026-11-12',scheduledTime:'',status:'scheduled'});
 assert.equal(next.scheduledDate,'2026-11-12');assert.equal(next.preferredDate,'2026-11-12');assert.equal(next.status,'scheduled');
 assert.deepEqual(next.sourceReview,{code:'SOURCE_SCHEDULE_CHANGED',proposedDate:'2026-11-12',localDate:'2026-11-08',assignmentReview:true});
});

it('applies a new Zamil date when only a coordination note exists, without asking for assignment review',()=>{
 const next=reconcileZamilOperationalFields({status:'pending',scheduled_date:'2026-11-08',coordination_note:'Customer prefers mornings'},{scheduledDate:'2026-11-10',status:'pending'});
 assert.equal(next.scheduledDate,'2026-11-10');
 assert.equal(next.sourceReview.code,'SOURCE_SCHEDULE_CHANGED');assert.equal(next.sourceReview.assignmentReview,false);
});

it('keeps the locally coordinated time slot when Zamil confirms the same date',()=>{
 const next=reconcileZamilOperationalFields({technician_id:10,status:'scheduled',scheduled_date:'2026-11-08',scheduled_time:'10:00',preferred_time:'09:00'},{scheduledDate:'2026-11-08',scheduledTime:'',preferredTime:'',status:'scheduled'});
 assert.equal(next.scheduledDate,'2026-11-08');assert.equal(next.scheduledTime,'10:00');assert.equal(next.preferredTime,'09:00');
 assert.equal(next.sourceReview,undefined);
});

it('keeps the local plan when Zamil supplies no date, and flags it',()=>{
 const next=reconcileZamilOperationalFields({technician_id:10,status:'scheduled',scheduled_date:'2026-11-08'},{scheduledDate:'',status:'scheduled'});
 assert.equal(next.scheduledDate,'2026-11-08');assert.equal(next.sourceReview.code,'SOURCE_SCHEDULE_DIFFERS');
});

it('never reopens or re-dates a closed order',()=>{
 for (const status of ['completed','canceled']) {
  const next=reconcileZamilOperationalFields({technician_id:10,status,scheduled_date:'2026-11-08'},{scheduledDate:'2026-11-15',status:'scheduled'});
  assert.equal(next.status,status);assert.equal(next.scheduledDate,'2026-11-08');assert.equal(next.sourceReview.code,'SOURCE_SCHEDULE_DIFFERS');
 }
});
