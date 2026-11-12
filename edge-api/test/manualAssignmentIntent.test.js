import assert from 'node:assert/strict';
import {it} from 'node:test';
import {readManualAssignmentIntent} from '../src/services/manualAssignmentIntent.js';
it('requires a bounded reason for an operations assignment or unassignment',()=>{
 for(const technicianId of [10,null]) {
  assert.equal(readManualAssignmentIntent({technicianId},true).error.code,'MANUAL_ASSIGNMENT_REASON_REQUIRED');
  assert.equal(readManualAssignmentIntent({technicianId,assignmentReason:'x'.repeat(1001)},true).error.code,'MANUAL_ASSIGNMENT_REASON_REQUIRED');
 }
});
it('retains the reason and accepts exactly the dedicated assignment fields',()=>{
 assert.deepEqual(readManualAssignmentIntent({technicianId:10,assignmentReason:'  Correct the assigned team  '},true),{assignment:true,reason:'Correct the assigned team'});
 assert.deepEqual(readManualAssignmentIntent({technicianId:10,status:'pending'},true),{assignment:false});
 assert.deepEqual(readManualAssignmentIntent({technicianId:10},false),{assignment:true,reason:''});
});
